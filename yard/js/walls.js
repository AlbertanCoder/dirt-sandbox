// Why ground stands, and when it doesn't (methods of Ground, ground.js). No drawing, no browser: node can run it.
//   strength  every soil has a stickiness c (cohesion, kPa) and a friction angle phi (degrees): soils.js str. They go by how damp the ground is there, fade from a
//             fresh cut to an old one, and packing puts some back
//   limit     a face at B degrees, no flatter than phi, stands up to Hc = (4 c / weight) sin B cos phi / (1 - cos(B - phi)), times 0.67 for the crack that opens
//             behind it. A slope at phi or flatter holds at any height
//   faces     every edge with a drop in front of it is looked at four times a second: eight ways, from one square out to 4 m, so a long slope counts as well as a wall
//   wedge     one past its limit cracks along the top, crumbles, then everything above a plane at (B + phi) / 2 up from its foot comes down, the face first
//   fill      loose dirt packed to 90% or more is firm ground again, with its own packing kept (fk, fl, fc)
import { packedAt, strengthAt } from './soils.js?b=27ede1ba89';
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]], RAD = Math.PI / 180;
const FAR = [1, 2, 3, 4, 6, 8, 11, 14, 18, 23, 28, 34, 40, 48, 56, 64], PEEK = [1, 3, 8, 20, 40], LOW = 0.35;   // (how far out a foot is looked for, in squares; a drop under LOW metres is left to crumble)
export const CRACK = 0.67, CHUNK = 1.05, LIFT = 0.33;   // (what a tension crack leaves of the limit; about how much of a wedge comes down at once, m3; the thickest layer tracks pack right through, m)

// how high a face at B (radians) stands, m: c in kPa, phi in radians, weight in kN/m3
export const limit = (c, phi, B, weight = 19) => (B <= phi + 1e-6 ? Infinity : CRACK * 4 * c / weight * Math.sin(B) * Math.cos(phi) / (1 - Math.cos(B - phi)));

