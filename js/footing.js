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
  // deg: no tipping over yet (a later build); past this the tilt is held and foot.clamped says so. A backstop: a point of
  // loose dirt gives way under the tracks (PRESS.bear), and track slip reads the real slope (foot.groundPitch), so 25 (was
  // 35, the published gradeability) only stops a freak perch from standing the machine on its nose
  maxTilt: 25,
  tiltRate: 45,              // deg/s: the fastest it tips onto new footing (was up to 246 off a 1 m ledge)
};

// scratch (no allocations in the frame loop)
const NS = TRACK.xs.length;
const U = new Float64Array(2 * NS), W = new Float64Array(2 * NS), Yg = new Float64Array(2 * NS);
const HULL = [new Int32Array(NS), new Int32Array(NS)], HN = [0, 0];
// where the belly can rest on dirt it could not shove (settle): its underside in patches, 5 along (to 8 cm from its ends:
// the end band is where the shoved heap leans in for a frame) and 3 across; each patch rests on its highest cell; and the
// candidate supports for the rest pose search
const BU = [-0.88, -0.44, 0, 0.44, 0.88], BW = [-0.8, 0, 0.8], NB = BU.length * BW.length, BX = 0.92;
const PU = new Float64Array(NB + 2 * NS + 3), PW = new Float64Array(NB + 2 * NS + 3), PY = new Float64Array(NB + 2 * NS + 3), PS = new Int8Array(NB + 2 * NS + 3);
// every cell under the belly that comes near it (level u, w and the height it must stay under): checked against the pose
// found, and the worst one added as a support if it still pokes in (a patch's cell is picked against the tracks' plane:
// tipped onto a firm hump, the hump's edge in the same patch stood 4 cm deeper)
const CU = new Float64Array(2048), CW = new Float64Array(2048), CY = new Float64Array(2048);
const CG = new Float64Array(3), GV = new Float64Array(3);
const NR = 12, RX = new Float64Array(NR), RU = new Float64Array(NR), RV = new Float64Array(NR), RM = new Float64Array(NR), CV = new Float64Array(16), CB = new Float64Array(16);   // loose dirt under a track, in strips (bearRows)
let RB = 0;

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
  // samples: body (x, 0, +-halfGauge) -> level offsets u (along the heading), w (across), and the ground height there.
  // Loose dirt is measured against the tilt the machine is coming to WITHOUT the hold below (f.freeP, f.freeR: eased like
  // the real tilt, never held; a snap has none yet: NaN = take the lie of the dirt). Against the held tilt a face steeper
  // than the hold looked like a point under the uphill end: it dug in there, and the grip read a gentler slope
  const snap = dt === 0 || f.freeP === undefined, tsu = snap ? NaN : Math.tan(f.freeP * D2R), tsw = snap ? NaN : -Math.tan(f.freeR * D2R) / Math.cos(f.freeP * D2R);
  for (let s = 0; s < 2; s++) {
    const z = s ? TRACK.halfGauge : -TRACK.halfGauge, w = z * cr;
    let rows = -1;   // this track's strips of loose dirt (bearRows): not looked at until a point needs them (most frames none does)
    for (let k = 0; k < NS; k++) {
      const i = s * NS + k, u = TRACK.xs[k] * cp + z * sr * sp;
      const gx = ex.pos[0] + u * ch + w * sh, gz = ex.pos[2] - u * sh + w * ch;
      U[i] = u; W[i] = w; Yg[i] = ground(gx, gz);
      if (!grid) continue;
      // loose dirt gives: it packs, and a point or ridge is pushed aside until enough dirt bears (stamp moves the dirt)
      const g = looseGive(grid, gx, gz);
      if (g >= 0) { Yg[i] -= g; continue; }
      if (rows < 0) rows = bearRows(grid, ex.pos[0], ex.pos[2], ch, sh, cp, sp * sr * z, w, tsu, tsw);
      const top = GV[0], rc = GV[1], L = GV[2], over = top - rc - bearAt(TRACK.xs[k], u, rows, top - rc);
      Yg[i] -= Math.min((over > 0 ? over : 0) + rc, L - PRESS.bear.floor);   // never thinner than the pad that stays under the shoe
    }
    upperHull(s);
  }
  // where the weight acts (level offsets), held inside the tracks: outside them the machine would tip (not built yet)
  const c = centreOfMass(ex, loadKg), y1 = c[1] * cr - c[2] * sr;
  let uc = c[0] * cp - y1 * sp, wc = c[1] * sr + c[2] * cr;
  const uMin = Math.max(U[NS - 1], U[2 * NS - 1]) + 0.05, uMax = Math.min(U[0], U[NS]) - 0.05, wMax = W[NS] - 0.05;
  f.tipping = uc < uMin || uc > uMax || Math.abs(wc) > wMax;
  uc = Math.max(uMin, Math.min(uMax, uc)); wc = Math.max(-wMax, Math.min(wMax, wc));
  const fp = f.print || (f.print = [0, 0, 0, 0, 0]); fp[0] = uMin; fp[1] = uMax; fp[2] = wMax; fp[3] = uc; fp[4] = wc;   // for plantCheck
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
  // the belly resting on dirt it could not shove (stamp shoves all it can every frame, measured against the plane the
  // tracks alone give, f.tPlane: so dirt standing more than BELLY.rest into it here had no room, or came this frame and
  // goes in the next): if any stands over the plane the tracks give, the machine rests on
  // tracks and belly together, again the pose that holds its centre of mass lowest: of the planes through three of the
  // supports (belly points and each track's hull) that stay above them all, the lowest under it. How its weight shares
  // out over those three (the belly's part, eased in at FOOT.rate as the pose is: the shove clears what it can and the
  // contact comes and goes many times a second) is what the tracks lose in grip (traction: f.bellyShare). Each patch of
  // the underside rests on its cell standing furthest over the tracks' plane, at that cell's own place; the underside
  // stands bellyY / (cos pitch cos roll) over the plane there; the body x and z over a cell allow for the underside
  // standing 0.37 to 0.51 m over the shoes (without it they were 22 cm off at 25 deg: the heap leaning on the nose held it up)
  let share = 0;
  const tp0 = f.tPlane || (f.tPlane = [0, 0, 0]); tp0[0] = bh; tp0[1] = bsu; tp0[2] = bsw;
  let nb = 0, over = 0, nc = 0, bShare = 0;
  const on = f.trackOn || (f.trackOn = [1, 1]); on[0] = on[1] = 1;
  // the bucket planted on the ground (f.plant, set by plantCheck): its lowest point a support too, held at the height it
  // was planted at (PLANT)
  const pl = f.plant && ex.bucketEnv ? f.plant : null;
  let bOver = -Infinity;
  if (pl) {
    bucketLow(ex, cp, sp, cr, sr, pl.y);
    // dragged over a hole (a trench, the edge of a cut) the ground under it is gone: it comes down onto what is there
    // (only once it has moved 'moved' m off the spot it came down on: its own cut under it is not a hole, it sank the
    // bucket 5 cm at a time, a metre while the machine rose). It falls as a dropped weight does, plus 'follow' of the way
    // it is dragged, no faster than tips the machine 'tip' deg a step: not in one step (a 9 cm drop nodded the machine
    // 0.5 deg in one frame: checker 2), nor slowly (at 0.25 m/s it stood on a bucket in thin air 3.4 s: checker 3, 2 Dec)
    const gxp = ex.pos[0] + BL[0] * ch + BL[1] * sh, gzp = ex.pos[2] - BL[0] * sh + BL[1] * ch, gy = ground(gxp, gzp);
    if (pl.x === undefined) { pl.x = gxp; pl.z = gzp; }
    if (gy < pl.y - PLANT.drop && Math.hypot(gxp - pl.x, gzp - pl.z) > PLANT.moved) pl.sink = true;
    if (pl.sink) {
      const hm = pl.px === undefined ? 0 : Math.hypot(gxp - pl.px, gzp - pl.pz), reach = Math.max(1, Math.hypot(BL[0], BL[1]));
      pl.vs = (pl.vs || 0) + GRIP.g * dt;
      const dy = Math.min(pl.y - gy, pl.vs * dt + PLANT.follow * hm, reach * PLANT.tip * D2R);
      if (dy > 0) { BL[2] -= dy; pl.y -= dy; }
      if (pl.y - gy < 0.002) { pl.sink = false; pl.vs = 0; pl.x = gxp; pl.z = gzp; }
    }
    pl.px = gxp; pl.pz = gzp;
    // where it is (level offsets from the machine) and how deep in the dirt it must shove to be dragged each way: 'around'
    // m past its outline (it was planted in its own pit) ahead, behind, left and right along the machine, the firm ground over its
    // anchor and the loose dirt over that (pl.dd: [firm, loose] m each way; pl.d the most of either, for the logs). Not
    // the highest ground round it all priced as clay: a loose pile read as 1.85 m buried, a trench's side walls held a
    // bucket dragged along its floor (checker 2, 2 Dec)
    const bx = ex.pos[0] + BL[0] * ch + BL[1] * sh, bz = ex.pos[2] - BL[0] * sh + BL[1] * ch, A = PLANT.around;
    // and how fast the arm moves it along the tracks (m/s, + ahead): traction's anchor drags against the bucket's own
    // speed over the ground, the machine's plus this
    pl.ub = dt > 0 && pl.u !== undefined ? Math.max(-3, Math.min(3, (BL[0] - pl.u) / dt)) : 0;
    pl.u = BL[0]; pl.w = BL[1];
    const dd = pl.dd || (pl.dd = [[0, 0], [0, 0], [0, 0], [0, 0]]); let dMax = 0;
    for (let k = 0; k < 4; k++) {
      const su = k === 0 ? BR[1] + A : k === 1 ? BR[0] - A : BL[0], sw = k === 2 ? BR[3] + A : k === 3 ? BR[2] - A : BL[1];
      const x = ex.pos[0] + su * ch + sw * sh, z = ex.pos[2] - su * sh + sw * ch, top = ground(x, z);
      let firm = top;
      if (grid && grid.bank) { const cx = grid.cellX(x), cz = grid.cellZ(z); if (cx >= 0 && cz >= 0 && cx < grid.nx && cz < grid.nz) firm = Math.min(top, grid.bank[grid.idx(cx, cz)]); }
      dd[k][0] = Math.max(0, firm - pl.y); dd[k][1] = Math.max(0, top - Math.max(firm, pl.y));
      dMax = Math.max(dMax, dd[k][0] + dd[k][1]);
    }
    pl.d = dMax;
    bOver = BL[2] - (bh + bsu * BL[0] + bsw * BL[1]);
  }
  if (grid) {
    const cc = cp * cr, R = Math.hypot(BELLY.x1, BELLY.halfW) + grid.dx, { bank, loose } = grid;
    for (let j = 0; j < NB; j++) { PY[j] = -Infinity; PU[j] = BU[(j / BW.length) | 0] * cp; PW[j] = BW[j % BW.length] * cr; PS[j] = 2; }
    nb = NB;
    const cx0 = Math.max(0, grid.cellX(ex.pos[0] - R)), cx1 = Math.min(grid.nx - 1, grid.cellX(ex.pos[0] + R));
    const cz0 = Math.max(0, grid.cellZ(ex.pos[2] - R)), cz1 = Math.min(grid.nz - 1, grid.cellZ(ex.pos[2] + R));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const dx = grid.wx(cx) - ex.pos[0], dz = grid.wz(cz) - ex.pos[2], u = dx * ch - dz * sh, w = dx * sh + dz * ch;
      // (level u = x cp - y cr sp + z sr sp, w = y sr + z cr, as bodyToWorld turns; y the underside's height at x)
      let yb = bellyY(u / cp), zb = (w - yb * sr) / cr, xb = (u + yb * cr * sp - zb * sr * sp) / cp;
      for (let it = 0; it < 2; it++) { yb = bellyY(xb); zb = (w - yb * sr) / cr; xb = (u + yb * cr * sp - zb * sr * sp) / cp; }   // within 1 cm
      if (xb > BX || xb < -BX || zb > BELLY.halfW || zb < -BELLY.halfW) continue;
      const i = grid.idx(cx, cz), Y = bank[i] + loose[i] - yb / cc - BELLY.rest, v = Y - (bh + bsu * u + bsw * w);
      const a = Math.max(0, Math.min(BU.length - 1, Math.round(xb / 0.44) + 2)), b = zb < -0.3 ? 0 : zb > 0.3 ? 2 : 1, j = a * BW.length + b;
      if (PY[j] === -Infinity || v > PY[j] - (bh + bsu * PU[j] + bsw * PW[j])) { PU[j] = u; PW[j] = w; PY[j] = Y; }
      if (v > over) over = v;
      if (v > -0.5 && nc < CU.length) { CU[nc] = u; CW[nc] = w; CY[nc] = Y; nc++; }
    }
    for (let j = 0; j < NB; j++) if (PY[j] === -Infinity) PY[j] = -1e6;   // a patch off the grid: nothing there
  }
  {
    if (over > 0 || bOver > 0) {
      let n = nb;
      const i0 = over > 0 ? 0 : nb;   // the belly's patches take part only when it bears (their slots are kept for the hold below)
      for (let s = 0; s < 2; s++) for (let e = 0; e < HN[s]; e++) { const i = HULL[s][e]; PU[n] = U[i]; PW[n] = W[i]; PY[n] = Yg[i]; PS[n] = s; n++; }
      if (pl) { PU[n] = BL[0]; PW[n] = BL[1]; PY[n] = BL[2]; PS[n] = 3; n++; }
      const h0 = bh, su0 = bsu, sw0 = bsw;
      let low = Infinity, got = false;
      for (let pass = 0; pass < 4; pass++) {
      low = Infinity;
      for (let i = i0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
        const u1 = PU[j] - PU[i], w1 = PW[j] - PW[i], u2 = PU[k] - PU[i], w2 = PW[k] - PW[i], det = u1 * w2 - u2 * w1;
        if (Math.abs(det) < 1e-6) continue;
        const y1 = PY[j] - PY[i], y2 = PY[k] - PY[i], su = (y1 * w2 - y2 * w1) / det, sw = (u1 * y2 - u2 * y1) / det, hh = PY[i] - su * PU[i] - sw * PW[i];
        const obj = hh + su * uc + sw * wc;
        if (obj >= low) continue;
        let ok = true;
        for (let m = i0; m < n && ok; m++) if (hh + su * PU[m] + sw * PW[m] < PY[m] - 1e-9) ok = false;
        if (!ok) continue;
        low = obj; bh = hh; bsu = su; bsw = sw; got = true;
        // the centre of mass over the triangle of the three: its weights there are the shares of the weight
        const du = uc - PU[i], dw = wc - PW[i], lj = (du * w2 - u2 * dw) / det, lk = (u1 * dw - du * w1) / det, li = 1 - lj - lk;
        share = (PS[i] === 2 ? li : 0) + (PS[j] === 2 ? lj : 0) + (PS[k] === 2 ? lk : 0);
        bShare = (PS[i] === 3 ? li : 0) + (PS[j] === 3 ? lj : 0) + (PS[k] === 3 ? lk : 0);
      }
      if (low === Infinity) break;
      let wv = 0.003, wk = -1;   // the cell poking in furthest under that pose (3 mm grace)
      for (let c = 0; c < nc; c++) { const v = CY[c] - (bh + bsu * CU[c] + bsw * CW[c]); if (v > wv) { wv = v; wk = c; } }
      if (wk < 0) break;
      if (pass === 3) { bh += wv; break; }   // out of passes: lift it clear of that one
      PU[n] = CU[wk]; PW[n] = CW[wk]; PY[n] = CY[wk]; PS[n] = 2; n++;
      }
      if (!got) { bh = h0 + Math.max(over, bOver); bsu = su0; bsw = sw0; share = over > 0 ? 0.5 : 0; bShare = 0; }   // never expected: lift it clear
      share = Math.max(0, Math.min(1, share)); bShare = Math.max(0, Math.min(1 - share, bShare));
      // each track on the ground or not under that pose (traction grips only with a track that touches: the bucket off to
      // the side had one track 25 deg up in the air and still driving the machine, checker 2, 2 Dec): its closest hull point
      for (let s = 0; s < 2; s++) {
        let gmin = Infinity;
        for (let e = 0; e < HN[s]; e++) { const i = HULL[s][e]; gmin = Math.min(gmin, bh + bsu * U[i] + bsw * W[i] - Yg[i]); }
        on[s] = Math.max(0, Math.min(1, (ON.off - gmin) / (ON.off - ON.touch)));
      }
    }
  }
  // the planted bucket lets go when it has carried nothing for PLANT.release s (the boom came up, or the arm swung it off)
  if (pl) { pl.idle = bOver > PLANT.bear ? 0 : pl.idle + Math.max(dt, 1 / 120); if (pl.idle > PLANT.release) f.plant = null; }
  f.bucketShare = dt > 0 && f.bucketShare !== undefined ? f.bucketShare + (bShare - f.bucketShare) * Math.min(1, dt * FOOT.rate) : bShare;
  f.bellyShare = dt > 0 && f.bellyShare !== undefined ? f.bellyShare + (share - f.bellyShare) * Math.min(1, dt * FOOT.rate) : share;
  // plane slopes -> pitch and roll (exact for the turn order above), held to the tilt limit
  let tp = Math.atan(bsu), tr = Math.atan(-bsw * Math.cos(tp));
  // (planted, the bucket is a hard support: the pose follows it at once, the tilt rate still capped. Eased, the machine
  // rose 0.125 s behind the boom, the bucket sat under its anchor meanwhile and cut itself 60 cm deeper before the front
  // came up)
  const lim = FOOT.maxTilt * D2R, k = dt > 0 && !pl ? Math.min(1, dt * FOOT.rate) : 1, m = FOOT.tiltRate * dt;
  // before the hold: what the slope really pulls with (track slip). Propped on its bucket the machine leans, but the
  // ground under the tracks is what it would slide down: the slope of the plane the tracks alone give
  f.groundPitch = (pl ? Math.atan(tp0[1]) : tp) / D2R;
  if (snap) { f.freeP = tp / D2R; f.freeR = tr / D2R; }
  else { f.freeP += Math.max(-m, Math.min(m, (tp / D2R - f.freeP) * k)); f.freeR += Math.max(-m, Math.min(m, (tr / D2R - f.freeR) * k)); }
  // planted, the bucket tips it at most the hold past the lie of the ground under its tracks too (on a 12 deg downhill it
  // stood 36 deg off the ground, and took 40 deg of boom to come back: checker, 2 Dec), as well as the hold from level
  let pLo = -lim, pHi = lim, rLo = -lim, rHi = lim;
  // (a lie under 2 deg left out, all of it from 4 deg and blended between: ruts and loose dirt under the tracks read a few
  // tenths off level and moved the hold with them, which moved when the boom stalls)
  if (pl) {
    const dead = 2 * D2R, past = (a) => Math.sign(a) * Math.min(Math.abs(a), 2 * Math.max(0, Math.abs(a) - dead));
    const gp = past(Math.atan(tp0[1])), gr = past(Math.atan(-tp0[2] * Math.cos(Math.atan(tp0[1]))));
    pLo = Math.max(pLo, gp - lim); pHi = Math.min(pHi, gp + lim); rLo = Math.max(rLo, gr - lim); rHi = Math.min(rHi, gr + lim);
  }
  f.clamped = tp < pLo || tp > pHi || tr < rLo || tr > rHi;
  f.plantStall = false;
  if (f.clamped) {
    f.clampCount++;
    tp = Math.max(pLo, Math.min(pHi, tp)); tr = Math.max(rLo, Math.min(rHi, tr));
    bsu = Math.tan(tp); bsw = -Math.tan(tr) / Math.cos(tp); bh = -Infinity;
    for (let i = 0; i < 2 * NS; i++) bh = Math.max(bh, Yg[i] - bsu * U[i] - bsw * W[i]);   // nothing passes into the ground
    for (let j = 0; j < nb; j++) bh = Math.max(bh, PY[j] - bsu * PU[j] - bsw * PW[j]);      // nor into the belly
    // the planted bucket can't tip it further: its levers stall (plantHold) rather than lift the whole machine off its tracks
    if (f.plant && pl) f.plantStall = BL[2] - bsu * BL[0] - bsw * BL[1] > bh + 0.003;
  }
  f.y = bh; f.pitch = tp / D2R; f.roll = tr / D2R; f.wc = wc;
  let dy = (f.y - ex.pos[1]) * k, dp = (f.pitch - ex.pitch) * k, dr = (f.roll - ex.roll) * k;
  if (dt > 0) {
    // ground gives way under it (a ledge, a hole): it can't fall faster than free fall (the falling speed is kept frame to
    // frame and grows by at most g) nor tip faster than FOOT.tiltRate. Small easing moves never reach either limit
    const vMin = (f.vy || 0) - GRIP.g * dt;
    // (f.free: falling, or tipping at over half the fastest it can (it is going over a crest): gravity moves it, not the
    // ground; js/rock.js reads it)
    f.free = dy < vMin * dt || Math.abs(dp) > m / 2 || Math.abs(dr) > m / 2;
    if (dy < vMin * dt) dy = vMin * dt;
    f.vy = dy < 0 ? dy / dt : 0;
    dp = Math.max(-m, Math.min(m, dp)); dr = Math.max(-m, Math.min(m, dr));
  } else { f.vy = 0; f.free = false; }
  ex.pos[1] += dy; ex.pitch += dp; ex.roll += dr;
  return f;
}

