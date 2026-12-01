// Footing: how the machine sits on the dirt. Pure functions, no three.js, so the page and the node tests run the same code.
// Body frame = EX_Root (glTF axes, metres): x forward, y up, z to the machine's right, ground under the shoes at y = 0.
// Tilt: pitch (deg, + nose up, about the body's z axis) then roll (deg, + right side down, about the body's x axis);
// the model's root turns as heading (about world y) * pitch * roll, which is three.js Euler order 'YZX'.
const D2R = Math.PI / 180;

// track contact from game_data_v2.json track_contact (EX_Root frame)
export const TRACK = {
  halfGauge: 1.195,          // track centre line, z = -1.195 left / +1.195 right
  shoeW: 0.6,
  x0: -1.731, x1: 1.707,     // the 18 flat shoes on hard ground
  // where the track frame bears on the chain: the shoe under the idler, the 8 bottom rollers, the shoe under the sprocket
  xs: [1.707, 1.322, 1.04, 0.622, 0.205, -0.224, -0.646, -1.059, -1.354, -1.731],
};
// mass split (physics_data_v2.json, estimate summing to the published 21.7 t); where each part's weight sits is an estimate:
// upper structure (counterweight, engine, cab) 1 m behind the swing centre, 1 m above the swing pivot
export const MASS = { under: 8300, underY: 0.5, upper: 9550, upperX: -1.0, upperY: 1.0, boom: 1980, arm: 1300, bucket: 860 };
export const FOOT = {
  rate: 8,                   // 1/s: how fast the machine eases onto its new footing (same as the old height easing)
  // deg: no tipping over yet (a later build); past this the tilt is held and foot.clamped says so. A backstop: deep loose
  // heaps now give way under the tracks (PRESS.squash), and track slip reads the real slope (foot.groundPitch), so 25 (was
  // 35, the published gradeability) only stops a freak perch from standing the machine on its nose
  maxTilt: 25,
  tiltRate: 45,              // deg/s: the fastest it tips onto new footing (was up to 246 off a 1 m ledge)
};

// scratch (no allocations in the frame loop)
const NS = TRACK.xs.length;
const U = new Float64Array(2 * NS), W = new Float64Array(2 * NS), Yg = new Float64Array(2 * NS);
const HULL = [new Int32Array(NS), new Int32Array(NS)], HN = [0, 0];
const CG = new Float64Array(3);

// centre of mass in the body frame, from the joint angles (q) and an optional bucket load (kg)
export function centreOfMass(ex, loadKg = 0, out = CG) {
  const r = ex.rig, q = ex.q, hy = r.house[1];
  const cb = Math.cos(q.boom * D2R), sb = Math.sin(q.boom * D2R);
  const Sx = r.boom[0] + r.stick[0] * cb - r.stick[1] * sb, Sy = r.boom[1] + r.stick[0] * sb + r.stick[1] * cb;
  const a2 = (q.boom - q.stick) * D2R, c2 = Math.cos(a2), s2 = Math.sin(a2);
  const Px = Sx + r.bucket[0] * c2 - r.bucket[1] * s2, Py = Sy + r.bucket[0] * s2 + r.bucket[1] * c2;
  const ab = (q.boom - q.stick - q.bucket) * D2R, bx = Px + 0.6 * Math.cos(ab), by = Py + 0.6 * Math.sin(ab);
  const M = MASS, mb = M.bucket + loadKg, mt = M.under + M.upper + M.boom + M.arm + mb;
  // house frame (x forward, y up from the swing pivot), all on the boom's centre line except the upper structure
  const hx = (M.upper * M.upperX + M.boom * (r.boom[0] + Sx) / 2 + M.arm * (Sx + Px) / 2 + mb * bx) / mt;
  const hyy = (M.upper * M.upperY + M.boom * (r.boom[1] + Sy) / 2 + M.arm * (Sy + Py) / 2 + mb * by) / mt;
  const hz = (M.boom + M.arm + mb) * r.boom[2] / mt;
  const sw = q.swing * D2R, cs = Math.cos(sw), ss = Math.sin(sw);
  out[0] = hx * cs + hz * ss; out[1] = M.under * M.underY / mt + hy * (mt - M.under) / mt + hyy; out[2] = -hx * ss + hz * cs;
  return out;
}

