// Lumps lying in loose dirt (drawing only: the dirt grids and their books are untouched).
// Real loose dirt in sun is made of lumps: deep shadow between them and bright sunlit tops (in the yardstick's video
// frames the darkest tenth of a dirt pile's pixels sits near 20 of 255 and the brightest near 170; a smooth surface with
// a photo on it reaches only about 50 to 130). So every patch of loose dirt carries real 3D lumps, fist size down to
// crumbs with a few up to a football, partly buried, casting real shadows from the sun.
//   - Where: the grid is cut into squares of about 10 cm; each square may hold one lump, at a spot, size, shape and turn
//     fixed by its own numbers, so the same dirt always shows the same lumps (and pictures repeat exactly).
//   - When: only where the loose dirt is deep enough to hold it (about half the lump's size); dug away, slid off or run
//     thin, the lump goes; covered, it rides up with the surface.
//   - Worked out again only round what changed (the grid's dirty rectangle).
// makeLumps(THREE, grid, opt): opt.geos (the clod shapes: [till, till, topsoil crumb]), opt.mat (their material),
//   opt.max (lumps per shape), opt.colour(i, topShare, out) (the loose dirt's colour at cell i into a THREE.Color),
//   opt.seed; opt.height(x, z) (optional: the drawn surface's height, when it is not the grid's own); opt.small (optional: the same shapes made plainer) and opt.smallR (radius in metres, default 0.03): lumps
//   smaller than that use the plain shapes and cast no shadow (theirs would be a dot or two in the shadow map, read as
//   speckle, and they were most of the cost: 6100 lumps on nine piles took 4.5 ms a frame). Returns { meshes, update(rect), count() }.
//   opt.maxSmall (lumps per plain shape, default opt.max); opt.minR (no lumps smaller than this: the dump yard, seen from
//   10 m and more, skips the crumbs). opt.midR (optional): lumps from smallR up to this use the plain shapes too, but cast
//   their shadows (80 corners a copy, drawn twice, were the cost: nine pad piles 2.0-2.1 ms with full shapes, about 1 ms
//   plain); only the big ones keep the broken full shapes.
// A full pool: the squares it turned away are kept in a list per shape and placed as soon as lumps elsewhere free room
// (checker batch 36: on phones the later yard heaps stayed bare for good, 25 of 1128 lumps on the sixth).
// Only the copies that changed go to the graphics chip, and each pool is skipped when its grid is out of view.
export function makeLumps(THREE, g, opt) {
  const { nx, nz, dx } = g, B = Math.max(1, Math.round(0.1 / dx)), nbx = Math.ceil(nx / B), nbz = Math.ceil(nz / B), nb = nbx * nbz;
  const MAX = opt.max || 3000, seed = (opt.seed || 0) >>> 0, DENS = opt.density ?? 0.55, MIN_R = opt.minR || 0;
  let SIZE_K = opt.sizeK ?? 0.06;   // (the biggest lump's radius is 0.012 m + this: a football at 0.06. opt.sizeK, setK: the dig's own ground, js/main.js)
  const slotOf = new Int32Array(nb).fill(-1), shapeOf = new Int8Array(nb).fill(-1);
  const NS = opt.geos.length, SMALL_R = opt.smallR ?? 0.03, MID_R = opt.small && opt.midR > SMALL_R ? opt.midR : 0;
  const geos = opt.small ? opt.geos.concat(opt.small, MID_R ? opt.small : []) : opt.geos;   // full (shadow), plain (none), plain (shadow)
  // the whole grid, as tall as dirt can stand on it: the pools' bounds for skipping them when out of view
  const x0 = g.wx(0), x1 = g.wx(nx - 1), z0 = g.wz(0), z1 = g.wz(nz - 1);
  const bound = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, 1.5, (z0 + z1) / 2), Math.hypot((x1 - x0) / 2, (z1 - z0) / 2, 4.5));
  const pools = geos.map((geo, k) => {
    const cap = k >= NS && k < 2 * NS ? (opt.maxSmall || MAX) : MAX;
    const m = new THREE.InstancedMesh(geo, opt.mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.castShadow = k < NS || k >= 2 * NS; m.receiveShadow = true; m.count = 0;
    m.boundingSphere = bound.clone(); m.frustumCulled = true;   // (three keeps a set boundingSphere; it is never worked out from the copies)
    return { m, cap, bin: new Int32Array(cap), n: 0, dirty: false, lo: cap, hi: -1, wait: [] };
  });
  const pend = new Int8Array(nb);   // a square turned away by a full pool: its shape + 1 (it sits in that pool's wait list)
  // a wait list without its stale entries and repeats (a square that left and came back is listed again)
  const compact = (p, k) => { const seen = new Set(); p.wait = p.wait.filter((b) => pend[b] === k + 1 && !seen.has(b) && seen.add(b)); };
  const touch = (p, s) => { if (s < p.lo) p.lo = s; if (s > p.hi) p.hi = s; p.dirty = true; };
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), C = new THREE.Color();
  // a bin's own numbers, 0..1
  const h = (b, k) => { let x = Math.imul(b ^ seed, 0x9E3779B1) ^ Math.imul(k + 1, 0x85EBCA77); x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 12; x = Math.imul(x, 0x297A2D39); x ^= x >>> 15; return (x >>> 0) / 4294967296; };
  const remove = (b) => {
    const s = slotOf[b]; if (s < 0) return;
    const p = pools[shapeOf[b]], last = p.n - 1;
    if (s !== last) {
      const mb = p.bin[last];
      p.m.instanceMatrix.array.copyWithin(16 * s, 16 * last, 16 * last + 16);
      p.m.instanceColor.array.copyWithin(3 * s, 3 * last, 3 * last + 3);
      p.bin[s] = mb; slotOf[mb] = s; touch(p, s);
    }
    p.n--; slotOf[b] = -1; shapeOf[b] = -1; p.dirty = true;
  };
  const place = (b) => {
    const bx = b % nbx, bz = (b / nbx) | 0;
    const was = pend[b]; pend[b] = 0;   // looked at again now: a stale entry in a wait list is passed over
    if (h(b, 0) >= DENS) return remove(b);
    const cx = Math.min(nx - 1, bx * B + Math.floor(h(b, 1) * B)), cz = Math.min(nz - 1, bz * B + Math.floor(h(b, 2) * B)), i = cz * nx + cx;
    const L = g.loose[i], r = 0.012 + SIZE_K * Math.pow(h(b, 3), 2.6);
    if (r < MIN_R || !(L >= 0.02 && L >= 0.45 * r) || (g.sandOn && g.lsand[i] > 0.5 * L)) return remove(b);   // sand: no clods
    const top = L > 0 ? Math.min(1, g.ltop[i] / L) : 0, shape = (top > 0.5 ? 2 : (h(b, 4) < 0.5 ? 0 : 1)) + (opt.small && r < SMALL_R ? NS : r < MID_R ? 2 * NS : 0);
    if (shapeOf[b] !== shape) remove(b);
    let s = slotOf[b], p = pools[shape];
    if (s < 0) {
      if (p.n >= p.cap) {   // full: wait for room. Listed once (checker batch 37: re-listed every time it was looked at,
        // a trickle onto a full pile grew a list to 3.8 million in a minute and the frame that freed room took 35 ms)
        if (was !== shape + 1) { p.wait.push(b); if (p.wait.length > 2 * p.cap + 4096) compact(p, shape); }
        pend[b] = shape + 1; return;
      }
      s = p.n++; p.bin[s] = b; slotOf[b] = s; shapeOf[b] = shape;
    }
    touch(p, s);
    const x = g.wx(cx) + (h(b, 5) - 0.5) * dx, z = g.wz(cz) + (h(b, 6) - 0.5) * dx;
    P.set(x, (opt.height ? opt.height(x, z) : g.heightAt(x, z)) - 0.4 * r, z);
    Q.setFromEuler(E.set(h(b, 7) * 6.283, h(b, 8) * 6.283, h(b, 9) * 6.283));
    S.set(r * (0.8 + 0.4 * h(b, 10)), r * (0.7 + 0.3 * h(b, 11)), r * (0.8 + 0.4 * h(b, 12)));
    M.compose(P, Q, S); M.toArray(p.m.instanceMatrix.array, 16 * s);
    opt.colour(i, top, C); C.multiplyScalar(0.8 + 0.25 * h(b, 13)); C.toArray(p.m.instanceColor.array, 3 * s);
  };
  function update(r) {
    if (!r || r.x0 > r.x1) return;
    const b0x = Math.max(0, Math.floor((r.x0 - 1) / B)), b1x = Math.min(nbx - 1, Math.floor((r.x1 + 1) / B));
    const b0z = Math.max(0, Math.floor((r.z0 - 1) / B)), b1z = Math.min(nbz - 1, Math.floor((r.z1 + 1) / B));
    for (let bz = b0z; bz <= b1z; bz++) for (let bx = b0x; bx <= b1x; bx++) place(bz * nbx + bx);
    pools.forEach((p, k) => {   // room freed in a full pool: the squares waiting for it, oldest first
      if (!p.wait.length || p.n >= p.cap) return;
      const list = p.wait; p.wait = [];
      let j = 0;
      for (; j < list.length && p.n < p.cap; j++) if (pend[list[j]] === k + 1) place(list[j]);
      for (; j < list.length; j++) if (pend[list[j]] === k + 1) p.wait.push(list[j]);
    });
    for (const p of pools) if (p.dirty) {
      p.m.count = p.n;
      // three sends a pool's ranges only on a frame it draws the pool, then clears them itself. A range still waiting (the
      // pool out of view since) is widened to take the new one in, never thrown away (checker batch 37: heaps tipped in
      // the yard while looking elsewhere came back with 1470 of 3342 lumps drawn where they used to be)
      if (p.hi >= p.lo) for (const a of [p.m.instanceMatrix, p.m.instanceColor]) {
        const s0 = p.lo * a.itemSize, s1 = (p.hi + 1) * a.itemSize, ur = a.updateRanges;
        if (ur.length) { let lo = s0, hi = s1; for (const u of ur) { lo = Math.min(lo, u.start); hi = Math.max(hi, u.start + u.count); } ur.length = 1; ur[0].start = lo; ur[0].count = hi - lo; }
        else a.addUpdateRange(s0, s1 - s0);
        a.needsUpdate = true;
      }
      p.lo = p.cap; p.hi = -1; p.dirty = false;
    }
  }
  return { meshes: pools.map((p) => p.m), update, setK: (v) => { SIZE_K = v; }, count: () => pools.reduce((a, p) => a + p.n, 0), waiting: () => pools.reduce((a, p, k) => a + p.wait.filter((b) => pend[b] === k + 1).length, 0) };
}

