// The load in the bucket, drawn (PLAN_RUN2 item 1; drawing only: the bucket's fill and the books are dirt.js's).
// What real buckets show the moment they curl full and lift out of the cut (autopilot/research/item1_load.md):
//   - the load rides WITH the bucket: damp dirt is one packed body, it doesn't level like a liquid as the bucket turns;
//     only what the physics spills leaves it, so the drawn shape is a function of the fill alone, in the bucket's frame;
//   - a full bucket is heaped as a rounded mound over the mouth (not a ridge or a peak), its height about 0.2-0.3 of the
//     mouth's length; a part-full one shows a rough face inside the bowl;
//   - its top is broken dirt: packed plates with flat, tilted faces and creases between them (clod tops), plus a few
//     angular lumps of every size set into it, the same colour as the mass. No round beads, no black gaps.
// Everything here is plain numbers (no THREE), so dev/test_load.mjs checks the same code the page draws with.
// Since the study of 4 Dec evening the top is no longer a shape picked by the fill: it lies where gravity puts it
// (js/heapflow.js: comes in at the lip, slides downhill where steeper than the dirt can stand, holds below that); ?heap=0
// on the page (opt.heap 0) draws the old fill shapes, for comparing.
//
// Frame: the bucket's profile frame (x, y as in dirt.js's bucket profile; z across the width). The load is built on the
// mouth line E1 -> E2 (t = 0..1 along it) and its outward normal n (s = distance out of the mouth along n; the hollow
// is at s < 0). A column at t runs from the mouth line straight into the hollow to the steel at floor(t).

const h32 = (n) => { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
const hashN = (i, j, k) => h32(Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663) ^ Math.imul(k | 0, 83492791) ^ 0x2c1b3c6d);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
import { makeHeap } from './heapflow.js?b=181bbd9fa1';

function insidePoly(poly, x, y) {   // even-odd rule: the hollow's outline need not be convex
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// packed clod tops: the nearest of a jittered lattice of cells, each a flat plate at its own height and tilt, a little
// domed; the plates meet in steps and creases. (X, Y) in metres on the load, cell size c, amplitude a.
export function plates(X, Y, c, a, seed, tilt = 0.55) {
  const gx = Math.floor(X / c), gy = Math.floor(Y / c);
  let best = 1e9, v = 0;
  for (let i = gx - 1; i <= gx + 1; i++) for (let j = gy - 1; j <= gy + 1; j++) {
    const cx = (i + 0.15 + 0.7 * hashN(i, j, seed)) * c, cy = (j + 0.15 + 0.7 * hashN(i, j, seed + 1)) * c;
    const d = (X - cx) * (X - cx) + (Y - cy) * (Y - cy);
    if (d < best) {
      best = d;
      const hc = 2 * hashN(i, j, seed + 2) - 1, sx = 2 * hashN(i, j, seed + 3) - 1, sy = 2 * hashN(i, j, seed + 4) - 1;
      v = a * (0.75 * hc + tilt * (sx * (X - cx) + sy * (Y - cy)) / c) - 1.2 * d / c * a;
    }
  }
  return v;
}

// a slow swell over the load (value noise, eased), so no stretch of it is a flat face: -1..1 at a scale of c metres
function swell(X, Y, c, seed) {
  const x = X / c, y = Y / c, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), h = (i, j) => 2 * hashN(i, j, seed) - 1;
  const a = h(ix, iy), b = h(ix + 1, iy), cc = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + d) * sx * sy;
}

// how strong the broken relief on the load is (1: as before Run 3), and its two sizes of broken plate (11 and 4 cm across).
// Run 3 (the owner 7-8, "too smooth/even"): the top was only 0.8 cm rough at the size of a clod (its 15 cm average taken off,
// dev/study/rough.mjs), its relief mostly a broad swell; real loads show clods 5-12 cm across (research/item1_load.md).
// The plates twice as high: 1.5-2 cm rough at a clod's size
// 5 Dec (the owner: like the truck load; the real heaped bucket is a lower rounded crumbly mound): the truck box's clods,
// 11 cm 5 cm proud and 4.5 cm crumbs 1.5 cm, on a finer mesh (opt.nu, opt.nw; the page gives 64 x 54 on a desktop),
// so a clod is drawn from several points, not two sharp triangles
const RELIEF = 1, PLATE_A = [0.05, 0.015];

