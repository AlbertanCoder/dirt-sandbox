// Grain physics (the owner, 5 Dec: "simulate it, don't imitate it": density, gravity, moisture). Moving dirt as grains,
// each with weight, friction and stickiness; dry, damp and wet are just different numbers here, and the clods, the
// curtain, a lump hanging in the bucket and a pile slumping come out of the physics, not out of the drawing.
// Method (autopilot/research/run3_grain_physics_methods.md): position-based dynamics for granular material (Macklin et
// al. 2014, "Unified particle physics for real-time applications"): each small step every grain is moved by gravity,
// then contacts are solved on positions (no overlap; static and sliding friction from the relative slip, so a pile
// stands at about atan(friction)), plus:
//  - moisture's pull between grains (a water bridge: a pull inside a short gap past touching, which snaps further out;
//    none when dry; research: apparent cohesion is zero dry, peaks damp, falls again when soaked),
//  - links inside a clod (damp and wet earth leaves the ground in clods: grains in one clod are linked; a link breaks
//    when stretched past its limit, so a clod cracks apart when it lands hard; wet links stretch and set in their new
//    length instead (clay is plastic), so wet earth sags and slumps rather than shattering),
//  - steel: the bucket's and the box's walls are moving panels with friction and (wet) a pull that holds a skin of mud.
// No drawing and no THREE here: plain arrays, so node tests run it as it is. js/grainlab.js draws it.

const G = 9.81;
export const TUNE = { scale: 1, sleep: 0.04, still: 20, crush: 0.5 };
let SCALE = 1, SLEEP = 0.04, STILL = 20, CRUSH = 1;

// what moisture does (tuned against the real numbers in run3_step5_dry_damp_wet.md: dry soil about 30-35 deg, damp
// stands steeper and comes in clods, soaked earth slumps to 15-20 deg and sticks to steel)
export const MOIST = {   // (each measured by pouring 1200 grains on one spot, dev/test_grains.mjs: dry 32 deg, damp 43, wet the flattest)
  dry:  { mu: 0.45, muK: 0.38, coh: 0,    cohGap: 0,    clump: 0,    linkShare: 0,   linkK: 0,   linkBreak: 0,    plastic: 0,   stick: 0,    stickGap: 0,    visc: 0 },
  damp: { mu: 0.8,  muK: 0.65, coh: 0.03, cohGap: 0.05, clump: 0.22, linkShare: 0.9, linkK: 0.9, linkBreak: 0.06, plastic: 0,   stick: 0.04, stickGap: 0.15, visc: 0 },
  wet:  { mu: 0.05, muK: 0.03, coh: 0,    cohGap: 0.1,  clump: 0.25,  linkShare: 1,   linkK: 0.3, linkBreak: 0.12, plastic: 0.3, stick: 1,  stickGap: 1, visc: 0.15 },
};

const hu = (a, b, c, s) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ s; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// a flat steel panel (a wall of the bucket or the box): a rectangle, centre c, in-plane unit axes u and v, normal n
// pointing to the side the dirt is on, half sizes hu, hv. set() moves it; the pose before the step is kept so the
// friction knows how the steel moved under the grain
export class Panel {
  constructor(hu0, hv0, thick = 0.2) { this.hu = hu0; this.hv = hv0; this.th = thick; this.c = [0, 0, 0]; this.u = [1, 0, 0]; this.v = [0, 0, 1]; this.n = [0, 1, 0]; this.p = null; }
  set(c, u, v, n) { this.c = c.slice(); this.u = u.slice(); this.v = v.slice(); this.n = n.slice(); if (!this.p) this.keep(); }
  keep() { this.p = { c: this.c.slice(), u: this.u.slice(), v: this.v.slice(), n: this.n.slice() }; }
}

