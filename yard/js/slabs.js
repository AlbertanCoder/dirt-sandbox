// Cave-ins the mass way (Chapter 3, 19 Dec). Methods of Ground (ground.js), as walls.js. No drawing, no browser: node can run it.
// Real walls (audit_17dec/real_motion_notes.md, "Piece 3"): a crack opens along the top, then the wall goes as ONE slab, down in 0.4 to
// 1.1 s (damp soil slides down and out, dry firm soil topples), breaks where it lands into a few big blocks, and they stay: still within
// half a second, no bounce, no rolling. The old way packed the wedge with thousands of lumps that came down front first as a curtain of
// clods and kept moving for seconds. Here the wedge (walls.js wedge) is cut into a few blocks that come down together as one body, part
// where they land, and each block's dirt becomes loose ground where it lies (no lumps). The blocks stay drawn on the heap (slabdraw.js)
// until the bucket digs there.
// Only with ?mass=1 (E.stays) and E.blocky (&blocks=0: the old way). Soils that hardly stick (sand, glue under 8) keep the old way.
// The dirt is counted all the way: while a block falls its dirt is in b.ok (soil by soil, loose m3, as owed dirt) and b.ww (its water), and
// books() and water() count it.
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qaxis = (ax, t) => { const s = Math.sin(t / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(t / 2)]; };
export const rot = (q, v) => { const [x, y, z, w] = q, cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2]; return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)]; };
const unit = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const DIRS = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a || b || c) { const l = Math.hypot(a, b, c); DIRS.push([a / l, b / l, c / l]); }
export const PIECE = 0.11, FINES = 0.3, KEEP = Math.cbrt(1 - FINES);   // (about how big a block is, m3 of firm ground: real ones are 15 to 50 cm across. KEEP: how big a block is drawn once it has crumbled
// as it fell, across: the rest, about a third of it, lands as crumbs round it, as real slabs leave blocks in a bed of broken soil)
const sv = (v, s) => [v[0] * s, v[1] * s, v[2] * s];

