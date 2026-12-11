// A truck's load tipped as grains in the game (Run 4 step 4; the normal tip since green-100, ?grains=0 for the old
// one; on the graphics chip only, without it the old tip). the owner scored the lab's truck tip 8+ (5 Dec night): this puts that tip in the game.
//   - At let-go the box's loose dirt becomes grains: the box is cut into columns two grains wide, each column's dirt (the
//     cells nearest it) shared out among the grains stacked in it, so the grains hold exactly what left the box.
//   - The chip moves them (js/grainsgpu.js): the box's steel plates where the truck really is (its turn, lean and tip),
//     the ground under them a height window read from the game, refreshed as dirt merges into it.
//   - A grain that has come to rest on the ground (slow for half a second, away from the steel, its bottom within a
//     third of its radius of the ground) merges back into the dirt grid under it (deposit) and leaves the chip (parked:
//     moved far off, spaced apart, where it touches nothing). Every grain merges within a minute whatever happens.
//   - The books: total() is the loose dirt still in grains; the game's dirtBook adds total() / SOIL.swell.
// Drawing: crumbs while moving (js/grainlook.js makeCrumbs); settled ones merge so fast the game's own pile skin takes
// over.
import { Grains, TRUCK, MOIST } from './grains.js?b=181bbd9fa1';
import { GpuGrains } from './grainsgpu.js?b=181bbd9fa1';