export const WALLS = {
  // ---- packed dirt. Compaction goes from 80% (as it fell) to 100%; undisturbed ground is about 88%, and traffic on it adds to that
  base(i) { return this.firm[i] + this.fl[i]; },   // (the top of what is firm: the ground itself, and packed fill on it)
  sort(i) { return this.fl[i] > 1e-6 ? this.mainF(i) : this.kindAt(this.firm[i] - 1e-4); },   // (which soil that is)
  mainF(i) { const K = this.S.length; let b = 0, m = -1; for (let k = 0; k < K; k++) if (this.fk[i * K + k] > m) { m = this.fk[i * K + k]; b = k; } return b; },
  compaction(i) { return this.loose[i] > 0.01 ? 80 + 20 * this.firmness(i) : this.fl[i] > 1e-6 ? this.fc[i] : 88 + 12 * this.hard[i]; },
  // how far traffic can pack the loose dirt here, 0 to 1 (80 to 100%): a layer up to 30 cm all the way, a thick one only near its top, and never when it is soaked
  packsTo(i) { const T = this.loose[i] + this.pack[i], s = this.S[this.main(i)]; let m = s.loose < 600 || T <= LIFT ? 1 : Math.max(0.1, 1 - 2.2 * (T - LIFT)); if (this.damp(i) > 1.6) m = Math.min(m, 0.47); return m; },
  // one belt over a square: each pass closes about half of what is left (80, 89, 94, 97%). A pass is over once nothing has borne on it for three quarters of a second
  roll(i, going) {
    const bare = this.loose[i] <= 0.01; if (bare && this.fl[i] <= 1e-6) return; const f = bare ? (this.fc[i] - 80) / 20 : this.firmness(i), gap = this.k - this.rolled[i]; if (going) this.rolled[i] = this.k; if (going && (gap > 45 || gap < 0)) this.goal[i] = f + 0.47 * (1 - f);
    if (bare) { const to = Math.min(this.goal[i], this.damp(i) > 1.6 ? 0.5 : 1); if (f < to) { const c = 80 + 20 * Math.min(to, f + 0.012), was = this.fc[i]; this.fl[i] *= was / c; this.fc[i] = c; this.ver++; } return; }
    const s = this.S[this.main(i)], to = Math.min(this.goal[i], this.packsTo(i)); if (f < to) this.squash(i, Math.min(0.0015, (to - f) * s.pack * (this.loose[i] + this.pack[i]) + 1e-5)); if (this.firmness(i) >= 0.5 && this.loose[i] > 0.02) this.bind(i);
  },
  // loose dirt that has been packed to 90% is firm ground now: fill. What was squeezed in stays in
  bind(i) {
    const K = this.S.length, o = i * K, L = this.loose[i], c = 80 + 20 * this.firmness(i), was = this.fl[i]; for (let k = 0; k < K; k++) { this.fk[o + k] += this.lk[o + k] / this.S[k].swell + this.hid[o + k]; this.lk[o + k] = this.hid[o + k] = 0; }
    this.fc[i] = (this.fc[i] * was + c * L) / (was + L); this.fl[i] = was + L; this.loose[i] = 0; this.pack[i] = 0; this.dent[i] = 0; this.faceOn[i] = 0; this.wake(i);
  },
  // loose dirt already squeezed together under a heap: c metres of it take up no room. It isn't packed for that: it stands and digs as loose dirt
  tuck(i, c) { const K = this.S.length, o = i * K, L = this.loose[i]; if (L < 2 * c) return; const r = c / L; for (let k = 0; k < K; k++) { const q = this.lk[o + k] * r; this.lk[o + k] -= q; this.hid[o + k] += q / this.S[k].swell; } this.loose[i] -= c; },
  // the top d metres of the fill are dug: owed as loose dirt, soil by soil (the water goes with the rest: take)
  takeFill(i, d) { const K = this.S.length, o = i * K, r = d >= this.fl[i] - 1e-9 ? 1 : d / this.fl[i], s = this.S[this.mainF(i)]; this.toil += d * this.A * s.cut * (1 + s.hard * Math.max(0, (this.fc[i] - 88) / 12)); for (let k = 0; k < K; k++) { const q = this.fk[o + k] * r; if (q > 0) { this.fk[o + k] = r === 1 ? 0 : this.fk[o + k] - q; this.owe(i, k, q * this.S[k].swell * this.A); } } if (r === 1) { this.fl[i] = 0; this.fc[i] = 0; } else this.fl[i] -= d; },

  // ---- strength. c and phi (radians) of the ground under square i from its firm top down H metres, each layer by its share, at an age (s): left in this.c_, this.p_, this.g_
  strength(i, H, age) {
    const T = this.base(i), low = T - H; let c = 0, p = 0, g = 0, left = H; const add = (t, q, w) => { c += t * q[0]; p += t * q[1]; g += t * w; left -= t; };
    const f = Math.min(H, this.fl[i]); if (f > 0) { const k = this.mainF(i); add(f, packedAt(k, this.damp(i), this.fc[i]), this.S[k].weight); }
    const F = this.firm[i], hard = this.hard[i]; for (const [k, a, b] of this.layers) { const y1 = Math.min(F, -a), y0 = Math.max(low, -b), t = y1 - y0; if (t <= 1e-9) continue; const w = this.nat((y0 + y1) / 2), q = strengthAt(k, w, age), s = this.S[k].weight; let u = hard > 0 ? Math.min(t, Math.max(0, y1 - F + 0.35)) : 0; if (u > 0) { const z = packedAt(k, w, 88 + 12 * hard), r = Math.max(0, Math.min(1, (hard - 0.17) / 0.4)); add(u, [q[0] + Math.max(0, z[0] - q[0]) * r, q[1] + Math.max(0, z[1] - q[1]) * r], s); } add(t - u, q, s); }
    const all = H - left; if (all < 1e-9) { this.c_ = 0; this.p_ = 30 * RAD; this.g_ = 19; return; } this.c_ = c / all; this.p_ = p / all * RAD; this.g_ = g / all;
  },
  // does it run like dry sand, with nothing to hold it
  runs(i) { if (this.fl[i] > 0.02) return packedAt(this.mainF(i), this.damp(i), this.fc[i])[0] < 0.3; const F = this.firm[i]; return strengthAt(this.kindAt(F - 1e-4), this.nat(F - 0.15), 0)[0] < 0.3; },
  // the worst face below the edge at square i, at an age: { H: how high, B: how steep (radians), D: how far out its foot is (m), can: how high it stands }, or null if there is none here
  worst(i, age) {
    const n = this.n, F = this.base(i), gx = i % n, gz = (i / n) | 0, R = this.R; let out = null, most = 0; if (F < -3) return null;
    for (const [a, b, l] of NB) {
      const s = a + b * n, w = l * this.dx, near = gx + 3 * a > 0 && gz + 3 * b > 0 && gx + 3 * a < n && gz + 3 * b < n ? (F - this.h(i + 3 * s)) / (3 * w) : 0; if (near < 0.12) continue; let up = 0; { const x = gx - 3 * a, z = gz - 3 * b; if (x >= 0 && z >= 0 && x < n && z < n) up = (this.base(i - 3 * s) - F) / (3 * w); }
      for (const d of FAR) { const x = gx + d * a, z = gz + d * b; if (x < 1 || z < 1 || x > n - 2 || z > n - 2) break; const j = i + d * s, H = F - Math.max(this.h(j), this.cover[j] - 0.5 * R), t = H / (d * w); if (H < LOW || t < 0.3 || up > 0.5 * t || (d > 3 && near < 0.4 * t)) continue;   // (the ground still climbs behind it: the edge is further up. Or it is flat in front of it: further out)
        const B = Math.atan(t); this.strength(i, H, age); const can = limit(this.c_, this.p_, B, this.g_); if (H / can > most || !out) { most = H / can; out = { H, B, D: d * w, can, phi: this.p_, a, b }; } }
    } return out;
  },
  // is there an edge here worth keeping an eye on (quick: run over the whole yard every two seconds, and on every square that changes)
  edgy(i) {
    const n = this.n, F = this.base(i), gx = i % n, gz = (i / n) | 0; if (F < -2.84 || gx < 4 || gz < 4 || gx > n - 5 || gz > n - 5) return false;
    for (let k = 0; k < 8; k++) { const q = NB[k], a = q[0], b = q[1], s = 3 * (a + b * n), w = q[2] * this.dx, near = (F - this.h(i + s)) / (3 * w); if (near < 0.12) continue; const up = (this.base(i - s) - F) / (3 * w); for (const d of PEEK) { const x = gx + d * a, z = gz + d * b; if (x < 1 || z < 1 || x > n - 2 || z > n - 2) break; const H = F - this.h(i + d * (a + b * n)), t = H / (d * w); if (H >= LOW && t >= 0.3 && up <= 0.5 * t && (d <= 3 || near >= 0.4 * t)) return true; } } return false;
  },
  watch(i) { if (!this.walls.has(i) && !this.doomed[i] && !this.edge(i) && this.edgy(i)) this.walls.set(i, this.age); },
  // ---- faces grow old: one that will be past its limit by the time its warning is over starts to crack now. Spoil within a metre of the edge, or a machine beside it, takes off what it can stand
  ageing() {
    this.age += this.fast / 60; { const t = this.k % 120; for (let i = t; i < this.N; i += 120) this.watch(i); } const m = this.mach, turn = this.k % 15;
    for (const [i, t0] of this.walls) {
      if (i % 15 !== turn) continue; if (this.doomed[i]) { this.walls.delete(i); continue; } const age = this.age - t0; if (age < 0) continue; const warn = this.S[this.sort(i)].warn || 2, f = this.worst(i, age + warn); if (!f) { this.walls.delete(i); continue; } if (this.slabs.length > 5) continue;
      if (f.can < 20) { const x = this.wx(i), z = this.wz(i), by = m ? Math.max(0, 1 - Math.max(0, Math.hypot(x - m[0], z - m[1]) - 2) / 1.5) : 0; f.can = f.can * (0.97 + 0.08 * this.rag[i]) - Math.min(0.8 * f.can, this.spoil(i, f.H, f.a, f.b) + 0.9 * by); }
      if (f.H >= f.can) { const r = f.H / Math.max(0.02, f.can); this.wedge(i, f, Math.max(0.8, warn * Math.min(1, 1.3 / r)) / this.fast); continue; }   // (the further past its limit, the sooner)
      // a steep old face sheds a crumb now and then, unless it is packed hard
      if (f.H > 0.5 && f.B > 1 && this.compaction(i) < 95 && this.rnd() < 0.0015 * this.fast && this.free.length > 400) { this.take(i, this.h(i) - 0.04 - 0.06 * this.rag[i]); for (const [a, b] of NB) { const j = i + a + b * this.n; if (!this.walls.has(j) && !this.edge(j)) this.walls.set(j, t0); } }
    }
  },
  // what the dirt lying behind the edge takes off it, m: its mean height within a metre of the edge, on the side away from the drop (a, b: which way that is), twice its weight against the ground's own
  spoil(i, H, ax, az) { let v = 0, c = 0; const n = this.n, gx = i % n, gz = (i / n) | 0, F = this.base(i); for (const r of [0.25, 0.55, 0.95]) for (const [a, b, l] of NB) { if (a * ax + b * az >= 0) continue; const d = Math.round(r / this.dx / l), x = gx + a * d, z = gz + b * d; if (x < 0 || z < 0 || x >= n || z >= n) continue; const j = z * n + x; if (this.base(j) < F - 0.3 * H) continue; c++; v += this.loose[j]; } return c ? 1.5 * v / c : 0; },
  // a face past its limit: the whole wedge above its sliding plane is marked out, and goes after its warning (s)
  wedge(i, { H, B, D, phi }, lead) {
    const x = this.wx(i), z = this.wz(i); for (const s of this.slabs) if (Math.hypot(s.x - x, s.z - z) < 0.6 * s.len) return; const n = this.n, dx = this.dx, F = this.base(i), low = F - H;
    let ex = 0, ez = 0; for (const r of [0.25, 0.5 * D, D]) if (r > 0.1) for (let q = 0; q < 48; q++) { const c = Math.cos(q * Math.PI / 24), s = Math.sin(q * Math.PI / 24), d = F - this.h(this.at(x + r * c, z + r * s)); if (d > 0.15 * H) { ex += c * Math.min(d, H); ez += s * Math.min(d, H); } } const e = Math.hypot(ex, ez); if (e < 1e-3) return; ex /= e; ez /= e;   // (which way is out)
    const S = this.S[this.kindAt(F - 0.6 * H)], slope = Math.tan((B + phi) / 2), W = H / slope, len = Math.min(3, Math.max(0.8, H * (S.slab || 1) * (0.7 + 0.5 * this.rnd()))), cells = [], w = Math.ceil((Math.hypot(W, len / 2) + 0.3) / dx), gx0 = i % n, gz0 = (i / n) | 0;
    // only dirt with the hole open in front of it can fall: past a corner of the pit there is solid ground, not air
    const front = new Map(), open = (t) => { const c = Math.round(t / dx); if (!front.has(c)) { let o = false; for (let d = 0.02; d < D + 0.5 && !o; d += dx) o = this.h(this.at(x - ez * c * dx + ex * d, z + ex * c * dx + ez * d)) < F - 0.5 * H; front.set(c, o); } return front.get(c); };
    const p1 = this.rnd() * 6.3, p2 = this.rnd() * 6.3, p3 = this.rnd() * 6.3, wander = (t) => 1 + 0.06 * Math.sin(3 * t + p1) + 0.025 * Math.sin(8 * t + p2) + 0.01 * Math.sin(19 * t + p3);   // (no crack runs straight, but it bends, it doesn't zigzag: steps from square to square stood as fins on the face and spikes along the lip)
    for (let b = -w; b <= w; b++) for (let a = -w; a <= w; a++) { const gx = gx0 + a, gz = gz0 + b; if (gx < 2 || gz < 2 || gx > n - 3 || gz > n - 3) continue; const j = gz * n + gx; if (this.doomed[j]) continue; const X = a * dx, Z = b * dx, d = D - (X * ex + Z * ez), t = Z * ex - X * ez, s = Math.abs(t) / (len / 2); if (s > 1 || d < 0 || !open(t)) continue;
      const u = d / (W * (1 - 0.6 * s ** 3) * wander(t) * (0.99 + 0.02 * this.rag[j])), y = low + H * (0.02 + 0.98 * u); if (u > 1 || this.base(j) < y + 0.03) continue; cells.push([j, y, u]); }
    if (cells.length < 6) return; cells.sort((p, q) => p[2] - q[2]); let v = 0; for (const [j, y] of cells) { v += (this.h(j) - y) * this.A; this.doomed[j] = 1; } if (v < 0.02) { for (const [j] of cells) this.doomed[j] = 0; return; }
    const T = lead * (0.85 + 0.3 * this.rnd()); this.slabs.push({ x, z, ex, ez, len, cells, wall: H, W, D, vol: v, angle: (B + phi) / 2, down: 0, born: this.k, t: this.k + Math.round(60 * T) });
  },
  // the marked wedges: a crack opens along the back of each and crumbs trickle, then it comes down, the face first and the rest close behind
  crackAndFall(solid) {
    for (let q = this.slabs.length - 1; q >= 0; q--) {
      const s = this.slabs[q], u = (this.k - s.born) / Math.max(1, s.t - s.born);
      if (u < 1) {
        if (u > 0.12 && this.k % 3 === 0) { const c = Math.min(1, (u - 0.12) / 0.6); for (const [j, , v] of s.cells) if ((1 - v) * s.W < 0.1 && this.crack[j] < c && this.loose[j] < 0.02) this.crack[j] = c; this.ver++; let b = null, bh = -1e9; for (let t = 0; t < 12; t++) { const c = s.cells[Math.floor(this.rnd() * s.cells.length)], d = Math.max(0, c[2] * s.W - s.D), g = this.h(c[0]) + 0.7 * Math.max(0, 0.22 - d) + 0.09 * this.rag[c[0]]; if (d < 0.22 * (0.5 + this.rag[c[0]]) && g > bh && this.h(c[0]) > c[1] + 0.1) { bh = g; b = c; } } if (b && !(this.stays && this.blocky && this.trickle(b[0], this.h(b[0]) - 0.04, s.ex, s.ez))) this.take(b[0], this.h(b[0]) - 0.04); } continue; }   // (the edge wears round: the highest bit nearest the face goes first)
      if (this.stays && this.blocky && this.k >= this.next1 && this.slabGo(s)) { this.slabs.splice(q, 1); this.next1 = this.k + 240; break; }   // (mass: the whole wedge comes down as one slab in a few blocks, slabs.js, and the next waits 4 s: real walls go one slab at a time. Chapter 3, 19 Dec; &blocks=0 the old way)
      const slow = (this.most || 6000) < 3000; const room = this.free.length >= this.cap * (s.down ? 0.33 : 0.45); if (!room) this.need = this.k; if (this.k < this.next1 || !room || this.awake - this.load > (slow ? 2500 : s.down ? 9000 : 6000)) { s.t = Math.min(s.t, this.k); s.born = this.k - 1e6; continue; }   // (as much at once as the chip can carry, and the rest of one already coming down sooner than a new one; what lies asleep and what the bucket holds don't count)
      const left = Math.max(0.3, s.vol - s.down), part = slow ? 0.6 * CHUNK : CHUNK, size = left / Math.max(1, Math.round(left / part)) + 0.01; let v = 0, m = 0; const cols = []; while (m < s.cells.length && v < size) { const [j, y, u1] = s.cells[m++], h = this.h(j); this.doomed[j] = 0; this.crack[j] = 0; this.walls.delete(j); if (h > y + 0.02) { v += (h - y) * this.A; this.take(j, y); this.drop[j] = 60; cols.push([j, y, h, Math.max(0, (u1 - 0.6) / 0.4)]); } }
      const u0 = s.cells[0][2], u2 = s.cells[m - 1][2], gone = s.cells.splice(0, m); this.breakUp(cols, solid, 1, [0, 1, 0], 0.5 + 0.25 * this.rnd());   // (even shares, so no scrap is left hanging; it comes off in pieces as big as that soil breaks into)
      // it slides out as it breaks: broken dirt needs more room than it left, and the room is in front of it, down the slope
      const g = Math.ceil(((u2 - u0) * s.W + 0.06) / this.dx), dx = Math.round(s.ex * g), dz = Math.round(s.ez * g); if (v > 0) for (const [j] of gone) { const to = j + dx + dz * this.n; if (to > 0 && to < this.N && !this.edge(to) && this.h(to) < this.up[j] - 0.3) this.slide(j, to, 0.55); }
      if (v > 0.02 && !s.down) this.caved++; s.down += v; this.fallen += v; this.ver++; const done = !s.cells.length; if (done) this.slabs.splice(q, 1); this.next1 = this.k + (done ? 45 : 14); break;
    }
  },
};
