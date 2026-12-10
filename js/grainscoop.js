// The excavator's scoop as grains (Run 4 step 6). While the bucket digs, the dirt its edge cuts (js/dirt.js cutGrid,
// exact volumes from removeTop) becomes grains at the bucket's mouth instead of going straight into its load: the chip
// pushes them in with the bucket's own steel, heaps them and curls them in. Grains the bucket holds become its load
// once it curls up (mouth facing up, out of the ground); grains that come to rest outside it merge back into the ground,
// as the truck tip's do. One pool of grains on the chip for the whole dig: a grain is placed when the cut makes it and
// put away (parked) when it merges; slots come back for new grains a frame after they are parked.
// Drawn as the dump: one torn mass of medium-brown dirt (the owner's answer 24, 6 Dec: the scoop uses the same dirt).
import { Grains, MOIST } from './grains.js?b=9fd7ce4cf4';
import { GpuGrains } from './grainsgpu.js?b=9fd7ce4cf4';
import { GRAINTIP } from './graintip.js?b=9fd7ce4cf4';
import { GrainDump } from './graindump.js?b=9fd7ce4cf4';

// pool: grains on the chip at once (computer, phone); window: the ground the chip sees round the bucket (m); up: how far
// the bucket's mouth faces up (-1 down to 1 up) once what it holds is its load; carry: loose m3 the scoop may hold back
// while the mouth has no room for a new grain (more goes straight into the load); idle: seconds with nothing out and
// nothing cut before the dig ends
export const GRAINSCOOP = { pool: 2400, poolLite: 900, window: 10, up: 0.55, carry: 0.05, idle: 1.5, maxAge: 20 };
const TINT = { r: 0.30, g: 0.20, b: 0.12, isColor: true };

