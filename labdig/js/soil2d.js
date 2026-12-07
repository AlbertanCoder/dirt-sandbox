// A 2-D side-view lab of a bucket cutting soil (Run 5 step 2): bonded grains that crack. Pure maths, no three.js, so
// the page (lab/soil2d.html) and the node checks (dev/check_soil2d.mjs) run the same code.
//
// The soil: discs packed in rows (a triangular lattice, no overlap), each bonded to its touching neighbours by a spring.
// A bond breaks in tension (stretched past `ten` of its length) or when it is squeezed and sheared past what cohesion
// and friction hold (its partners sliding past each other by more than `shear` of a grain). Broken bonds leave plain
// contacts with friction. The bucket is rigid steel (its profile from js/dirt.js bucketProfile), moved along a
// scripted dig: the teeth go in and drag toward the machine while it curls.
// the owner, 6 Dec: "the ground should be breaking in chunks, busting up away from where you're curling"; v1's grains,
// placed loose and overlapping, "looked like a mini explosion underneath the soil".
//
// Units: metres, seconds, kilograms (a disc is a slice 2R thick).

export const SOILS = {
  // ten: bond stretch at break (share of its length); shear: slide at break (share of the grain size); kb: bond
  // stiffness (share of the contact stiffness); (damp 0.15/1.5 from the lab sweep, 6 Dec: 0.01/0.06 shattered the
  // slab into single grains; 0.15/1.5 cuts it off as a slab that slides up the bucket floor and breaks in a few blocks) mu: friction; bonded: share of bonds made; soft: wet clay creep (the
  // bond's rest length follows its stretch at this rate a second, so it flows instead of cracking)
  dry:    { ten: 0,     shear: 0,    kb: 0,   mu: 0.55, bonded: 0,    soft: 0,   col: '#b89a6a' },
  damp:   { ten: 0.15,  shear: 0.3,  kb: 1,   mu: 0.65, bonded: 0.97, soft: 0,   col: '#8a6a48' },
  clay:   { ten: 0.20,  shear: 0.5,  kb: 1.5, mu: 0.45, bonded: 1,    soft: 0,   col: '#9a6a4a' },
  wet:    { ten: 0.15,  shear: 0.8,  kb: 0.15, mu: 0.3, bonded: 1,    soft: 20,  creep: 1.4, heal: 0.05, col: '#5a4232' },   // (mud: soft, creeps, heals where pressed: smears in as a lump, walls sag)
  loose:  { ten: 0.03,  shear: 0.3,  kb: 0.6, mu: 0.6,  bonded: 0.6,  soft: 0,   col: '#7a5a3c' },
};