// a body-frame point -> world (same turn as the model's root and the excavator's houseToWorld)
export function bodyToWorld(ex, x, y, z, out = [0, 0, 0]) {
  const p = (ex.pitch || 0) * D2R, rl = (ex.roll || 0) * D2R, h = ex.heading * D2R;
  const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(rl), sr = Math.sin(rl), ch = Math.cos(h), sh = Math.sin(h);
  const y1 = y * cr - z * sr, z1 = y * sr + z * cr;          // roll about x
  const x2 = x * cp - y1 * sp, y2 = x * sp + y1 * cp;        // pitch about z
  out[0] = ex.pos[0] + x2 * ch + z1 * sh; out[1] = ex.pos[1] + y2; out[2] = ex.pos[2] - x2 * sh + z1 * ch;
  return out;
}

// upper hull (in u, y) of one track's samples: the points a rigid track can rest on
function upperHull(s) {
  const H = HULL[s]; let n = 0;
  for (let k = NS - 1; k >= 0; k--) {            // xs runs front to back, so walk it back to front (u rising)
    const i = s * NS + k;
    while (n >= 2) {
      const o = H[n - 2], a = H[n - 1];
      if ((U[a] - U[o]) * (Yg[i] - Yg[o]) - (Yg[a] - Yg[o]) * (U[i] - U[o]) >= 0) n--; else break;
    }
    H[n++] = i;
  }
  HN[s] = n;
}

