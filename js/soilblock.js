// Ground that has not been dug yet, as grains (Run 5 step 3): a packed, bonded block for the bucket to cut, so the ground
// heaves, cracks along its natural clods and breaks into slabs and lumps as the teeth go through (dev/check_block3d.mjs
// measures it on the CPU solver; js/grainsgpu.js runs the same on the graphics chip).
//  - packed: close-packed layers, each grain 94-96% of the spacing and jittered a little, so nothing starts overlapped
//    (grains placed overlapping were shoved apart: scoop v1's "mini explosion") and it does not crack along lattice lines;
//  - bonded: a link to every touching neighbour at today's distance (none pulls at the start);
//  - natural clods (peds): cells about CLOD across; a link across a cell's edge cracks at `weak` of the stretch a link
//    inside one does, so the ground breaks into pieces that size (all links equal broke it grain by grain into crumbs);
//  - held: the grains at the block's ends, sides and bottom stand for the ground beyond and do not move.
import { MOIST } from './grains.js?b=583d77857e';

// dug ground holds together better than the loose clods a dump drops (MOIST, tuned on the dump's look): damp links
// stretch twice as far before they crack; mud creeps up to 1.4x its length, then tears (endless creep lifted the whole
// bed in sheets); dry has no links
export const BANK = {
  dry: {},
  // damp: clods 15 cm, edges half as strong; bonds also break when sheared 25% out of shape (dev/check_block3d.mjs, 6 Dec:
  // stretch alone could not crack 0.8-1.5x the depth ahead AND break the load into lumps; with shear: 1.26x, 1 slab,
  // 8 lumps, crumbs)
  damp: { linkBreak: 0.3, weak: 0.5, clod: 0.15, shear: 0.25 },
  wet: { creep: 1.4, weak: 1, clod: 0.3 },
};

const hu = (a, b, c) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// gr: a js/grains.js Grains (emptied here). box: { x0, x1, z0, z1, y0 (bottom), y1 (top) }. Returns { held, surface, n }.
// over: overrides of BANK[moist] (weak, clod, linkBreak, creep, ...). keep(x, y, z, r): only the grains it says yes to
// (the game's dig: up to the ground as it lies, js/graindig.js)
export function groundBlock(gr, box, { R = 0.045, moist = 'damp', seed = 7, over = {}, hold = 2.5, keep = null } = {}) {
  gr.n = 0; gr.nl = 0; gr.broken = 0; gr.setMoisture(moist);
  const kx = { ...(BANK[moist] || {}), ...over }; gr.kx = kx; Object.assign(gr.k, kx);
  const sx = 2 * R, sz = Math.sqrt(3) * R, sy = Math.sqrt(8 / 3) * R;
  let k = 0;
  for (let ly = 0, y = box.y0 + R; y < box.y1 - R * 0.5; ly++, y += sy) for (let lz = 0, z = box.z0; z < box.z1; lz++, z += sz) for (let x = box.x0 + (lz % 2) * R + (ly % 2) * R; x < box.x1; x += sx) {   // (a B layer sits R along and a third of a row across, in the A layer's hollows)
    k++; const j = 0.04 * R;
    if (keep && !keep(x, y, z + (ly % 2 ? sz / 3 : 0), R)) continue;
    if (gr.add(x + (hu(k, 1, seed) - 0.5) * j, y + (hu(k, 2, seed) - 0.5) * j * 0.5, z + (ly % 2 ? sz / 3 : 0) + (hu(k, 3, seed) - 0.5) * j, R * (0.94 + 0.02 * hu(k, 4, seed)), k) < 0) break;
  }
  const n = gr.n, held = new Uint8Array(gr.max);
  for (let i = 0; i < n; i++) if (gr.x[i] < box.x0 + hold * R || gr.x[i] > box.x1 - hold * R || gr.z[i] < box.z0 + hold * R || gr.z[i] > box.z1 - hold * R || gr.y[i] < box.y0 + 1.5 * R) held[i] = 1;
  gr.held = held;
  if (MOIST[moist].linkShare > 0) {
    gr.findPairs(0.12);
    const C = kx.clod || 0.3, cellOf = (i) => {
      const gx = Math.floor(gr.x[i] / C), gy = Math.floor(gr.y[i] / C), gz = Math.floor(gr.z[i] / C); let best = 1e9, id = 0;
      for (let a = gx - 1; a <= gx + 1; a++) for (let b = gy - 1; b <= gy + 1; b++) for (let d = gz - 1; d <= gz + 1; d++) {
        const e = (gr.x[i] - (a + hu(a, b, d)) * C) ** 2 + (gr.y[i] - (b + hu(b, d, a)) * C) ** 2 + (gr.z[i] - (d + hu(d, a, b)) * C) ** 2;
        if (e < best) { best = e; id = (Math.imul(a, 92837111) ^ Math.imul(b, 689287499) ^ Math.imul(d, 283923481)) | 0; }
      }
      return id;
    };
    const cid = Int32Array.from({ length: n }, (_, i) => cellOf(i));
    gr.lweak = new Uint8Array(gr.lmax);
    gr.lrx = new Float32Array(gr.lmax); gr.lry = new Float32Array(gr.lmax); gr.lrz = new Float32Array(gr.lmax);
    gr.rq = new Float32Array(4 * gr.max); for (let i = 0; i < gr.max; i++) gr.rq[4 * i] = 1;   // (each grain's turn since bonded: none yet)
    for (let p = 0; p < gr.np && gr.nl < gr.lmax; p++) {
      const i = gr.pa[p], j = gr.pb[p], d = Math.hypot(gr.x[i] - gr.x[j], gr.y[i] - gr.y[j], gr.z[i] - gr.z[j]);
      if (d > (gr.r[i] + gr.r[j]) * 1.18) continue;
      const l = gr.nl++; gr.la[l] = i; gr.lb[l] = j; gr.lrest[l] = d; gr.lon[l] = 1; gr.lweak[l] = cid[i] !== cid[j] ? 1 : 0;
      gr.lrx[l] = gr.x[j] - gr.x[i]; gr.lry[l] = gr.y[j] - gr.y[i]; gr.lrz[l] = gr.z[j] - gr.z[i];   // (its offset when bonded: for the shear test)
    }
  }
  let surface = -1e9; for (let i = 0; i < n; i++) surface = Math.max(surface, gr.y[i] + gr.r[i]);
  return { held, surface, n };
}
// keep the held grains where they started (the CPU solver has no held grains of its own: after each step)
export function holdGround(gr, home) {
  const h = gr.held; if (!h) return;
  for (let i = 0; i < gr.n; i++) if (h[i]) { gr.x[i] = gr.ox[i] = home.x[i]; gr.y[i] = gr.oy[i] = home.y[i]; gr.z[i] = gr.oz[i] = home.z[i]; gr.vx[i] = gr.vy[i] = gr.vz[i] = 0; }
}
