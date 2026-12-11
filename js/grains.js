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

import { bucketProfile } from './dirt.js?b=099bf739db';

const G = 9.81;
export const TUNE = { scale: 1, sleep: 0.04, still: 20, crush: 0.5, adhere: 0.002, restK: 1 };
// the at-rest limit is for a grain this size (m, radius; the core's tuned size): a bigger grain's small steps are longer
// and its leftover creep faster in proportion, so the limit grows with it (else a heap of bigger grains creeps flatter)
export const SLEEP_R0 = 0.03;   // (0.045, the size it was first tuned at, left the phone's 18 cm truck grains creeping: dry 26 deg)
let SCALE = 1, SLEEP = 0.04, STILL = 20, CRUSH = 1, ADHERE = 0.002, REST = 1;
// a stack holds (the solver counts lower grains heavier) only up to a heap's height: in a raised truck box (1.6 m up
// and more) the load's low tail end counted up to 5x heavier than the load above it, a dam it couldn't push out, so
// the load held to 48 deg and then rushed out (real dirt streams from about 25-30 deg)
export const STACK_HEIGHT = 1.5;
// a truck box's plates: worn steel, soil sliding on it at about 2/3 of its own friction angle (0.47, about 25 deg; the
// bucket's own steel keeps 0.55, set with its dumps). Mud's grip (stick) adds to it. (0.35 let a load go at 27 deg dry,
// 31 damp; real tips go at 30-40 dry, 35-45 damp: research/run4_real_tips.md; 0.47: 30 and 39)
export const PLATE_GRIP = 0.47;

