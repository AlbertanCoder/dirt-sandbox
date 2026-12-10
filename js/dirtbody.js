// The dig's dug dirt drawn as one surface (the owner, 10 Dec, the computer: "smooth surface": the load and the heap round the
// bucket as one continuous dirt surface, like the soil lab's Unreal clip, loose crumbs only at the edges; the phone keeps
// its lumps). Drawing only: the points, the books and the load are untouched. The surface is worked out from the points
// by js/bodynets.js, in a worker (js/bodyworker.js) so the game's frame does not wait for it: a new one is sent as soon
// as the last has come back, and drawn when it comes (a frame or a few behind the points).
//
// makeDirtBody(THREE, scene, opt) -> { mesh, busy(), buf(n), send(P, n, r, C, done, clip), hide(), drop(), stats }
//   clip (optional): the steel the surface stays inside (js/bodynets.js bodyClip)
//   drop(): hides it, and the build still out is not drawn when it comes back (its arrays are taken back all the same).
//   buf(n): arrays to fill with n points (P: x, y, z) and their colours (C: r, g, b, linear) before send.
//   send: starts a build (false if one is still going); done(ms, loose) is called once it is drawn (loose[q]: point q
//   was left out, a crumb on its own). The mesh is in whatever
//   frame the points were given in (set its matrix for another).
//   opt.D: the cell (m); opt.K, opt.S: js/bodynets.js; opt.soil: loadSoils(); opt.worker: false to build on this thread
import { dirtSurface } from './dirtlook.js?b=2c0ede4062';
import { bodyBuilder } from './bodynets.js?b=2c0ede4062';

export function makeDirtBody(THREE, scene, opt = {}) {
  const maxV = opt.maxVerts || 200000, bopt = { D: opt.D, K: opt.K, S: opt.S, RA: opt.RA, mode: opt.mode, near: opt.near, crust: opt.crust, maxCells: opt.maxCells, maxVerts: maxV };
  const pos = new Float32Array(maxV * 3), nor = new Float32Array(maxV * 3), col = new Float32Array(maxV * 3), dl = new Float32Array(maxV * 3), idx = new Uint32Array(maxV * 12);
  for (let k = 0; k < maxV; k++) { dl[3 * k] = 1; dl[3 * k + 1] = 0.6; }
  const geo = new THREE.BufferGeometry(), A = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  const aPos = A(pos, 3), aNor = A(nor, 3), aCol = A(col, 3), aIdx = A(idx, 1);
  geo.setAttribute('position', aPos); geo.setAttribute('normal', aNor); geo.setAttribute('color', aCol); geo.setAttribute('aDirt', new THREE.BufferAttribute(dl, 3)); geo.setIndex(aIdx);
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  dirtSurface(THREE, mat, { soil: opt.soil, clod: opt.clod || 0.12, crumb: opt.crumb || 0.035, rough: opt.rough || 1 });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
  let worker = null;
  if (opt.worker !== false) try { worker = new Worker(new URL('./bodyworker.js', import.meta.url), { type: 'module' }); } catch (e) { worker = null; }
  let local = worker ? null : bodyBuilder(bopt);
  let busy = false, id = 0, cb = null, P = new Float32Array(3 * 4096), C = new Float32Array(3 * 4096), stats = { verts: 0, tris: 0, ms: 0, D: opt.D || 0.02, cells: 0, builds: 0 };
  function apply(o) {
    const nv = Math.min(o.nv, maxV), ni = Math.min(o.ni, idx.length);
    pos.set(o.pos.subarray(0, 3 * nv)); nor.set(o.nor.subarray(0, 3 * nv)); col.set(o.col.subarray(0, 3 * nv)); idx.set(o.idx.subarray(0, ni));
    for (const [b, m] of [[aPos, 3 * nv], [aNor, 3 * nv], [aCol, 3 * nv], [aIdx, ni]]) { b.clearUpdateRanges(); if (m) b.addUpdateRange(0, m); b.needsUpdate = true; }
    geo.setDrawRange(0, ni); mesh.visible = ni > 0;
    stats = { verts: nv, tris: ni / 3, ms: o.ms, D: o.D, cells: o.cells, loose: o.nl, builds: stats.builds + 1 };
  }
  let dropId = -1;   // (drop(): the build out now is not drawn when it comes back: a new block, the checker 10 Dec)
  if (worker) worker.onmessage = (ev) => {
    const o = ev.data; P = o.P; if (o.C) C = o.C; if (o.id !== id) return;
    busy = false; const f = cb; cb = null;
    if (o.id === dropId) return;
    apply(o); if (f) f(o.ms, o.loose);
  };
  if (worker) worker.onerror = () => { worker = null; busy = false; };
  return {
    mesh, mat,
    busy: () => busy,
    buf(n) { if (P.length < 3 * n) { P = new Float32Array(3 * n + 3 * 4096); C = new Float32Array(3 * n + 3 * 4096); } return { P, C }; },
    send(P2, n, r, C2, done, clip = null) {
      if (busy) return false;
      if (!worker) { const o = (local || (local = bodyBuilder(bopt)))(P2, n, r, C2, clip); apply(o); if (done) done(o.ms, o.loose); return true; }
      busy = true; cb = done || null; id++;
      worker.postMessage({ id, P: P2, C: C2, n, r, opt: bopt, clip }, C2 ? [P2.buffer, C2.buffer] : [P2.buffer]);
      if (P2 === P) P = new Float32Array(0); if (C2 === C) C = new Float32Array(0);   // (gone with the message: they come back with the answer)
      return true;
    },
    hide() { mesh.visible = false; },
    drop() { mesh.visible = false; if (busy) dropId = id; },
    get stats() { return stats; },
  };
}
