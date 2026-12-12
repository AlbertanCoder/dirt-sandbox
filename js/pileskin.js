// The pile skin (PLAN_RUN3 step 4, the owner 5 Dec: "lumpy clod surface on the pile itself, like the truck box").
// The yard's ground is drawn one point per 10 cm cell, too coarse for clods: a dumped pile read as a smooth cone.
// Real dumped loads (Documents/Dirt Sandbox/References - real piles; autopilot/research/run3_step4_piles_real.md) are
// clods all over, fist to football size (about a tenth to a sixth of the pile's height), crumbs between, dark creases.
// So over the yard's loose dirt only, a finer mesh in tiles (16 cells square, each cell split S x S) whose heights are the
// yard's drawn surface (bilinear) plus broken clod plates (loadlook.js plates: 20 cm clods, 7 cm crumbs) scaled by how
// deep the loose dirt is and its earth share (sand stays smooth: the look by material). Drawing only: the books, the
// physics and what clods land on are untouched. Colours, the clod shading (aDirt) and the sky shade (aAO) are the
// yard's own, read off the same points, with the creases darker. ?skin=0 turns it off.
import { plates } from './loadlook.js?b=7c9866f644';

// rounded clods in 3D (cellular): the nearest and second-nearest of a jittered lattice of points in (x, y, z); a point
// deep inside its cell sits on a clod's dome, where two cells meet is a crack. 3D so a clod on a 40 deg face is a lump,
// not a flat plate stretched down the slope (the owner, 5 Dec: the plates read as cliffs). Returns 0 (crack) .. about 1.
const hu = (a, b, c, s) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ s; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function cobble(X, Y, Z, c, seed, keep = 1) {
  const x = X / c, y = Y / c, z = Z / c, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let d1 = 9, d2 = 9, h1 = 0;
  for (let i = ix - 1; i <= ix + 1; i++) for (let j = iy - 1; j <= iy + 1; j++) for (let k = iz - 1; k <= iz + 1; k++) {
    const px = i + hu(i, j, k, seed), py = j + hu(i, j, k, seed + 1), pz = k + hu(i, j, k, seed + 2);
    const d = (x - px) * (x - px) + (y - py) * (y - py) + (z - pz) * (z - pz);
    if (d < d1) { d2 = d1; d1 = d; h1 = hu(i, j, k, seed + 3); } else if (d < d2) d2 = d;
  }
  const e = Math.sqrt(d2) - Math.sqrt(d1);   // 0 on the crack, up to about 0.7 in a clod's middle
  const t = Math.min(1, e / CRACK[0]);
  // keep < 1: only that share of the cells is a clod; the rest sink to crumbly fill (a third of the height)
  const q = keep >= 1 ? h1 : h1 < 1 - keep ? -1 : (h1 - (1 - keep)) / keep;
  return t * (2 - t) * (q < 0 ? 0.3 * CLOD_VAR[0] : CLOD_VAR[0] + (1 - CLOD_VAR[0]) * q);   // a rounded rise from the crack, each clod its own height
}
export const CLOD_VAR = [0.4];
export const CRACK = [0.7];   // how far (in cells) a clod rises from its crack (0.35 was so sharp the pushed-out surface folded over)
export const PUSH = [0.45];    // the push's share along the slope's normal (the rest straight up): 1 folded the mesh under the clods
export const CLOD_KEEP = [0.5];   // the share of the middle-size cells that are clods (the rest crumbly fill)   // the lowest clod's height as a share of the tallest (v2 0.65 read "too even")
// a smooth 3D value noise, -1..1 (the pile's big bulges and slumped lobes)
function vn3(X, Y, Z, c, seed) {
  const x = X / c, y = Y / c, z = Z / c, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const h = (a, b, d) => 2 * hu(ix + a, iy + b, iz + d, seed) - 1, l = (p, q, t) => p + (q - p) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), sx), l(h(0, 1, 0), h(1, 1, 0), sx), sy), l(l(h(0, 0, 1), h(1, 0, 1), sx), l(h(0, 1, 1), h(1, 1, 1), sx), sy), sz);
}
// the pile's shape broken up (the owner, 5 Dec, v3 "still too even", all of it): bulges and slumped lobes about a metre
// across, standing out up to BULGE[0] m on a deep pile (scaled down where the pile is thin), and the toe lumpy
export const BULGE = [0.22, 1.1];
// the skin's colour: damp (x the yard's loose colour), mottle (+-), subsoil patches (share), dry tops (share)
export const COLOUR = { damp: 0.68, mottle: 0.15, sub: 0.5, dry: 0.3 };
const SUBSOIL = [0.3, 0.15, 0.055];   // orange-tan subsoil, as the vertex colours are (linear)   // height (m), size (m)
// a slow 2D value noise 0..1 (which patches of the pile have the big clods)
function patchy(X, Z, c, seed) {
  const x = X / c, z = Z / c, ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz), h = (i, k) => hu(i, 0, k, seed);
  const a = h(ix, iz), b = h(ix + 1, iz), cc = h(ix, iz + 1), d = h(ix + 1, iz + 1);
  return a + (b - a) * sx + (cc - a) * sz + (a - b - cc + d) * sx * sz;
}

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const SKIN_A = [0.13, 0.05];   // (v1 flat plates 0.12 / 0.04 scored 7-8 "too weak")   // clod and crumb plate heights (m)
export const SKIN_C = [0.24, 0.09];    // clod and crumb sizes (m)
export const SKIN_DARK = { k: 5, lo: 0.5, hi: 1.15 };
export const SKIN_MODE = [1];   // 1: rounded 3D clods (cobble); 0: the flat plates of step 1 v1
export const SKIN_TILT = [0];   // how much each clod's top leans (loadlook's 0.55 drew sharp crags on a 40 deg face: flat-topped)   // the crease shading: 1 + k x relief (m), held to lo..hi

