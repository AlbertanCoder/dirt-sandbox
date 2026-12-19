// The ground of the small dirt yard (ground/index.html). the owner, 15 Dec: "steer clear of the ball exercises ... the ground itself".
// Ground at rest is a grid of heights. It never slides or flows as a sheet: everything that MOVES is real lumps, worked out one
// by one on the graphics chip (ballgpu.js, the grip the owner approved). Each lump and each square knows its soil (soils.js).
//   cut     where the teeth and the open mouth go through the ground, the grid drops to the cut and that dirt becomes lumps in place
//   press   where the bucket's back or belly is pushed in, the ground packs down a little and the rest is squeezed out as lumps
//   let go  loose dirt left standing steeper than it can hold comes off as lumps and tumbles; a firm face too high or too steep cracks along its top, then lets go a wedge (walls.js)
//   settle  lumps that have come to rest turn back into ground, where they lie
//   pack    tracks squeeze loose dirt down and make the ground under them hard; what was squeezed in comes back out when it is dug up
// Every move is booked, soil by soil, so dirt is never made, lost or turned into another kind (books()). No drawing and no browser in here, so node can run it.
import { SOILS, YARDS, soilsIn, soilsAt, SKY } from './soils.js?b=27ede1ba89';
import { WALLS } from './walls.js?b=27ede1ba89';
import { SLABS } from './slabs.js?b=27ede1ba89';
import { Rocks } from './rocks.js?b=27ede1ba89';
export const BOTTOM = -3.2, KINDS = SOILS.length;   // (how deep it can be dug)
export const DEEP = 0.035, SKIN = 0.05;   // (how fast the ground gets damper with depth, and how thick the skin that dries is, m)
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]], K = KINDS;