// Rest the machine on its tracks. Every frame: sample the ground under both track roller lines, find the support plane
// a rigid undercarriage settles on (the lowest the centre of mass can get without any track point passing into the
// ground: it rests on its highest supports), and ease height, pitch and roll toward it. ground(x, z) -> height.
// dt 0 = snap. Returns ex.foot: { y, pitch, roll } target, clamped (tilt held at FOOT.maxTilt this frame), clampCount,
// tipping (centre of mass outside the tracks: held for now, a later build tips it over).
export function settle(ex, ground, dt, loadKg = 0, grid = null) {
  if (ex.pitch === undefined) { ex.pitch = 0; ex.roll = 0; }
  const f = ex.foot || (ex.foot = { y: ex.pos[1], pitch: 0, roll: 0, clamped: false, clampCount: 0, tipping: false, x: NaN, z: NaN });
  if (!(Math.abs(ex.pos[0] - f.x) < 1 && Math.abs(ex.pos[2] - f.z) < 1)) dt = 0;   // first call or a reset jump: snap
  f.x = ex.pos[0]; f.z = ex.pos[2];
  const p = ex.pitch * D2R, rl = ex.roll * D2R, h = ex.heading * D2R;
  const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(rl), sr = Math.sin(rl), ch = Math.cos(h), sh = Math.sin(h);
  // samples: body (x, 0, +-halfGauge) -> level offsets u (along the heading), w (across), and the ground height there
  for (let s = 0; s < 2; s++) {
    const z = s ? TRACK.halfGauge : -TRACK.halfGauge, w = z * cr;
    for (let k = 0; k < NS; k++) {
      const i = s * NS + k, u = TRACK.xs[k] * cp + z * sr * sp;
      const gx = ex.pos[0] + u * ch + w * sh, gz = ex.pos[2] - u * sh + w * ch;
      U[i] = u; W[i] = w; Yg[i] = ground(gx, gz);
      if (grid) Yg[i] -= heapGive(grid, gx, gz);   // a deep loose heap gives way: the track sinks in (stamp squashes it out)
    }
    upperHull(s);
  }
  // where the weight acts (level offsets), held inside the tracks: outside them the machine would tip (not built yet)
  const c = centreOfMass(ex, loadKg), y1 = c[1] * cr - c[2] * sr;
  let uc = c[0] * cp - y1 * sp, wc = c[1] * sr + c[2] * cr;
  const uMin = Math.max(U[NS - 1], U[2 * NS - 1]) + 0.05, uMax = Math.min(U[0], U[NS]) - 0.05, wMax = W[NS] - 0.05;
  f.tipping = uc < uMin || uc > uMax || Math.abs(wc) > wMax;
  uc = Math.max(uMin, Math.min(uMax, uc)); wc = Math.max(-wMax, Math.min(wMax, wc));
  // the support plane y = h + su*u + sw*w: it touches an edge of one track's hull and a point of the other's; of all such
  // planes that stay above every sample, the one lowest under the centre of mass is where the machine comes to rest
  let best = Infinity, bh = 0, bsu = 0, bsw = 0;
  for (let A = 0; A < 2; A++) {
    const B = 1 - A, HA = HULL[A], HB = HULL[B], wA = W[A * NS], wB = W[B * NS];
    for (let e = 0; e + 1 < HN[A]; e++) {
      const i1 = HA[e], i2 = HA[e + 1], su = (Yg[i2] - Yg[i1]) / (U[i2] - U[i1]);
      for (let v = 0; v < HN[B]; v++) {
        const k = HB[v], sw = (Yg[k] - Yg[i1] - su * (U[k] - U[i1])) / (wB - wA), hh = Yg[i1] - su * U[i1] - sw * wA;
        const obj = hh + su * uc + sw * wc;
        if (obj >= best) continue;
        let ok = true;
        for (let m = 0; m < HN[B] && ok; m++) { const j = HB[m]; if (hh + su * U[j] + sw * wB < Yg[j] - 1e-9) ok = false; }
        if (ok) { best = obj; bh = hh; bsu = su; bsw = sw; }
      }
    }
  }
  if (best === Infinity) { bh = -Infinity; for (let i = 0; i < 2 * NS; i++) bh = Math.max(bh, Yg[i]); }   // never expected: sit level
  // plane slopes -> pitch and roll (exact for the turn order above), held to the tilt limit
  let tp = Math.atan(bsu), tr = Math.atan(-bsw * Math.cos(tp));
  const lim = FOOT.maxTilt * D2R;
  f.groundPitch = tp / D2R;   // before the hold: what the slope really pulls with (track slip)
  f.clamped = Math.abs(tp) > lim || Math.abs(tr) > lim;
  if (f.clamped) {
    f.clampCount++;
    tp = Math.max(-lim, Math.min(lim, tp)); tr = Math.max(-lim, Math.min(lim, tr));
    bsu = Math.tan(tp); bsw = -Math.tan(tr) / Math.cos(tp); bh = -Infinity;
    for (let i = 0; i < 2 * NS; i++) bh = Math.max(bh, Yg[i] - bsu * U[i] - bsw * W[i]);   // nothing passes into the ground
  }
  f.y = bh; f.pitch = tp / D2R; f.roll = tr / D2R; f.wc = wc;
  const k = dt > 0 ? Math.min(1, dt * FOOT.rate) : 1;
  let dy = (f.y - ex.pos[1]) * k, dp = (f.pitch - ex.pitch) * k, dr = (f.roll - ex.roll) * k;
  if (dt > 0) {
    // ground gives way under it (a ledge, a hole): it can't fall faster than free fall (the falling speed is kept frame to
    // frame and grows by at most g) nor tip faster than FOOT.tiltRate. Small easing moves never reach either limit
    const vMin = (f.vy || 0) - GRIP.g * dt;
    if (dy < vMin * dt) dy = vMin * dt;
    f.vy = dy < 0 ? dy / dt : 0;
    const m = FOOT.tiltRate * dt;
    dp = Math.max(-m, Math.min(m, dp)); dr = Math.max(-m, Math.min(m, dr));
  } else f.vy = 0;
  ex.pos[1] += dy; ex.pitch += dp; ex.roll += dr;
  return f;
}