export class Grains {
  constructor(max = 4000) {
    this.max = max; this.n = 0;
    const F = () => new Float32Array(max);
    this.x = F(); this.y = F(); this.z = F(); this.ox = F(); this.oy = F(); this.oz = F(); this.vx = F(); this.vy = F(); this.vz = F();
    this.r = F(); this.w = F(); this.ws = F(); this.steel = new Uint8Array(max); this.touch = new Uint8Array(max); this.slow = new Uint8Array(max); this.seed = new Uint32Array(max); this.clump = new Int32Array(max);
    this.lmax = max * 8; this.la = new Int32Array(this.lmax); this.lb = new Int32Array(this.lmax); this.lrest = new Float32Array(this.lmax); this.lon = new Uint8Array(this.lmax); this.nl = 0;
    this.k = { ...MOIST.damp };
    this.panels = []; this.groundY = 0; this.groundMu = 0.9;
    this.pa = new Int32Array(max * 24); this.pb = new Int32Array(max * 24); this.np = 0;   // the pairs near enough to matter this step
    this.hsize = 1; while (this.hsize < 2 * max) this.hsize <<= 1;
    this.hstart = new Int32Array(this.hsize + 1); this.hidx = new Int32Array(max); this.hkey = new Int32Array(max);
    this.broken = 0;
  }
  setMoisture(name) { this.k = { ...MOIST[name] }; this.moist = name; }
  add(x, y, z, r, seed) {
    if (this.n >= this.max) return -1;
    const i = this.n++;
    this.x[i] = this.ox[i] = x; this.y[i] = this.oy[i] = y; this.z[i] = this.oz[i] = z; this.vx[i] = this.vy[i] = this.vz[i] = 0;
    this.r[i] = r; this.w[i] = 1 / (r * r * r); this.seed[i] = seed >>> 0; this.clump[i] = -1;
    return i;
  }
  // keep only the grains f(i) says (before makeClods: links are dropped)
  keep(f) {
    let k = 0;
    for (let i = 0; i < this.n; i++) if (f(i)) {
      for (const a of [this.x, this.y, this.z, this.ox, this.oy, this.oz, this.vx, this.vy, this.vz, this.r, this.w, this.seed]) a[k] = a[i];
      k++;
    }
    this.n = k; this.nl = 0; this.clump.fill(-1);
  }
  // the grains as they came out of the ground: linked into clods (Voronoi cells about k.clump across, so each clod is
  // irregular), a share of the touching pairs in a cell linked
  makeClods() {
    this.nl = 0; const k = this.k; if (!(k.clump > 0)) { this.clump.fill(-1, 0, this.n); return; }
    const c = k.clump;
    for (let i = 0; i < this.n; i++) {   // nearest jittered seed point
      const gx = Math.floor(this.x[i] / c), gy = Math.floor(this.y[i] / c), gz = Math.floor(this.z[i] / c);
      let best = 1e9, id = 0;
      for (let a = gx - 1; a <= gx + 1; a++) for (let b = gy - 1; b <= gy + 1; b++) for (let d = gz - 1; d <= gz + 1; d++) {
        const sx = (a + hu(a, b, d, 5)) * c, sy = (b + hu(a, b, d, 6)) * c, sz = (d + hu(a, b, d, 7)) * c;
        const e = (this.x[i] - sx) ** 2 + (this.y[i] - sy) ** 2 + (this.z[i] - sz) ** 2;
        if (e < best) { best = e; id = (Math.imul(a, 92837111) ^ Math.imul(b, 689287499) ^ Math.imul(d, 283923481)) | 0; }
      }
      this.clump[i] = id;
    }
    this.findPairs(0.15);
    for (let p = 0; p < this.np && this.nl < this.lmax; p++) {
      const i = this.pa[p], j = this.pb[p];
      if (this.clump[i] !== this.clump[j]) continue;
      const d = Math.hypot(this.x[i] - this.x[j], this.y[i] - this.y[j], this.z[i] - this.z[j]);
      if (d > (this.r[i] + this.r[j]) * 1.15) continue;
      if (hu(i, j, 11, 3) > k.linkShare) continue;
      const l = this.nl++; this.la[l] = i; this.lb[l] = j; this.lrest[l] = Math.max(d, this.r[i] + this.r[j]); this.lon[l] = 1;
    }
  }
  // pairs closer than touching plus a margin (fraction of the bigger radius), through a spatial hash
  findPairs(margin) {
    const n = this.n, { x, y, z, r } = this; let rmax = 0; for (let i = 0; i < n; i++) if (r[i] > rmax) rmax = r[i];
    const cell = 2 * rmax * (1 + margin), inv = 1 / cell, mask = this.hsize - 1, hs = this.hstart, key = this.hkey, idx = this.hidx;
    hs.fill(0);
    for (let i = 0; i < n; i++) { const h = (Math.imul(Math.floor(x[i] * inv), 73856093) ^ Math.imul(Math.floor(y[i] * inv), 19349663) ^ Math.imul(Math.floor(z[i] * inv), 83492791)) & mask; key[i] = h; hs[h + 1]++; }
    for (let h = 0; h < this.hsize; h++) hs[h + 1] += hs[h];
    const fill = this._fill || (this._fill = new Int32Array(this.hsize)); fill.set(hs.subarray(0, this.hsize));
    for (let i = 0; i < n; i++) idx[fill[key[i]]++] = i;
    let np = 0; const pa = this.pa, pb = this.pb, cap = pa.length;
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(x[i] * inv), cy = Math.floor(y[i] * inv), cz = Math.floor(z[i] * inv);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
        const h = (Math.imul(cx + a, 73856093) ^ Math.imul(cy + b, 19349663) ^ Math.imul(cz + d, 83492791)) & mask;
        for (let q = hs[h]; q < hs[h + 1]; q++) {
          const j = idx[q]; if (j <= i) continue;
          const dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j], rr = (r[i] + r[j]) * (1 + margin);
          if (dx * dx + dy * dy + dz * dz < rr * rr && np < cap) { pa[np] = i; pb[np] = j; np++; }
        }
      }
    }
    this.np = np;
  }
  // one frame: sub small steps, each with iters passes over the contacts
  step(dt, sub = +(globalThis.GSUB || 2), iters = +(globalThis.GIT || 8)) {
    const h = dt / sub; SCALE = TUNE.scale; SLEEP = TUNE.sleep; STILL = TUNE.still; CRUSH = TUNE.crush;
    for (let s = 0; s < sub; s++) {
      const n = this.n, { x, y, z, ox, oy, oz, vx, vy, vz } = this;
      for (let i = 0; i < n; i++) {   // move by what it carries and gravity
        ox[i] = x[i]; oy[i] = y[i]; oz[i] = z[i];
        vy[i] -= G * h;
        x[i] += vx[i] * h; y[i] += vy[i] * h; z[i] += vz[i] * h;
      }
      this.findPairs(Math.max(0.1, this.k.cohGap));
      // a stack holds (Macklin 2014, stack-height mass scaling): for the contacts, a grain counts heavier the lower it
      // sits, so the ones underneath are not shoved down by the weight of the ones on top and the heap doesn't sink
      for (let i = 0; i < n; i++) { this.ws[i] = this.w[i] * Math.exp(SCALE * Math.min(3, y[i] - this.groundY)); this.steel[i] = 0; this.touch[i] = 0; }
      this.unOverlap();
      for (let it = 0; it < iters; it++) { this.solvePairs(); this.solveLinks(it === iters - 1); this.solveSteel(); }
      const ih = 1 / h, vmax = 12;
      for (let i = 0; i < n; i++) {
        let a = (x[i] - ox[i]) * ih, b = (y[i] - oy[i]) * ih, c = (z[i] - oz[i]) * ih;
        const sp = Math.hypot(a, b, c); if (sp > vmax) { const f = vmax / sp; a *= f; b *= f; c *= f; }
        // at rest (Macklin 2014, sleeping): slower than the limit and not carried by steel, it stays put; without this
        // the solver's small leftover jitter lets a heap creep flat
        // (only resting on something: a grain just let go is slow too; and slow for a while: one that has just landed
        // is slow for a moment before it rolls off)
        if (sp < SLEEP && this.touch[i] && !this.steel[i]) { if (this.slow[i] < 255) this.slow[i]++; } else this.slow[i] = 0;
        if (this.slow[i] >= STILL) { x[i] = ox[i]; y[i] = oy[i]; z[i] = oz[i]; vx[i] = vy[i] = vz[i] = 0; continue; }
        vx[i] = a * 0.999; vy[i] = b * 0.999; vz[i] = c * 0.999;
      }
      if (this.k.visc > 0) this.thicken(this.k.visc);
      for (const p of this.panels) p.keep();
    }
  }
  // overlaps the grains already had at the start of the step are pushed apart without giving them speed (Macklin
  // 2014, pre-stabilisation): the start and the end positions both move, so a grain squeezed in (or placed packed
  // too tight) eases out instead of firing off like a spring
  unOverlap() {
    const { x, y, z, ox, oy, oz, r, pa, pb } = this, ww = this.ws, np = this.np;
    for (let p = 0; p < np; p++) {
      const i = pa[p], j = pb[p];
      let dx = ox[i] - ox[j], dy = oy[i] - oy[j], dz = oz[i] - oz[j];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, pen = r[i] + r[j] - d;
      if (pen <= 0) continue;
      dx /= d; dy /= d; dz /= d;
      const ws = ww[i] + ww[j], ai = pen * ww[i] / ws, aj = pen * ww[j] / ws;
      x[i] += dx * ai; y[i] += dy * ai; z[i] += dz * ai; ox[i] += dx * ai; oy[i] += dy * ai; oz[i] += dz * ai;
      x[j] -= dx * aj; y[j] -= dy * aj; z[j] -= dz * aj; ox[j] -= dx * aj; oy[j] -= dy * aj; oz[j] -= dz * aj;
    }
  }
  // mud's thickness (wet): grains touching move more alike, a share of their difference in speed taken out, so wet
  // earth flows slowly as one mass and slumps instead of standing or splashing (XSPH-style viscosity)
  thicken(c) {
    const { vx, vy, vz, x, y, z, r, pa, pb } = this, np = this.np;
    for (let p = 0; p < np; p++) {
      const i = pa[p], j = pb[p], d = Math.hypot(x[i] - x[j], y[i] - y[j], z[i] - z[j]);
      if (d > (r[i] + r[j]) * 1.05) continue;
      const ax = (vx[j] - vx[i]) * c * 0.5, ay = (vy[j] - vy[i]) * c * 0.5, az = (vz[j] - vz[i]) * c * 0.5;
      vx[i] += ax; vy[i] += ay; vz[i] += az; vx[j] -= ax; vy[j] -= ay; vz[j] -= az;
    }
  }
  solvePairs() {
    const { x, y, z, ox, oy, oz, r, pa, pb } = this, ww = this.ws, k = this.k, np = this.np, gap = k.cohGap, coh = k.coh;
    for (let p = 0; p < np; p++) {
      const i = pa[p], j = pb[p];
      let dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, rr = r[i] + r[j];
      const wi = ww[i], wj = ww[j], ws = wi + wj;
      if (d < rr) {   // touching: push apart, then friction from the slip this step
        dx /= d; dy /= d; dz /= d; this.touch[i] = this.touch[j] = 1;
        const pen = rr - d, ai = wi / ws, aj = wj / ws;
        x[i] += dx * pen * ai; y[i] += dy * pen * ai; z[i] += dz * pen * ai;
        x[j] -= dx * pen * aj; y[j] -= dy * pen * aj; z[j] -= dz * pen * aj;
        let sx = (x[i] - ox[i]) - (x[j] - ox[j]), sy = (y[i] - oy[i]) - (y[j] - oy[j]), sz = (z[i] - oz[i]) - (z[j] - oz[j]);
        const sn = sx * dx + sy * dy + sz * dz; sx -= sn * dx; sy -= sn * dy; sz -= sn * dz;
        const st = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (st > 1e-9) {
          const f = st < k.mu * pen ? 1 : Math.min(1, k.muK * pen / st);   // stuck, or sliding against kinetic friction
          x[i] -= sx * f * ai; y[i] -= sy * f * ai; z[i] -= sz * f * ai;
          x[j] += sx * f * aj; y[j] += sy * f * aj; z[j] += sz * f * aj;
        }
      } else if (coh > 0 && d < rr * (1 + gap)) {   // a water bridge: pulls the gap shut, snaps at the gap's end
        const pull = (d - rr) * coh;
        dx /= d; dy /= d; dz /= d;
        x[i] -= dx * pull * wi / ws; y[i] -= dy * pull * wi / ws; z[i] -= dz * pull * wi / ws;
        x[j] += dx * pull * wj / ws; y[j] += dy * pull * wj / ws; z[j] += dz * pull * wj / ws;
      }
    }
  }
  solveLinks(last) {
    const { x, y, z, w, la, lb, lrest, lon } = this, k = this.k, nl = this.nl;
    for (let l = 0; l < nl; l++) {
      if (!lon[l]) continue;
      const i = la[l], j = lb[l];
      let dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, rest = lrest[l], strain = (d - rest) / rest;
      if (strain > k.linkBreak || strain < -CRUSH * k.linkBreak) { lon[l] = 0; this.broken++; continue; }   // cracked: pulled apart, or crushed when it lands
      if (last && k.plastic > 0) lrest[l] = rest + (d - rest) * k.plastic;   // clay: it sets in its new shape
      if (d < rest) continue;   // a link only holds together; the contacts push apart
      const c = (d - rest) * k.linkK, ws = w[i] + w[j];
      dx /= d; dy /= d; dz /= d;
      x[i] -= dx * c * w[i] / ws; y[i] -= dy * c * w[i] / ws; z[i] -= dz * c * w[i] / ws;
      x[j] += dx * c * w[j] / ws; y[j] += dy * c * w[j] / ws; z[j] += dz * c * w[j] / ws;
    }
  }
  solveSteel() {
    const { x, y, z, ox, oy, oz, r } = this, n = this.n, k = this.k, gy = this.groundY, gm = this.groundMu;
    for (let i = 0; i < n; i++) {   // the ground: a flat floor with high friction (the grid takes over in the game)
      const pen = gy + r[i] - y[i];
      if (pen > 0) {
        y[i] += pen; this.touch[i] = 1;
        const sx = x[i] - ox[i], sz = z[i] - oz[i], st = Math.hypot(sx, sz);
        if (st > 1e-9) { const f = st < gm * pen ? 1 : Math.min(1, gm * 0.8 * pen / st); x[i] -= sx * f; z[i] -= sz * f; }
      }
    }
    for (const P of this.panels) {
      const { c, u, v, n: nn, p } = P;
      for (let i = 0; i < n; i++) {
        const qx = x[i] - c[0], qy = y[i] - c[1], qz = z[i] - c[2];
        const a = qx * u[0] + qy * u[1] + qz * u[2]; if (a < -P.hu || a > P.hu) continue;
        const b = qx * v[0] + qy * v[1] + qz * v[2]; if (b < -P.hv || b > P.hv) continue;
        const hgt = qx * nn[0] + qy * nn[1] + qz * nn[2], ri = r[i];
        if (hgt < -P.th || hgt > ri * (1 + k.stickGap) + 1e-4) continue;
        // where this point of steel was at the start of the step: the steel's own slip under the grain
        const px = p.c[0] + a * p.u[0] + b * p.v[0] + hgt * p.n[0], py = p.c[1] + a * p.u[1] + b * p.v[1] + hgt * p.n[1], pz = p.c[2] + a * p.u[2] + b * p.v[2] + hgt * p.n[2];
        const ex = c[0] + a * u[0] + b * v[0] + hgt * nn[0], ey = c[1] + a * u[1] + b * v[1] + hgt * nn[1], ez = c[2] + a * u[2] + b * v[2] + hgt * nn[2];
        this.steel[i] = 1;
        if (hgt < ri) {
          const pen = ri - hgt;
          x[i] += nn[0] * pen; y[i] += nn[1] * pen; z[i] += nn[2] * pen;
          let sx = (x[i] - ox[i]) - (ex - px), sy = (y[i] - oy[i]) - (ey - py), sz = (z[i] - oz[i]) - (ez - pz);
          const sn = sx * nn[0] + sy * nn[1] + sz * nn[2]; sx -= sn * nn[0]; sy -= sn * nn[1]; sz -= sn * nn[2];
          const st = Math.sqrt(sx * sx + sy * sy + sz * sz), mu = 0.55 + k.stick;   // steel is smoother than dirt on dirt; mud grips it
          if (st > 1e-9) { const f = st < mu * pen ? 1 : Math.min(1, 0.8 * mu * pen / st); x[i] -= sx * f; y[i] -= sy * f; z[i] -= sz * f; }
        } else if (k.stick > 0) {   // a film of mud on the steel holds the grain against it
          const pull = (hgt - ri) * k.stick;
          x[i] -= nn[0] * pull; y[i] -= nn[1] * pull; z[i] -= nn[2] * pull;
        }
      }
    }
  }
  // tests and the lab: the heap's side angle (deg) round (cx, cz): the highest grain top in 5 cm rings, the slope
  // between 80% and 20% of the top height
  heapAngle(cx, cz, inside = () => true) {
    const N = 80, top = new Float32Array(N), cnt = new Int32Array(N);
    for (let i = 0; i < this.n; i++) { if (!inside(i)) continue; const b = Math.floor(Math.hypot(this.x[i] - cx, this.z[i] - cz) / 0.05); if (b < N) { top[b] = Math.max(top[b], this.y[i] + this.r[i] - this.groundY); cnt[b]++; } }
    // (loose strays don't make a heap: a ring needs grains covering a fifth of it, else it counts as bare)
    for (let b = 0; b < N; b++) if (cnt[b] < Math.max(2, 0.2 * (2 * Math.PI * (b + 0.5) * 0.05 * 0.05) / (Math.PI * 0.045 * 0.045))) top[b] = 0;
    for (let b = N - 2; b >= 0; b--) top[b] = Math.max(top[b], top[b + 1]);   // (outward it can only go down)
    const H = top[0]; let a = -1, b = -1; for (let k = 0; k < N; k++) { if (a < 0 && top[k] < 0.8 * H) a = k; if (b < 0 && top[k] < 0.2 * H) b = k; }
    if (a < 0 || b <= a) return { deg: 90, height: H };
    return { deg: Math.atan2(top[a - 1] - top[b], (b - a + 1) * 0.05) * 180 / Math.PI, height: H, foot: b * 0.05 };
  }
  // tests and the lab: linked clods at rest (union-find over unbroken links): share of grains in clods of 4 or more
  clodShare() {
    const n = this.n, par = new Int32Array(n); for (let i = 0; i < n; i++) par[i] = i;
    const f = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (let l = 0; l < this.nl; l++) if (this.lon[l]) { const a = f(this.la[l]), b = f(this.lb[l]); if (a !== b) par[a] = b; }
    const size = new Int32Array(n); for (let i = 0; i < n; i++) size[f(i)]++;
    let inBig = 0; for (let i = 0; i < n; i++) if (size[f(i)] >= 4) inBig++;
    return inBig / Math.max(1, n);
  }
}