export const SLABS = {
  // the wedge s lets go now. False: this soil keeps the old way
  slabGo(s) {
    const K = this.S.length, A = this.A, dx = this.dx, H = s.wall; let low = Infinity; for (const c of s.cells) low = Math.min(low, c[1]); low -= 0.02 * H;
    const k0 = this.kindAt(low + 0.4 * H), lv = this.lv(this.nat(low + 0.5 * H)), T0 = this.T[lv][k0]; if ((T0.glue || 0) < 8) return false;
    const cols = []; let vol = 0;
    for (const [j, y] of s.cells) {
      this.doomed[j] = 0; this.crack[j] = 0; this.walls.delete(j); const h = this.h(j); if (h <= y + 0.02) continue;
      const o = j * K, k1 = []; for (let k = 0; k < K; k++) k1.push(this.owk[o + k]); const w1 = this.oww[j], v1 = this.ow[j];
      this.take(j, y); const y2 = this.h(j), ok = new Float64Array(K); for (let k = 0; k < K; k++) { ok[k] = this.owk[o + k] - k1[k]; this.owk[o + k] = k1[k]; } const ww = this.oww[j] - w1; this.oww[j] = w1; this.ow[j] = v1;   // (what the take owed is the block's now, not the square's)
      if (h - y2 < 0.02) { for (let k = 0; k < K; k++) if (ok[k]) this.owe(j, k, ok[k]); this.oww[j] += ww; continue; }
      cols.push({ j, x: this.wx(j), z: this.wz(j), y: y2, h, ok, ww }); vol += (h - y2) * A;
    }
    const back = (list) => { for (const c of list) { for (let k = 0; k < K; k++) if (c.ok[k]) this.owe(c.j, k, c.ok[k]); this.oww[c.j] += c.ww; this.owed.add(c.j); } };   // (too little for a block: owed, as before, and it comes out as lumps)
    if (cols.length < 4 || vol < 0.03) { back(cols); return true; }
    // a few blocks: the wedge cut up round seeds at least 30 cm apart, each column of it split where it passes from one seed's part to the next
    const nb = Math.max(2, Math.min(32, Math.round(vol / PIECE))), seeds = [];
    for (let t = 0; seeds.length < nb && t < 400; t++) { const c = cols[Math.floor(this.rnd() * cols.length)], p = [c.x, c.y + this.rnd() * (c.h - c.y), c.z]; if (seeds.every((q) => ((q[0] - p[0]) * s.ez - (q[2] - p[2]) * s.ex) ** 2 + (q[1] - p[1]) ** 2 + 0.3 * ((q[0] - p[0]) * s.ex + (q[2] - p[2]) * s.ez) ** 2 > 0.05)) { p.push(0.12 * this.rnd() * this.rnd(), 0.15 + 0.5 * this.rnd(), (this.rnd() - 0.5) * 0.9); seeds.push(p); } }   /* (each seed: how far its piece reaches past the others, how much the depth counts, how its cut leans: no grid of crates, judge 19 Dec) */
    const B = seeds.map(() => ({ segs: [], ok: new Float64Array(K), ww: 0, vol: 0, c: [0, 0, 0] }));
    for (const c of cols) {
      const n = Math.max(1, Math.ceil((c.h - c.y) / dx)), dy = (c.h - c.y) / n; let cur = -1, y0 = c.y;
      for (let m = 0; m <= n; m++) {
        let b = -1; if (m < n) { const y = c.y + (m + 0.5) * dy; let best = Infinity; for (let i = 0; i < seeds.length; i++) { const q = seeds[i], a = q[0] - c.x, e = q[2] - c.z, la = a * s.ez - e * s.ex, up = q[1] - y + q[5] * la, d = la * la + up * up + q[4] * (a * s.ex + e * s.ez) ** 2 - q[3]; if (d < best) { best = d; b = i; } } }   // (the slab breaks across, along it and up it, and each piece goes right through it, wall face to sliding plane: plates, as real slabs break, not boulders. Was down it)
        if (b === cur) continue;
        if (cur >= 0) { const y1 = c.y + m * dy, f = (y1 - y0) / (c.h - c.y), bl = B[cur], v = (y1 - y0) * A; bl.segs.push([c.j, c.x, c.z, y0, y1]); for (let k = 0; k < K; k++) bl.ok[k] += c.ok[k] * f; bl.ww += c.ww * f; bl.vol += v; bl.c[0] += c.x * v; bl.c[1] += (y0 + y1) / 2 * v; bl.c[2] += c.z * v; }
        cur = b; y0 = c.y + m * dy;
      }
    }
    const list = [], own = new Set(cols.map((c) => c.j)), hx = dx / 2;
    for (const b of B) {
      if (!b.segs.length) continue; for (let c = 0; c < 3; c++) b.c[c] /= b.vol;
      const hull = []; let top = -Infinity; for (const [, x, z, y0, y1] of b.segs) { for (const y of [y0, y1]) for (const [a, e] of [[-hx, -hx], [hx, -hx], [hx, hx], [-hx, hx]]) hull.push([x + a - b.c[0], y - b.c[1], z + e - b.c[2]]); top = Math.max(top, y1 - b.c[1]); }
      const pts = DIRS.map((d) => { let best = -Infinity, o = null; for (const p of hull) { const v = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; if (v > best) { best = v; o = p; } } return o; }), r = Math.max(...hull.map((p) => Math.hypot(p[0], p[1], p[2])));
      let main = 0; for (let k = 1; k < K; k++) if (b.ok[k] > b.ok[main]) main = k; let firm = 0; for (let k = 0; k < K; k++) firm += b.ok[k] / this.S[k].swell;
      list.push(Object.assign(b, { id: (this.blockN = (this.blockN || 0) + 1), topKind: this.kindAt(-0.02), hull, pts: [...new Set(pts)], top, r, kind: main, sc: 1, crumbs: false, wet: firm > 1e-9 ? Math.max(0, Math.min(2, b.ww / firm)) : this.deep, p: b.c.slice(), q: [0, 0, 0, 1], pp: b.c.slice(), pq: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], state: 0, rest: 0, age: 0, born: this.k, own }));
    }
    if (!list.length) { back(cols); return true; }
    // it slides down its own sliding plane and out, the top tipping out a little (more when dry: it topples), speeding up as anything
    // sliding does. A block whose underside reaches the ground in front (the floor, or what fell before) stops there and is on its own
    const ex = s.ex, ez = s.ez, topple = lv === 0, a = s.angle || 1.05, piv = [s.x + ex * (s.D - 0.5 * dx), low + 0.02 * H, s.z + ez * (s.D - 0.5 * dx)];
    const sl = { piv, front: [piv[0], piv[2], ex, ez], ax: [ez, 0, -ex], dir: [ex * Math.cos(a), -Math.sin(a), ez * Math.cos(a)], acc: Math.max(2.5, 9.81 * (Math.sin(a) - 0.15 * Math.cos(a))), tip: topple ? 0.7 : 0.25, H, t: 0, blocks: list, own };
    for (const b of list) b.base = this.clear1(b, b.c, [0, 0, 0, 1], own, sl.front).map((v) => Math.min(0, v));   // (where it already touches at the start: only getting lower than that counts)
    this.falling.push(sl); for (const b of list) this.blocks.push(b); this.caved++; this.fallen += vol; this.ver++;
    return true;
  },
  // how high block b's lowest corner stands above the ground under it, at P turned q (not over the squares in skip)
  // (front: [x, z, ex, ez]: only ground out in front of the wall's foot counts; the unbroken ground beside the wedge is what it slides down past)
  // how high block b's lowest corner stands above the ground under it, at P turned q: [over the ground in front of the wall's foot, over the
  // wedge's own squares (the sliding plane it came off)]. The unbroken ground beside the wedge, behind the foot, is what it slides down past: not counted
  clear1(b, P, q, own, front) { let lo = Infinity, lp = Infinity; for (const v of b.pts) { const w = rot(q, sv(v, b.sc)), x = P[0] + w[0], z = P[2] + w[2], i = this.at(x, z), d = P[1] + w[1] - this.h(i); if (own.has(i)) lp = Math.min(lp, d); else if ((x - front[0]) * front[2] + (z - front[1]) * front[3] >= 0) lo = Math.min(lo, d); } return [lo, lp]; },
  // one step of the blocks: those still on the slab slide down and out with it; once down, each is on its own, falls, stops where it lands;
  // still for 6 steps (or 2.5 s on), its dirt becomes ground there. Lying blocks fade when the bucket digs by them
  blockStep() {
    const dt = 1 / 60;
    for (let q = this.falling.length - 1; q >= 0; q--) {
      const s = this.falling[q]; s.t++; const tt = s.t / 60, d = 0.5 * s.acc * tt * tt, sp = s.acc * tt, R = qaxis(s.ax, s.tip * d / s.H); let on = 0;
      for (const b of s.blocks) { if (b.state !== 0) continue; const r = rot(R, [b.c[0] - s.piv[0], b.c[1] - s.piv[1], b.c[2] - s.piv[2]]), P = [s.piv[0] + r[0] + s.dir[0] * d, s.piv[1] + r[1] + s.dir[1] * d, s.piv[2] + r[2] + s.dir[2] * d], [lo, lp] = this.clear1(b, P, R, s.own, s.front), low = Math.min(lo - b.base[0], lp - b.base[1]);
        b.pp = b.p; b.pq = b.q; b.age++; b.sc = Math.max(KEEP, 1 - (1 - KEEP) * s.t / 36); if (low < 0) P[1] += Math.min(-low, 0.015 + sp / 60); b.p = P; b.q = R;   /* (out of the ground at most 1.5 cm a step more than it fell, as a free block: lifting it by all of a deep overlap the step it breaks loose threw it up to half a metre in one step, 19 Dec) */
        if (lo < b.base[0] - 0.01 || lp < b.base[1] - 0.1 || s.t > 90) { b.state = 1; b.free = b.age; b.v = s.dir.map((c) => c * sp * 0.35); const w = s.tip * sp / s.H; b.w = [s.ax[0] * w + (this.rnd() - 0.5) * 0.8, (this.rnd() - 0.5) * 0.8, s.ax[2] * w + (this.rnd() - 0.5) * 0.8]; } else on++; }
      if (!on) this.falling.splice(q, 1);
    }
    for (const b of this.blocks) {
      if (b.state !== 1) continue; b.pp = b.p.slice(); b.pq = b.q.slice(); b.age++;
      b.v[1] -= 9.81 * dt; for (let c = 0; c < 3; c++) b.p[c] += b.v[c] * dt; const wl = Math.hypot(b.w[0], b.w[1], b.w[2]); if (wl > 1e-6) b.q = unit(qmul(qaxis([b.w[0] / wl, b.w[1] / wl, b.w[2] / wl], wl * dt), b.q));
      let low = Infinity, sx = 0, sz = 0; const hc = this.h(this.at(b.p[0], b.p[2])); for (const v of b.pts) { const w = rot(b.q, sv(v, b.sc)), d = b.p[1] + w[1] - this.h(this.at(b.p[0] + w[0], b.p[2] + w[2])); if (d < -0.12 && this.h(this.at(b.p[0] + w[0], b.p[2] + w[2])) > hc + 0.25) { const l = Math.hypot(w[0], w[2]) || 1; sx -= w[0] / l; sz -= w[2] / l; continue; } low = Math.min(low, d); }   /* (a corner deep in the ground is against a face beside it, not on top: it pushes the block away sideways, never up, or a block turning by a wall climbs it) */
      if (b.p[1] < hc) { b.p[1] = Math.min(hc, Math.max(b.p[1], b.pp[1]) + 0.015); if (b.v[1] < 0) b.v[1] = 0; low = Math.min(low, 0); }   /* (its middle in the ground, as dirt laid by the blocks round it rises under it: it comes up at most 1.5 cm a step above where it was. Put on top at once it popped up 0.1 to 0.4 m in one step; laid down where it was, its fill made the loose lumps on the heap creep, 19 Dec) */
      if (sx || sz) { const l = Math.hypot(sx, sz); b.p[0] += sx / l * 0.01; b.p[2] += sz / l * 0.01; const vn = b.v[0] * sx / l + b.v[2] * sz / l; if (vn < 0) { b.v[0] -= vn * sx / l; b.v[2] -= vn * sz / l; } b.w[1] *= 0.5; }
      const touch = low < 0.005; if (low < 0) { b.p[1] += Math.min(-low, 0.015 + Math.max(0, -b.v[1]) * dt); if (b.v[1] < 0) b.v[1] = 0; }   /* (out of the ground at most 1.5 cm a step more than it fell: a corner over the stepped sliding plane must not pop it up) */
      let steep = false; if (touch) { const x = b.p[0], z = b.p[2], d = this.dx, gx = (this.h(this.at(x + d, z)) - this.h(this.at(x - d, z))) / (2 * d), gz = (this.h(this.at(x, z + d)) - this.h(this.at(x, z - d))) / (2 * d), t = Math.hypot(gx, gz); if (t > 1.4 && b.age - (b.free || 0) < 15) { steep = true; const c = 1 / Math.sqrt(1 + t * t), a = 9.81 * (t * c - 0.8 * c); b.v[0] -= a * dt * gx / t; b.v[2] -= a * dt * gz / t; } else { b.v[0] *= 0.45; b.v[2] *= 0.45; } b.v[1] *= 0.5; for (let c = 0; c < 3; c++) b.w[c] *= 0.5; }   /* (on ground steeper than 40 degrees it slides on down; on gentler ground soil hitting soil stops) */   // (no bounce: soil hitting soil stops)
      b.rest = touch && !steep && Math.hypot(b.v[0], b.v[1], b.v[2]) < 0.1 && wl < 0.4 ? b.rest + 1 : 0; if (b.rest >= 4 || (touch && b.age - (b.free || 0) > 15) || b.age > 200) this.blockDown(b);   /* (a block that has touched down stops within a second: real ones are still in half a second) */
    }
    let lying = 0; for (let n = this.blocks.length - 1; n >= 0; n--) { const b = this.blocks[n]; if (b.state !== 2) continue; if (!b.fade && ((this.k - this.cutK < 6 && (b.p[0] - this.at0[0]) ** 2 + (b.p[2] - this.at0[2]) ** 2 < (b.r + 0.6) ** 2) || ++lying > 80)) b.fade = this.k; if (b.fade) { b.pp = b.p; b.pq = b.q; } if (b.fade && this.k - b.fade > 24) this.blocks.splice(n, 1); }
  },
  // a block has stopped: its dirt becomes ground under where each bit of it lies now. As fill (packed, 88%), not loose: a chunk of wall is
  // firm soil, and it stands as a chunk; laid loose it ran down its own heap as thousands of lumps. Sampled four times a column across and
  // twice a square up, then spread over the squares round each (a third stays), so a block lying aslant doesn't leave spikes and gaps
  blockDown(b) {
    this.crumble(b);   // (its crumbs come off as it comes to rest: they fall round its foot onto the heap its own dirt makes now, where they can be seen)
    const K = this.S.length, A = this.A, dx = this.dx, n = this.n; b.state = 2; b.down = this.k; b.pp = b.p.slice(); b.pq = b.q.slice(); let tot = 0; for (const s of b.segs) tot += s[4] - s[3]; if (tot <= 0) return;
    const got = new Map(), q4 = [[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]]; let mid = this.at(b.p[0], b.p[2]), lost = 0; if (this.edge(mid)) mid = b.segs[0][0]; const hm = this.h(mid);
    for (const [j, x, z, y0, y1] of b.segs) { const m1 = Math.max(1, Math.ceil(2 * (y1 - y0) / dx)), f = (y1 - y0) / tot / m1 / 4;
      for (let m = 0; m < m1; m++) for (const [a, e] of q4) { const r = rot(b.q, sv([x + a * dx - b.c[0], y0 + (m + 0.5) * (y1 - y0) / m1 - b.c[1], z + e * dx - b.c[2]], b.sc)); let i = this.at(b.p[0] + r[0], b.p[2] + r[2]); if (this.edge(i) || (this.h(i) > b.p[1] + r[1] + 0.15 && this.h(i) > hm + 0.25)) { lost += f; continue; } got.set(i, (got.get(i) || 0) + f); } }   /* (a bit of it in the ground beside, against a wall: it goes with the rest of the block, not on top of the wall) */
    if (lost > 0) { if (!got.size) b.sunk = true; const m = Math.ceil(0.7 * b.r / dx), disc = []; for (let c = -m; c <= m; c++) for (let a = -m; a <= m; a++) { const i = mid + a + c * n; if (Math.hypot(a, c) * dx <= 0.7 * b.r && !this.edge(i) && this.h(i) < hm + 0.25) disc.push(i); } if (!disc.length) disc.push(mid); for (const i of disc) got.set(i, (got.get(i) || 0) + lost / disc.length); }   /* (what was in the wall beside: spread round its middle) */
    const out = new Map(); for (const [i, f] of got) { let w = 0; const nb = []; for (let c = -1; c <= 1; c++) for (let a = -1; a <= 1; a++) { const j = i + a + c * n, u = a || c ? (a && c ? 0.5 : 1) : 0; if (u && !this.edge(j) && this.h(j) < this.h(i) + 0.15) { nb.push([j, u]); w += u; } } out.set(i, (out.get(i) || 0) + (w ? f / 3 : f)); if (w) for (const [j, u] of nb) out.set(j, (out.get(j) || 0) + f * 2 / 3 * u / w); }
    let firm = 0; for (let k = 0; k < K; k++) firm += b.ok[k] / this.S[k].swell;
    for (const [i, f] of out) { const o = i * K, was = this.fl[i]; let add = 0; for (let k = 0; k < K; k++) if (b.ok[k] > 0) { const t = b.ok[k] * f / A / this.S[k].swell; this.fk[o + k] += t; add += t; } this.fc[i] = was > 1e-9 ? (this.fc[i] * was + 88 * add) / (was + add) : 88; if (add > (b.maxAdd || 0)) { b.maxAdd = add; b.maxAt = i; } this.fl[i] = was + add; this.lw[i] += b.ww * f / A; this.faceOn[i] = 0; this.crack[i] = 0; this.wake(i); }
    b.sq = [...out.keys()]; b.ok.fill(0); b.ww = 0; this.ver++;
  },
  // a block hits the ground: what it lost crumbling (all but KEEP across) lands as loose crumbs in a ring round where it is, thickest a little
  // out from its middle, none past its reach and a half. Laid on flat ground (the floor, the foot of the heap), they lie where they land
  crumble(b) {
    if (b.crumbs) return; b.crumbs = true; b.sc = KEEP; const K = this.S.length, firm = b.ok.reduce((t, v, k) => t + v / this.S[k].swell, 0); if (firm <= 0) return;
    const n = Math.max(4, Math.min(90, Math.round(FINES * firm / 9e-4))), share = FINES / n, all = b.pts.map((v) => rot(b.q, sv(v, KEEP))), ys = all.map((v) => v[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), low = all.filter((v) => v[1] < y0 + 0.65 * (y1 - y0));   // (from its lower corners and edges, thrown out from its middle: they land round it, where they can be seen, not under it)
    for (let m = 0; m < n; m++) {
      const o = low[Math.floor(this.rnd() * low.length)], ol = Math.hypot(o[0], o[2]) || 1, a = Math.atan2(o[2] / ol, o[0] / ol) + (this.rnd() - 0.5) * 1.2, sp = 0.1 + 0.35 * this.rnd(), u = this.rnd(), ok = new Float64Array(K); for (let k = 0; k < K; k++) ok[k] = b.ok[k] * share;
      const ax = [this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5], al = Math.hypot(...ax) || 1;
      this.crumbs.push({ id: (this.crumbN = (this.crumbN || 0) + 1), p: [b.p[0] + o[0] * (0.95 + 0.15 * u) + Math.cos(a) * 0.04, b.p[1] + o[1] * (0.6 + 0.4 * u) + 0.02, b.p[2] + o[2] * (0.95 + 0.15 * u) + Math.sin(a) * 0.04], pp: null, q: [0, 0, 0, 1], pq: [0, 0, 0, 1], ax: ax.map((c) => c / al), wr: 4 + 8 * this.rnd(),
        v: [Math.cos(a) * sp, 0.15 * this.rnd(), Math.sin(a) * sp], r: 0.035 + 0.065 * this.rnd() ** 1.5, ok, ww: b.ww * share, kind: b.kind, wet: b.wet, state: 1, rest: 0, age: 0 });
    }
    for (const c of this.crumbs.slice(-n)) c.pp = c.p.slice();
    for (let k = 0; k < K; k++) b.ok[k] *= 1 - FINES; b.ww *= 1 - FINES; this.ver++;
  },
  // a crumb off the top of a cracked wall before it goes (walls.js): what take() owes is a crumb, not lumps. False: a soil that hardly sticks, the old way
  trickle(j, y, ex, ez) {
    const K = this.S.length, o = j * K, k0 = this.kindAt(y); if ((this.T[this.lv(this.nat(y))][k0].glue || 0) < 8) return false;
    if (ex === undefined) { let lo = Infinity; ex = ez = 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const g = this.h(j + a + b * this.n); if (g < lo) { lo = g; ex = a; ez = b; } } }   /* (no way out given: off the face towards the lowest square next to it) */
    const k1 = []; for (let k = 0; k < K; k++) k1.push(this.owk[o + k]); const w1 = this.oww[j], v1 = this.ow[j], h = this.h(j); this.take(j, y); const ok = new Float64Array(K); let firm = 0; for (let k = 0; k < K; k++) { ok[k] = this.owk[o + k] - k1[k]; this.owk[o + k] = k1[k]; firm += ok[k] / this.S[k].swell; }
    const ww = this.oww[j] - w1; this.oww[j] = w1; this.ow[j] = v1; if (firm <= 0) return true; let main = 0; for (let k = 1; k < K; k++) if (ok[k] > ok[main]) main = k; const ax = [this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5], al = Math.hypot(...ax) || 1;
    this.crumbs.push({ id: (this.crumbN = (this.crumbN || 0) + 1), p: [this.wx(j) + ex * 0.03, (h + y) / 2, this.wz(j) + ez * 0.03], pp: null, q: [0, 0, 0, 1], pq: [0, 0, 0, 1], ax: ax.map((c) => c / al), wr: 3 + 6 * this.rnd(), v: [ex * (0.2 + 0.3 * this.rnd()), 0, ez * (0.2 + 0.3 * this.rnd())], r: Math.max(0.02, Math.cbrt(firm / 2.5)), ok, ww, kind: main, wet: Math.max(0, Math.min(2, ww / firm)), state: 1, rest: 0, age: 0 });
    this.crumbs[this.crumbs.length - 1].pp = this.crumbs[this.crumbs.length - 1].p.slice(); this.ver++; return true;
  },
  // the crumbs: they fall, land, slide only down ground steeper than about 40 degrees, and stop dead (soil on soil: no bounce, no roll); stopped,
  // their dirt is ground there and they stay drawn on it until the ground there rises over them or drops away (dug), then sink away
  crumbStep() {
    const dt = 1 / 60, cr = this.crumbs; let lying = 0;
    for (let n = cr.length - 1; n >= 0; n--) {
      const c = cr[n];
      if (c.state === 2) { lying++; c.pp = c.p; c.pq = c.q; const g = this.h(c.i), up = g - c.g; if (!c.fade && up > 1.5 * c.r) { c.under = c.under || this.k; if (this.k - c.under > 60) cr.splice(n, 1); continue; } c.under = 0; if (!c.fade && (up < -0.04 || lying > 2500)) { c.fade = this.k; c.why = up < 0 ? 2 : 3; } else if (!c.fade) { const to = g + 0.45 * c.r; if (Math.abs(to - c.p[1]) > 1e-4) c.p = [c.p[0], c.p[1] + (to - c.p[1]) * 0.3, c.p[2]]; } if (c.fade && this.k - c.fade > 20) cr.splice(n, 1); continue; }   /* (the ground under it rising a little, crumbs landing round it: it rides up with it, as gently as the drawn ground eases up. A block's dirt landing on it: it stays where it is, covered by the ground as that eases up, and goes a second later when nobody can see it. The bucket digging under it: it sinks away) */   /* (the ground under it rising a little, crumbs landing round it: it rides up on it. A block landing on it, or the bucket: it sinks away) */
      c.pp = c.p.slice(); c.pq = c.q; c.age++; c.v[1] -= 9.81 * dt; c.q = unit(qmul(qaxis(c.ax, c.wr * dt), c.q));
      const nx = c.p[0] + c.v[0] * dt, nz = c.p[2] + c.v[2] * dt, ny = c.p[1] + c.v[1] * dt, here = this.h(this.at(c.p[0], c.p[2])), there = this.h(this.at(nx, nz));
      if (there > ny - c.r + 0.12 && there > here + 0.12) { c.p[1] = ny; c.v[0] *= -0.2; c.v[2] *= -0.2; } else c.p = [nx, ny, nz];   // (a wall beside: it stops against it, never climbs it)
      const i = this.at(c.p[0], c.p[2]), g = this.h(i); if (c.p[1] - 0.7 * c.r > g) continue;
      c.p[1] = g + 0.7 * c.r; if (c.v[1] < 0) c.v[1] = 0; c.wr *= 0.4;
      const d = this.dx, gx = (this.h(this.at(c.p[0] + d, c.p[2])) - this.h(this.at(c.p[0] - d, c.p[2]))) / (2 * d), gz = (this.h(this.at(c.p[0], c.p[2] + d)) - this.h(this.at(c.p[0], c.p[2] - d))) / (2 * d), t = Math.hypot(gx, gz);
      if (t > 1.5) { const k = 1 / Math.sqrt(1 + t * t), a = 9.81 * (t * k - 0.85 * k); c.v[0] = c.v[0] * 0.8 - a * dt * gx / t; c.v[2] = c.v[2] * 0.8 - a * dt * gz / t; c.rest = 0; } else { const f = 0.3; c.v[0] *= f; c.v[2] *= f; c.rest = Math.hypot(c.v[0], c.v[2]) < 0.1 ? c.rest + 1 : 0; }
      if (c.rest >= 3 || c.age > 25) this.crumbDown(c, i);
    }
  },
  // a crumb has stopped: its dirt goes into the ground round it, from the lowest square by it outwards two squares, as packed crumbs (80%)
  crumbDown(c, i) {
    const K = this.S.length, A = this.A, n = this.n; let lo = i; for (const d of [1, -1, n, -n]) if (!this.edge(i + d) && this.h(i + d) < this.h(lo)) lo = i + d;
    const g = this.h(lo), sq = []; let w = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const j = lo + x + y * n, u = 1 / (1 + x * x + y * y); if (!this.edge(j) && this.h(j) < g + 0.06) { sq.push([j, u]); w += u; } }
    for (const [j, u] of sq) { let add = 0; for (let k = 0; k < K; k++) if (c.ok[k] > 0) { const t = c.ok[k] * u / w / A / this.S[k].swell; this.fk[j * K + k] += t; add += t; } const was = this.fl[j]; this.fc[j] = was > 1e-9 ? (this.fc[j] * was + 80 * add) / (was + add) : 80; this.fl[j] = was + add; this.lw[j] += c.ww * u / w / A; this.wake(j); }
    c.ok.fill(0); c.ww = 0; c.state = 2; c.i = i; c.g = this.h(i); c.p[1] = Math.max(c.p[1] - 0.25 * c.r, c.g + 0.45 * c.r); c.pp = c.p; this.ver++;
  },
  // the dirt in blocks still coming down, soil by soil (m of firm ground over one square, as books() counts) and their water (as water() counts)
  inBlocks(v) { for (const b of [...this.blocks, ...this.crumbs]) if (b.state < 2) for (let k = 0; k < v.length; k++) v[k] += b.ok[k] / this.A / this.S[k].swell; return v; },
  blockWater() { let w = 0; for (const b of [...this.blocks, ...this.crumbs]) if (b.state < 2) w += b.ww; return w; },
};