const D2R = Math.PI / 180;
// the lab truck box's steel (grains.js TruckBox, in the rear frame at tip 0, relative to the hinge): its plates set
// each frame from the game truck's own pose
export function boxPlates() {
  const r2 = Math.SQRT1_2, d = [-1.52 / 1.64, 0.617 / 1.64];
  return [
    [[-3.026, 0.48, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0], 1.765, 0.66],
    [[-5.551, 0.7885, 0], [d[0], d[1], 0], [0, 0, 1], [d[1], -d[0], 0], 0.82, 1.2],
    [[-3.786, 0.87, 0.955], [1, 0, 0], [0, r2, r2], [0, r2, -r2], 2.525, 0.56],
    [[-3.786, 0.87, -0.955], [1, 0, 0], [0, r2, -r2], [0, r2, r2], 2.525, 0.56],
    [[-3.596, 1.525, TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, -1], 2.335, 0.265],
    [[-3.596, 1.525, -TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, 1], 2.335, 0.265],
    [[-6.121, 1.25, TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, -1], 0.19, 0.23],
    [[-6.121, 1.25, -TRUCK.half], [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.19, 0.23],
    [[-1.261, 1.3525, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], 0.8725, TRUCK.half],
  ];
}
export class Plate {   // what js/grainsgpu.js reads of a plate: c, u, v, n now, p (the pose last frame), hu, hv, th
  constructor(hu, hv) { this.hu = hu; this.hv = hv; this.th = 0.12; this.c = [0, 0, 0]; this.u = [1, 0, 0]; this.v = [0, 0, 1]; this.n = [0, 1, 0]; this.p = null; }
  set(c, u, v, n) { this.c = c; this.u = u; this.v = v; this.n = n; if (!this.p) this.keep(); }
  keep() { this.p = { c: this.c.slice(), u: this.u.slice(), v: this.v.slice(), n: this.n.slice() }; }
}

export const GRAINTIP = { R: 0.06, restS: 0.5, slow: 0.25, near: 0.3, maxAge: 60, window: 24, cell: 0.1, lone: 0.25, bare: 0.06, spread: 0.3, land: 1.0, air: 2.5, keep: 0.3, heavy: 3, merge: 2.5 };

export class GrainTip {
  // dev: the WebGPU device; game: { groundAt(x, z), land(x, z, vol, top, sand, radius): into the ground grid there, moist() }
  constructor(dev, game) { this.dev = dev; this.game = game; this.truck = null; this.gg = null; this.g = null; this.vol = null; this.left = 0; }
  get busy() { return !!this.truck; }
  total() { return this.left; }   // loose m3 in grains now
  // the box's steel where the truck is: each plate's centre and axes through the truck's own box-to-world
  pose() {
    const t = this.truck, W = (b) => t.boxToWorld(b[0], b[1], b[2]);   // (the plates are in the box's own frame, as BOX_V2)
    this.defs.forEach(([c, u, v, n], k) => {
      const C = W(c), d = (a) => { const P = W([c[0] + a[0], c[1] + a[1], c[2] + a[2]]); return [P[0] - C[0], P[1] - C[1], P[2] - C[2]]; };
      this.plates[k].set(C, d(u), d(v), d(n));
    });
  }
  // take the truck's load: returns false (and changes nothing) when it can't
  start(truck) {
    if (this.truck || !this.dev) return false;
    const bed = truck.bed, R = this.game.R || GRAINTIP.R, S = 2 * R * 0.98, A = bed.A;
    // the columns: a lattice S apart over the box floor; each bed cell's dirt goes to its nearest column
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, tot = 0;
    for (let i = 0; i < bed.n; i++) if (bed.loose[i] > 1e-5 && !(bed.solid && bed.solid[i])) { const x = bed.wx(i % bed.nx), z = bed.wz((i / bed.nx) | 0); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); tot += bed.loose[i] * A; }
    if (!(tot > 0.05)) return false;
    const nX = Math.max(1, Math.round((x1 - x0) / S) + 1), nZ = Math.max(1, Math.round((z1 - z0) / S) + 1);
    const cv = new Float64Array(nX * nZ), ct = new Float64Array(nX * nZ), cs = new Float64Array(nX * nZ), cb = new Float64Array(nX * nZ).fill(-Infinity), ch = new Float64Array(nX * nZ).fill(-1);
    // each column stands on the bed cell under it and is as tall as that cell's dirt; a cell's dirt is shared among the
    // columns standing on it (a bed cell is wider than the grain spacing: shared out to the nearest column only, a
    // column that got two cells' dirt stood twice as tall, rows of thin strands that sprayed out at let-go; 6 Dec)
    const cellOf = (x, z) => { const a = Math.round((x - bed.x0) / bed.dx), b = Math.round((z - bed.z0) / bed.dx); return a < 0 || b < 0 || a >= bed.nx || b >= bed.nz ? -1 : b * bed.nx + a; };
    const on = new Int32Array(nX * nZ).fill(-1), cnt = new Int32Array(bed.n);
    for (let c = 0; c < nX * nZ; c++) {
      const i = cellOf(x0 + (c % nX) * S, z0 + ((c / nX) | 0) * S);
      if (i >= 0 && bed.loose[i] > 1e-5 && !(bed.solid && bed.solid[i])) { on[c] = i; cnt[i]++; }
    }
    for (let i = 0; i < bed.n; i++) {
      if (!(bed.loose[i] > 0) || (bed.solid && bed.solid[i])) continue;
      const share = (c, f) => { cv[c] += bed.loose[i] * A * f; ct[c] += bed.ltop[i] * A * f; cs[c] += (bed.lsand ? bed.lsand[i] : 0) * A * f; cb[c] = Math.max(cb[c], bed.bank[i]); };
      if (cnt[i] > 0) { for (let c = 0; c < nX * nZ; c++) if (on[c] === i) share(c, 1 / cnt[i]); continue; }
      const x = bed.wx(i % bed.nx), z = bed.wz((i / bed.nx) | 0), a = Math.min(nX - 1, Math.max(0, Math.round((x - x0) / S))), b = Math.min(nZ - 1, Math.max(0, Math.round((z - z0) / S)));
      share(b * nX + a, 1);
    }
    for (let c = 0; c < nX * nZ; c++) if (on[c] >= 0) ch[c] = bed.loose[on[c]];
    // the grains: per column, as many as its dirt stacks up to (at least one), each its share of the column
    let n = 0; const cols = [];
    const LY = S * Math.SQRT1_2;   // close packed: every other layer shifted half a step both ways, layers S / sqrt 2 apart
    for (let c = 0; c < nX * nZ; c++) if (cv[c] > 0) { const k = Math.max(1, Math.round((ch[c] >= 0 ? ch[c] : cv[c] / (S * S)) / LY)); cols.push([c, k]); n += k; }
    const g = new Grains(n + 8), vol = new Float64Array(n), top = new Float64Array(n), sand = new Float64Array(n);
    // a grain seeded into the steel (the side walls slope in toward the floor; the columns stand on the cells' floor)
    // is pushed out at once by the chip, hard: out of the box and across the yard (6 Dec). Seed it clear instead.
    const steel = boxPlates(), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const clear = (P, r) => {
      for (let pass = 0; pass < 3; pass++) for (const [c, u, v, nn, hu, hv] of steel) {
        const d = [P[0] - c[0], P[1] - c[1], P[2] - c[2]], du = dot(d, u), dv = dot(d, v), dn = dot(d, nn);
        if (Math.abs(du) < hu + r && Math.abs(dv) < hv + r && dn < r + 0.01 && dn > -0.3) { const k = r + 0.01 - dn; P[0] += nn[0] * k; P[1] += nn[1] * k; P[2] += nn[2] * k; }
      }
      return P;
    };
    const hh = (a, b) => { let h = Math.imul(a + 1, 2654435761) ^ Math.imul(b, 40503); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
    for (const [c, k] of cols) {
      const a = c % nX, b = (c / nX) | 0, bx = x0 + a * S, bz = z0 + b * S;
      for (let j = 0; j < k; j++) {
        const sh = (j & 1) * S / 2, by = cb[c] + R + j * LY, i = g.n, r = R * (0.85 + 0.15 * hh(i, 3));
        const Q = clear([bx + sh, by, bz + sh], r), P = truck.boxToWorld(Q[0], Q[1], Q[2]);
        g.add(P[0], P[1], P[2], r, i * 7 + 1);
        vol[i] = cv[c] / k; top[i] = ct[c] / k; sand[i] = cs[c] / k;
      }
    }
    let m = this.game.moist ? this.game.moist() : 'damp'; if (!MOIST[m]) m = 'damp';   // (a typo in ?moist= froze the game; checker, 6 Dec)
    g.setMoisture(m); g.makeClods(); g.broken = 0; this.moist = m;
    // the box's dirt now in grains: off the bed, onto this book (exactly what left)
    let took = 0, tookT = 0, tookS = 0;
    for (let i = 0; i < bed.n; i++) { if (!(bed.loose[i] > 0)) continue; took += bed.loose[i] * A; tookT += bed.ltop[i] * A; tookS += (bed.lsand ? bed.lsand[i] : 0) * A; bed.loose[i] = 0; bed.ltop[i] = 0; if (bed.lsand) bed.lsand[i] = 0; bed.touch(i % bed.nx, (i / bed.nx) | 0); }
    let sum = 0; for (let i = 0; i < g.n; i++) sum += vol[i];
    if (Math.abs(sum - took) > 1e-9 * Math.max(1, took)) { const f = took / sum; for (let i = 0; i < g.n; i++) vol[i] *= f; }
    // (the top soil and sand shares too: wall cells' dirt was in took but in no column; checker, 6 Dec)
    let sT = 0, sS = 0; for (let i = 0; i < g.n; i++) { sT += top[i]; sS += sand[i]; }
    if (sT > 0) { const f = tookT / sT; for (let i = 0; i < g.n; i++) top[i] *= f; }
    if (sS > 0) { const f = tookS / sS; for (let i = 0; i < g.n; i++) sand[i] *= f; }
    this.truck = truck; this.g = g; this.vol = vol; this.top = top; this.sand = sand; this.left = took;
    this.defs = boxPlates(); this.plates = this.defs.map((d) => new Plate(d[4], d[5])); this.pose();
    this.box = { panels: () => this.plates, ang: 0, pos: [0, 0, 0], W: 2 * TRUCK.half };
    this.win = this.window(truck); this.gg = new GpuGrains(this.dev, g, this.box, this.win);
    this.gg.setMoisture(m); this.gg.land = this.game.landCap ?? GRAINTIP.land; this.gg.landAir = GRAINTIP.air; this.gg.landKeep = GRAINTIP.keep; this.gg.restHeavy = this.game.heavy ?? GRAINTIP.heavy;   // (landCap, not land: game.land is the merge function, read as the cap it put NaN on the chip and every landing limit was off; checker, 6 Dec)
    this.px = Float32Array.from(g.x.subarray(0, g.n)); this.py = Float32Array.from(g.y.subarray(0, g.n)); this.pz = Float32Array.from(g.z.subarray(0, g.n));
    this.slowT = new Float32Array(g.n); this.popLog = this.game.popLog ? [] : null; this.pops = 0; this.popsG = 0; this.fly = new Uint8Array(g.n); this.wasHeld = new Uint8Array(g.n); this.flyN = 0; this.flyBox = 0; this.flySteel = 0; this.flyUp = 0; this.pg = new Float32Array(g.n); this.age = 0; this.done = new Uint8Array(g.n); this.nDone = 0; this.winT = 0;
    this.steps = 0; this.readAt = 0; this.lastRead = 0; this.lastFresh = 0; this.inBox = took; this.dz0 = this.dx0 = 1e9; this.dz1 = this.dx1 = -1;
    return true;
  }
  // the ground under the tip: heights from the game every GRAINTIP.cell over a square round the box's tail
  window(truck) {
    const N = Math.round(GRAINTIP.window / GRAINTIP.cell) + 1, D = GRAINTIP.cell, c = truck.boxToWorld(TRUCK.tail - 2, 0, 0);
    const w = { x0: c[0] - (N - 1) * D / 2, z0: c[2] - (N - 1) * D / 2, D, NX: N, NZ: N, h: new Float32Array(N * N) };
    this.fill(w); w.h0 = w.h.slice(); return w;   // (h0: the ground before the tip)
  }
  fill(w) { for (let j = 0; j < w.NZ; j++) for (let i = 0; i < w.NX; i++) w.h[j * w.NX + i] = this.gAt(w.x0 + i * w.D, w.z0 + j * w.D); }
  // near the box's steel: in the box frame, round the box with a margin
  // the hooks a bucket's dump (js/graindump.js) changes: where a grain is against the steel, when the steel is back down,
  // where carry-back goes, the ground the chip sees, and a merge somewhere else than the ground
  where(x, y, z) {
    const [bx, by, bz] = this.truck.toBox(x, y, z), M = GRAINTIP.near;
    return { b: [bx, by, bz], held: bx > TRUCK.tail - 0.05 && bx < TRUCK.front + 0.05 && by > TRUCK.hinge[1] - 0.25 && by < 3 && Math.abs(bz) < TRUCK.half + 0.05,
      behind: bx < TRUCK.tail - 0.3, bySteel: bx > TRUCK.tail - M && by < 3.3 + M && Math.abs(bz) < TRUCK.half + M };
  }
  isDown() { const t = this.truck; return t.state !== 'tipping' && t.tip < 0.02; }
  carryBack(H, i, r) { this.truck.bed.deposit(H.b[0], H.b[2], this.vol[i], this.top[i], 1.5 * r, this.sand[i]); }
  lostAt() { const P = this.truck.boxToWorld(TRUCK.tail - 1, 0, 0); return [P[0], P[2]]; }
  tag() { const t = this.truck; return [t.state, +t.tip.toFixed(2)]; }
  gAt(x, z) { return this.game.groundAt(x, z); }
  into() { return false; }
  nearSteel(x, y, z) {
    const [bx, by, bz] = this.truck.toBox(x, y, z), M = GRAINTIP.near;
    return bx > TRUCK.tail - M && bx < TRUCK.front + M && by > TRUCK.hinge[1] - 0.5 && by < 3.3 && Math.abs(bz) < TRUCK.half + M;
  }
  // a frame (1/60 s of the game): first what the chip last read back (where the grains were), then the steel where the
  // truck is now and the chip's next step (at most 3 waiting: a slow chip slows the grains, never piles frames up)
  step() {
    if (!this.truck) return 0;
    const gg = this.gg; let merged = 0;
    this.age += 1 / 60;
    // the chip's read-backs stopped (its device lost, or a read that never came back): after 5 s every grain merges
    // where it was last seen, so the tip always ends and no dirt sits counted twice (checker, 6 Dec)
    // (real seconds since the last read-back, from this tip's start: in game time, and never reset between tips, a game
    // run faster than its chip tripped it, and once tripped every later bucket dump went straight back in; 6 Dec)
    const now = performance.now(); if (gg.fresh || !this.lastFresh) this.lastFresh = now;
    if (gg.fresh) merged = this.look(); else if (now - this.lastFresh > 5000) return this.flush();
    this.pose();
    if (!(gg.inflight >= 3)) { const rd = !gg.pending; gg.step(); this.steps++; if (rd) this.readAt = this.steps; }
    if (this.truck && this.nDone >= this.g.n) this.finish();
    return merged;
  }
  // the grains where the chip last read them back: which have come to rest, which merge
  // every grain still out merges now where it was last seen (in the box: into the box's dirt); the tip ends
  flush() {
    if (!this.truck) return 0;
    this.all = true; const merged = this.look(false); this.all = false;
    if (this.truck && this.nDone >= this.g.n) this.finish();
    return merged;
  }
  look(fresh = true) {
    const g = this.g, gg = this.gg, t = this.truck; if (fresh) gg.into(g);
    const ph = Math.max(1, this.readAt - this.lastRead) / 60; this.lastRead = this.readAt;   // chip seconds since the last read
    // (the time limit counts the chip's own steps: a game run faster than its chip (a slow phone, Watch demo at 4x, the
    // checks) gave the grains no time and forced them home still in the steel; a hard limit of 6 times that in game time)
    const lim = this.maxAge || GRAINTIP.maxAge, force = this.all || this.steps / 60 > lim || this.age > 6 * lim, down = this.isDown(), w = this.win;
    let merged = 0, inBox = 0;
    // where the live grains are (cells of GRAINTIP.lone): to tell a lone grain from one in a heap
    const L = GRAINTIP.lone, occ = new Map(), key = (a, b) => a * 65536 + b;
    for (let i = 0; i < g.n; i++) if (!this.done[i] && Number.isFinite(g.x[i] + g.z[i])) { const k = key(Math.floor(g.x[i] / L) + 32768, Math.floor(g.z[i] / L)); occ.set(k, (occ.get(k) || 0) + 1); }
    const alone = (x, z) => { const a = Math.floor(x / L) + 32768, b = Math.floor(z / L); let c = 0; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) c += occ.get(key(a + u, b + v)) || 0; return c <= 3; };   // (alone, or two or three together: each pair stood as a little cone; 6 Dec)
    for (let i = 0; i < g.n; i++) {
      if (this.done[i]) continue;
      const x = g.x[i], y = g.y[i], z = g.z[i], r = g.r[i];
      const sp = Math.hypot(x - this.px[i], y - this.py[i], z - this.pz[i]) / ph;
      // a pop: a grain that was lying still and then rose 5 cm or more by the next read (the owner, 6 Dec: "they pop out of
      // the pile like popcorn")
      const rose = this.slowT[i] > 0.2 && y - this.py[i] > 0.8 * r;   // (0.8 of its radius: ~5 cm for the computer's 6 cm grains; the phone's are 9 cm)
      const up = (y - this.py[i]) / ph;   // (tests: a grain thrown up out of the stream or the heap)
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.slowT[i] = sp < GRAINTIP.slow ? this.slowT[i] + ph : 0;
      const ok = Number.isFinite(x + y + z), off = !ok || x < w.x0 || z < w.z0 || x > w.x0 + (w.NX - 1) * w.D || z > w.z0 + (w.NZ - 1) * w.D;
      const H = ok ? this.where(x, y, z) : null, held = !!(H && H.held), [bx, by, bz] = H ? H.b : [0, 0, 0];
      const gh = ok ? this.gAt(x, z) : this.pg[i], gRose = gh - this.pg[i]; this.pg[i] = gh;
      if (up > 1.0 && !held && H && H.behind && !this.fly[i]) { this.fly[i] = 1; this.flyN++; if (this.wasHeld[i]) this.flyBox++; if (this.nearSteel(x, y, z)) this.flySteel++; this.flyUp = Math.max(this.flyUp, up); }
      this.wasHeld[i] = held ? 1 : 0;
      // (not by the steel: the box lifting its load, or the tail's top corner squeezing grains against the ground at full
      // tip: on the phone all its 8 pops were there, 0.1-0.2 m past the tail at 3.3-3.4 m up the box)
      const bySteel = !!(H && H.bySteel);
      if (rose && !held && !bySteel && !this.nearSteel(x, y, z)) { this.pops++; if (gRose > 0.03) this.popsG++; if (this.popLog && this.popLog.length < 40) this.popLog.push([+this.age.toFixed(1), ...this.tag(), +bx.toFixed(2), +by.toFixed(2), +bz.toFixed(2), +(y - gh).toFixed(2), +(y - this.py[i]).toFixed(2), +gRose.toFixed(2)]); }   // (not the box lifting its load)
      if (held && !down && !force) { inBox += this.vol[i]; continue; }
      if (held) {   // the box back down (or the minute up) with it still in: carry-back, into the box's own dirt
        this.carryBack(H, i, r);
        this.gone(i); merged++; continue;
      }
      if (!off && !force) {
        if (this.slowT[i] < GRAINTIP.restS || this.nearSteel(x, y, z)) continue;
        const above = y - r - this.gAt(x, z);
        // on the ground: half a second still; on other grains (a heap): three times as long, so a heap goes in at once
        if (above > 0.3 * r && this.slowT[i] < (this.heapK ? this.heapK * (1 + (Math.imul(i + 1, 2654435761) >>> 0) / 2147483648) : 3) * GRAINTIP.restS) continue;   // (heapK: the dig's, js/graindig.js: each piece in its own time, one to three times that, not all in one frame)
      }
      // merge: its dirt into the ground grid under it (a broken one, at the box's tail), off the chip
      if (ok && this.into(i, x, y, z, r)) { this.gone(i); merged++; continue; }   // (a bucket's dump: into a truck's box)
      const at = ok ? [x, z] : this.lostAt();
      const lone = ok && !off && alone(x, z) && this.gAt(x, z) - this.h0At(x, z) < GRAINTIP.bare;
      // a lone grain lies as the clod it is where it stopped; its dirt joins the heap's nearest edge (spread thin where it
      // lay, each left a stain of loose dirt half a metre wide, a ring of them round the heap like splashed sauce:
      // the owner, 6 Dec). About a litre each; the books stay exact.
      const edge = lone ? this.heapEdge(x, z) : null, dep = edge || at;
      this.game.land(dep[0], dep[1], this.vol[i], this.top[i], this.sand[i], lone && !edge ? GRAINTIP.spread : GRAINTIP.merge * r, lone ? 1.25 * r : 0, lone ? [x, z] : null);   // (merge: 1.5 r made a heap of little cones, "an ant hill"; 6 Dec)
      this.dirty(dep[0], dep[1], GRAINTIP.merge * r + 0.1);
      if (ok && this.game.leave) this.game.leave(this, i, x, y, z);   // (the dig's: the piece stays drawn where it lies, js/main.js leaveLump)
      this.gone(i); merged++;
    }
    // grains the merges just buried, or touching it within half a radius (a merged grain's dirt spreads under its neighbours): they merge
    // now too, still or moving. Left, the chip's ground rose under them at its next update and threw them up out of the
    // pile, ~4,900 of a 12,500-grain tip at up to 15 m/s ("they pop out of the pile like popcorn": the owner, 6 Dec). Merging
    // them also brought the heap to a real shape (across / high 7 before, 3.3 after; real tips 2.5 to 4)
    for (let i = 0; i < g.n; i++) {
      if (this.done[i] || (!(this.slowT[i] > 0) && !this.game.buryAll)) continue;
      const x = g.x[i], y = g.y[i], z = g.z[i], r = g.r[i];
      if (!Number.isFinite(x + y + z)) continue;
      const gh = this.gAt(x, z), gain = gh - this.h0At(x, z);
      if (y - r > gh + (this.game.buryM || 0) * r || gain < 0.005 || this.nearSteel(x, y, z)) continue;   // (on the bare ground nothing buries it)
      if (this.into(i, x, y, z, r)) { this.gone(i); merged++; continue; }
      const lone = alone(x, z) && gain < GRAINTIP.bare, edge = lone ? this.heapEdge(x, z) : null, dep = edge || [x, z];
      this.game.land(dep[0], dep[1], this.vol[i], this.top[i], this.sand[i], lone && !edge ? GRAINTIP.spread : GRAINTIP.merge * r, lone ? 1.25 * r : 0, lone ? [x, z] : null);
      this.dirty(dep[0], dep[1], GRAINTIP.merge * r + 0.1); this.gone(i); merged++;
    }
    this.inBox = inBox;
    // the ground window follows the dirt merged into it (the rows it touched, 4 times a second)
    this.winT += ph; if (this.dz1 >= this.dz0 && this.winT > 0.25) { this.winT = 0; this.refill(); }
    return merged;
  }
  // the nearest spot within 3 m where the tip has raised the ground (the heap), or null
  heapEdge(x, z) {
    const w = this.win, ci = Math.round((x - w.x0) / w.D), cj = Math.round((z - w.z0) / w.D), M = Math.round(3 / w.D);
    let best = Infinity, bi = -1, bj = -1;
    for (let dj = -M; dj <= M; dj++) for (let di = -M; di <= M; di++) {
      const d2 = di * di + dj * dj; if (d2 >= best || d2 > M * M) continue;
      const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= w.NX || j >= w.NZ) continue;
      const k = j * w.NX + i; if (w.h[k] - w.h0[k] >= GRAINTIP.bare) { best = d2; bi = i; bj = j; }
    }
    return bi < 0 ? null : [w.x0 + bi * w.D, w.z0 + bj * w.D];
  }
  h0At(x, z) { const w = this.win, i = Math.max(0, Math.min(w.NX - 1, Math.round((x - w.x0) / w.D))), j = Math.max(0, Math.min(w.NZ - 1, Math.round((z - w.z0) / w.D))); return w.h0[j * w.NX + i]; }
  gone(i) { this.left -= this.vol[i]; this.done[i] = 1; this.nDone++; this.gg.park(i); }
  dirty(x, z, m) { const w = this.win; this.dz0 = Math.min(this.dz0, Math.max(0, Math.floor((z - m - w.z0) / w.D))); this.dz1 = Math.max(this.dz1, Math.min(w.NZ - 1, Math.ceil((z + m - w.z0) / w.D))); this.dx0 = Math.min(this.dx0, Math.max(0, Math.floor((x - m - w.x0) / w.D))); this.dx1 = Math.max(this.dx1, Math.min(w.NX - 1, Math.ceil((x + m - w.x0) / w.D))); }
  refill() {
    const w = this.win;
    for (let j = this.dz0; j <= this.dz1; j++) for (let i = this.dx0; i <= this.dx1; i++) w.h[j * w.NX + i] = this.gAt(w.x0 + i * w.D, w.z0 + j * w.D);
    this.gg.ground(w, this.dz0, this.dz1);
    this.dz0 = this.dx0 = 1e9; this.dz1 = this.dx1 = -1;
  }
  finish() { if (this.gg) this.gg.destroy(); this.gg = null; this.truck = null; this.g = null; this.left = 0; this.inBox = 0; }
  // the loose m3 of this truck's load still in its box as grains (its loadLoose adds it)
  boxLoad(t) { return t === this.truck ? this.inBox : 0; }
}