// Start over: no planted bucket, no tilt carried over, and the next settle and traction start afresh (a snap onto the
// ground there: under 1 m from where it stood, settle used to ease from the old tilt, 25 deg back down to level, with
// the track ends in the ground; checker, 2 Dec)
export function footReset(ex) {
  ex.pitch = 0; ex.roll = 0;
  const f = ex.foot; if (!f) return;
  f.plant = null; f.bucketShare = 0; f.bellyShare = 0; f.plantStall = false; f.plantHeld = false;
  f.x = f.z = f.tx = f.tz = NaN; f.vy = 0; f.free = false; f.trackOn = [1, 1];
}

// ------------------------------------------------------------------ the bucket pushes the machine
// (the owner, 2 Dec, answer 7: "yes, fully"). Boom down with the bucket on firm ground: when the dirt pushes back up on the
// bucket harder than the machine's weight can hold that end down, the bucket stops going in and the machine goes up
// instead, tipping about the far ends of its tracks (the front of the tracks lifts with the bucket in front, one track
// with it to the side). plantCheck, after the dig step, compares the dirt's push with that limit and plants the bucket;
// settle then rests the machine on its tracks AND the bucket's lowest point, held at the height it was planted at, the
// pose that keeps the weight lowest, as with the belly; the weight the bucket carries comes off the tracks' grip
// (f.bucketShare). It lets go when the bucket has carried nothing for 'release' s. The machine's own bucket outline:
// ex.bucketEnv, [x, y] points in the bucket's frame (the same frame as the teeth: js/dirt.js Bucket env); without it,
// nothing changes. bear: m the bucket must stand into the tracks' plane to count as carrying.
export const PLANT = { release: 0.15, bear: 0.002, drop: 0.05, follow: 0.7, tip: 0.2, moved: 0.1,   // drop: m the ground under it may fall away before it comes down onto it
  // dragging it: its steel on the dirt (mu), and, sunk in, the dirt it must shove aside: a buried plate pulled through stiff
  // clay, width x depth x (cohesion x Nc + half the weight of the dirt x depth x Kp) (refs soil_and_behaviour.md; Nc 5
  // and Kp 3 for a shallow plate). around: m round it to find the ground it is sunk in
  mu: 0.5, width: 1.2, Nc: 5, Kp: 3, around: 0.15,
  c: 40e3, rho: 2000, rhoLoose: 1600,   // the stiff clay till's cohesion (Pa), bank and loose density (kg/m3), as js/dirt.js SOIL (this file imports nothing)
};
// how hard the planted bucket holds against being dragged (N), the way (du, dw) along the machine's axes it would go over
// the ground (none: its stiffest way): its share of the weight on its steel, and the dirt in its way. Firm ground: a
// buried plate pulled through stiff clay; loose dirt on it only by its weight (and its weight on the clay)
function shove(dF, dL) {
  const P = PLANT, g = GRIP.g;
  return P.width * (P.c * P.Nc * dF + 0.5 * P.rho * g * P.Kp * dF * dF + 0.5 * P.rhoLoose * g * P.Kp * dL * dL + P.rhoLoose * g * P.Kp * dL * dF);
}
export function plantDrag(ex, du, dw) {
  const f = ex.foot, pl = f && f.plant;
  if (!pl) return 0;
  const fr = PLANT.mu * (f.bucketShare || 0) * GRIP.mass * GRIP.g, dd = pl.dd;
  if (!dd) { const d = pl.d || 0; return fr + shove(d, 0); }
  const S = [shove(dd[0][0], dd[0][1]), shove(dd[1][0], dd[1][1]), shove(dd[2][0], dd[2][1]), shove(dd[3][0], dd[3][1])];
  const n = Math.abs(du || 0) + Math.abs(dw || 0);
  if (!(n > 1e-9)) return fr + Math.max(S[0], S[1], S[2], S[3]);
  return fr + (Math.max(0, du) * S[0] + Math.max(0, -du) * S[1] + Math.max(0, dw) * S[2] + Math.max(0, -dw) * S[3]) / n;
}
// how much of the dig force's pull along the tracks reaches them (traction); 1 = all of it
export const DIG_PULL = 1;
const NS2 = new Float64Array(2);   // traction: the weight each track carries (N)
const BL = new Float64Array(4);   // the planted bucket's lowest point: level u, w, its support height, and its world height
const ON = { touch: 0.01, off: 0.03 }, ON1 = [1, 1];   // a track grips fully within 'touch' m of the ground, not at all 'off' m or more over it
const BR = new Float64Array(4);   // and the outline's reach along the machine's level axes: u least, most, w least, most
// the bucket outline's lowest point under the pose (cp, sp, cr, sr: pitch and roll), as a support held at anchor y:
// BL = [u, w, anchor less its height over the tracks' plane, its world height now]
function bucketLow(ex, cp, sp, cr, sr, anchor) {
  const q = ex.q, r = ex.rig, { P, z } = ex.pinsHouse(), a = (q.boom - q.stick - q.bucket) * D2R, ca = Math.cos(a), sa = Math.sin(a);
  const sw = q.swing * D2R, cs = Math.cos(sw), ss = Math.sin(sw), env = ex.bucketEnv, cc = cp * cr;
  let low = Infinity; BR[0] = BR[2] = Infinity; BR[1] = BR[3] = -Infinity;
  for (let i = 0; i < env.length; i++) {
    const x = env[i][0], y = env[i][1], hx = P[0] + x * ca - y * sa, hy = P[1] + x * sa + y * ca;
    const bx = hx * cs + z * ss, by = hy + r.house[1], bz = -hx * ss + z * cs;      // body frame
    const y1 = by * cr - bz * sr, wy = bx * sp + y1 * cp;                          // its height over the machine's origin
    const u = bx * cp - y1 * sp, w = by * sr + bz * cr;
    if (u < BR[0]) BR[0] = u; if (u > BR[1]) BR[1] = u; if (w < BR[2]) BR[2] = w; if (w > BR[3]) BR[3] = w;
    if (wy < low) { low = wy; BL[0] = u; BL[1] = w; BL[2] = anchor - by / cc; BL[3] = ex.pos[1] + wy; }
  }
  // its width across the arm (the outline is its middle slice)
  const hw = PLANT.width / 2; BR[0] -= Math.abs(ss) * hw; BR[1] += Math.abs(ss) * hw; BR[2] -= Math.abs(cs) * hw; BR[3] += Math.abs(cs) * hw;
  return BL;
}
// the dirt the swing must shove the bucket through (N m against swinging each way: ex.swingSoil = [+swing (left), -swing]),
// read by js/excavator.js step the next step. Planted: the anchor's drag the swing's way (plantDrag, its weight on its steel
// too). Not: the ground SWING_PAST m past its sides (ex.bucketHalfSide, its side cutters, from js/dirt.js Bucket halfSide)
// across the arm, level with its lowest point, firm ground priced as
// stiff clay and loose dirt by its weight (shove, the anchor's own sum), times its reach from the swing's centre. Buried in
// the bank or down in its own trench it can't be swung (the 83 kNm motor stalls on about 7 cm of firm ground beside it 5 m
// out); out of the dirt, or swung back into the cut it just made, it swings free. ground(x, z): the dirt's top
const SWING_PAST = 0.03;
export function swingDirt(ex, ground, grid) {
  const out = ex.swingSoil || (ex.swingSoil = [0, 0]);
  out[0] = out[1] = 0;
  if (!ex.bucketEnv) return out;
  const f = ex.foot, pl = f && f.plant;
  if (pl) {
    const u = pl.u || 0, w = pl.w || 0, r = Math.hypot(u, w);
    out[0] = plantDrag(ex, w, -u) * r; out[1] = plantDrag(ex, -w, u) * r;
    return out;
  }
  const P = bucketLowPoint(ex), dx = P[0] - ex.pos[0], dz = P[2] - ex.pos[2], r = Math.hypot(dx, dz);
  if (!(r > 0.5)) return out;
  // the way +swing moves it, and how far out it feels: just past its side cutters (the plant's 1.2 m width plus 0.15 felt a
  // wall 22 cm before the steel met it and held it still in a trench a hand wider than the bucket: checker, batch 34)
  const tx = dz / r, tz = -dx / r, s = (ex.bucketHalfSide || PLANT.width / 2) + SWING_PAST;
  for (let k = 0; k < 2; k++) {
    const x = P[0] + (k ? -s : s) * tx, z = P[2] + (k ? -s : s) * tz, top = ground(x, z);
    let firm = top;
    if (grid && grid.bank) { const cx = grid.cellX(x), cz = grid.cellZ(z); if (cx >= 0 && cz >= 0 && cx < grid.nx && cz < grid.nz) firm = Math.min(top, grid.bank[grid.idx(cx, cz)]); }
    const dF = Math.min(1.5, Math.max(0, firm - P[1])), dL = Math.min(1.5, Math.max(0, top - Math.max(firm, P[1])));
    out[k] = shove(dF, dL) * r;
  }
  return out;
}
// the bucket outline's lowest point in the world, as the machine stands now: [x, y, z] (null without the outline). The
// automatic operator feels for firm ground with it (js/operator.js)
export function bucketLowPoint(ex) {
  if (!ex.bucketEnv) return null;
  const p = (ex.pitch || 0) * D2R, rl = (ex.roll || 0) * D2R, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  bucketLow(ex, Math.cos(p), Math.sin(p), Math.cos(rl), Math.sin(rl), 0);
  return [ex.pos[0] + BL[0] * ch + BL[1] * sh, BL[3], ex.pos[2] - BL[0] * sh + BL[1] * ch];
}
// after the dig step: dig = { F: [x, y, z] N, the dirt's push on the bucket, at: the teeth } (js/main.js digV) or null.
// The push up it takes to lift the machine off the far ends of its tracks: the weight times how far the weight stands
// inside that edge over how far the bucket does (the lightest edge to tip about); when the dirt pushes up that hard or
// more, the bucket plants where it is
export function plantCheck(ex, dig, loadKg = 0) {
  const f = ex.foot;
  if (f) f.liftShare = 0;   // the dirt's push up as a share of what lifts the machine (an operator feels the front go light)
  if (!f || f.plant || !ex.bucketEnv || !dig || !f.print || !(dig.F[1] > 0)) return f ? f.plant || null : null;
  const lim = liftLimit(ex, dig.at, loadKg);
  f.liftLimit = lim; f.liftPush = dig.F[1]; f.liftShare = lim > 0 ? dig.F[1] / lim : 1;
  if (dig.F[1] < lim) return null;
  const p = (ex.pitch || 0) * D2R, rl = (ex.roll || 0) * D2R;
  bucketLow(ex, Math.cos(p), Math.sin(p), Math.cos(rl), Math.sin(rl), 0);
  f.plant = { y: BL[3], idle: 0, push: dig.F[1], lim };
  // the rocking (js/rock.js) had tipped it under this push already: that tilt is now the plant's, held by settle, so the
  // rocking lets go of it here rather than spring back on top of it (counted twice it kicked the front 0.4 deg a step
  // as it planted: checker 2, 2 Dec). It stays in the pose: unrock takes off nothing next step
  const R = ex.rock; if (R) { R.p = R.r = R.vp = R.vr = R.dy = 0; }   // and its lift (R.dy) stays in the pose too: left, unrock
  // dropped the machine 3-7 cm for a step the first time the bucket planted (checker, 3 Dec)
  return f.plant;
}
// at the tilt limit (settle sets f.plantStall) the planted bucket can't tip the machine further: each of this step's arm
// moves (boom, stick, bucket) that took the bucket lower is put back, after settle; qWas: the joints before ex.step.
// Returns whether any was (the hydraulics at relief, for the engine and its sound)
export function plantHold(ex, qWas) {
  const f = ex.foot;
  if (!f || !f.plant || !qWas) { if (f) f.plantHeld = f.plantSwing = false; return false; }
  let held = false, swingHeld = false;   // (the arm's moves put back / the swing's: the engine books them apart)
  // the swing: the motor can't drag the bearing bucket round (it lurched the machine from its nose onto one track, then
  // dropped it: checker, 2 Dec); a bucket barely bearing slides round
  const pl = f.plant;
  const sg = Math.sign(ex.q.swing - (qWas.swing ?? ex.q.swing));
  // (the swing motor's most, ex.slewTorque 83 kNm: about 160 kNm holds a quarter of the weight on it at 6 m. js/excavator.js
  // step stalls it first now, on swingDirt's figure; this puts back a step it still took)
  if (qWas.swing !== undefined && sg !== 0 && plantDrag(ex, sg * (pl.w || 0), -sg * (pl.u || 0)) * Math.hypot(pl.u || 0, pl.w || 0) > (ex.slewTorque || 83e3)) {
    ex.q.swing = qWas.swing; ex.swingRate = 0; swingHeld = true;
  }
  f.plantSwing = swingHeld;
  if (!f.plantStall) { f.plantHeld = held; return held || swingHeld; }
  const p = (ex.pitch || 0) * D2R, rl = (ex.roll || 0) * D2R, cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(rl), sr = Math.sin(rl);
  for (const j of ['boom', 'stick', 'bucket']) {
    if (ex.q[j] === qWas[j]) continue;
    const now = ex.q[j], low = bucketLow(ex, cp, sp, cr, sr, 0)[3];
    ex.q[j] = qWas[j];
    if (bucketLow(ex, cp, sp, cr, sr, 0)[3] > low + 1e-7) held = true; else ex.q[j] = now;
  }
  f.plantHeld = held;
  return held || swingHeld;
}
// the push straight up at world point `at` that would lift the machine off the far ends of its tracks (N)
export function liftLimit(ex, at, loadKg = 0) {
  const f = ex.foot, [uMin, uMax, wMax, uc, wc] = f.print, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  const dx = at[0] - ex.pos[0], dz = at[2] - ex.pos[2], u = dx * ch - dz * sh, w = dx * sh + dz * ch;
  const Wt = (GRIP.mass + loadKg) * GRIP.g;
  let lim = Wt;
  if (u > uc) lim = Math.min(lim, Wt * (uc - uMin) / (u - uMin));       // tips about the back ends
  if (u < uc) lim = Math.min(lim, Wt * (uMax - uc) / (uMax - u));       // about the front ends
  if (w > wc) lim = Math.min(lim, Wt * (wc + wMax) / (w + wMax));       // about the far track
  if (w < wc) lim = Math.min(lim, Wt * (wMax - wc) / (wMax - w));
  return Math.max(0, lim);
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
  // the belly's steel sliding round on the dirt as the machine turns on it: mu, and the mean distance of its underside
  // (2.0 by 1.79 m) from its middle, m
  belly: { mu: 0.5, r: 0.7 },
  pull: 0.86,          // travel motors stall at 0.86 x weight (published 183 kN), shared by the two tracks
  looseFull: 0.10,     // m of loose dirt that makes a track fully 'loose'
  L: 3.941,            // nominal contact length (the published 45.1 kPa)
  mass: 21740, g: 9.81,
};
// The two travel speeds (the owner, 2 Dec, answers 3 and 10). The travel motors have two settings: slow, big displacement and
// the full pull above; fast, the same oil through a smaller displacement: faster by fast/slow and pulling less by the same
// share (5.7 against 3.3 km/h: 58 percent of the pull, about 106 kN). In fast, when either motor works over 'down' of its
// relief for 'downT' s (a climb, a push into dirt, a spin turn on firm ground) the machine shifts itself to slow, and back
// to fast once the push it needs would be under 'up' of the fast relief for 'upT' s, like most real ones. ease: how fast
// the top track speed follows a shift (m/s per s). ex.foot.press = [left, right]: each motor's work as a share of its
// relief right now (0 standing, 1 at relief), for the engine and its sound.
export const TRAVEL = { down: 0.8, downT: 0.3, up: 0.6, upT: 1.5, ease: 2.0 };
const FX = [1.4, 0.45, -0.45, -1.4];   // where each track checks for loose dirt (body x)
const VK = new Float64Array(2), VG = new Float64Array(2);
const shear = (x) => (x < 1e-6 ? x / 2 : 1 - (1 - Math.exp(-x)) / x);