// ------------------------------------------------------------------ track slip
// How hard the ground can push back on a track (refs soil_and_behaviour.md "Thrust, slip and spin"): the most it can take
// is mu x the weight on that track; the push grows with slip as Janosi-Hanamoto says, F = H [1 - K/(iL) (1 - e^(-iL/K))].
// Firm clay till: H = A c + W tan(phi) = 404 kN for the 213 kN machine (mu 1.9), so the travel motors stall first at the
// published 183 kN drawbar pull. Loose dug dirt: mu 0.6 (between dry loose sand 0.55 and topsoil 0.64), a softer shear
// (K 4 cm: between loose sand 2.5 and soft clay 5), more rolling drag. A track over 10 cm or more of loose dirt is all loose.
export const GRIP = {
  firm: { mu: 1.9, K: 0.006, roll: 0.05, turn: 0.55 },     // roll = drag as a share of the weight; turn = skid-steer mu_t
  loose: { mu: 0.60, K: 0.04, roll: 0.10, turn: 0.50 },
  pull: 0.86,          // travel motors stall at 0.86 x weight (published 183 kN), shared by the two tracks
  looseFull: 0.10,     // m of loose dirt that makes a track fully 'loose'
  L: 3.941,            // nominal contact length (the published 45.1 kPa)
  mass: 21740, g: 9.81,
};
const FX = [1.4, 0.45, -0.45, -1.4];   // where each track checks for loose dirt (body x)
const VK = new Float64Array(2), VG = new Float64Array(2);
const shear = (x) => (x < 1e-6 ? x / 2 : 1 - (1 - Math.exp(-x)) / x);

