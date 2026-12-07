// The top of the load in the bucket, moved by gravity (the study of 4 Dec evening: autopilot/research/soil_physics_study.md;
// the grain model in dev/study/). Drawing only: how much is in the bucket is dirt.js's; this says where it lies.
//
// the owner, on green-73 (scored 8+, "still not really satisfied"): as the bucket curls, the dirt in it is "perfectly being level
// ... that's not possible". It was: the drawn top was a shape picked by the fill alone (a flat face at the brim, then a dome
// rising evenly). What a real bucket does (the grain model on our own bucket and dig path, and the bucket-filling papers):
//   - the dirt comes in over the teeth. The first of it runs down the floor and stops there (it then rides with the bucket:
//     the dead load); later dirt piles up at the lip end. The top is a slope high at the teeth and low at the back.
//   - while the bucket turns, wherever the top is steeper than the dirt can stand (against the gravity the load feels: the
//     bucket's own acceleration counts), it gives way and slides downhill over the core, and it stops at a lower angle
//     (damp dirt gives way at about STAND, stops at about REST). The gap between the two is why it goes in surges, then holds.
//   - what lies under the sliding skin rides with the bucket. Nothing drains level.
// The model: a height field on the load look's own points (t along the mouth line from the back top edge E1 to the lip E2,
// y across): H = the top's height over the mouth line along n (out of the bucket +), F = the steel under it (H = F: none).
// Neighbouring tops steeper than the angle (in the world) pass dirt downhill; sliding conserves the dirt. What comes in is
// laid on by the lip; what goes out without a dump (a spill, the cut's noise) is taken off the top.
// Plain numbers (no THREE): dev/test_load.mjs checks it through the load look, the same code the page draws with;
// dev/study/game_profile.mjs measures it on the game's own dig against the grain model (dev/study/measure.mjs).

