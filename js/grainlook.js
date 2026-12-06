// How grains of dirt are drawn once they have come to rest (drawing only: the grains and the books are untouched).
// the owner, Run 4 answers 12-14: real dirt reads as one rough crumbly mass, not separate lumps; settled dirt is one rough
// surface with clods on top; moving dirt shows its pieces. So the grains that have stopped are drawn as one surface: a
// height map over them (each grain a low cap a little wider than itself, the caps' highest point per cell, smoothed
// once), with the game's own dirt look on it (js/dirtlook.js: the photo-scanned soil, the painted clods and crumbs), and
// only a few of those grains still drawn on top of it as clods. The game draws grains that have settled the same way
// until they merge into its dirt grids (PLAN_RUN4 step 4).
//
// makeRestSkin(THREE, scene, opt) -> { mesh, update(g, rest, dirt), heightAt(x, z), setColour(rgb) }
//   opt.x0, opt.z0, opt.size: [sx, sz] the window (m); opt.D: cell size (m, 0.05; the phone 0.08); opt.soil: loadSoils()
//   update(g, rest): g has n, x, y, z, r (the grains); rest(i): true for a grain that has come to rest outside any steel.
//   Only every few updates the surface is rebuilt (opt.every, 3).
import { dirtSurface } from './dirtlook.js?b=4f72149024';

