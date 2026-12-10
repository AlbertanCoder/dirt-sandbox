// The excavator's bucket dump as grains in the game (Run 4 step 5). When the bucket tips its load out (mouth turned
// down past level with more in it than it can hold), the whole load becomes grains on the graphics chip at once: they
// slide out of the bucket's own steel (the lab's ShellBucket, built from the game's bucket shape, swung to the
// bucket's heading), fall, and land on the ground or in a truck's box; each grain that comes to rest merges back into
// the dirt under it (the ground grid, or the box's own dirt grid), so the books stay exact. Grains still in the bucket
// when it curls back up go back into its load (wet dirt sticks: the chip's mud grip holds some in).
// Everything about merging, popcorn and lone grains is the truck tip's (js/graintip.js); this file changes its hooks:
// where the steel is, the ground the chip sees (a truck box's dirt counts as ground there) and where a grain merges.
import { Grains, ShellBucket, MOIST } from './grains.js?b=2c0ede4062';
import { GpuGrains } from './grainsgpu.js?b=2c0ede4062';
import { GrainTip, GRAINTIP, boxPlates, Plate } from './graintip.js?b=2c0ede4062';

const D2R = Math.PI / 180;
// window: the ground the chip sees, a square this many metres round the bucket; maxAge: every grain merged by then;
// back: how far the bucket's mouth faces up (edges.mouthUp, -1 straight down to 1 straight up) once it counts as curled
// back in (grains still in it are carry-back). (Not its curl angle: that wraps a whole turn (-90 read as 270) and a
// tipped bucket counted as curled back: each dump went straight back in and began again, thousands a load; 6 Dec)
// stick: the share of a load that stays stuck to the steel (wet clay; the plan: "leftovers stick when wet"): kept as the
// bucket's `stuck` and back in its load once it curls back in, so it rides back to the dig (carry-back)
export const GRAINDUMP = { window: 14, maxAge: 15, back: 0.3, reach: 12, stick: { dry: 0, damp: 0, wet: 0.06 } };

// a vertical-axis turn by a (the game's heading: x' = x cos a + z sin a, z' = -x sin a + z cos a)
const Q_MASS = +(new URLSearchParams(location.search).get('gdmass') || 2.4);
const TINT = { r: 0.30, g: 0.20, b: 0.12, isColor: true };
const curledBack = (bk) => !!bk.contact || bk.mouthUpWorld() > GRAINDUMP.back;
const FAR = { b: [1e9, 1e9, 1e9], held: false, behind: false, bySteel: false };   // (where(): out of the bucket's reach)
const turn = (x, z, a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c + z * s, -x * s + z * c]; };