const D2R = Math.PI / 180;
const h32 = (n) => { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// L: the load look after prepare (T, Y, F, Ed, E1, n, mx, my, NU, NW, halfW, Lc, vCav).
export function makeHeap(L, opt = {}) {
  const NU = L.NU, NW = L.NW, N = NU * NW;
  // the angles: damp dirt stands to STAND before it gives way and slides down to REST; sand (by its share) STAND_S, REST_S
  // (5 Dec: 44 and 34, was 50 and 36: a full real bucket is a rounded mound, its sides 35-45 deg, research/item1_load.md)
  const STAND = opt.stand ?? 44, REST = opt.rest ?? 34, STAND_S = opt.standSand ?? 34, REST_S = opt.restSand ?? 30;
  const FILM = 0.008;    // the film that sticks to the steel and never slides (m)
  const VMAX = opt.vmax ?? 1.1;   // a top rises or falls at most this fast by sliding (m/s): it slides, it does not jump
  const SWEEPS = 4, SWEEPS_MAX = 16;   // passes a frame: more while a lot is still sliding (a gulp coming in)
  // the load feels the bucket's acceleration (a swing leans it), but damp dirt takes time to start moving: the push of the
  // acceleration comes in over UP_TAU seconds (a jerk does not slosh it). The bucket's own turning is felt at once.
  const UP_TAU = opt.upTau ?? 0.3;
  // going out over an edge (a dump, a spill): the dirt farthest back (from the lip, along the mouth) leaves first, within
  // about OUT_LAM of the farthest (see the taking-off in sub)
  const OUT_LAM = opt.outLam ?? 0.15;
  const IN_LAM = 0.15;   // dirt shoved back from a full lip goes into the room nearest it, within about this (m)
  // the rim: over the mouth line a heap meets the rim no steeper than the bucket holds it (dirt.js: holdDeg, the damp load's
  // cohesion lets a rim of it stand steep); more than that by the edge goes back in to the next point inward, by the same
  // sliding (not all at once: a chain of pushes in one pass piled the lot on the middle of the mouth)
  const RIM_TAN = Math.tan((opt.rimDeg ?? 50) * D2R);
  const UPN_MIN = 0.35;   // the mouth turned sideways or down: the soil round it (or the steel) holds the load in
  // The mouth upright or facing down (a dump): dirt standing proud of the mouth has only air and the dirt below it under it,
  // so it shears off and goes first; the teeth hold a lump about their own height by the lip (KEEP_LAM deep). The grain
  // model, clay: the cap past the mouth stood to a mouth tilt of 75 deg, was going at 85 and gone just past upright
  // (14.1 -> 14.3 s, the middle 10-24 cm -> 0-4 cm) while 26 cm stayed by the teeth, then 9-16, then 5-10 as it emptied.
  // Without this the height field (which cannot hang under itself, so it stops sliding with the mouth down) kept a cap
  // 35-42 cm out past the mouth in mid-air to the end of the dump. HANG_UN: the mouth's up-share where it starts (about 80 deg).
  const HANG_UN = opt.hangUn ?? 0.17, KEEP_LAM = 0.1;   // (hangUn 0: off, for the checks)
  // While the bucket cuts, gravity is not what moves the dirt in it: the soil is shoved in over the teeth by the bucket's
  // own travel and packs back into the bowl from the lip (the grain model: a face about PUSH_DEG off the mouth line,
  // high at the lip, the back of the bowl filled last, so a bucket struck full is not a level brim). So while it cuts
  // (push 1, eased by the caller), "downhill" is into the bowl away from the lip, and the shoved dirt gives way easily
  // (STAND_P, REST_P); as the cut stops it hands over to the real gravity.
  const PUSH_DEG = opt.pushDeg ?? 45, STAND_P = opt.standP ?? 12, REST_P = opt.restP ?? 6;
  const H = new Float32Array(N), fl = new Float32Array(N), mv = new Float32Array(N), hw = new Float64Array(N);
  const pi = [], pj = [];
  for (let a = 0; a < NU; a++) for (let b = 0; b < NW; b++) {
    const i = a * NW + b;
    if (a + 1 < NU) { pi.push(i); pj.push(i + NW); }
    if (b + 1 < NW) { pi.push(i); pj.push(i + 1); }
  }
  const PI = Int32Array.from(pi), PJ = Int32Array.from(pj), NP = PI.length;
  const ring = []; for (let a = 0; a < NU; a++) for (let b = 0; b < NW; b++) if (a === 0 || a === NU - 1 || b === 0 || b === NW - 1) ring.push(a * NW + b);
  const RING = Int32Array.from(ring);   // the points round the mouth's edge: the rim
  // each point's neighbours and how high over the mouth line the rim lets it stand
  const NB = new Int32Array(N * 4).fill(-1), RIM = new Float32Array(N);
  for (let a = 0; a < NU; a++) for (let b = 0; b < NW; b++) {
    const i = a * NW + b;
    if (a > 0) NB[4 * i] = i - NW; if (a + 1 < NU) NB[4 * i + 1] = i + NW; if (b > 0) NB[4 * i + 2] = i - 1; if (b + 1 < NW) NB[4 * i + 3] = i + 1;
    RIM[i] = L.rimS ? L.rimS[i] : 0.01 + RIM_TAN * L.Ed[i];
  }
  const KEEP = new Float32Array(N);   // how far proud of the mouth the teeth hold dirt with the mouth down
  for (let i = 0; i < N; i++) KEEP[i] = Math.min(RIM[i], Math.max(0.005, L.lipH ?? 0) * Math.exp(-(1 - L.T[i]) * L.Lc / KEEP_LAM));
  // the grid's own bowl volume (under the mouth line), against the bucket's: fill -> the field's units (metres x points)
  let vGrid = 0; for (let i = 0; i < N; i++) vGrid += Math.max(0, -L.F[i]);
  const kVol = vGrid / Math.max(1e-6, L.vCav);
  // where the dirt comes in: by the lip, in clumps across the width that differ every bite
  const inW = new Float32Array(N);
  // ... and in shoves: the cut face shears off a slab at a time (a chip about as long as the cut is deep: every 0.2 to 0.4 s
  // at digging speeds), and each comes over the lip in its own lane across the width, then is shoved back along that lane.
  // So a spot rises in jumps when a shove lands on or reaches it and hardly between, not a steady creep everywhere at once
  // (the owner, 4 Dec: the fill must never rise like water in a cup). SHOVE_W: the lane's half-width (m); SHOVE_BASE: the
  // share laid on everywhere else (dirt also rolls in round the slabs). The sequence differs every bite. Only while it
  // cuts (by the shove): dirt that comes in otherwise is not sheared off a face.
  const SHOVE_W = opt.shoveW ?? 0.18, SHOVE_BASE = opt.shoveBase ?? 0.05, shW = new Float32Array(N);
  let shK = -1, shEnd = 0;
  const shove = (k) => {   // the k-th shove of this bite: its lane and how long it lasts
    const r1 = h32(hp.bite * 997 + k * 31 + 1), r2 = h32(hp.bite * 997 + k * 31 + 2), r3 = h32(hp.bite * 997 + k * 31 + 3);
    const yc = (2 * r1 - 1) * 0.8 * L.halfW, wd = SHOVE_W * (0.7 + 0.6 * r2);
    for (let i = 0; i < N; i++) { const d = (L.Y[i] - yc) / wd; shW[i] = SHOVE_BASE + Math.exp(-d * d); }
    return 0.2 + 0.2 * r3;
  };
  const hp = {
    H, flow: fl, moved: 0, still: true, kVol, up: [0, 1, 0], bite: 0,
    reset() { H.set(L.F); fl.fill(0); hp.moved = 0; hp.still = true; hp.aS = null; hp.wantWas = 0; hp.tIn = 0; shK = -1; shEnd = 0; },
    volume() { let v = 0; for (let i = 0; i < N; i++) v += H[i] - L.F[i]; return v / kVol; },
    newBite(nb) {
      hp.bite = nb; hp.tIn = 0; shK = -1; shEnd = 0;
      const k1 = 2 + Math.floor(3 * h32(nb * 7 + 1)), ph = 6.283 * h32(nb * 7 + 2), lean = 0.5 * (2 * h32(nb * 7 + 3) - 1);
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const yy = L.Y[i] / L.halfW, t = L.T[i];
        const c = 0.55 + 0.45 * Math.sin(k1 * 1.7 * yy + ph) + lean * yy;
        inW[i] = smooth(0.62, 0.92, t) * Math.max(0.1, c); sum += inW[i];
      }
      for (let i = 0; i < N; i++) inW[i] /= sum;
    },
  };
  hp.reset(); hp.newBite(0);

  // the world's up as the load feels it (gravity plus the bucket's acceleration, the acceleration eased over h seconds),
  // in the bucket's frame (x, y profile, z across)
  const upIn = (bk, h, out) => {
    const B = bk.basis(), g = bk.gEff || [0, -9.81, 0], a = hp.aS;
    if (a) { const k = 1 - Math.exp(-h / UP_TAU); a[0] += (g[0] - a[0]) * k; a[1] += (g[1] + 9.81 - a[1]) * k; a[2] += (g[2] - a[2]) * k; }
    else hp.aS = [g[0], g[1] + 9.81, g[2]];
    const gx = hp.aS[0], gy = hp.aS[1] - 9.81, gz = hp.aS[2], gl = Math.hypot(gx, gy, gz) || 1;
    out[0] = -(gx * B.ex[0] + gy * B.ex[1] + gz * B.ex[2]) / gl;
    out[1] = -(gx * B.ey[0] + gy * B.ey[1] + gz * B.ey[2]) / gl;
    out[2] = -(gx * B.ez[0] + gy * B.ez[1] + gz * B.ez[2]) / gl;
    return out;
  };
  const up = [0, 1, 0];

  // one frame: target = the dirt in the bucket (m3), dt (s), sand = its sand share, push = the shove while it cuts (0 to 1).
  // It runs in steps of a 60th of a second, so it is the same at any frame rate. No top rises or falls faster than VMAX
  // by sliding, nor faster than IN_MAX or OUT_MAX by dirt laid on or leaving (a gulp, a dump): the drawing trails the
  // physics' fill by a few frames, it never jumps.
  const H_STEP = 1 / 60, IN_MAX = opt.inMax ?? 1.1, OUT_MAX = opt.outMax ?? 1.1;
  const dH = new Float32Array(N), dQ = new Float32Array(N);
  hp.step = (bk, target, dt, sand = 0, push = 0) => {
    const want = Math.max(0, target) * kVol;
    hp.moved = 0; hp.mA = 0; hp.mR = 0; hp.ms = [];
    if (want <= 1e-9) { hp.reset(); return 0; }
    hp.bk = bk;
    const n = dt > 0 ? Math.max(1, Math.min(6, Math.round(dt / H_STEP))) : 0, h = n ? dt / n : 0;
    const w0 = hp.wantWas ?? want;   // (each step aims at its share of the way: the same as n frames of h)
    for (let k = 0; k < n; k++) sub(w0 + (want - w0) * (k + 1) / n, h, sand, push);
    let have = 0; for (let i = 0; i < N; i++) have += H[i] - L.F[i];
    hp.lag = (want - have) / kVol;   // (m3 the drawing is behind the fill)
    hp.still = hp.moved < 1e-4 && Math.abs(hp.lag) < 1e-6 && want === hp.wantWas;
    hp.wantWas = want;
    return hp.moved;
  };
  const sub = (want, h, sand, push) => {
    const F = L.F, T = L.T, Y = L.Y, n0 = L.n[0], n1 = L.n[1], E1x = L.E1[0], E1y = L.E1[1], mx = L.mx, my = L.my;
    upIn(hp.bk, h, up);   // the world's up as this dirt feels it
    let have = 0; for (let i = 0; i < N; i++) have += H[i] - F[i];
    dQ.fill(0); let sgn = 0;
    if (want > have + 1e-7) {
      // came in: laid on by the lip where there is room under the rim; when that is full, it is shoved back as a mass into
      // the nearest room behind it (the bowl fills from the lip back: it never appears at the back first); only with no room
      // anywhere does it pile over the rim by the lip (the rim rule spreads it)
      sgn = 1;
      let add = want - have; const qMax = IN_MAX * h;
      hp.tIn += h; while (hp.tIn >= shEnd) { shK++; shEnd += shove(shK); }   // (the shove coming in now)
      for (let pass = 0; pass < 3 && add > 1e-9; pass++) {
        let ws = 0;
        for (let i = 0; i < N; i++) {
          const r = Math.min(pass === 2 ? 1 : RIM[i] - H[i], qMax - dQ[i]);
          const w = (pass === 1 ? Math.exp(-(1 - T[i]) * L.Lc / IN_LAM) : inW[i]) * (pass === 2 ? 1 : 1 + push * (shW[i] - 1));   // (lanes: only off a cut face)
          hw[i] = r > 0 && w > 0 ? w * r : 0; dH[i] = r; ws += hw[i];
        }
        if (ws <= 1e-12) continue;
        const k = add / ws;
        for (let i = 0; i < N; i++) if (hw[i] > 0) {
          const q = Math.min(dH[i], k * hw[i]); H[i] += q; dQ[i] += q; add -= q;
        }
      }
    } else if (want < have - 1e-7) {
      sgn = -1;
      let take = have - want; const qMax = OUT_MAX * h;
      const cut = push > 0.5;   // while it cuts, a dip in the fill is the cut's own noise: off the top, where it stands highest;
      // else over the rim, at its lowest point (by the teeth when it tips out). Only dirt standing higher than that can go
      // (dirt in the bowl lower than the rim's lowest point stays: the plates hold it). The load goes out as a mass sliding
      // down the steel and over the lip (the grain model, clay and sand alike, dev/study: the end by the back top edge
      // empties first, a face moving toward the lip, and the dirt by the teeth stays flush to the last), so the dirt
      // farthest back goes first; the face that leaves slides to the angle the dirt stands at.
      const hang = cut || !(HANG_UN > 0) ? 0 : smooth(HANG_UN, 0, up[0] * n0 + up[1] * n1);
      for (let pass = 0; pass < 3 && hang > 0 && take > 1e-9; pass++) {   // the cap out past a mouth facing down goes first
        let ws = 0;
        for (let i = 0; i < N; i++) {
          const p = Math.min(H[i] - (RIM[i] + (KEEP[i] - RIM[i]) * hang), H[i] - F[i] - FILM, qMax - dQ[i]);
          hw[i] = p > 1e-6 ? p : 0; ws += hw[i] * hw[i];
        }
        if (ws <= 1e-12) break;
        const k = take / ws;   // the most proud the most
        for (let i = 0; i < N; i++) if (hw[i] > 0) { const q = Math.min(hw[i], k * hw[i] * hw[i]); H[i] -= q; dQ[i] += q; take -= q; }
      }
      let hs = Infinity;
      if (!cut) for (let r = 0; r < RING.length; r++) {
        const i = RING[r], v = up[0] * (E1x + mx * T[i] + n0 * RIM[i]) + up[1] * (E1y + my * T[i] + n1 * RIM[i]) + up[2] * Y[i];
        if (v < hs) hs = v;
      }
      let over = !cut;
      for (let pass = 0; pass < 8 && take > 1e-9; pass++) {
        let hMin = Infinity;
        for (let i = 0; i < N; i++) {
          const d = H[i] - F[i];
          if (d <= FILM * 0.5 || dQ[i] >= qMax - 1e-9) { hw[i] = NaN; continue; }
          hw[i] = cut ? 0 : up[0] * (E1x + mx * T[i] + n0 * H[i]) + up[1] * (E1y + my * T[i] + n1 * H[i]) + up[2] * Y[i];
          if (over && hw[i] < hs - 0.005) { hw[i] = NaN; continue; }
          if (cut ? 0 < hMin : T[i] < hMin) hMin = cut ? 0 : T[i];
        }
        if (hMin === Infinity) {   // nothing stands over the rim (the physics has let more go than that): the lowest goes
          if (over) { over = false; pass--; continue; }
          break;
        }
        let wsum = 0;
        for (let i = 0; i < N; i++) if (hw[i] === hw[i]) {
          const d = H[i] - F[i];
          hw[i] = cut ? d * d : d * Math.exp(-(T[i] - hMin) * L.Lc / OUT_LAM); wsum += hw[i];
        }
        if (wsum <= 0) break;
        const k = take / wsum;
        for (let i = 0; i < N; i++) if (hw[i] === hw[i]) {
          const q = Math.min(H[i] - F[i], qMax - dQ[i], k * hw[i]); H[i] -= q; dQ[i] += q; take -= q;
        }
      }
    }
    // the angles for this dirt
    const st = STAND + (STAND_S - STAND) * sand, rs = REST + (REST_S - REST) * sand;
    const tS = Math.tan((st + (STAND_P - st) * push) * D2R), tR = Math.tan((rs + (REST_P - rs) * push) * D2R);
    // (tried 4 Dec: across the width the dirt's own angles while it cuts. The bites differed more, but the clumps stayed
    // where they landed and the carried load stood as a tall narrow mound, mostly in shade (check_load: darkest tenth 46,
    // real 67-75). The soil under the shove flows sideways too, and the cut takes it in across the whole width.)
    let un = up[0] * n0 + up[1] * n1;
    const unReal = un, uMin = UPN_MIN * push;
    if (un < uMin) {   // (in the cut, held in by the soil round it: as if the mouth faced a little up; not in a dump)
      const k = uMin - un; up[0] += k * n0; up[1] += k * n1;
      const l = Math.hypot(up[0], up[1], up[2]); up[0] /= l; up[1] /= l; up[2] /= l;
    }
    if (push > 0) {   // the shove: "up" is toward the lip and out of the mouth
      const ux = mx / L.Lc, uy = my / L.Lc, cP = Math.cos(PUSH_DEG * D2R), sP = Math.sin(PUSH_DEG * D2R);
      const px = -cP * ux + sP * n0, py = -cP * uy + sP * n1;
      up[0] = (1 - push) * up[0] + push * px; up[1] = (1 - push) * up[1] + push * py; up[2] *= 1 - push;
      const l = Math.hypot(up[0], up[1], up[2]); up[0] /= l; up[1] /= l; up[2] /= l;
    }
    un = Math.max(0.1, up[0] * n0 + up[1] * n1);
    // the mouth facing down: what is left clings to the steel (a top hanging under the dirt does not slide; what hangs
    // lowest drops off first, by the taking-off above)
    const slides = unReal > 0.08 || push > 0;
    hp.up[0] = up[0]; hp.up[1] = up[1]; hp.up[2] = up[2]; hp.un = unReal;   // (up as it slides; un: the mouth's real up-share)
    // sliding: each move brings a pair to its angle (only ever downhill); a top moves at most VMAX * h a step (net)
    const vb = VMAX * h, cap = vb / SWEEPS, decay = Math.exp(-h / 0.12);
    mv.fill(0);
    for (let i = 0; i < N; i++) dH[i] = sgn * dQ[i];   // (what was laid on or taken off this step counts: net, a point moves at most VMAX h)
    for (let sw = 0; sw < (slides ? SWEEPS_MAX : 0); sw++) {
      const fwd = sw % 2 === 0; let m = 0;
      for (let q = 0; q < NP; q++) {
        const p = fwd ? q : NP - 1 - q, i = PI[p], j = PJ[p];
        const dx = mx * (T[j] - T[i]) + n0 * (H[j] - H[i]), dy = my * (T[j] - T[i]) + n1 * (H[j] - H[i]), dz = Y[j] - Y[i];
        const dh = up[0] * dx + up[1] * dy + up[2] * dz, d2 = dx * dx + dy * dy + dz * dz, hz = Math.sqrt(Math.max(1e-8, d2 - dh * dh));
        const lim = fl[i] > 0.3 || fl[j] > 0.3 ? tR : tS;
        const ex = Math.abs(dh) - lim * hz;
        if (ex <= 0) continue;
        const hi = dh > 0 ? j : i, lo = dh > 0 ? i : j;
        // (never onto a point over its rim: the rim rule would send it back)
        const dl = Math.min(ex / (2 * un), H[hi] - F[hi] - FILM, cap, RIM[lo] - H[lo], vb + dH[hi], vb - dH[lo]);
        if (dl <= 2e-5) continue;
        H[hi] -= dl; H[lo] += dl; dH[hi] -= dl; dH[lo] += dl; mv[hi] += dl; mv[lo] += dl; m += dl; hp.mA += dl;
      }
      for (let i = 0; i < N; i++) {   // the rim: what stands higher than the rim lets it goes to the point next to it with the most room
        // (or the least over: the excess spreads out of an over-full band to where the bucket has room; it cannot stand
        // where it is, and the physics still has it in)
        const oi = H[i] - Math.max(RIM[i], F[i] + FILM);
        if (oi <= 1e-6) continue;
        let j = -1, oj = oi - 1e-5;
        for (let k = 0; k < 4; k++) { const q = NB[4 * i + k]; if (q < 0) continue; const o = H[q] - RIM[q]; if (o < oj) { oj = o; j = q; } }
        if (j < 0) continue;
        const dl = Math.min(oi, Math.max(cap, 0.25 * oi), 0.5 * (oi - oj), vb + dH[i], vb - dH[j]);
        if (dl <= 1e-4) continue;
        H[i] -= dl; H[j] += dl; dH[i] -= dl; dH[j] += dl; mv[i] += dl; mv[j] += dl; m += dl; hp.mR += dl;
      }
      hp.moved += m; hp.sw = sw + 1; hp.ms[sw] = (hp.ms[sw] || 0) + m;
      if (hp.debug) hp.debug(sw, H, up, un);
      if (sw + 1 >= SWEEPS && m < 2e-4) break;
    }
    // sliding: a top moving 3 cm a second or more (a creep of a fraction of a millimetre is not a slide: it must not hold
    // the whole load at the lower angle, or the surges go)
    const SLIDE = 0.03 * h;
    for (let i = 0; i < N; i++) fl[i] = Math.max(fl[i] * decay, mv[i] > SLIDE ? 1 : 0);
  };
  return hp;
}