// what moisture does (tuned against the real numbers in run3_step5_dry_damp_wet.md: dry soil about 30-35 deg, damp
// stands steeper and comes in clods; Run 4, from real truck tips (research/run4_real_tips.md): wet earth comes out as a
// sticky slab and heaps steep and rough close behind the truck, a little left stuck in the box. Soaked earth that
// slumps to 15-20 deg is mud: its own material later, kept here as mud).
// rest: how readily a slow grain comes to rest (the at-rest limit, x SLEEP_R0's size rule); a truck's whole load
// arriving at once kept the surface creeping flat with one limit for all: dry 26 deg, damp 20 at 12 cm grains
export const MOIST = {   // (each measured by pouring 1200 grains on one spot, dev/test_grains.mjs: dry 32 deg, damp 43, wet the flattest)
  dry:  { rest: 0.85, mu: 0.45, muK: 0.38, coh: 0,    cohGap: 0,    clump: 0,    linkShare: 0,   linkK: 0,   linkBreak: 0,    plastic: 0,   stick: 0,    stickGap: 0,    visc: 0 },
  damp: { rest: 1.4, mu: 0.8,  muK: 0.65, coh: 0.03, cohGap: 0.05, clump: 0.22, linkShare: 0.9, linkK: 0.9, linkBreak: 0.15, plastic: 0,   stick: 0.04, stickGap: 0.15, visc: 0 },
  wet:  { rest: 1.8, mu: 0.6, muK: 0.5, coh: 0.04, cohGap: 0.1,  clump: 0.25,  linkShare: 1,   linkK: 0.3, linkBreak: 0.35, plastic: 0.3, stick: 0.25, stickGap: 1, visc: 0.15 },
  mud:  { rest: 1, mu: 0.05, muK: 0.03, coh: 0,    cohGap: 0.1,  clump: 0.25,  linkShare: 1,   linkK: 0.3, linkBreak: 0.35, plastic: 0.3, stick: 0.4,  stickGap: 1, visc: 0.15 },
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
  // the grains within reach of the steel this step (round the panels' middle, as far as the farthest corner)
  findNear() {
    if (!this.near || this.near.length < this.max) this.near = new Int32Array(this.max);
    let cx = 0, cy = 0, cz = 0; const P = this.panels, m = P.length;
    if (!m) { this.nNear = 0; return; }
    if (this.shell) {   // the game's bucket: round its pin, as far as its farthest steel and a heap
      const R = 2.2, R2 = R * R, [bx, by, bz] = this.shell.pos, { x, y, z } = this; let k = 0;
      for (let i = 0; i < this.n; i++) { const dx = x[i] - bx, dy = y[i] - by, dz = z[i] - bz; if (dx * dx + dy * dy + dz * dz < R2) this.near[k++] = i; }
      this.nNear = k; return;
    }
    for (const p of P) { cx += p.c[0] / m; cy += p.c[1] / m; cz += p.c[2] / m; }
    let R = 0; for (const p of P) R = Math.max(R, Math.hypot(p.c[0] - cx, p.c[1] - cy, p.c[2] - cz) + Math.hypot(p.cut ? 1.2 : p.hu, p.cut ? 1.2 : p.hv) + p.th);
    R += 0.3; const R2 = R * R, { x, y, z } = this; let k = 0;
    for (let i = 0; i < this.n; i++) { const dx = x[i] - cx, dy = y[i] - cy, dz = z[i] - cz; if (dx * dx + dy * dy + dz * dz < R2) this.near[k++] = i; }
    this.nNear = k;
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
    const h = dt / sub; SCALE = TUNE.scale; SLEEP = TUNE.sleep; REST = (this.k.rest ?? 1) * TUNE.restK; STILL = TUNE.still; CRUSH = TUNE.crush; ADHERE = TUNE.adhere;
    for (let s = 0; s < sub; s++) {
      const n = this.n, { x, y, z, ox, oy, oz, vx, vy, vz, r } = this;
      for (let i = 0; i < n; i++) {   // move by what it carries and gravity
        ox[i] = x[i]; oy[i] = y[i]; oz[i] = z[i];
        vy[i] -= G * h;
        x[i] += vx[i] * h; y[i] += vy[i] * h; z[i] += vz[i] * h;
      }
      this.findPairs(Math.max(0.1, this.k.cohGap));
      // a stack holds (Macklin 2014, stack-height mass scaling): for the contacts, a grain counts heavier the lower it
      // sits, so the ones underneath are not shoved down by the weight of the ones on top and the heap doesn't sink
      for (let i = 0; i < n; i++) { this.ws[i] = this.w[i] * Math.exp(SCALE * Math.min(STACK_HEIGHT, y[i] - this.groundY)); this.steel[i] = 0; this.touch[i] = 0; }
      this.unOverlap();
      this.findNear();
      for (let it = 0; it < iters; it++) { this.solvePairs(); this.solveLinks(it === iters - 1); this.solveSteel(); }
      const ih = 1 / h, vmax = 12;
      for (let i = 0; i < n; i++) {
        let a = (x[i] - ox[i]) * ih, b = (y[i] - oy[i]) * ih, c = (z[i] - oz[i]) * ih;
        const sp = Math.hypot(a, b, c); if (sp > vmax) { const f = vmax / sp; a *= f; b *= f; c *= f; }
        // at rest (Macklin 2014, sleeping): slower than the limit and not carried by steel, it stays put; without this
        // the solver's small leftover jitter lets a heap creep flat
        // (only resting on something: a grain just let go is slow too; and slow for a while: one that has just landed
        // is slow for a moment before it rolls off)
        // (only held up from below: the limit is above what gravity adds in one small step, so a grain whose support
        // went would hang asleep in the air; checker, 5 Dec)
        if (sp < SLEEP * REST * r[i] / SLEEP_R0 && (this.touch[i] & 2) && !this.steel[i]) { if (this.slow[i] < 255) this.slow[i]++; } else this.slow[i] = 0;
        if (this.slow[i] >= STILL) { x[i] = ox[i]; y[i] = oy[i]; z[i] = oz[i]; vx[i] = vy[i] = vz[i] = 0; continue; }
        vx[i] = a * 0.999; vy[i] = b * 0.999; vz[i] = c * 0.999;
      }
      if (this.k.visc > 0) this.thicken(this.k.visc);
      for (const p of this.panels) p.keep();
      if (this.shell) this.shell.keep();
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
        dx /= d; dy /= d; dz /= d; this.touch[i] |= dy > 0.3 ? 3 : 1; this.touch[j] |= dy < -0.3 ? 3 : 1;   // (2: held up from below)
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
    const cut = k.weak && this.shell && this.shell.map ? this.shell : null;
    const shear = last && k.shear && this.lrx ? k.shear : 0; if (shear) this.fitRot();   // (dug ground: bonds also break by shear)
    for (let l = 0; l < nl; l++) {
      if (!lon[l]) continue;
      const i = la[l], j = lb[l];
      let dx = x[i] - x[j], dy = y[i] - y[j], dz = z[i] - z[j];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, rest = lrest[l], strain = (d - rest) / rest;
      const brk = this.lweak && this.lweak[l] && k.weak ? k.linkBreak * k.weak : k.linkBreak;   // (dug ground, js/soilblock.js: weaker between its natural clods, so it cracks along them)
      if (strain > brk || strain < -CRUSH * k.linkBreak) { lon[l] = 0; this.broken++; continue; }
      if (shear && this.lcnt[i] >= 3 && this.lcnt[j] >= 3) {   // sheared: the link's offset no longer fits either end's turn
        const rx = this.lrx[l], ry = this.lry[l], rz = this.lrz[l], L0 = Math.hypot(rx, ry, rz) || 1e-6, ex = x[j] - x[i], ey = y[j] - y[i], ez = z[j] - z[i];
        let best = 1e9; for (const g of [i, j]) { const R = this.rotM(g); best = Math.min(best, Math.hypot(ex - (R[0] * rx + R[1] * ry + R[2] * rz), ey - (R[3] * rx + R[4] * ry + R[5] * rz), ez - (R[6] * rx + R[7] * ry + R[8] * rz))); }
        if (best / L0 > shear) { lon[l] = 0; this.broken++; continue; }
      }
      if (cut && this.cutBy(cut, (x[i] + x[j]) / 2, (y[i] + y[j]) / 2, (z[i] + z[j]) / 2, z[i], z[j])) { lon[l] = 0; this.broken++; continue; }   // (dug ground: the steel cuts a bond, as on the chip)   // cracked: pulled apart, or crushed when it lands
      if (last && k.plastic > 0) lrest[l] = rest + (d - rest) * k.plastic;   // clay: it sets in its new shape
      if (last && k.creep && lrest[l] > k.creep * (this.r[i] + this.r[j])) lrest[l] = k.creep * (this.r[i] + this.r[j]);   // (dug ground: mud creeps only so far longer, then tears; endless creep lifted the whole bed in sheets, 6 Dec)
      if (d < rest) continue;   // a link only holds together; the contacts push apart
      const c = (d - rest) * k.linkK, ws = w[i] + w[j];
      dx /= d; dy /= d; dz /= d;
      x[i] -= dx * c * w[i] / ws; y[i] -= dy * c * w[i] / ws; z[i] -= dz * c * w[i] / ws;
      x[j] += dx * c * w[j] / ws; y[j] += dy * c * w[j] / ws; z[j] += dz * c * w[j] / ws;
    }
  }
  // each grain's turn: the best-fit rotation of its bonded neighbours' offsets now against when bonded (shape matching;
  // rotation extraction after Mueller et al. 2016, warm started from the last step), so a clod tumbling whole keeps its
  // bonds and only ground that is sheared out of shape breaks
  fitRot() {
    const n = this.n, A = this.rA || (this.rA = new Float32Array(9 * this.max)), cnt = this.lcnt || (this.lcnt = new Uint8Array(this.max)), q = this.rq;
    A.fill(0, 0, 9 * n); cnt.fill(0, 0, n);
    for (let l = 0; l < this.nl; l++) {
      if (!this.lon[l]) continue; const i = this.la[l], j = this.lb[l], rx = this.lrx[l], ry = this.lry[l], rz = this.lrz[l];
      const ex = this.x[j] - this.x[i], ey = this.y[j] - this.y[i], ez = this.z[j] - this.z[i];
      for (const g of [i, j]) { const o = 9 * g; A[o] += ex * rx; A[o + 1] += ex * ry; A[o + 2] += ex * rz; A[o + 3] += ey * rx; A[o + 4] += ey * ry; A[o + 5] += ey * rz; A[o + 6] += ez * rx; A[o + 7] += ez * ry; A[o + 8] += ez * rz; if (cnt[g] < 255) cnt[g]++; }
    }
    for (let g = 0; g < n; g++) {
      if (cnt[g] < 3) continue; const o = 9 * g;
      for (let it = 0; it < 4; it++) {
        const R = this.rotM(g);
        // omega = sum over columns c of R_c x A_c, over |sum R_c . A_c|
        let wx = 0, wy = 0, wz = 0, dd = 0;
        for (let c = 0; c < 3; c++) {
          const r0 = R[c], r1 = R[3 + c], r2 = R[6 + c], a0 = A[o + c], a1 = A[o + 3 + c], a2 = A[o + 6 + c];
          wx += r1 * a2 - r2 * a1; wy += r2 * a0 - r0 * a2; wz += r0 * a1 - r1 * a0; dd += r0 * a0 + r1 * a1 + r2 * a2;
        }
        const s2 = 1 / (Math.abs(dd) + 1e-9); wx *= s2; wy *= s2; wz *= s2; const w = Math.hypot(wx, wy, wz); if (w < 1e-7) break;
        const h = Math.sin(w / 2) / w, qw = Math.cos(w / 2), qx = wx * h, qy = wy * h, qz = wz * h, p = 4 * g;
        const a = q[p], b = q[p + 1], c2 = q[p + 2], d = q[p + 3];   // (w, x, y, z) = turn * q
        let nw = qw * a - qx * b - qy * c2 - qz * d, nx = qw * b + qx * a + qy * d - qz * c2, ny = qw * c2 - qx * d + qy * a + qz * b, nz = qw * d + qx * c2 - qy * b + qz * a;
        const m = Math.hypot(nw, nx, ny, nz) || 1; q[p] = nw / m; q[p + 1] = nx / m; q[p + 2] = ny / m; q[p + 3] = nz / m;
      }
    }
  }
  rotM(g) {   // grain g's turn as a 3x3 (row major)
    const p = 4 * g, w = this.rq[p], x = this.rq[p + 1], y = this.rq[p + 2], z = this.rq[p + 3], R = this._R || (this._R = new Float32Array(9));
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - w * z); R[2] = 2 * (x * z + w * y);
    R[3] = 2 * (x * y + w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - w * x);
    R[6] = 2 * (x * z - w * y); R[7] = 2 * (y * z + w * x); R[8] = 1 - 2 * (x * x + y * y);
    return R;
  }
  // does the bucket's steel lie across a link (its middle in the shell or teeth, or its ends either side of a side plate)?
  cutBy(bk, mx, my, mz, zi, zj) {
    const hw = bk.W / 2, dz = Math.abs(mz - bk.pos[2]); if (dz > hw + 0.03) return false;
    const c = Math.cos(bk.ang), s = Math.sin(bk.ang), ux = mx - bk.pos[0], uy = my - bk.pos[1], bx = ux * c + uy * s, by = -ux * s + uy * c, M = bk.map;
    const a = Math.round((bx - M.x0) / M.D), b = Math.round((by - M.y0) / M.D);
    if (a >= 0 && b >= 0 && a < M.NX && b < M.NY && M.sd[b * M.NX + a] < 0) return true;
    if ((Math.abs(zi - bk.pos[2]) > hw) !== (Math.abs(zj - bk.pos[2]) > hw)) { bk._outl = bk._outl || bk.prof.outer.concat(bk.prof.teeth.slice(1, 2)); return inPoly(bk._outl, bx, by); }
    return false;
  }
  solveSteel() {
    const { x, y, z, ox, oy, oz, r } = this, n = this.n, k = this.k, gy = this.groundY, gm = this.groundMu;
    if (this.shell) this.shell.collide(this, this.near, this.nNear);
    for (let i = 0; i < n; i++) {   // the ground: a flat floor with high friction (the grid takes over in the game)
      const pen = gy + r[i] - y[i];
      if (pen > 0) {
        y[i] += pen; this.touch[i] = 3;
        const sx = x[i] - ox[i], sz = z[i] - oz[i], st = Math.hypot(sx, sz);
        if (st > 1e-9) { const f = st < gm * pen ? 1 : Math.min(1, gm * 0.8 * pen / st); x[i] -= sx * f; z[i] -= sz * f; }
      }
    }
    const near = this.near, nn0 = this.nNear;
    for (const P of this.panels) {
      const { c, u, v, n: n1, p } = P, nn = [0, 0, 0], np = [0, 0, 0];
      for (let q = 0; q < nn0; q++) {
        const i = near[q];
        // a plate has two faces: the grain meets the one on the side it came from (pushed out the far face, a grain
        // falling past the outside of a wall was pulled through the steel in one step and flung off at up to 12 m/s)
        const sg = (ox[i] - p.c[0]) * p.n[0] + (oy[i] - p.c[1]) * p.n[1] + (oz[i] - p.c[2]) * p.n[2] < 0 ? -1 : 1;
        for (let e = 0; e < 3; e++) { nn[e] = sg * n1[e]; np[e] = sg * p.n[e]; }
        const qx = x[i] - c[0], qy = y[i] - c[1], qz = z[i] - c[2];
        const a = qx * u[0] + qy * u[1] + qz * u[2]; if (a < -P.hu || a > P.hu) continue;
        const b = qx * v[0] + qy * v[1] + qz * v[2]; if (b < -P.hv || b > P.hv) continue;
        const hgt = qx * nn[0] + qy * nn[1] + qz * nn[2], ri = r[i];
        if (hgt < -P.th || hgt > ri * (1 + k.stickGap) + 1e-4) continue;
        if (P.cut && !inPoly(P.cut, a, b)) continue;   // (after the near test: the outline test is the dear part)
        // where this point of steel was at the start of the step: the steel's own slip under the grain
        const px = p.c[0] + a * p.u[0] + b * p.v[0] + hgt * np[0], py = p.c[1] + a * p.u[1] + b * p.v[1] + hgt * np[1], pz = p.c[2] + a * p.u[2] + b * p.v[2] + hgt * np[2];
        const ex = c[0] + a * u[0] + b * v[0] + hgt * nn[0], ey = c[1] + a * u[1] + b * v[1] + hgt * nn[1], ez = c[2] + a * u[2] + b * v[2] + hgt * nn[2];
        this.steel[i] = 1;
        if (hgt < ri) {
          const pen = ri - hgt;
          x[i] += nn[0] * pen; y[i] += nn[1] * pen; z[i] += nn[2] * pen;
          let sx = (x[i] - ox[i]) - (ex - px), sy = (y[i] - oy[i]) - (ey - py), sz = (z[i] - oz[i]) - (ez - pz);
          const sn = sx * nn[0] + sy * nn[1] + sz * nn[2]; sx -= sn * nn[0]; sy -= sn * nn[1]; sz -= sn * nn[2];
          const st = Math.sqrt(sx * sx + sy * sy + sz * sz), mu = PLATE_GRIP + k.stick;   // a box's worn floor and sides; mud grips it
          if (st > 1e-9) { const f = st < mu * pen ? 1 : Math.min(1, 0.8 * mu * pen / st); x[i] -= sx * f; y[i] -= sy * f; z[i] -= sz * f; }
        } else if (k.stick > 0) {   // a film of mud on the steel holds the grain against it
          const pull = (hgt - ri) * k.stick;
          x[i] -= nn[0] * pull; y[i] -= nn[1] * pull; z[i] -= nn[2] * pull; ox[i] -= nn[0] * pull; oy[i] -= nn[1] * pull; oz[i] -= nn[2] * pull;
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
  bk.ang = bk.fillPoints ? CARRY_SHELL : CARRY; for (const p of bk.panels()) p.p = null; bk.place();
  gr.n = 0; gr.nl = 0; gr.broken = 0; gr.setMoisture('dry'); gr.panels = bk.panels(); gr.shell = bk.collide ? bk : null; if (bk.keep) bk.keep();
  if (bk.fillPoints) { let k = 0; for (const p of bk.fillPoints(R)) { k++; gr.add(p[0] + (hu(k, 1, seed, 9) - 0.5) * 0.3 * R, p[1], p[2] + (hu(k, 2, seed, 9) - 0.5) * 0.3 * R, R * (0.8 + 0.4 * hu(k, 3, seed, 9)), Math.imul(k, 2654435761) ^ seed); } }
  else fillBucket(gr, bk, R, 0.55, seed);
  for (let f = 0; f < 50; f++) gr.step(1 / 60);
  gr.keep((i) => bk.holds(gr.x[i], gr.y[i], gr.z[i]));
  for (let i = 0; i < gr.n; i++) gr.vx[i] = gr.vy[i] = gr.vz[i] = 0;
  gr.setMoisture(moist); gr.makeClods(); gr.broken = 0;
  return gr.n;
}
// a line cut into n even pieces (n + 1 points)
function resample(pts, n) {
  const d = [0]; for (let k = 1; k < pts.length; k++) d.push(d[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const out = []; let k = 1;
  for (let i = 0; i <= n; i++) {
    const t = d[d.length - 1] * i / n; while (k < d.length - 1 && d[k] < t) k++;
    const f = (t - d[k - 1]) / ((d[k] - d[k - 1]) || 1); out.push([pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f]);
  }
  return out;
}
// point in a polygon (any shape), by counting crossings
export function inPoly(poly, x, y) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

// the game's bucket (bucketProfile in js/dirt.js): its curved back drawn as a line seen from the side, the mouth from
// the back's top edge to the lip, a width across. For the grains the inside of the back is a row of steel strips, one a
// segment of the line, and each side plate is a sheet cut to the bucket's outline. Its own frame: (bx, by) as the
// profile has them (pin at 0, teeth along +x, the mouth facing -y), z across. ang turns it about the pin (world =
// pos + the profile turned by ang): CARRY_SHELL holds the mouth up, a dump turns it on until the mouth faces down.
// one bucket for the lab and the tests: the game's (the default) or the old box (box = true); where it hangs and how
// it dumps: from its carry angle, turned at CURL rad/s until its end angle
export const CURL = 2.6;   // rad/s (a real bucket rolls over in about 0.75 s: "ex loading a truck", research/item3_dump.md)
export function makeBucket(box = false) {
  const bk = box ? new Bucket() : new ShellBucket();
  bk.pos = box ? [0, 2.4, 0] : [0, 3.0, 0]; bk.carry = box ? CARRY : CARRY_SHELL; bk.end = box ? 2.1 : DUMP_SHELL;
  return bk;
}
export const dumpAngle = (bk, t) => bk.tipAt ? bk.tipAt(t) : Math.min(bk.end, bk.carry + t * CURL);
// the steel's pose t s into the dump: its angle, and for a truck how far it has pulled ahead
export function dumpPose(bk, t) { bk.ang = dumpAngle(bk, t); if (bk.driveAt) bk.pos[0] = bk.x0 + bk.driveAt(t); }
export const CARRY_SHELL = Math.PI - 0.35, DUMP_SHELL = 2 * Math.PI - 0.55;
export class ShellBucket {
  // opts.teeth: the teeth's wedge is steel too (digging; the dump never meets them)
  constructor(prof = bucketProfile(), opts = {}) {
    this.prof = prof; this.W = prof.width; this.inner = prof.inner; this.outer = prof.outer;
    this.cav = prof.inner.concat([prof.inner[0]]);                 // the hollow: the inside line, closed by the mouth
    let cx = 0, cy = 0; for (const [x, y] of prof.inner) { cx += x / prof.inner.length; cy += y / prof.inner.length; }
    this.mid = [cx, cy];
    const E1 = prof.inner[0], E2 = prof.inner[prof.inner.length - 1], mx = E2[0] - E1[0], my = E2[1] - E1[1], ml = Math.hypot(mx, my);
    let nx = my / ml, ny = -mx / ml; if ((cx - E1[0]) * nx + (cy - E1[1]) * ny > 0) { nx = -nx; ny = -ny; }
    this.E1 = E1; this.E2 = E2; this.mouth = [mx / ml, my / ml, ml]; this.nOut = [nx, ny];   // out of the mouth
    // the back as a distance map (side view, 2 cm squares): how far each square is from the steel (the 5 cm shell
    // between the inside and outside lines, closed at both ends), below 0 inside the steel, and which way is out of it.
    // A grain then needs one look-up a pass, not a test against every piece of the curve (built once)
    const solid = prof.outer.concat(prof.inner.slice().reverse()), D = 0.02, solids = opts.teeth ? [solid, prof.teeth] : [solid];   // (without the teeth a dig met the shell's blunt front end and pushed the ground under the bottom plate, 6 Dec)
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of solids.flat()) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 -= 0.25; y0 -= 0.25; x1 += 0.25; y1 += 0.25;
    const NX = Math.ceil((x1 - x0) / D) + 1, NY = Math.ceil((y1 - y0) / D) + 1, sd = new Float32Array(NX * NY), gx = new Float32Array(NX * NY), gy = new Float32Array(NX * NY);
    for (let b = 0; b < NY; b++) for (let a = 0; a < NX; a++) {
      const px = x0 + a * D, py = y0 + b * D; let best = 1e9, nx = 0, ny = 1;
      for (const sol of solids) for (let k = 0; k < sol.length; k++) {
        const [ax, ay] = sol[k], [bx, by] = sol[(k + 1) % sol.length], ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1e-9;
        const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)), qx = px - (ax + ex * t), qy = py - (ay + ey * t), d2 = qx * qx + qy * qy;
        if (d2 < best) { best = d2; const d = Math.sqrt(d2) || 1e-9; nx = qx / d; ny = qy / d; }
      }
      const inside = solids.some((sol) => inPoly(sol, px, py)), d = Math.sqrt(best), o = b * NX + a;
      sd[o] = inside ? -d : d; gx[o] = inside ? -nx : nx; gy[o] = inside ? -ny : ny;
    }
    this.map = { x0, y0, D, NX, NY, sd, gx, gy };
    // the side plates: cut to the outline (in the panel's own (u = bx, v = by) coordinates, from the centre)
    const cut = prof.outer.concat(prof.teeth.slice(1, 2)).map(([x, y]) => [x - cx, y - cy]);
    this.sideA = new Panel(3, 3, 0.12); this.sideA.cut = cut;
    this.sideB = new Panel(3, 3, 0.12); this.sideB.cut = cut.map(([a, b]) => [a, -b]);   // (its v runs the other way)
    this.ang = CARRY_SHELL; this.pos = [0, 2.6, 0];
    this.place();
  }
  panels() { return [this.sideA, this.sideB]; }
  keep() { this.angPrev = this.ang; this.posPrev = this.pos.slice(); }
  // the back against the grains near it (one look-up each): pushed out of the steel, friction against the steel's own
  // move this step, and (wet) a film of mud holding a grain against it
  collide(gr, near, nNear) {
    const M = this.map, { x, y, z, ox, oy, oz, r } = gr, k = gr.k, W2 = this.W / 2;
    if (this.angPrev === undefined) this.keep();
    const c = Math.cos(this.ang), s = Math.sin(this.ang), cp = Math.cos(this.angPrev), sp = Math.sin(this.angPrev);
    const [px0, py0] = this.pos, [qx0, qy0] = this.posPrev, mu = 0.55 + k.stick, gap = k.stickGap;
    for (let q = 0; q < nNear; q++) {
      const i = near[q]; if (Math.abs(z[i] - this.pos[2]) > W2 + r[i]) continue;
      const dx = x[i] - px0, dy = y[i] - py0, bx = dx * c + dy * s, by = -dx * s + dy * c;   // into the bucket's own frame
      const fa = (bx - M.x0) / M.D, fb = (by - M.y0) / M.D;
      if (fa < 0 || fb < 0 || fa >= M.NX - 1 || fb >= M.NY - 1) continue;
      const a0 = fa | 0, b0 = fb | 0, ta = fa - a0, tb = fb - b0, o = b0 * M.NX + a0;
      const d = (M.sd[o] * (1 - ta) + M.sd[o + 1] * ta) * (1 - tb) + (M.sd[o + M.NX] * (1 - ta) + M.sd[o + M.NX + 1] * ta) * tb;
      const ri = r[i]; if (d > ri * (1 + gap) + 1e-4) continue;
      const oc = ta < 0.5 ? (tb < 0.5 ? o : o + M.NX) : (tb < 0.5 ? o + 1 : o + M.NX + 1);
      const lnx = M.gx[oc], lny = M.gy[oc], nx = lnx * c - lny * s, ny = lnx * s + lny * c;   // out of the steel, in the world
      gr.steel[i] = 1;
      if (d < ri) {
        const pen = ri - d; x[i] += nx * pen; y[i] += ny * pen;
        // the steel's own move under this grain this step: its point now minus the same point at the step's start
        const wx = px0 + bx * c - by * s - (qx0 + bx * cp - by * sp), wy = py0 + bx * s + by * c - (qy0 + bx * sp + by * cp);
        let sx = (x[i] - ox[i]) - wx, sy = (y[i] - oy[i]) - wy, sz = z[i] - oz[i];
        const sn = sx * nx + sy * ny; sx -= sn * nx; sy -= sn * ny;
        const st = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (st > 1e-9) { const f = st < mu * pen ? 1 : Math.min(1, 0.8 * mu * pen / st); x[i] -= sx * f; y[i] -= sy * f; z[i] -= sz * f; }
      } else if (k.stick > 0) {
        // a film of mud: pulling away from the steel is resisted up to its strength (ADHERE a pass), so a skin of mud
        // stays and drops off in lumps once the weight hanging on it is more than it holds; it never springs back
        const wx = px0 + bx * c - by * s - (qx0 + bx * cp - by * sp), wy = py0 + bx * s + by * c - (qy0 + bx * sp + by * cp);
        const away = ((x[i] - ox[i]) - wx) * nx + ((y[i] - oy[i]) - wy) * ny;
        if (away > 0) { const f = Math.min(away, ADHERE * k.stick); x[i] -= nx * f; y[i] -= ny * f; }
      }
    }
  }
  toWorld(bx, by, z = 0) { const c = Math.cos(this.ang), s = Math.sin(this.ang); return [this.pos[0] + bx * c - by * s, this.pos[1] + bx * s + by * c, this.pos[2] + z]; }
  dir(bx, by, z = 0) { const c = Math.cos(this.ang), s = Math.sin(this.ang); return [bx * c - by * s, bx * s + by * c, z]; }
  local(x, y) { const c = Math.cos(this.ang), s = Math.sin(this.ang), dx = x - this.pos[0], dy = y - this.pos[1]; return [dx * c + dy * s, -dx * s + dy * c]; }
  place() {
    const [cx, cy] = this.mid;
    this.sideA.set(this.toWorld(cx, cy, -this.W / 2), this.dir(1, 0), this.dir(0, 1), [0, 0, 1]);
    this.sideB.set(this.toWorld(cx, cy, this.W / 2), this.dir(1, 0), this.dir(0, -1), [0, 0, -1]);
  }
  // inside the hollow, or heaped up to 0.45 m out of the mouth (between the side plates)
  holds(x, y, z) {
    if (Math.abs(z - this.pos[2]) > this.W / 2) return false;
    const [bx, by] = this.local(x, y);
    // (the hollow's box first: most points asked are nowhere near it, and the outline test is long)
    if (!this.cavBox) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [px, py] of this.cav) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); } this.cavBox = [x0, y0, x1, y1]; }
    const cb = this.cavBox;
    if (bx >= cb[0] && bx <= cb[2] && by >= cb[1] && by <= cb[3] && inPoly(this.cav, bx, by)) return true;
    const rx = bx - this.E1[0], ry = by - this.E1[1], along = rx * this.mouth[0] + ry * this.mouth[1], out = rx * this.nOut[0] + ry * this.nOut[1];
    return out > 0 && out < 0.45 && along > 0 && along < this.mouth[2];
  }
  // points to start grains on: the hollow and a heap over the mouth, a lattice 2R*0.98 apart
  fillPoints(R) {
    const pts = [], sp = 2 * R * 0.98, W = this.W;
    for (let by = -0.4; by < 1.3; by += sp * 0.87) for (let bx = -0.4; bx < 1.7; bx += sp) for (let z = -W / 2 + R; z < W / 2 - R; z += sp) {
      if (this.holds(...this.toWorld(bx, by, z).slice(0, 2), this.pos[2] + z)) pts.push(this.toWorld(bx, by, z));
    }
    return pts;
  }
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