export function makePileSkin(THREE, scene, patch, opt = {}) {
  const g = patch.g, nx = g.nx, nz = g.nz, S = opt.sub || 3, T = 16, perFrame = opt.perFrame || 3, budget = opt.budget || 3;
  const TX = Math.ceil((nx - 1) / T), TZ = Math.ceil((nz - 1) / T), M = T * S + 1;
  const { hd, cols, dl, ao } = patch, mat = patch.mesh.material;
  if (opt.a) SKIN_A[0] = opt.a[0], SKIN_A[1] = opt.a[1];
  if (opt.c) SKIN_C[0] = opt.c[0], SKIN_C[1] = opt.c[1];
  if (opt.dark) SKIN_DARK.k = opt.dark;
  if (opt.tilt != null) SKIN_TILT[0] = opt.tilt;
  if (opt.mode != null) SKIN_MODE[0] = opt.mode;
  if (opt.keep != null) CLOD_KEEP[0] = opt.keep;
  if (opt.crack != null) CRACK[0] = opt.crack;
  if (opt.push != null) PUSH[0] = opt.push;
  if (opt.bulge) BULGE[0] = opt.bulge[0], BULGE[1] = opt.bulge[1];
  if (opt.colour) Object.assign(COLOUR, opt.colour);
  const tiles = new Array(TX * TZ).fill(null), dirty = new Uint8Array(TX * TZ), queue = [];
  const off = (SKIN_MODE[0] ? 0.8 : 1.3) * (SKIN_A[0] + SKIN_A[1]);   // lift so the plates' hollows stay over the 10 cm surface under them

  function mark(r) {   // r in cells (inclusive); 6 cells round it: the sky shade (aAO) changes that far out
    const a = Math.max(0, Math.floor((r.x0 - 6) / T)), b = Math.min(TX - 1, Math.floor((r.x1 + 6) / T));
    const c = Math.max(0, Math.floor((r.z0 - 6) / T)), d = Math.min(TZ - 1, Math.floor((r.z1 + 6) / T));
    for (let tz = c; tz <= d; tz++) for (let tx = a; tx <= b; tx++) {
      const t = tz * TX + tx;
      if (tiles[t] && tiles[t].mesh.visible && !hasPile(tx, tz)) { tiles[t].mesh.visible = false; continue; }   // its pile is gone (start over): at once
      if (!dirty[t] && (tiles[t] || hasPile(tx, tz))) { dirty[t] = 1; queue.push(t); }
    }
  }
  function hasPile(tx, tz) {
    for (let z = tz * T; z <= Math.min(nz - 1, tz * T + T); z++) for (let x = tx * T; x <= Math.min(nx - 1, tx * T + T); x++)
      if (g.loose[z * nx + x] > 0.03) return true;
    return false;
  }
  function makeTile() {
    const geo = new THREE.BufferGeometry(), n = M * M;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    geo.setAttribute('aDirt', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(n), 1));
    const idx = new Uint32Array((M - 1) * (M - 1) * 6);
    for (let v = 0, k = 0; v < M - 1; v++) for (let u = 0; u < M - 1; u++) {
      const a = v * M + u, b = a + 1, c = a + M, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    if (opt.order) mesh.renderOrder = opt.order;   // (drawn before the ground under it, so the hidden ground's pixels are skipped: opt.order -1)
    scene.add(mesh);
    return { mesh, geo, q: new Float32Array((M + 2) * (M + 2) * 3), r: new Float32Array((M + 2) * (M + 2)), k: new Float32Array((M + 2) * (M + 2)) };
  }
  // bilinear read of a per-cell array (k values a cell) at grid coordinates (fx, fz)
  function lerp(arr, k, j, fx, fz, out) {
    const ix = Math.min(nx - 2, Math.floor(fx)), iz = Math.min(nz - 2, Math.floor(fz)), tx = fx - ix, tz = fz - iz, i = iz * nx + ix;
    const w0 = (1 - tx) * (1 - tz), w1 = tx * (1 - tz), w2 = (1 - tx) * tz, w3 = tx * tz;
    for (let c = 0; c < k; c++) out[j + c] = w0 * arr[i * k + c] + w1 * arr[(i + 1) * k + c] + w2 * arr[(i + nx) * k + c] + w3 * arr[(i + nx + 1) * k + c];
  }
  const one = new Float32Array(1);
  // the skin's height and its clod relief at grid coordinates (fx, fz); rel: the relief alone, for the crease shading
  let rel = 0, relK = 0, relC = 0, bnx = 0, bny = 1, bnz = 0;   // relC: the clods' own relief about its middle (shading)   // bn: the 10 cm surface's normal there
  function heightAt(fx, fz) {
    fx = Math.max(0, Math.min(nx - 1, fx)); fz = Math.max(0, Math.min(nz - 1, fz));
    lerp(hd, 1, 0, fx, fz, one); const base = one[0];
    lerp(g.loose, 1, 0, fx, fz, one); const L = one[0];
    rel = -0.01; relK = 0; relC = 0; bnx = 0; bny = 1; bnz = 0;   // bare: a centimetre under the yard's own surface, which shows
    if (L <= 0.02) return base + rel;
    lerp(g.lsand, 1, 0, fx, fz, one); const sand = Math.min(1, one[0] / L);
    const e = Math.min(fx, fz, nx - 1 - fx, nz - 1 - fz);
    const k = smooth(0.02, 0.25, L) * (1 - sand) * Math.min(1, e / 3);
    if (k <= 0) return base + rel;
    relK = k;
    const X = g.x0 + fx * g.dx, Z = g.z0 + fz * g.dx;
    if (SKIN_MODE[0]) {   // the clods stand out from the slope, not straight up (straight up, a clod on a 40 deg face is a fin)
      const ax = Math.max(0, fx - 0.5), bx = Math.min(nx - 1, fx + 0.5), az = Math.max(0, fz - 0.5), bz = Math.min(nz - 1, fz + 0.5);
      lerp(hd, 1, 0, bx, fz, one); let gx = one[0]; lerp(hd, 1, 0, ax, fz, one); gx = (gx - one[0]) / ((bx - ax) * g.dx || 1);
      lerp(hd, 1, 0, fx, bz, one); let gz = one[0]; lerp(hd, 1, 0, fx, az, one); gz = (gz - one[0]) / ((bz - az) * g.dx || 1);
      const l = Math.hypot(gx, 1, gz), p = PUSH[0]; bnx = -p * gx / l; bny = (1 - p) + p / l; bnz = -p * gz / l;
      const m = Math.hypot(bnx, bny, bnz); bnx /= m; bny /= m; bnz /= m;
    }
    if (SKIN_MODE[0]) {   // the lumps sit round the surface: crack at -0.6 a, a clod's top at +0.4 a (so the middle is near 0)
      // sizes mixed (the owner, v2 "too even"): big clods (1.5x) in patches, middle ones elsewhere, crumbs over all
      const w = smooth(0.4, 0.7, patchy(X, Z, 1.3, 53));
      const mid = SKIN_A[0] * (1 - 0.45 * w) * (cobble(X, base, Z, SKIN_C[0], 71, CLOD_KEEP[0]) - 0.35);
      const big = w > 0.01 ? w * 1.5 * SKIN_A[0] * (cobble(X + 7.3, base, Z - 2.9, 1.6 * SKIN_C[0], 97, 0.6) - 0.35) : 0;
      const lobe = BULGE[0] * smooth(0.05, 0.7, L) * 0.5 * (1 + 0.65 * vn3(X, base * 1.4, Z, BULGE[1], 31) + 0.35 * vn3(X + 5.1, base * 1.4, Z - 2.3, 0.45 * BULGE[1], 37));   // outward only (a dip let the 10 cm surface show through: checker)
      const toe = 0.6 * Math.min(L, 0.2) * (1 - smooth(0.1, 0.4, L)) * Math.max(0, vn3(X, 0, Z, 0.35, 43));   // lumps along the foot
      // more variety (tweak 1 of 2 after "too even"): smoother slumped patches where the clods sink in, and a few very big
      // clods (70 cm, one cell in four) anywhere, standing well out
      const calm = 1 - 0.7 * smooth(0.55, 0.8, patchy(X - 4.2, Z + 6.1, 0.9, 61));
      const huge = SKIN_A[0] * 1.6 * (cobble(X + 11.3, base, Z + 4.7, 0.7, 103, 0.25) - 0.2);
      relC = k * (calm * (mid + big) + huge + SKIN_A[1] * (0.6 + 0.4 * calm) * (cobble(X + 3.1, base, Z + 1.7, SKIN_C[1], 89) - 0.5));
      rel = Math.max(0.004, relC + k * off + lobe + toe);   // never under the 10 cm surface drawn below it
    } else { relC = k * (plates(X, Z, SKIN_C[0], SKIN_A[0], 71, SKIN_TILT[0]) + plates(X + 3.1, Z + 1.7, SKIN_C[1], SKIN_A[1], 89, SKIN_TILT[0])); rel = relC + k * off; }
    return base + rel;
  }
  function build(t) {
    const tx = t % TX, tz = (t / TX) | 0;
    let tile = tiles[t];
    if (!hasPile(tx, tz)) { if (tile) tile.mesh.visible = false; return; }
    if (!tile) tile = tiles[t] = makeTile();
    tile.mesh.visible = true;
    const geo = tile.geo, P = geo.getAttribute('position').array, N = geo.getAttribute('normal').array, C = geo.getAttribute('color').array;
    const U = geo.getAttribute('uv').array, D = geo.getAttribute('aDirt').array, A = geo.getAttribute('aAO').array, W = M + 2;
    const fx0 = tx * T, fz0 = tz * T;
    // every point (and a ring round the tile, for the normals): the 10 cm surface pushed out along its normal by the relief
    const Q = tile.q, R = tile.r;
    for (let v = -1; v <= M; v++) for (let u = -1; u <= M; u++) {
      const fx = Math.max(0, Math.min(nx - 1, fx0 + u / S)), fz = Math.max(0, Math.min(nz - 1, fz0 + v / S)), y = heightAt(fx, fz), b = y - rel, o = (v + 1) * W + u + 1;   // (clamped: the last tiles run past the yard's edge)
      Q[3 * o] = g.x0 + fx * g.dx + bnx * rel; Q[3 * o + 1] = b + bny * rel; Q[3 * o + 2] = g.z0 + fz * g.dx + bnz * rel;
      R[o] = relC; tile.k[o] = relK;   // the clods' relief about its middle (about -0.1..0.1 m), for the crease shading
    }
    for (let v = 0; v < M; v++) for (let u = 0; u < M; u++) {
      const j = v * M + u, fx = Math.min(nx - 1, fx0 + u / S), fz = Math.min(nz - 1, fz0 + v / S), o = (v + 1) * W + u + 1, r = R[o];
      const X = Q[3 * o], Z = Q[3 * o + 2];
      P[3 * j] = X; P[3 * j + 1] = Q[3 * o + 1]; P[3 * j + 2] = Z; U[2 * j] = X / 1.9; U[2 * j + 1] = Z / 1.9;
      const l0 = 3 * (o - 1), r0 = 3 * (o + 1), d0 = 3 * (o - W), u0 = 3 * (o + W);
      const ax = Q[r0] - Q[l0], ay = Q[r0 + 1] - Q[l0 + 1], az = Q[r0 + 2] - Q[l0 + 2];
      const bx = Q[u0] - Q[d0], by = Q[u0 + 1] - Q[d0 + 1], bz = Q[u0 + 2] - Q[d0 + 2];
      let cx = by * az - bz * ay, cy = bz * ax - bx * az, cz = bx * ay - by * ax; const l = Math.hypot(cx, cy, cz) || 1;
      if (cy < 0) { cx = -cx; cy = -cy; cz = -cz; }
      N[3 * j] = cx / l; N[3 * j + 1] = cy / l; N[3 * j + 2] = cz / l;
      lerp(cols, 3, 3 * j, fx, fz, C);
      // the creases between clods darker, the clod tops a touch lighter (as the box load: loadlook)
      if (r !== 0) { const m = Math.max(SKIN_DARK.lo, Math.min(SKIN_DARK.hi, 1 + SKIN_DARK.k * r)); C[3 * j] *= m; C[3 * j + 1] *= m; C[3 * j + 2] *= m; }
      // colour (tweak 2 of 2; real dumped loads: dark damp earth, orange-tan subsoil in hand-to-plate patches, light and
      // dark clods side by side, the tops the sun dries paler and greyer): only on the clodded skin (relK > 0 there)
      const kk = tile.k[o];
      if (kk > 0) {
        const mot = 1 + COLOUR.mottle * (patchy(X * 1.0, Z * 1.0, 0.22, 211) - 0.5) * 2;   // clod-to-clod light and dark
        let cr = C[3 * j] * COLOUR.damp * mot, cg = C[3 * j + 1] * COLOUR.damp * mot, cb = C[3 * j + 2] * COLOUR.damp * mot;
        const sub = COLOUR.sub * smooth(0.8, 0.9, patchy(X + 9.7, Z - 3.3, 0.17, 223)) * kk;   // a patch of subsoil
        cr += (SUBSOIL[0] * mot - cr) * sub; cg += (SUBSOIL[1] * mot - cg) * sub; cb += (SUBSOIL[2] * mot - cb) * sub;
        const up = smooth(0.8, 0.97, N[3 * j + 1]) * COLOUR.dry * kk;   // facing the sky: dried paler and greyer
        const grey = (cr + cg + cb) / 3;
        cr += (grey * 1.25 - cr) * up; cg += (grey * 1.2 - cg) * up; cb += (grey * 1.12 - cb) * up;
        C[3 * j] = cr; C[3 * j + 1] = cg; C[3 * j + 2] = cb;
      }
      lerp(dl, 3, 3 * j, fx, fz, D);
      lerp(ao, 1, j, fx, fz, A);
    }
    for (const name of ['position', 'normal', 'color', 'uv', 'aDirt', 'aAO']) geo.getAttribute(name).needsUpdate = true;
    geo.computeBoundingSphere();
  }
  patch.onDirty.push(mark);
  mark({ x0: 0, x1: nx - 1, z0: 0, z1: nz - 1 });
  return {
    tiles,
    // rebuild up to perFrame waiting tiles (the oldest first); everything waiting when all = true (tests, pictures)
    // (a tile costs about 3 ms on a desktop: a budget a frame, at least one tile, so a tip never stalls a frame: checker)
    update(all = false) {
      const t0 = performance.now();
      let n = all ? queue.length : Math.min(perFrame, queue.length);
      while (n-- > 0) { const t = queue.shift(); dirty[t] = 0; build(t); if (!all && performance.now() - t0 > budget) break; }
    },
    // 3: the drawn surface's height at a world point (what lumps and resting clods sit on)
    surfaceAt(x, z) {
      const fx = (x - g.x0) / g.dx, fz = (z - g.z0) / g.dx, y = heightAt(fx, fz);
      return rel > 0 ? y - rel + bny * rel : y - rel;
    },
    waiting: () => queue.length,
  };
}
