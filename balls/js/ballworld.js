// The half-kilometre yard full of balls: 21 million of them, but only the ones round the machine are on the graphics chip.
// One settled patch (balls/bed.json, in tenths of a millimetre, 14.08 m square, it fits against itself) repeats over the yard, cut into tiles of 1.76 m.
// A tile nobody has touched is just the patch. Come near and its balls are loaded, asleep; leave, and if any of them moved,
// the tile is kept as it lies and comes back exactly so. Places on the chip are told from 0 = o, which follows the machine.
// ?n=pit: the same thing only 28 m square, light enough for a slow graphics chip
export const PITS = typeof location !== 'undefined' && new URLSearchParams(location.search).get('n') === 'pit';
export const T = 1.76, PER = 8, LO = PITS ? -8 : -142, HI = PITS ? 7 : 141, SIDE = HI - LO + 1, HALF = -LO * T;
const tile = (v) => Math.max(LO, Math.min(HI, Math.floor(v / T))) - LO;   // (a ball pressed into the fence still counts to the last tile inside it)
export const keyOf = (x, z) => tile(x) * SIDE + tile(z);
export const tileOf = (k) => [Math.floor(k / SIDE) + LO, (k % SIDE) + LO];
const mod = (a, b) => ((a % b) + b) % b;
// a ball's colour and turn, made up from its number in the patch
export const colourOf = (i) => ((i * 2654435761) >>> 0) % 5;
export const turnOf = (i) => { const a = [1, 2, 3, 4].map((k) => (((i * 16807 * k + k * 7919) % 10007) / 10007) * 2 - 1), l = Math.hypot(...a) || 1, q = a.map((v) => v / l); return q[3] < 0 ? q.map((v) => -v) : q; };
export class World {
  constructor(bed, cap, G) {
    this.G = G; this.cap = cap; this.bed = bed; this.patch = Array.from({ length: PER * PER }, () => []); const n = bed.length / 3;
    for (let i = 0; i < n; i++) { const x = Math.min(PER - 1, Math.floor(bed[3 * i] / T)), z = Math.min(PER - 1, Math.floor(bed[3 * i + 2] / T)), q = turnOf(i); (this.num ||= Array.from({ length: PER * PER }, () => []))[x * PER + z].push(i); this.patch[x * PER + z].push(bed[3 * i] - x * T, bed[3 * i + 1], bed[3 * i + 2] - z * T, colourOf(i), ...q); }
    this.patch = this.patch.map((a) => new Float32Array(a)); this.whole = 0; for (let x = LO; x <= HI; x++) for (let z = LO; z <= HI; z++) this.whole += this.fresh(x, z).length / 8;
    this.f = new Float32Array(8 * cap); this.col = new Uint8Array(cap); this.on = new Uint8Array(cap); this.born = new Int32Array(cap); this.rows = new Float32Array(8 * cap); this.first = null; this.deep = null; this.hid = new Uint8Array(cap); this.born9 = 0; this.clear();
  }
  fresh(x, z) { return this.patch[mod(x, PER) * PER + mod(z, PER)]; }
  clear(M) { this.born9 = 0; this.kept = new Map(this.first || []); this.loaded = new Map(); this.moved = new Set(this.kept.keys()); this.free = []; for (let i = this.cap - 1; i >= 0; i--) this.free.push(i); this.on.fill(0); this.f.fill(0); for (let i = 0; i < this.cap; i++) { this.f[8 * i + 1] = -500; this.f[8 * i + 3] = -3; } this.o = [0, 0]; this.k = 0; this.live = 0; this.changes = []; this.ver = 0; this.extra = new Set(); this.G.empty(M); }
  // the balls of a tile as they lie now: kept, or the patch
  lies(k) { return this.kept.get(k) || this.fresh(...tileOf(k)); }
  // how many balls there are in the whole yard (it must never change)
  count() { let n = this.whole + this.live; for (const k of new Set([...this.loaded.keys(), ...this.kept.keys()])) { n -= this.fresh(...tileOf(k)).length / 8; if (!this.loaded.has(k)) n += this.kept.get(k).length / 8; } return n; }
  // load what is near ([x, z, radius]...), let go of what is far and asleep
  roam(spots, step) {
    const want = new Set(), far = (x, z, e) => spots.every((s) => Math.hypot((x + 0.5) * T - s[0], (z + 0.5) * T - s[1]) > s[2] + e); let k = 0; const R = this.rows;
    for (const s of spots) for (let x = Math.floor((s[0] - s[2]) / T); x <= Math.floor((s[0] + s[2]) / T); x++) for (let z = Math.floor((s[1] - s[2]) / T); z <= Math.floor((s[1] + s[2]) / T); z++) if (x >= LO && x <= HI && z >= LO && z <= HI && !far(x, z, 0)) want.add((x - LO) * SIDE + z - LO);
    for (const t of this.extra) want.add(t); this.extra.clear(); const v = this.ver + 1;   // (and the ground under a ball that flew off)
    if (step % 10 === 0) {   // put away: which balls lie in which tile, as they are now
      const go = [...this.loaded.keys()].filter((t) => !want.has(t) && far(...tileOf(t), 1.5)); if (go.length) { const in_ = new Map(go.map((t) => [t, []])), busy = new Set(); const f = this.f;
        for (let i = 0; i < this.cap; i++) { if (!this.on[i]) continue; let t = keyOf(f[8 * i] + this.o[0], f[8 * i + 2] + this.o[1]); if (!this.loaded.has(t)) t = this.close(f[8 * i] + this.o[0], f[8 * i + 2] + this.o[1]); const a = in_.get(t); if (!a) continue; if (f[8 * i + 3] >= 0) busy.add(t); a.push(i); }
        for (const [t, a] of in_) { if (busy.has(t)) continue; const [x, z] = tileOf(t); if (this.moved.has(t) && !this.forget) { const b = new Float32Array(8 * a.length); a.forEach((i, j) => { b.set(f.subarray(8 * i, 8 * i + 8), 8 * j); b[8 * j] += this.o[0] - x * T; b[8 * j + 2] += this.o[1] - z * T; b[8 * j + 3] = this.col[i]; }); this.kept.set(t, b); }
          for (const i of a) { R.fill(0, 8 * k, 8 * k + 8); R[8 * k + 3] = i; k++; this.on[i] = 0; this.free.push(i); f[8 * i + 1] = -500; f[8 * i + 3] = -3; } this.live -= a.length; this.loaded.delete(t); this.changes.push([t, 0, v]); this.ver = v; } } }
    if (k) { this.G.edit(R, k); k = 0; } let recolour = false; this.full = false;
    for (const t of want) { if (this.loaded.has(t)) continue; const b = this.lies(t), n = b.length / 8, [x, z] = tileOf(t), plain = this.deep && !this.kept.has(t) && !this.stirred(x, z), num = this.num[mod(x, PER) * PER + mod(z, PER)]; if (this.free.length < n) { this.full = true; break; }
      for (let j = 0; j < n; j++) { const i = this.free.pop(), px = b[8 * j] + x * T - this.o[0], pz = b[8 * j + 2] + z * T - this.o[1]; R.set([px, b[8 * j + 1], pz, i, b[8 * j + 4], b[8 * j + 5], b[8 * j + 6], b[8 * j + 7]], 8 * k++); this.f.set([px, b[8 * j + 1], pz, -1, b[8 * j + 4], b[8 * j + 5], b[8 * j + 6], b[8 * j + 7]], 8 * i); this.col[i] = b[8 * j + 3]; this.on[i] = 1; this.hid[i] = plain ? this.deep[num[j]] : 0; this.born[i] = step; }
      this.live += n; this.loaded.set(t, 1); this.changes.push([t, 1, v]); this.ver = v; recolour = true; }
    if (k) this.G.edit(R, k); return recolour;
  }
  // deep: which balls of the patch nobody can see (they needn't be drawn); a tile whose neighbour was stirred shows them all
  stirred(x, z) { for (let a = x - 1; a <= x + 1; a++) for (let b = z - 1; b <= z + 1; b++) if (a >= LO && a <= HI && b >= LO && b <= HI && this.moved.has((a - LO) * SIDE + b - LO)) return true; return false; }
  bare() { if (!this.deep || this.moved.size === this.born9) return false; this.born9 = this.moved.size; const f = this.f, o = this.o, m = new Map(); let any = false; for (let i = 0; i < this.cap; i++) { if (!this.hid[i]) continue; const x = Math.floor((f[8 * i] + o[0]) / T), z = Math.floor((f[8 * i + 2] + o[1]) / T), k = x * 1000 + z; let s = m.get(k); if (s === undefined) m.set(k, s = this.stirred(x, z)); if (s) { this.hid[i] = 0; any = true; } } return any; }
  // the loaded tile nearest to a ball that has rolled just off them
  close(x, z) { let best = -1, d = 1e9; for (const t of this.loaded.keys()) { const [a, b] = tileOf(t), e = Math.hypot((a + 0.5) * T - x, (b + 0.5) * T - z); if (e < d) { d = e; best = t; } } return best; }
  // 0 follows the machine, a whole number of tiles at a time. Gives back how far it went, or nothing
  follow(x, z) { if (Math.max(Math.abs(x - this.o[0]), Math.abs(z - this.o[1])) < 14) return null; const o = [Math.round(x / T) * T, Math.round(z / T) * T], d = [this.o[0] - o[0], this.o[1] - o[1]]; for (let i = 0; i < this.cap; i++) if (this.on[i]) { this.f[8 * i] += d[0]; this.f[8 * i + 2] += d[1]; } this.o = o; this.G.shift(d[0], d[1], [o[0], 0, o[1]]); return d; }
  // what came back from the chip for a step (o0: where 0 was then): the balls that did anything
  merge(r, step, o0) { const f = this.f, d = r.d, dx = o0[0] - this.o[0], dz = o0[1] - this.o[1]; for (let k = 0; k < r.n; k++) { const i = d[8 * k + 7], a = 8 * i, b = 8 * k; if (!this.on[i] || this.born[i] > step) continue; const x = d[b] + dx, z = d[b + 2] + dz; if (d[b + 3] >= 0 || Math.abs(f[a] - x) + Math.abs(f[a + 2] - z) + Math.abs(f[a + 1] - d[b + 1]) > 1e-4) { this.moved.add(keyOf(f[a] + this.o[0], f[a + 2] + this.o[1])); this.moved.add(keyOf(x + this.o[0], z + this.o[1])); }
      if (d[b + 3] >= 0) { const t = keyOf(x + this.o[0], z + this.o[1]); if (!this.loaded.has(t)) { const [tx, tz] = tileOf(t); for (let u = Math.max(LO, tx - 1); u <= Math.min(HI, tx + 1); u++) for (let w = Math.max(LO, tz - 1); w <= Math.min(HI, tz + 1); w++) this.extra.add((u - LO) * SIDE + w - LO); } }
      f[a] = x; f[a + 1] = d[b + 1]; f[a + 2] = z; f[a + 3] = d[b + 3]; f[a + 4] = d[b + 4]; f[a + 5] = d[b + 5]; f[a + 6] = d[b + 6]; f[a + 7] = Math.sqrt(Math.max(0, 1 - d[b + 4] ** 2 - d[b + 5] ** 2 - d[b + 6] ** 2)); } }
  // take some balls out before the start (where the machine stands)
  hole(inside) { for (let x = -3; x <= 2; x++) for (let z = -3; z <= 2; z++) { const b = this.fresh(x, z), a = []; for (let j = 0; j < b.length; j += 8) if (!inside(b[j] + x * T, b[j + 2] + z * T)) a.push(...b.subarray(j, j + 8)); if (a.length < b.length) { const k = (x - LO) * SIDE + z - LO; this.kept.set(k, new Float32Array(a)); this.moved.add(k); } } }
  // remember how everything lies now as the way it starts
  begin() { const at = new Map(); for (const t of this.loaded.keys()) if (this.moved.has(t)) at.set(t, []); for (let i = 0; i < this.cap; i++) if (this.on[i]) { const x = this.f[8 * i] + this.o[0], z = this.f[8 * i + 2] + this.o[1], t = keyOf(x, z), a = at.get(t); if (!a) continue; const [tx, tz] = tileOf(t); a.push(x - tx * T, this.f[8 * i + 1], z - tz * T, this.col[i], ...this.f.subarray(8 * i + 4, 8 * i + 8)); } this.first = [...at].map(([t, a]) => [t, new Float32Array(a)]); }
}