// Call right after ex.step: ex.step moved the machine as if the tracks never slipped; this works out how fast each track
// really moves over the ground (weight on it, what it stands on, slope, drag, turning scrape, inertia), and moves the
// machine by that instead. Tracks keep turning while the machine falls behind (spin), the travel motors stall on firm
// ground, and a stopped machine slides back down a face too steep for its grip. ex.foot.slip = [left, right] 0..1.
export function traction(ex, grid, dt, loadKg = 0, dig = null) {
  if (!(dt > 0)) return;
  const f = ex.foot || (ex.foot = { y: ex.pos[1], pitch: 0, roll: 0, clamped: false, clampCount: 0, tipping: false, x: NaN, z: NaN });
  const tv = ex.trackV, G = GRIP, hg = TRACK.halfGauge, gauge = 2 * hg;
  VK[0] = tv[0]; VK[1] = tv[1];                                    // what ex.step just moved the machine by
  if (!f.V || !(Math.abs(ex.pos[0] - f.tx) < 1 && Math.abs(ex.pos[2] - f.tz) < 1)) { f.V = [tv[0], tv[1]]; f.slip = [0, 0]; f.loose = [0, 0]; }   // new or reset
  const p = (f.groundPitch === undefined ? ex.pitch || 0 : f.groundPitch) * D2R, rl = (ex.roll || 0) * D2R, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  const mt = G.mass + loadKg, W = mt * G.g, N = W * Math.cos(p) * Math.cos(rl), ms = mt / 2;
  const wc = Math.max(-hg, Math.min(hg, f.wc || 0));
  const w0 = (f.V[0] - f.V[1]) / gauge, turnSign = w0 / (Math.abs(w0) + 0.05);
  // the dirt's push on the bucket comes through the arm into the machine: its part along the tracks pulls the machine
  // (arm in with the bucket held in hard ground drags the machine to it; pushing out shoves it back), shared by the tracks
  const digPull = dig && dig.F ? (dig.F[0] * ch - dig.F[2] * sh) * DIG_PULL : 0;
  const TV = ex.travel, gearPull = TV ? Math.min(1, TV.slow / Math.max(TV.slow, ex.trackMax)) : 1;   // pull falls as the top speed rises
  const press = f.press || (f.press = [0, 0]), Fm = f.Fm || (f.Fm = [0, 0]);
  // the planted bucket anchors it (plantDrag): the tracks must drag it through the dirt to move (it drove off at full
  // speed with the bucket 70 cm into firm clay: checker, 2 Dec). Against the bucket's speed over the ground, the
  // machine's plus the arm's (pl.ub): arm in pulling the machine to a bucket that stays put drags nothing. Shared by the
  // tracks by the levers: half each driving straight, the turning moment over the gauge in a spin
  let Fa = 0, ub = 0;
  if (f.plant) {
    // the way the bucket would go over the ground: straight, along the tracks; turning (the heading turns at (right -
    // left) / gauge), round the machine, (w, -u). A track up in the air (settle's f.trackOn) drives nothing: both levers forward
    // with one track up is the other track alone, a pivot
    const on = f.trackOn || ON1, t0 = tv[0] * on[0], t1 = tv[1] * on[1];
    const pl = f.plant, r = Math.hypot(pl.u || 0, pl.w || 0), sg = Math.abs(t0 + t1) / 2, tn = Math.abs(t0 - t1) / 2;
    const st = Math.sign(t1 - t0), Ds = plantDrag(ex, Math.sign(t0 + t1), 0), Dt = plantDrag(ex, st * (pl.w || 0), -st * (pl.u || 0));
    Fa = sg + tn > 1e-6 ? (sg * Ds / 2 + tn * Dt * r / gauge) / (sg + tn) : plantDrag(ex) / 2; ub = pl.ub || 0;
  }
  // each track: how loose the ground under it is, and the weight it carries: less what rests on the belly and the bucket,
  // shared by the tracks that touch (settle's f.trackOn) by where the weight is
  const onT = f.trackOn || ON1, b0 = (hg - wc) * onT[0], b1 = (hg + wc) * onT[1], bs = b0 + b1, Nt = N * Math.max(0, 1 - (f.bellyShare || 0) - (f.bucketShare || 0));
  let Mturn = 0;
  for (let s = 0; s < 2; s++) {
    const z = s ? hg : -hg; let lam = 0;
    for (let k = 0; k < FX.length; k++) {
      const cx = grid.cellX(ex.pos[0] + FX[k] * ch + z * sh), cz = grid.cellZ(ex.pos[2] - FX[k] * sh + z * ch);
      if (grid.inside(cx, cz)) lam += Math.min(1, grid.loose[grid.idx(cx, cz)] / G.looseFull);
    }
    lam /= FX.length; f.loose[s] = lam;
    NS2[s] = Math.max(0, Nt * (bs > 1e-9 ? (s ? b1 : b0) / bs : 0));
    Mturn += (G.firm.turn + (G.loose.turn - G.firm.turn) * lam) * NS2[s] * G.L / 4;
  }
  // the turning scrape (skid steer: mu_t x the weight x L / 4, refs soil_and_behaviour.md): what each track carries, and the
  // weight on the belly as its steel sliding round on the dirt about its middle (G.belly). It used the whole weight with
  // the belly or the bucket carrying part of it, or a track up in the air (2 Dec). Each track takes it as a push along
  // itself, one each way, over the gauge
  Mturn += G.belly.mu * N * (f.bellyShare || 0) * G.belly.r;
  for (let s = 0; s < 2; s++) {
    const lam = f.loose[s], mix = (a, b) => a + (b - a) * lam;
    const mu = mix(G.firm.mu, G.loose.mu), K = mix(G.firm.K, G.loose.K), cr = mix(G.firm.roll, G.loose.roll);
    const Ns = NS2[s], H = mu * Ns, cap = G.pull * W / 2 * gearPull;
    const ext = -ms * G.g * Math.sin(p) + (s ? 1 : -1) * Mturn / gauge * turnSign + digPull / 2;   // slope pull + turning scrape + the dig
    // drag comes from the track rolling over the dirt: none for a locked track that slides, less for one that spins
    const vt = tv[s], V0 = f.V[s], LK = G.L / K, hold = H * shear(LK), drag = cr * Ns * vt / (Math.abs(vt) + 0.02) * (1 - f.slip[s]), Fb = (f.bellyF || 0) / 2;
    let V, Fmot = 0;                                                                            // the motor's push this step
    if (vt === 0 && (V0 === 0 || Math.abs(V0) < 1e-4) && Math.abs(ext) <= hold) V = 0;          // brakes on, grip holds: still
    else {
      // backward Euler for this track's half of the machine: m (V - V0)/dt = push(V) + ext - drag; one root, bisect it
      let lo = Math.min(V0, vt) - 3, hi = Math.max(V0, vt) + 3;
      for (let it = 0; it < 26; it++) {
        const Vm = (lo + hi) / 2, i = Math.max(-1, Math.min(1, (vt - Vm) / Math.max(Math.abs(vt), Math.abs(Vm), 0.01)));
        let F = Math.sign(i) * H * shear(Math.abs(i) * LK);
        if (vt !== 0 && F * vt > 0 && Math.abs(F) > cap) F = Math.sign(F) * cap;                 // travel motor at relief
        const g = F + ext - drag - Fb * Vm / (Math.abs(Vm) + 0.02) - Fa * (Vm + ub) / (Math.abs(Vm + ub) + 0.02) - ms * (Vm - V0) / dt;
        if (g > 0) lo = Vm; else hi = Vm;
      }
      V = (lo + hi) / 2;
      if (vt !== 0) { const i = Math.max(-1, Math.min(1, (vt - V) / Math.max(Math.abs(vt), Math.abs(V), 0.01))); Fmot = Math.min(cap, H * shear(Math.abs(i) * LK)) * (i * vt > 0 ? 1 : 0); }
      if (vt === 0 && Math.abs(V) < 1e-4 && Math.abs(ext) <= hold) V = 0;
      // firm ground: the motors stall before the dirt gives, so the track slows with the machine instead of spinning.
      // Only when the motor really is at its limit: fast's lower pull limit sits under loose dirt's grip, and there the
      // track's ordinary 1 to 3 percent slip must not drag it down to the ground's speed (checker, 2 Dec: fast crawled at
      // 1.9 km/h up a 15 deg ramp with 0.1 m of loose and would hardly steer, and never shifted down)
      if (vt !== 0 && H * shear(LK) > cap && Fmot >= cap * 0.999 && Math.abs(vt - V) > 0.005 * Math.abs(vt) && (vt - V) * vt > 0) tv[s] = V + 0.005 * vt;
    }
    VG[s] = V; f.V[s] = V; Fm[s] = Fmot; press[s] = cap > 0 ? Math.min(1, Fmot / cap) : 0;
    f.slip[s] = Math.abs(tv[s]) > 1e-3 ? Math.max(0, Math.min(1, (tv[s] - V) / tv[s])) : 0;
  }
  // replace ex.step's no-slip move (along the new heading, flat) with the real one (along the ground)
  const vk = (VK[0] + VK[1]) / 2, wk = (VK[0] - VK[1]) / gauge, v = (VG[0] + VG[1]) / 2, w = (VG[0] - VG[1]) / gauge;
  ex.pos[0] -= ch * vk * dt; ex.pos[2] += sh * vk * dt;
  ex.heading -= (w - wk) * dt / D2R;
  const h2 = ex.heading * D2R, cp = Math.cos(p);
  ex.pos[0] += Math.cos(h2) * v * cp * dt; ex.pos[2] -= Math.sin(h2) * v * cp * dt;
  f.tx = ex.pos[0]; f.tz = ex.pos[2];
  if (TV) shiftTravel(ex, TV, Math.max(press[0], press[1]), Math.max(Fm[0], Fm[1]) / (G.pull * W / 2 * TV.slow / TV.fast), dt);
}

