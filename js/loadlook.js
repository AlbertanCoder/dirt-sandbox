// The load in the bucket, drawn (PLAN_RUN2 item 1; drawing only: the bucket's fill and the books are dirt.js's).
// What real buckets show the moment they curl full and lift out of the cut (autopilot/research/item1_load.md):
//   - the load rides WITH the bucket: damp dirt is one packed body, it doesn't level like a liquid as the bucket turns;
//     only what the physics spills leaves it, so the drawn shape is a function of the fill alone, in the bucket's frame;
//   - a full bucket is heaped as a rounded mound over the mouth (not a ridge or a peak), its height about 0.2-0.3 of the
//     mouth's length; a part-full one shows a rough face inside the bowl;
//   - its top is broken dirt: packed plates with flat, tilted faces and creases between them (clod tops), plus a few
//     angular lumps of every size set into it, the same colour as the mass. No round beads, no black gaps.
// Everything here is plain numbers (no THREE), so dev/test_load.mjs checks the same code the page draws with.
//
// Frame: the bucket's profile frame (x, y as in dirt.js's bucket profile; z across the width). The load is built on the
// mouth line E1 -> E2 (t = 0..1 along it) and its outward normal n (s = distance out of the mouth along n; the hollow
// is at s < 0). A column at t runs from the mouth line straight into the hollow to the steel at floor(t).

