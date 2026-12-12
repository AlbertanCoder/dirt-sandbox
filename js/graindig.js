// The excavator's dig as bonded grains (Run 5 step 4). As the bucket comes down to dig, the ground under it becomes a
// packed, bonded block of grains (js/soilblock.js, proven in the lab: lab/grains.html?dig=1) on the graphics chip. The
// steel then cuts real grains: the ground heaves and cracks ahead of the teeth, slabs break off and ride in. (The first
// scoop as grains, js/grainscoop.js, made loose grains at the bucket's mouth from what the old cut took: they started
// overlapped and burst apart, "a mini explosion under the soil": the owner, 6 Dec.)
//
// The books: a grain's dirt STAYS in the game's ground grid until the grain moves. Each grain of the block knows the
// slices of grid cells it stands for (its layer's slab of each cell nearest it); when it has moved its own size from where
// it lay, those slices come off the grid (removeTop: exact volumes, topsoil and sand shares) and the grain carries them.
// So a block made and never touched changes nothing at all; ground that never moved needs no putting back; and whatever
// else changes the grid meanwhile (the old cut beside the block, a slide), a grain takes only what is there.
//  - grains that have not moved are not drawn: the game's own ground is still there;
//  - inside the block the old cut (js/dirt.js cutGrid) is off (grid.own); round it and under it the old cut goes on;
//  - grains the bucket holds once it is curled up out of the ground are its load; grains at rest outside it merge into
//    the ground as loose dirt (the truck tip's rules), inside the block once the bucket has left.
import { Grains, MOIST, ShellBucket } from './grains.js?b=98dbf15062';
import { GpuGrains } from './grainsgpu.js?b=98dbf15062';
import { GrainTip, GRAINTIP } from './graintip.js?b=98dbf15062';
import { GrainDump } from './graindump.js?b=98dbf15062';
import { groundBlock } from './soilblock.js?b=98dbf15062';
import { SOIL } from './dirt.js?b=98dbf15062';
import { MpmGrains, MPMDIG, mpmBlock } from './mpmgrains.js?b=98dbf15062';

// R, max: the grains' radius and how many the chip keeps at real speed (computer; the phone: RLite, maxLite; the lab's
// budget, dev/check_dig_fps.mjs). The block: from `ahead` past the teeth to `back` toward the machine, `side` past each
// side plate, `deep` down. near: the teeth this close over the ground start a dig. moved: a grain this many radii from
// where it lay has left the ground (a third of its radius, 1.6 cm: at a whole radius the teeth sank into untouched
// flat ground for a fifth of a second before any dirt showed, "nothing happens, then the heap is there": the cold
// checkers, 8 Dec. Now broken dirt rises at the teeth from the first frame. ?gdmoved=1 the old). settle: chip frames before "where it lay" is taken. up: how far the mouth faces up
// once what it holds is its load (and rides in it as the grains it is until the dump; rideS: at most so long). clear: the bucket's pin this far over the ground is out of the dig; endS: seconds
// after that before whatever is still out merges where it is.
// heapK: a leftover piece lying still goes back into the ground after heapK to 3 x heapK rest times, each piece its own
// (js/graintip.js look). crumble: a piece of firm ground the dig has left with at most so many neighbours in its layer
// lets go (crumble()). freshR: how far round the teeth the ground counts as being broken (drape(), grid.fresh), m.
export const GRAINDIG = { R: 0.045, RLite: 0.06, max: 5600, maxLite: 3600, ahead: 0.45, back: 2.45, side: 0.3, deep: 0.65, deepPad: 0.15, deepMax: 0.85, near: 0.35, moved: 0.35, settle: 20, up: 0.55, curled: 0.45, clear: 0.9, endS: 6, rideS: 45, window: 24, mass: 2.4, tintK: 0, dark: 0.6, heapK: 1, crumble: 2, freshR: 0.8, wall: 2, reach: [0.3, 1.2, 0.8],
  heave: [1, 1, 2.4, 0.5, 0.5, 2, 1, 0.7], tear: [0.12, 0.7] };   // (heave, drape(): [K[8] and K[9], not in the list: 0.5 and 1, a loosened top grain lying still lets go of the drawn ground after K[8] to K[8] + K[9] s] a top grain carries the drawn ground while it is within 1 radius of where it lay, sideways and up (at 2.5 and 3 the bulge hid the heap at the bucket's mouth: "gravel sprinkled on flat ground", cold checker 3, scored under green-109); each spreads over 2.4 radii, so one grain gone leaves no hole; a cell needs half a grain's weight; a let-go grain is hidden while half its radius is under the drawn ground)   // (wall: ground steeper than this, 2 up in 1 along, is a wall to the chip; ?gdwall=0 off)
const TINT = { r: 0.30, g: 0.20, b: 0.12, isColor: true };

// the grains brought over to a new block (recentre) pushed clear of its grains and of each other, a few rounds. Flat
// grids of cells a grain pair wide, in 3-D: the Map of arrays this replaced, binned in plan only (every layer of the
// block in one bin), took 120 to 170 ms with 2,000 to 3,000 grains brought over, a freeze at each move mid-pull
// (audit 10 Dec, H1-1). Returns the deepest overlap left, m
export function nudgeCarry(g, N, carry, R, rounds = 12) {
  const M = carry.length; if (!M) return 0;
  // (the cell from the biggest radius, up to 3 R: one odd big grain made every cell wide and the nudge slow. Checker)
  let rMax = R; for (const c of carry) if (c.r > rMax) rMax = c.r;
  for (let i = 0; i < N; i++) if (g.r[i] > rMax) rMax = g.r[i];
  rMax = Math.min(rMax, 3 * R);
  const cx = new Float64Array(M), cy = new Float64Array(M), cz = new Float64Array(M), cr = new Float64Array(M);
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  // (a grain whose place is not a number is left where it is, outside the grids: recentre drops those already. Checker)
  for (let q = 0; q < M; q++) { const c = carry[q]; cx[q] = c.x; cy[q] = c.y; cz[q] = c.z; cr[q] = c.r; if (!Number.isFinite(c.x + c.y + c.z)) continue;
    if (c.x < x0) x0 = c.x; if (c.x > x1) x1 = c.x; if (c.y < y0) y0 = c.y; if (c.y > y1) y1 = c.y; if (c.z < z0) z0 = c.z; if (c.z > z1) z1 = c.z; }
  // (a cell at least a pair of the biggest grains wide, so the 27 round a grain hold all it can touch; grown if the
  // grains brought over are spread very wide, so the grid stays small)
  let C = Math.max(2.2 * R, 2.05 * rMax); const pad = () => 3 * C;
  if (!(x1 >= x0)) return 0;   // (none with a place)
  let NX, NY, NZ; for (let guard = 0; guard < 40; guard++) { NX = Math.floor((x1 - x0 + 2 * pad()) / C) + 1; NY = Math.floor((y1 - y0 + 2 * pad()) / C) + 1; NZ = Math.floor((z1 - z0 + 2 * pad()) / C) + 1; if (NX * NY * NZ <= 2e6) break; C *= 1.5; }
  const ox = x0 - pad(), oy = y0 - pad(), oz = z0 - pad(), nc = NX * NY * NZ;
  const cell = (x, y, z) => { const a = Math.floor((x - ox) / C), b = Math.floor((y - oy) / C), d = Math.floor((z - oz) / C); return a >= 0 && b >= 0 && d >= 0 && a < NX && b < NY && d < NZ ? (a * NY + b) * NZ + d : -1; };   // (-1: outside, or not a number)
  // the block's grains (they stay put): counted into their cells, then listed cell by cell
  const bs = new Int32Array(nc + 1), bk = new Int32Array(N); let nb = 0;
  for (let i = 0; i < N; i++) { const k = cell(g.x[i], g.y[i], g.z[i]); bk[i] = k; if (k >= 0) { bs[k + 1]++; nb++; } }
  for (let k = 0; k < nc; k++) bs[k + 1] += bs[k];
  const bl = new Int32Array(nb), cur = bs.slice(0, nc); for (let i = 0; i < N; i++) if (bk[i] >= 0) bl[cur[bk[i]]++] = i;
  const cs = new Int32Array(nc + 1), ck = new Int32Array(M), cl = new Int32Array(M);
  let worst = 0;
  for (let it = 0; it < rounds; it++) {
    worst = 0;
    // the grains brought over, listed by cell as they lie at the start of the round
    cs.fill(0); let nk = 0; for (let q = 0; q < M; q++) { const k = cell(cx[q], cy[q], cz[q]); ck[q] = k; if (k >= 0) { cs[k + 1]++; nk++; } }
    for (let k = 0; k < nc; k++) cs[k + 1] += cs[k];
    { const cc = cs.slice(0, nc); for (let q = 0; q < M; q++) if (ck[q] >= 0) cl[cc[ck[q]]++] = q; }
    for (let q = 0; q < M; q++) {
      const a = Math.floor((cx[q] - ox) / C), b = Math.floor((cy[q] - oy) / C), d = Math.floor((cz[q] - oz) / C);
      const a0 = Math.max(0, a - 1), a1 = Math.min(NX - 1, a + 1), b0 = Math.max(0, b - 1), b1 = Math.min(NY - 1, b + 1), d0 = Math.max(0, d - 1), d1 = Math.min(NZ - 1, d + 1);
      for (let ia = a0; ia <= a1; ia++) for (let ib = b0; ib <= b1; ib++) { const row = (ia * NY + ib) * NZ;
        for (let id = d0; id <= d1; id++) { const k = row + id;
          // pushed straight out of the block's grains (they do not move)
          for (let s = bs[k], e = bs[k + 1]; s < e; s++) { const j = bl[s], dx = cx[q] - g.x[j], dy = cy[q] - g.y[j], dz = cz[q] - g.z[j], dd = dx * dx + dy * dy + dz * dz, rr = g.r[j] + cr[q];
            if (dd < rr * rr && dd > 1e-12) { const D = Math.sqrt(dd), m = (rr - D) / D; cx[q] += dx * m; cy[q] += dy * m; cz[q] += dz * m; if (rr - D > worst) worst = rr - D; } }
          // and apart from each other, half each
          for (let s = cs[k], e = cs[k + 1]; s < e; s++) { const o = cl[s]; if (o <= q) continue; const dx = cx[q] - cx[o], dy = cy[q] - cy[o], dz = cz[q] - cz[o], dd = dx * dx + dy * dy + dz * dz, rr = cr[o] + cr[q];
            if (dd < rr * rr && dd > 1e-12) { const D = Math.sqrt(dd), m = 0.5 * (rr - D) / D; cx[q] += dx * m; cy[q] += dy * m; cz[q] += dz * m; cx[o] -= dx * m; cy[o] -= dy * m; cz[o] -= dz * m; } }
        } }
    }
    if (worst < 0.003) break;
  }
  for (let q = 0; q < M; q++) { const c = carry[q]; c.x = cx[q]; c.y = cy[q]; c.z = cz[q]; }
  return worst;
}
const _o = { loose: 0, top: 0, sand: 0, bank: 0 };
const inPoly = (P, x, y) => { let c = false; for (let a = 0, b = P.length - 1; a < P.length; b = a++) if ((P[a][1] > y) !== (P[b][1] > y) && x < (P[b][0] - P[a][0]) * (y - P[a][1]) / (P[b][1] - P[a][1]) + P[a][0]) c = !c; return c; };

