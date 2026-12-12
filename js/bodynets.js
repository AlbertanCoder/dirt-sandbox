// Dug dirt as one surface: the numbers only (no drawing), so a worker can run it (js/dirtbody.js draws it).
// Each point adds a smooth bump, exp(-d^2/(S r)^2) out to K r, to a density on a fine grid round the points, and its
// colour to a coarser grid. The surface is where the density equals one lone point's at its own radius, so a heap's outer
// points stand about a radius inside it. Surface nets: a vertex in each cell the surface crosses, at the mean of the
// crossings on the cell's edges, joined into quads across each crossed edge; lit by the density's slope.
//
// bodyBuilder(opt) -> build(P, n, r, C) -> { pos, nor, col, idx, nv, ni, cells, D, ms, loose, nl } (views into its own arrays: copy
//   them before the next build). P: n points (x, y, z); C: their colours (r, g, b, linear) or null (opt.colour).
//   opt.mode: 'avg' (default: the surface a radius from the near points' weighted mean, Zhu and Bridson 2005, "Animating
//   sand as a fluid": flat where the points lie flat, where summed bumps showed each point as a blob and loose dirt hung in
//   gooey strings) or 'blob'; opt.D: the cell (m, 0.02); opt.K: a bump's reach in radii (avg 3.0, blob 2.2); opt.S: its
//   width in radii (avg 1.5, blob 1.1); opt.RA: the surface's distance from the mean, in radii (1); opt.maxCells (2.5e6)
//   opt.crust (0 off): a point with fewer others than this within 2.6 radii is on the outer layer: loose[q] = 2 (still in
//   the surface; the game draws it as a crumbly piece over it).
//   opt.near (1: only a point with no other near it; 3 left whole piles beside the bucket as lumps): a point with fewer others than this within 2.6 radii is a loose crumb, left out (loose[q] = 1; nl of them)
const cubeEdges = new Int32Array(24), edgeTable = new Int32Array(256);
{
  let k = 0;
  for (let i = 0; i < 8; i++) for (let j = 1; j <= 4; j <<= 1) { const p = i ^ j; if (i <= p) { cubeEdges[k++] = i; cubeEdges[k++] = p; } }
  for (let i = 0; i < 256; i++) { let em = 0; for (let j = 0; j < 24; j += 2) if (!!(i & (1 << cubeEdges[j])) !== !!(i & (1 << cubeEdges[j + 1]))) em |= 1 << (j >> 1); edgeTable[i] = em; }
}
const hh = (a, b) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const vnoise = (x, z) => {
  const fx = Math.floor(x), fz = Math.floor(z), tx = x - fx, tz = z - fz, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hh(fx, fz), b = hh(fx + 1, fz), c = hh(fx, fz + 1), d = hh(fx + 1, fz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
};


// The bucket's steel for clip (in the bucket's own frame: x, y its side view, z across): W2 half the inside width,
// cav the inside line closed by the mouth (x, y pairs; its last edge, back to the first point, is the mouth), E1 a mouth
// end and nOut the way out of the mouth. Made once a bucket (js/main.js) from a js/grains.js ShellBucket.
export function bodyClip(sb, margin = 0.006, flare = -1) {
  const cav = new Float32Array(2 * sb.cav.length); sb.cav.forEach(([x, y], k) => { cav[2 * k] = x; cav[2 * k + 1] = y; });
  return { W2: sb.W / 2 - margin, cav, E1: [sb.E1[0], sb.E1[1]], nOut: [sb.nOut[0], sb.nOut[1]], margin, flare };
}
// how far inside the steel a side-view spot is (below 0: in or behind the steel); past the mouth: not clipped
function clipSide(cl, x, y) {
  const c = cl.cav, m = c.length / 2; let best = Infinity, inside = false;
  for (let k = 0, j = m - 1; k < m; j = k++) { const xi = c[2 * k], yi = c[2 * k + 1], xj = c[2 * j], yj = c[2 * j + 1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; }
  for (let k = 0; k < m - 2; k++) {   // (the steel's edges: all but the mouth's)
    const ax = c[2 * k], ay = c[2 * k + 1], ex = c[2 * k + 2] - ax, ey = c[2 * k + 3] - ay, l2 = ex * ex + ey * ey || 1e-12;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2)), dx = x - ax - ex * t, dy = y - ay - ey * t, d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
  }
  const d = Math.sqrt(best);
  if (inside) return d - cl.margin;
  return (x - cl.E1[0]) * cl.nOut[0] + (y - cl.E1[1]) * cl.nOut[1] > 0 ? Infinity : -d - cl.margin;
}
let S2 = null, M2 = null;
export function bodyBuilder(opt = {}) {
  const D0 = opt.D || 0.02, K = opt.K || 2.2, maxCells = opt.maxCells || 2.5e6, maxV = opt.maxVerts || 200000;
  const AVG = (opt.mode || 'avg') === 'avg';   // avg: the surface a radius from the points' weighted mean (Zhu and Bridson's sand surface); blob: the summed bumps
  let F = new Float32Array(1 << 16), FX = null, FY = null, FZ = null, CW = null, VID = new Int32Array(1 << 16); const WX = new Float32Array(64), WY = new Float32Array(64);
  const pos = new Float32Array(maxV * 3), nor = new Float32Array(maxV * 3), col = new Float32Array(maxV * 3), idx = new Uint32Array(maxV * 12);
  const base = opt.colour || [0.2, 0.15, 0.11], grid = new Float32Array(8), near = opt.near ?? 1, crust = opt.crust || 0, cap = Math.max(near, crust), HM = (1 << 16) - 1, HH = new Int32Array(HM + 1);
  let L = new Uint8Array(4096), HN = new Int32Array(4096);
  return function build(P, n, r, C, clip = null) {
    const t0 = performance.now();
    if (!n) return { pos, nor, col, idx, nv: 0, ni: 0, cells: 0, D: D0, ms: 0, loose: L, nl: 0 };
    const S = opt.S || (AVG ? 1.5 : 1.1), KK = opt.K || (AVG ? 3.0 : K), sg = S * r, is2 = 1 / (sg * sg), h = KK * r, iso = AVG ? 0 : Math.exp(-r * r * is2), RA = (opt.RA || 1) * r;   // (a lone point: its bump falls to iso at its own radius)
    // loose crumbs: a point with fewer than opt.near others within 2.6 radii is left out of the surface (drawn as a piece)
    if (L.length < n) L = new Uint8Array(n + 4096);
    L.fill(0, 0, n); let nl = 0;
    if (cap > 0) {
      const cs = 2.6 * r, c2 = cs * cs, key = (a, b, c) => ((a * 73856093) ^ (b * 19349663) ^ (c * 83492791)) & HM;
      if (HN.length < n) HN = new Int32Array(n + 4096);
      HH.fill(-1);
      for (let q = 0; q < n; q++) { const k = key(Math.floor(P[3 * q] / cs), Math.floor(P[3 * q + 1] / cs), Math.floor(P[3 * q + 2] / cs)); HN[q] = HH[k]; HH[k] = q; }
      for (let q = 0; q < n; q++) {
        const x = P[3 * q], y = P[3 * q + 1], z = P[3 * q + 2], a = Math.floor(x / cs), b = Math.floor(y / cs), c = Math.floor(z / cs); let cnt = 0;
        for (let dc = -1; dc <= 1 && cnt < cap; dc++) for (let db = -1; db <= 1 && cnt < cap; db++) for (let da = -1; da <= 1 && cnt < cap; da++) {
          for (let o = HH[key(a + da, b + db, c + dc)]; o >= 0; o = HN[o]) { if (o === q) continue; const dx = P[3 * o] - x, dy = P[3 * o + 1] - y, dz = P[3 * o + 2] - z; if (dx * dx + dy * dy + dz * dz < c2 && ++cnt >= cap) break; }
        }
        if (cnt < near) { L[q] = 1; nl++; } else if (cnt < crust) L[q] = 2;
      }
    }
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let q = 0; q < n; q++) { if (L[q] === 1) continue; const x = P[3 * q], y = P[3 * q + 1], z = P[3 * q + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    if (nl === n) return { pos, nor, col, idx, nv: 0, ni: 0, cells: 0, D: D0, ms: performance.now() - t0, loose: L, nl };
    let D = D0; const pad = h + 2 * D0;
    x0 -= pad; y0 -= pad; z0 -= pad; x1 += pad; y1 += pad; z1 += pad;
    let nx, ny, nz;
    for (;;) { nx = Math.ceil((x1 - x0) / D) + 1; ny = Math.ceil((y1 - y0) / D) + 1; nz = Math.ceil((z1 - z0) / D) + 1; if (nx * ny * nz <= maxCells) break; D *= 1.15; }
    const N = nx * ny * nz, nxy = nx * ny;
    if (F.length < N) { F = new Float32Array(N); VID = new Int32Array(N); FX = FY = FZ = null; }
    F.fill(0, 0, N);
    if (AVG) { if (!FX || FX.length < F.length) { FX = new Float32Array(F.length); FY = new Float32Array(F.length); FZ = new Float32Array(F.length); } FX.fill(0, 0, N); FY.fill(0, 0, N); FZ.fill(0, 0, N); }
    // the colours: on a coarse grid (three cells a side), each point shared out to its eight corners
    const Dc = 3 * D, cx = Math.ceil((x1 - x0) / Dc) + 2, cy = Math.ceil((y1 - y0) / Dc) + 2, cz = Math.ceil((z1 - z0) / Dc) + 2, NC = cx * cy * cz, cxy = cx * cy;
    if (C) {
      if (!CW || CW.length < 4 * NC) CW = new Float32Array(4 * NC); CW.fill(0, 0, 4 * NC);
      for (let q = 0; q < n; q++) {
        if (L[q] === 1) continue;
        const p = q, fx = (P[3 * q] - x0) / Dc, fy = (P[3 * q + 1] - y0) / Dc, fz = (P[3 * q + 2] - z0) / Dc, i = fx | 0, j = fy | 0, k = fz | 0, tx = fx - i, ty = fy - j, tz = fz - k;
        for (let g = 0; g < 8; g++) { const w = (g & 1 ? tx : 1 - tx) * (g & 2 ? ty : 1 - ty) * (g & 4 ? tz : 1 - tz), c4 = 4 * ((k + (g >> 2)) * cxy + (j + ((g >> 1) & 1)) * cx + i + (g & 1)); CW[c4] += w; CW[c4 + 1] += w * C[3 * p]; CW[c4 + 2] += w * C[3 * p + 1]; CW[c4 + 3] += w * C[3 * p + 2]; }
      }
    }
    // the bumps (a Gaussian: one per axis, multiplied)
    const hc = h / D, cut = Math.exp(-KK * KK / (S * S)) * 0.5;
    for (let q = 0; q < n; q++) {
      if (L[q] === 1) continue;
      const px = (P[3 * q] - x0) / D, py = (P[3 * q + 1] - y0) / D, pz = (P[3 * q + 2] - z0) / D;
      const i0 = Math.max(0, Math.ceil(px - hc)), i1 = Math.min(nx - 1, Math.floor(px + hc)), j0 = Math.max(0, Math.ceil(py - hc)), j1 = Math.min(ny - 1, Math.floor(py + hc)), k0 = Math.max(0, Math.ceil(pz - hc)), k1 = Math.min(nz - 1, Math.floor(pz + hc));
      for (let i = i0; i <= i1; i++) { const d = (i - px) * D; WX[i - i0] = Math.exp(-d * d * is2); }
      for (let j = j0; j <= j1; j++) { const d = (j - py) * D; WY[j - j0] = Math.exp(-d * d * is2); }
      for (let k = k0; k <= k1; k++) {
        const dz = (k - pz) * D, wz = Math.exp(-dz * dz * is2);
        for (let j = j0; j <= j1; j++) {
          const wyz = wz * WY[j - j0]; if (wyz < cut) continue;
          const row = k * nxy + j * nx;
          if (AVG) { const wx = P[3 * q], wy = P[3 * q + 1], wz2 = P[3 * q + 2]; for (let i = i0; i <= i1; i++) { const w = wyz * WX[i - i0], c = row + i; F[c] += w; FX[c] += w * wx; FY[c] += w * wy; FZ[c] += w * wz2; } }
          else for (let i = i0; i <= i1; i++) F[row + i] += wyz * WX[i - i0];
        }
      }
    }
    // (avg: the field is how far inside the surface a radius from the near points' weighted mean a grid point is)
    if (AVG) {
      const wmin = cut * 2;
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
        const y = y0 + j * D, z = z0 + k * D; let c = k * nxy + j * nx;
        for (let i = 0; i < nx; i++, c++) {
          const w = F[c]; if (w < wmin) { F[c] = -h; continue; }
          const ax = FX[c] / w - (x0 + i * D), ay = FY[c] / w - y, az = FZ[c] / w - z;
          F[c] = RA - Math.sqrt(ax * ax + ay * ay + az * az);
        }
      }
      // (clip: the load in the bucket stays inside its steel. The surface stands about a radius out from the points, and
      // dirt lodged against a side plate showed through it, the owner 10 Dec "pokes through the sides")
      if (clip) {
        // (past the mouth the heap's sides lean in from the side plates' top edges, -flare m a metre above them (45 deg at
        // -1): carried straight up, the side planes cut the heap over the mouth into a flat wall with a hard straight top
        // edge, the owner 12 Dec "look at the dirt". Leaning out (+1) let the load stand past the steel: test_bodynets.
        // ?gdbodyflare=0: as before)
        if (!S2 || S2.length < nxy) { S2 = new Float32Array(nxy); M2 = new Float32Array(nxy); }
        const fl = clip.flare ?? 0, ex = clip.E1[0], ey = clip.E1[1], ox = clip.nOut[0], oy = clip.nOut[1];
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = x0 + i * D, y = y0 + j * D, q = j * nx + i, s = clipSide(clip, x, y); S2[q] = s; M2[q] = s === Infinity ? fl * Math.max(0, (x - ex) * ox + (y - ey) * oy) : 0; }
        for (let k = 0; k < nz; k++) {
          const dz = clip.W2 - Math.abs(z0 + k * D);
          for (let c = k * nxy, e = c + nxy, q = 0; c < e; c++, q++) { const d = Math.min(dz + M2[q], S2[q]); if (d < F[c]) F[c] = d < -h ? -h : d; }
        }
      }
    }
    // the surface (surface nets): inside where the density is over iso
    let nv = 0, ni = 0; const R1 = 1, R2 = nx, R3 = nxy;   // (a cell is numbered by its lowest corner: the same strides)
    const du = [R1, R2, R3];
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) {
      let c = k * nxy + j * nx;
      for (let i = 0; i < nx - 1; i++, c++) {
        const f0 = F[c]; if (f0 <= iso && F[c + 1] <= iso && F[c + nx] <= iso && F[c + nx + 1] <= iso && F[c + nxy] <= iso && F[c + nxy + 1] <= iso && F[c + nxy + nx] <= iso && F[c + nxy + nx + 1] <= iso) continue;
        let mask = 0;
        grid[0] = f0 - iso; grid[1] = F[c + 1] - iso; grid[2] = F[c + nx] - iso; grid[3] = F[c + nx + 1] - iso;
        grid[4] = F[c + nxy] - iso; grid[5] = F[c + nxy + 1] - iso; grid[6] = F[c + nxy + nx] - iso; grid[7] = F[c + nxy + nx + 1] - iso;
        for (let g = 0; g < 8; g++) if (grid[g] > 0) mask |= 1 << g;
        if (mask === 255) continue;
        if (nv >= maxV || ni + 18 > idx.length) continue;
        const em = edgeTable[mask]; let vx = 0, vy = 0, vz = 0, ec = 0;
        for (let e = 0; e < 12; e++) {
          if (!(em & (1 << e))) continue;
          const e0 = cubeEdges[2 * e], e1 = cubeEdges[2 * e + 1], g0 = grid[e0], g1 = grid[e1], t = g0 / (g0 - g1); ec++;
          vx += (e0 & 1) + ((e1 & 1) - (e0 & 1)) * t; vy += ((e0 >> 1) & 1) + (((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t; vz += ((e0 >> 2) & 1) + (((e1 >> 2) & 1) - ((e0 >> 2) & 1)) * t;
        }
        vx /= ec; vy /= ec; vz /= ec;
        const v = nv++, o = 3 * v;
        pos[o] = x0 + (i + vx) * D; pos[o + 1] = y0 + (j + vy) * D; pos[o + 2] = z0 + (k + vz) * D;
        // the slope (out of the density): the cell's corners, weighted toward the vertex
        const ax = vx, ay = vy, az = vz, bx = 1 - ax, by = 1 - ay, bz = 1 - az;
        let gx = (grid[1] - grid[0]) * by * bz + (grid[3] - grid[2]) * ay * bz + (grid[5] - grid[4]) * by * az + (grid[7] - grid[6]) * ay * az;
        let gy = (grid[2] - grid[0]) * bx * bz + (grid[3] - grid[1]) * ax * bz + (grid[6] - grid[4]) * bx * az + (grid[7] - grid[5]) * ax * az;
        let gz = (grid[4] - grid[0]) * bx * by + (grid[5] - grid[1]) * ax * by + (grid[6] - grid[2]) * bx * ay + (grid[7] - grid[3]) * ax * ay;
        const gl = Math.hypot(gx, gy, gz) || 1; nor[o] = -gx / gl; nor[o + 1] = -gy / gl; nor[o + 2] = -gz / gl;
        // its colour: the points' near it, and drier and darker patches as the dug dirt's own
        const wx = pos[o], wz = pos[o + 2], mott = 0.9 + 0.2 * (0.65 * vnoise(wx * 1.3, wz * 1.3) + 0.35 * vnoise(wx * 4.1 + 7, wz * 4.1));
        if (C) {
          const fx = (pos[o] - x0) / Dc, fy = (pos[o + 1] - y0) / Dc, fz = (pos[o + 2] - z0) / Dc, ii = fx | 0, jj = fy | 0, kk = fz | 0, tx = fx - ii, ty = fy - jj, tz = fz - kk;
          let sw = 0, sr = 0, sg2 = 0, sb = 0;
          for (let g = 0; g < 8; g++) { const w = (g & 1 ? tx : 1 - tx) * (g & 2 ? ty : 1 - ty) * (g & 4 ? tz : 1 - tz), c4 = 4 * ((kk + (g >> 2)) * cxy + (jj + ((g >> 1) & 1)) * cx + ii + (g & 1)); sw += w * CW[c4]; sr += w * CW[c4 + 1]; sg2 += w * CW[c4 + 2]; sb += w * CW[c4 + 3]; }
          if (sw > 1e-6) { col[o] = sr / sw * mott; col[o + 1] = sg2 / sw * mott; col[o + 2] = sb / sw * mott; } else { col[o] = base[0] * mott; col[o + 1] = base[1] * mott; col[o + 2] = base[2] * mott; }
        } else { col[o] = base[0] * mott; col[o + 1] = base[1] * mott; col[o + 2] = base[2] * mott; }
        VID[c] = v;
        for (let a = 0; a < 3; a++) {
          if (!(em & (1 << a))) continue;
          const iu = (a + 1) % 3, iv = (a + 2) % 3, xu = iu === 0 ? i : iu === 1 ? j : k, xv = iv === 0 ? i : iv === 1 ? j : k;
          if (xu === 0 || xv === 0) continue;
          const su = du[iu], sv = du[iv], A0 = v, A1 = VID[c - su], A2 = VID[c - su - sv], A3 = VID[c - sv];
          if (mask & 1) { idx[ni++] = A0; idx[ni++] = A1; idx[ni++] = A2; idx[ni++] = A0; idx[ni++] = A2; idx[ni++] = A3; }
          else { idx[ni++] = A0; idx[ni++] = A3; idx[ni++] = A2; idx[ni++] = A0; idx[ni++] = A2; idx[ni++] = A1; }
        }
      }
    }
    return { pos, nor, col, idx, nv, ni, cells: N, D, ms: performance.now() - t0, loose: L, nl };
  };
}