export function makeLoadLook(opt = {}) {
  const NU = opt.nu || 40, NW = opt.nw || 34, NCLOD = opt.clods ?? 48, P = opt.domeP || 3.2;
  const relief = opt.relief ?? RELIEF, TILT = opt.tilt ?? 0.55;   // ?loadrelief= for tests (0: the smooth mound)
  const RIM_EF = opt.rimEf ?? 0.06;   // the relief fades out over the last 6 cm to the plates
  const HEAP = (opt.heap ?? 1) !== 0;   // the top by gravity (js/heapflow.js); 0: the old shapes picked by the fill
  const HEAP_OUT = HEAP && (opt.heapOut ?? 1) !== 0;   // dirt going out (a dump) by the heap too; 0: the cut-back face
  // filling: the dirt comes in over the teeth and piles from the lip end, its face a broken slope FILLDEG off the mouth
  // line running back into the bowl (the owner, 4 Dec: "magically fills up", not "starts with nothing and slowly fills up from
  // curling the bucket in"); emptying (after a full bucket) it drains as before
  const FILLDEG = opt.fillDeg ?? 45, ca = Math.cos(FILLDEG * Math.PI / 180), sa = Math.sin(FILLDEG * Math.PI / 180);
  // while filling, the slope runs on out over the mouth line under a low rounded cap (no flat wall at the mouth)
  const HB = opt.fillCap ?? 0.07;
  const L = {
    NU, NW, nClod: NCLOD, bucket: null,
    pos: new Float32Array(NU * NW * 3),      // drawn points, bucket frame
    dirt: new Float32Array(NU * NW),         // 1 where the point is dirt you can see, 0 where it is tucked under the steel
    S: new Float32Array(NU * NW),            // each point's height over the mouth line (minus: inside the bowl)
    clod: new Float32Array(NCLOD * 5),       // per lump: x, y, z (bucket frame), size (0 = not shown), shape seed
    index: [], fill: -1, sand: 0, level: 0, beta: 1,   // beta: 1 = the filling shape, 0 = the emptying shape
    // going out (the fill falling): the load as it was, cut back by gravity (see update); grav 1 while it goes, easing
    // back to the shapes above once dirt comes in again
    grav: 0, G: new Float32Array(NU * NW), G0: new Float32Array(NU * NW), gV0: 0, gF0: 0, lumpS: new Float32Array(NCLOD), gL0: new Float32Array(NCLOD), gG0: new Float32Array(NCLOD),
    biteN: 0, had: false, ha: 0, cutT: 99, inRate: 0, inT: 99, fPrev: 0, fjIn: 0, tNow: null,   // bites so far (each one's broken top, face and lumps are its own); dirt in it last time
  };
  // the owner, 4 Dec, on green-64: "it looks like you're pouring water into a cup and it's perfectly filling up". The face
  // swept in smoothly as a function of the fill, the same every bite, its broken top a pattern fixed to the bucket. Now
  // each bite has its own: the soil is shoved in over the teeth in lurches (it builds up at the lip, then the face
  // shoves back into the bowl), its broken top, the ragged line of its face and its lumps all fresh each bite.
  const LURCH = opt.lurch ?? 0.45, CAPX = opt.capX ?? 0.06, RATE = opt.rate ?? 4.5;
  // where the dirt has come up to the mouth line it heaps up proud of it, most toward the lip where the soil is coming in
  // (real buckets fill with the soil standing on and in front of the mouth, not flush with the rim like a brimming cup);
  // LIPH metres at most, rising from the rim no steeper than LIPE, settling into the full heap over the last of the fill
  const LIPH = opt.lipH ?? 0.12, LIPE = 1.2;
  // the heave (the owner's pick, 4 Dec): while the bucket cuts firm ground (bucket.biteCut) with the mouth taking it in (the
  // fill rising faster than IN_MIN m3 a second), the soil it shoves rolls over the lip and across the mouth in the same
  // shoves, a broken bulge over the mouth line (its highest spot HEAVE x 0.6 to 1.47: 9 to 22 cm), so the bowl filling
  // under it is never watched; it settles onto the load as the cutting stops (the bucket curls out heaped). Its nose
  // rolls back from the lip with the fill, across the whole mouth by HEAVE_F of the bowl. All by the clock (the page
  // passes its time): up at HA_UP a second, down at HA_DN (HA_DRAIN while the bucket empties); a cut CUT_HOLD seconds
  // back still counts (a short gap between shoves). Sand runs in smooth: no heave (checker, round 3)
  // (and IN_HOLD seconds of no dirt coming in still count: it comes in shoves, the heave does not drop between them)
  const HEAVE = opt.heave ?? 0.15, HA_UP = 2.5, HA_DN = 1.8, HA_DRAIN = 5, HEAVE_F = 0.25, CUT_HOLD = 0.33, IN_MIN = 0.015, IN_HOLD = 0.5;
  // With the top by gravity (HEAP) the heave is off (opt.heaveOn 1 brings it back). the owner, 4 Dec, on the study clip: "in 1
  // second it immediately fills, that's not possible". The heap already stands 30-49 cm proud by the lip while it cuts,
  // higher than the heave, so the heave only ever showed over the back, where the heap is low: it hid the back of the bowl
  // and then uncovered it. The bucket ran level-full for 2.3 s while still cutting (nothing more getting in), the heave
  // faded after IN_HOLD and the back dropped 45 cm in half a second, then the curl took dirt in, the heave came back in
  // 0.3 s and the back rose 45 cm: the jump he saw. Neither was dirt moving. The grain model's back is open while it cuts
  // and fills gradually (5.5 -> 6.1 s: 43 cm under the mouth line -> 15 cm), the soil standing over the mouth by the lip
  // half only, which is what the heap draws.
  const HEAVE_ON = (opt.heaveOn ?? (HEAP ? 0 : 1)) !== 0;
  L.heaveOn = HEAVE_ON;
  // while it cuts, the drawn fill follows the real one at most FJ_RATE m3 a second: a gulp of dirt (the fill jumps 20
  // litres or more in a 60th of a second) comes in over a few frames, not as an 8 cm jump of the face (checker, round 3)
  const FJ_RATE = 0.5;
  // each spot of the heave moves toward where the shoves send it at most HV_RATE metres a second: the soil rolls over
  // the mouth, it does not pop up over a spot when a shove lurches
  const HV_RATE = 2.4;
  // the mesh's triangles, each cell split along a diagonal picked by hash (no even grain of diagonals)
  for (let a = 0; a < NU - 1; a++) for (let b = 0; b < NW - 1; b++) {
    const i = a * NW + b;
    if (hashN(a, b, 91) < 0.5) L.index.push(i, i + 1, i + NW, i + 1, i + NW + 1, i + NW);
    else L.index.push(i, i + 1, i + NW + 1, i, i + NW + 1, i + NW);
  }

  L.prepare = (bk) => {
    L.bucket = bk; L.fill = -1; L.sand = -1; L.beta = 1; L.grav = 0;
    const E1 = bk.E1, n = bk.nOut, mx = bk.E2[0] - E1[0], my = bk.E2[1] - E1[1], Lc = Math.hypot(mx, my);
    const halfW = bk.W / 2 - 0.02;
    Object.assign(L, { E1, n, mx, my, Lc, halfW });
    // the steel along each column, on a fine table of t: the first place the line going in from the mouth line crosses
    // the hollow's outline (the mouth line itself left out)
    const NT = 401, fl = new Float32Array(NT), cav = bk.cav;
    for (let k = 0; k < NT; k++) {
      const t = k / (NT - 1), cx = E1[0] + mx * t, cy = E1[1] + my * t;
      let best = -1.6;
      for (let e = 0; e < cav.length; e++) {
        const p0 = cav[e], p1 = cav[(e + 1) % cav.length];
        if ((p0 === bk.E1 && p1 === bk.E2) || (p0 === bk.E2 && p1 === bk.E1)) continue;
        // C + n s = p0 + (p1 - p0) u: solve for s, u
        const ex = p1[0] - p0[0], ey = p1[1] - p0[1], den = n[0] * ey - n[1] * ex;
        if (Math.abs(den) < 1e-12) continue;
        const qx = p0[0] - cx, qy = p0[1] - cy, sv = (qx * ey - qy * ex) / den, u = (qx * n[1] - qy * n[0]) / den;
        if (u >= 0 && u <= 1 && sv < -0.001 && sv > best) best = sv;
      }
      fl[k] = best;
    }
    const floorAt = (t) => { const f = Math.max(0, Math.min(1, t)) * (NT - 1), k = Math.min(NT - 2, Math.floor(f)), r = f - k; return fl[k] + (fl[k + 1] - fl[k]) * r; };
    L.floorAt = floorAt;
    // the points: t and y jittered a little off the grid (broken faces, not a lattice), fixed for good
    const T = new Float32Array(NU * NW), Y = new Float32Array(NU * NW), F = new Float32Array(NU * NW), D = new Float32Array(NU * NW), R = new Float32Array(NU * NW), Ed = new Float32Array(NU * NW);
    const g = (x) => 1 - Math.pow(Math.min(1, Math.abs(x)), P);
    for (let a = 0; a < NU; a++) for (let b = 0; b < NW; b++) {
      const i = a * NW + b, ja = a > 0 && a < NU - 1 ? 0.32 * (2 * hashN(a, b, 5) - 1) : 0, jb = b > 0 && b < NW - 1 ? 0.32 * (2 * hashN(a, b, 6) - 1) : 0;
      T[i] = 0.003 + 0.994 * (a + ja) / (NU - 1); Y[i] = -halfW + 2 * halfW * (b + jb) / (NW - 1);   // 3 mm in from the back edge (t 0, E1) and the lip (t 1, E2)
      F[i] = floorAt(T[i]);
      D[i] = g(2 * T[i] - 1) * g(Y[i] / halfW);   // the mound's shape, 1 in the middle, 0 at the mouth's edges
      Ed[i] = Math.max(0, Math.min(T[i] * Lc, (1 - T[i]) * Lc, halfW - Math.abs(Y[i])));   // metres in from the mouth's edge
    }
    // how high over the mouth line the rim lets a heap stand at each point: from the back top edge and the side plates it
    // rises from the rim no steeper than RIM_DEG; at the lip end the lip plate and teeth stand LIP_H proud of the mouth
    // line (they lean out past it: the grain model's load stood 30 cm proud there) and the heap leans on them
    const tooth = bk.lipLocal || bk.E2, LIP_H = Math.max(0, Math.min(0.3, 0.85 * ((tooth[0] - E1[0]) * n[0] + (tooth[1] - E1[1]) * n[1])));
    const RT = Math.tan((opt.rimDeg ?? 50) * Math.PI / 180), rimS = new Float32Array(NU * NW);
    for (let i = 0; i < NU * NW; i++) rimS[i] = Math.min(0.01 + RT * T[i] * Lc, LIP_H + RT * (1 - T[i]) * Lc, 0.01 + RT * Math.max(0, halfW - Math.abs(Y[i])));
    L.rimS = rimS; L.lipH = LIP_H;
    const GY = new Float32Array(NU * NW), GT = new Float32Array(NU * NW);
    for (let i = 0; i < NU * NW; i++) { GY[i] = g(Y[i] / halfW); GT[i] = g(2 * T[i] - 1); }
    Object.assign(L, { T, Y, F, D, R, Ed, ca, sa, g, GY, GT });
    // fill -> level: below the mouth line a face across the bowl at s = level (< 0, from the physics' own samples of the
    // hollow); above it the mound, level = its height. Volume of the mound per metre of height:
    const meanG = 1 - 1 / (P + 1), domeA = Lc * 2 * halfW * meanG * meanG;
    const cavS = [];
    for (let k = 0; k < bk.ns; k++) if (bk.samp[3 * k + 2] === 0) cavS.push((bk.samp[3 * k] - E1[0]) * n[0] + (bk.samp[3 * k + 1] - E1[1]) * n[1]);
    cavS.sort((p, q) => p - q);
    const cell = bk.sampA * bk.W, vCav = cavS.length * cell;
    L.levelOf = (fill) => {
      if (!(fill > 0)) return cavS.length ? cavS[0] - 0.01 : -1;
      if (fill >= vCav) return Math.min(0.7, (fill - vCav) / domeA);
      const f = fill / cell, k = Math.min(cavS.length - 1, Math.floor(f)), r = f - k;   // the k-th lowest sample sets the face
      return k + 1 < cavS.length ? cavS[k] + (cavS[k + 1] - cavS[k]) * r : cavS[k];
    };
    L.vCav = vCav; L.domeA = domeA;
    // filling from the lip: the samples in order of x cos + s sin (x along the mouth back from the lip, s out of the
    // mouth; t runs from E1, the back top edge, to E2, the lip), so the dirt sits first deep behind the lip and its face
    // reaches the mouth line at the lip end first
    const cavP = [], ux = mx / Lc, uy = my / Lc;
    for (let k = 0; k < bk.ns; k++) if (bk.samp[3 * k + 2] === 0) {
      const qx = bk.samp[3 * k] - E1[0], qy = bk.samp[3 * k + 1] - E1[1];
      cavP.push((Lc - (qx * ux + qy * uy)) * ca + (qx * n[0] + qy * n[1]) * sa);
    }
    cavP.sort((p, q) => p - q);
    L.cTop = cavP.length ? cavP[cavP.length - 1] : Lc * ca;
    L.frontOf = (fill) => {
      if (!(fill > 0)) return cavP.length ? cavP[0] - 0.01 : -1;
      const f = fill / cell, k = Math.min(cavP.length - 1, Math.floor(f)), r = f - k;
      return k + 1 < cavP.length ? cavP[k] + (cavP[k + 1] - cavP[k]) * r : cavP[k];
    };
    L.FW = new Float32Array(NU * NW); L.LB = new Float32Array(NU * NW); L.HF = new Float32Array(NU * NW); L.HB = new Float32Array(NU * NW); L.HV = new Float32Array(NU * NW); L.SHV = new Float32Array(NCLOD); L.RA = new Float32Array(NU * NW); L.RAk = new Float32Array(NCLOD); L.spots = []; L.cuts = []; L.lw = [];
    L.heap = makeHeap(L, opt.heapOpt || {}); L.heapSync = false;
    L.newBite(0);
  };
  // a bite's own broken top (the plates pattern moved over), the ragged line of its face (metres of x cos + s sin, two
  // sizes of lump), its lumps (spread over the mouth, few big, many small: radius 2-6 cm) and the fills at which its
  // face lurches back (10 to 14 shoves a bowl)
  L.newBite = (nb) => {
    const { T, Y, R, FW, Lc, halfW, floorAt, g } = L, ox = 9.7 * h32(nb * 31 + 1), oy = 7.3 * h32(nb * 31 + 2);
    const rel = (X, y) => relief * (plates(X + ox, y + oy, 0.11, PLATE_A[0], 11, TILT) + plates(X + 3.1 + ox, y + 1.7 + oy, 0.045, PLATE_A[1], 23, TILT) + 0.035 * swell(X + ox, y + oy, 0.32, 31));
    const fw = (X, y) => 0.06 * swell(X + 5.3 + ox, y + oy, 0.22, 41) + 0.03 * swell(X + 2.9 + ox, y + oy, 0.09, 43);
    // the heave's own big lumps this bite (a third up or down, 35 cm across)
    // and its lean: real heaves are lopsided, higher to one side and toward the lip or the back
    const ky = 0.8 * (2 * h32(nb * 31 + 7) - 1), kt = 0.6 * (2 * h32(nb * 31 + 8) - 1);
    const hb0 = (X, y) => (1 + 0.9 * swell(X + 1.7 * ox, y + 1.3 * oy, 0.2, 47)) * (1 + ky * y / halfW + kt * (2 * X / Lc - 1));
    let hbMax = 1e-6; for (let i = 0; i < NU * NW; i++) hbMax = Math.max(hbMax, hb0(T[i] * Lc, Y[i]));
    const hb = (X, y) => 0.15 + 0.85 * Math.max(0, hb0(X, y)) / hbMax;   // 1 at the bite's highest spot of the heave, 0.15 at its lowest
    for (let i = 0; i < NU * NW; i++) { R[i] = rel(T[i] * Lc, Y[i]); FW[i] = fw(T[i] * Lc, Y[i]); L.LB[i] = smooth(0.3, 0.8, T[i]) * g(Y[i] / halfW); L.HB[i] = hb(T[i] * Lc, Y[i]); }
    L.lipVar = 0.75 + 0.5 * h32(nb * 31 + 5); L.heaveVar = 0.6 + 0.9 * h32(nb * 31 + 6);
    if (L.heap) L.heap.newBite(nb);
    L.spots.length = 0;
    for (let k = 0; k < NCLOD; k++) {
      const h = hashN(k, 7, 3), r = 0.015 + 0.05 * h * h * h;
      const tm = r / Lc + 0.02, t = tm + (1 - 2 * tm) * hashN(k, nb + 7, 1), yy = (2 * hashN(k, nb + 7, 2) - 1) * (halfW - r - 0.015);
      // the steel under the lump's whole width: the highest floor over the columns it covers
      let fMax = -9; for (let q = -1; q <= 1; q += 0.25) fMax = Math.max(fMax, floorAt(t + q * r / Lc));
      L.spots.push({ t, y: yy, r, fMax, fw: fw(t * Lc, yy), d: g(2 * t - 1) * g(yy / halfW), rel: rel(t * Lc, yy), gy: g(yy / halfW), gt: g(2 * t - 1), hb: hb(t * Lc, yy), lb: smooth(0.3, 0.8, t) * g(yy / halfW), ed: Math.max(0, Math.min(t * Lc, (1 - t) * Lc, halfW - Math.abs(yy))), seed: (h32(k * 977 + 13 + 7919 * nb) * 4294967296) >>> 0 });
    }
    L.HV.set(L.F); for (let k = 0; k < L.spots.length; k++) L.SHV[k] = L.spots[k].fMax;   // no heave yet
    const K = 10 + Math.floor(5 * h32(nb * 31 + 3)), w = []; let sum = 0;
    for (let k = 0; k < K; k++) { w.push(0.5 + h32(nb * 31 + 10 + k)); sum += w[k]; }
    L.cuts.length = 0; L.lw.length = 0; let acc = 0; L.cuts.push(0);
    for (let k = 0; k < K; k++) { acc += w[k] / sum; L.cuts.push(acc * L.vCav); }
    L.lag = (0.5 - LURCH / 2) * L.vCav / K;   // the shoves' mean lag behind the fill: the face swings round the fill, not behind it
    // each shove's lurch spread over enough litres that no point moves faster than RATE metres a cubic metre where the
    // face runs fastest in it (by the lip, where the bowl is narrow, it may not lurch at all), LURCH of its litres at least
    for (let k = 0; k < K; k++) {
      const a = L.cuts[k], b = L.cuts[k + 1]; let fast = 0;
      for (let j = 0; j < 12; j++) { const f0 = a + (b - a) * j / 12, f1 = a + (b - a) * (j + 1) / 12; fast = Math.max(fast, (L.frontOf(f1) - L.frontOf(f0)) / (f1 - f0)); }
      const ramp = a < 4 * L.lag ? 1.4 : 1;   // (the first shoves also carry the swing round the fill coming in)
      L.lw.push(Math.min(1, Math.max(LURCH, 1.5 * ramp * fast / (L.sa * RATE))));
    }
  };
  // the fill the face has been shoved back to: it holds while the dirt builds up at the lip, then lurches over the last
  // LURCH of each shove's litres; and how far the build-up at the lip has got (0 to 1)
  const shove = (fill, out) => {
    const C = L.cuts;
    if (!(fill > 0)) { out[1] = 0; return fill; }
    fill += L.lag * smooth(0, 4 * L.lag, fill);   // (from nothing: the first litres still start at the lip)
    if (fill >= C[C.length - 1]) { out[1] = 0; return fill; }
    let k = 0; while (k < C.length - 2 && fill >= C[k + 1]) k++;
    const W = L.lw[k], u = (fill - C[k]) / (C[k + 1] - C[k]), lu = smooth(1 - W, 1, u);
    const amp = (1 - W) / (1 - LURCH);   // (a shove that hardly holds builds hardly any dirt up at the lip)
    out[1] = W >= 1 ? 0 : amp * (u < 1 - W ? u / (1 - W) : 1 - lu);
    return C[k] + lu * (C[k + 1] - C[k]);
  };
  const SH = [0, 0], _sv = [0, 0, 0];

  // the drawn shape for this fill: returns true if anything moved. now: the page's sim clock (s; 1/60 s a call if none is
  // given): the heave runs by it, not by frames. With a clock, dirt going out is drawn following the physics' fill OUT_TAU
  // behind (closing that share of the gap a second) and at most OUT_RATE m3 a second: the physics lets a load go in
  // bursts (a big chunk and its fines, 60 litres in a 60th of a second at the end of a dump), which took the face down
  // 16 cm in one frame; the drawing spreads a burst over a few frames (with no clock the fill is drawn at once)
  const OUT_RATE = opt.outRate ?? 1.6, OUT_TAU = opt.outTau ?? 0.06;
  L.update = (bk, now) => {
    if (L.bucket !== bk) L.prepare(bk);
    const dt = now != null && L.tNow != null ? Math.max(0, Math.min(0.1, now - L.tNow)) : 1 / 60; if (now != null) L.tNow = now;
    const fP = bk.fill > 0 ? bk.fill : 0;
    // (the last half litre of a gap closes at once: no long tail)
    const gap = L.fill - fP, fill = now != null && gap > 0.0005 && L.fill > 1e-4 ? L.fill - Math.min(OUT_RATE * dt, gap * (1 - Math.exp(-dt / OUT_TAU))) : fP;
    const fs = fP > 0 ? Math.max(0, Math.min(1, (bk.fillSand || 0) / fP)) : fill > 0 ? Math.max(0, L.sand) : 0;
    const dIn = fill - L.fPrev; L.fPrev = fill;
    if (dt > 0) L.inRate += ((dIn > 0 ? dIn / dt : 0) - L.inRate) * Math.min(1, dt / 0.15);   // m3 a second going in, over the last 0.15 s
    const lv = L.levelOf(fill);
    // which way it is going: a bucket that was full empties level; once (nearly) empty again, the last few litres (what
    // sticks after a dump) slide over to the filling shape a little each frame (under a second), so it next
    // fills from the lip. Past the cap's height the two shapes are the same, so going over to emptying never shows
    let beta = L.beta;
    // a new bite: its own top, face, lumps and shoves. From empty; or cutting again after a dump that left a few litres
    if (fill > 1e-4 && !L.had) { L.newBite(++L.biteN); L.peak = 0; L.armed = false; }
    else if (L.armed && (bk.biteCut || 0) > 0) { L.newBite(++L.biteN); L.peak = fill; L.armed = false; }
    L.had = fill > 1e-4; L.peak = Math.max(L.peak || 0, fill);
    if (L.peak > 0.3 * L.vCav && fill < 0.05 * L.vCav) L.armed = true;   // emptied by a dump
    if (fill <= 1e-4) beta = 1;   // empty: nothing is drawn, so the next bite starts filling from the lip
    else if (lv >= HB) beta = 0;
    else if (fill <= 0.03 * L.vCav) beta = Math.min(1, beta + 0.02);
    L.cutT = (bk.biteCut || 0) > 0 ? 0 : L.cutT + dt;   // seconds since it last cut firm ground: the heave holds through a short gap
    if (fP <= 1e-4) { L.cutT = 99; L.inRate = 0; }   // emptied (even in one step; the physics' fill: the drawing may trail it): nothing left to heave
    L.inT = L.inRate > IN_MIN ? 0 : L.inT + dt;
    const taking = fP > 1e-4 && L.cutT < CUT_HOLD && L.inT < IN_HOLD && dIn > -1e-6;
    L.fjIn = L.cutT < CUT_HOLD && fill > L.fjIn ? Math.min(fill, L.fjIn + FJ_RATE * dt) : fill;
    const ha = fP <= 1e-4 ? 0 : taking ? Math.min(1, L.ha + HA_UP * dt) : Math.max(0, L.ha - (dIn < -1e-6 ? HA_DRAIN : HA_DN) * dt);
    // going out: dirt leaves by gravity, so the load is not drawn sinking as a level (the owner, 4 Dec, 7-8: "like a glass of
    // water ... you're drinking it with a straw ... it should fall how gravity would affect it ... some come through the
    // teeth, some roll from the top"). What is left is the load as it was, cut back by a face at the heap's angle to
    // the real (swung) gravity rising from the edge it spills over into the bucket: the top on the high side and the
    // front by the teeth go first, the rest keeps its broken top. The face sits where the drawn dirt left matches the fill.
    // (not while it cuts: a dip in the fill as it digs is the cut's own noise, and the heave is drawn then)
    const going = !HEAP_OUT && has0(L.fill) && fill > 1e-4 && fill < L.fill - 1e-7 && L.cutT >= CUT_HOLD, easing = L.grav > 0 && L.grav < 1;
    // the top by gravity: stepped every frame (it slides while the bucket turns, the fill the same); not while a dump cuts the
    // load back (that has its own face), and taken up again from what the dump left
    const hp = L.heap;
    if (HEAP) {
      if (going || L.grav >= 1) L.heapSync = true;
      else {
        if (L.heapSync) { for (let i = 0; i < NU * NW; i++) hp.H[i] = Math.max(L.F[i], Math.min(L.G[i], L.S[i])); L.heapSync = false; }
        L.push = L.cutT < CUT_HOLD && fP > 1e-4 ? Math.min(1, (L.push || 0) + dt / 0.1) : Math.max(0, (L.push || 0) - dt / 0.4);   // the shove, eased in and out
        hp.step(bk, fill, dt, fs, L.push);
      }
      if (fill <= 1e-4) hp.reset();
    }
    if (fill === L.fill && fs === L.sand && beta === L.beta && ha === L.ha && L.hvStill && L.fjIn === L.fjDrawn && !easing && (!HEAP || hp.still) && !L.raMoving) return false;
    L.fjDrawn = L.fjIn;
    if (going && L.grav < 1) {   // starting to go: from exactly what is drawn now
      L.G.set(L.S); L.G0.set(L.S); L.gF0 = L.fill; L.gL0.set(L.lumpS);
      let v = 0; for (let i = 0; i < NU * NW; i++) v += Math.max(0, L.G[i] - L.F[i]);
      L.gV0 = v;
      for (let k = 0; k < L.spots.length; k++) L.gG0[k] = gridAt(L.G, L.spots[k].t, L.spots[k].y);
    }
    if (going) { L.grav = 1; cutBack(bk, fill, fs); }
    else if (L.grav > 0 && fill > L.fill + 1e-7 || easing) L.grav = Math.max(0, L.grav - 0.08);   // dirt coming in: back to the usual shapes over 12 frames
    if (fill <= 1e-4) L.grav = 0;
    const gw = L.grav;
    L.fill = fill; L.sand = fs; L.beta = beta; L.level = lv; L.ha = ha;
    // filling: the slope from the bowl out to a cap HB high (higher once the heap passes it); emptying: level, then heaped
    const fj = shove(L.fjIn, SH), front = lv < 0, c = front ? L.frontOf(fj) : 0, Lc = L.Lc, HE = Math.max(0, lv);
    const HF = Math.max(HB + CAPX * SH[1] * (front ? 1 : 0), lv);   // the cap at the lip builds up while the face holds
    // the face's wander comes in with the dirt and goes as the bowl is full (none empty, none struck full); and the last
    // of the bowl to fill (the corner at the back top edge, E1) is reached just as it is struck full
    const wf = smooth(0, 0.05 * L.vCav, fill) * (1 - smooth(0.9 * L.vCav, L.vCav, fill));
    const cf = c + (Lc * ca - L.cTop) * smooth(0.8 * L.vCav, L.vCav, fill);
    const fe = smooth(0.85 * L.vCav, L.vCav, fill);   // nearly struck: the corner at the back top edge fills over the last 15%
    const fillS = (t, d, w) => {   // t = 1 at the lip
      if (!front) return HF * d;
      const q = Math.min((cf + w * wf - (1 - t) * Lc * ca) / sa, HF * d);
      return fe > 0 ? q + (HF * d - q) * fe : q;
    };
    const emptyS = (d) => lv > 0 ? HE * d : lv;
    const base = (t, d, w) => beta >= 1 ? fillS(t, d, w) : beta <= 0 ? emptyS(d) : beta * fillS(t, d, w) + (1 - beta) * emptyS(d);
    const H = beta * HF + (1 - beta) * HE;
    // the heap proud of the mouth line by the lip (filling only; gone by the time the bowl is heaped to HB, where the
    // filling and emptying shapes meet)
    const lipH = front && beta > 0 ? beta * LIPH * L.lipVar * smooth(0.01 * L.vCav, 0.08 * L.vCav, fill) * (1 - smooth(0.85 * L.vCav, L.vCav, fill)) : 0;
    // the heave: its nose rolls back from the lip (t 1) to the back edge (t 0) with the shoves; behind the nose the bulge,
    // in front of it the nose's face running down into the bowl (to the floor: the load shows where it is higher)
    const hs = 1 - smooth(0.25, 0.6, fs), hPeak = ha * hs * HEAVE * L.heaveVar;   // (sand: none)
    const th = 1.15 - 1.3 * smooth(0, HEAVE_F * L.vCav, fj), hTop = hPeak * (0.85 + 0.15 * SH[1]), step = HV_RATE * dt;
    let still = true, onHeave = false;
    const heave = (s0, t, Fl, gy, gt, hb, HVa, j, rel, prev = s0) => {
      const top = Math.min(hPeak, hTop * gy * (0.7 + 0.3 * gt) * hb + 1.5 * rel * ha * hs), nose = smooth(th - 0.15, th, t), aim = Fl + (top - Fl) * nose * ha * hs;
      if (aim > s0 && HVa[j] < prev) HVa[j] = prev;   // it rolls up over the dirt already in (as drawn last time), not up from the steel
      const d = aim - HVa[j];
      if (Math.abs(d) > 1e-5) { HVa[j] += Math.max(-step, Math.min(step, d)); still = false; }
      onHeave = HVa[j] > Fl + 1e-4 && HVa[j] > s0;
      return onHeave ? HVa[j] : s0;   // (no heave there: the load as it is)
    };
    const proud = (s0, lb, ed) => (lipH > 0 ? s0 + Math.min(lipH * lb * smooth(-0.3, 0.02, s0), Math.max(0, 0.01 + LIPE * ed - s0)) : s0);
    const { T, Y, F, D, R, Ed, E1, n, mx, my, pos, dirt, halfW, FW, S } = L, has = fill > 1e-4;
    const ra = 1 - 0.7 * smooth(0.2, 0.7, fs);   // sand runs smooth: little of the broken plates
    // the broken bumps standing over the mouth line go as the mouth turns past about 75 deg toward the dump: that dirt has
    // only air under it (heapflow.js lets it go first; test_load, the mouth past upright)
    const upR = bk.edges && bk.edges.mouthUp === bk.edges.mouthUp ? smooth(0.0, 0.25, bk.edges.mouthUp) : 1, rStep = 0.6 * Math.max(dt, 1 / 240);
    if (!has) { L.RA.fill(0); L.RAk.fill(0); }   // emptied: the next load starts with no relief of this one's (checker)
    let raMoved = 0;
    for (let i = 0; i < NU * NW; i++) {
      const dome = H * D[i];
      let s = HEAP ? Math.min(hp.H[i], L.rimS[i] + 0.01) : proud(base(T[i], D[i], FW[i]), L.LB[i], Ed[i]);
      // broken plates on top, faded out where the dirt is thin (so a thin load never cuts a pit to the steel). With the heap
      // they go on AFTER the rim's cap (Run 3, the owner 7-8, "too smooth/even": a heaped load stands on the rim's 50 degree
      // cone over most of its top, and capping after the relief planed it off: flat faces, a cake), faded out in the last
      // RIM_EF metres to the plates, so no broken edge stands proud of the rim there (checker 62's slit)
      // (faded in over the first 10 cm of dirt: the rougher top came in too fast on a thin first layer at 7 cm, test_load)
      const fade = smooth(0.0, 0.1, s - F[i]), ef = HEAP ? smooth(0.0, RIM_EF, Ed[i]) : 1;
      // (each point's relief moves at most 0.6 m/s (1 cm a frame): twice the plates' height made 7.9 cm jumps where it
      // came in or a new bite's pattern took over, test_fill)
      const r = R[i] * fade * ra * ef, rt = r > 0 && s > 0 ? r * upR : r;
      const dra = Math.max(-rStep, Math.min(rStep, (has ? rt : 0) - L.RA[i])); L.RA[i] += dra; raMoved = Math.max(raMoved, Math.abs(dra));
      s += L.RA[i];
      if (HEAVE_ON) s = heave(s, T[i], F[i], L.GY[i], L.GT[i], L.HB[i], L.HV, i, R[i] * ra, Math.min(S[i], s));   // (its own broken top inside its speed limit)
      L.HF[i] = HEAVE_ON && onHeave ? 1 : 0;   // the heave is the top here (js/bite.js: a slab on it rides it, it is not buried by it)
      // at the mouth's edge the dirt meets the rim: no higher than 1 cm over it there, rising at most 30 degrees inward
      // (a broken edge standing proud of the rim left a dark slit under it, the sheet look; checker 62)
      s = HEAP ? Math.min(s, L.rimS[i] + 0.01 + Math.max(0, R[i]) * ra * ef * upR) : Math.min(s, Math.max(dome + 0.01 + 0.6 * Ed[i], lipH > 0 || ha > 0 ? 0.01 + LIPE * Ed[i] : -9));
      const t = T[i], b = i % NW, a = (i - b) / NW, ring = a === 0 || a === NU - 1 || b === 0 || b === NW - 1;
      if (ring) s = Math.min(s, -0.005);   // the outer ring sits just under the rim, against the steel all round: closed
      s = Math.min(s, F[i] - 0.012 + 10 * fill);   // the first litres come in as a thin layer
      if (gw > 0) s = Math.min(gw * L.G[i] + (1 - gw) * s, F[i] - 0.012 + 10 * fill);   // (the last litres a thin layer too)
      const seen = has && s > F[i] + 0.003;
      if (!has) s = F[i] - 0.012;
      else s = Math.max(s, F[i] - 0.012);   // under the steel's inside face: hidden, and never out through the plate (3 cm)
      dirt[i] = seen ? 1 : 0; S[i] = s;
      // the side rows: under the mouth line they reach 8 mm into the side plates, so no gap shows down the wall
      let y = Y[i];
      if (b === 0 || b === NW - 1) y = Math.sign(y) * (halfW + 0.028 * smooth(0, -0.005, s));
      pos[3 * i] = E1[0] + mx * t + n[0] * s; pos[3 * i + 1] = E1[1] + my * t + n[1] * s; pos[3 * i + 2] = y;
    }
    // the lumps: sit in the top where there is dirt enough under them, growing in with it (never popping)
    const C = L.clod, lf = 1 - smooth(0.25, 0.6, fs);   // sand has no lumps
    const lumpIn = smooth(0, 0.04 * L.vCav, fill);   // the first 30 litres or so are crumbs: lumps grow in after them
    for (let k = 0; k < L.spots.length; k++) {
      const sp = L.spots[k];
      let s = HEAP ? Math.min(gridAt(hp.H, sp.t, sp.y), gridAt(L.rimS, sp.t, sp.y) + 0.01) : proud(base(sp.t, sp.d, sp.fw), sp.lb, sp.ed);
      const rs = sp.rel * smooth(0.0, 0.1, s - sp.fMax) * ra * (HEAP ? smooth(0.0, RIM_EF, sp.ed) : 1), rst = rs > 0 && s > 0 ? rs * upR : rs;
      L.RAk[k] += Math.max(-rStep, Math.min(rStep, (has ? rst : 0) - L.RAk[k]));
      s += L.RAk[k];
      if (HEAVE_ON) s = heave(s, sp.t, sp.fMax, sp.gy, sp.gt, sp.hb, L.SHV, k, sp.rel * ra);
      s = Math.min(s, sp.fMax - 0.012 + 5 * fill);   // lumps come in slower still (a big one grows over 13 litres or more)
      if (gw > 0) s = Math.min(gw * (L.gL0[k] + Math.min(0, gridAt(L.G, sp.t, sp.y) - L.gG0[k])) + (1 - gw) * s, sp.fMax - 0.012 + 5 * fill);   // going: sinks with the dirt under it
      L.surfAt(sp.t, sp.y, _sv); s = Math.min(s, _sv[0] + 0.01);   // never over the drawn top under it (checker: lumps floating over the heave)
      L.lumpS[k] = s;
      const kk = has ? smooth(0.4 * sp.r, 1.4 * sp.r, s - sp.fMax) * lf * lumpIn : 0, r = sp.r * kk;   // its bottom (1.15 r down) stays clear of the steel
      const sc = s - 0.15 * r;   // set into the dirt, standing well out of it
      C[5 * k] = E1[0] + mx * sp.t + n[0] * sc; C[5 * k + 1] = E1[1] + my * sp.t + n[1] * sc; C[5 * k + 2] = sp.y;
      C[5 * k + 3] = r; C[5 * k + 4] = sp.seed;
    }
    L.hvStill = still; L.raMoving = raMoved > 1e-5;   // (still easing toward its relief: drawn again next frame, not frozen part way; checker)
    return true;
  };
  const has0 = (f) => f > 1e-4;
  // a grid's value at (t, y), blended from the four nearest points
  const gridAt = (A, t, y) => {
    const fa = Math.max(0, Math.min(NU - 1.001, (t - 0.003) / 0.994 * (NU - 1))), fb = Math.max(0, Math.min(NW - 1.001, (y + L.halfW) / (2 * L.halfW) * (NW - 1)));
    const a = Math.floor(fa), b = Math.floor(fb), u = fa - a, v = fb - b, i = a * NW + b;
    return (1 - u) * (1 - v) * A[i] + (1 - u) * v * A[i + 1] + u * (1 - v) * A[i + NW] + u * v * A[i + NW + 1];
  };
  // cut the going load (L.G) back to the fill: the face is a plane at the heap's angle to gravity (normal m, in the
  // profile), rising from the edge the dirt goes over into the bucket; c sets where it sits (bisection on the drawn volume,
  // which only falls as c falls). The cut face is broken too (the same plates as the top, deeper).
  // (the face meets the top in a rounded break 8 cm wide, not a crease: the first litres off a heap take its crown, not
  // one point)
  // the cut face's broken plates, against the top's: the same where it first meets the top (no step there), up to CUT_REL
  // times once it is 12 cm in (fresh breaks stand out more)
  const CUT_REL = opt.cutRel ?? 1.6;
  const relAt = (i, ra) => (1 + (CUT_REL - 1) * smooth(0.02, 0.12, L.G0[i] - L.G[i])) * L.R[i] * ra;
  const smin = (a, b) => { const h = Math.max(0.08 - Math.abs(a - b), 0) / 0.08; return Math.min(a, b) - h * h * 0.02; };
  const cutBack = (bk, fill, fs) => {
    const e = bk.edges, wA = bk.wAxis, uA = bk.uAxis;
    if (!e || !wA || !(L.gF0 > 0)) return;
    const n = L.n, nu = n[0] * uA[0] + n[1] * uA[1];
    const lowU = e.w1 < e.w2 ? e.u1 : e.u2, highU = e.w1 < e.w2 ? e.u2 : e.u1;
    const hd = (highU - lowU) - nu, sg = hd > 1e-6 ? 1 : hd < -1e-6 ? -1 : 0;   // which way "into the bucket" is, across
    const tanH = e.tanH > 0 ? e.tanH : 1, co = 1 / Math.hypot(1, tanH), si = tanH * co;
    const m0 = co * wA[0] - si * sg * uA[0], m1 = co * wA[1] - si * sg * uA[1];
    const nm = Math.max(0.15, n[0] * m0 + n[1] * m1);
    const { T, F, R, G, E1, mx, my } = L, N = NU * NW, ra = 1 - 0.7 * smooth(0.2, 0.7, fs);
    const want = L.gV0 * fill / L.gF0, rl = L.rl || (L.rl = new Float32Array(N));
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < N; i++) {
      const kc = (E1[0] + mx * T[i]) * m0 + (E1[1] + my * T[i]) * m1, rel = rl[i] = relAt(i, ra);
      lo = Math.min(lo, kc + (F[i] - 0.02 - rel) * nm); hi = Math.max(hi, kc + (G[i] + 0.05 - rel) * nm);
    }
    const vol = (c) => {
      let v = 0;
      for (let i = 0; i < N; i++) {
        const kc = (E1[0] + mx * T[i]) * m0 + (E1[1] + my * T[i]) * m1, s = smin(G[i], (c - kc) / nm + rl[i]);
        if (s > F[i]) v += s - F[i];
      }
      return v;
    };
    if (vol(hi) <= want) return;
    for (let it = 0; it < 40; it++) { const c = 0.5 * (lo + hi); if (vol(c) > want) hi = c; else lo = c; }
    const c = 0.5 * (lo + hi);
    for (let i = 0; i < N; i++) {
      const kc = (E1[0] + mx * T[i]) * m0 + (E1[1] + my * T[i]) * m1;
      G[i] = Math.max(F[i] - 0.012, smin(G[i], (c - kc) / nm + rl[i]));
    }
  };
  // the drawn top at mouth fraction t (0 the back top edge, 1 the lip) and across y: out[0] its height over the mouth line
  // (minus: inside), out[1] the steel floor's there, each blended from the four nearest points; true where dirt shows
  // (js/bite.js lays its slabs on it)
  L.surfAt = (t, y, out) => {
    if (!L.F) { out[0] = out[1] = -0.3; return false; }
    const fa = Math.max(0, Math.min(NU - 1.001, (t - 0.003) / 0.994 * (NU - 1))), fb = Math.max(0, Math.min(NW - 1.001, (y + L.halfW) / (2 * L.halfW) * (NW - 1)));
    const a = Math.floor(fa), b = Math.floor(fb), u = fa - a, v = fb - b, i = a * NW + b;
    const w00 = (1 - u) * (1 - v), w01 = (1 - u) * v, w10 = u * (1 - v), w11 = u * v;
    out[0] = w00 * L.S[i] + w01 * L.S[i + 1] + w10 * L.S[i + NW] + w11 * L.S[i + NW + 1];
    out[1] = w00 * L.F[i] + w01 * L.F[i + 1] + w10 * L.F[i + NW] + w11 * L.F[i + NW + 1];
    out[2] = L.HF ? w00 * L.HF[i] + w01 * L.HF[i + 1] + w10 * L.HF[i + NW] + w11 * L.HF[i + NW + 1] : 0;   // the heave's share of the top there
    return w00 * L.dirt[i] + w01 * L.dirt[i + 1] + w10 * L.dirt[i + NW] + w11 * L.dirt[i + NW + 1] >= 0.5;
  };
  return L;
}

// an angular lump of broken dirt: the hull of a dozen points round a slab, so every face is a flat broken face and its
// outline is straight edges and corners (not a bead). THREE and its ConvexGeometry are passed in so this file stays plain
// numbers for the tests. Flat-shaded by its material.
export function brokenClodGeometry(THREE, ConvexGeometry, seed, points = 13) {
  const ax = [1, 0.8 + 0.18 * hashN(seed, 9, 4), 0.58 + 0.24 * hashN(seed, 9, 5)];   // a slab: one long, one short side
  const pts = [];
  for (let c = 0; c < points; c++) {
    const u = 2 * hashN(seed, c, 1) - 1, t = 2 * Math.PI * hashN(seed, c, 2), s = Math.sqrt(1 - u * u), r = 0.82 + 0.18 * hashN(seed, c, 3);
    pts.push(new THREE.Vector3(s * Math.cos(t) * r * ax[0], u * r * ax[2], s * Math.sin(t) * r * ax[1]));
  }
  const g = new ConvexGeometry(pts);
  g.computeVertexNormals(); g.userData.axes = ax;
  return g;
}