const h32 = (n) => { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
const hashN = (i, j, k) => h32(Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663) ^ Math.imul(k | 0, 83492791) ^ 0x2c1b3c6d);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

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
function plates(X, Y, c, a, seed) {
  const gx = Math.floor(X / c), gy = Math.floor(Y / c);
  let best = 1e9, v = 0;
  for (let i = gx - 1; i <= gx + 1; i++) for (let j = gy - 1; j <= gy + 1; j++) {
    const cx = (i + 0.15 + 0.7 * hashN(i, j, seed)) * c, cy = (j + 0.15 + 0.7 * hashN(i, j, seed + 1)) * c;
    const d = (X - cx) * (X - cx) + (Y - cy) * (Y - cy);
    if (d < best) {
      best = d;
      const hc = 2 * hashN(i, j, seed + 2) - 1, sx = 2 * hashN(i, j, seed + 3) - 1, sy = 2 * hashN(i, j, seed + 4) - 1;
      v = a * (0.75 * hc + 0.55 * (sx * (X - cx) + sy * (Y - cy)) / c) - 1.2 * d / c * a;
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

export function makeLoadLook(opt = {}) {
  const NU = opt.nu || 40, NW = opt.nw || 34, NCLOD = opt.clods ?? 48, P = opt.domeP || 3.2;
  const relief = opt.relief ?? 1;   // ?loadrelief= for tests (0: the smooth mound)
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
  };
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
      const X = T[i] * Lc;
      R[i] = relief * (plates(X, Y[i], 0.11, 0.032, 11) + plates(X + 3.1, Y[i] + 1.7, 0.04, 0.009, 23) + 0.035 * swell(X, Y[i], 0.32, 31));
    }
    Object.assign(L, { T, Y, F, D, R, Ed, ca, sa });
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
    // the face's line wanders a little across the width (not a ruled edge): metres of x cos + s sin
    L.FW = new Float32Array(NU * NW);
    for (let i = 0; i < NU * NW; i++) L.FW[i] = 0.035 * swell(T[i] * Lc + 5.3, Y[i], 0.22, 41);
    // the lumps set into the top: spread over the mouth, few big, many small (4 to 12 cm across... radius 2-6 cm)
    L.spots = [];
    for (let k = 0; k < NCLOD; k++) {
      const h = hashN(k, 7, 3), r = 0.015 + 0.05 * h * h * h;
      const tm = r / Lc + 0.02, t = tm + (1 - 2 * tm) * hashN(k, 7, 1), yy = (2 * hashN(k, 7, 2) - 1) * (halfW - r - 0.015);
      // the steel under the lump's whole width: the highest floor over the columns it covers
      let fMax = -9; for (let q = -1; q <= 1; q += 0.25) fMax = Math.max(fMax, floorAt(t + q * r / Lc));
      L.spots.push({ t, y: yy, r, fMax, fw: 0.035 * swell(t * Lc + 5.3, yy, 0.22, 41), d: g(2 * t - 1) * g(yy / halfW), rel: relief * (plates(t * Lc, yy, 0.11, 0.032, 11) + 0.035 * swell(t * Lc, yy, 0.32, 31)), seed: (h32(k * 977 + 13) * 4294967296) >>> 0 });
    }
  };

  // the drawn shape for this fill: returns true if anything moved. now: the page's sim clock (s); with it, dirt going out
  // is drawn following the physics' fill OUT_TAU behind (closing that share of the gap a second) and at most OUT_RATE m3
  // a second: the physics lets a load go in bursts (a big chunk and its fines, 60 litres in a 60th of a second at the end
  // of a dump), which took the face down 16 cm in one frame; the drawing spreads a burst over a few frames (the tests,
  // giving no clock, see the fill at once)
  const OUT_RATE = opt.outRate ?? 1.6, OUT_TAU = opt.outTau ?? 0.06;
  L.update = (bk, now) => {
    if (L.bucket !== bk) L.prepare(bk);
    let dt = 0;
    if (now !== undefined) { dt = L.gT !== undefined ? Math.max(0, Math.min(0.1, now - L.gT)) : 0; L.gT = now; }
    const fP = bk.fill > 0 ? bk.fill : 0;
    // (the last 2 litres of a gap close at once: no long tail)
    const gap = L.fill - fP, fill = now !== undefined && gap > 0.002 && L.fill > 1e-4 ? L.fill - Math.min(OUT_RATE * dt, gap * (1 - Math.exp(-dt / OUT_TAU))) : fP;
    const fs = fP > 0 ? Math.max(0, Math.min(1, (bk.fillSand || 0) / fP)) : fill > 0 ? Math.max(0, L.sand) : 0;
    const lv = L.levelOf(fill);
    // which way it is going: a bucket that was full empties level; once (nearly) empty again, the last few litres (what
    // sticks after a dump) slide over to the filling shape a little each frame (under a second), so it next
    // fills from the lip. Past the cap's height the two shapes are the same, so going over to emptying never shows
    let beta = L.beta;
    if (fill <= 1e-4) beta = 1;   // empty: nothing is drawn, so the next bite starts filling from the lip
    else if (lv >= HB) beta = 0;
    else if (fill <= 0.03 * L.vCav) beta = Math.min(1, beta + 0.02);
    // going out: dirt leaves by gravity, so the load is not drawn sinking as a level (the owner, 4 Dec, 7-8: "like a glass of
    // water ... you're drinking it with a straw ... it should fall how gravity would affect it ... some come through the
    // teeth, some roll from the top"). What is left is the load as it was, cut back by a face at the heap's angle to
    // the real (swung) gravity rising from the edge it spills over into the bucket: the top on the high side and the
    // front by the teeth go first, the rest keeps its broken top. The face sits where the drawn dirt left matches the fill.
    const going = has0(L.fill) && fill > 1e-4 && fill < L.fill - 1e-7, easing = L.grav > 0 && L.grav < 1;
    if (fill === L.fill && fs === L.sand && beta === L.beta && !easing) return false;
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
    L.fill = fill; L.sand = fs; L.beta = beta; L.level = lv;
    // filling: the slope from the bowl out to a cap HB high (higher once the heap passes it); emptying: level, then heaped
    const front = lv < 0, c = front ? L.frontOf(fill) : 0, Lc = L.Lc, HF = Math.max(HB, lv), HE = Math.max(0, lv);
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
    const { T, Y, F, D, R, Ed, E1, n, mx, my, pos, dirt, halfW, FW, S } = L, has = fill > 1e-4;
    const ra = 1 - 0.7 * smooth(0.2, 0.7, fs);   // sand runs smooth: little of the broken plates
    for (let i = 0; i < NU * NW; i++) {
      const dome = H * D[i];
      let s = base(T[i], D[i], FW[i]);
      // broken plates on top, faded out where the dirt is thin (so a thin load never cuts a pit to the steel)
      const fade = smooth(0.0, 0.07, s - F[i]);
      s += R[i] * fade * ra;
      // at the mouth's edge the dirt meets the rim: no higher than 1 cm over it there, rising at most 30 degrees inward
      // (a broken edge standing proud of the rim left a dark slit under it, the sheet look; checker 62)
      s = Math.min(s, dome + 0.01 + 0.6 * Ed[i]);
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
      let s = base(sp.t, sp.d, sp.fw);
      s += sp.rel * smooth(0.0, 0.07, s - sp.fMax) * ra;
      s = Math.min(s, sp.fMax - 0.012 + 5 * fill);   // lumps come in slower still (a big one grows over 13 litres or more)
      if (gw > 0) s = Math.min(gw * (L.gL0[k] + Math.min(0, gridAt(L.G, sp.t, sp.y) - L.gG0[k])) + (1 - gw) * s, sp.fMax - 0.012 + 5 * fill);   // going: sinks with the dirt under it
      L.lumpS[k] = s;
      const kk = has ? smooth(0.4 * sp.r, 1.4 * sp.r, s - sp.fMax) * lf * lumpIn : 0, r = sp.r * kk;   // its bottom (1.15 r down) stays clear of the steel
      const sc = s - 0.15 * r;   // set into the dirt, standing well out of it
      C[5 * k] = E1[0] + mx * sp.t + n[0] * sc; C[5 * k + 1] = E1[1] + my * sp.t + n[1] * sc; C[5 * k + 2] = sp.y;
      C[5 * k + 3] = r; C[5 * k + 4] = sp.seed;
    }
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
  // (the face meets the top in a rounded break 6 cm wide, not a crease: the first litres off a heap take its crown, not
  // one point)
  // the cut face's broken plates, against the top's: the same where it first meets the top (no step there), up to CUT_REL
  // times once it is 12 cm in (fresh breaks stand out more)
  const CUT_REL = opt.cutRel ?? 1.6;
  const relAt = (i, ra) => (1 + (CUT_REL - 1) * smooth(0.02, 0.12, L.G0[i] - L.G[i])) * L.R[i] * ra;
  const smin = (a, b) => { const h = Math.max(0.06 - Math.abs(a - b), 0) / 0.06; return Math.min(a, b) - h * h * 0.015; };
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