// a bucket: floor, back and two sides (open at the lip and the top), turning about its top back edge. Local frame:
// x from the back (0) to the lip (L), y up from the floor, z across. ang: how far it has curled out (rad; the lip
// goes down). pos: where the pivot is
export class Bucket {
  constructor(L = 1.1, H = 0.85, W = 1.3) {
    this.L = L; this.H = H; this.W = W; this.ang = 0; this.pos = [0, 2.6, 0];
    this.floor = new Panel(L / 2 + 0.05, W / 2); this.back = new Panel(H / 2 + 0.05, W / 2); this.sideA = new Panel(L / 2 + 0.05, H / 2 + 0.05); this.sideB = new Panel(L / 2 + 0.05, H / 2 + 0.05);
    this.place();
  }
  panels() { return [this.floor, this.back, this.sideA, this.sideB]; }
  // local point (bucket frame, pivot at the top back edge: (0, H, 0)) to world
  toWorld(lx, ly, lz) {
    const c = Math.cos(this.ang), s = Math.sin(this.ang), px = lx, py = ly - this.H;
    return [this.pos[0] + px * c + py * s, this.pos[1] - px * s + py * c, this.pos[2] + lz];
  }
  dir(lx, ly, lz) { const c = Math.cos(this.ang), s = Math.sin(this.ang); return [lx * c + ly * s, -lx * s + ly * c, lz]; }
  place() {
    const L = this.L, H = this.H, W = this.W;
    this.floor.set(this.toWorld(L / 2, 0, 0), this.dir(1, 0, 0), this.dir(0, 0, 1), this.dir(0, 1, 0));
    this.back.set(this.toWorld(0, H / 2, 0), this.dir(0, 1, 0), this.dir(0, 0, 1), this.dir(1, 0, 0));
    this.sideA.set(this.toWorld(L / 2, H / 2, -W / 2), this.dir(1, 0, 0), this.dir(0, 1, 0), this.dir(0, 0, 1));
    this.sideB.set(this.toWorld(L / 2, H / 2, W / 2), this.dir(1, 0, 0), this.dir(0, 1, 0), this.dir(0, 0, -1));
  }
  // is a world point inside the bucket's walls (carry-back)
  holds(x, y, z) {
    const c = Math.cos(this.ang), s = Math.sin(this.ang), dx = x - this.pos[0], dy = y - this.pos[1];
    const lx = dx * c - dy * s, ly = dx * s + dy * c + this.H;
    return lx > -0.05 && lx < this.L && ly > -0.05 && ly < this.H + 0.3 && Math.abs(z - this.pos[2]) < this.W / 2;
  }
}