// the travel motors shift themselves (TRAVEL): work = the harder motor's share of its relief now; atFast = the same push
// as a share of the fast relief. Then the top track speed eases toward the gear's speed (ex.step uses it next step)
function shiftTravel(ex, T, work, atFast, dt) {
  if (T.want === 'slow') { T.gear = 'slow'; T.hard = 0; T.easy = 0; }
  else if (T.gear === 'fast') {
    T.easy = 0; T.hard = work > TRAVEL.down ? T.hard + dt : 0;
    if (T.hard >= TRAVEL.downT) { T.gear = 'slow'; T.hard = 0; T.shifts++; }
  } else {
    T.hard = 0; T.easy = atFast < TRAVEL.up ? T.easy + dt : 0;
    if (T.easy >= TRAVEL.upT) { T.gear = 'fast'; T.easy = 0; T.shifts++; }
  }
  const top = T[T.gear] || T.fast;
  ex.trackMax += Math.max(-TRAVEL.ease * dt, Math.min(TRAVEL.ease * dt, top - ex.trackMax));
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
  // Loose dirt under the tracks. A broad layer or pile carries the 21 t machine (45 kPa under the tracks): it packs down
  // by `pack` x its loose depth (loose fill settles 10-20% under a tracked machine; only its top `deep` m packs, the
  // weight fades below that) and the machine sits on top. A point or a narrow ridge can't carry it (loose dirt with free
  // sloping sides spreads): the track comes down, pushing the dirt out to the sides, until enough dirt bears (`bear`,
  // worked out in bearRows and bearAt from the shape of the dirt, never from its depth or from it lying on a slope):
  // - across: the dirt under a track is taken in strips `across` m wide (the 0.6 m shoe and 0.6 m each side, checked
  //   every `step` m). A strip carries at its height pressed flat, let down (1 - mix) of the way to its lowest point:
  //   a ridge is crushed until it is about three shoe widths wide on top (a 1 m ridge under one track ends about 0.45 m).
  // - along: loose dirt carries about 75 kPa, so one spot takes the whole machine only with `along` m of track bearing
  //   on it (more than the track is long), and the machine does stand on one spot whenever it rocks over a heap. A
  //   support point comes down to the height that `share` of the strips within along / 2 of it reach.
  // - dirt can't be squeezed out from under a 0.6 m shoe for ever: the last `floor` m of it stays under the track
  //   (a pad about a quarter of the shoe's width thick), so small heaps still lift the machine a little.
  // History: with no give a 1 m cone stood the machine on its nose (34 deg); a flat 70% give for any deep loose dirt
  // stopped that but sank the machine 0.7 m into a 1 m fill.
  pack: 0.15,
  deep: 1.0,                           // m: a 15 cm rut at most from packing, however deep the fill
  bear: { share: 0.75, mix: 0.3, along: 4.8, across: 1.8, step: 0.3, floor: 0.15 },
  packT: 0.12,                         // s: how fast the dirt goes down and out as the weight comes on it (moving or not)
  clear: 0.005,                        // m: loose dirt standing this far above the track's underside gets pushed aside
};
// The belly: the carbody between the tracks (collision_v6.json "carbody and X-frame", EX_Root frame). Its underside is
// flat `y` m over the shoes for body x within +-flat, rising to `yEnd` at +-x1; between the tracks |z| < halfW (the
// track shoes' inner edges). Loose dirt standing above it is shoved out of its way: ahead when the machine drives, out
// the nearer end when it stands; the dirt it shoves holds the machine back like a dozer blade (width x loose weight x
// depth^2 x 1.6, the same soil wedge sum as the bucket's), depth = how far the dirt just ahead stands over the underside,
// on average across the belly's width (a blade's load is the whole face of dirt it meets, not its highest point).
// top: shoved ahead, the dirt heaps up in front of the belly to at most this high over the shoes (the carbody's top): from
// the underside's end it rises away from the belly at the loose resting angle to that top, then falls away (the belly is
// open underneath: banked against its end higher than the underside, the dirt's slide poured it straight back under the
// nose, 46 to 60 cm deep). Put all on one row of cells, it stood up in a wall over 2 m high; stacked where there was no
// room, in spikes up to the house: with no room it goes out to the side along the heap's ridge, or stays
// rest: dirt standing this far into the belly after the shove (it had no room) holds the machine up (settle)
export const BELLY = { x1: 1.0, flat: 0.74, y: 0.37, yEnd: 0.51, top: 1.0, halfW: TRACK.halfGauge - TRACK.shoeW / 2, edge: 0.05, ahead: 0.5, rho: 1600, wedge: 1.6, clear: 0.005, rest: 0.02 };
const bellyY = (u) => { const a = u < 0 ? -u : u; return a <= BELLY.flat ? BELLY.y : BELLY.y + (a - BELLY.flat) / (BELLY.x1 - BELLY.flat) * (BELLY.yEnd - BELLY.y); };
const OUT = { loose: 0, top: 0, bank: 0 };
const REF = new WeakMap();   // grid -> surface height each pressed cell started from (NaN = never pressed)
const L0 = new WeakMap();    // grid -> loose depth each pressed cell had then (how deep a heap it is)
export function pressed(grid) { return REF.get(grid) || null; }
// bank m3 the tracks have pressed out of their ruts so far (pushed aside as loose): grid.totals() counts it as dug, the
// game's dirt book takes it back off (it was never dug). forgetPressed: the ground was reshaped, start both records over
const PB = new WeakMap();
export function pressedBank(grid) { return PB.get(grid) || 0; }
export function forgetPressed(grid) { REF.delete(grid); L0.delete(grid); PB.delete(grid); TREAD.delete(grid); }
// the way each cell's shoes ran when the tracks last pressed it (radians, the machine's heading; NaN: never): the drawn
// tread marks (js/main.js, js/dirtlook.js). Drawing only
const TREAD = new WeakMap();
export function treads(grid) { return TREAD.get(grid) || null; }
// ground colour term: pressed ground a little darker (d = how far a cell sits below where it was first pressed)
export function pressShade(d) { return d > 0.002 && d < 0.2 ? 1 - 0.15 * Math.min(1, d / 0.03) : 1; }