// Call right after ex.step: ex.step moved the machine as if the tracks never slipped; this works out how fast each track
// really moves over the ground (weight on it, what it stands on, slope, drag, turning scrape, inertia), and moves the
// machine by that instead. Tracks keep turning while the machine falls behind (spin), the travel motors stall on firm
// ground, and a stopped machine slides back down a face too steep for its grip. ex.foot.slip = [left, right] 0..1.
export function traction(ex, grid, dt, loadKg = 0) {
  if (!(dt > 0)) return;
  const f = ex.foot || (ex.foot = { y: ex.pos[1], pitch: 0, roll: 0, clamped: false, clampCount: 0, tipping: false, x: NaN, z: NaN });
  const tv = ex.trackV, G = GRIP, hg = TRACK.halfGauge, gauge = 2 * hg;
  VK[0] = tv[0]; VK[1] = tv[1];                                    // what ex.step just moved the machine by
  if (!f.V || !(Math.abs(ex.pos[0] - f.tx) < 1 && Math.abs(ex.pos[2] - f.tz) < 1)) { f.V = [tv[0], tv[1]]; f.slip = [0, 0]; f.loose = [0, 0]; }   // new or reset
  const p = (f.groundPitch === undefined ? ex.pitch || 0 : f.groundPitch) * D2R, rl = (ex.roll || 0) * D2R, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  const mt = G.mass + loadKg, W = mt * G.g, N = W * Math.cos(p) * Math.cos(rl), ms = mt / 2;
  const wc = Math.max(-hg, Math.min(hg, f.wc || 0));
  const w0 = (f.V[0] - f.V[1]) / gauge, turnSign = w0 / (Math.abs(w0) + 0.05);
  for (let s = 0; s < 2; s++) {
    // how loose the ground is under this track
    const z = s ? hg : -hg; let lam = 0;
    for (let k = 0; k < FX.length; k++) {
      const cx = grid.cellX(ex.pos[0] + FX[k] * ch + z * sh), cz = grid.cellZ(ex.pos[2] - FX[k] * sh + z * ch);
      if (grid.inside(cx, cz)) lam += Math.min(1, grid.loose[grid.idx(cx, cz)] / G.looseFull);
    }
    lam /= FX.length; f.loose[s] = lam;
    const mix = (a, b) => a + (b - a) * lam;
    const mu = mix(G.firm.mu, G.loose.mu), K = mix(G.firm.K, G.loose.K), cr = mix(G.firm.roll, G.loose.roll), mut = mix(G.firm.turn, G.loose.turn);
    const Ns = Math.max(0, N * (s ? hg + wc : hg - wc) / gauge), H = mu * Ns, cap = G.pull * W / 2;
    const ext = -ms * G.g * Math.sin(p) + (s ? 1 : -1) * mut * N * G.L / 4 / gauge * turnSign;   // slope pull + turning scrape
    // drag comes from the track rolling over the dirt: none for a locked track that slides, less for one that spins
    const vt = tv[s], V0 = f.V[s], LK = G.L / K, hold = H * shear(LK), drag = cr * Ns * vt / (Math.abs(vt) + 0.02) * (1 - f.slip[s]);
    let V;
    if (vt === 0 && (V0 === 0 || Math.abs(V0) < 1e-4) && Math.abs(ext) <= hold) V = 0;          // brakes on, grip holds: still
    else {
      // backward Euler for this track's half of the machine: m (V - V0)/dt = push(V) + ext - drag; one root, bisect it
      let lo = Math.min(V0, vt) - 3, hi = Math.max(V0, vt) + 3;
      for (let it = 0; it < 26; it++) {
        const Vm = (lo + hi) / 2, i = Math.max(-1, Math.min(1, (vt - Vm) / Math.max(Math.abs(vt), Math.abs(Vm), 0.01)));
        let F = Math.sign(i) * H * shear(Math.abs(i) * LK);
        if (vt !== 0 && F * vt > 0 && Math.abs(F) > cap) F = Math.sign(F) * cap;                 // travel motor at relief
        const g = F + ext - drag - ms * (Vm - V0) / dt;
        if (g > 0) lo = Vm; else hi = Vm;
      }
      V = (lo + hi) / 2;
      if (vt === 0 && Math.abs(V) < 1e-4 && Math.abs(ext) <= hold) V = 0;
      // firm ground: the motors stall before the dirt gives, so the track slows with the machine instead of spinning
      if (vt !== 0 && H * shear(LK) > cap && Math.abs(vt - V) > 0.005 * Math.abs(vt) && (vt - V) * vt > 0) tv[s] = V + 0.005 * vt;
    }
    VG[s] = V; f.V[s] = V;
    f.slip[s] = Math.abs(tv[s]) > 1e-3 ? Math.max(0, Math.min(1, (tv[s] - V) / tv[s])) : 0;
  }
  // replace ex.step's no-slip move (along the new heading, flat) with the real one (along the ground)
  const vk = (VK[0] + VK[1]) / 2, wk = (VK[0] - VK[1]) / gauge, v = (VG[0] + VG[1]) / 2, w = (VG[0] - VG[1]) / gauge;
  ex.pos[0] -= ch * vk * dt; ex.pos[2] += sh * vk * dt;
  ex.heading -= (w - wk) * dt / D2R;
  const h2 = ex.heading * D2R, cp = Math.cos(p);
  ex.pos[0] += Math.cos(h2) * v * cp * dt; ex.pos[2] -= Math.sin(h2) * v * cp * dt;
  f.tx = ex.pos[0]; f.tz = ex.pos[2];
}