export class GrainDump extends GrainTip {
  // game: as GrainTip's, plus trucks(): the trucks a dump can land in (each with bed, toBox, boxToWorld, tip, visible)
  constructor(dev, game) {
    // (tests: where dirt from a dump over a truck merged into the ground, in the box's frame)
    const g0 = game; game = { ...g0, land: (x, z, v, ...a) => { if (this.tr && this.gLog && this.gLog.length < 60) { const b = this.tr.toBox(x, this.game.groundAt(x, z), z); this.gLog.push([+b[0].toFixed(2), +b[1].toFixed(2), +b[2].toFixed(2), +v.toFixed(4)]); } return g0.land(x, z, v, ...a); } };
    super(dev, game); this.gLog = []; this.sb = null; this.prof = null; this.tr = null; this.maxAge = GRAINDUMP.maxAge; this.sum = { dumps: 0, took: 0, box: 0, back: 0, truck: 0, trTook: 0, trBack: 0 }; }   // (sum: every dump so far, for the checks)
  // the bucket's steel as the chip knows it: built once per bucket shape (its distance map takes a moment)
  shell(prof) {
    if (this.truck && this.sb && this.prof !== prof) { this.wantProf = prof; return this.sb; }   // (a dump out: the chip has the old one; after it)
    if (!this.sb || this.prof !== prof) { this.sb = new ShellBucket(prof); this.prof = prof; } return this.sb;
  }
  // a point in the bucket's unswung frame (turned about the vertical through its pin), and back
  toShell(x, y, z) { const P = this.sb.pos, [a, b] = turn(x - P[0], z - P[2], -this.sb.yaw); return [P[0] + a, y, P[2] + b]; }
  fromShell(x, y, z) { const P = this.sb.pos, [a, b] = turn(x - P[0], z - P[2], this.sb.yaw); return [P[0] + a, y, P[2] + b]; }
  // the steel where it is now: the bucket (pin, curl, heading) and the truck box's plates
  pose() {
    const bk = this.truck, sb = this.sb; if (!bk || !sb) return;
    sb.pos = bk.P.slice(); sb.ang = -(bk.curl + 90) * D2R; sb.yaw = bk.yaw;
    const t = this.tr; if (!t || !this.plates) return;
    const W = (b) => t.boxToWorld(b[0], b[1], b[2]);
    this.defs.forEach(([c, u, v, n], k) => {
      const C = W(c), d = (a) => { const P = W([c[0] + a[0], c[1] + a[1], c[2] + a[2]]); return [P[0] - C[0], P[1] - C[1], P[2] - C[2]]; };
      this.plates[k].set(C, d(u), d(v), d(n));
    });
  }
  // take the bucket's load (bk: the game's Bucket): false (nothing changed) when it can't
  start(bk) {
    if (this.truck || !this.dev || !(bk.fill > 0.02)) return false;
    const t0 = performance.now(), r = this.begin(bk); const ms = performance.now() - t0; this.sum.ms = Math.max(this.sum.ms || 0, ms); (this.sum.msAll = this.sum.msAll || []).push(+ms.toFixed(1)); return r;
  }
  begin(bk) {
    const sb = this.shell(bk.prof), R = this.game.R || GRAINTIP.R, sp = 2 * R * 0.98;
    sb.pos = bk.P.slice(); sb.ang = -(bk.curl + 90) * D2R; sb.yaw = bk.yaw;
    // the load's grains: the lattice points inside the bucket (and heaped over its mouth), deepest first, as many as
    // its loose volume fills at the close packing (a heaped load past the lattice: each grain carries a little more)
    const pts = sb.fillPoints(R); if (!pts.length) return false;
    const depth = (p) => { const [bx, by] = sb.local(p[0], p[1]); return -((bx - sb.E1[0]) * sb.nOut[0] + (by - sb.E1[1]) * sb.nOut[1]); };
    pts.sort((a, b) => depth(b) - depth(a));
    const n = Math.max(1, Math.min(pts.length, Math.round(bk.fill / (sp * sp * sp * 0.87))));
    const g = new Grains(n + 8), vol = new Float64Array(n), top = new Float64Array(n), sand = new Float64Array(n);
    const hh = (a, b) => { let h = Math.imul(a + 1, 2654435761) ^ Math.imul(b, 40503); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
    for (let k = 0; k < n; k++) {
      const p = pts[k], r = R * (0.85 + 0.15 * hh(k, 3));
      const P = this.fromShell(p[0] + (hh(k, 1) - 0.5) * 0.3 * R, p[1], p[2] + (hh(k, 2) - 0.5) * 0.3 * R);
      g.add(P[0], P[1], P[2], r, k * 7 + 1);
      vol[k] = bk.fill / n; top[k] = bk.fillTop / n; sand[k] = (bk.fillSand || 0) / n;
    }
    let m = this.game.moist ? this.game.moist() : 'damp'; if (!MOIST[m]) m = 'damp';
    g.setMoisture(m); g.makeClods(); g.broken = 0; this.moist = m;
    // what sticks stays (wet): the rest of the bucket's load now in grains, off the bucket, onto this book (exactly what left)
    const st = GRAINDUMP.stick[m] || 0;
    this.stuckNow = 0;
    if (st > 0) { bk.stuck = (bk.stuck || 0) + st * bk.fill; bk.stuckTop = (bk.stuckTop || 0) + st * bk.fillTop; bk.stuckSand = (bk.stuckSand || 0) + st * (bk.fillSand || 0); this.stuckNow = st * bk.fill; for (let k = 0; k < n; k++) { vol[k] *= 1 - st; top[k] *= 1 - st; sand[k] *= 1 - st; } }
    const took = bk.fill * (1 - st); bk.fill = 0; bk.fillTop = 0; bk.fillSand = 0; bk.spillCarry = 0;
    let sum = 0; for (let i = 0; i < n; i++) sum += vol[i];
    if (Math.abs(sum - took) > 1e-12 * Math.max(1, took)) { const f = took / sum; for (let i = 0; i < n; i++) vol[i] *= f; }
    this.sum.dumps++; this.sum.took += took / (1 - st);
    // (drawn as one mass: each grain one big lump, 2.4 times its size, so they overlap into one torn sheet of dirt as in the
    // real dumps; medium brown. "Should look like mud, not beads": the owner 6 Dec, QUESTIONS_DUMPLOOK.md)
    this.lift = this.game.dumpLift || 1.45; this.clodShare = 1; this.mass = Q_MASS; this.tint = TINT;   // (mostly crumbs: a dump falls as one crumbly mass, not a chain of lumps; the owner 6 Dec)
    this.truck = bk; this.g = g; bk.dumpHeld = took; this.vol = vol; this.top = top; this.sand = sand; this.left = took;   // (dumpHeld: the operator waits for what is still in the bucket)
    // a truck within reach whose box is down: its plates are steel too, and its dirt is ground for the chip
    this.tr = null; this.plates = null; let best = GRAINDUMP.reach;
    for (const t of (this.game.trucks ? this.game.trucks() : [])) {
      if (!t.visible || !(t.tip < 0.01) || !t.bed) continue;
      const c = t.boxCenterWorld ? t.boxCenterWorld() : t.boxToWorld(0, 0, 0), d = Math.hypot(c[0] - bk.P[0], c[2] - bk.P[2]);
      if (d < best) { best = d; this.tr = t; }
    }
    this.sum.back += this.stuckNow; if (this.tr) this.sum.trBack += this.stuckNow;
    if (this.tr) { this.sum.truck++; this.sum.trTook += took / (1 - st); this.defs = boxPlates(); this.plates = this.defs.map((d) => new Plate(d[4], d[5])); }
    sb.steelPlates = this.tr ? () => this.plates : null;
    this.pose();
    this.trAt = this.tr ? this.tr.boxToWorld(0, 0, 0) : null; this.trAt0 = this.trAt;
    this.win = this.window(); this.gg = new GpuGrains(this.dev, g, sb, this.win);
    this.gg.setMoisture(m); this.gg.land = this.game.landCap ?? GRAINTIP.land; this.gg.landAir = GRAINTIP.air; this.gg.landKeep = GRAINTIP.keep; this.gg.restHeavy = this.game.heavy ?? GRAINTIP.heavy;
    this.px = Float32Array.from(g.x.subarray(0, n)); this.py = Float32Array.from(g.y.subarray(0, n)); this.pz = Float32Array.from(g.z.subarray(0, n));
    this.slowT = new Float32Array(n); this.popLog = this.game.popLog ? [] : null; this.pops = 0; this.popsG = 0; this.fly = new Uint8Array(n); this.wasHeld = new Uint8Array(n);
    this.flyN = 0; this.flyBox = 0; this.flySteel = 0; this.flyUp = 0; this.pg = new Float32Array(n); this.age = 0; this.done = new Uint8Array(n); this.nDone = 0; this.winT = 0;
    this.steps = 0; this.readAt = 0; this.lastRead = 0; this.lastFresh = 0; this.inBox = took; this.dz0 = this.dx0 = 1e9; this.dz1 = this.dx1 = -1;
    return true;
  }
  // the ground under the dump: a square round the bucket's pin
  window() {
    const N = Math.round(GRAINDUMP.window / GRAINTIP.cell) + 1, D = GRAINTIP.cell, P = this.sb.pos;
    const w = { x0: P[0] - (N - 1) * D / 2, z0: P[2] - (N - 1) * D / 2, D, NX: N, NZ: N, h: new Float32Array(N * N) };
    this.fill(w); w.h0 = w.h.slice(); return w;
  }
  // the truck box's dirt grid cell under a world point, as [box x, box z] (null: not over the box's inside)
  overBox(x, y, z) {
    const t = this.tr; if (!t) return null;
    const [bx, by, bz] = t.toBox(x, y, z), bed = t.bed;
    if (bed.gap(bx, bz) > 0) return null;
    const i = Math.round((bx - bed.x0) / bed.dx), j = Math.round((bz - bed.z0) / bed.dx);
    if (i < 0 || j < 0 || i >= bed.nx || j >= bed.nz || (bed.solid && bed.solid[j * bed.nx + i])) return null;
    return [bx, by, bz];
  }
  // the ground the chip sees: the ground, or where a truck box stands, the top of the dirt in it (its floor if empty)
  gAt(x, z) {
    const g = this.game.groundAt(x, z), t = this.tr; if (!t) return g;
    const b = this.overBox(x, g + 2, z); if (!b) return g;
    const top = t.boxToWorld(b[0], t.bed.heightAt(b[0], b[2]), b[2])[1];
    return Math.max(g, top);
  }
  // against the steel: in the bucket (held), near it (its distance map's square, and a margin across)
  where(x, y, z) {
    // (far from the pin, past anything the bucket can hold or the steel's square reaches: neither, at once. Asked of
    // every point every frame, the full test was most of the page's time with the soil solver's 45,000 to 90,000 points)
    const sb = this.sb, P = sb.pos, dx = x - P[0], dy = y - P[1], dz = z - P[2];
    if (sb._reach === undefined) { const M = sb.map; let c = 0; for (const a of [M.x0, M.x0 + M.NX * M.D]) for (const b of [M.y0, M.y0 + M.NY * M.D]) c = Math.max(c, Math.hypot(a, b)); sb._reach = (c + 0.5) ** 2 + (sb.W / 2 + GRAINTIP.near + 0.05) ** 2; }
    if (dx * dx + dy * dy + dz * dz > sb._reach) return FAR;
    const Q = this.toShell(x, y, z), [bx, by] = sb.local(Q[0], Q[1]), bz = Q[2] - sb.pos[2], M = sb.map;
    const near = Math.abs(bz) < sb.W / 2 + GRAINTIP.near && bx > M.x0 && by > M.y0 && bx < M.x0 + M.NX * M.D && by < M.y0 + M.NY * M.D;
    return { b: [bx, by, bz], held: sb.holds(Q[0], Q[1], Q[2]), behind: false, bySteel: near };
  }
  nearSteel(x, y, z) { return this.where(x, y, z).bySteel; }
  // the bucket curled back in (or the operator gone digging): grains still in it are its load again
  isDown() { return curledBack(this.truck); }
  carryBack(H, i) { const bk = this.truck; this.sum.back += this.vol[i]; if (this.tr) this.sum.trBack += this.vol[i]; bk.fill += this.vol[i]; bk.fillTop += this.top[i]; bk.fillSand = (bk.fillSand || 0) + this.sand[i]; }
  lostAt() { const P = this.sb.pos; return [P[0], P[2]]; }
  tag() { return ['dump', Math.round(this.truck.curl)]; }
  // a grain at rest over a truck box: into the box's own dirt grid (not the ground under the truck)
  into(i, x, y, z, r) {
    const b = this.overBox(x, y, z); if (!b || b[1] < -0.5 || b[1] > 8) return false;   // (over the box: up to the bucket's height, a flush's grains still falling)
    this.tr.bed.deposit(b[0], b[2], this.vol[i], this.top[i], GRAINTIP.merge * r, this.sand[i]); this.sum.box += this.vol[i];
    this.dirty(x, z, GRAINTIP.merge * r + 0.2);
    return true;
  }
  step() {
    // the truck nudged (the bucket bumps it, it creeps): its plates follow by themselves; the box's dirt the chip stands
    // on is looked up again. Driven off or its box going up with grains still out: they merge now where they are
    const t = this.tr;
    if (this.truck && t && this.trAt) {
      const P = t.boxToWorld(0, 0, 0), d = Math.hypot(P[0] - this.trAt[0], P[1] - this.trAt[1], P[2] - this.trAt[2]);
      const P0 = this.trAt0, d0 = Math.hypot(P[0] - P0[0], P[1] - P0[1], P[2] - P0[2]);   // (from where it stood at the start: a truck pulling away moves 5 cm a frame, never 1 m; checker, 6 Dec)
      if (d0 > 0.5 || !(t.tip < 0.01)) { this.sum.moved = (this.sum.moved || 0) + 1; return this.flush(); }
      if (d > 0.05) { const c = t.boxCenterWorld ? t.boxCenterWorld() : P; this.dirty(c[0], c[2], 6); this.trAt = P; }
    }
    const r = super.step(); if (this.truck) this.truck.dumpHeld = this.inBox; return r;
  }
  // each frame while no dump is out: dirt stuck in the bucket goes back into its load once it has curled back in
  idle(bk) {
    if (!(bk.stuck > 0) || !curledBack(bk)) return;
    bk.fill += bk.stuck; bk.fillTop += bk.stuckTop || 0; bk.fillSand = (bk.fillSand || 0) + (bk.stuckSand || 0); bk.stuck = bk.stuckTop = bk.stuckSand = 0;
  }
  finish() { if (this.truck) this.truck.dumpHeld = 0; super.finish(); this.tr = null; this.plates = null; if (this.sb) this.sb.steelPlates = null; if (this.wantProf) { const w = this.wantProf; this.wantProf = null; this.shell(w); } }
  boxLoad() { return 0; }
}