const CAP = 1.3, FLAT = 0.85, UNDER = -0.12;   // a grain's cap: radius x CAP, height x FLAT; empty cells sit under the ground
const hh = (a, b) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const vnoise = (x, z) => {   // value noise, about 1 across
  const fx = Math.floor(x), fz = Math.floor(z), tx = x - fx, tz = z - fz, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hh(fx, fz), b = hh(fx + 1, fz), c = hh(fx, fz + 1), d = hh(fx + 1, fz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
};

export function makeRestSkin(THREE, scene, opt = {}) {
  const D = opt.D || 0.05, [sx, sz] = opt.size || [14, 12], x0 = opt.x0 ?? -9, z0 = opt.z0 ?? -6;
  const nx = Math.round(sx / D) + 1, nz = Math.round(sz / D) + 1, N = nx * nz, every = opt.every || 3;
  const H = new Float32Array(N).fill(UNDER), B = new Float32Array(N).fill(UNDER), T2 = new Float32Array(N).fill(UNDER), grit = new Float32Array(N), mott = new Float32Array(N), lumpN = new Float32Array(N);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = x0 + i * D, z = z0 + j * D;
    grit[k] = (hh(i * 3 + 1, j * 7 + 2) - 0.5) * 0.35 * D;   // crumbs: a little rough height per point
    mott[k] = 0.88 + 0.24 * (0.65 * vnoise(x * 1.3, z * 1.3) + 0.35 * vnoise(x * 4.1 + 7, z * 4.1));   // drier and darker patches
    lumpN[k] = 0.6 * vnoise(x * 4.5 + 3, z * 4.5) + 0.4 * vnoise(x * 11 + 9, z * 11 + 5) - 0.5;   // uneven lumps, 10-25 cm
  }
  const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), col = new Float32Array(N * 3), dl = new Float32Array(N * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; pos[3 * k] = x0 + i * D; pos[3 * k + 1] = UNDER; pos[3 * k + 2] = z0 + j * D; nor[3 * k + 1] = 1; dl[3 * k] = 1; dl[3 * k + 1] = 0.6; }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6); let q = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aDirt', new THREE.BufferAttribute(dl, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  dirtSurface(THREE, mat, { soil: opt.soil, clod: 0.12, crumb: 0.035 });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; scene.add(mesh);
  let base = [0.5, 0.4, 0.3], lump = 0.04, tick = 0, bx0 = nx, bx1 = -1, bz0 = nz, bz1 = -1;   // last rebuilt box (cells)
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));   // sRGB -> the mesh's linear colour

  function heightAt(x, z) {   // the drawn surface (bilinear), UNDER where there is none
    const fx = (x - x0) / D, fz = (z - z0) / D, i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return UNDER;
    const tx = fx - i, tz = fz - j, k = j * nx + i;
    return (B[k] * (1 - tx) + B[k + 1] * tx) * (1 - tz) + (B[k + nx] * (1 - tx) + B[k + nx + 1] * tx) * tz;
  }
  function update(g, rest, force = false) {
    if (!force && (tick++ % every)) return false;
    // 1. the caps of the grains at rest, the highest per cell, in a box round them
    let c0 = nx, c1 = -1, r0 = nz, r1 = -1;
    for (let i = 0; i < g.n; i++) {
      if (!rest(i)) continue;
      const R = g.r[i] * CAP, ci = Math.floor((g.x[i] - x0) / D), cj = Math.floor((g.z[i] - z0) / D), m = Math.ceil(R / D) + 1;
      if (ci + m < 0 || cj + m < 0 || ci - m >= nx || cj - m >= nz) continue;
      if (ci - m < c0) c0 = Math.max(0, ci - m); if (ci + m > c1) c1 = Math.min(nx - 1, ci + m);
      if (cj - m < r0) r0 = Math.max(0, cj - m); if (cj + m > r1) r1 = Math.min(nz - 1, cj + m);
    }
    // (the box to rebuild: this one and the last, one cell wider for the smoothing)
    const X0 = Math.max(0, Math.min(c0, bx0) - 2), X1 = Math.min(nx - 1, Math.max(c1, bx1) + 2), Z0 = Math.max(0, Math.min(r0, bz0) - 2), Z1 = Math.min(nz - 1, Math.max(r1, bz1) + 2);
    bx0 = c0; bx1 = c1; bz0 = r0; bz1 = r1;
    if (X1 < X0 || Z1 < Z0) return false;
    for (let j = Z0; j <= Z1; j++) H.fill(UNDER, j * nx + X0, j * nx + X1 + 1);
    for (let i = 0; i < g.n; i++) {
      if (!rest(i)) continue;
      const R = g.r[i] * CAP, R2 = R * R, gx = g.x[i], gz = g.z[i], gy = g.y[i];
      const i0 = Math.max(X0, Math.ceil((gx - R - x0) / D)), i1 = Math.min(X1, Math.floor((gx + R - x0) / D));
      const j0 = Math.max(Z0, Math.ceil((gz - R - z0) / D)), j1 = Math.min(Z1, Math.floor((gz + R - z0) / D));
      for (let j = j0; j <= j1; j++) {
        const dz = z0 + j * D - gz, row = j * nx;
        for (let ii = i0; ii <= i1; ii++) { const dx = x0 + ii * D - gx, d2 = dx * dx + dz * dz; if (d2 < R2) { const h = gy + Math.sqrt(R2 - d2) * FLAT; if (h > H[row + ii]) H[row + ii] = h; } }
      }
    }
    // 2. smoothed twice (3 x 3): one surface over the caps, not a bed of even bubbles (once left each grain's cap as a
    // bump of its own); a cell with no dirt round it stays under
    const blur = (S, O) => {
      for (let j = Z0; j <= Z1; j++) for (let i = X0; i <= X1; i++) {
        let s = 0, n = 0, any = false;
        for (let b = -1; b <= 1; b++) { const jj = j + b; if (jj < 0 || jj >= nz) continue; for (let a = -1; a <= 1; a++) { const ii = i + a; if (ii < 0 || ii >= nx) continue; const h = S[jj * nx + ii]; s += h; n++; if (h > UNDER) any = true; } }
        O[j * nx + i] = any ? s / n : UNDER;
      }
    };
    blur(H, T2); blur(T2, B);
    // 3. points, normals and colour (hollows darker: the sky sees less of them)
    const lb = base.map(lin);
    for (let j = Z0; j <= Z1; j++) for (let i = X0; i <= X1; i++) {
      const k = j * nx + i, h = B[k], live = h > UNDER + 0.005;
      pos[3 * k + 1] = live ? h + grit[k] + lump * lumpN[k] * Math.min(1, (h - UNDER) * 4) : UNDER;
      const hl = B[k - (i > 0 ? 1 : 0)], hr = B[k + (i < nx - 1 ? 1 : 0)], hd = B[k - (j > 0 ? nx : 0)], hu = B[k + (j < nz - 1 ? nx : 0)];
      const gx = (hr - hl) / (2 * D), gz = (hu - hd) / (2 * D), inv = 1 / Math.sqrt(gx * gx + gz * gz + 1);
      nor[3 * k] = -gx * inv; nor[3 * k + 1] = inv; nor[3 * k + 2] = -gz * inv;
      const hollow = Math.max(-0.25, Math.min(0.35, ((hl + hr + hd + hu) / 4 - h) * 6));   // above its neighbours' mean: a crease
      const shade = mott[k] * (1 - hollow);
      col[3 * k] = lb[0] * shade; col[3 * k + 1] = lb[1] * shade; col[3 * k + 2] = lb[2] * shade;
    }
    for (const name of ['position', 'normal', 'color']) { const a = geo.getAttribute(name); a.clearUpdateRanges(); a.addUpdateRange(Z0 * nx * 3, (Z1 - Z0 + 1) * nx * 3); a.needsUpdate = true; }
    return true;
  }
  // setColour(rgb sRGB, lump m): the earth's colour and how lumpy its surface is drawn (dry fine, damp and wet in lumps)
  return { mesh, update, heightAt, setColour: (rgb, lp = lump) => { base = rgb.slice(); lump = lp; bx0 = 0; bx1 = nx - 1; bz0 = 0; bz1 = nz - 1; }, D };
}