// ------------------------------------------------------------------ ruts: tracks press the ground
// Rut depth per pass (refs soil_and_behaviour.md "Rut depth"): firm till 1-3 cm, each extra pass about a third more until
// the soil is fully pressed; loose dirt sinks more; a spinning track digs itself in. Each cell under a track's shoe run sinks
// toward a cap: depth after n passes = cap (1 - (1 - first/cap)^n), so firm till goes 1.5, 2.6, 3.3 ... 4.9 cm after 10.
// The pressed dirt is pushed out past the shoe edges as loose (a low berm), so no dirt is lost or made.
export const PRESS = {
  firm: { first: 0.015, cap: 0.05 },
  loose: { first: 0.04, cap: 0.12 },   // a track over 10 cm or more of loose dirt
  churn: 2,                            // cap x (1 + churn x slip): spinning tracks dig in
  every: 0.19,                         // m of track travel between stamps (one shoe pitch)
  edge: 0.05,                          // m past the shoe edge where the pushed-out dirt starts landing
  // a deep loose heap can't hold a 21 t machine up: under a track it gives way to `squash` x its loose depth (when that is
  // more than the 0.12 m above), squashed out to the sides as the weight comes on it (time constant squashT, moving or not)
  squash: 0.7,                         // 0.6 still let a 1 m heap tip it 8 deg and drop the teeth 0.58 m (pile check, test_ground)
  squashT: 0.12,                       // s
};
const OUT = { loose: 0, top: 0, bank: 0 };
const REF = new WeakMap();   // grid -> surface height each pressed cell started from (NaN = never pressed)
const L0 = new WeakMap();    // grid -> loose depth each pressed cell had then (how deep a heap it is)
export function pressed(grid) { return REF.get(grid) || null; }
// bank m3 the tracks have pressed out of their ruts so far (pushed aside as loose): grid.totals() counts it as dug, the
// game's dirt book takes it back off (it was never dug). forgetPressed: the ground was reshaped, start both records over
const PB = new WeakMap();
export function pressedBank(grid) { return PB.get(grid) || 0; }
export function forgetPressed(grid) { REF.delete(grid); L0.delete(grid); PB.delete(grid); }
// ground colour term: pressed ground a little darker (d = how far a cell sits below where it was first pressed)
export function pressShade(d) { return d > 0.002 && d < 0.2 ? 1 - 0.15 * Math.min(1, d / 0.03) : 1; }