// The rock truck's box (the game's v2 box, js/truck.js BOX_V2: x along the truck with the tail at -6.31 and the
// headboard at -1.26, y up from the rear frame, z across) as steel plates: the floor, the ramp it sweeps up into at the
// open tail, the 45 deg lower sides, the upright sides and the headboard. It tips about its hinge (-5.245, 0.52),
// raising the front, to 70 deg in about 12 s (the game's hoist: js/truck.js tipMax, raiseS). pos: the hinge in the
// world; ang: the tip.
export const TRUCK = { hinge: [-5.245, 0.52], frameY: 1.1, tipMax: 70 * Math.PI / 180, raiseS: 12, tail: -6.311, front: -1.261, half: 1.345 };
const truckFloor = (x) => x > -4.791 ? 0.48 : 0.48 + (-4.791 - x) * (0.617 / 1.52);   // the floor height along the box
export class TruckBox {
  constructor(at = [-1.5, 0]) {
    const [hx, hy] = TRUCK.hinge, r2 = Math.SQRT1_2, P = (c, u, v, n, hu, hv) => ({ c: [c[0] - hx, c[1] - hy, c[2]], u, v, n, hu, hv });
    const d = [-1.52 / 1.64, 0.617 / 1.64];   // down the ramp toward the tail
    this.defs = [
      P([-3.026, 0.48, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0], 1.765, 0.66),                        // floor
      P([-5.551, 0.7885, 0], [d[0], d[1], 0], [0, 0, 1], [d[1], -d[0], 0], 0.82, 1.2),           // tail ramp
      P([-3.786, 0.87, 0.955], [1, 0, 0], [0, r2, r2], [0, r2, -r2], 2.525, 0.56),               // lower sides, 45 deg
      P([-3.786, 0.87, -0.955], [1, 0, 0], [0, r2, -r2], [0, r2, r2], 2.525, 0.56),
      P([-3.596, 1.525, TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, -1], 2.335, 0.265),           // upright sides
      P([-3.596, 1.525, -TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, 1], 2.335, 0.265),
      P([-6.121, 1.25, TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, -1], 0.19, 0.23),              // their low ends at the tail
      P([-6.121, 1.25, -TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.19, 0.23),
      P([-1.261, 1.3525, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], 0.8725, TRUCK.half),            // headboard
    ];
    this.P = this.defs.map((q) => new Panel(q.hu, q.hv, 0.12));
    this.ang = 0; this.carry = 0; this.end = TRUCK.tipMax; this.W = 2 * TRUCK.half;
    this.pos = [at[0], TRUCK.frameY + hy, at[1]]; this.x0 = at[0];
    this.place();
  }
  panels() { return this.P; }
  tipAt(t) {   // the hoist: 12 s to the top, eased in over its first half second
    const v = TRUCK.tipMax / (TRUCK.raiseS - 0.25);
    return Math.min(TRUCK.tipMax, t < 0.5 ? v * t * t : v * (t - 0.25));
  }
  // the driver creeps ahead once the box is past 45 deg, so the heap the load builds under the tail doesn't back up
  // into the box: 0.6 m/s for 5 s (3 m)
  driveAt(t) { const t0 = (45 / 70) * TRUCK.raiseS; return 0.6 * Math.min(5, Math.max(0, t - t0)); }
  toWorld(lx, ly, lz) { const c = Math.cos(this.ang), s = Math.sin(this.ang); return [this.pos[0] + lx * c - ly * s, this.pos[1] + lx * s + ly * c, this.pos[2] + lz]; }
  dir(lx, ly, lz) { const c = Math.cos(this.ang), s = Math.sin(this.ang); return [lx * c - ly * s, lx * s + ly * c, lz]; }
  place() { this.P.forEach((p, k) => { const q = this.defs[k]; p.set(this.toWorld(...q.c), this.dir(...q.u), this.dir(...q.v), this.dir(...q.n)); }); }
  // a world point in the box's own frame (x, y as in BOX_V2)
  local(x, y, z) {
    const c = Math.cos(this.ang), s = Math.sin(this.ang), dx = x - this.pos[0], dy = y - this.pos[1];
    return [dx * c + dy * s + TRUCK.hinge[0], -dx * s + dy * c + TRUCK.hinge[1], z - this.pos[2]];
  }
  holds(x, y, z) {
    const [bx, by, bz] = this.local(x, y, z);
    return bx > TRUCK.tail - 0.02 && bx < TRUCK.front + 0.02 && by > truckFloor(bx) - 0.1 && by < 2.8 && Math.abs(bz) < TRUCK.half + 0.05;
  }
  fillPoints(R, heap = 0.5) {
    const pts = [], sp = 2 * R * 0.98;
    for (let y = 0.48 + R; y < 2.5; y += sp * 0.87) for (let x = TRUCK.tail + R; x < TRUCK.front - R; x += sp) for (let z = -TRUCK.half + R; z < TRUCK.half - R; z += sp) {
      // heaped the way loaders fill a truck (the rated heaped load): up from the side tops (1.79) and from the tail
      // lip (1.097) at 1 in 2 (27 deg), or as much as the dirt will stand (mud: 1 in 4; heaped higher it ran over the
      // side tops and fell beside the truck). (It settles near level before the tip; dry then pours from about 30 deg.)
      const top = Math.min(1.79 + heap * (TRUCK.half - Math.abs(z)), 1.097 + heap * (x - TRUCK.tail), 2.225 + heap * (TRUCK.front - x)) - R;
      if (y > top || y < truckFloor(x) + R || Math.abs(z) > Math.min(TRUCK.half, y + 0.085) - R) continue;
      pts.push(this.toWorld(x - TRUCK.hinge[0], y - TRUCK.hinge[1], z));
    }
    return pts;
  }
}
// a full truck load, still, its clods made. The packed grains overlap a little (sizes vary); eased apart here, inside
// the steel, without any speed (left in, the first step pushed them apart hard enough to throw clods out of the box)
export function loadTruck(gr, tb, R = 0.06, seed = 7, moist = 'damp') {
  tb.ang = 0; tb.pos[0] = tb.x0; for (const p of tb.panels()) p.p = null; tb.place();
  gr.n = 0; gr.nl = 0; gr.broken = 0; gr.setMoisture('dry'); gr.panels = tb.panels(); gr.shell = null;
  let k = 0;
  for (const p of tb.fillPoints(R, moist === 'wet' ? 0.25 : 0.5)) { if (gr.n >= gr.max) break; k++; gr.add(p[0] + (hu(k, 1, seed, 9) - 0.5) * 0.3 * R, p[1], p[2] + (hu(k, 2, seed, 9) - 0.5) * 0.3 * R, R * (0.8 + 0.4 * hu(k, 3, seed, 9)), Math.imul(k, 2654435761) ^ seed); }
  for (let i = 0; i < gr.n; i++) { gr.vx[i] = gr.vy[i] = gr.vz[i] = 0; gr.ox[i] = gr.x[i]; gr.oy[i] = gr.y[i]; gr.oz[i] = gr.z[i]; gr.ws[i] = gr.w[i]; }
  for (let pass = 0; pass < 24; pass++) {
    gr.findPairs(0.1); gr.unOverlap(); gr.findNear(); gr.solveSteel();
    for (let i = 0; i < gr.n; i++) { gr.ox[i] = gr.x[i]; gr.oy[i] = gr.y[i]; gr.oz[i] = gr.z[i]; }
  }
  gr.keep((i) => tb.holds(gr.x[i], gr.y[i], gr.z[i]));
  gr.setMoisture(moist); gr.makeClods(); gr.broken = 0;
  return gr.n;
}