// a loaded bucket as it comes out of the dig: curled back (CARRY), filled, settled, the spill over its edges gone (the
// operator shakes it off), then the moisture's clods made in the dirt as it sits. Returns how many grains.
export const CARRY = -0.8;
export function loadBucket(gr, bk, R = 0.045, seed = 7, moist = 'damp') {
  bk.ang = CARRY; for (const p of bk.panels()) p.p = null; bk.place();
  gr.n = 0; gr.nl = 0; gr.broken = 0; gr.setMoisture('dry'); gr.panels = bk.panels();
  fillBucket(gr, bk, R, 0.55, seed);
  for (let f = 0; f < 50; f++) gr.step(1 / 60);
  gr.keep((i) => bk.holds(gr.x[i], gr.y[i], gr.z[i]) && gr.y[i] > bk.toWorld(0, 0, 0)[1] - 0.6);
  for (let i = 0; i < gr.n; i++) gr.vx[i] = gr.vy[i] = gr.vz[i] = 0;
  gr.setMoisture(moist); gr.makeClods(); gr.broken = 0;
  return gr.n;
}
// fill a bucket heaped with grains of about R (radius), each 80-120% of it; returns how many
export function fillBucket(gr, bk, R = 0.04, heap = 0.25, seed = 1) {
  const L = bk.L, H = bk.H, W = bk.W, sp = 2 * R * 0.98;
  let k = 0;
  for (let ly = R; ly < H + heap; ly += sp * 0.87) for (let lx = R; lx < L - R; lx += sp) for (let lz = -W / 2 + R; lz < W / 2 - R; lz += sp) {
    const t = (lx - L / 2) / (L / 2), q = lz / (W / 2), top = H + heap * Math.max(0, 1 - t * t * 0.8 - q * q) - R;
    if (ly > top) continue;
    const h = Math.imul(k + 1, 2654435761) ^ seed; k++;
    const jx = (hu(k, 1, seed, 9) - 0.5) * 0.3 * R, jz = (hu(k, 2, seed, 9) - 0.5) * 0.3 * R;
    const p = bk.toWorld(lx + jx, ly, lz + jz), r = R * (0.8 + 0.4 * hu(k, 3, seed, 9));
    gr.add(p[0], p[1], p[2], r, h);
  }
  return k;
}