// Call after settle. Presses each track's contact run after every shoe pitch of track travel (spinning counts: it churns),
// and every frame squashes any deep loose heap the track stands on (PRESS.squash).
export function stamp(ex, grid, dt) {
  const f = ex.foot; if (!f || !(dt > 0)) return;
  const sd = f.stampD || (f.stampD = [0, 0]);
  for (let s = 0; s < 2; s++) {
    sd[s] += Math.abs(ex.trackV[s]) * dt;
    if (sd[s] >= PRESS.every) { stampTrack(ex, grid, s, sd[s] / (TRACK.x1 - TRACK.x0)); sd[s] = 0; }
    stampTrack(ex, grid, s, 0, dt);
  }
}
// frac: share of a track length travelled (rut press); squashDt > 0 instead: this frame's squash of deep loose heaps only
function stampTrack(ex, grid, s, frac, squashDt = 0) {
  let ref = REF.get(grid), l0 = L0.get(grid);
  if (!ref) { ref = new Float32Array(grid.n).fill(NaN); REF.set(grid, ref); }
  if (!l0) { l0 = new Float32Array(grid.n); L0.set(grid, l0); }
  const zc = s ? TRACK.halfGauge : -TRACK.halfGauge, hw = TRACK.shoeW / 2, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  const su = Math.tan((ex.pitch || 0) * D2R), sw = -Math.tan((ex.roll || 0) * D2R) / Math.cos((ex.pitch || 0) * D2R);
  const slip = f0(ex.foot.slip, s), churn = 1 + PRESS.churn * slip, { bank, loose } = grid;
  // the shoe run's corners -> the cells to look at
  let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
  for (let k = 0; k < 4; k++) {
    const u = k & 1 ? TRACK.x1 : TRACK.x0, w = k & 2 ? zc + hw : zc - hw, x = ex.pos[0] + u * ch + w * sh, z = ex.pos[2] - u * sh + w * ch;
    X0 = Math.min(X0, x); X1 = Math.max(X1, x); Z0 = Math.min(Z0, z); Z1 = Math.max(Z1, z);
  }
  const cx0 = Math.max(0, grid.cellX(X0)), cx1 = Math.min(grid.nx - 1, grid.cellX(X1)), cz0 = Math.max(0, grid.cellZ(Z0)), cz1 = Math.min(grid.nz - 1, grid.cellZ(Z1));
  let pb = 0;   // bank pressed out this stamp
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    const dx = grid.wx(cx) - ex.pos[0], dz = grid.wz(cz) - ex.pos[2];
    const u = dx * ch - dz * sh, w = dx * sh + dz * ch, e = w - zc;
    if (u < TRACK.x0 || u > TRACK.x1 || e < -hw || e > hw) continue;
    const i = grid.idx(cx, cz), surf = bank[i] + loose[i];
    if (squashDt && loose[i] * PRESS.squash <= PRESS.loose.cap * 0.5) continue;   // squash: only where a deep loose heap may be
    if (surf < ex.pos[1] + su * u + sw * w - 0.03) continue;                  // in a dip the track bridges: not touching
    // how far this cell may go down: a deep loose heap (its loose depth when first pressed: l0) gives way further
    const lam = Math.min(1, loose[i] / 0.10);
    let cap = capOf(ref[i] >= surf ? l0[i] : loose[i], lam, churn);
    const a = (PRESS.firm.first + (PRESS.loose.first - PRESS.firm.first) * lam) / (PRESS.firm.cap + (PRESS.loose.cap - PRESS.firm.cap) * lam);
    if (!(Math.abs(ref[i] - surf) < cap + 0.02) || surf > ref[i]) { ref[i] = surf; l0[i] = loose[i]; cap = capOf(loose[i], lam, churn); }   // new ground here (dumped on, dug out): start over
    if (squashDt && PRESS.squash * l0[i] <= PRESS.loose.cap) continue;
    const d = (cap - (ref[i] - surf)) * (squashDt ? 1 - Math.exp(-squashDt / PRESS.squashT) : 1 - Math.pow(1 - a, frac));
    if (d <= 1e-5) continue;
    grid.removeTop(i, d, OUT); pb += OUT.bank;
    // push it out past the nearer shoe edge: dirt from the middle of the shoe goes furthest
    const side = e < 0 ? -1 : 1, wo = zc + side * (hw + PRESS.edge + (hw - Math.abs(e)) * 0.8);
    const j = grid.idx(Math.max(0, Math.min(grid.nx - 1, grid.cellX(ex.pos[0] + u * ch + wo * sh))), Math.max(0, Math.min(grid.nz - 1, grid.cellZ(ex.pos[2] - u * sh + wo * ch))));
    grid.addLoose(j, OUT.loose, OUT.top);
  }
  if (pb > 0) PB.set(grid, (PB.get(grid) || 0) + pb);
}
const f0 = (a, s) => (a ? a[s] : 0);
// how far a track standing at (x, z) sinks into a deep loose heap there (m): what PRESS.squash still has to squash out of
// it (0 on firm ground or loose dirt up to 0.2 m deep: the ordinary ruts handle those)
function heapGive(grid, x, z) {
  const cx = grid.cellX(x), cz = grid.cellZ(z);
  if (!grid.inside(cx, cz)) return 0;
  const c = grid.idx(cx, cz), L = grid.loose[c];
  if (!(L > 0)) return 0;
  const ref = REF.get(grid), l0 = L0.get(grid), surf = grid.bank[c] + L;
  const was = ref && ref[c] >= surf ? ref[c] - surf : 0, Ld = was > 0 ? l0[c] : L;
  if (PRESS.squash * Ld <= PRESS.loose.cap) return 0;
  return Math.max(0, Math.min(L, PRESS.squash * Ld - was));
}
// how far a cell under a track may be pressed down: firm till to loose (lam 0..1), a deep loose heap further (L: its loose depth)
const capOf = (L, lam, churn) => (PRESS.firm.cap + (Math.max(PRESS.loose.cap, PRESS.squash * L) - PRESS.firm.cap) * lam) * churn;

// the 8 corners of the two flat shoe runs, in the world (tests and probes)
export function trackCorners(ex) {
  const out = [];
  for (const z of [-TRACK.halfGauge - TRACK.shoeW / 2, -TRACK.halfGauge + TRACK.shoeW / 2, TRACK.halfGauge - TRACK.shoeW / 2, TRACK.halfGauge + TRACK.shoeW / 2])
    for (const x of [TRACK.x0, TRACK.x1]) out.push(bodyToWorld(ex, x, 0, z));
  return out;
}