export class GrainDig extends GrainDump {
  // game: as GrainDump's, plus grid(): the ground grid the bucket digs, lite: the phone's sizes, busy(): a dump is out
  constructor(dev, game) {
    // (digClods false: a lone piece's dirt goes into the ground without the old game's flat-faced clod left lying on it:
    // jet black on the trench floor, "lumps of coal", the cold checker, 8 Dec)
    super(dev, { ...game, land: (x, z, v, ...a) => { this.sc.ground += v; if (game.digClods === false && a.length > 3) { a[3] = 0; a[4] = null; } if (game.digSpread > 0 && a.length > 2 && a[2] < game.digSpread) a[2] = game.digSpread;   /* (digSpread: a piece's litre of dirt goes into the ground over at least this far round it, m: over a hand's width each stood as a pointed little cone, "stalagmites" along the trench's rim, the cold checker, 8 Dec) */ return game.land(x, z, v, ...a); } });
    this.maxAge = 1e9;
    this.sc = { cut: 0, grains: 0, load: 0, ground: 0, direct: 0, digs: 0, block: 0, ms: 0, flung: 0, flungUp: 0 };   // (tests: what the dig did)
  }
  shell(prof) {   // (the teeth are steel too: they do the cutting)
    if (this.truck && this.sb && this.prof !== prof) return this.sb;
    if (!this.sb || this.prof !== prof) { this.sb = new ShellBucket(prof, { teeth: true }); this.prof = prof; } return this.sb;
  }
  isDown() { const bk = this.truck; return !this.inTip && !bk.contact && bk.mouthUpWorld() > GRAINDIG.up; }   // (inTip: the tip's own look would put a held grain away; here it rides)
  tag() { return ['dig', Math.round(this.truck.curl)]; }
  carryBack(H, i) { const bk = this.truck; this.sc.load += this.vol[i]; bk.fill += this.vol[i]; bk.fillTop += this.top[i]; bk.fillSand = (bk.fillSand || 0) + this.sand[i]; }
  // The load rides as the grains it was dug as. The moment the bucket is curled up and out, the heap it holds is lodged:
  // each grain's dirt is the bucket's load (bk.fill: the game's books, weight, operator and spill rule see it), deepest
  // first up to what the bucket carries; the grain leaves the chip and is drawn where it lay in the bucket, carried with
  // it, in place of the game's drawn load. (Left on the chip to ride, most of the load streamed out of the bucket on the
  // swing: its steel does not hold dirt through a fast swing yet. 8 Dec.) What the game's spill rule then drops off a
  // heaped bucket comes off the top of the riders. At the dump (release) they are put away: the dump's own grains
  // start from the same load.
  lodge(i, H) {
    this.carryBack(null, i); this.left -= this.vol[i]; this.ride[i] = 1; this.riders++; this.rideVol += this.vol[i]; this.done[i] = 1; this.nDone++; this.out--; this.skinned[i] = 0;
    this.rl[3 * i] = H.b[0]; this.rl[3 * i + 1] = H.b[1]; this.rl[3 * i + 2] = H.b[2]; this.gg.park(i);
  }
  // the riders where the bucket is now. First the heap they make over the mouth settles as dirt does: the riders are held
  // in the bucket's own frame, lodged while its mouth still faced half forward, and the bucket then curled on round
  // with them, so the dirt heaped on the front of the bucket stood up as a pointed column 0.6-0.9 m over the rim ("why
  // does the dirt spike up when you're curling the bucket in", the owner 11 Dec). Over the mouth no rider stands higher than
  // a heap at `heapDeg` from the mouth's edges and its side walls (world up, as the bucket is turned now), nor out past
  // them; one that does slides down to it at most `slide` m a frame (the dirt runs down, it does not jump). Drawing
  // only: the load in the books is the bucket's. ?gdheap=deg (0: off)
  settleRiders() {
    const deg = this.game.riderHeapDeg ?? 50; if (!(deg > 0) || !(this.truck.mouthUpWorld() > 0.3)) return;
    const g = this.g, sb = this.sb, rl = this.rl, T = Math.tan(deg * Math.PI / 180), step = 0.03;
    const ux = Math.sin(sb.ang), uy = Math.cos(sb.ang), ax = uy, ay = -ux, E1 = sb.E1, E2 = sb.E2, nx = sb.nOut[0], ny = sb.nOut[1], W2 = sb.W / 2 - 0.04;
    let uA = E1[0] * ax + E1[1] * ay, hA = E1[0] * ux + E1[1] * uy, uB = E2[0] * ax + E2[1] * ay, hB = E2[0] * ux + E2[1] * uy;
    if (uA > uB) { let t = uA; uA = uB; uB = t; t = hA; hA = hB; hB = t; }
    const span = Math.max(1e-3, uB - uA); let moved = 0, top = 0;
    for (let i = 0; i < g.n; i++) {
      if (!this.ride[i]) continue;
      const bx = rl[3 * i], by = rl[3 * i + 1], bz = rl[3 * i + 2];
      if ((bx - E1[0]) * nx + (by - E1[1]) * ny <= 0) continue;   // (in the bucket: the steel holds it)
      const u = bx * ax + by * ay, w = bx * ux + by * uy, uc = Math.min(uB, Math.max(uA, u)), wl = hA + (hB - hA) * (uc - uA) / span;
      const env = Math.max(wl, Math.min(hA + T * (uc - uA), hB + T * (uB - uc), wl + T * Math.max(0, W2 - Math.abs(bz))));
      top = Math.max(top, w - wl);
      const du = uc - u, dw = Math.min(0, env - w), dz = Math.abs(bz) > W2 ? Math.sign(bz) * W2 - bz : 0, L = Math.hypot(du, dw, dz);
      if (L < 1e-4) continue;
      const f = Math.min(1, step / L);
      rl[3 * i] = bx + (du * ax + dw * ux) * f; rl[3 * i + 1] = by + (du * ay + dw * uy) * f; rl[3 * i + 2] = bz + dz * f; moved++;
    }
    this.sc.heapTop = +top.toFixed(2); this.sc.settled = (this.sc.settled || 0) + moved;
  }
  poseRiders() {
    if (!this.riders) return;
    this.settleRiders();
    const g = this.g, sb = this.sb, rl = this.rl;
    for (let i = 0; i < g.n; i++) if (this.ride[i]) { const U = sb.toWorld(rl[3 * i], rl[3 * i + 1], rl[3 * i + 2]), P = this.fromShell(U[0], U[1], U[2]); g.x[i] = P[0]; g.y[i] = P[1]; g.z[i] = P[2]; }
  }
  // the game spilled some of the load (over what the bucket holds as it tilts): the riders on top go with it
  trimRiders() {
    const bk = this.truck, g = this.g; if (!this.riders || bk.fill >= this.rideVol - 1e-4) return;
    const top = []; for (let i = 0; i < g.n; i++) if (this.ride[i]) top.push(i);
    top.sort((a, b) => g.y[b] - g.y[a]);
    for (const i of top) { if (bk.fill >= this.rideVol - 1e-4) break; this.ride[i] = 0; this.riders--; this.rideVol -= this.vol[i]; }
    if (!this.riders) this.rideVol = 0;
  }
  // the dump begins (or the dig must end): dirt still loose in or on the bucket joins its load, and the riders are put away
  release() {
    if (!this.truck || !this.g) return;
    // (deepest in the bucket first, up to what it carries, as at breakout: a long pull that ran out of its block put
    // everything in and on the bucket into its load, 1.34 m3 in a bucket that heaps 0.92. The rest stays loose dirt)
    const g = this.g, bk = this.truck, sb = this.sb, room = Math.max(bk.cap, bk.struck), cand = [];
    for (let i = 0; i < g.n; i++) if (this.moved[i] && !this.done[i]) { const H = this.where(g.x[i], g.y[i], g.z[i]); if (H.held || (H.bySteel && g.y[i] > this.F.G0 + 0.3)) cand.push([i, (H.b[0] - sb.E1[0]) * sb.nOut[0] + (H.b[1] - sb.E1[1]) * sb.nOut[1], H]); }
    cand.sort((a, b) => a[1] - b[1]);
    for (const [i, , H] of cand) if (bk.fill + this.vol[i] <= room) this.lodge(i, H);
    this.ride.fill(0); this.riders = 0; this.rideVol = 0; this.truck.riding = 0;
  }
  lostAt() { return this.toW(0, 0); }
  // the block's own frame: u along the bucket's heading (the machine is toward -u), v across, from where the teeth came down
  toW(u, v) { const F = this.F; return [F.x + u * F.c + v * F.s, F.z - u * F.s + v * F.c]; }
  toB(x, z) { const F = this.F, dx = x - F.x, dz = z - F.z; return [dx * F.c - dz * F.s, dx * F.s + dz * F.c]; }
  inPit(x, z, m = 0) { const F = this.F, [u, v] = this.toB(x, z); return u > F.u0 - m && u < F.u1 + m && Math.abs(v) < F.hw + m; }
  // the ground the chip sees: under the block its pit's floor (the grains are the ground there), the game's ground round it
  gAt(x, z) { return this.F && this.inPit(x, z, GRAINTIP.cell) ? this.F.y0 : this.game.groundAt(x, z); }
  // while the bucket digs, dirt at rest in the block stays grains (the bucket may come back through it)
  nearSteel(x, y, z) { return super.nearSteel(x, y, z) || (this.digging && this.inPit(x, z)); }
  nearBucket(x, y, z) { return super.nearSteel(x, y, z); }   // (the steel itself, not the whole pit while it digs: drawing, js/main.js crumbling)
  // each frame no dig is out: the bucket coming down to the ground starts one. Any part of it: a player brings it down
  // curled as often as teeth first, and with the teeth alone watched the belly went in on the old cut, no grains at all
  // (found digging by hand, dev/try_levers.mjs, 8 Dec)
  // the bucket's lowest point over the ground under it: [m over the ground, x, y, z]
  low(bk, B = bk.basis()) {
    const grid = this.game.grid(), o = [1e9, 0, 0, 0];
    for (const p of bk.env) { const P = bk.toWorld(p[0], p[1], 0, B), h = P[1] - grid.heightAt(P[0], P[2]); if (h < o[0]) { o[0] = h; o[1] = P[0]; o[2] = P[1]; o[3] = P[2]; } }
    return o;
  }
  where(x, y, z) { const H = super.where(x, y, z); if (this.noHold) H.held = false; return H; }
  // (game.busy: a way to hold the dig back while the last dump's grains are still out, ?gdbusy=1. Off: a player is back
  // digging within seconds of a dump, the dump's grains take 7 s or more to come to rest, and every such bite went in
  // on the old cut with no grains at all. Found 8 Dec once the dig pushed back and the game's own dig slowed)
  watch(bk) {
    if (this.truck || !this.dev || !this.sb) return false;
    const grid = this.game.grid(), B = bk.basis(), L = bk.lipWorld(B);
    if (grid.gap(L[0], L[2]) > 0) return false;
    // (coming down fast, sooner: a quarter of a second ahead of where it will be; a slammed boom comes at 3.7 m/s)
    const h = this.low(bk, B)[0], dh = Math.min(0.1, Math.max(0, (this.lowH ?? h) - h)); this.lowH = h;
    const why = h > GRAINDIG.near + 15 * dh ? '' : h < -0.05 ? 'no block: in the ground already' : this.game.busy && this.game.busy() ? 'no block: the dump is still out' : 'go';
    if (this.log && why && why !== 'go' && this.whyWas !== why) this.log.push(why); this.whyWas = why;
    if (why !== 'go') return false;   // (already in the ground: the old cut until it comes out)
    if (this.start(bk)) return true;
    if (this.log && this.whyWas !== 'failed') this.log.push('no block: could not be made here'); this.whyWas = 'failed'; return false;
  }
  // at the game's start: one block made and put away untouched, so the chip has its programs ready. The first block of
  // a game took 0.7 s to answer (later ones under 0.1 s): the first bite's ground stood still that long
  warm(bk) { if (this.start(bk)) { this.warming = true; this.sc.digs--; } }
  start(bk) {
    if (this.truck || !this.dev) return false;
    const t0 = performance.now(), r = this.begin(bk); if (r) { this.sc.ms = performance.now() - t0; this.t0 = t0; this.sc.digs++; if (this.log) this.log.push(`start teeth ${bk.lipWorld(bk.basis()).map((v) => v.toFixed(2))} curl ${Math.round(bk.curl)} load ${bk.fill.toFixed(2)} block ${this.g.n}`); }
    return r;
  }
  // carry: loose grains brought over from the block before (recentre); away: the bucket is being pushed away from the
  // machine, so the block's room lies that way
  // the size of the dig's pieces (the dump's take the same, js/main.js): ?gdmpm=1 the soil solver's points
  // (the slow-PC guard's bigger grains, game.digR, grow the solver's points by the same share: fewer of them)
  // how deep a block reaches under the ground: K.deep, or deeper for the bite the auto operator is about to take. From
  // about the 8th bite it bites 0.6 to 0.65 m, the bucket's lowest point went under a 0.65 m block's floor halfway
  // through the pull and a new block was made mid-pull: a 0.15 to 0.4 s freeze (audit 10 Dec, H1-1). ?gddeep=0: as before
  // (the bucket's lowest point goes about 0.05 m under the teeth's bite; 0.15 m under that is enough. 0.25, to 0.95 m, made
  // a third more points and the dig choppier: 172 frames over 50 ms in 4 minutes against 41)
  blockDeep() { const K = GRAINDIG, b = this.game.digDeep ? +this.game.digDeep() || 0 : 0; return b > 0 ? Math.min(K.deepMax, Math.max(K.deep, b + K.deepPad)) : K.deep; }
  pieceR() { const lite = !!this.game.lite, K = GRAINDIG, g = this.game.digR; return this.game.mpm ? (+this.game.mpmR || (lite ? MPMDIG.RLite : MPMDIG.R)) * (g ? g / (lite ? K.RLite : K.R) : 1) : g || (lite ? K.RLite : K.R); }
  begin(bk, carry = null, away = false) {
    const K = GRAINDIG, grid = this.game.grid(), sb = this.shell(bk.prof), lite = !!this.game.lite, MPM = !!this.game.mpm;
    const deep = this.deep = this.blockDeep();   // (how far under the ground the block reaches)
    // (?gdmpm=1: the ground as real soil, js/mpmgrains.js: small points, many more of them)
    const R = this.pieceR(), cap = MPM ? Math.round((lite ? MPMDIG.maxLite : MPMDIG.max) * ((lite ? MPMDIG.RLite : MPMDIG.R) / R) ** 3) : lite ? K.maxLite : K.max;
    const L = bk.lipWorld(bk.basis()), sy = Math.sqrt(8 / 3) * R, sz = Math.sqrt(3) * R, hw = sb.W / 2 + K.side;
    // (the block's top: the ground under the teeth as they come down. Moved on in the middle of a pull the teeth are in
    // their own trench: the ground just ahead of them then, and never so high that the block's floor is not 0.2 m under the teeth)
    // (over a pile: no higher than 0.4 m over the lowest ground the pull will cross, so the block's floor is under the
    // pile and not inside it. With its floor inside a pile the bucket went under it, on the old cut, which shoved the
    // pile's dirt up in spikes beside the bucket. Moved on: the floor 0.3 m under the bucket's lowest part)
    const c0 = Math.cos(bk.yaw), s0 = Math.sin(bk.yaw), hw0 = bk.W / 2; let gMin = grid.heightAt(L[0], L[2]);
    if (!carry) for (let u = -K.back; u <= K.ahead; u += 0.2) for (let v = -hw0; v <= hw0; v += hw0) gMin = Math.min(gMin, grid.heightAt(L[0] + u * c0 + v * s0, L[2] - u * s0 + v * c0));
    /* (and no higher than the ground along the pull, averaged, as the operator's own floor line is measured (js/operator.js, the lane floor): teeth down on the rim of an old trench, the block was measured from the rim, its floor came 0.1 m short of where the bucket went, and the dig moved on halfway through the pull: a 150 ms freeze, on the second or third scoop in a hole. 9 Dec) */ let gAvg = 0; { let n = 0; for (let u = -K.back; u <= 0.001; u += 0.2) { gAvg += grid.heightAt(L[0] + u * c0, L[2] - u * s0); n++; } gAvg /= n; }     const w0 = away ? 0.6 : -0.6, G0 = carry ? Math.min(grid.heightAt(L[0] + w0 * c0, L[2] - w0 * s0), Math.min(L[1], this.low(bk)[2]) + deep - 0.3) : Math.min(grid.heightAt(L[0], L[2]), gMin + 0.4, gAvg), nl = Math.max(3, Math.round((deep - 2 * R) / sy) + 1), y0 = G0 - (2 * R + (nl - 1) * sy);   // (the top layer's tops at the ground)
    // as long as the chip's budget allows
    // (along the pull, u, 0 at the teeth, + away from the machine: from a little past the whole bucket back toward the
    // machine. Brought down curled, the bucket's body is up to 1.4 m PAST its teeth: with the block measured from the
    // teeth alone the body came down outside it, on the old cut. Found digging by hand, 8 Dec. Only the parts of it down
    // near the ground: teeth first, the body stands a metre up in the air past them, and counting it took 0.7 m off the
    // pull's room: the game's own 2.2 m pull ran out of its block halfway)
    const c = Math.cos(bk.yaw), s = Math.sin(bk.yaw), B = bk.basis(); let far = 0, near = 0;
    for (const p of bk.env) { const P = bk.toWorld(p[0], p[1], 0, B); if (P[1] - G0 < 0.5) { const u = (P[0] - L[0]) * c - (P[2] - L[2]) * s; far = Math.max(far, u); near = Math.min(near, u); } }
    // (grains brought over count against the chip's budget past a quarter of it)
    const room = cap - Math.max(0, (carry ? carry.length : 0) - 0.25 * cap), per = (2 * hw / sz) * nl / (2 * R), len = Math.min(K.ahead + K.back, room / per);
    if (!(len > 0.8)) return false;
    // (moved on mid-pull the bucket's body, up to 1.4 m behind its teeth, lies in the trench it has dug: a metre of
    // block behind the teeth is enough there. With all of the body covered, only 0.8 m of a 2.7 m block lay ahead of
    // the pull and it ran out again in a second)
    let u1 = away ? Math.min(-K.ahead, Math.max(near - 0.25, carry ? -1.0 : -9)) + len : Math.max(K.ahead, Math.min(far + 0.25, carry ? 1.0 : 9)), u0 = u1 - len;
    const F = this.F = { x: L[0], z: L[2], c, s, u0, u1, hw, y0, G0, R };
    // (with a pile standing on it the block holds more dirt than its box of flat ground: as long as the chip's budget
    // allows, counted from the dirt really in it)
    { let n = 0; for (let u = u0 + 0.1; u < u1; u += 0.2) for (let v = -hw + 0.1; v < hw; v += 0.2) { const P = this.toW(u, v); n += Math.max(0, Math.min(grid.heightAt(P[0], P[1]), G0 + 0.5) - y0) * 0.04; }
      n /= sz * sy * 2 * R; if (n > 1.2 * room) { const cut = len * (1 - 1.2 * room / n); if (away) u1 -= cut; else u0 += cut; F.u0 = u0; F.u1 = u1; } }
    const off = () => { this.F = null; return false; };
    for (const [u, v] of [[u0, -hw], [u0, hw], [u1, -hw], [u1, hw]]) { const P = this.toW(u, v); if (grid.gap(P[0], P[1]) > 0.5) return off(); }   // (all of it on the pad)
    // the block, packed in its own frame up to the ground as it lies
    let yTop = G0; for (let u = u0; u <= u1; u += 0.2) for (let v = -hw; v <= hw; v += 0.2) { const P = this.toW(u, v); yTop = Math.max(yTop, grid.heightAt(P[0], P[1])); }
    yTop = Math.min(yTop, G0 + 0.5);
    let m = this.game.moist ? this.game.moist() : 'damp'; if (!MOIST[m]) m = 'damp';
    const g = new Grains(Math.ceil(cap * (1 + (yTop - G0) / deep) * 1.1) + 200 + (carry ? carry.length : 0));
    const keep = (u, y, v, r) => { const P = this.toW(u, v); return y + 0.3 * r <= grid.heightAt(P[0], P[1]); };
    const tb = [performance.now()], tm = () => tb.push(performance.now());   /* (tests: where the time to make a block goes, ms: packed, slices, colours, brought over, chip, drape, the rest) */ const info = MPM ? mpmBlock(g, { x0: u0, x1: u1, z0: -hw, z1: hw, y0, y1: yTop }, { R, keep }) : groundBlock(g, { x0: u0, x1: u1, z0: -hw, z1: hw, y0, y1: yTop }, { R, moist: m, keep }); tm();
    let N = g.n; if (N < 50) return off();
    const bu = Float32Array.from(g.x.subarray(0, N)), bv = Float32Array.from(g.z.subarray(0, N));
    for (let i = 0; i < N; i++) { const P = this.toW(bu[i], bv[i]); g.x[i] = g.ox[i] = P[0]; g.z[i] = g.oz[i] = P[1]; }
    if (g.lrx) for (let l = 0; l < g.nl; l++) { const a = g.lrx[l], b = g.lrz[l]; g.lrx[l] = a * F.c + b * F.s; g.lrz[l] = -a * F.s + b * F.c; }   // (each bond's offset, for the shear test: turned with the block)
    this.slices(grid, g, bu, bv, sy); tm();
    // loose dirt lying on the ground there (a pile, the last bite's spill) is loose: a grain in it has no bonds
    // (packed and bonded like the firm ground under it, a spoil pile came up in slabs)
    { const lo = new Uint8Array(N); let any = 0;
      for (let i = 0; i < N; i++) { const cx = grid.cellX(g.x[i]), cz = Math.round((g.z[i] - grid.z0) / grid.dx); if (grid.inside(cx, cz) && g.y[i] > grid.bank[grid.idx(cx, cz)]) { lo[i] = 1; any++; } }
      if (any) for (let l = 0; l < g.nl; l++) if (lo[g.la[l]] || lo[g.lb[l]]) g.lon[l] = 0;
      this.looseHome = lo; this.sc.loose = any; }
    // colours: the topsoil at the top, from where each grain lies (its dirt is still in the ground)
    this.shareTop = new Float32Array(N); this.shareSand = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const cx = grid.cellX(g.x[i]), cz = Math.round((g.z[i] - grid.z0) / grid.dx); if (!grid.inside(cx, cz)) continue;
      const k = grid.idx(cx, cz), r = g.r[i];
      // (loose dirt lying there is what the ground's books say it is: a pile of brown till counted as topsoil, being
      // above where the ground first lay, turned to coal-black lumps as the bucket touched it)
      if (this.looseHome[i] && grid.loose[k] > 1e-6) { this.shareTop[i] = Math.min(1, grid.ltop[k] / grid.loose[k]); this.shareSand[i] = grid.lsand ? Math.min(1, grid.lsand[k] / grid.loose[k]) : 0; continue; }
      this.shareTop[i] = Math.min(1, Math.max(0, (g.y[i] + r - (grid.orig[k] - SOIL.topsoilDepth)) / (2 * r)));
      if (grid.sandOn || grid.sand) this.shareSand[i] = Math.min(1, Math.max(0, grid.sandIn(k, g.y[i] - r, g.y[i] + r) / (2 * r)));
    }
    // (dug dirt comes up mixed: each grain mostly the block's own mix, a third its own layer. Each its own layer alone
    // drew coal-dark topsoil lumps beside cream patches of till; the game's loose dirt is the mix. 8 Dec)
    { let a = 0, b = 0, nb = 0; for (let i = 0; i < N; i++) if (!this.looseHome[i]) { a += this.shareTop[i]; b += this.shareSand[i]; nb++; } a /= nb || 1; b /= nb || 1; const own = +(this.game.digOwn ?? 0.35); for (let i = 0; i < N; i++) if (!this.looseHome[i]) { this.shareTop[i] = own * this.shareTop[i] + (1 - own) * a; this.shareSand[i] = own * this.shareSand[i] + (1 - own) * b; } }
    // the loose grains brought over: as they lie, no bonds, each with the dirt it carries
    const N0 = N; tm();
    if (carry && carry.length) {
      // (nudged clear of the new block's grains: its lattice is not the old one's, and a grain lying 3 cm into one of
      // them was thrown off at metres a second, 383 thrown in a 2-minute dig. Each pushed straight out of what it lies
      // in, a few rounds; lifted clear instead, the ones under the bucket went up into its steel)
      if (this.game.digNudge !== false) this.sc.over = Math.round(nudgeCarry(g, N, carry, R) * 1000);
      else { const C = 2.2 * R, key = (a, b) => a * 65536 + b, bins = new Map(), near = (M, x, z, f) => { const a = Math.floor(x / C) + 32768, b = Math.floor(z / C) + 32768; for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) { const B = M.get(key(a + da, b + db)); if (B) for (const j of B) f(j); } };
        for (let i = 0; i < N; i++) { const k = key(Math.floor(g.x[i] / C) + 32768, Math.floor(g.z[i] / C) + 32768); let b = bins.get(k); if (!b) bins.set(k, b = []); b.push(i); }
        for (let it = 0; it < 12; it++) {
          let worst = 0; const cb = new Map();
          carry.forEach((cg, q) => { const k = key(Math.floor(cg.x / C) + 32768, Math.floor(cg.z / C) + 32768); let b = cb.get(k); if (!b) cb.set(k, b = []); b.push(q); });
          carry.forEach((cg, q) => {
            near(bins, cg.x, cg.z, (j) => { const dx = cg.x - g.x[j], dy = cg.y - g.y[j], dz = cg.z - g.z[j], d = Math.hypot(dx, dy, dz), rr = g.r[j] + cg.r; if (d < rr && d > 1e-6) { const m = (rr - d) / d; cg.x += dx * m; cg.y += dy * m; cg.z += dz * m; if (rr - d > worst) worst = rr - d; } });
            near(cb, cg.x, cg.z, (o) => { if (o <= q) return; const og = carry[o], dx = cg.x - og.x, dy = cg.y - og.y, dz = cg.z - og.z, d = Math.hypot(dx, dy, dz), rr = og.r + cg.r; if (d < rr && d > 1e-6) { const m = 0.5 * (rr - d) / d; cg.x += dx * m; cg.y += dy * m; cg.z += dz * m; og.x -= dx * m; og.y -= dy * m; og.z -= dz * m; } });
          });
          this.sc.over = Math.round(worst * 1000); if (worst < 0.003) break;
        } }
      for (const c of carry) c.i = g.add(c.x, c.y, c.z, c.r, (Math.imul(g.n + 1, 2654435761) >>> 0));
      N = g.n;
      const st = new Float32Array(N), ss = new Float32Array(N), lo = new Uint8Array(N); st.set(this.shareTop); ss.set(this.shareSand); lo.set(this.looseHome);
      for (const c of carry) if (c.i >= 0) { st[c.i] = c.st; ss[c.i] = c.ss; lo[c.i] = 1; }
      this.shareTop = st; this.shareSand = ss; this.looseHome = lo;
    }
    tm(); sb.pos = bk.P.slice(); sb.ang = -(bk.curl + 90) * (Math.PI / 180); sb.yaw = bk.yaw;
    this.truck = bk; this.g = g; this.tr = null; this.plates = null; sb.steelPlates = null; this.moist = m; this.surface = info.surface;
    this.vol = new Float64Array(N); this.top = new Float64Array(N); this.sand = new Float64Array(N); this.left = 0;
    this.lift = this.game.digLift || 1.7; this.clodShare = 1; this.mass = this.game.digMass || K.mass; this.tint = TINT; this.tintK = this.game.digTintK ?? K.tintK; this.dark = this.game.digDark || K.dark;   // (the dump's dirt, the owner's answer 24: the dump's grains take over from these in the bucket)
    // (in the ground: the block's own grains, not loose dirt lying on it nor grains brought over. js/grainsgpu.js firm())
    g.bank = new Uint8Array(N); for (let i = 0; i < N0; i++) g.bank[i] = this.looseHome[i] ? 0 : 1;
    { const tw = performance.now(); this.win = this.window(); this.sc.winMs = Math.round(performance.now() - tw); if (this.game.winTwice) { const t2 = performance.now(); this.window(); this.sc.winMs += `, again ${(performance.now() - t2).toFixed(1)}`; } } this.gg = MPM ? new MpmGrains(this.dev, g, sb, this.win, { moist: m, ...(this.game.mpmCfl ? { cfl: this.game.mpmCfl } : {}), ...(this.game.mpmE ? { E: this.game.mpmE } : {}), ...(this.game.mpmGrip >= 0 ? { grip: this.game.mpmGrip } : {}), ...(this.game.mpmBand > 0 ? { band: this.game.mpmBand } : {}), ...Object.fromEntries((this.game.mpmSet || '').split(',').filter((kv) => kv.includes(':')).map((kv) => [kv.split(':')[0], +kv.split(':')[1]])), solidAt: (x, z, m = 0) => this.F && this.inPit(x, z, -m) ? this.F.y0 + m : this.game.groundAt(x, z) }) : new GpuGrains(this.dev, g, sb, this.win); tm();
    if (MPM && this.game.mpmCut === false) this.gg.noCut = true;   // (?gdmpmcut=0: the solver's let-go does nothing, as before 11 Dec)
    this.away = away; this.holdAt(bk);
    this.gg.land = GRAINTIP.land; this.gg.landAir = GRAINTIP.air; this.gg.landKeep = GRAINTIP.keep;
    this.gg.wall = this.game.digWall ?? K.wall;   // (the pit's sides are walls to the chip: js/grainsgpu.js groundOut)
    if (!carry) { this.dirX = this.dirZ = undefined; this.dirP = null; }
    // (no grain faster than dirt falls off a lifted bucket; and for the first third of a second of a block with grains
    // brought over, hardly faster than the bucket digs: they find their places on the new block's grains without a pop)
    this.calm = carry && carry.length ? 20 : 0; this.gg.vmax = this.calm ? 1.5 : 7;
    this.px = Float32Array.from(g.x.subarray(0, N)); this.py = Float32Array.from(g.y.subarray(0, N)); this.pz = Float32Array.from(g.z.subarray(0, N));
    this.slowT = new Float32Array(N); this.cp = new Float32Array(N); this.popLog = null; /* cp: how far each piece has crumbled as it came to rest, 0 to 1: drawing, js/main.js LEFT_SIZE */ this.pops = 0; this.popsG = 0; this.fly = new Uint8Array(N); this.wasHeld = new Uint8Array(N);
    this.flyN = 0; this.flyBox = 0; this.flySteel = 0; this.flyUp = 0; this.pg = new Float32Array(N).fill(y0); this.age = 0; this.winT = 0;
    this.done = new Uint8Array(N).fill(1); this.nDone = N;   // (done: not out as a grain of its own. All of them, until they move)
    this.moved = new Uint8Array(N); this.ride = new Uint8Array(N); this.rl = new Float32Array(3 * N); this.riders = 0; this.rideVol = 0; this.rideT = 0; this.pool = 0; this.lipP = null; this.wasDown = false;
    // (where each grain lies: where it was packed, from the first frame. Taken once the block had settled on the chip,
    // 20 frames on, a bucket slammed down had its teeth 0.6 m into the block by then and nothing had "moved", 8 Dec)
    this.home = { x: Float32Array.from(g.x.subarray(0, N)), y: Float32Array.from(g.y.subarray(0, N)), z: Float32Array.from(g.z.subarray(0, N)) };
    tm(); this.drapeOn(); tm();
    this.skinned = new Uint8Array(N); this.loose = Uint8Array.from(this.looseHome); this.out = 0; this.settled = false; this.awayT = 0; this.digging = true;
    this.heapK = this.game.digHeapK ?? GRAINDIG.heapK; this.lookN = 0; this.freshAt = 0; this.crumbSeen = -1;
    this.steps = 0; this.readAt = 0; this.lastRead = 0; this.lastFresh = 0; this.inBox = 0; this.dz0 = this.dx0 = 1e9; this.dz1 = this.dx1 = -1;
    if (carry) for (const c of carry) {
      if (c.i < 0) { this.game.land(c.x, c.z, c.vol, c.top, c.sand, GRAINTIP.merge * c.r, 0, null); continue; }   // (no room for it: into the ground where it lies)
      const i = c.i; this.vol[i] = c.vol; this.top[i] = c.top; this.sand[i] = c.sand; this.left += c.vol; this.moved[i] = 1; this.done[i] = 0; this.nDone--; this.out++; this.slowT[i] = c.slow; this.cp[i] = c.cp || 0; this.pg[i] = this.gAt(c.x, c.z);
    }
    this.sc.block = N0; if (this.game.onBlock) this.game.onBlock(); tm(); this.sc.parts = tb.slice(1).map((t, i) => Math.round(t - tb[i])); if (this.log) this.log.push(`block made, ms: ${this.sc.parts.join(' ')}; deep ${deep.toFixed(2)} long ${(F.u1 - F.u0).toFixed(2)} grains ${N0} brought ${carry ? carry.length : 0}${this.gg && this.gg.setupMs ? `; chip set-up ms ${this.gg.setupMs.join(' ')}` : ''}; window ms ${this.sc.winMs}${this.sc.winDiff !== undefined ? ` (off the plain one by ${(this.sc.winDiff * 1000).toFixed(3)} mm)` : ''}`);
    return true;
  }
  // THE GROUND AHEAD STAYS FIRM (js/grainsgpu.js firm()): the ground breaks only as far ahead of the bucket as a real
  // failure wedge reaches: K.reach[0] m, more with depth (K.reach[1] times how deep the bucket is under the ground as it
  // lay), K.reach[2] at most, measured along the pull from the bucket's foremost part down at the ground. Past that
  // line the block's grains are held until the bucket comes to them. ?gdhold=0: off
  // THE GROUND BULGES BEFORE IT BREAKS (8 Dec, the cold checker: "0.35 bucket widths of rubble there complete in 1/20 s",
  // "a pile lying on an intact floor"; real ground lifts and tears first). Drawing only: the books and the chip know
  // nothing of it. The block's top grains carry the drawn ground: while one lies within GRAINDIG.heave of where it lay
  // (let go of the grid or not), the drawn ground at it is where it was at the block's start, plus how far the grain has
  // risen: grid.heave, metres over the grid's own height per cell, read by the ground's drawing (js/main.js groundPatch).
  // Let-go grains under that surface are not drawn as pieces (this.draped). A top grain pushed further is crumbs for
  // good (this.crumb): the drawn ground lets go of it and falls back to the grid, the hole its dirt left. ?gdheave=0: off.
  // THE GROUND CRACKS BEFORE IT BREAKS (9 Dec, the cold checkers: "the teeth sit in untouched ground", "a pile lying on
  // an intact floor"). Drawing only. grid.tear, 0 to 1 a cell: how far the top grains that carry the drawn ground there
  // have been pushed from where they lay (GRAINDIG.tear: none under 0.12 of a radius, full at 0.7; at 1 radius the
  // ground lets go of a grain and it is crumbs). The ground's drawing breaks it into slabs by it (js/main.js TEAR).
  // It only ever grows: cracked ground left standing round a hole stays cracked. ?gdtear=0: off.
  drapeOn() {
    this.drapeOff(); if (this.game.digHeave === false || !this.home) return;
    const grid = this.game.grid(), g = this.g, H = this.home, N = H.x.length, R = this.F.R, dx = grid.dx, C = 2.5 * R, top = new Map();
    let xa = 1e9, xb = -1e9, za = 1e9, zb = -1e9;
    // (the top grains: every grain of the ground within 0.8 of a radius of the highest in its square of 2.5 radii. Taken
    // as the one highest per 1.8-radius square, one square in ten held no top-layer grain and a second-layer grain stood
    // in: after a shallow scrape it held the drawn ground a layer proud of the scraped floor. The code checker, 8 Dec)
    for (let i = 0; i < N; i++) {
      if (this.looseHome[i]) continue; const x = H.x[i], z = H.z[i]; if (x < xa) xa = x; if (x > xb) xb = x; if (z < za) za = z; if (z > zb) zb = z;
      const k = Math.floor(x / C) * 65536 + Math.floor(z / C), t = H.y[i] + g.r[i]; if (!(top.get(k) >= t)) top.set(k, t);
    }
    if (!top.size) return;
    const list = []; for (let i = 0; i < N; i++) if (!this.looseHome[i] && H.y[i] + g.r[i] > top.get(Math.floor(H.x[i] / C) * 65536 + Math.floor(H.z[i] / C)) - 0.8 * R) list.push(i);
    const m = 0.4, cx0 = Math.max(0, Math.floor((xa - m - grid.x0) / dx)), cx1 = Math.min(grid.nx - 1, Math.ceil((xb + m - grid.x0) / dx)), cz0 = Math.max(0, Math.floor((za - m - grid.z0) / dx)), cz1 = Math.min(grid.nz - 1, Math.ceil((zb + m - grid.z0) / dx)), W = cx1 - cx0 + 1, Hh = cz1 - cz0 + 1;
    if (W < 2 || Hh < 2) return;
    const base = new Float32Array(W * Hh); for (let b = 0; b < Hh; b++) for (let a = 0; a < W; a++) base[b * W + a] = grid.bank[(cz0 + b) * grid.nx + cx0 + a];   // (the firm ground's own top: with the loose dirt lying on it counted, a spoil heap scooped off the block stayed drawn, in firm ground's colour, till the dig ended. The code checker, 8 Dec)
    if (!grid.heave) grid.heave = new Float32Array(grid.nx * grid.nz);
    if (this.game.digFresh !== false && !grid.fresh) { grid.fresh = new Float32Array(grid.nx * grid.nz); grid.hot = new Float32Array(grid.nx * grid.nz); }
    if (this.game.digTear !== false && !grid.tear) grid.tear = new Float32Array(grid.nx * grid.nz);
    this.drp = { grid, cx0, cz0, W, Hh, base, acc: new Float32Array(W * Hh), ws: new Float32Array(W * Hh), fl: new Float32Array(W * Hh), tacc: new Float32Array(W * Hh), list: Int32Array.from(list), max: 0, n: 0 };
    this.crumb = new Uint8Array(N); this.draped = new Uint8Array(N); this.shown = new Uint8Array(N);
  }
  drapeOff() {
    const D = this.drp; this.drp = null; this.draped = null; if (!D || !D.grid.heave) return;
    const { grid, cx0, cz0, W, Hh } = D, L = grid.heave, d = grid.dirty; let any = false;
    for (let b = 0; b < Hh; b++) for (let a = 0; a < W; a++) { const c = (cz0 + b) * grid.nx + cx0 + a; if (L[c] !== 0) { L[c] = 0; any = true; } }
    // (grid.fresh and grid.hot are not wiped with the block: they fade in their own time, freshFade(), over this patch)
    if (grid.fresh) { const z = this.fz, xb = cx0 + W - 1, zb = cz0 + Hh - 1; this.fz = z ? { x0: Math.min(z.x0, cx0), x1: Math.max(z.x1, xb), z0: Math.min(z.z0, cz0), z1: Math.max(z.z1, zb) } : { x0: cx0, x1: xb, z0: cz0, z1: zb }; }
    if (any) { d.x0 = Math.min(d.x0, cx0); d.x1 = Math.max(d.x1, cx0 + W - 1); d.z0 = Math.min(d.z0, cz0); d.z1 = Math.max(d.z1, cz0 + Hh - 1); }
  }
  // grid.fresh and grid.hot outside the live block's patch, every frame (the game calls it while this.fz is set): held
  // while a block is live and the bucket still digging (the rest of this pull's trench keeps its broken edge), else
  // down as in drape(). Wiped with the block, the trench's edge went plain in one frame when the pull ran on into a new
  // block, and the fade was cut short at the end of a dig (the code checker, 8 Dec)
  freshFade(dt) {
    const z = this.fz; if (!z) return;
    const grid = this.game.grid(), Fr = grid.fresh, Ht = grid.hot; if (!Fr) { this.fz = null; return; }
    const D = this.drp, hold = !!D && this.busy && this.digging !== false, holdHot = hold && !!this.freshNear, nx = grid.nx;
    let any = false, a0 = 1e9, a1 = -1, b0 = 1e9, b1 = -1;
    for (let cz = z.z0; cz <= z.z1; cz++) for (let cx = z.x0; cx <= z.x1; cx++) {
      if (D && cx >= D.cx0 && cx < D.cx0 + D.W && cz >= D.cz0 && cz < D.cz0 + D.Hh) continue;   // (the live block's own: drape())
      const c = cz * nx + cx, f = Fr[c], h = Ht[c]; if (f === 0 && h === 0) continue;
      any = true; const v = hold ? f : Math.max(0, f - dt / 0.7), u = holdHot ? h : Math.max(0, h - dt / 0.3);
      if (v !== f || u !== h) { Fr[c] = v; Ht[c] = u; if (cx < a0) a0 = cx; if (cx > a1) a1 = cx; if (cz < b0) b0 = cz; if (cz > b1) b1 = cz; }
    }
    if (a1 >= 0) { const d = grid.dirty; d.x0 = Math.min(d.x0, a0); d.x1 = Math.max(d.x1, a1); d.z0 = Math.min(d.z0, b0); d.z1 = Math.max(d.z1, b1); }
    if (!any) this.fz = null;
  }
  drape() {
    const D = this.drp; if (!D) return;
    const { grid, cx0, cz0, W, Hh, base, acc, ws, fl } = D, g = this.g, H = this.home, R = this.F.R, K = this.game.digHeaveK || GRAINDIG.heave, dx = grid.dx, rad = K[2] * R, n = Math.ceil(rad / dx), s2 = (K[0] * R) ** 2, set = this.settled;
    acc.fill(0); ws.fill(0); this.draped.fill(0);
    const Tr = this.game.digTear !== false ? grid.tear : null, tacc = D.tacc, TK = this.game.digTearK || GRAINDIG.tear, ta = TK[0] * R, tb = Math.max(TK[1] * R, ta + 1e-6);
    if (Tr) tacc.fill(0);
    // (the bucket up and gone: the ground bulges no more. What it left lying about where it lay, a crust over the dug-out
    // trench, was still drawn as ground: a flat sheet at the old ground's height with hard-edged dark gaps, "camouflage",
    // the cold checkers, 8 Dec. From then it is what it is, loose pieces, until they lie still and go into the ground.
    // ?gdlid=1: as before. Soil is still drawn under a piece lying about where it lay, the rule below: ?gdfloorover=0
    // switches that off once the bucket is up, as it was until 9 Dec)
    const over = this.digging === false && this.game.digLid === false;
    for (const i of D.list) {
      if (over) { if (this.moved[i]) this.crumb[i] = 1; else continue; }   // (ground that never moved is not marked: the bucket back in this block, it bulges again. The code checker, 8 Dec)
      if (this.crumb[i]) continue;
      let x = H.x[i], z = H.z[i], dy = 0;
      if (this.moved[i]) {
        if (this.done[i]) { this.crumb[i] = 1; continue; }   // (in the bucket, or lying still and back in the grid: the grid draws it)
        // (a piece the teeth have loosened and left lying still lets go of the drawn ground in its own time, K[8] to
        // K[8] + K[9] seconds of lying still, each piece its own: the band of ground the bite has nudged a centimetre
        // crumbles behind the teeth. Held as flat ground until the bucket was up, all of it let go in one frame: "the
        // near end changes from flat ground to a rubble slope between two tiles", the cold checkers, 9 Dec. K[8] < 0: off)
        if ((K[8] ?? 0.5) >= 0 && this.slowT[i] > (K[8] ?? 0.5) + (K[9] ?? 1) * (((i * 2654435761) >>> 0) / 4294967296)) { this.crumb[i] = 1; continue; }
        const ex = g.x[i] - x, ez = g.z[i] - z; dy = g.y[i] - H.y[i];
        if (ex * ex + ez * ez > s2 || dy > K[1] * R || dy < -K[0] * R) { this.crumb[i] = 1; continue; }
        x = g.x[i]; z = g.z[i];
      } else if (set) dy = g.y[i] - H.y[i];
      let tm = 0;   // (how far out of place, 0 to 1: the cracks)
      if (Tr && (set || this.moved[i])) { const d = Math.hypot(g.x[i] - H.x[i], g.y[i] - H.y[i], g.z[i] - H.z[i]); if (d > ta) { const t = Math.min(1, (d - ta) / (tb - ta)); tm = t * t * (3 - 2 * t); } }
      const fx = (x - grid.x0) / dx - cx0, fz = (z - grid.z0) / dx - cz0, a0 = Math.max(0, Math.ceil(fx - n)), a1 = Math.min(W - 1, Math.floor(fx + n)), b0 = Math.max(0, Math.ceil(fz - n)), b1 = Math.min(Hh - 1, Math.floor(fz + n));
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) { const d = Math.hypot(a - fx, b - fz) * dx; if (d < rad) { const w = 1 - d / rad; acc[b * W + a] += w * dy; ws[b * W + a] += w; if (tm > 0) tacc[b * W + a] += w * tm; } }
    }
    // NO BLACK HOLES AMONG THE CRUMBS (cold checker 5: "real gaps between clods are dark brown with soil visible inside,
    // never pure black holes in the ground"). A let-go grain still lying about where it lay (K[5] radii sideways, K[6] up
    // or down) has its dirt out of the grid, so the grid under it is a shaft as deep as the block; the drawn ground
    // there comes up to K[7] of its radius under its middle: the crumbs lie in soil, not over a void. K[5] 0: off.
    const N = H.x.length, f2 = (K[5] * R) ** 2, fr = 1.2 * R, fn = Math.ceil(fr / dx); fl.fill(-1e9);
    if (K[5] > 0 && (!over || this.game.digFloorOver !== false)) for (let i = 0; i < N; i++) {
      if (this.done[i] || this.looseHome[i]) continue;
      const ex = g.x[i] - H.x[i], ez = g.z[i] - H.z[i], ey = g.y[i] - H.y[i]; if (ex * ex + ez * ez > f2 || Math.abs(ey) > K[6] * R) continue;
      const fx = (g.x[i] - grid.x0) / dx - cx0, fz = (g.z[i] - grid.z0) / dx - cz0, t = g.y[i] - K[7] * g.r[i];
      for (let b = Math.max(0, Math.ceil(fz - fn)); b <= Math.min(Hh - 1, Math.floor(fz + fn)); b++) for (let a = Math.max(0, Math.ceil(fx - fn)); a <= Math.min(W - 1, Math.floor(fx + fn)); a++) if (Math.hypot(a - fx, b - fz) * dx < fr && t > fl[b * W + a]) fl[b * W + a] = t;
    }
    const L = grid.heave; let x0 = 1e9, x1 = -1, z0 = 1e9, z1 = -1, mx = 0;
    for (let b = 0; b < Hh; b++) for (let a = 0; a < W; a++) {
      const k = b * W + a, c = (cz0 + b) * grid.nx + cx0 + a, w = ws[k]; let l = 0;
      if (w > K[3]) l = Math.max(0, base[k] + acc[k] / w - grid.surf(c)) * Math.min(1, (w - K[3]) / K[3]);   // (thinning out at the torn edge)
      if (fl[k] > -1e8 && fl[k] - grid.surf(c) > l) l = fl[k] - grid.surf(c);
      if (grid.own && !grid.own[c]) l = 0;   // (the block's own cells only: beside it the ground is the grid's alone, whoever digs it)
      if (l > mx) mx = l;
      if (Math.abs(l - L[c]) > 5e-4 || (l === 0 && L[c] !== 0)) { L[c] = l; if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < z0) z0 = b; if (b > z1) z1 = b; }
      if (Tr && w > K[3] && !(grid.own && !grid.own[c])) { const t = tacc[k] / w; if (t > Tr[c] + 0.02) { Tr[c] = Math.min(1, t); if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < z0) z0 = b; if (b > z1) z1 = b; } }
    }
    if (x1 >= 0) { const d = grid.dirty; d.x0 = Math.min(d.x0, cx0 + x0); d.x1 = Math.max(d.x1, cx0 + x1); d.z0 = Math.min(d.z0, cz0 + z0); d.z1 = Math.max(d.z1, cz0 + z1); }
    // GROUND BEING BROKEN (grid.fresh, 0 to 1 a cell, drawing only, read by js/main.js for the broken edge of a firm cut):
    // up to 1 within GRAINDIG.freshR of the teeth while they are in the ground or within a hand of it (the ground under
    // them, not the block's own level), kept while the bucket digs on, down to 0 over 0.7 s once it has lifted clear. A
    // hole the bucket has left has plain sheared walls; ground breaking at the teeth has crumbs and a torn edge (the
    // cold checkers, 8 Dec). grid.hot, for the chunks in a cut face: the same, but down over 0.3 s from the moment the
    // teeth come up, so the wall the bucket uncovers as it lifts has none stuck in it ("rounded rubble, like boulders").
    // Cells outside this block's patch (an earlier block of the same pull, or a block put away mid-fade): freshFade().
    // Not made with ?gdheave=0 (no drape) or ?gdlive=0
    if (grid.fresh) {
      const Fr = grid.fresh, Ht = grid.hot, P = this.lipW || this.lipP, gone = this.digging === false, dt = Math.min(0.25, Math.max(1, this.readAt - (this.freshAt || 0)) / 60), near = !gone && !!P && P[1] - grid.heightAt(P[0], P[2]) < 0.25, r2 = GRAINDIG.freshR ** 2;
      this.freshAt = this.readAt; this.freshNear = near; let a0 = 1e9, a1 = -1, b0 = 1e9, b1 = -1;
      for (let b = 0; b < Hh; b++) for (let a = 0; a < W; a++) {
        const c = (cz0 + b) * grid.nx + cx0 + a, f = Fr[c], h = Ht[c]; if (!near && f === 0 && h === 0) continue;
        let v = f, u = h, at = false;
        if (near) { const ex = grid.wx(cx0 + a) - P[0], ez = grid.wz(cz0 + b) - P[2]; at = ex * ex + ez * ez < r2; }
        if (gone) v = Math.max(0, f - dt / 0.7); else if (at) v = Math.min(1, f + dt / 0.1);
        u = at ? Math.min(1, h + dt / 0.1) : near ? h : Math.max(0, h - dt / 0.3);
        if (v !== f || u !== h) { Fr[c] = v; Ht[c] = u; if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
      }
      if (a1 >= 0) { const d = grid.dirty; d.x0 = Math.min(d.x0, cx0 + a0); d.x1 = Math.max(d.x1, cx0 + a1); d.z0 = Math.min(d.z0, cz0 + b0); d.z1 = Math.max(d.z1, cz0 + b1); }
    }
    // the let-go grains of the ground lying under that surface: not drawn as pieces
    let nd = 0;
    for (let i = 0; i < N; i++) {
      if (this.done[i] || this.looseHome[i] || this.shown[i]) continue;   // (shown: once drawn as pieces, drawn for good; hidden again when the surface rose over it, the crumbs came and went, cold checker 3)
      const ex = g.x[i] - H.x[i], ez = g.z[i] - H.z[i], a = Math.round((g.x[i] - grid.x0) / dx) - cx0, b = Math.round((g.z[i] - grid.z0) / dx) - cz0, c = (cz0 + b) * grid.nx + cx0 + a;
      if (ex * ex + ez * ez <= s2 && a >= 0 && b >= 0 && a < W && b < Hh && L[c] > 0 && g.y[i] + K[4] * g.r[i] < grid.surf(c) + L[c]) { this.draped[i] = 1; nd++; } else this.shown[i] = 1;
    }
    D.max = mx; D.n = nd;
  }
  holdAt(bk) {
    const F = this.F, K = GRAINDIG; if (!this.gg || !F) return;
    // (not before the block has settled on the chip, look(): held from its first frame, the ground past the line
    // was still as it was packed when the line came to it, settled only then, with no steel near, by more than a
    // third of a radius, and "let go" by itself: lumps and a dig force from ground nothing had touched. The code
    // checker, 8 Dec. A block made mid-pull (recentre) has no line for its first third of a second)
    if (this.game.digHold === false || !this.settled) { this.gg.holdLine(); return; }
    const sgn = this.away ? 1 : -1, B = bk.basis(), L = bk.lipWorld(B); let lead = sgn * this.toB(L[0], L[2])[0];
    for (const p of bk.env) { const P = bk.toWorld(p[0], p[1], 0, B); if (P[1] - F.G0 < 0.5) lead = Math.max(lead, sgn * this.toB(P[0], P[2])[0]); }   // (0.5: the block's ground stands up to there on rising ground; at 0.15 a bucket's back pushed away over a rise went into held grains, the code checker 8 Dec)
    const u = sgn * (lead + Math.min(K.reach[2], K.reach[0] + K.reach[1] * (bk.grainIn || 0))), P = this.toW(u, 0);
    this.holdU = u; this.gg.holdLine(P[0], P[1], Math.atan2(-sgn * F.s, sgn * F.c));   // (the way u grows is (c, -s))
  }
  // which slices of the grid each grain stands for. A cell's column is cut into the layers' slabs; each slab belongs to the
  // grain of that layer nearest the cell (the top one's reaches up to the ground, loose dirt and all). Only cells whose
  // every slab has a free grain are the block's own (grid.own: the old cut leaves them alone); the held rim and the
  // bottom layer stand for the ground beyond and keep theirs
  slices(grid, g, bu, bv, sy) {
    const F = this.F, R = F.R, N = g.n, C = 2 * R, lyOf = new Int16Array(N);
    let nly = 0, near;
    if (this.game.digFlat !== false) {
      // (each layer's grains listed by plan cell in flat arrays, cell by cell in the order they were packed: the Map of
      // arrays this replaced took 9 to 23 ms of the frame the teeth go in, a hitch every bite. Audit 10 Dec, H1-2.
      // The same grain is picked: the same cells in the same order, the first nearest wins)
      let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (let i = 0; i < N; i++) { const ly = lyOf[i] = Math.max(0, Math.round((g.y[i] - (F.y0 + R)) / sy)); if (ly + 1 > nly) nly = ly + 1; const a = Math.floor(bu[i] / C), b = Math.floor(bv[i] / C); if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
      const NA = N ? a1 - a0 + 1 : 1, NB = N ? b1 - b0 + 1 : 1, nc = Math.max(1, nly) * NA * NB, st = new Int32Array(nc + 1), ck = new Int32Array(N), li = new Int32Array(N);
      for (let i = 0; i < N; i++) { const k = ck[i] = (lyOf[i] * NA + Math.floor(bu[i] / C) - a0) * NB + Math.floor(bv[i] / C) - b0; st[k + 1]++; }
      for (let k = 0; k < nc; k++) st[k + 1] += st[k];
      { const cur = st.slice(0, nc); for (let i = 0; i < N; i++) li[cur[ck[i]]++] = i; }
      near = (ly, u, v) => {
        const a = Math.floor(u / C) - a0, b = Math.floor(v / C) - b0; let best = (1.25 * R) ** 2, at = -1;
        if (ly < 0 || ly >= nly) return -1;
        for (let da = -1; da <= 1; da++) { const aa = a + da; if (aa < 0 || aa >= NA) continue;
          for (let db = -1; db <= 1; db++) { const bb = b + db; if (bb < 0 || bb >= NB) continue; const k = (ly * NA + aa) * NB + bb;
            for (let s = st[k], e = st[k + 1]; s < e; s++) { const i = li[s], du = bu[i] - u, dv = bv[i] - v, d = du * du + dv * dv; if (d < best) { best = d; at = i; } } } }
        return at;
      };
    } else {   // (?gdflat=0: as before)
      const key = (ly, a, b) => (ly * 2048 + a + 1024) * 2048 + b + 1024, bins = new Map();
      for (let i = 0; i < N; i++) {
        const ly = lyOf[i] = Math.round((g.y[i] - (F.y0 + R)) / sy); nly = Math.max(nly, ly + 1);
        const k = key(ly, Math.floor(bu[i] / C), Math.floor(bv[i] / C)); let b = bins.get(k); if (!b) bins.set(k, b = []); b.push(i);
      }
      near = (ly, u, v) => {
        const a = Math.floor(u / C), b = Math.floor(v / C); let best = (1.25 * R) ** 2, at = -1;
        for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) { const L = bins.get(key(ly, a + da, b + db)); if (L) for (const i of L) { const d = (bu[i] - u) ** 2 + (bv[i] - v) ** 2; if (d < best) { best = d; at = i; } } }
        return at;
      };
    }
    this.floorY = F.y0 + R + 0.5 * sy;   // (the top of the bottom layer's slab: nothing of the block's is under it)
    const sCell = [], sH = [], sNext = [], head = new Int32Array(N).fill(-1), ownList = [], h0 = new Map();
    if (!grid.own) grid.own = new Uint8Array(grid.n);
    const P = [[F.u0, -F.hw], [F.u0, F.hw], [F.u1, -F.hw], [F.u1, F.hw]].map(([u, v]) => this.toW(u, v));
    const cx0 = Math.max(0, grid.cellX(Math.min(...P.map((p) => p[0])))), cx1 = Math.min(grid.nx - 1, grid.cellX(Math.max(...P.map((p) => p[0]))));
    const cz0 = Math.max(0, Math.round((Math.min(...P.map((p) => p[1])) - grid.z0) / grid.dx)), cz1 = Math.min(grid.nz - 1, Math.round((Math.max(...P.map((p) => p[1])) - grid.z0) / grid.dx));
    const col = [];
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const [u, v] = this.toB(grid.wx(cx), grid.wz(cz)); if (u < F.u0 || u > F.u1 || Math.abs(v) > F.hw) continue;
      const c = grid.idx(cx, cz); if (grid.solid && grid.solid[c]) continue;
      const S = grid.surf(c); col.length = 0; let free = true;
      for (let ly = 1; ly < nly; ly++) { const i = near(ly, u, v); if (i < 0) continue; if (g.held[i]) { free = false; break; } col.push(ly, i); }
      if (!free || !col.length) continue;
      for (let k = 0; k < col.length; k += 2) {
        const lo = F.y0 + R + (col[k] - 0.5) * sy, hi = k + 2 < col.length ? F.y0 + R + (col[k + 2] - 0.5) * sy : S, h = Math.min(hi, S) - Math.min(lo, S);
        if (h > 1e-6) { const i = col[k + 1]; sCell.push(c); sH.push(h); sNext.push(head[i]); head[i] = sCell.length - 1; }
      }
      grid.own[c] = 1; ownList.push(c); h0.set(c, grid.surf(c));
    }
    grid.ownFloor = this.floorY;
    this.sCell = Int32Array.from(sCell); this.sH = Float64Array.from(sH); this.sNext = Int32Array.from(sNext); this.sHead = head; this.ownList = ownList; this.h0 = h0;   // (h0: the ground's height over each cell before the dig, for what the bucket feels)
  }
  // grain i has left the ground: its slices come off the grid and it carries them (never under the block's floor: where
  // something else has already taken the ground, it takes what is left)
  take(i) {
    const grid = this.game.grid(), g = this.g; let v = 0, t = 0, s = 0;
    for (let k = this.sHead[i]; k >= 0; k = this.sNext[k]) {
      const c = this.sCell[k], h = Math.min(this.sH[k], grid.surf(c) - this.floorY); if (!(h > 1e-9)) continue;
      grid.removeTop(c, h, _o); v += _o.loose; t += _o.top; s += _o.sand; this.pool += _o.bank;
    }
    this.vol[i] = v; this.top[i] = t; this.sand[i] = s; this.left += v; this.sc.cut += v; this.sc.grains++;
    this.moved[i] = 1; this.done[i] = 0; this.nDone--; this.out++;
    this.px[i] = g.x[i]; this.py[i] = g.y[i]; this.pz[i] = g.z[i]; this.slowT[i] = 0; this.cp[i] = 0; this.wasHeld[i] = 0; this.pg[i] = this.gAt(g.x[i], g.z[i]);
  }
  gone(i) { super.gone(i); this.out--; }
  // FIRM GROUND LEFT STANDING ALONE CRUMBLES. A piece of the ground the bucket never pushed far enough stays ground,
  // even with the pieces all round it gone: along the trench's rim and on its floor single pieces stood as pointed
  // teeth a hand wide, "little stalagmites", "a sawtooth rim" (the cold checkers, 8 Dec). Real soil does not stand
  // as a 9 cm pillar: a piece with nothing of the ground over it and at most `few` of its six neighbours in its own
  // layer still in the ground lets go (its dirt off the grid as any moved piece's, its bonds cut): it lies there loose,
  // rolls in, or goes with the bucket. Only a piece the dig has left alone: at least two of its neighbours in that
  // layer have been taken (a piece at the corner of a block nobody has touched has few neighbours too, and stays: in
  // dry soil two of those let go of an untouched block, dev/check_grain_dig.mjs part A). The books as for any moved
  // piece. ?gdcrumble=-1: off
  crumble(few) {
    const g = this.g, H = this.home, N = H.x.length, R = this.F.R, C = 2.4 * R, r2 = (2.3 * R) ** 2, map = new Map(), out = [];
    const key = (a, b, c) => ((a + 512) * 1024 + b + 512) * 1024 + c + 512, at = (v) => Math.floor(v / C);
    for (let i = 0; i < N; i++) if (!this.looseHome[i]) { const k = key(at(H.x[i]), at(H.y[i]), at(H.z[i])), l = map.get(k); if (l) l.push(i); else map.set(k, [i]); }
    const hs = this.away ? 1 : -1, hu = this.game.digHold === false || this.holdU === undefined ? null : this.holdU;   // (past the hold line the chip pins a piece where it is: it stays ground)
    for (let i = 0; i < N; i++) {
      if (this.moved[i] || this.looseHome[i] || g.held[i]) continue;
      if (hu !== null && hs * (this.toB(H.x[i], H.z[i])[0] - hu) > 0) continue;
      const x = H.x[i], y = H.y[i], z = H.z[i], a = at(x), b = at(y), c = at(z); let same = 0, gone = 0, over = false;
      for (let da = -1; da <= 1 && !over; da++) for (let db = -1; db <= 1 && !over; db++) for (let dc = -1; dc <= 1 && !over; dc++) {
        const l = map.get(key(a + da, b + db, c + dc)); if (!l) continue;
        for (const j of l) { if (j === i) continue; const ex = H.x[j] - x, ey = H.y[j] - y, ez = H.z[j] - z; if (ex * ex + ey * ey + ez * ez > r2) continue; if (this.moved[j]) { if (ey > -0.5 * R && ey <= 0.5 * R) gone++; continue; } if (ey > 0.5 * R) { over = true; break; } if (ey > -0.5 * R) same++; }
      }
      if (!over && same <= few && gone >= 2) out.push(i);
    }
    const p0 = this.pool;   // (not the bucket's doing: the bucket feels no dig force from it)
    for (const i of out) { this.take(i); this.gg.cut(i); if (this.crumb) this.crumb[i] = 1; this.sc.crumbled = (this.sc.crumbled || 0) + 1; }
    this.pool = p0;
  }
  // WHAT THE BUCKET FEELS (answer 16: hard ground fights back, the engine bogs; loose dirt cuts easily). The game's own
  // dig force (js/dirt.js bucketStep: the soil wedge) reads the grid's cut, and inside the block there is none: the steel
  // cuts grains. So the grains say what is being cut: the firm ground they break out of (each grain's bank volume as it
  // leaves the ground, let out over 0.4 s: slabs let go in bursts; never more than the teeth's own depth under the ground
  // as it lay, across the bucket) and how deep the broken dirt lies against the teeth
  // (the live grains just ahead of the cutting edge, across the bucket's width, as a depth). Ground cut a second time, or
  // a heap of loose lumps, has nothing left to break: only its weight pushes back.
  feel(bk) {
    if (this.game.digForce === false) { bk.grainBank = 0; bk.grainDepth = 0; bk.grainFace = 0; bk.grainIn = 0; return; }
    const g = this.g, B = bk.basis(), L = bk.lipWorld(B), P = this.lipP; this.lipP = L;
    // (the way the teeth go: over 5 cm of travel, so a slow pull counts too)
    { const Q = this.dirP || (this.dirP = L.slice()), dx = L[0] - Q[0], dz = L[2] - Q[2], d = Math.hypot(dx, dz); if (d > 0.05) { this.dirX = dx / d; this.dirZ = dz / d; this.dirP = L.slice(); } }
    const out = this.pool * (1 - Math.exp(-(1 / 60) / 0.4)); this.pool -= out; bk.grainBank = out * 60;
    // (how deep the bucket is under the ground as it lay, any part of it: pressed in belly first the teeth are in the
    // air, and the ground gave way under it as if it were not there. The grid cannot say: its ground is gone as soon
    // as the grains move)
    let dep = 0;
    { const grid = this.game.grid(), at = (x, z) => this.h0.get(grid.idx(Math.round((x - grid.x0) / grid.dx), Math.round((z - grid.z0) / grid.dx)));
      for (const p of bk.env) { const Q = bk.toWorld(p[0], p[1], 0, B), h = at(Q[0], Q[2]); if (h !== undefined && h - Q[1] > dep) dep = h - Q[1]; }
      const h = at(L[0] + (this.dirX || 0) * 0.15, L[2] + (this.dirZ || 0) * 0.15); if (h !== undefined && h - L[1] > dep) dep = h - L[1];
      bk.grainIn = dep; bk.grainFace = bk.W * Math.min(this.deep || GRAINDIG.deep, dep); }   // (a block is that deep, no deeper: against ground heaped up by earlier bites the face read over a metre, 131 kN)
    let V = 0; const hw = bk.W / 2, A = 0.5;
    if (P && this.dirX !== undefined && (bk.contact || dep > 0)) for (let i = 0; i < g.n; i++) {
      if (this.done[i] || g.y[i] < L[1]) continue;
      const rx = g.x[i] - L[0], rz = g.z[i] - L[2], a = rx * this.dirX + rz * this.dirZ; if (a < -0.05 || a > A || Math.abs(rz * this.dirX - rx * this.dirZ) > hw) continue;
      V += this.vol[i];
    }
    bk.grainDepth = Math.min(1, V / ((A + 0.05) * bk.W));
  }
  // how big grain i may be drawn, as a share of its drawn size: its lump is bigger than the grain (one torn mass), and
  // beside the steel it showed through the bucket's plates. The back only between the plates, a plate only inside its
  // own outline (as the lab's, js/grainlab.js steelClear)
  // (a test's look at the lumps beside the side plates: how many, how far from the plate, how big they are drawn)
  plateStats() {
    const g = this.g, sb = this.sb, o = { W: sb.W, in: 0, out: 0, big: 0, list: [] }; if (!g) return o;
    this.plateLine ||= sb.prof.outer.concat((sb.prof.teeth || []).slice(1, 2));
    for (let i = 0; i < g.n; i++) { if (!this.moved[i] || (this.done[i] && !this.ride[i])) continue; const Q = this.toShell(g.x[i], g.y[i], g.z[i]), [bx, by] = sb.local(Q[0], Q[1]); if (!inPoly(this.plateLine, bx, by)) continue;
      const dz = Math.abs(Q[2] - sb.pos[2]), d = dz - sb.W / 2; if (Math.abs(d) > 0.12) continue; const f = this.drawK(i); if (d < 0) o.in++; else o.out++; if (f * g.r[i] * this.mass * 1.5 > Math.abs(d) + 0.02) o.big++; if (o.list.length < 12) o.list.push([+d.toFixed(3), +f.toFixed(2), +g.r[i].toFixed(3)]); }
    return o;
  }
  drawK(i) {
    const g = this.g, sb = this.sb, Q = this.toShell(g.x[i], g.y[i], g.z[i]), M = sb.map, [bx, by] = sb.local(Q[0], Q[1]);
    const fa = Math.round((bx - M.x0) / M.D), fb = Math.round((by - M.y0) / M.D); if (fa < 0 || fb < 0 || fa >= M.NX || fb >= M.NY) return 1;
    const dz = Math.abs(Q[2] - sb.pos[2]), r = g.r[i]; let d = 9;
    if (dz < sb.W / 2 + 0.03 + r) d = Math.abs(M.sd[fb * M.NX + fa]);
    this.plateLine ||= sb.prof.outer.concat((sb.prof.teeth || []).slice(1, 2));
    // (the bucket is W wide over its plates: a side plate's outside is at W / 2 and its inside 3 to 4 cm in from there.
    // Measured to W / 2 from inside, the lumps of grains pressed on a plate stood through it: specks of dirt all over
    // the bucket's side, seen in the clips of 8 Dec)
    if (inPoly(this.plateLine, bx, by)) d = Math.min(d, Math.max(0, dz < sb.W / 2 ? sb.W / 2 - 0.04 - dz : dz - sb.W / 2));
    // (down to a tenth: pressed on a side plate a grain's middle is 2 to 4 cm from it, and at a quarter its lump still
    // stood 4 cm out, through the plate: specks of dirt all over the bucket's side. 8 Dec)
    return Math.min(1, Math.max(0.1, (d - 0.012) / (r * this.mass * 1.5)));   // (a lump reaches up to 1.5 times its drawn size: its own shape, stretched; with less it still stood through the side plates, 8 Dec)
  }
  window() {
    const N = Math.round(GRAINDIG.window / GRAINTIP.cell) + 1, D = GRAINTIP.cell, F = this.F, P = this.toW((F.u0 + F.u1) / 2, 0);
    // (filled by the game's own filler, straight from its grids: 58,000 heights a block, 6 to 22 ms of the frame the teeth
    // go in. Audit 10 Dec, H1-2. ?gdwin=0: as before. The window stays centred on the block: put on the 10 cm lattice it
    // moved up to 5 cm, and h0At's nearest point round the pit's rim changed which grains there are buried, the checker)
    const fast = this.game.groundFill && this.game.digFlat !== false;
    const w = { x0: P[0] - (N - 1) * D / 2, z0: P[1] - (N - 1) * D / 2, D, NX: N, NZ: N, h: new Float32Array(N * N) };
    if (fast) {
      this.game.groundFill(w);
      // (and under the block its pit's floor, as gAt: only the cells round the block's box need the test)
      const m = GRAINTIP.cell, C4 = [[F.u0 - m, -F.hw - m], [F.u0 - m, F.hw + m], [F.u1 + m, -F.hw - m], [F.u1 + m, F.hw + m]].map(([u, v]) => this.toW(u, v));
      const i0 = Math.max(0, Math.floor((Math.min(...C4.map((q) => q[0])) - w.x0) / D)), i1 = Math.min(N - 1, Math.ceil((Math.max(...C4.map((q) => q[0])) - w.x0) / D));
      const j0 = Math.max(0, Math.floor((Math.min(...C4.map((q) => q[1])) - w.z0) / D)), j1 = Math.min(N - 1, Math.ceil((Math.max(...C4.map((q) => q[1])) - w.z0) / D));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (this.inPit(w.x0 + i * D, w.z0 + j * D, m)) w.h[j * N + i] = F.y0;
    } else this.fill(w);
    if (fast && this.game.winCheck) { const w2 = { ...w, h: new Float32Array(N * N) }; this.fill(w2); let d = 0; for (let k = 0; k < N * N; k++) d = Math.max(d, Math.abs(w.h[k] - w2.h[k])); this.sc.winDiff = d; }   // (tests, ?gdwincheck=1: the fast window against the plain one)
    w.h0 = w.h.slice(); return w;
  }
  look(fresh = true) {
    const g = this.g, K = GRAINDIG;
    if (fresh) this.gg.into(g);
    if (fresh && this.t0) { this.sc.lat = performance.now() - this.t0; this.t0 = 0; }   // (tests: ms from the block's start to the chip's first answer)
    // (where each grain lies: where it was packed at first, and "moved" is 2.5 of its radius then, the steel's doing
    // alone: a few dozen grains shift more than one radius as the chip settles the block. Once it has settled, where
    // each unmoved grain lies then, and one radius)
    if (!this.settled && this.readAt > K.settle) { this.settled = true; const H = this.home; for (let i = 0; i < g.n; i++) if (!this.moved[i]) { H.x[i] = g.x[i]; H.y[i] = g.y[i]; H.z[i] = g.z[i]; } }
    {
      // (?gdmpm=1: the same distance as the grains' (their radius, not the soil points' 1.8 cm: at 0.6 cm the block's
      // own 5 mm settling counted a third of it as dug)
      const H = this.home, lim = (this.game.mpm ? (this.settled ? this.game.mpmMoved || MPMDIG.moved : 2.5 * MPMDIG.moved) : (this.settled ? (this.game.digMoved || K.moved) : 2.5) * this.F.R) ** 2, held = g.held;
      for (let i = 0; i < g.n; i++) if (!this.moved[i] && !held[i]) {
        const dx = g.x[i] - H.x[i], dy = g.y[i] - H.y[i], dz = g.z[i] - H.z[i];
        if (dx * dx + dy * dy + dz * dz > lim) this.take(i);
      }
    }
    // (every sixth look, and only when a piece has left the ground since the last time: the test walks the whole block)
    if (this.settled && (this.game.digCrumble ?? K.crumble) >= 0 && (this.lookN = (this.lookN || 0) + 1) % 6 === 0 && this.sc.grains !== this.crumbSeen) { this.crumbSeen = this.sc.grains; this.crumble(this.game.digCrumble ?? K.crumble); }
    // the bucket curled up and out with its load: dirt outside it, up off the ground, lets go of its bonds and falls as
    // loose dirt (bonded, a string of lumps hung from the bucket's lip down to the trench all the way up: bonds here
    // crack by stretch and shear, not by the weight hanging on them)
    const down = !!this.home && this.isDown(), bk = this.truck, sb = this.sb;
    // (tests: dirt thrown up, faster than the bucket ever lifts it; and how high over the ground dirt clear of the bucket gets)
    { const ph = Math.max(1, this.readAt - this.lastRead) / 60; if (!this.calm) for (let i = 0; i < g.n; i++) if (this.moved[i] && !this.done[i] && (g.y[i] - this.py[i]) / ph > 4 && !this.where(g.x[i], g.y[i], g.z[i]).bySteel) { if (this.loose[i] < 2) { this.loose[i] |= 2; this.sc.flung++; if (this.log && this.log.length < 60) this.log.push(`thrown: grain ${i} of ${this.sc.block} block grains, step ${this.steps}, read ${this.readAt}/${this.lastRead}, from y ${this.py[i].toFixed(2)} to ${g.y[i].toFixed(2)}, x ${g.x[i].toFixed(2)} z ${g.z[i].toFixed(2)}, teeth ${this.truck.lipWorld(this.truck.basis()).map((v) => v.toFixed(2))}; in the block's frame u ${this.toB(g.x[i], g.z[i]).map((v) => v.toFixed(2))} of ${this.F.u0.toFixed(2)}..${this.F.u1.toFixed(2)} half width ${this.F.hw.toFixed(2)}, the chip's ground there ${this.gAt(g.x[i], g.z[i]).toFixed(2)} (was ${this.pg[i].toFixed(2)}, at ${this.px[i].toFixed(2)},${this.pz[i].toFixed(2)}: ${this.gAt(this.px[i], this.pz[i]).toFixed(2)}), pit floor ${this.F.y0.toFixed(2)}, ${this.looseHome[i] ? 'loose' : 'bank'}, slow ${this.slowT[i].toFixed(2)}`); } this.sc.flungUp = Math.max(this.sc.flungUp, (g.y[i] - this.py[i]) / ph); } }
    if (down) {
      // what the bucket holds: deepest in it first, up to what it carries (the rest stays loose dirt: it falls off)
      const cand = [], room = Math.max(bk.cap, bk.struck);
      for (let i = 0; i < g.n; i++) {
        if (!this.moved[i] || this.done[i]) continue;
        const H = this.where(g.x[i], g.y[i], g.z[i]);
        if (H.held) cand.push([i, (H.b[0] - sb.E1[0]) * sb.nOut[0] + (H.b[1] - sb.E1[1]) * sb.nOut[1], H]);
        else if (!(this.loose[i] & 1) && g.y[i] > this.F.G0 + 0.2) { this.gg.cut(i); this.loose[i] |= 1; }
      }
      cand.sort((a, b) => a[1] - b[1]);
      for (const [i, , H] of cand) { if (bk.fill + this.vol[i] > room) { if (!(this.loose[i] & 1)) { this.gg.cut(i); this.loose[i] |= 1; } continue; } this.lodge(i, H); }
    }
    this.wasDown = down; bk.riding = this.riders; this.poseRiders();
    this.inTip = true; const m = GrainTip.prototype.look.call(this, false); this.inTip = false;
    this.drape();   // (after this look's grains have gone back into the grid: worked out before, the ground stood a frame too high over dirt just landed. The code checker, 8 Dec)
    // drawn as one dirt surface (js/grainlook.js, the game's makeRestSkin): what has left the ground and lies slow outside
    // the bucket; the rest of what is out is drawn as lumps (in the bucket, riding on it, on the move)
    // (from the ground up: a slow grain is part of the surface only if it lies on the ground or on the surface under it.
    // One lying on dirt still on the move drew a pale spike of surface up to it, half a metre high)
    if (this.g) {
      // (and the heap at the bucket's mouth while the bucket is down at it: lumps. As one surface it drew a smooth
      // boulder half a metre high in front of the bucket, hand dig of 8 Dec)
      const S = this.skinned, ord = [], C = 2 * this.F.R, tops = new Map(), LW = bk.lipWorld(bk.basis()), atIt = this.low(bk)[0] < 0.8;
      for (let i = 0; i < g.n; i++) { S[i] = 0; if (!this.done[i] && this.slowT[i] > 0.08) ord.push(i); }
      ord.sort((a, b) => g.y[a] - g.y[b]);
      for (const i of ord) {
        const x = g.x[i], y = g.y[i], z = g.z[i], r = g.r[i], H = this.where(x, y, z); if (H.held || (H.bySteel && y > this.F.G0 + 0.15)) continue;
        const a = Math.floor(x / C), b = Math.floor(z / C); let under = this.game.groundAt(x, z);
        if (atIt && y - r > under + 1.2 * r && (Math.hypot(x - bk.P[0], z - bk.P[2]) < 1.4 || Math.hypot(x - LW[0], z - LW[2]) < 1.1)) continue;
        for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) { const t = tops.get((a + da) * 65536 + b + db); if (t > under) under = t; }
        if (y - r > under + 0.7 * r) continue;
        S[i] = 1; const k = a * 65536 + b; if (!(tops.get(k) > y + r)) tops.set(k, y + r);
      }
      // the dirt in the bucket just now, still grains (the readout's load climbs through the bite; it becomes the
      // bucket's own load at breakout)
      let v = 0; for (let i = 0; i < g.n; i++) if (!this.done[i] && this.where(g.x[i], g.y[i], g.z[i]).held) v += this.vol[i]; this.inBox = v;
    }
    return m;
  }
  step() {
    if (!this.truck) return 0;
    if (this.warming && (!this.t0 || this.steps > 240)) { this.warming = false; return this.flush(); }
    const bk = this.truck, gg = this.gg, K = GRAINDIG, F = this.F; let merged = 0;
    this.age = Math.min(this.age + 1 / 60, 1);   // (no time limit on the block: each grain's own is its rest)
    const now = performance.now(); if (gg.fresh || !this.lastFresh) this.lastFresh = now;
    if (gg.fresh) merged = this.look(); else if (now - this.lastFresh > 5000) return this.flush();
    this.pose(); this.trimRiders(); this.poseRiders(); bk.riding = this.riders; this.feel(bk); this.holdAt(bk);
    if (!(gg.inflight >= 3)) { const rd = !gg.pending; gg.step(); this.steps++; if (rd) this.readAt = this.steps; if (this.calm && --this.calm === 0) gg.vmax = 7; }
    bk.scoopHeld = this.inBox;
    // the bucket up and clear of the dig (or gone far from it): what is still out comes to rest and merges; then the
    // block is put away (the ground that never moved is the game's ground, as it always was)
    const c = this.toW((F.u0 + F.u1) / 2, 0), far = Math.hypot(bk.P[0] - c[0], bk.P[2] - c[1]) > K.window / 2 - 1.5;
    // (with a load riding, a swing right round to dump behind the machine: the riders stay as they are, they are not
    // on the chip; only what is still loose back at the dig goes into the ground)
    if (far && !this.riders) { if (this.log) this.log.push('end: far'); this.release(); return merged + this.flush(); }
    if (far && this.out > 0) { this.all = this.noHold = true; merged += GrainTip.prototype.look.call(this, false); this.all = this.noHold = false; }
    // (its teeth too: coming down to bite, the pin is 2 m up with the teeth a hand over the ground, and the block was put
    // away and made again)
    // (and every part of it well over where a block would start: the next frame's watch would make one again)
    const lo = this.low(bk), clear = !bk.contact && bk.P[1] - F.G0 > K.clear && bk.lipWorld(bk.basis())[1] - F.G0 > 0.5 && lo[0] > K.near + 0.1 && lo[2] - F.G0 > K.near + 0.1;
    this.awayT = clear ? this.awayT + 1 / 60 : 0; this.digging = !(this.awayT > 0.3);
    this.lipW = bk.lipWorld(bk.basis());   // (where the teeth are, for grid.fresh: drape())
    // (what the bucket left lying in its trench goes into the ground as soon as it lies still: its floor is the block's own
    // unmoved dirt, well over the pit floor the chip knows, so every piece counted as lying on a heap and stood in the
    // trench as rubble 2 to 3 s after the bucket had gone: "rock rubble", the cold checker, 8 Dec. So each piece waits heapK to 3 x heapK rest times, set in begin(). ?gdheapk=0: as before)
    this.rideT = this.riders ? this.rideT + 1 / 60 : 0;
    if (this.rideT > K.rideS) this.release();   // (a load carried about for ever: the game's drawn load from here)
    // the teeth coming down somewhere else with nothing riding: this block is over, the next one starts there
    // (the teeth, not any part: by its lowest point a long pull ended its own block halfway, 18 blocks for 6 loads)
    const L = bk.lipWorld(bk.basis()), again = !this.riders && clear === false && !this.inPit(L[0], L[2], -0.15) && L[1] - this.game.groundAt(L[0], L[2]) < K.near && bk.mouthUpWorld() < 0.3;
    // THE PULL RUNS ON: the bucket, still digging, has come to the end of its block (a player's pull is up to 4 m, a
    // block has about 2.3 m of room): a new block where the bucket is now, the loose dirt round it brought over
    { const lu = this.toB(L[0], L[2])[0], lw = this.toB(lo[1], lo[3]), goAway = (this.dirX || 0) * F.c - (this.dirZ || 0) * F.s > 0.3;
      // (only while the teeth are still down in the dig: curled up and lifting, its heel still at the ground, the
      // bucket made a new block every 0.75 s, seven in a row, and threw the dirt it had heaped. 8 Dec)
      // (and not once the bucket is curling up with its load, its mouth past K.curled: the pull is over. Digging by
      // itself the teeth came to the block's near end halfway up the curl, EVERY scoop: a new block made in one frame,
      // 80 to 150 ms of freeze, the loose dirt round the bucket put into the ground and the readout's load at 0.00
      // for a third of a second. the owner, 9 Dec: "a lot of glitches" on auto dig; seen only in real time, dev/probe_play.mjs)
      const edge = !this.riders && !clear && lo[0] < K.near && L[1] - F.G0 < 0.3 && this.steps > 45 && ((!goAway && Math.min(lu, lw[0]) < F.u0 + 0.3 && !(bk.mouthUpWorld() > K.curled && this.inBox > 0.25)) || (goAway && Math.max(lu, lw[0]) > F.u1 - 0.15) || Math.abs(lw[1]) > 0.2 || lo[2] < this.floorY - 0.1);   // (well under the block's floor: moved on at the floor itself, an ordinary pull moved on 25 times in 9 bites and dug half as deep again)
      if (edge || again) { if (this.log) this.log.push(`moved on: ${again ? 'teeth down elsewhere' : 'the end of the block'}, ${this.out} out; teeth u ${lu.toFixed(2)} lowest u ${lw[0].toFixed(2)} v ${lw[1].toFixed(2)} y ${lo[2].toFixed(2)}, block u ${F.u0.toFixed(2)}..${F.u1.toFixed(2)} floor ${this.floorY.toFixed(2)}, ${goAway ? 'going away' : 'coming in'}, teeth up ${(L[1] - F.G0).toFixed(2)}, mouth ${bk.mouthUpWorld().toFixed(2)}`); return merged + this.recentre(bk, goAway); } }
    if (this.awayT > 0.5 && this.out === 0 && !this.riders) { if (this.log) this.log.push(`end: clear, cut so far ${this.sc.cut.toFixed(2)}`); this.finish(); }
    else if (this.awayT > K.endS && !this.riders && this.out > 0) { this.all = true; merged += GrainTip.prototype.look.call(this, false); this.all = false; if (!this.riders) this.finish(); }
    return merged;
  }
  recentre(bk, away) {
    const g = this.g, L = bk.lipWorld(bk.basis()), carry = [], cy = Math.cos(bk.yaw), sy = Math.sin(bk.yaw), ib = this.inBox;   /* (ib: what the bucket holds, read BEFORE the look below puts the block away and counts none: the readout fell to 0.05 for a third of a second at each move. 9 Dec) */
    for (let i = 0; i < g.n; i++) if (this.moved[i] && !this.done[i]) {
      const x = g.x[i], y = g.y[i], z = g.z[i]; if (!Number.isFinite(x + y + z)) continue;
      // (what the bucket holds, and what lies where the new block will be: the way the pull goes from the teeth. Dirt
      // left behind in the trench goes into the ground: brought over, it lay outside the new block, the ground's loose
      // dirt slid in over it and it was shoved up through that, 20 cm in a blink)
      const u = (x - L[0]) * cy - (z - L[2]) * sy, d = Math.hypot(x - L[0], z - L[2]);
      if (!(d < 1.0 || (d < 2.2 && (away ? u > -0.8 : u < 0.8)) || this.where(x, y, z).held)) continue;
      carry.push({ x, y, z, r: g.r[i], vol: this.vol[i], top: this.top[i], sand: this.sand[i], st: this.shareTop[i], ss: this.shareSand[i], slow: this.slowT[i], cp: this.cp[i], i: -1 });
      this.left -= this.vol[i]; this.done[i] = 1; this.nDone++; this.out--;
    }
    const t0 = performance.now(), nc = carry.length;   // (tests: where a block change's time goes; audit 10 Dec, H1-1)
    this.all = true; const m = GrainTip.prototype.look.call(this, false); this.all = false;   // (the rest: into the ground where it lies)
    const t1 = performance.now();
    // (at the edge of what is brought over, the ground has just risen with its neighbours' dirt: on top of it, not in it)
    for (const c of carry) { const gy = this.game.groundAt(c.x, c.z); if (c.y - c.r < gy - 0.3 * c.r) c.y = gy + 0.7 * c.r; }
    this.finish(); this.sc.moves = (this.sc.moves || 0) + 1;
    const t2 = performance.now();
    if (this.begin(bk, carry, away)) { this.inBox = ib; bk.scoopHeld = ib; }   // (the readout's load does not blink)
    else for (const c of carry) this.game.land(c.x, c.z, c.vol, c.top, c.sand, GRAINTIP.merge * c.r, 0, null);   // (no block there, off the pad: it lands)
    // (the timing line below once sat between the if and its else: every block change then also landed what the bucket
    // carried, dirt made twice, live on the try-it link for a few hours in green-133. check_grain_dig's books guard it)
    if (this.log) this.log.push(`recentre ms: merge ${(t1 - t0).toFixed(0)} finish ${(t2 - t1).toFixed(0)} begin ${(performance.now() - t2).toFixed(0)}; carried ${nc}, merged ${m}`);
    return m;
  }
  flush() {
    if (!this.truck) return 0;
    this.release();
    // (what the bucket could not take lands where it is: a forced end put everything in the bucket into its load,
    // 1.3 m3 in a bucket that holds 0.8 there)
    this.all = this.noHold = true; const m = GrainTip.prototype.look.call(this, false); this.all = this.noHold = false;
    this.finish(); return m;
  }
  finish() {
    const bk = this.truck, grid = this.game.grid(); this.warming = false;
    if (bk) { bk.scoopHeld = 0; bk.riding = 0; bk.grainBank = 0; bk.grainDepth = 0; bk.grainFace = 0; bk.grainIn = 0; }
    this.riders = 0;
    if (this.ownList && grid.own) for (const c of this.ownList) grid.own[c] = 0;
    this.drapeOff();
    this.ownList = null; this.F = null; this.home = null; this.out = 0;
    super.finish();
  }
  idle() {}
}