export class GrainScoop extends GrainDump {
  constructor(dev, game) {
    super(dev, game); this.maxAge = 1e9;   // (no time limit on the pool: a grain merges when it rests, or the bucket takes it)
    this.sc = { cut: 0, grains: 0, load: 0, ground: 0, direct: 0, digs: 0 };   // (tests: what the scoop did)
  }
  get busy() { return !!this.truck; }
  start(bk) { if (this.truck || !this.dev) return false; return this.begin(bk); }
  total() { return this.left + (this.pend || 0); }
  isDown() { const bk = this.truck; return !bk.contact && bk.mouthUpWorld() > GRAINSCOOP.up; }
  tag() { return ['scoop', Math.round(this.truck.curl)]; }
  carryBack(H, i) { const bk = this.truck; this.sc.load += this.vol[i]; bk.fill += this.vol[i]; bk.fillTop += this.top[i]; bk.fillSand = (bk.fillSand || 0) + this.sand[i]; }
  // the dig begins: the pool, all put away, and the bucket's mouth points (the lattice inside it nearest the mouth)
  begin(bk) {
    const sb = this.shell(bk.prof), R = this.game.R || GRAINTIP.R, sp = 2 * R * 0.98, N = this.game.lite ? GRAINSCOOP.poolLite : GRAINSCOOP.pool;
    sb.pos = bk.P.slice(); sb.ang = -(bk.curl + 90) * (Math.PI / 180); sb.yaw = bk.yaw;
    // the mouth: lattice points in the bucket's own frame, within 2.5 grains of the mouth line, nearest the cutting edge first
    const pts = [];
    for (let by = -0.4; by < 1.3; by += sp * 0.87) for (let bx = -0.4; bx < 1.7; bx += sp) for (let z = -sb.W / 2 + R; z < sb.W / 2 - R; z += sp) {
      const P = sb.toWorld(bx, by, z); if (!sb.holds(P[0], P[1], sb.pos[2] + z)) continue;
      const d = -((bx - sb.E1[0]) * sb.nOut[0] + (by - sb.E1[1]) * sb.nOut[1]);   // (how deep inside the mouth)
      if (d < 2.5 * sp) pts.push([bx, by, z, Math.hypot(bx - sb.E1[0], by - sb.E1[1]) + d]);
    }
    if (!pts.length) return false;
    pts.sort((a, b) => a[3] - b[3]); this.mouth = pts;
    const g = new Grains(N + 8);
    const hh = (a, b) => { let h = Math.imul(a + 1, 2654435761) ^ Math.imul(b, 40503); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
    for (let k = 0; k < N; k++) { const r = R * (0.85 + 0.15 * hh(k, 3)); g.add(10000 + (k % 256), 1000 + r, 10000 + ((k / 256) | 0), r, k * 7 + 1); }
    let m = this.game.moist ? this.game.moist() : 'damp'; if (!MOIST[m]) m = 'damp';
    g.setMoisture(m); g.makeClods(); g.broken = 0; this.moist = m;
    this.truck = bk; this.g = g; this.tr = null; this.plates = null; sb.steelPlates = null;
    this.vol = new Float64Array(N); this.top = new Float64Array(N); this.sand = new Float64Array(N); this.left = 0; this.pend = 0; this.pendT = 0; this.pendS = 0;
    this.v0 = sp * sp * sp * 0.87; this.lift = 1.45; this.clodShare = 1; this.mass = 2.4; this.tint = TINT;
    this.pose(); this.win = this.window(); this.gg = new GpuGrains(this.dev, g, sb, this.win);
    this.gg.setMoisture(m); this.gg.land = this.game.landCap ?? GRAINTIP.land; this.gg.landAir = GRAINTIP.air; this.gg.landKeep = GRAINTIP.keep; this.gg.restHeavy = this.game.heavy ?? GRAINTIP.heavy;
    this.px = Float32Array.from(g.x.subarray(0, N)); this.py = Float32Array.from(g.y.subarray(0, N)); this.pz = Float32Array.from(g.z.subarray(0, N));
    this.slowT = new Float32Array(N); this.popLog = null; this.pops = 0; this.popsG = 0; this.fly = new Uint8Array(N); this.wasHeld = new Uint8Array(N);
    this.flyN = 0; this.flyBox = 0; this.flySteel = 0; this.flyUp = 0; this.pg = new Float32Array(N); this.age = 0; this.done = new Uint8Array(N).fill(1); this.nDone = N; this.winT = 0;
    this.steps = 0; this.readAt = 0; this.lastRead = 0; this.lastFresh = 0; this.inBox = 0; this.dz0 = this.dx0 = 1e9; this.dz1 = this.dx1 = -1;
    this.born = new Int32Array(N).fill(-1); this.free = []; for (let k = N - 1; k >= 0; k--) this.free.push(k); this.freeing = []; this.quietT = 0; this.mi = 0;
    this.sc.digs++;
    return true;
  }
  window() {
    const N = Math.round(GRAINSCOOP.window / GRAINTIP.cell) + 1, D = GRAINTIP.cell, P = this.sb.pos;
    const w = { x0: P[0] - (N - 1) * D / 2, z0: P[2] - (N - 1) * D / 2, D, NX: N, NZ: N, h: new Float32Array(N * N) };
    this.fill(w); w.h0 = w.h.slice(); return w;
  }
  // the cut (from js/dirt.js, the bucket's own ground only): loose m3 (its topsoil and sand shares) for the bucket. Returns
  // how much the scoop took as grains (the rest the caller puts straight into the load, as before)
  cut(bk, loose, top, sand) {
    if (!this.dev || !(loose > 0)) return 0;
    if (!this.truck && !this.start(bk)) return 0;
    if (this.truck !== bk) return 0;
    this.sc.cut += loose; this.quietT = 0;
    this.pend += loose; this.pendT += top; this.pendS += sand;
    const sb = this.sb, L = this.lip(); this.dirty(L[0], L[2], 1.5); this.winT = 1;   // (the ground the chip stands on changes as it is cut)
    let placed = 0;
    while (this.pend >= this.v0 && this.free.length) {
      const P = this.mouthPoint(); if (!P) break;
      const i = this.free.pop(), f = this.v0 / this.pend;
      this.vol[i] = this.v0; this.top[i] = this.pendT * f; this.sand[i] = this.pendS * f;
      this.pend -= this.v0; this.pendT -= this.top[i]; this.pendS -= this.sand[i]; this.left += this.vol[i];
      this.place(i, P); placed++;
    }
    // no room at the mouth for now: past a little, the rest goes straight into the load (the books stay exact)
    let direct = 0;
    if (this.pend > GRAINSCOOP.carry) {
      direct = this.pend - GRAINSCOOP.carry; const f = direct / this.pend;
      bk.fill += direct; bk.fillTop += this.pendT * f; bk.fillSand = (bk.fillSand || 0) + this.pendS * f;
      this.pendT -= this.pendT * f; this.pendS -= this.pendS * f; this.pend = GRAINSCOOP.carry; this.sc.direct += direct;
    }
    this.sc.grains += placed;
    return loose;
  }
  lip() { const sb = this.sb; return this.fromShell(...sb.toWorld(sb.E1[0], sb.E1[1], 0).slice(0, 2), sb.pos[2]); }
  // a free spot at the mouth (no grain there now): the mouth points in turn, nearest the cutting edge first
  mouthPoint() {
    const sb = this.sb, M = this.mouth, g = this.g, R = this.game.R || GRAINTIP.R;
    if (!this.occ) {   // where the live grains are now, in 2R cells
      this.occ = new Set(); const c = 2 * R;
      for (let i = 0; i < g.n; i++) if (!this.done[i]) { const x = this.born[i] >= this.readAt ? this.px[i] : g.x[i], y = this.born[i] >= this.readAt ? this.py[i] : g.y[i], z = this.born[i] >= this.readAt ? this.pz[i] : g.z[i]; this.occ.add(`${Math.floor(x / c)},${Math.floor(y / c)},${Math.floor(z / c)}`); }
    }
    const c = 2 * R;
    for (let t = 0; t < Math.min(M.length, 60); t++) {
      const m = M[this.mi++ % M.length];
      const U = sb.toWorld(m[0], m[1], m[2]), P = this.fromShell(U[0], U[1], U[2]);
      const k = `${Math.floor(P[0] / c)},${Math.floor(P[1] / c)},${Math.floor(P[2] / c)}`;
      if (this.occ.has(k)) continue;
      if (P[1] < this.gAt(P[0], P[2]) - 0.5 * R) continue;   // (not inside the ground still uncut)
      this.occ.add(k); return P;
    }
    return null;
  }
  // grain i placed at P (still), on the chip before its next step
  place(i, P) {
    const gg = this.gg, n = gg.n, r = this.g.r[i], dev = this.dev;
    const v = new Float32Array([P[0], P[1], P[2], r]);
    dev.queue.writeBuffer(gg.V, 16 * i, v); dev.queue.writeBuffer(gg.V, 16 * (n + i), v);
    dev.queue.writeBuffer(gg.V, 16 * (2 * n + i), new Float32Array([P[0], P[1], P[2], this.g.w[i]]));
    dev.queue.writeBuffer(gg.V, 16 * (3 * n + i), new Float32Array(4));
    dev.queue.writeBuffer(gg.I, 4 * i, new Int32Array([0])); dev.queue.writeBuffer(gg.F, 4 * i, new Float32Array([0]));
    this.g.x[i] = this.px[i] = P[0]; this.g.y[i] = this.py[i] = P[1]; this.g.z[i] = this.pz[i] = P[2];
    this.slowT[i] = 0; this.fly[i] = 0; this.wasHeld[i] = 1; this.pg[i] = this.gAt(P[0], P[2]);
    this.done[i] = 0; this.nDone--; this.born[i] = this.steps;
  }
  gone(i) { super.gone(i); this.freeing.push(i); }
  look(fresh = true) {
    const g = this.g;
    if (fresh) this.gg.into(g);
    // grains placed after the read-back was taken: where they were placed (the read has them still put away)
    const young = [];
    for (let i = 0; i < g.n; i++) if (!this.done[i] && this.born[i] >= this.readAt && !this.all) { g.x[i] = this.px[i]; g.y[i] = this.py[i]; g.z[i] = this.pz[i]; this.done[i] = 1; young.push(i); }
    const m = super.look(false);
    for (const i of young) this.done[i] = 0;
    return m;
  }
  step() {
    if (!this.truck) return 0;
    this.occ = null;
    const bk = this.truck, P = bk.P, c = this.sb.pos;
    // the bucket gone far from the window (swung to the truck with grains still out): they merge where they are
    if (Math.hypot(P[0] - this.win.x0 - this.win.NX * this.win.D / 2, P[2] - this.win.z0 - this.win.NZ * this.win.D / 2) > GRAINSCOOP.window / 2 - 1.5 && this.nDone < this.g.n) return this.flush();
    const gg = this.gg; let merged = 0;
    this.age += 1 / 60; this.quietT += 1 / 60;
    const now = performance.now(); if (gg.fresh || !this.lastFresh) this.lastFresh = now;
    if (gg.fresh) merged = this.look(); else if (now - this.lastFresh > 5000) return this.flush();
    this.pose();
    if (!(gg.inflight >= 3)) {
      const rd = !gg.pending; gg.step(); this.steps++; if (rd) this.readAt = this.steps;
      for (const i of this.freeing) this.free.push(i); this.freeing.length = 0;   // (parked by that step: free for new grains)
    }
    this.inBox = 0; for (let i = 0; i < this.g.n; i++) if (!this.done[i]) this.inBox += this.vol[i];
    bk.scoopHeld = this.inBox + this.pend;
    // the dig over: nothing out, nothing cut for a while (what it held back goes into the load)
    if (this.nDone >= this.g.n && this.quietT > GRAINSCOOP.idle) this.finish();
    else this.age = Math.min(this.age, 1);   // (the pool lives as long as the dig: each grain's own time limit is its rest)
    return merged;
  }
  flush() {
    if (!this.truck) return 0;
    const g = this.g;
    for (let i = 0; i < g.n; i++) if (!this.done[i] && this.born[i] >= this.readAt) { g.x[i] = this.px[i]; g.y[i] = this.py[i]; g.z[i] = this.pz[i]; }
    this.all = true; const m = super.look(false); this.all = false;
    this.finish(); return m;
  }
  finish() {
    const bk = this.truck;
    if (bk && this.pend > 0) { bk.fill += this.pend; bk.fillTop += this.pendT; bk.fillSand = (bk.fillSand || 0) + this.pendS; this.sc.direct += this.pend; }
    this.pend = this.pendT = this.pendS = 0;
    if (bk) bk.scoopHeld = 0;
    if (this.gg) this.gg.destroy(); this.gg = null; this.truck = null; this.g = null; this.left = 0; this.inBox = 0;
  }
  idle() {}
}