const inPoly = (P, x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

export class Soil2D {
  // opts: { soil, R, W (slab width), H (slab depth), prof (bucketProfile()), kn }
  constructor(opts = {}) {
    const S = this.S = { ...SOILS[opts.soil || 'damp'], ...(opts.over || {}) };
    const R = this.R = opts.R || 0.03, W = this.W = opts.W || 5, H = this.H = opts.H || 1.0;
    this.g = 9.81; this.rho = 1800;
    this.m = this.rho * Math.PI * R * R * 2 * R;                      // a disc: 2R thick
    this.kn = opts.kn || 4e5 * this.R / 0.03;   // (stiffness grows with grain size, as a spring of soil R long does; fixed, half-size grains were 8x stiffer for their weight and popped)
    this.damp = 2 * Math.sqrt(this.kn * this.m) * (opts.zeta ?? this.S.zeta ?? 0.6);   // (zeta: share of critical damping; soil barely bounces, restitution ~0.1 at 0.6)
    this.dt = opts.dt || 0.2 * Math.sqrt(this.m / (this.kn * Math.max(1, S.kb || 0)));   // (the stiffest spring sets the step)   // (0.6 blew up: a grain has up to six springs at once)
    // the lattice: rows 2R*sin60 apart, every other row shifted half a grain; tiny size spread so it is not a crystal
    const P = [], dy = 2 * R * Math.sqrt(3) / 2;
    let row = 0;
    for (let y = R; y < H - R * 0.5; y += dy, row++) for (let x = R + (row & 1 ? R : 0); x < W - R; x += 2 * R) P.push([x, y]);
    const n = this.n = P.length;
    this.x = new Float64Array(n); this.y = new Float64Array(n); this.vx = new Float64Array(n); this.vy = new Float64Array(n);
    this.fx = new Float64Array(n); this.fy = new Float64Array(n); this.r = new Float64Array(n); this.fixed = new Uint8Array(n);
    this.x0 = new Float64Array(n); this.y0 = new Float64Array(n);
    let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) {
      // (a lattice too even cracked along its straight rows: each grain nudged up to 12% of R and sized 0.82-0.95 R)
      const jx = (rnd() - 0.5) * 0.24 * R, jy = (rnd() - 0.5) * 0.24 * R;
      this.x[i] = this.x0[i] = P[i][0] + jx; this.y[i] = this.y0[i] = P[i][1] + jy; this.r[i] = R * (0.82 + 0.13 * rnd());
      if (P[i][1] < R * 1.5 || P[i][0] < 2.5 * R || P[i][0] > W - 2.5 * R) this.fixed[i] = 1;   // (the floor and the far ends hold)
    }
    // bonds: every pair closer than 2.2R, a share of them by the soil
    const A = [], B = [], L = [];
    this.grid(); const c = this.cell;
    for (let i = 0; i < n; i++) this.near(i, 2.2 * R, (j) => { if (j > i && rnd() < S.bonded) { A.push(i); B.push(j); L.push(Math.hypot(this.x[j] - this.x[i], this.y[j] - this.y[i])); } });
    // (room for half as many again: mud heals, grains that touch stick into new bonds, reusing broken slots first)
    const cap = Math.ceil(A.length * 1.5), fill = (T, v) => { const t = new T(cap); t.set(v); return t; };
    this.nb = A.length; this.ba = fill(Int32Array, A); this.bb = fill(Int32Array, B); this.bl = fill(Float64Array, L); this.bl0 = fill(Float64Array, L);
    this.bon = new Uint8Array(cap); this.bon.fill(1, 0, this.nb); this.freeB = [];
    this.bs = new Float64Array(cap);   // slide along the bond since it was made (for the shear rule)
    this.broken = 0; this.t = 0; this.surface = H;
    // the bucket: its steel as segments in its own frame (x from the pin to the teeth, y up the back when level)
    const prof = opts.prof;
    this.seg = [];
    if (prof) {
      const add = (line) => { for (let k = 0; k + 1 < line.length; k++) this.seg.push([line[k][0], line[k][1], line[k + 1][0], line[k + 1][1]]); };
      add(prof.outer); add(prof.inner); add(prof.teeth);
      const o = prof.outer, q = prof.inner; this.seg.push([o[o.length - 1][0], o[o.length - 1][1], q[q.length - 1][0], q[q.length - 1][1]]);
      this.tipL = prof.teeth[1].slice();
      this.toothDeg = prof.toothDeg ?? Math.atan2(prof.teeth[1][1] - prof.teeth[0][1], prof.teeth[1][0] - prof.teeth[0][0]) * 180 / Math.PI;   // (the bottom plate's line, cutting edge to tips)
      // the steel as solid shapes too (a grain inside one is pushed out to its nearest face): the shell between the outside
      // and inside lines, and the teeth's wedge (with only the faces, a grain could sit inside the wedge and be hit as it
      // swept past: 11 m/s pops, 6 Dec)
      this.solids = [prof.outer.concat(prof.inner.slice().reverse()), prof.teeth.slice()];
    }
    this.th = 0.032; this.pin = [0, 0];   // (0.02 left a gap inside the 5 cm steel wall: grains caught there were squeezed out at speed) this.ang = 0; this.pinPrev = null; this.angPrev = 0;
    this.stats = { maxV: 0, tipV: 0, hitV: 0 };
  }
  // a spatial hash of the grains (cells 2.2R)
  grid() {
    const c = this.cell = 2.2 * this.R, nx = this.gx = Math.ceil(this.W / c) + 2, ny = this.gy = Math.ceil((this.H + 3) / c) + 4, n = this.n;
    if (!this.head || this.head.length !== nx * ny) this.head = new Int32Array(nx * ny);
    this.head.fill(-1); if (!this.next || this.next.length !== n) this.next = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const cx = Math.min(nx - 1, Math.max(0, Math.floor(this.x[i] / c) + 1)), cy = Math.min(ny - 1, Math.max(0, Math.floor(this.y[i] / c) + 2));
      const k = cy * nx + cx; this.next[i] = this.head[k]; this.head[k] = i;
    }
  }
  near(i, d, f) {
    const c = this.cell, nx = this.gx, ny = this.gy, cx = Math.floor(this.x[i] / c) + 1, cy = Math.floor(this.y[i] / c) + 2;
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) {
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      for (let j = this.head[b * nx + a]; j >= 0; j = this.next[j]) if (j !== i && Math.hypot(this.x[j] - this.x[i], this.y[j] - this.y[i]) < d) f(j);
    }
  }
  // the bucket's pose: pin (world x, y) and angle (its frame turned by ang); world = pin + R(ang) local
  pose(pin, ang) { this.pin = pin.slice(); this.ang = ang; this.active = true; }
  toWorld(bx, by, pin = this.pin, ang = this.ang) { const c = Math.cos(ang), s = Math.sin(ang); return [pin[0] + bx * c - by * s, pin[1] + bx * s + by * c]; }
  tip() { return this.toWorld(this.tipL[0], this.tipL[1]); }
  // one time step: dt seconds; the bucket moves from its last pose to the one set with pose()
  step() {
    const n = this.n, dt = this.dt, R = this.R, S = this.S, kn = this.kn, kb = kn * S.kb, cd = this.damp, x = this.x, y = this.y, vx = this.vx, vy = this.vy, fx = this.fx, fy = this.fy;
    fx.fill(0); fy.fill(-this.m * this.g);
    this.grid();
    // bonds: a spring both ways along it, damping; break by stretch, or by slide while bonded
    const bonded = this.bondSet || (this.bondSet = new Set());
    bonded.clear();
    for (let k = 0; k < this.nb; k++) {
      if (!this.bon[k]) continue;
      const i = this.ba[k], j = this.bb[k], ex = x[j] - x[i], ey = y[j] - y[i], d = Math.hypot(ex, ey) || 1e-9, nxv = ex / d, nyv = ey / d;
      const st = (d - this.bl[k]) / this.bl[k];
      const rvx = vx[j] - vx[i], rvy = vy[j] - vy[i], vn = rvx * nxv + rvy * nyv, vt = -rvx * nyv + rvy * nxv;
      this.bs[k] += vt * dt;
      // (a bond gives way over a further stretch, its pull fading to nothing, instead of snapping: a snap let the spring's
      // stored energy fling the grains up, "popcorn"; real soil fails soft)
      const over = Math.max((st - S.ten) / S.ten, (Math.abs(this.bs[k]) - S.shear * 2 * R) / (S.shear * 2 * R));
      if (over >= 1) { this.bon[k] = 0; this.broken++; this.freeB.push(k); continue; }
      const keep = over > 0 ? 1 - over : 1;
      // (squeezed past `comp`, it yields: its rest length shortens, as soil compacts, instead of storing the push and
      // popping the grain out like a squeezed seed)
      const comp = S.comp ?? 0.02; if (st < -comp) this.bl[k] = Math.max((1 - (S.compMax ?? 0.03)) * this.bl0[k], 0.98 * (this.r[i] + this.r[j]), d / (1 - comp));   // (compMax: soil compacts a few % at most; up to touching let the ground sink into a bowl, 11%)   // (never shorter than touching: a bond yielded deep into overlap and, once broken, the contact sprang the grains apart)
      if (S.soft > 0) this.bl[k] += (d - this.bl[k]) * Math.min(1, S.soft * dt * Math.max(0, Math.abs(st) - 0.3 * S.ten) / Math.max(1e-6, Math.abs(st)));
      if (S.soft > 0 && this.bl[k] > (S.creep ?? 1.1) * this.bl0[k]) this.bl[k] = (S.creep ?? 1.1) * this.bl0[k];   // (mud creeps only so far longer, then it tears: endless creep swelled the whole bed and the lifting bucket pulled it up in layers, 6 Dec)
      const F = keep * kb * (d - this.bl[k]) + cd * vn, Ft = cd * vt * 0.5;   // (2.5x damping went unstable: six bonds a grain)
      fx[i] += F * nxv - Ft * nyv; fy[i] += F * nyv + Ft * nxv; fx[j] -= F * nxv - Ft * nyv; fy[j] -= F * nyv + Ft * nxv;
      bonded.add(i * 1048576 + j);
    }
    // contacts: grains that touch and are not bonded push apart, with friction
    for (let i = 0; i < n; i++) this.near(i, 2.05 * R, (j) => {
      if (j < i) return;
      if (bonded.has(i * 1048576 + j)) return;
      const ex = x[j] - x[i], ey = y[j] - y[i], d = Math.hypot(ex, ey), o = this.r[i] + this.r[j] - d; if (o <= 0 || d < 1e-9) return;
      // mud heals: two wet grains pressed together stick (a new bond at today's distance), so wet ground smears and
      // folds as one ribbon instead of cracking (S.heal: how hard they must press, a share of R)
      if (S.heal && o > S.heal * R && !(this.fixed[i] && this.fixed[j])) {
        let k = this.freeB.length ? this.freeB.pop() : (this.nb < this.ba.length ? this.nb++ : -1);
        if (k >= 0) { this.ba[k] = i; this.bb[k] = j; this.bl[k] = this.bl0[k] = Math.max(d, 0.98 * (this.r[i] + this.r[j])); this.bs[k] = 0; this.bon[k] = 1; this.healed = (this.healed || 0) + 1; bonded.add(i * 1048576 + j); return; }
      }
      const nxv = ex / d, nyv = ey / d, rvx = vx[j] - vx[i], rvy = vy[j] - vy[i], vn = rvx * nxv + rvy * nyv, vt = -rvx * nyv + rvy * nxv;
      const Fn = Math.max(0, kn * o - cd * vn), Ft = -Math.sign(vt) * Math.min(S.mu * Fn, cd * Math.abs(vt));
      fx[i] -= Fn * nxv; fy[i] -= Fn * nyv; fx[j] += Fn * nxv; fy[j] += Fn * nyv;
      fx[i] -= Ft * -nyv; fy[i] -= Ft * nxv; fx[j] += Ft * -nyv; fy[j] += Ft * nxv;
    });
    // the bucket: each grain against each steel segment (a capsule `th` thick); the steel's own speed there
    if (this.seg.length && this.active && this.pinPrev) {
      const c = Math.cos(this.ang), s = Math.sin(this.ang), W = this.seg.map(([a, b, e, f]) => [...this.toWorld(a, b), ...this.toWorld(e, f)]);
      let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity; for (const q of W) { bx0 = Math.min(bx0, q[0], q[2]); bx1 = Math.max(bx1, q[0], q[2]); by0 = Math.min(by0, q[1], q[3]); by1 = Math.max(by1, q[1], q[3]); }
      const pad = 2 * R + this.th, om = (this.ang - this.angPrev) / dt, pvx = (this.pin[0] - this.pinPrev[0]) / dt, pvy = (this.pin[1] - this.pinPrev[1]) / dt;
      this.steelF = [0, 0];
      if (!this.touch || this.touch.length !== n) { this.touch = new Uint8Array(n); this.tvx = new Float64Array(n); this.tvy = new Float64Array(n); }
      var touch = this.touch, tvx = this.tvx, tvy = this.tvy; touch.fill(0);
      for (let i = 0; i < n; i++) {
        if (x[i] < bx0 - pad || x[i] > bx1 + pad || y[i] < by0 - pad || y[i] > by1 + pad) continue;
        // inside the steel? (in the bucket's own frame) then only the nearest face pushes, outward, by the whole depth
        const lx = (x[i] - this.pin[0]) * c + (y[i] - this.pin[1]) * s, ly = -(x[i] - this.pin[0]) * s + (y[i] - this.pin[1]) * c;
        const inside = this.solids && this.solids.some((P) => inPoly(P, lx, ly));
        let best = null, bd = Infinity;
        if (inside) for (const q of W) { const sx = q[2] - q[0], sy = q[3] - q[1], l2 = sx * sx + sy * sy || 1e-12, tt = Math.max(0, Math.min(1, ((x[i] - q[0]) * sx + (y[i] - q[1]) * sy) / l2)), d = Math.hypot(x[i] - q[0] - tt * sx, y[i] - q[1] - tt * sy); if (d < bd) { bd = d; best = q; } }
        for (const [ax, ay, ex2, ey2] of (inside ? [best] : W)) {
          const sx = ex2 - ax, sy = ey2 - ay, l2 = sx * sx + sy * sy || 1e-12, tt = Math.max(0, Math.min(1, ((x[i] - ax) * sx + (y[i] - ay) * sy) / l2));
          const cx = ax + tt * sx, cy = ay + tt * sy, dx = x[i] - cx, dy = y[i] - cy, d = Math.hypot(dx, dy), o = inside ? this.r[i] + this.th + d : this.r[i] + this.th - d;
          if (o <= 0 || d < 1e-9) continue;
          const nxv = inside ? -dx / d : dx / d, nyv = inside ? -dy / d : dy / d;
          const svx = pvx - om * (cy - this.pin[1]), svy = pvy + om * (cx - this.pin[0]);   // (the steel's speed at the contact)
          const rvx = vx[i] - svx, rvy = vy[i] - svy, vn = rvx * nxv + rvy * nyv, vt = -rvx * nyv + rvy * nxv;
          const Fn = Math.max(0, kn * o - cd * vn), Ft = -Math.sign(vt) * Math.min(0.5 * Fn, cd * Math.abs(vt));
          const Fx = Fn * nxv + Ft * -nyv, Fy = Fn * nyv + Ft * nxv;
          fx[i] += Fx; fy[i] += Fy; this.steelF[0] -= Fx; this.steelF[1] -= Fy;
          touch[i] = 1; tvx[i] = svx; tvy[i] = svy;
        }
      }
    }
    // soil's own damping (implicit, so it can't go unstable): bonded neighbours' speeds pulled toward their mean by
    // `beta` a step, which calms their shaking against each other and leaves the block's own motion alone (springs that
    // rang threw grains ahead of the teeth up at 11 m/s, 6 Dec)
    const beta = S.beta ?? 0.15;
    if (beta > 0) for (let k = 0; k < this.nb; k++) {
      if (!this.bon[k]) continue;
      const wb = beta;
      const i = this.ba[k], j = this.bb[k], fi = this.fixed[i], fj = this.fixed[j]; if (fi && fj) continue;
      const ax = (fx[i] - fx[j]) / this.m * dt, ay = (fy[i] - fy[j]) / this.m * dt;   // (the change this step would make between them)
      const dvx = (vx[j] - vx[i]) - ax, dvy = (vy[j] - vy[i]) - ay, w = fi || fj ? wb : wb / 2;
      if (!fi) { vx[i] += dvx * w; vy[i] += dvy * w; } if (!fj) { vx[j] -= dvx * w; vy[j] -= dvy * w; }
    }
    // move (semi-implicit Euler); the held ones stay
    let maxV = 0;
    for (let i = 0; i < n; i++) {
      if (this.fixed[i]) { vx[i] = vy[i] = 0; continue; }
      vx[i] += fx[i] / this.m * dt; vy[i] += fy[i] / this.m * dt;
      // (a grain against the steel slides along it no faster than the steel itself moves (soil on steel is a sticky, slow
      // slide): pinched between the plate and stiff soil, one squirted out up the plate like a seed, 10 m/s, 6 Dec)
      if (this.touch && this.touch[i]) { const rx = vx[i] - this.tvx[i], ry = vy[i] - this.tvy[i], rv = Math.hypot(rx, ry), cap = Math.max(0.3, this.steelV || 0); if (rv > cap) { vx[i] = this.tvx[i] + rx * cap / rv; vy[i] = this.tvy[i] + ry * cap / rv; } }
      x[i] += vx[i] * dt; y[i] += vy[i] * dt;
      if (y[i] < this.r[i]) { y[i] = this.r[i]; if (vy[i] < 0) vy[i] = 0; }
      if (vy[i] > maxV) maxV = vy[i];   // (the fastest UP: popping; falling spill is not an explosion)
    }
    this.stats.maxV = Math.max(this.stats.maxV, maxV); this.lastMaxV = maxV;
    // the steel's fastest point: the pin's speed plus the turn times the bucket's reach (1.6 m)
    this.steelV = this.active && this.pinPrev ? Math.hypot(this.pin[0] - this.pinPrev[0], this.pin[1] - this.pinPrev[1]) / dt + Math.abs(this.ang - this.angPrev) / dt * 1.6 : 0;
    if (this.active) { this.pinPrev = this.pin.slice(); this.angPrev = this.ang; } this.t += dt;   // (only once a pose is set: before, the bucket sat at the origin inside the slab)
  }
  // let the slab settle under its own weight (no bucket), then zero the speeds
  settle(sec = 0.3) { const a = this.active; this.active = false; for (let t = 0; t < sec; t += this.dt) this.step(); this.vx.fill(0); this.vy.fill(0); this.active = a; this.stats.maxV = 0; this.surface = Math.max(...this.y) + this.R; }
  // the chunks: grains still bonded together that have moved off their place (more than a grain), largest first
  chunks(minMove = 2 * this.R) {
    const n = this.n, par = Int32Array.from({ length: n }, (_, i) => i), f = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
    for (let k = 0; k < this.nb; k++) if (this.bon[k]) { const a = f(this.ba[k]), b = f(this.bb[k]); if (a !== b) par[a] = b; }
    const size = new Map();
    for (let i = 0; i < n; i++) { if (Math.hypot(this.x[i] - this.x0[i], this.y[i] - this.y0[i]) < minMove) continue; const r = f(i); size.set(r, (size.get(r) || 0) + 1); }
    return [...size.values()].sort((a, b) => b - a);
  }
}