// Call after settle. Presses each track's contact run after every shoe pitch of track travel (spinning counts: it churns),
// and every frame pushes out to the sides any loose dirt standing above where the track's underside is settling to
// (PRESS.bear: packed fill, a flattened point), so the dirt you see matches where the machine sits.
export function stamp(ex, grid, dt) {
  const f = ex.foot; if (!f || !(dt > 0)) return;
  const sd = f.stampD || (f.stampD = [0, 0]);
  for (let s = 0; s < 2; s++) {
    sd[s] += Math.abs(ex.trackV[s]) * dt;
    if (sd[s] >= PRESS.every) { stampTrack(ex, grid, s, sd[s] / (TRACK.x1 - TRACK.x0)); sd[s] = 0; }
    stampTrack(ex, grid, s, 0, dt);
  }
  stampBelly(ex, grid);
}
// The belly shoves the loose dirt standing over its underside (where the machine is settling to, as the tracks do) out
// along the machine: ahead of it when it drives (forward or back: the front or back of the belly), to the nearer end when
// it stands, where the dirt can lie (roomAlong: else it stays, the belly resting in it). Firm ground (bank) is never
// shoved. Sets ex.foot.bellyF (N): what the dirt just ahead of the belly holds the machine back with (traction).
function stampBelly(ex, grid) {
  const f = ex.foot, B = BELLY, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h), { bank, loose } = grid;
  // against the plane the tracks alone give (settle's f.tPlane): what rests on the belly is what this leaves
  const P = f.tPlane, fy = P ? P[0] : f.y, tsu = P ? P[1] : Math.tan(f.pitch * D2R), tsw = P ? P[2] : -Math.tan(f.roll * D2R) / Math.cos(f.pitch * D2R);
  const v = f.V ? (f.V[0] + f.V[1]) / 2 : 0, dir = v > 0.02 ? 1 : v < -0.02 ? -1 : 0;
  const R = B.x1 + B.ahead + B.edge;
  let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
  for (let k = 0; k < 4; k++) {
    const u = k & 1 ? R : -R, w = k & 2 ? B.halfW : -B.halfW, x = ex.pos[0] + u * ch + w * sh, z = ex.pos[2] - u * sh + w * ch;
    X0 = Math.min(X0, x); X1 = Math.max(X1, x); Z0 = Math.min(Z0, z); Z1 = Math.max(Z1, z);
  }
  const cx0 = Math.max(0, grid.cellX(X0)), cx1 = Math.min(grid.nx - 1, grid.cellX(X1)), cz0 = Math.max(0, grid.cellZ(Z0)), cz1 = Math.min(grid.nz - 1, grid.cellZ(Z1));
  let load = 0, nAhead = 0;
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    const dx = grid.wx(cx) - ex.pos[0], dz = grid.wz(cz) - ex.pos[2], u = dx * ch - dz * sh, w = dx * sh + dz * ch;
    if (w < -B.halfW || w > B.halfW || u < -R || u > R) continue;
    const i = grid.idx(cx, cz), L = loose[i], ends = u > B.x1 || u < -B.x1;
    if (ends && dir && u * dir > B.x1 && u * dir <= B.x1 + B.ahead) nAhead++;
    if (!(L > 0)) continue;
    // the dirt just ahead of the belly, over the height its underside meets it at: the load it is shoving
    const y = fy + tsu * u + tsw * w + (ends ? B.yEnd : bellyY(u)), over = bank[i] + L - y;
    if (ends) { if (dir && u * dir > B.x1 && u * dir <= B.x1 + B.ahead && over > 0) load += over; continue; }
    if (over < B.clear) continue;
    const d = Math.min(L, over), side = dir || (u >= 0 ? 1 : -1);
    // out past the belly's end, under a face rising from the underside's end at the loose resting angle (so it never
    // slumps back in); driving, that face tops out at the belly's top and falls away (the load in front of it). No room
    // within 1.5 m: driving, out to the side along that heap's ridge; else it stays (never stacked over the face)
    const y0 = fy + tsu * side * B.x1 + tsw * w - d;
    const j = roomAlong(grid, ex, ch, sh, w, side, y0 + B.yEnd, dir ? y0 + B.top : Infinity);
    if (j < 0) continue;
    grid.removeTop(i, d, OUT); grid.addLoose(j, OUT.loose, OUT.top, OUT.sand);
  }
  load = nAhead ? load / nAhead : 0;   // the mean depth over the cells just ahead
  f.bellyF = load > 0 ? 2 * B.halfW * B.rho * GRIP.g * load * load * B.wedge : 0;
}
// Where dirt shoved out of the belly can lie: the first cell, going out along the machine past the belly's end (side +1
// front, -1 back) at offset w across, under a face that starts at height yEnd at the belly's end (less what is being
// added) and rises at the loose resting angle, up to yTop and then falling again at that angle (yTop Infinity: it only
// rises, as roomBeside); with a top and no room along: out sideways (away from the middle) along that ridge, no higher than
// yTop (as a blade spills a windrow off its end). -1 = no room within 1.5 m
function roomAlong(grid, ex, ch, sh, w, side, yEnd, yTop) {
  const { bank, loose, dx, tanL } = grid;
  const at = (u, wq) => { const kx = grid.cellX(ex.pos[0] + u * ch + wq * sh), kz = grid.cellZ(ex.pos[2] - u * sh + wq * ch); return grid.inside(kx, kz) ? grid.idx(kx, kz) : -1; };
  for (let q = 0; q < 30; q++) {
    const s = BELLY.edge + q * dx, k = at(side * (BELLY.x1 + s), w);
    if (k < 0) return -1;
    if (bank[k] + loose[k] <= Math.min(yEnd + s * tanL, 2 * yTop - yEnd - s * tanL)) return k;
  }
  if (yTop === Infinity) return -1;
  // the ridge, 5 cm further out: that keeps it past the ends of the track shoes (1.71 m front, 1.73 m back; it lands from
  // 1.74 m after cell rounding), so the tracks meet it as a windrow ahead instead of having it put under them
  const u = side * (BELLY.x1 + BELLY.edge + Math.max(0, yTop - yEnd) / tanL), out = w < 0 ? -1 : 1;
  for (let q = 1; q <= 30; q++) {
    const k = at(u, w + out * q * dx);
    if (k < 0) return -1;
    if (bank[k] + loose[k] <= yTop) return k;
  }
  return -1;
}
// frac: share of a track length travelled (rut press); pushDt > 0 instead: this frame's push of loose dirt down to the underside
function stampTrack(ex, grid, s, frac, pushDt = 0) {
  let ref = REF.get(grid), l0 = L0.get(grid);
  if (!ref) { ref = new Float32Array(grid.n).fill(NaN); REF.set(grid, ref); }
  if (!l0) { l0 = new Float32Array(grid.n); L0.set(grid, l0); }
  let tw = TREAD.get(grid); if (!tw) { tw = new Float32Array(grid.n).fill(NaN); TREAD.set(grid, tw); }
  const f = ex.foot, zc = s ? TRACK.halfGauge : -TRACK.halfGauge, hw = TRACK.shoeW / 2, h = ex.heading * D2R, ch = Math.cos(h), sh = Math.sin(h);
  const su = Math.tan((ex.pitch || 0) * D2R), sw = -Math.tan((ex.roll || 0) * D2R) / Math.cos((ex.pitch || 0) * D2R);
  // the underside the machine is settling to (settle's target, not where the easing has got to: a track still rising onto a
  // pile must not dig away the dirt it is about to stand on)
  const tsu = Math.tan(f.pitch * D2R), tsw = -Math.tan(f.roll * D2R) / Math.cos(f.pitch * D2R), kq = pushDt ? 1 - Math.exp(-pushDt / PRESS.packT) : 0;
  const slip = f0(f.slip, s), churn = 1 + PRESS.churn * slip, { bank, loose } = grid;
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
    const i = grid.idx(cx, cz), L = loose[i], surf = bank[i] + L;
    let d;
    if (pushDt) {
      // loose dirt above the underside goes down with it: the first PRESS.pack of its depth is the dirt packing, the rest
      // flows out to the sides (on the books all of it lands beside the shoe: the grid has no packed dirt). Firm ground stays
      if (!(L > 0)) continue;
      const over = surf - (f.y + tsu * u + tsw * w);
      if (over < PRESS.clear) continue;
      if (isFresh(ref[i], l0[i], surf, bank[i])) { ref[i] = surf; l0[i] = L; }
      d = Math.min(L, over * kq);
    } else {
      if (surf < ex.pos[1] + su * u + sw * w - 0.03) continue;                  // in a dip the track bridges: not touching
      // how far this cell may go down: a deep loose layer (its loose depth when first pressed: l0) packs further
      const lam = Math.min(1, L / 0.10);
      const fresh = isFresh(ref[i], l0[i], surf, bank[i]);
      let cap = capOf(fresh ? L : l0[i], lam, churn);
      const a = (PRESS.firm.first + (PRESS.loose.first - PRESS.firm.first) * lam) / (PRESS.firm.cap + (PRESS.loose.cap - PRESS.firm.cap) * lam);
      if (fresh || !(ref[i] - surf < cap + 0.02)) { ref[i] = surf; l0[i] = L; cap = capOf(L, lam, churn); }   // new ground here (dumped on, dug out, backfilled): start over
      tw[i] = h;
      d = (cap - (ref[i] - surf)) * (1 - Math.pow(1 - a, frac));
    }
    if (d <= 1e-5) continue;
    grid.removeTop(i, d, OUT); pb += OUT.bank;
    if (pushDt) {
      // pushed further down than packing and ruts explain (the top of a point flowed aside): what is left is pressed
      // dirt at its new height, so it gives no more until fresh dirt lands on it (kept as: it stood `cap` higher and deeper)
      const Ln = loose[i], sn = bank[i] + Ln, lam = Math.min(1, Ln / 0.10);
      if (ref[i] - sn > capOf(l0[i], lam, 1)) { const cap = capOf(Ln, lam, 1); l0[i] = Ln + cap; ref[i] = sn + cap; }
    }
    // push it out past the nearer shoe edge: dirt from the middle of the shoe goes furthest
    const side = e < 0 ? -1 : 1, wo = zc + side * (hw + PRESS.edge + (hw - Math.abs(e)) * 0.8);
    let j = grid.idx(Math.max(0, Math.min(grid.nx - 1, grid.cellX(ex.pos[0] + u * ch + wo * sh))), Math.max(0, Math.min(grid.nz - 1, grid.cellZ(ex.pos[2] - u * sh + wo * ch))));
    if (pushDt) {
      // it goes where it can lie: on that side, or on the other when that side is full (between the tracks fills up)
      const top = f.y + tsu * u - d;
      let k = roomBeside(grid, ex, u, ch, sh, zc + side * hw, side, wo, top + tsw * (zc + side * hw));
      if (k < 0) k = roomBeside(grid, ex, u, ch, sh, zc - side * hw, -side, zc - side * (hw + PRESS.edge), top + tsw * (zc - side * hw));
      if (k >= 0) j = k;
    }
    grid.addLoose(j, OUT.loose, OUT.top, OUT.sand);
  }
  if (pb > 0) PB.set(grid, (PB.get(grid) || 0) + pb);
}
const f0 = (a, s) => (a ? a[s] : 0);
// Where dirt pushed out from under a shoe can lie: the first cell, going out from w0 (side: -1 left, +1 right; u, w = level
// offsets from the machine), where it fits under a face rising from the shoe edge (at `edge`, underside height `y` less
// what is being added) at the angle loose dirt rests at. Dropped any steeper it slumps straight back under the track and
// is pushed out again, for ever: the ground round a parked machine never came to rest. -1 = no room within 1.5 m, or
// before the machine's centre line (past it is the other track's side: the two would throw the dirt back and forth)
function roomBeside(grid, ex, u, ch, sh, edge, side, w0, y) {
  const { bank, loose, dx, tanL } = grid;
  for (let q = 0; q < 30; q++) {
    const w = w0 + side * q * dx, kx = grid.cellX(ex.pos[0] + u * ch + w * sh), kz = grid.cellZ(ex.pos[2] - u * sh + w * ch);
    if (w * edge <= 0 || !grid.inside(kx, kz)) return -1;
    const k = grid.idx(kx, kz);
    if (bank[k] + loose[k] <= y + (w - edge) * side * tanL) return k;
  }
  return -1;
}
// A track support point at (x, z) on loose dirt: how far it comes down by packing alone (m; 0 on firm ground), when that
// is all there is to it (firm ground, or a layer too thin to squeeze out: nothing more to work out, so the machine on
// the firm pad pays nothing). Otherwise -1, with GV = [top of the dirt, packing still to come, loose depth] there: the
// point comes down to where enough dirt bears (bearRows, bearAt).
function looseGive(grid, x, z) {
  const cx = grid.cellX(x), cz = grid.cellZ(z);
  if (!grid.inside(cx, cz)) return 0;
  const c = grid.idx(cx, cz), L = grid.loose[c];
  if (!(L > 0)) return 0;
  const ref = REF.get(grid), top = grid.bank[c] + L;
  const rc = Math.max(0, Math.min(L, !ref || isFresh(ref[c], L0.get(grid)[c], top, grid.bank[c]) ? packOf(L) : packOf(L0.get(grid)[c]) - (ref[c] - top)));
  if (L - rc <= PRESS.bear.floor) return rc;
  GV[0] = top; GV[1] = rc; GV[2] = L;
  return -1;
}
// One track's loose dirt as NR strips across it, each `across` m wide (PRESS.bear), for bearAt. A strip carries at the
// height of a straight edge laid across it (its dirt pressed flat; the dirt under the shoe counted where it packs down
// to), let down by (1 - mix) of the way to where the edge would touch dirt the whole width. The edge lies as the track
// does (tsw, and tsu along: the tilt the machine is coming to, as slopes), but never steeper than the dirt beside the
// track itself lies: so flat or evenly sloping dirt, at any angle, carries at its own surface, a track meeting a heap
// at an angle crushes into it, and a tilted track on level dirt is measured against the level dirt (measured against
// its own tilt it kept digging its low end in). tsu, tsw NaN (a snap) = as the dirt lies. px, pz = the machine; ch, sh
// its heading; u = body x * cp + k along; w = the track's offset across. Fills RX (body x), RV (strip height less
// RB * u) and returns how many strips are on the dirt grid. No allocations; runs only when a track point stands on
// loose dirt thick enough to squeeze out (about 1.5 millionths of a second a track).
function bearRows(grid, px, pz, ch, sh, cp, k, w, tsu, tsw) {
  const { bank, loose, nx, nz } = grid, B = PRESS.bear, ref = REF.get(grid), l0 = L0.get(grid), inv = 1 / grid.dx, gx0 = grid.x0, gz0 = grid.z0;
  const hw = TRACK.shoeW / 2, st = B.step, nb = Math.round(B.across / st / 2), dxr = (TRACK.x1 - TRACK.x0) / NR;
  let n = 0, su = 0;
  for (let r = 0; r < NR; r++) {
    const xb = TRACK.x0 + (r + 0.5) * dxr, u = xb * cp + k, x = px + u * ch + w * sh, z = pz - u * sh + w * ch;
    const cx = Math.round((x - gx0) * inv), cz = Math.round((z - gz0) * inv);
    if (cx < 0 || cz < 0 || cx >= nx || cz >= nz) continue;
    const base = bank[cz * nx + cx];   // a hole beside the track counts as empty, no deeper than the firm ground under the track
    let m = 0, mb = 0, sy = 0, sb = 0, sby = 0, sbb = 0;   // sums over the dirt beside the shoe (it is not cut by the track)
    for (let ib = -nb; ib < nb; ib++) {
      const b = (ib + 0.5) * st, jx = Math.round((x + b * sh - gx0) * inv), jz = Math.round((z + b * ch - gz0) * inv);
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz || m >= CV.length) continue;
      const j = jz * nx + jx, Lj = loose[j];
      let y = bank[j] + Lj;
      if ((b < 0 ? -b : b) < hw) { if (Lj > 0) { const q = !ref || isFresh(ref[j], l0[j], y, bank[j]) ? packOf(Lj) : packOf(l0[j]) - (ref[j] - y); if (q > 0) y -= q < Lj ? q : Lj; } }   // under the shoe: where it packs down to
      else { mb++; sy += y; sb += b; sby += b * y; sbb += b * b; }
      CV[m] = y > base ? y : base; CB[m] = b; m++;
    }
    if (m < 2) continue;
    // the straight edge across: as the track lies, no steeper than the dirt beside it
    const den = sbb - sb * sb / (mb || 1), lie = mb > 2 && den > 1e-9 ? (sby - sb * sy / mb) / den : 0, sl = tsw !== tsw ? lie : lie * tsw <= 0 ? 0 : Math.abs(tsw) < Math.abs(lie) ? tsw : lie;
    let mid = 0, low = Infinity;
    for (let q = 0; q < m; q++) { const d = CV[q] - sl * CB[q]; mid += d; if (d < low) low = d; }
    mid /= m;
    RX[n] = xb; RU[n] = u; RV[n] = mid + (1 - B.mix) * (low - mid); RM[n] = mb ? sy / mb : mid; su += u; n++;
  }
  // along the track the same: as the track lies, no steeper than the dirt beside it (least squares over the strips)
  let suu = 0, suv = 0;
  for (let q = 0; q < n; q++) { const d = RU[q] - su / n; suu += d * d; suv += d * RM[q]; }
  const lie = n > 2 && suu > 1e-9 ? suv / suu : 0, sl = tsu !== tsu ? lie : lie * tsu <= 0 ? 0 : Math.abs(tsu) < Math.abs(lie) ? tsu : lie;
  for (let q = 0; q < n; q++) RV[q] -= sl * RU[q];
  RB = sl;
  return n;
}
// The height a track support point at body x = xb (level offset u) comes down to on loose dirt: of the strips within
// along / 2 of it (bearRows; n of them) the height that `share` reach (a short partial sort). own = the point's own
// packed height, which is the answer when there are no strips.
function bearAt(xb, u, n, own) {
  const half = PRESS.bear.along / 2;
  let m = 0;
  for (let q = 0; q < n; q++) if (RX[q] >= xb - half && RX[q] <= xb + half) CV[m++] = RV[q];
  if (!m) return own;
  const kth = m - Math.ceil(PRESS.bear.share * m - 1e-9);
  for (let a = 0; a <= kth; a++) { let lo = a; for (let j = a + 1; j < m; j++) if (CV[j] < CV[lo]) lo = j; const t = CV[a]; CV[a] = CV[lo]; CV[lo] = t; }
  return CV[kth] + RB * u;
}
// how far a cell under a track may be pressed down: firm till to loose (lam 0..1), a deep loose layer further (L: its loose depth)
const capOf = (L, lam, churn) => (PRESS.firm.cap + (Math.max(PRESS.loose.cap, packOf(L)) - PRESS.firm.cap) * lam) * churn;
// how far L m of loose dirt packs down under a track: the weight fades with depth, so only the top PRESS.deep m of it packs
const packOf = (L) => PRESS.pack * (L < PRESS.deep ? L : PRESS.deep);
// the pressed record of a cell (ref: where its top stood when first pressed, l0: its loose depth then) no longer holds:
// never pressed, dumped on above where it stood, or the firm ground under it dug away since (a trench, backfilled or not)
const isFresh = (ref, l0, surf, bank) => !(ref >= surf) || ref - l0 - bank > 0.2;

// the 8 corners of the two flat shoe runs, in the world (tests and probes)
export function trackCorners(ex) {
  const out = [];
  for (const z of [-TRACK.halfGauge - TRACK.shoeW / 2, -TRACK.halfGauge + TRACK.shoeW / 2, TRACK.halfGauge - TRACK.shoeW / 2, TRACK.halfGauge + TRACK.shoeW / 2])
    for (const x of [TRACK.x0, TRACK.x1]) out.push(bodyToWorld(ex, x, 0, z));
  return out;
}
