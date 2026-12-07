// The pile area (the owner, 3 Dec, answer 15: topsoil and backfill kept on site): a dirt grid of its own north of the pad,
// like the dump yard, with 10 cm cells (piles are seen from 5 m and more; the yard shows that size reads fine). Its
// south edge is 4 m off the pad's, so the 2 m frames of field drawn round each grid never overlap; both rectangles sit on
// the field's 2 m lattice (even metres). Dumped on for now: falling dirt lands on whichever grid it is over. Digging it
// back out needs the bucket to work a second grid (later).
// Node-buildable (no page): makePiles(DirtGrid) gives the grid, flat at ground level; pileTally(g, x0, z0, x1, z1) the
// loose dirt and the topsoil in it inside a rectangle, m3 as it lies (loose).
export const PILES = { x0: -10, x1: 6, z0: 16, z1: 30, dx: 0.1 };

export function makePiles(DirtGrid) {
  const g = new DirtGrid({ nx: Math.round((PILES.x1 - PILES.x0) / PILES.dx) + 1, nz: Math.round((PILES.z1 - PILES.z0) / PILES.dx) + 1, dx: PILES.dx,
    cx: (PILES.x0 + PILES.x1) / 2, cz: (PILES.z0 + PILES.z1) / 2 });
  shapePiles(g);
  // falling dirt that comes down outside the area, nearer it than any other grid (short of it, over its side, the far
  // half of the gap from the pad), comes to rest 1.2 m inside its edge: a whole pile, not half a cone against the edge
  // with a sheer wall where the grid stops (checker 53; js/dirt.js Clods.step)
  g.landIn = 1.2;
  return g;
}

// back to flat, bare ground (start over)
export function shapePiles(g) {
  g.bank.fill(0); g.orig.fill(0); g.loose.fill(0); g.ltop.fill(0); g.lsand.fill(0); g.wet.fill(0);
  g.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 };
}

// the loose dirt lying inside x0..x1, z0..z1 (world metres): { loose, topsoil } in m3 as it lies. A cell counts when its
// middle is in the rectangle, the far edges left out (so two rectangles side by side never count a cell twice), except
// at the area's own far edges, which count. Not numbers: an error
export function pileTally(g, x0, z0, x1, z1) {
  if (![x0, z0, x1, z1].every(Number.isFinite)) throw new Error('pileTally: the corners must be numbers');
  const lo = (v, o) => Math.max(0, Math.ceil((v - o) / g.dx - 1e-9));
  const hi = (v, o, n) => Math.min(n - 1, (v - o) / g.dx >= n - 1 - 1e-9 ? n - 1 : Math.ceil((v - o) / g.dx - 1e-9) - 1);
  const a = lo(Math.min(x0, x1), g.x0), b = hi(Math.max(x0, x1), g.x0, g.nx), c = lo(Math.min(z0, z1), g.z0), d = hi(Math.max(z0, z1), g.z0, g.nz);
  let L = 0, T = 0;
  for (let cz = c; cz <= d; cz++) for (let cx = a; cx <= b; cx++) { const i = cz * g.nx + cx; L += g.loose[i]; T += g.ltop[i]; }
  const A = g.dx * g.dx;
  return { loose: L * A, topsoil: T * A };
}