export class Ground {
  constructor({ n = 256, dx = 0.08, R = 0.04, cap = 16000, seed = 11, yard = 'dirt', wet = 1 } = {}) {
    Object.assign(this, { n, dx, R, cap, A: dx * dx, x0: -(n - 1) * dx / 2, HEAD: 1 << 15 }); this.half = -this.x0 - 3 * dx;
    this.vb = 4 / 3 * Math.PI * R ** 3 / 0.58; this.kg = this.vb * 1600; this.wet = wet; this.fast = 1;   // (the room one lump takes in a heap, m3; its weight at 1,600 kg a loose m3, and soil by soil)
    const N = this.N = n * n, F = () => new Float32Array(N), D = (k = 1) => new Float64Array(k * N);
    this.firm = D(); this.loose = D(); this.ow = D();                     // firm ground's height; loose dirt on it (m); owed: dug, still to become lumps (loose m3)
    this.lk = D(K); this.owk = D(K); this.hid = D(K);                     // the same soil by soil; hid: squeezed into the square by packing (m of firm ground)
    this.fl = D(); this.fk = D(K); this.fc = F(); this.doomed = new Uint8Array(N); this.rolled = new Int32Array(N); this.goal = F();   // fill: loose dirt packed until it is firm ground again: how thick, m, soil by soil (m of firm ground), packed to, % (walls.js)
    this.lw = D(); this.fd = D(); this.oww = D(); this.ls = F(); this.ru = F(); this.wl = new Float64Array(cap); this.lev = new Uint8Array(cap); this.T = soilsAt(); this.kgT = this.T.map((t) => t.map((s) => this.vb * s.loose)); this.same = false; this.isRock = new Uint16Array(cap); this.rocky = false; this.rocks = null; this.steel = false;   // (water: see below. isRock: a lump that is part of a rock, its number + 1; rocky: are there any, rocks.js)
    this.phys = F(); this.up = F(); this.cover = F(); this.pack = F(); this.dent = F(); this.hard = F(); this.tread = F(); this.way = F(); this.rag = F(); this.crack = F(); this.swell = F(); this.mark = F(); this.snap = new Uint8Array(N); this.snapK = new Int32Array(N); this.sat = []; this.tk = SOILS.map(F); this.hot = new Uint8Array(N); this.soft = new Uint8Array(N); this.drop = new Uint8Array(N); this.broke = new Int32Array(N);
    this.face = new Float32Array(8 * N); this.faceOn = new Uint8Array(N);   // the last lump to settle on each square, drawn just as it lay: x, y under the top, z, number, turn
    this.f = new Float32Array(8 * cap); this.on = new Uint8Array(cap); this.kind = new Uint8Array(cap); this.born = new Int32Array(cap); this.birth = new Int32Array(cap); this.crust = new Float32Array(cap); this.clod = new Int32Array(cap); this.tied = new Uint8Array(cap); this.rowK = new Int32Array(cap).fill(-1); this.twice = 0; this.rowN = new Int32Array(cap); this.top = new Float32Array(cap); this.low = new Float32Array(cap); this.cutK = -99; this.at0 = [0, 0, 0]; this.topOf = new Int32Array(cap).fill(-1); this.under = new Uint8Array(N); this.lost = new Set(); this.rest = new Uint16Array(cap); this.anc = new Float32Array(4 * cap); this.rows = new Float32Array(8 * cap); this.next = new Int32Array(cap); this.head = new Int32Array(this.HEAD); this.seed0 = seed; this.reset(yard);
  }
  kgOf(i) { if (this.isRock[i]) { const o = this.rocks.list[this.isRock[i] - 1]; return this.rocks.kg(o) / o.lumps.length; } return this.kgT[this.same ? 2 * this.wet : this.lev[i]][this.kind[i]]; }   // (what a lump weighs)
  rnd() { this.s = (this.s * 16807) % 2147483647; return this.s / 2147483647; }
  reset(yard = this.yard) {
    this.yard = yard; let d = 0; this.layers = YARDS[yard].layers.map(([k, t]) => { const l = [k, d, d + t]; d += t; return l; });
    const { n, N } = this; this.S = soilsIn(this.wet); [this.eq, this.deep] = this.S[this.layers[0][0]].dries ? SKY[this.wet] : [this.wet, this.wet]; this.dried = 0; this.dver = 0; this.wp = null; this.kgs = this.S.map((s) => this.vb * s.loose); this.s = this.seed0; for (const a of [this.fl, this.fk, this.fc, this.doomed, this.goal, this.lw, this.fd, this.oww, this.ls, this.wl, this.lev, this.firm, this.loose, this.ow, this.lk, this.owk, this.hid, this.phys, this.up, this.pack, this.dent, this.hard, this.tread, this.mark, this.crack, this.hot, this.soft, this.drop, this.broke, this.faceOn, this.on, this.f]) a.fill(0);
    for (let i = 0; i < N; i++) { const u = this.ru[i] = this.rnd(); this.S.forEach((s, k) => { this.tk[k][i] = Math.tan((s.rest[0] + (s.rest[1] - s.rest[0]) * u) * Math.PI / 180); }); this.rag[i] = this.rnd(); } this.cover.fill(-99);
    {   // how ragged each spot is, 0 to 1: patches of 20 to 30 cm, not single squares (those made saw teeth along every cut)
      const b = this.rag.slice(), w = new Float32Array(N), p = 2; for (let i = 0; i < N; i++) { let s = 0; for (let q = -p; q <= p; q++) s += b[((i / n) | 0) * n + (i % n + q + n) % n]; w[i] = s; }
      for (let i = 0; i < N; i++) { let s = 0; for (let q = -p; q <= p; q++) s += w[(((i / n) | 0) + q + n) % n * n + i % n]; b[i] = s; } const a = b.slice().sort(), lo = a[Math.floor(N * 0.03)], hi = a[Math.floor(N * 0.97)]; for (let i = 0; i < N; i++) this.rag[i] = Math.max(0, Math.min(1, (b[i] - lo) / (hi - lo)));
    }
    for (let i = 0; i < this.cap; i++) { this.f[8 * i + 1] = -500; this.f[8 * i + 3] = -3; } this.free = []; for (let i = this.cap - 1; i >= 0; i--) this.free.push(i);
    this.live = 0; this.liveK = SOILS.map(() => 0); this.queue = []; this.owed = new Set(); this.slabs = []; this.blocks = []; this.falling = []; this.crumbs = []; this.walls = new Map(); this.age = 0; this.old = -1; this.part = 0.25; this.was = 0; this.need = -1000; this.pileK = -1; this.awake = this.load = 0; this.lost.clear(); this.next1 = 0; this.k = 0; this.nr = 0; this.anc.fill(-1); this.ver = (this.ver || 0) + 1; this.toil = 0; this.stock = 0; this.went = 0; this.swell.fill(0); this.caved = 0; this.fallen = 0; this.rolled.fill(-1000); this.mach = null; this.snap.fill(1); this.sat.length = 0; this.epoch = (this.epoch || 0) + 1; this.hash(); this.isRock.fill(0); this.rocks = this.rocky ? new Rocks(this) : null;
  }
  ix(x) { return Math.max(1, Math.min(this.n - 2, Math.round((x - this.x0) / this.dx))); }
  at(x, z) { return this.ix(z) * this.n + this.ix(x); }
  wx(i) { return this.x0 + (i % this.n) * this.dx; }
  wz(i) { return this.x0 + ((i / this.n) | 0) * this.dx; }
  h(i) { return this.firm[i] + this.fl[i] + this.loose[i]; }
  edge(i) { const gx = i % this.n, gz = (i / this.n) | 0; return gx < 2 || gz < 2 || gx > this.n - 3 || gz > this.n - 3; }
  heightAt(x, z) { const n = this.n, fx = Math.max(0, Math.min(n - 1.001, (x - this.x0) / this.dx)), fz = Math.max(0, Math.min(n - 1.001, (z - this.x0) / this.dx)), a = Math.floor(fx), b = Math.floor(fz), t = fx - a, u = fz - b, i = b * n + a; return (this.h(i) * (1 - t) + this.h(i + 1) * t) * (1 - u) + (this.h(i + n) * (1 - t) + this.h(i + n + 1) * t) * u; }
  wake(i) { const n = this.n, w = (j) => { if (j > 0 && j < this.N && !this.hot[j]) { this.hot[j] = 1; this.queue.push(j); } }; for (const [a, b] of NB) { w(i + 2 * (a + b * n)); w(i + 4 * (a + b * n)); } for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const j = i + a + b * n; if (!this.hot[j]) { this.hot[j] = 1; this.queue.push(j); } } this.ver++; }
  // ---- the soils
  kindAt(y) { for (const [k, , b] of this.layers) if (-y < b - 1e-9) return k; return this.layers[this.layers.length - 1][0]; }   // (the firm ground just under this height)
  main(i) { if (this.loose[i] < 1e-9 && this.fl[i] > 1e-6) return this.mainF(i); let b = 0, m = -1; for (let k = 0; k < K; k++) if (this.lk[i * K + k] > m) { m = this.lk[i * K + k]; b = k; } return b; }
  tanAt(i) { const L = this.loose[i]; if (L < 1e-6 && this.fl[i] > 1e-6) return this.rests(this.lv(this.damp(i)), this.mainF(i), i); if (L < 1e-6) return this.rests(this.lv(this.fl[i] > 1e-6 ? this.ls[i] : this.skinF(i)), this.kindAt(this.firm[i]), i); let t = 0; const l = this.lv(this.damp(i)); for (let k = 0; k < K; k++) if (this.lk[i * K + k] > 0) t += this.lk[i * K + k] * this.rests(l, k, i); return t / L; }
  rests(l, k, i) { const r = this.T[l][k].rest; return Math.tan((r[0] + (r[1] - r[0]) * this.ru[i]) * Math.PI / 180); }   // (the slope soil k holds there, rise over run)
  firmness(i) { const L = this.loose[i]; return L < 1e-4 ? (this.fl[i] > 1e-6 ? Math.max(0, (this.fc[i] - 80) / 20) : this.hard[i]) : Math.min(1, this.pack[i] / (this.S[this.main(i)].pack * (L + this.pack[i]))); }   // (how hard traffic has packed it, 0 to 1)
  // loose dirt put on a square (m thick, of one kind): for the checks, and what tracks squeeze out
  lay(i, t, k, w = this.deep) { this.loose[i] += t; this.lk[i * K + k] += t; this.lw[i] += w * t / this.S[k].swell; if (t > 0.01 || this.loose[i] < 2 * t) this.ls[i] = w; this.wake(i); }
  // ---- WATER. Every bit of dirt carries its own: an amount is dampness (0 dry, 1 damp, 2 wet) times how much dirt, as firm ground. Firm ground is as damp as its
  // depth says (nat), less what its skin has dried out (fd, m). Loose dirt and what is packed in have lw (m) between them, and the top lump's own dampness is what
  // shows (ls); dirt still owed has oww (m3), a lump wl (its dampness). When dirt moves, its water goes with it. The only way out is drying, and that is counted
  nat(y) { return y >= 0 ? this.eq : this.deep - (this.deep - this.eq) * Math.exp(y / DEEP); }
  sumN(y) { return y >= 0 ? this.eq * y : this.deep * y - (this.deep - this.eq) * DEEP * (Math.exp(y / DEEP) - 1); }   // (all of it from the top down to y)
  skinF(i) { return Math.max(0, this.nat(this.firm[i]) - this.fd[i] / SKIN); }
  mass(i) { let m = 0; for (let k = 0, o = i * K; k < K; k++, o++) m += this.lk[o] / this.S[k].swell + this.hid[o] + this.fk[o]; return m; }
  damp(i) { const m = this.mass(i); return m > 1e-9 ? Math.max(0, Math.min(2, this.lw[i] / m)) : this.deep; }
  shows(i) { return this.loose[i] > 0.01 || this.fl[i] > 1e-6 ? this.ls[i] : this.skinF(i); }   // (how damp what you see there is)
  lv(w) { return this.same ? 2 * this.wet : Math.max(0, Math.min(4, Math.round(2 * w))); }   // (same: the dozer, whose push the owner approved as it was: the weather's own soils all through, and the dampness only to look at)
  pour(i, j, m) { const n = this.mass(i), q = m > 1e-12 ? this.lw[i] * (1 - n / m) : 0; this.lw[i] -= q; if (j >= 0) this.lw[j] += q; return q; }   // (dirt has left square i, which held m before: its water goes to square j, or is given back)
  firmW(i, F, G) { const d = F - G, q = this.fd[i] * Math.min(1, d / SKIN); this.fd[i] -= q; return this.sumN(F) - this.sumN(G) - q; }   // (firm ground from F down to G is leaving: the water in it)
  water() { let v = 0; for (let i = 0; i < this.N; i++) v += (this.sumN(this.firm[i]) - this.fd[i] + this.lw[i]) * this.A + this.oww[i]; for (let i = 0; i < this.cap; i++) if (this.on[i] && !this.isRock[i]) v += this.wl[i] * this.vb / this.S[this.kind[i]].swell; if (this.blocks) v += this.blockWater(); return this.rocks ? v - this.rocks.wet() : v; }   // (with what has dried, this may never change)
  // the skin dries towards what the weather keeps it at, a 64th of the yard at each step; loose dirt draws a little back up from under it. Lumps dry too, unless others lie on them
  drying() {
    const t = 64 * this.fast / 60, a = this.k % 64, { eq, A, N } = this; if (this.deep <= eq) return; let some = false;
    for (let i = a; i < N; i += 64) {
      if (this.loose[i] > 0.01 || this.fl[i] > 1e-6) { const m = this.mass(i), s = this.T[2][this.main(i)].dries; if (!s || m < 1e-6) continue; const w = this.ls[i], l0 = this.lv(this.lw[i] / m); let d = Math.max(0, w - eq) * (1 - Math.exp(-t / s)); const q = Math.max(0, Math.min(d * Math.min(m, 0.8 * SKIN), this.lw[i] - eq * m)); this.lw[i] -= q; this.dried += q * A; this.ls[i] = w - d + (this.lw[i] / m - w + d) * Math.min(1, t / 600); if (Math.abs(this.ls[i] - w) > 2e-3) some = true; if (this.lv(this.lw[i] / m) !== l0 && !this.edge(i)) this.wake(i); continue; }   // (as it dries it may no longer hold its slope)
      const F = this.firm[i]; if (F > -1e-4) continue; const w = this.skinF(i), s = this.T[2][this.kindAt(F)].dries; if (!s || w <= eq + 2e-3) continue; const q = (w - eq) * (1 - Math.exp(-t / s)) * SKIN; this.fd[i] += q; this.dried += q * A; some = true;
    }
    if (a === 0) for (let i = 0; i < this.cap; i++) if (this.on[i] && !this.isRock[i]) { const w = this.wl[i], s = this.T[2][this.kind[i]].dries; if (!s || w <= eq || this.f[8 * i + 1] < this.cover[this.at(this.f[8 * i], this.f[8 * i + 2])] - 1.5 * this.R) continue; const q = (w - eq) * (1 - Math.exp(-t / s)); this.wl[i] -= q; this.dried += q * this.vb / this.S[this.kind[i]].swell; some = true; }
    if (some) this.dirty = true; if (a === 0 && this.dirty) { this.dver++; this.dirty = false; }
  }
  // all the dirt there is, as firm ground (m3), soil by soil: none of these may ever change
  books() {
    const v = SOILS.map(() => 0), { firm, lk, hid, owk } = this, L = this.layers;
    for (let i = 0; i < this.N; i++) { const F = firm[i]; for (const [k, a, b] of L) v[k] += Math.max(Math.min(F, -a), -b); for (let k = 0; k < K; k++) { const o = i * K + k; v[k] += lk[o] / this.S[k].swell + hid[o] + this.fk[o] + owk[o] / this.A / this.S[k].swell; } }
    if (this.rocks) this.rocks.less(v); if (this.blocks) this.inBlocks(v); return v.map((q, k) => q * this.A + this.liveK[k] * this.vb / this.S[k].swell);
  }
  dug() { let v = 0; for (let i = 0; i < this.N; i++) if (this.firm[i] < 0) v -= this.firm[i]; return v * this.A; }

  // ---- kept between visits: every square that isn't as it was made. Lumps still moving, and dirt still owed, are laid where they are
  keep() {
    const { N, A, vb } = this, W = 8 + 2 * K + 8, more = new Map(), top = new Map(), wet = new Map(), add = (o, v) => more.set(o, (more.get(o) || 0) + v), set = new Set(); for (let i = 0; i < this.cap; i++) if (this.on[i] && !this.isRock[i]) { const c = this.at(this.f[8 * i], this.f[8 * i + 2]); add(c * K + this.kind[i], vb / A); wet.set(c, (wet.get(c) || 0) + this.wl[i] * vb / this.S[this.kind[i]].swell / A); set.add(c); if (!top.has(c) || this.f[8 * i + 1] > this.f[8 * top.get(c) + 1]) top.set(c, i); }
    for (const i of this.owed) { for (let k = 0; k < K; k++) if (this.owk[i * K + k]) add(i * K + k, this.owk[i * K + k] / A); set.add(i); } for (let i = 0; i < N; i++) { let u = this.firm[i] !== 0 || this.loose[i] > 0 || this.fl[i] > 0 || this.tread[i] > 0 || this.hard[i] > 0 || this.dent[i] > 0; for (let k = 0; k < K && !u; k++) u = this.hid[i * K + k] !== 0; if (u) set.add(i); }
    const cells = new Uint32Array([...set].sort((a, b) => a - b)), v = new Float64Array(W * cells.length); cells.forEach((i, m) => { const o = m * W; v.set([this.firm[i], this.pack[i], this.dent[i], this.hard[i], this.tread[i], this.way[i], this.faceOn[i], this.mark[i]], o); for (let k = 0; k < K; k++) { v[o + 8 + k] = this.lk[i * K + k] + (more.get(i * K + k) || 0); v[o + 8 + K + k] = this.hid[i * K + k]; } v.set(this.face.subarray(8 * i, 8 * i + 8), o + 8 + 2 * K);
      if (top.has(i)) { const l = top.get(i), a = 8 * l, f = this.f; v[o + 6] = 1; v.set([f[a], -0.3 * this.R, f[a + 2], l + this.kind[l] / 16, f[a + 4], f[a + 5], f[a + 6], f[a + 7]], o + 8 + 2 * K); } });   // (drawn as that lump, not as bare ground)
    const w = new Float64Array(3 * cells.length); cells.forEach((i, m) => w.set([this.lw[i] + this.oww[i] / A + (wet.get(i) || 0), this.fd[i], top.has(i) ? this.wl[top.get(i)] : this.ls[i]], 3 * m));
    const V = 3 + K, p = new Float64Array(V * cells.length); cells.forEach((i, m) => { p.set([this.fl[i], this.fc[i], this.walls.has(i) ? this.age - this.walls.get(i) : -1], V * m); p.set(this.fk.subarray(i * K, i * K + K), V * m + 3); });   // (packed fill, and how long an edge has stood)
    return { n: this.n, K, cells, v, w, p, wet: this.wet, sky: [this.eq, this.deep], rocks: this.rocks && this.rocks.keep() };
  }
  back(r) {
    if (!r || r.n !== this.n || r.K > K) return false; const O = r.K, W = 8 + 2 * O + 8;   // (kept when there were fewer soils: the same ones, in the same order)
    r.cells.forEach((i, m) => { const v = r.v.subarray(m * W, m * W + W); this.firm[i] = v[0]; this.pack[i] = v[1]; this.dent[i] = v[2]; this.hard[i] = v[3]; this.tread[i] = v[4]; this.way[i] = v[5]; this.faceOn[i] = v[6]; this.mark[i] = v[7]; let L = 0; for (let k = 0; k < O; k++) { L += this.lk[i * K + k] = v[8 + k]; this.hid[i * K + k] = v[8 + O + k]; } this.loose[i] = L; this.face.set(v.subarray(8 + 2 * O), 8 * i); if (L > 0.03 && !this.faceOn[i]) { const q = [0, 0, 0, 0].map(() => this.rnd() * 2 - 1), l = Math.hypot(...q) || 1; this.faceOn[i] = 1; this.face.set([this.wx(i), -0.3 * this.R, this.wz(i), (i % this.cap) + this.main(i) / 16, ...q.map((c) => c / l)], 8 * i); } const h = this.h(i); this.phys[i] = h - Math.min(L, 0.35 * this.R); if (L > 0.02 || this.firm[i] < -0.1) this.soft[i] = 1; });
    // its water as it was; under another weather, or kept before there was any: as that weather leaves it, dried on top
    const own = r.w && r.wet === this.wet && r.sky && r.sky[0] === this.eq && r.sky[1] === this.deep; r.cells.forEach((i, m) => { if (own) { this.lw[i] = r.w[3 * m]; this.fd[i] = r.w[3 * m + 1]; this.ls[i] = r.w[3 * m + 2]; } else { this.lw[i] = this.deep * this.mass(i); this.ls[i] = this.eq; this.fd[i] = (this.nat(this.firm[i]) - this.eq) * SKIN; } });
    if (r.p) r.cells.forEach((i, m) => { const V = 3 + O, o = V * m; this.fl[i] = r.p[o]; this.fc[i] = r.p[o + 1]; if (r.p[o + 2] >= 0) this.walls.set(i, this.age - r.p[o + 2]); for (let k = 0; k < O; k++) this.fk[i * K + k] = r.p[o + 3 + k]; if (!own) { this.lw[i] = this.deep * this.mass(i); this.ls[i] = this.eq; } this.phys[i] += this.fl[i]; });
    if (this.rocks) this.rocks.back(r.rocks); for (const i of r.cells) if (!this.edge(i)) this.wake(i); this.ver++; return true;
  }

  // ---- lumps on the chip
  hash() { const { head, next, f } = this; head.fill(-1); this.cover.fill(-99); for (let i = 0; i < this.cap; i++) if (this.on[i]) this.link(i, head, next, f); }
  key(a, b, c) { return (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (this.HEAD - 1); }
  link(i) { const f = this.f, s = 2 * this.R, x = f[8 * i], y = f[8 * i + 1], z = f[8 * i + 2], k = this.key(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s)); this.next[i] = this.head[k]; this.head[k] = i; const c = this.at(x, z); if (y > this.cover[c] && y < this.h(c) + (this.heap || 0.6)) this.cover[c] = y; }
  clear(x, y, z, gap = 0.92) { const s = 2 * this.R, m = (s * gap) ** 2, a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s), f = this.f; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (let o = this.head[this.key(a + i, b + j, c + k)]; o >= 0; o = this.next[o]) { const p = 8 * o, X = f[p] - x, Y = f[p + 1] - y, Z = f[p + 2] - z; if (X * X + Y * Y + Z * Z < m) return false; } return true; }
  born1(x, y, z, k, q = null, clod = 0) {
    const i = this.free.pop(), a = 8 * i; if (!q) { q = [0, 0, 0, 0].map(() => this.rnd() * 2 - 1); const l = Math.hypot(...q) || 1; q = q.map((v) => v / l); if (q[3] < 0) q = q.map((v) => -v); }
    this.f.set([x, y, z, 0, ...q], a); this.wl[i] = this.wp ?? this.deep; this.wp = null; const l = this.lev[i] = this.lv(this.wl[i]); this.on[i] = 1; this.kind[i] = k; this.born[i] = this.birth[i] = this.k; this.crust[i] = 0; this.rest[i] = 0; this.live++; this.liveK[k]++; this.clod[i] = clod; this.tied[i] = clod ? 1 : 0; this.rows.set([x, y, z, i + 0.5 + (k + K * l) / 64, ...(clod ? q.map((v) => v * (1 + clod)) : q)], 8 * this.nr++); this.link(i); return i;
  }
  // firm ground breaking up where it is: the room [square, from, to] of each column is packed with lumps, and these shared out among clods about as big as that soil breaks into.
  // (a column's fourth number says how near the crack it is, 0 to 1: the pieces are smaller there, and more of it is fines.)
  // flat over 1: plates, that many times as wide as thick, lying across over.
  // What finds no room, and the fines, are still owed and come out loose (fill)
  breakUp(cols, solid, flat = 1, over = [0, 1, 0], tilt = 0) {
    if (!cols.length) return 0; const R = this.R, at = new Map(), back = Math.max(0.05, ...cols.map((c) => c[3] || 0)), a = this.rnd() * 6.283, ca = Math.cos(a), sa = Math.sin(a), s = 1.96 * R; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9, v = 0;
    for (const [i, lo, hi, u = 0] of cols) { at.set(i, [lo, hi, Math.max(0, u) / back]); const x = this.wx(i), z = this.wz(i); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); y0 = Math.min(y0, lo); y1 = Math.max(y1, hi); v += Math.max(0, hi - lo) * this.A; } if (v < 4 * this.vb) return 0;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, far = Math.hypot(x1 - x0, z1 - z0) / 2 + s, L = [], ct = Math.cos(tilt), st = Math.sin(tilt), lean = tilt ? Math.ceil(far * Math.abs(st) / (s * 0.8165)) : 0, n = Math.ceil((far + (y1 - y0) * Math.abs(st)) / s) + 1, up = Math.ceil((y1 - y0) / (s * 0.8165));   // (tilt: the rows they are packed in lie aslant, or a whole wall of them looks like brickwork)
    for (let c = -lean; c <= up + lean; c++) for (let b = -n - 2; b <= n + 2; b++) for (let q = -n - 1; q <= n + 1; q++) { const py = c * s * 0.8165, qx = s * (q + 0.5 * ((b + c) & 1)), px = qx * ct - py * st, pz = s * (0.866 * b + 0.2887 * (c & 1)), x = cx + px * ca - pz * sa, z = cz + px * sa + pz * ca, y = y0 + R + qx * st + py * ct, i = this.at(x, z), r = at.get(i); if (!r || y < r[0] + R || y > r[1] - 0.4 * R) continue;
      let wall = false; for (const [e, g] of [[R, 0], [-R, 0], [0, R], [0, -R]]) if (this.h(this.at(x + e, z + g)) > y) { wall = true; break; } if (!wall) L.push([x, y, z, i, r[2]]); }
    if (!L.length) return 0; const k0 = this.kindAt(y1 - 0.6 * (y1 - y0)), [size, fines] = this.T[this.lv(this.nat(y1 - 0.6 * (y1 - y0)))][k0].clods, seeds = [], m = Math.max(1, Math.round(L.length / size)); for (let q = 0; q < m; q++) { let p; do p = L[Math.floor(this.rnd() * L.length)]; while (this.rnd() > 0.2 + 0.8 * p[4] ** 3); let t = [0, 0, 0, 0].map(() => this.rnd() * 2 - 1); const l = Math.hypot(...t) || 1; t = t.map((w) => w / (t[3] < 0 ? -l : l)); seeds.push([p[0], p[1], p[2], this.rnd() < fines * (0.6 + 0.8 * p[4]) ? 0 : (this.clods = (this.clods || 0) % 60000 + 1), t, 0.75 + 0.5 * this.rnd()]); }
    let got = 0; for (const [x, y, z, i] of L) { if (this.free.length < 400 || this.nr > this.cap - 1200) break; let o = null, best = 1e9; for (const q of seeds) { const a = q[0] - x, b = q[1] - y, c = q[2] - z, d = (a * a + b * b + c * c + (flat * flat - 1) * (a * over[0] + b * over[1] + c * over[2]) ** 2) * q[5]; if (d < best) { best = d; o = q; } }
      let c = i; if (this.ow[c] < this.vb) { c = -1; for (const [p, q] of NB) { const j = i + p + q * this.n; if (this.ow[j] >= this.vb && (c < 0 || this.ow[j] > this.ow[c])) c = j; } if (c < 0) continue; } if (!this.clear(x, y, z) || solid(x, y, z)) continue; const k = this.pay(c, this.kindAt(Math.min(-1e-6, y))); const j = this.born1(x, y, z, k, o[3] && this.S[k].glue > 0 ? o[4] : null, this.S[k].glue > 0 ? o[3] : 0); this.crust[j] = Math.max(0, Math.min(1, 1 - (at.get(i)[1] - y - R) / (2 * R))); got++; }   // (crust: how near the top of the firm ground each lump lay, for the drawing only)
    return got;
  }
  // the pieces the clods are in now, biggest first (how many lumps): lumps of one clod still glued and close by are one piece
  pieces() { const f = this.f, to = new Int32Array(this.cap).map((_, i) => i), root = (i) => { while (to[i] !== i) i = to[i] = to[to[i]]; return i; }, s = 2 * this.R, m = (2.45 * this.R) ** 2, n = new Map(); this.hash(); for (let i = 0; i < this.cap; i++) if (this.on[i] && this.tied[i]) { const x = f[8 * i], y = f[8 * i + 1], z = f[8 * i + 2], a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s); for (let p = -2; p < 3; p++) for (let q = -2; q < 3; q++) for (let r = -2; r < 3; r++) for (let o = this.head[this.key(a + p, b + q, c + r)]; o >= 0; o = this.next[o]) if (o < i && this.tied[o] && this.clod[o] === this.clod[i] && (f[8 * o] - x) ** 2 + (f[8 * o + 1] - y) ** 2 + (f[8 * o + 2] - z) ** 2 < m) to[root(o)] = root(i); } for (let i = 0; i < this.cap; i++) if (this.on[i] && this.tied[i]) { const r = root(i); n.set(r, (n.get(r) || 0) + 1); } return [...n.values()].sort((a, b) => b - a); }
  // the places of m lumps packed together as one clod about 0, 0, 0: flat (0 to 1) makes it a plate lying across up
  clodShape(m, flat = 0, up = [0, 1, 0]) {
    if (!this.pack3) { const L = this.pack3 = [], s = 1.94 * this.R; for (let a = -4; a < 5; a++) for (let b = -4; b < 5; b++) for (let c = -4; c < 5; c++) L.push([s * (a + 0.5 * ((b + c) & 1)), s * 0.8165 * c, s * (0.866 * b + 0.2887 * (c & 1))]); }
    const q = [0, 0, 0, 0].map(() => this.rnd() * 2 - 1), l = Math.hypot(...q) || 1, [x, y, z, w] = q.map((v) => v / l), o = this.pack3[Math.floor(this.rnd() * this.pack3.length * 0.02) + Math.floor(this.pack3.length * 0.49)], e = [0, 0, 0].map(() => 1 + 0.5 * this.rnd());
    const turn = ([a, b, c]) => { const X = 2 * (y * c - z * b), Y = 2 * (z * a - x * c), Z = 2 * (x * b - y * a); return [a + w * X + y * Z - z * Y, b + w * Y + z * X - x * Z, c + w * Z + x * Y - y * X]; };
    return this.pack3.map((p) => { const v = turn([p[0] - o[0], p[1] - o[1], p[2] - o[2]]), h = v[0] * up[0] + v[1] * up[1] + v[2] * up[2]; return [v, Math.hypot(v[0] * e[0], v[1] * e[1], v[2] * e[2]) + 2.5 * flat * Math.abs(h)]; }).sort((a, b) => a[1] - b[1]).slice(0, m).map((p) => p[0]);
  }
  // a clod of up to m lumps of soil k round a place, where there is room: gives back their numbers. Who calls it pays for the dirt
  clump(x, y, z, k, m, solid, flat = 0, up) { const id = this.clods = (this.clods || 0) % 60000 + 1, at = []; let q = [0, 0, 0, 0].map(() => this.rnd() * 2 - 1); { const l = Math.hypot(...q) || 1; q = q.map((v) => v / (q[3] < 0 ? -l : l)); } for (const p of this.clodShape(m, flat, up)) { const X = x + p[0], Y = y + p[1], Z = z + p[2]; if (this.free.length > 8 && this.clear(X, Y, Z) && !(solid && solid(X, Y, Z))) at.push(this.born1(X, Y, Z, k, q, this.S[k].glue > 0 ? id : 0)); } return at; }   // (all turned alike, so the way one is turned is the way the clod is)
  // The chip carries out a step's orders all at once, in no order. A lump told to wake and then taken away in the same step could stay awake on the chip
  // though it is gone here: a ghost nobody sees, that real lumps still bump into. So taking one away replaces any order already given to it this step
  told(i) { this.rowK[i] = this.k; this.rowN[i] = this.nr; }
  gone(i) { if (this.isRock[i]) { this.isRock[i] = 0; this.liveK[this.kind[i]]++; } this.on[i] = 0; this.free.push(i); this.live--; this.liveK[this.kind[i]]--; const twice = this.rowK[i] === this.k, r = twice ? this.rowN[i] : this.nr++; if (twice) this.twice++; this.rows.fill(0, 8 * r, 8 * r + 8); this.rows[8 * r + 3] = i; this.f[8 * i + 1] = -500; this.f[8 * i + 3] = -3; }
  // what came back from the chip for a step: every lump that did anything
  merge(r, step) { const f = this.f, d = r.d; for (let k = 0; k < r.n; k++) { const b = 8 * k, g = d[b + 7], i = g < 0 ? -1 - g : g, a = 8 * i; if (!this.on[i] || this.born[i] > step) continue; this.tied[i] = g < 0 ? 1 : 0; f[a] = d[b]; f[a + 1] = d[b + 1]; f[a + 2] = d[b + 2]; f[a + 3] = d[b + 3]; f[a + 4] = d[b + 4]; f[a + 5] = d[b + 5]; f[a + 6] = d[b + 6]; f[a + 7] = Math.sqrt(Math.max(0, 1 - d[b + 4] ** 2 - d[b + 5] ** 2 - d[b + 6] ** 2)); } }

  // ---- taking dirt off a square down to y: it is owed as loose m3, soil by soil, still to be turned into lumps
  owe(i, k, v) { this.ow[i] += v; this.owk[i * K + k] += v; }
  take(i, y) {
    y = Math.max(BOTTOM, y); if (this.rocks) y = this.rocks.meet(i, y); const h = this.h(i); if (h <= y) return 0; let d = h - y; const { A, lk, hid } = this, o = i * K, L = this.loose[i], l = Math.min(d, L), hardness = this.firmness(i), m0 = this.mass(i); this.up[i] = this.ow[i] > 1e-9 ? Math.max(this.up[i], h) : h;
    if (l > 0) {
      const s = l / L; const sm = this.T[this.lv(this.damp(i))][this.main(i)]; this.toil += l * A * (7e3 * Math.min(1, sm.loose / 1200) + hardness * 1.2 * sm.cut); for (let k = 0; k < K; k++) { const q = lk[o + k] * s; if (q > 0) { lk[o + k] = s >= 1 ? 0 : lk[o + k] - q; this.owe(i, k, q * A); } }
      this.loose[i] = s >= 1 ? 0 : L - l; this.pack[i] *= 1 - s; d -= l; this.faceOn[i] = 0;
    }
    if (d > 1e-12 && this.fl[i] > 0) { const t = Math.min(d, this.fl[i]); this.takeFill(i, t); d -= t; this.faceOn[i] = 0; }
    const deep = d > 1e-12; if (deep) { const F = this.firm[i], G = F - d; this.oww[i] += this.firmW(i, F, G) * A; for (const [k, a, b] of this.layers) { const t = Math.min(F, -a) - Math.max(G, -b); if (t > 0) { this.owe(i, k, t * this.S[k].swell * A); const s = this.T[this.lv(this.nat((Math.min(F, -a) + Math.max(G, -b)) / 2))][k]; this.toil += t * A * s.cut * (1 + hardness * s.hard); } } this.firm[i] = G; this.hard[i] *= Math.max(0, 1 - d / 0.35); this.dent[i] = 0; }
    const back = deep ? (L > 0 ? 1 : Math.min(1, d / 0.12)) : l / Math.max(L, 1e-9); for (let k = 0; k < K; k++) { const q = hid[o + k] * back; if (q > 0) { hid[o + k] = back >= 1 ? 0 : hid[o + k] - q; this.owe(i, k, q * this.S[k].swell * A); } }   // (what packing had squeezed in comes out again)
    this.oww[i] += this.pour(i, -1, m0) * A;
    this.crack[i] = 0; this.swell[i] = 0; this.tread[i] = 0; this.mark[i] = 0; if (!this.snap[i]) this.snapK[i] = this.k; this.snap[i] = 1; this.owed.add(i); this.under[i] = 1; this.sunk = true; this.wake(i); return 1;
  }
  // firm ground ahead of the teeth lets go a piece at a time: between two breaks the top lifts and cracks, then everything from the teeth to a slope a bite further on comes off at once.
  // (What is loose on top runs down at every step, as it always has.) The lift is only drawn (swell, m): the dirt is counted the same
  breaks(T, v, vh, e, B, half, [far, lift, flat], f0, f1, ahead, dt, solid) {
    if (this.stays && this.along && (B.ex[0] * e[0] + B.ex[2] * e[1]) / (Math.hypot(B.ex[0], B.ex[2]) || 1) < 0.7) return;   // (mass: nothing ahead of the teeth lets go, lifts or cracks unless the bucket moves the way its teeth point, within 45 degrees. Coming down still swinging (fw -0.2) the block was measured along the sideways motion: 3.3 m long, 1.7 m from the teeth, round 2's touch-down strip, film picture 424. Its own hollow still takes what it meets. Chapter 2, 19 Dec; &along=0 the old way)
    const w = Math.ceil(Math.hypot(ahead, half) / this.dx) + 1, c = this.at(T[0], T[2]), cx = c % this.n, cz = (c / this.n) | 0, dip = Math.max(-0.7, Math.min(0, v[1] / vh)), on = [], slope = (i) => f0 + f1 * this.rag[i]; let met = 0, wide1 = 0, deep = 0; this.went += vh * dt;
    for (let b = -w; b <= w; b++) for (let a = -w; a <= w; a++) { const gx = cx + a, gz = cz + b; if (gx < 2 || gz < 2 || gx > this.n - 3 || gz > this.n - 3) continue; const i = gz * this.n + gx, X = this.x0 + gx * this.dx - T[0], Z = this.x0 + gz * this.dx - T[2], s = X * e[0] + Z * e[1]; if (s < -0.02 || s > ahead + far) continue; const l = Math.abs(X * B.ez[0] + Z * B.ez[2]); if (l > 1.25 * half) continue;
      const F = this.base(i); if (l <= half) { const y = T[1] + Math.max(0, s - 0.03) * slope(i); if (this.loose[i] > 1e-4 && this.h(i) > Math.max(y, F) + 0.01) this.take(i, Math.max(y, F)); if (s < 0.07) { wide1++; if (F > T[1] + 0.03) met++; } if (s < 0.2) deep = Math.max(deep, F - T[1]); } on.push([i, s, l, F]); }
    if (!wide1) return;
    if (met > 0.25 * wide1 && !(this.stays && this.bites && deep < 0.04)) { const cols = [];   /* (mass: no block lets go until the teeth are 4 cm into firm ground; touching down at the end of a trench they let a long thin strip go in one step. Chapter 2, 19 Dec: OFF unless &bite=1, it made it worse: the first block went deeper and opened a dark hole beside the bucket in one step, finder 13.4 against 6.5) */ for (const [i, s, l, F] of on) { if (l > half) continue; const y = T[1] + dip * Math.min(s, far) + Math.max(0, s - far) * slope(i); if (F > y + 0.01) { this.take(i, y); this.drop[i] = 20; this.broke[i] = this.k + 1; if (this.stays && this.eases) this.snap[i] = 0; cols.push([i, y, F, 0]); } } this.went = 0; this.held1 = (this.held1 || 0) + this.toil; this.toil = 0; const m = (f0 + 0.5 * f1), q = Math.hypot(m, 1); this.breakUp(cols, solid, flat, [-m * e[0] / q, 1 / q, -m * e[1] / q]); return; }
    // (how near the next break is, and where its edge will be: the top lifts most at the near side, and cracks along the far side and here and there across)
    const u = Math.min(1, this.went / far), s0 = Math.max(0, far - this.went); if (u < 0.05 || deep < 0 || this.k % 2) return; let any = false;
    for (const [i, s, l, F] of on) { const D = F - T[1]; if (D < 0.08 || this.loose[i] > 0.03) continue; const p = (s - s0) / Math.max(0.08, far + D / slope(i)); if (p < -0.3 || p > 2) continue; const side = Math.max(0, Math.min(1, (1.2 * half - l) / (0.35 * half))), r = this.rag[i]; const g = lift * Math.min(1, D / 0.25) * Math.min(1, 1.6 * u) * Math.max(0, 1 - (Math.max(0, p) / 1.25) ** 2) * side * (0.75 + 0.5 * r); if (g > this.swell[i]) { this.swell[i] = g; any = true; }
      const k = side * Math.min(1, 1.5 * u) * (Math.abs(p - 0.95) < 0.15 ? 1 : Math.abs(p - 1.6 - 0.25 * Math.sin(9 * l + 40 * this.rag[c])) < 0.1 ? 0.55 : p < 1 && r > 0.72 ? 0.7 : 0); if (k > this.crack[i] + 0.02) { this.crack[i] = k; any = true; } } if (any) this.ver++;
  }
  // squeezed down by up to c (m): loose dirt if there is any, else the firm ground. Gives back how far it went
  squash(i, c) {
    const o = i * K, L = this.loose[i]; let went = 0;
    if (L > 1e-6) { const s = this.S[this.main(i)]; went = Math.max(0, Math.min(c, L, this.packsTo(i) * s.pack * (L + this.pack[i]) - this.pack[i])); if (went > 0) { const r = went / L; for (let k = 0; k < K; k++) { const q = this.lk[o + k] * r; this.lk[o + k] -= q; this.hid[o + k] += q / this.S[k].swell; } this.loose[i] -= went; this.pack[i] += went; } }
    else if (this.fl[i] > 1e-6) return 0;   // (packed fill: steel hardly dents it)
    else { const k = this.kindAt(this.firm[i]), F = this.firm[i]; went = Math.max(0, Math.min(c, this.S[k].give - this.dent[i], this.rocks ? F - this.rocks.top(i) : 9)); for (const [q, a, b] of this.layers) if (q === k && F <= -a && F > -b) went = Math.min(went, F + b); if (went > 0) { this.lw[i] += this.firmW(i, F, F - went); this.firm[i] -= went; this.hid[o + k] += went; this.dent[i] += went; } }
    if (went > 0) { this.faceOn[i] = 0; this.swell[i] = 0; this.wake(i); } return went;
  }
  // the bucket where it is now (P, its x y z axes) and how its teeth move (v, m/s). shape: { zone: the hollow with the teeth, anticlockwise, open: which of its sides have no steel, tip, half: half its width, plate }
  bucket(B, v, S, dt, solid) {
    const { zone, open, tip, half, plate, wide } = S, pts = []; for (const p of zone) for (const z of [-half, half]) pts.push([0, 2].map((k) => B.P[k] + p[0] * B.ex[k] + p[1] * B.ey[k] + z * B.ez[k])); this.toil = 0;
    const T = [0, 1, 2].map((k) => B.P[k] + tip[0] * B.ex[k] + tip[1] * B.ey[k]), vh = Math.hypot(v[0], v[2]), ahead = 1.3; this.steel = true; let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), z0 = Math.min(...pts.map((p) => p[1])), z1 = Math.max(...pts.map((p) => p[1]));
    const a0 = this.ix(x0 - 0.05), a1 = this.ix(x1 + 0.05), b0 = this.ix(z0 - 0.05), b1 = this.ix(z1 + 0.05), m = zone.length;
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
      const i = b * this.n + a, h = this.h(i), X = this.x0 + a * this.dx - B.P[0], Z = this.x0 + b * this.dx - B.P[2]; if (h < B.P[1] - 2.2) continue;
      // the upright line through the square's middle, clipped to the hollow: where it goes in (t0, through which side) and out
      const lx = X * B.ex[0] + Z * B.ex[2], ly = X * B.ey[0] + Z * B.ey[2], lz = X * B.ez[0] + Z * B.ez[2]; let t0 = -9, t1 = 9, side = -1, out = false;
      for (let k = 0; k < m; k++) { const p = zone[k], q = zone[(k + 1) % m], ex = q[0] - p[0], ey = q[1] - p[1], num = ex * (ly - p[1]) - ey * (lx - p[0]), den = ex * B.ey[1] - ey * B.ex[1]; if (Math.abs(den) < 1e-9) { if (num < 0) { out = true; break; } continue; } const t = -num / den; if (den > 0) { if (t > t0) { t0 = t; side = k; } } else if (t < t1) t1 = t; }
      if (out || t0 >= t1 || side < 0) continue; if (Math.abs(lz + 0.5 * (t0 + t1) * B.ez[1]) > half + 0.02) continue; const y = B.P[1] + t0; if (h <= y) continue;
      if (open[side]) this.take(i, y); else { if (h > y - plate && vh > 0.05) this.rub(i, v[0] / vh, v[2] / vh); this.press(i, y - plate); }
    }
    if (vh > 0.05) this.score(T, v[0] / vh, v[2] / vh, B, S);
    // (a blade takes it in bites as thick as a lump, so there is room for the lumps where they were cut)
    // the ground fails ahead of the teeth, up a steep ragged slope to the top, as it does in front of a real bucket (clay steeply, gravel far back)
    if (vh > 0.05 && T[1] < this.heightAt(T[0], T[2]) + 0.1) { const e = [v[0] / vh, v[2] / vh], fw = B.ex[0] * e[0] + B.ex[2] * e[1], sT = this.T[this.lv(this.nat(Math.min(-1e-6, T[1])))][this.kindAt(Math.min(-1e-6, T[1]))], [f0, f1] = sT.fail; if (Math.abs(fw) > 0.1 || B.ex[1] < -0.7) { const w = Math.ceil((wide ? Math.hypot(ahead, half) : ahead) / this.dx), c = this.at(T[0], T[2]), cx = c % this.n, cz = (c / this.n) | 0;
      const bite = !wide && this.biting && sT.bite; if (bite) this.breaks(T, v, vh, e, B, half, bite, f0, f1, ahead, dt, solid); else
      for (let b = -w; b <= w; b++) for (let a = -w; a <= w; a++) { const gx = cx + a, gz = cz + b; if (gx < 2 || gz < 2 || gx > this.n - 3 || gz > this.n - 3) continue; const i = gz * this.n + gx, X = this.x0 + gx * this.dx - T[0], Z = this.x0 + gz * this.dx - T[2], s = X * e[0] + Z * e[1]; if (s < -0.02 || s > ahead) continue; const l = X * B.ez[0] + Z * B.ez[2]; if (Math.abs(l) > half) continue; const y = T[1] + (wide ? l * B.ez[1] : 0) + Math.max(0, s - 0.03) * (f0 + f1 * this.rag[i]); if (this.h(i) > y + (wide ? 0.068 : 0.01)) this.take(i, y); } } }
    // how hard that was: what it takes to cut it (N), against the way the teeth go
    const go = Math.hypot(...v), far = Math.max(0.004, go * dt); this.stock = (this.stock || 0) + (this.held1 || 0); this.held1 = 0; const part = this.stock * (1 - Math.exp(-far / 0.1)); this.stock -= part; if (this.stock < 1) this.stock = 0; this.steel = false; const N = (this.toil + part) / far + (this.rocks ? this.rocks.step(T, v, half, B.ez, dt) : 0); this.toil = 0;   // (the work of breaking a piece off is felt over the next 10 cm or so, not in one jolt)
     return go > 1e-3 ? v.map((q) => -q / go * Math.min(wide ? 2.2e5 : 1.3e5, N)) : [0, 0, 0];
  }
  // a blade going forward: what it cut and is still owed goes ahead of it, never out behind (nearly half the dirt came out on the lane it had just cleaned)
  before(B, v, S) {
    this.ahead = null; if (v[0] * B.ex[0] + v[2] * B.ex[2] < 0.02) return; const { half } = S, P = B.P; this.ahead = (j) => { const X = this.wx(j) - P[0], Z = this.wz(j) - P[2], a = X * B.ex[0] + Z * B.ex[2]; return (a > 0.04 && a < 0.5) || a < -0.8 || a > 2.5 || Math.abs(X * B.ez[0] + Z * B.ez[2]) > half + 0.05; };
    for (const i of [...this.owed]) { const X = this.wx(i) - P[0], Z = this.wz(i) - P[2], a = X * B.ex[0] + Z * B.ex[2], c = X * B.ez[0] + Z * B.ez[2]; if (a > 0.06 || a < -0.8 || Math.abs(c) > half + 0.05) continue;
      const g = 0.08 + 0.22 * this.rnd() - a, e = Math.max(-half + 0.1, Math.min(half - 0.1, c)) - c, j = this.at(this.wx(i) + g * B.ex[0] + e * B.ez[0], this.wz(i) + g * B.ex[2] + e * B.ez[2]); if (j !== i && !this.edge(j)) this.pass(i, j); }
  }
  pass(i, j) { this.oww[j] += this.oww[i]; this.oww[i] = 0; this.up[j] = this.ow[j] > 1e-9 ? Math.max(this.up[j], this.h(j)) : this.h(j); this.ow[j] += this.ow[i]; this.ow[i] = 0; for (let k = 0; k < K; k++) { this.owk[j * K + k] += this.owk[i * K + k]; this.owk[i * K + k] = 0; } this.owed.delete(i); this.owed.add(j); }
  // ---- tool marks, only drawn. One number a square: 0 none; 1 to 11520 tooth grooves, (way in whole degrees) x 64 + where across the way a tooth ran, in
  // 64ths of the space between teeth; 20000 + way: rubbed smooth. What follows the point is how strong. They go when the square is dug or driven over; loose dirt on top only hides them
  rub(i, ex, ez) { if (this.loose[i] > 0.02 || this.edge(i)) return; const s = (this.T[this.lv(this.fl[i] > 1e-6 ? this.ls[i] : this.skinF(i))][this.sort(i)].marks || [0, 0])[1]; if (!(s > 0)) return; const m = 20000 + (Math.round(Math.atan2(ez, ex) * 180 / Math.PI) + 360) % 180 + 0.9 * s; if (Math.abs(this.mark[i] - m) > 0.01) { this.mark[i] = m; this.ver++; } }
  // the squares the teeth (or the blade's edge) have just run over, going along e
  score(T, ex, ez, B, S) {
    const { half, wide, teeth } = S, deg = (Math.round(Math.atan2(ez, ex) * 180 / Math.PI) + 360) % 180, a = deg * Math.PI / 180, px = -Math.sin(a), pz = Math.cos(a), al = px * B.ez[0] + pz * B.ez[2], w = Math.ceil((half + 0.1) / this.dx), c = this.at(T[0], T[2]), cx = c % this.n, cz = (c / this.n) | 0;
    for (let b = -w; b <= w; b++) for (let q = -w; q <= w; q++) {
      const gx = cx + q, gz = cz + b; if (gx < 2 || gz < 2 || gx > this.n - 3 || gz > this.n - 3) continue; const i = gz * this.n + gx, X = this.wx(i) - T[0], Z = this.wz(i) - T[2], s = X * ex + Z * ez, l = X * B.ez[0] + Z * B.ez[2]; if (s < -0.1 || s > 0.04 || Math.abs(l) > half || Math.abs(this.base(i) - T[1] - l * B.ez[1]) > 0.06) continue;
      if (wide) { this.rub(i, ex, ez); continue; } const k = (this.T[this.lv(this.fl[i] > 1e-6 ? this.ls[i] : this.skinF(i))][this.sort(i)].marks || [0, 0])[0]; if (!(k > 0) || !teeth || Math.abs(al) < 0.9) continue;
      const u = ((T[0] + teeth.z0 * B.ez[0]) * px + (T[2] + teeth.z0 * B.ez[2]) * pz) / teeth.pitch, m = 1 + deg * 64 + Math.floor((u - Math.floor(u)) * 64) % 64 + 0.9 * k; if (Math.abs(this.mark[i] - m) > 0.01) { this.mark[i] = m; this.ver++; }
    }
  }
  // steel pushed into the ground where it has no mouth: some packs down, the rest has to go somewhere
  press(i, y) { let d = this.h(i) - y; if (d < 0.035) return; y += 0.035; d -= 0.035; const c = this.squash(i, Math.min(d, 0.02)); if (d > c + 0.004) { const p = this.dent[i]; this.take(i, y); this.dent[i] = p; } }
  // loose dirt under a belt: the high spots are pushed into the low ones beside them, so a lane comes out flat
  knead(i) {
    if (this.edge(i)) return; let j = i; for (const d of [1, -1, this.n, -this.n]) if (this.h(i + d) < this.h(j)) j = i + d; const d = this.h(i) - this.h(j); if (j === i || d < 0.008 || d > 0.2) return;
    const L = this.loose[i], t = Math.min(0.004, 0.35 * d, L), r = t / L, m0 = this.mass(i); for (let k = 0; k < K; k++) { const q = this.lk[i * K + k] * r; this.lk[i * K + k] -= q; this.lk[j * K + k] += q; } this.loose[i] -= t; this.loose[j] += t; const c = this.pack[i] * r; for (let k = 0; k < K; k++) { const q = this.hid[i * K + k] * r; this.hid[i * K + k] -= q; this.hid[j * K + k] += q; } this.pack[i] -= c; this.pack[j] += c; this.pour(i, j, m0); this.faceOn[i] = this.faceOn[j] = 0; this.wake(i);
  }
  // the tracks (points: where they bear on the ground, x, z, how high the belt is there, then a place just beside that edge of the belt).
  // Loose dirt under them packs, firm ground goes hard, soft ground is pushed down into a rut and out at the side; the shoes leave their marks
  tracks(pts, going, way) {
    for (const p of pts) {
      const i = this.at(p[0], p[1]); if (p[2] > this.h(i) + 0.06) continue; const L = this.loose[i], s = this.T[this.lv(L > 0.01 ? this.damp(i) : this.skinF(i))][L > 0.01 ? this.main(i) : this.sort(i)];
      if (going) { if (this.tread[i] < 1) { this.tread[i] = Math.min(1, this.tread[i] + 0.25); this.ver++; } this.way[i] = way; this.mark[i] = 0; if (L < 0.01 && s.hard > 0 && this.fl[i] < 1e-6) this.hard[i] = Math.min(1, this.hard[i] + 0.003); }
      if (L > 0.01) {
        const k = this.main(i), j = this.at(p[3], p[4]), t = Math.min(0.0012, this.lk[i * K + k]); if (going && s.squeeze && L < 0.1 && t > 0 && j !== i && !this.edge(i) && !this.edge(j)) { const w = this.damp(i); this.loose[i] -= t; this.lk[i * K + k] -= t; this.lw[i] -= w * t / this.S[k].swell; this.lay(j, t, k, w); this.wake(i); } else { if (going) this.knead(i); this.roll(i, going); } continue; }   // (wet: squeezed out at the side, not packed)
      if (this.fl[i] > 1e-6) { this.roll(i, going); continue; } if (!going || s.sink <= this.dent[i] + 1e-4 || this.edge(i)) continue;
      const t = Math.min(0.0012, s.sink - this.dent[i]), k = this.kindAt(this.firm[i]), j = this.at(p[3], p[4]); if (this.kindAt(this.firm[i] - t) !== k || j === i || this.edge(j) || (this.rocks && this.firm[i] - t < this.rocks.top(i))) continue;
      const w = this.firmW(i, this.firm[i], this.firm[i] - t); this.firm[i] -= t; this.dent[i] += t; if (s.squeeze) this.lay(j, t * this.S[k].swell, k, w / t); else { this.hid[i * K + k] += t; this.lw[i] += w; } this.wake(i);
    }
  }

  // ---- what is still owed becomes lumps: in the room the cut left, else on top. solid(x, y, z): is there steel there
  fill(solid) {
    let left = this.owed.size > 250 ? 2200 : 700, most = 4000; const st0 = this.stays && !this.towers, P0 = this.at0; for (const i of this.owed) { if (most-- <= 0) break;
      if (this.ow[i] < this.vb) { if (this.ow[i] < 1e-12) { this.owed.delete(i); this.drop[i] = 0; } else if (this.rnd() < 0.02) this.hand(i); continue; } if (left <= 0 || this.nr > this.cap - 800) break; const x = this.wx(i), z = this.wz(i), R = this.R, lo = this.h(i) + R, st = st0 && (x - P0[0]) ** 2 + (z - P0[2]) ** 2 < 2.25; let tries = 3, on = 0;   /* (mass: the two-a-step rule only within 1.5 m of the bucket, where the towers stood; elsewhere, as when a wet clay wall comes down in a hole, it waited so long that the heap was still moving 2 s later: check_slab clay:wet 17 of 18. 19 Dec) */
      while (this.ow[i] >= this.vb && tries > 0 && this.free.length > 8) {
        const X = x + (this.rnd() - 0.5) * this.dx, Z = z + (this.rnd() - 0.5) * this.dx, top = Math.max(this.up[i] + R, this.cover[i] + 2 * R, lo); let ok = false;
        if (this.drop[i]) for (let q = 0; q < 8 && !ok; q++) { const y = lo + this.rnd() * Math.max(0, this.up[i] - lo); if (this.clear(X, y, Z) && !solid(X, y, Z)) { const j = this.born1(X, y, Z, this.pay(i)); this.crust[j] = Math.max(0, Math.min(1, 1 - (this.up[i] - y - R) / (2 * R))); ok = true; left--; } }   // (a falling slab: its dirt starts where it was, top to bottom)
        if (!ok && this.drop[i] > 1) { this.drop[i]--; break; } if (!ok && st && on >= 2) break; if (!ok && !st) for (let y = lo + this.rnd() * 0.3 * R; y <= top + 0.5 * R; y += 0.45 * R) if (this.clear(X, y, Z) && !solid(X, y, Z)) { this.born1(X, y, Z, this.pay(i)); ok = true; left--; break; }
        if (!ok && st) { let jl = i, tl = Math.max(this.cover[i], this.h(i)); for (const [a, b] of NB) { const j = i + a + b * this.n, t = Math.max(this.cover[j], this.h(j)); if (t < tl && !this.edge(j)) { tl = t; jl = j; } } const X2 = this.wx(jl) + (this.rnd() - 0.5) * this.dx, Z2 = this.wz(jl) + (this.rnd() - 0.5) * this.dx;
          for (let y = this.h(jl) + R + this.rnd() * 0.3 * R; y <= tl + 2.5 * R; y += 0.45 * R) if (this.clear(X2, y, Z2) && !solid(X2, y, Z2)) { this.born1(X2, y, Z2, this.pay(i)); ok = true; left--; on++; break; } if (!ok) break; }   // (mass: what is owed comes out on top two lumps a square a step at most, on the lowest of this square and the eight round it, no higher than a lump above it; else it waits a step. Handing it next door let it wander several squares in one step and land on untouched ground. Before: it was all let out at once, each lump on the last, and a tower of clods stood up by the bucket in one picture. Chapter 2, 19 Dec. The old way with &towers=1)
        if (!ok) tries--;
      }
      if (tries <= 0 && this.ow[i] >= this.vb) this.hand(i);   // (no room here: next door)
    }
  }
  // one lump's worth off what a square owes, and of which soil: a whole lump is one soil. Where no soil there comes to a whole lump the biggest share
  // gives it and is left owing the rest, which the next of that soil makes good, so the books stay exact soil by soil
  pay(i, want = -1) {
    const o = i * K, w = this.owk, wets = (k) => { let m = 0; for (let q = 0; q < K; q++) m += w[o + q] / this.S[q].swell; this.wp = m > 1e-9 ? Math.max(0, Math.min(2, this.oww[i] / m)) : this.deep; this.oww[i] -= this.wp * this.vb / this.S[k].swell; return k; }; if (want >= 0 && w[o + want] >= 0.6 * this.vb) { wets(want); w[o + want] -= this.vb; this.ow[i] -= this.vb; return want; } let r = this.rnd() * this.ow[i], k = 0; while (k < K - 1 && (r -= w[o + k]) > 0) k++; for (let t = 0; t < K && w[o + k] < this.vb; t++) k = (k + 1) % K;
    if (w[o + k] < this.vb) { k = 0; for (let q = 1; q < K; q++) if (w[o + q] > w[o + k]) k = q; } wets(k); w[o + k] -= this.vb; this.ow[i] -= this.vb; return k;
  }
  hand(i) { let b = NB[Math.floor(this.rnd() * 8)]; const c = NB[Math.floor(this.rnd() * 8)]; if (this.h(i + c[0] + c[1] * this.n) < this.h(i + b[0] + b[1] * this.n)) b = c; const j = i + b[0] + b[1] * this.n; if (!this.edge(j) && (!this.ahead || this.ahead(j))) this.pass(i, j); }

  // is a square standing h high too steep to hold, and which way would it go (-1: it holds). t0: the steepest it holds (rise over run). Judged over
  // four squares, not one: a single lump is as tall as a square is wide, and one lump on the flat is not a cliff. ease under 1: stricter (a lump
  // only settles where it would hold with room to spare, so nothing settles and lets go over and over)
  steep(i, h, ease, t0 = this.tanAt(i)) {
    const n = this.n, u = this.vb / this.A, R = this.R, t = t0 * ease, gx = i % n, gz = (i / n) | 0; let best = -1, most = 0; const top = (j) => Math.max(this.h(j), this.cover[j] - 0.5 * R);
    for (let k = 0; k < 8; k++) { const [a, b, l] = NB[k]; if (gx + 4 * a < 1 || gz + 4 * b < 1 || gx + 4 * a > n - 2 || gz + 4 * b > n - 2) continue; const s = a + b * n, d1 = h - top(i + s); if (d1 < 0.2 * u) continue; const w = l * this.dx, d2 = h - top(i + 2 * s), d4 = h - top(i + 4 * s);
      const over = Math.max(d1 - w * t - 2.4 * u * ease, d2 > 1.4 * w * t ? (d4 - 4 * w * t - 0.5 * u * ease) / 4 : 0); if (over > most) { most = over; best = k; } } return best;
  }
  // ---- ground that can't stand: only the squares next to a change are looked at
  letgo(solid) {
    const Q = this.queue; this.queue = []; let left = 260; const n = this.n, R = this.R, again = (i) => { this.hot[i] = 1; this.queue.push(i); };
    for (const i of Q) {
      this.hot[i] = 0; if (this.edge(i)) continue; const h = this.h(i), bare = this.loose[i] < 0.01, s = this.T[this.lv(this.fl[i] > 1e-6 ? this.ls[i] : this.skinF(i))][this.sort(i)], wall = this.wallAt(i);
      const to = this.loose[i] * this.A >= 0.5 * this.vb ? this.steep(i, h, 1 + this.firmness(i)) : -1; if (to >= 0) {
        if (left-- <= 0 || this.free.length < 60 || this.nr > this.cap - 800) { again(i); continue; }
        const b = NB[to], j = i + b[0] + b[1] * n, o = i * K, m0 = this.mass(i), w0 = this.damp(i), L = this.loose[i], m = this.main(i), g = this.vb / this.A, x = this.wx(i) + 0.8 * b[0] * this.dx, z = this.wz(i) + 0.8 * b[1] * this.dx, y = Math.max(this.h(j) + R, h - 0.2 * R);
        if (this.lk[o + m] < g * (1 - 1e-9)) {   // (less than a lump of any one soil: a few crumbs, next door)
          for (let k = 0; k < K; k++) { this.lk[j * K + k] += this.lk[o + k]; this.lk[o + k] = 0; } this.loose[j] += L; this.loose[i] = 0; this.pour(i, j, m0); this.pack[i] = 0; this.faceOn[i] = 0; this.wake(i);
        } else if (this.clear(x, y, z, 0.85) && !solid(x, y, z)) {
          const fa = 8 * i, q = this.faceOn[i] ? [...this.face.subarray(fa + 4, fa + 8)] : null, r = Math.min(1, g / L); this.lk[o + m] = Math.max(0, this.lk[o + m] - g); this.loose[i] = Math.max(0, L - g); this.pack[i] *= 1 - r; this.lw[i] -= w0 * g / this.S[m].swell; const m1 = this.mass(i);
          if (this.loose[i] < 1e-9) { for (let k = 0; k < K; k++) if (this.hid[o + k] > 0) { this.owe(i, k, this.hid[o + k] * this.S[k].swell * this.A); this.hid[o + k] = 0; this.owed.add(i); this.up[i] = this.h(i); } this.oww[i] += this.pour(i, -1, m1) * this.A; } this.faceOn[i] = this.loose[i] > 0.02 ? this.faceOn[i] : 0; this.wp = w0; this.born1(x, y, z, m, q); this.wake(i);
        } else again(i);
      }
      const runs = wall > 0.07 && this.runs(i); if (!runs) this.watch(i); if (!bare) continue;
      // a firm face: soil that can't stand runs; the rest crumbles a little at the lip when it is cut, and one higher than it can stand lets go after a while (walls.js)
      if (runs) { if (wall > 0.07 && this.steep(i, h, 1.08) >= 0) { if (this.rnd() < 0.3 && left-- > 0 && this.free.length > 400) this.take(i, h - (0.35 + 0.65 * this.rnd()) * this.vb / this.A / s.swell); else again(i); } continue; }
      if (wall > 0.12 && !this.soft[i]) { this.soft[i] = 1; if (this.rag[i] < s.crumb) this.take(i, h - 0.04 - 0.1 * this.rag[i]); }
    }
    this.ageing(); this.crackAndFall(solid); if (this.blocks.length) this.blockStep(); if (this.crumbs.length) this.crumbStep();   /* (mass: walls that come down as a few blocks, slabs.js. Chapter 3, 19 Dec) */
  }
  // how tall the firm face beside a square is: one square out, or three where it is nearly upright
  wallAt(i) {
    const n = this.n, R = this.R, F = this.base(i); let wall = 0; for (let k = 0; k < 8; k++) { const q = NB[k][0] + NB[k][1] * n, j = i + q, g = Math.max(this.h(j), this.cover[j] - 0.5 * R); if (F - g > wall) wall = F - g; const j3 = i + 3 * q; if (F - g > 0.1 && j3 > 0 && j3 < this.N) { const g3 = Math.max(this.h(j3), this.cover[j3] - 0.5 * R); if (F - g3 > 6 * this.dx * NB[k][2] && F - g3 > wall) wall = F - g3; } } return wall;
  }
  // part of what a square owes, moved to another, still as high up as it was
  slide(i, j, part) { const q = this.ow[i] * part; if (q < 1e-12) return; this.up[j] = this.ow[j] > 1e-9 ? Math.max(this.up[j], this.up[i]) : this.up[i]; this.drop[j] = 60; { const w = this.oww[i] * part; this.oww[i] -= w; this.oww[j] += w; } this.ow[i] -= q; this.ow[j] += q; for (let k = 0; k < K; k++) { const w = this.owk[i * K + k] * part; this.owk[i * K + k] -= w; this.owk[j * K + k] += w; } this.owed.add(j); }
  // ---- lumps at rest become ground, the lowest first. keep(x, y, z): not these (in or on the machine)
  // crushed(x, y, z): pinched between the steel and the ground, with nowhere to go: squashed into the ground
  settle(keep, crushed, under, inside) {
    this.rouse(); const f = this.f, L = [], flat = new Set(), sure = new Set(), pile = this.piled(), whole = (i) => { if (this.born[i] < this.old || (under && under(f[8 * i], f[8 * i + 1], f[8 * i + 2]))) return false; if (this.stays && this.S[this.kind[i]].crumb >= 0.2) return !!(this.tied[i] && inside && inside(f[8 * i], f[8 * i + 1], f[8 * i + 2])); return this.tied[i] || pile[this.at(f[8 * i], f[8 * i + 2])] > 0 || this.leans(i, true); };   // (mass: of a soil that crumbles, only a piece in the bucket stays a piece. the owner, 18 Dec, on the dig: real spill is a ledge of soil, not a carpet of pieces. Clay keeps its chunks)   // (broken ground lies as it fell, pieces and crumbs together, asleep: until a track goes over it, or the room is needed)
    for (let i = 0; i < this.cap; i++) { if (!this.on[i]) continue; if (this.isRock[i]) { this.rest[i] = f[8 * i + 3] >= 0 ? 0 : 1; continue; } if (crushed && f[8 * i + 1] < this.h(this.at(f[8 * i], f[8 * i + 2])) + 2.5 * this.R && crushed(f[8 * i], f[8 * i + 1], f[8 * i + 2])) { L.push(i); flat.add(i); continue; } if (this.stays && this.lands(i, inside || keep, under)) { L.push(i); sure.add(i); continue; } if (f[8 * i + 3] >= 0) { this.rest[i] = 0; const a = 8 * i, q = 4 * i, A = this.anc; if (A[q + 3] < this.born[i] || (f[a] - A[q]) ** 2 + (f[a + 1] - A[q + 1]) ** 2 + (f[a + 2] - A[q + 2]) ** 2 > 2 * this.R * this.R) { A[q] = f[a]; A[q + 1] = f[a + 1]; A[q + 2] = f[a + 2]; A[q + 3] = this.k; } else if (this.k - A[q + 3] > (this.sets || this.S[this.kind[i]].sets || 90)) { if (!whole(i)) { L.push(i); continue; } if (this.nr < this.cap - 800) { this.told(i); this.rows.set([0, 0, 0, i + 0.5, 0, 0, 0, 0.4], 8 * this.nr++); A[q + 3] = this.k; } }   // (jammed: going nowhere for a second and a half is at rest, sooner for what locks together, like snow)
      if (f[8 * i + 1] < BOTTOM - 1 || f[8 * i + 1] !== f[8 * i + 1]) L.push(i); continue; } if (++this.rest[i] > (this.stays ? 8 : 18) && !whole(i)) L.push(i); } if (!L.length) return; L.sort((a, b) => f[8 * a + 1] - f[8 * b + 1]); let left = this.stays ? 700 : 260;
    for (const i of L) { const a = 8 * i, x = f[a], y = f[a + 1], z = f[a + 2], kd = this.kind[i]; if (left <= 0 || this.nr > this.cap - 800) break; let c = this.at(x, z); if (y > BOTTOM - 1 && !flat.has(i) && !sure.has(i) && ((this.stays && inside ? inside(x, y, z) : keep(x, y, z)) || y > this.h(c) + 2.6 * this.R)) {
        if (this.rest[i] > 45 && !this.tied[i] && !keep(x, y, z)) { if (this.held(i)) { this.rest[i] = 19; continue; } this.rows.set([x, y, z, i + 0.5 + (kd + K * this.lev[i]) / 64, f[a + 4], f[a + 5], f[a + 6], f[a + 7]], 8 * this.nr++); this.rest[i] = 0; f[a + 3] = 0; this.born[i] = this.k; left--; } continue; }   // (asleep on lumps that have since become ground: woken, so nothing is left hanging)
      const deep = !this.same && this.cover[c] - y > 4 * this.R; { let m = c, most = (deep ? 0.3 : 0.8) * this.vb / this.A; const t = deep ? 0 : 0.9 * this.rests(this.lev[i], kd, c) * this.dx; for (const [p, q, l] of NB) { const j = c + p + q * this.n, d = this.h(c) - this.h(j) - l * t; if (d > most && this.base(j) > this.base(c) - 0.06) { most = d; m = j; } } c = m; }   // (a pocket beside it, deeper than the soil's own slope, fills first; deep in a heap any lower one does, so the heap doesn't turn to a bed of spikes)
      for (let hop = 0; hop < 12; hop++) { const k = this.steep(c, this.h(c) + this.vb / this.A, 0.95, this.rests(this.lev[i], kd, c)); if (k < 0) break; const j = c + NB[k][0] + NB[k][1] * this.n; c = j; }
      const v = this.vb / this.A, was = this.h(c); this.loose[c] += v; this.lk[c * K + kd] += v; this.lw[c] += this.wl[i] * v / this.S[kd].swell; this.ls[c] = this.wl[i]; if (deep) this.tuck(c, Math.min(0.22, this.S[kd].pack) * v); this.tread[c] = 0; this.crack[c] = 0; this.swell[c] = 0; const X = Math.max(-0.5, Math.min(0.5, (x - this.wx(c)) / this.dx)) * this.dx, Z = Math.max(-0.5, Math.min(0.5, (z - this.wz(c)) / this.dx)) * this.dx;
      // (under a pile it is already squeezed together: it goes in as tight as it lay, or the whole pile swells)
      if (this.sat.length < 4000) this.sat.push([c, x, y, z, i + kd / 16, f[a + 4], f[a + 5], f[a + 6], f[a + 7], Math.max(0.4, 1 - Math.max(0, this.cover[this.at(x, z)] - y) / (7 * this.R)), this.wl[i]]);   // (for the picture: where it was)
      this.face.set([this.wx(c) + X, Math.max(-0.7 * this.R, Math.min(0.5 * this.R, y - was - v)), this.wz(c) + Z, i + kd / 16, f[a + 4], f[a + 5], f[a + 6], f[a + 7]], 8 * c); this.faceOn[c] = 1; this.leans(i); this.gone(i); this.wake(c); left--; }
  }
  // the owner, 17 Dec: "material like gravel, dirt, topsoil, sand doesn't turn into beads like marbles and bounce around like popcorn". Dirt that has
  // fallen and reached the ground is ground from that moment, where it lands: it doesn't bounce, roll off or lie about as a clod. A few in a
  // hundred are clods and carry on as lumps, to roll to the foot of the heap as real clods do. Pieces of broken ground (tied) land too, unless their soil says a share of them keep (keeps): a kept piece shows as a bunch of same-size lumps, which is the look this is here to end
  // (keep here is the bucket itself, its steel and its hold, not the whole round space about it: a load tipped onto a tall heap lands right under the bucket)
  lands(i, keep, under) {
    const f = this.f, a = 8 * i, y = f[a + 1]; if (this.topOf[i] !== this.born[i]) { this.topOf[i] = this.born[i]; this.top[i] = this.low[i] = y; } else if (y > this.top[i]) this.top[i] = y;
    if (this.same || this.top[i] - y < 0.25 || this.top[i] - this.low[i] < 0.3 || this.born[i] > this.k - 4) return false;   // (only dirt that was lifted and has come down again: what a wall sheds or the teeth push aside is for later pieces of the job)
      if (this.tied[i] && (Math.imul(this.clod[i] + 7, 2654435761) >>> 8) % 100 < 100 * (this.S[this.kind[i]].keeps ?? 0)) return false; const x = f[a], z = f[a + 2], c = this.at(x, z); if (this.edge(c) || y - this.R > this.h(c) + 0.5 * this.R) return false; if (this.k - this.cutK < 30 && (x - this.at0[0]) ** 2 + (z - this.at0[2]) ** 2 < 2.6) return false;   // (while the teeth are cutting, what tumbles beside the bucket is still the bucket's to gather)
    if ((Math.imul(i + 1, 2654435761) + Math.imul(this.born[i], 40503) >>> 8) % 100 < 100 * (this.S[this.kind[i]].stay ?? 0.015)) return false; return !keep(x, y, z) && !(under && under(x, y, z));
  }
  // the squares with pieces lying on them, and one round them. When too many lumps lie about, the oldest quarter of them may turn to ground (old: born before this step). If that frees nothing, because the oldest lie on top of newer ones, more and more of them may, until it does
  piled() {
    const p = this.pile ||= new Uint8Array(this.N), n = this.n, f = this.f; if (this.k % 10 && this.pileK === this.k - this.k % 10) return p; this.pileK = this.k - this.k % 10; p.fill(0); let lie = 0, lo = 1e9, hi = 0; this.awake = 0; for (let i = 0; i < this.cap; i++) if (this.on[i] && f[8 * i + 3] >= 0) this.awake++;
    for (let i = 0; i < this.cap; i++) if (this.on[i] && this.isRock[i]) p[this.at(f[8 * i], f[8 * i + 2])] = 1; else if (this.on[i] && this.tied[i]) { const c = this.at(f[8 * i], f[8 * i + 2]); for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) p[c + a + b * n] = 1; if (this.rest[i] > 0) { lie++; lo = Math.min(lo, this.born[i]); hi = Math.max(hi, this.born[i]); } } this.lie = lie;
    const short = (this.free.length < this.cap * 0.64 || lie > (this.most || 6000)) && hi; const waits = this.k - this.need < 30; this.part = !short ? 0.25 : this.free.length < this.was + (waits ? 200 : 10) ? Math.min(1, this.part + (waits ? 0.05 : 0.01)) : this.part; this.was = this.free.length;
    this.old = short ? lo + 1 + (hi - lo) * this.part : -1; return p;
  }
  // is there another lump under it, close enough to hold it up
  held(i) { const f = this.f, s = 2 * this.R, x = f[8 * i], y = f[8 * i + 1], z = f[8 * i + 2], a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s), m = (2.15 * this.R) ** 2; for (let p = -1; p < 2; p++) for (let q = -1; q < 1; q++) for (let r = -1; r < 2; r++) for (let o = this.head[this.key(a + p, b + q, c + r)]; o >= 0; o = this.next[o]) if (o !== i && this.on[o] && f[8 * o + 1] < y - 0.3 * this.R && (f[8 * o] - x) ** 2 + (f[8 * o + 1] - y) ** 2 + (f[8 * o + 2] - z) ** 2 < m) return true; return false; }
  // a lump that turns to ground, or ground taken away, may have been holding a sleeping clod up: that clod is woken, whole
  // (only: just say whether one leans on it)
  leans(i, only = false) { const f = this.f, s = 2 * this.R, x = f[8 * i], y = f[8 * i + 1], z = f[8 * i + 2], a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s); for (let p = -1; p < 2; p++) for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) for (let o = this.head[this.key(a + p, b + q, c + r)]; o >= 0; o = this.next[o]) if (o !== i && this.on[o] && this.tied[o] && f[8 * o + 1] > y && f[8 * o + 3] < 0) if ((f[8 * o] - x) ** 2 + (f[8 * o + 1] - y) ** 2 + (f[8 * o + 2] - z) ** 2 < 4.8 * this.R * this.R) { if (only) { if (this.isRock[o]) continue; return true; } this.lost.add(this.clod[o]); } return false; }
  rouse() {
    const f = this.f, lost = this.lost; if (this.sunk) { for (let i = 0; i < this.cap; i++) if (this.on[i] && this.tied[i] && f[8 * i + 3] < 0 && this.under[this.at(f[8 * i], f[8 * i + 2])]) lost.add(this.clod[i]); this.under.fill(0); this.sunk = false; } if (!lost.size) return;
    for (let i = 0; i < this.cap && this.nr < this.cap - 800; i++) if (this.on[i] && this.tied[i] && f[8 * i + 3] < 0 && lost.has(this.clod[i])) { this.told(i); this.rows.set([0, 0, 0, i + 0.5, 0, 0, 0, 0.6], 8 * this.nr++); this.rest[i] = 0; } lost.clear();
  }
  // ---- one step: B, v the bucket now and its teeth's speed. Gives back the push of cutting (N). Then rows 0..nr go to the chip, and phys
  step(B, v, S, dt, hooks) {
    this.k++; this.nr = 0; this.mach = hooks.mach || null; this.hash(); const F = this.bucket(B, v, S, dt, hooks.solid); if (this.stays) { this.at0 = B.P; if (Math.hypot(F[0], F[1], F[2]) > 1) this.cutK = this.k; } if (S.wide) this.before(B, v, S); if (this.rocks) this.rocks.loosen(hooks.solid, v); this.fill(hooks.solid); this.letgo(hooks.solid); this.settle(hooks.keep, hooks.crushed, hooks.under, hooks.inside); this.drying();
    const up = 0.22 * dt, P = this.phys, R = this.R; for (let i = 0; i < this.N; i++) { const L = this.loose[i], w = this.firm[i] + this.fl[i] + L - Math.min(L, 0.35 * R); P[i] = w > P[i] + up ? P[i] + up : w; }   // (the ground the lumps and the tracks feel rises gently, so nothing is thrown)
    return F;
  }
}
Object.assign(Ground.prototype, WALLS, SLABS);