// Chunks in a cut face (drawing only, like the lumps above). The grid draws a wall cut in firm ground as one smooth strip
// from its top edge to its foot; a real one is broken, with chunks standing out of it and fallen ones at its foot. So
// wherever the firm ground (the bank) drops by more than 6 cm from one cell to the next (steeper than 50 degrees), the 10 cm square there carries
// chunks stuck half into the face, one for about every 13 cm of its height (at most PER), and a fallen one or two at
// its foot. Each chunk's spot, size and turn are fixed by its square's own numbers, so the same cut always shows the
// same chunks; cut further, the face's chunks are placed again. Worked out again only round what changed.
// makeFaceLumps(THREE, grid, opt): opt.geos (the chunk shapes), opt.mat, opt.max (chunks per shape), opt.seed,
//   opt.height(x, z) (the drawn surface's height), opt.colour(i, y, out) (the cut ground's colour at cell i, height y);
//   opt.small (optional: the same shapes made plainer, for chunks under opt.midR, default 6 cm); opt.max: chunks in all
//   (default 3000; past that the oldest go first).
//   Returns { meshes, update(rect), count() }.
export function makeFaceLumps(THREE, g, opt) {
  const { nx, nz, dx } = g, B = Math.max(1, Math.round(0.1 / dx)), nbx = Math.ceil(nx / B), nbz = Math.ceil(nz / B);
  const PER = 11, TOE = 2, K = PER + TOE, MAX = opt.max || 3000, seed = (opt.seed || 0) >>> 0, NS = opt.geos.length;
  const MID_R = opt.small ? (opt.midR ?? 0.06) : 0;   // chunks smaller than this take the plain shapes (fewer corners: the cost)
  const MIN_DROP = 0.06;   // 50 degrees between two cells
  const x0 = g.wx(0), x1 = g.wx(nx - 1), z0 = g.wz(0), z1 = g.wz(nz - 1);
  const bound = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), Math.hypot((x1 - x0) / 2, (z1 - z0) / 2, 4.5));
  const pools = (opt.small ? opt.geos.concat(opt.small) : opt.geos).map((geo) => {
    const m = new THREE.InstancedMesh(geo, opt.mat, MAX);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.castShadow = true; m.receiveShadow = true; m.count = 0;
    m.boundingSphere = bound.clone(); m.frustumCulled = true;
    return { m, bin: new Int32Array(MAX), n: 0, dirty: false, lo: MAX, hi: -1 };
  });
  const slots = new Map();   // chunk (square * K + k) -> pool * MAX + slot
  // at most MAX chunks in all (checker 49: a 20-minute dig made 6250 faces' worth, 2.6 ms a frame, and the pools filled for
  // good): a new chunk past that takes the place of the one placed longest ago, on a face the dig has long left
  let total = 0, clock = 0, age = [], head = 0;
  const stamp = new Map();   // chunk -> when it was last placed (its entry in age[] is live while they match)
  const touch = (p, s) => { if (s < p.lo) p.lo = s; if (s > p.hi) p.hi = s; p.dirty = true; };
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), C = new THREE.Color();
  const h = (b, k) => { let x = Math.imul(b ^ seed, 0x9E3779B1) ^ Math.imul(k + 1, 0x85EBCA77); x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 12; x = Math.imul(x, 0x297A2D39); x ^= x >>> 15; return (x >>> 0) / 4294967296; };
  const remove = (v) => {
    const at = slots.get(v); if (at === undefined) return;
    const p = pools[(at / MAX) | 0], s = at % MAX, last = p.n - 1;
    if (s !== last) {
      const mv = p.bin[last];
      p.m.instanceMatrix.array.copyWithin(16 * s, 16 * last, 16 * last + 16);
      p.m.instanceColor.array.copyWithin(3 * s, 3 * last, 3 * last + 3);
      p.bin[s] = mv; slots.set(mv, pools.indexOf(p) * MAX + s); touch(p, s);
    }
    p.n--; slots.delete(v); stamp.delete(v); total--; p.dirty = true;
  };
  const evictOldest = () => {
    while (head < age.length) { const v = age[head], c = age[head + 1]; head += 2; if (stamp.get(v) === c) { remove(v); break; } }
    if (head > 4096 && head * 2 > age.length) { age = age.slice(head); head = 0; }   // drop the spent front now and then
  };
  const put = (v, shape, x, y, z, r, i, ry) => {
    let at = slots.get(v);
    if (at !== undefined && ((at / MAX) | 0) !== shape) { remove(v); at = undefined; }
    const p = pools[shape];
    let s;
    if (at === undefined) {
      if (total >= MAX) evictOldest();
      if (total >= MAX || p.n >= MAX) return;
      s = p.n++; p.bin[s] = v; slots.set(v, shape * MAX + s); total++;
      stamp.set(v, ++clock); age.push(v, clock);
      if (age.length - head > 16 * MAX) {   // mostly spent entries (chunks gone since): keep only the live ones, oldest first
        const keep = []; for (let j = head; j < age.length; j += 2) if (stamp.get(age[j]) === age[j + 1]) keep.push(age[j], age[j + 1]);
        age = keep; head = 0;
      }
    } else s = at % MAX;
    touch(p, s);
    P.set(x, y, z);
    Q.setFromEuler(E.set(h(v, 7) * 6.283, ry, h(v, 9) * 6.283));
    S.set(r * (0.8 + 0.4 * h(v, 10)), r * (0.6 + 0.4 * h(v, 11)), r * (0.8 + 0.4 * h(v, 12)));
    M.compose(P, Q, S); M.toArray(p.m.instanceMatrix.array, 16 * s);
    opt.colour(i, y, C); C.multiplyScalar(0.78 + 0.3 * h(v, 13)); C.toArray(p.m.instanceColor.array, 3 * s);
  };
  const bank = g.bank, loose = g.loose;
  const place = (b) => {
    const bx = b % nbx, bz = (b / nbx) | 0;
    // the biggest drop in the square from a firm cell to its neighbour
    let D = 0, hi = -1, lo = -1;
    for (let cz = bz * B; cz < Math.min(nz, bz * B + B); cz++) for (let cx = bx * B; cx < Math.min(nx, bx * B + B); cx++) {
      const i = cz * nx + cx; if (loose[i] > 0.02) continue;
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = cx + ox, zz = cz + oz; if (xx < 2 || zz < 2 || xx >= nx - 2 || zz >= nz - 2) continue;
        const j = zz * nx + xx, d = bank[i] - bank[j] - (g.heave ? g.heave[j] : 0);   // (g.heave: ground the grain dig still draws up over what it has taken, as high as it is drawn: js/main.js groundPatch bkh. The code checker, 9 Dec)
        if (d > D) { D = d; hi = i; lo = j; }
      }
    }
    // (opt.live(cell), optional, 0 to 1: how much the ground is being broken there just now. No chunks where it is not
    // (under 0.15), smaller as it fades: none stay stuck in the walls of a hole the dig has left)
    const RK = opt.live ? (hi >= 0 ? opt.live(hi) : 0) : 1;
    const n = D > MIN_DROP && RK > 0.15 ? Math.min(PER, Math.max(1, Math.round(D / 0.13))) : 0;
    if (!n) { for (let k = 0; k < K; k++) remove(b * K + k); return; }
    const xh = g.wx(hi % nx), zh = g.wz((hi / nx) | 0), xl = g.wx(lo % nx), zl = g.wz((lo / nx) | 0);
    const ux = (xh - xl) / dx, uz = (zh - zl) / dx;   // into the face, level
    const hv = g.heave ? g.heave[lo] : 0, yl = bank[lo] + loose[lo] + hv, top = opt.height(xh, zh);
    for (let k = 0; k < K; k++) {
      const v = b * K + k;
      if (k < PER && k >= n) { remove(v); continue; }
      if (h(v, 0) < 0.12) { remove(v); continue; }   // not every spot: gaps between the chunks
      const along = (h(v, 1) - 0.5) * B * dx, sh = h(v, 4) < 0.5 ? 0 : Math.min(NS - 1, 1), plain = (r) => sh + (r < MID_R ? NS : 0);
      if (k < PER) {   // stuck in the face: at its share of the height, its middle a little into the face
        const t = (k + 0.15 + 0.7 * h(v, 2)) / n, y = bank[lo] + hv + t * D, r = (0.035 + 0.085 * Math.pow(h(v, 3), 1.5)) * RK;
        if (y > top - 0.4 * r) { remove(v); continue; }   // the face's top edge broke away here
        const into = t * dx + 0.3 * r;   // the drawn face leans back a cell over its height; the chunk's middle a little in
        put(v, plain(r), xl + ux * into - uz * along, y, zl + uz * into + ux * along, r, hi, h(v, 8) * 6.283);
      } else {   // fallen at the foot, up to 30 cm out from it
        const out = 0.04 + 0.26 * h(v, 2) * h(v, 2), r = (0.03 + 0.06 * Math.pow(h(v, 3), 1.4) * Math.min(1, D / 0.6)) * RK;
        const x = xl - ux * out - uz * along * 1.5, z = zl - uz * out + ux * along * 1.5;
        put(v, plain(r), x, opt.height(x, z) - 0.35 * r, z, r, lo, h(v, 8) * 6.283);
      }
    }
  };
  function update(r) {
    if (!r || r.x0 > r.x1) return;
    // a square's chunks hang on the bank 1 cell round it, and its fallen ones lie up to about 32 cm out (checker 49: a
    // floor dug or filled there kept them at the old height): redo the squares that far round the change
    const R = 2 + Math.ceil(0.33 / dx);
    const b0x = Math.max(0, Math.floor((r.x0 - R) / B)), b1x = Math.min(nbx - 1, Math.floor((r.x1 + R) / B));
    const b0z = Math.max(0, Math.floor((r.z0 - R) / B)), b1z = Math.min(nbz - 1, Math.floor((r.z1 + R) / B));
    for (let bz = b0z; bz <= b1z; bz++) for (let bx = b0x; bx <= b1x; bx++) place(bz * nbx + bx);
    for (const p of pools) if (p.dirty) {
      p.m.count = p.n;
      if (p.hi >= p.lo) for (const a of [p.m.instanceMatrix, p.m.instanceColor]) {   // as in makeLumps: widen a waiting range, never drop it
        const s0 = p.lo * a.itemSize, s1 = (p.hi + 1) * a.itemSize, ur = a.updateRanges;
        if (ur.length) { let lo = s0, hi = s1; for (const u of ur) { lo = Math.min(lo, u.start); hi = Math.max(hi, u.start + u.count); } ur.length = 1; ur[0].start = lo; ur[0].count = hi - lo; }
        else a.addUpdateRange(s0, s1 - s0);
        a.needsUpdate = true;
      }
      p.lo = MAX; p.hi = -1; p.dirty = false;
    }
  }
  return { meshes: pools.map((p) => p.m), update, count: () => pools.reduce((a, p) => a + p.n, 0) };
}