// a scripted dig as a real operator does it: the pin stays up and is drawn toward the machine (-x) while the bucket
// curls, so the teeth sweep an arc round the pin: in at x0, deepest (`depth` below the surface) when they point
// straight down, then up toward the machine with the load. (The first path drove the teeth along a set line and the
// heel went down through the whole slab, ploughing it to the floor.)
export function digPath(sim, { x0 = 3.6, pull = 0.7, rise = 0.35, depth = 0.3, T = 2.4, th0 = -55, th1 = -170 } = {}) {
  const top = sim.surface, [lx, ly] = sim.tipL, off = Math.atan2(ly, lx), Lt = Math.hypot(lx, ly), D = Math.PI / 180;
  const pinY = top - depth + Lt, pinX0 = x0 - Lt * Math.cos(th0 * D);
  return (t) => {
    const u = Math.min(1, Math.max(0, t / T)), e = u * u * (3 - 2 * u), th = (th0 + (th1 - th0) * e) * D;
    return { pin: [pinX0 - pull * e, pinY + rise * e * e], ang: th - off, done: u >= 1 };
  };
}

// a dig as operators do it (the owner: "you got your bucket arm extended, you're curling in on the ground"), in three
// parts: (A) the teeth go in at a slant to `depth`; (B) a drag toward the machine with the bottom plate only `attack`
// degrees down from the drag (the heel stays above the cut: the arc dig before swung the heel down and pressed the
// ground into a bowl); (C) the curl: the plate turns up toward the machine as the teeth rise, closing the load in.
// phi: the bottom plate's heading in the world (degrees; 180 = toward the machine, level)
export function digDrag(sim, { x0 = 3.6, depth = 0.3, drag = 1.0, T = 4.2, attack = 15, enter = 25, lift = 0.6, curl = 100 } = {}) {
  const top = sim.surface, [lx, ly] = sim.tipL, D = Math.PI / 180;
  const ta = 0.15 * T, tb = 0.5 * T;   // (the curl takes half the dig: a quick one flung the load off the floor, 6 Dec)
  const tipAt = (t) => {
    if (t < ta) { const u = t / ta, l = depth / Math.sin(enter * D); return [x0 - u * l * Math.cos(enter * D), top + 0.02 - u * (depth + 0.02), 180 + enter + attack]; }
    if (t < tb) { const u0 = (t - ta) / (tb - ta), u = u0 * u0 * (3 - 2 * u0), xa = x0 - depth / Math.tan(enter * D); const w = u0, lev = w * w * (3 - 2 * w); return [xa - u * drag, top - depth, 180 + attack + enter * (1 - lev)]; }   // (levels off over the whole drag: quicker, the bucket's back swung through the heaved ground at 2-4 m/s and threw blocks up)
    const u = Math.min(1, (t - tb) / (T - tb)), e = u * u * (3 - 2 * u), xb = x0 - depth / Math.tan(enter * D) - drag;
    return [xb - 0.35 * e, top - depth + lift * e, 180 + attack - (attack + 75) * e];
  };
  // the curl turns the bucket about its pin (as the bucket cylinder does): every point of the bucket is nearer the pin
  // than the teeth are, so the body stays inside the arc the teeth cut and never ploughs solid ground (turning about the
  // teeth swung the heel down through the floor and heaved it all up, 6 Dec). The pin is pulled in and up meanwhile,
  // enough that the teeth never dip below the cut floor.
  const pose = (t) => { const [tx, ty, phi] = tipAt(t), ang = phi * D - sim.toothDeg * D, c = Math.cos(ang), s = Math.sin(ang); return { pin: [tx - (lx * c - ly * s), ty - (lx * s + ly * c)], ang }; };
  const B = pose(tb), turn = (curl ?? 100) * D, tipOf = (pin, ang) => sim.toWorld(lx, ly, pin, ang);
  const sgn = tipOf(B.pin, B.ang + 0.01)[0] < tipOf(B.pin, B.ang - 0.01)[0] ? 1 : -1;   // (the way that brings the teeth toward the machine)
  const fn = (t) => {
    if (t <= tb) return { ...pose(Math.max(0, t)), done: false };
    const u = Math.min(1, (t - tb) / (T - tb)), e = u * u * (3 - 2 * u), ang = B.ang + sgn * turn * e;
    const pin = [B.pin[0] - 0.3 * e, B.pin[1] + lift * e * e * e], tp = tipOf(pin, ang), floor = top - depth;
    if (tp[1] < floor) pin[1] += floor - tp[1];
    return { pin, ang, done: t >= T };
  };
  fn.curlAt = tb; fn.T = T;   // (when the cut ends and the curl starts; how long it all takes)
  return fn;

}
