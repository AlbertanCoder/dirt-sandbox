// The rock truck's frame sizes and the inside of its box, measured off the truck model. Shared by the page (main.js)
// and the node number tests, so both use the same box. THREE is passed in (node has no import map).
// T: { root, rear: TR_RearPivot, body: TR_BodyHinge } nodes of the loaded truck model.

// hinge height, front axle to hinge (Lf), hinge to the middle of the rear bogie (Lr), box tip hinge: all from the model
export function truckSpecFromModel(THREE, T, wheelObjs, rigJson = null) {
  T.root.updateMatrixWorld(true);
  const rw = T.rear.getWorldPosition(new THREE.Vector3()), rearX = [];
  for (const o of wheelObjs) { let p = o.parent, onRear = false; while (p) { if (p === T.rear) onRear = true; p = p.parent; } if (onRear) rearX.push(T.rear.worldToLocal(o.getWorldPosition(new THREE.Vector3())).x); }
  const spec = { pivotY: rw.y, Lf: -rw.x, hinge: [T.body.position.x, T.body.position.y] };
  if (rearX.length) spec.Lr = -rearX.reduce((a, b) => a + b, 0) / rearX.length;
  // every wheel: front ones in the front unit's frame (from the front axle on the ground), rear ones in the rear frame
  // (from the hinge); r = how high its middle stands over the ground (its radius)
  spec.wheels = wheelObjs.map((o) => {
    let p = o.parent, onRear = false; while (p) { if (p === T.rear) onRear = true; p = p.parent; }
    const w = o.getWorldPosition(new THREE.Vector3()), l = onRear ? T.rear.worldToLocal(w.clone()) : T.root.worldToLocal(w.clone());
    return { x: l.x, z: l.z, rear: onRear, r: onRear ? l.y + rw.y : l.y };
  });
  if (spec.wheels.length < 6 || spec.wheels.filter((w) => w.rear).length < 4) delete spec.wheels;
  // steering and box tip limits from the rig file's pivot ranges
  for (const p of (rigJson && rigJson.truck && rigJson.truck.pivots) || []) {
    if (p.name === 'TR_RearPivot' && p.deg_range) spec.maxArtic = p.deg_range[1] * Math.PI / 180;
    if (p.name === 'TR_BodyHinge' && p.deg_range) spec.tipMax = p.deg_range[1] * Math.PI / 180;
  }
  return spec;
}

// the box's inside, measured off the truck model: look straight down at a 10 cm grid; the floor is the low, up-facing surface.
// box: the game data's box_interior (optional): side wall tops station by station (they drop at the tail) and the headboard
export function bedFromModel(THREE, T, box = null) {
  const meshes = []; T.body.traverse((o) => { if (o.isMesh) meshes.push(o); });
  if (!meshes.length) return null;
  T.root.updateMatrixWorld(true);
  const bb = new THREE.Box3(), v = new THREE.Vector3();
  for (const m of meshes) { const p = m.geometry.getAttribute('position'); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); T.rear.worldToLocal(v); bb.expandByPoint(v); } }
  const dx = 0.1, nx = Math.round((bb.max.x - bb.min.x) / dx) + 1, nz = Math.round((bb.max.z - bb.min.z) / dx) + 1;
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
  const hy = new Float32Array(nx * nz).fill(NaN), up = new Float32Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    o.set(bb.min.x + ix * dx, bb.max.y + 1, bb.min.z + iz * dx); T.rear.localToWorld(o);
    ray.set(o, down);
    const h = ray.intersectObjects(meshes, false)[0];
    if (!h) continue;
    hy[iz * nx + ix] = T.rear.worldToLocal(h.point.clone()).y;
    up[iz * nx + ix] = h.face.normal.clone().transformDirection(h.object.matrixWorld).y;
  }
  const side = [];                     // side wall tops: the highest hits along both long edges, middle of the box
  for (let ix = Math.round(nx * 0.2); ix < Math.round(nx * 0.8); ix++) for (const z0 of [0, nz - 3]) {
    let m = -1e9; for (let iz = z0; iz < z0 + 3; iz++) { const y = hy[iz * nx + ix]; if (!isNaN(y)) m = Math.max(m, y); }
    if (m > -1e9) side.push(m);
  }
  side.sort((a, b) => a - b);
  const wallTop = side.length ? side[side.length >> 1] : bb.max.y - 0.05;
  let n = 0;
  const inside = (i) => !isNaN(hy[i]) && up[i] > 0.6 && hy[i] < wallTop - 0.25;
  for (let i = 0; i < hy.length; i++) if (inside(i)) n++;
  if (n < 200) return null;
  const S = box && box.cross_sections ? box.cross_sections.slice().sort((a, b) => b.x - a.x) : null;
  const along = (x, key) => {   // a cross-section value at x, straight-line between stations
    let k = 0; while (k < S.length - 2 && x < S[k + 1].x) k++;
    const a = S[k], b = S[k + 1], t = Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
    return a[key] + (b[key] - a[key]) * t;
  };
  return { dx, nx, nz, cx: (bb.min.x + bb.max.x) / 2, cz: (bb.min.z + bb.max.z) / 2, wallTop, tail: bb.min.x,
    wallTopAt: S ? (x) => along(x, 'side_top_y') : null, headTop: box && box.front_plate ? box.front_plate[1][1] : undefined,
    // with the data: nothing outside the inside half width counts as floor (else the lowered side tops at the tail chute,
    // which sit under the floor cut, would hold dirt on top of the walls)
    floor: (x, z) => { const ix = Math.round((x - bb.min.x) / dx), iz = Math.round((z - bb.min.z) / dx), i = iz * nx + ix; return ix >= 0 && iz >= 0 && ix < nx && iz < nz && inside(i) && (!S || Math.abs(z) <= along(x, 'top_half_width')) ? hy[i] : null; } };
}

// level-full volume of a box spec, the way the truck's dirt grid sees it (floor up to the wall top, over the open cells)
export function bedStruck(b) {
  let v = 0;
  for (let iz = 0; iz < b.nz; iz++) for (let ix = 0; ix < b.nx; ix++) {
    const x = b.cx + (ix - (b.nx - 1) / 2) * b.dx, z = b.cz + (iz - (b.nz - 1) / 2) * b.dx, f = b.floor(x, z);
    if (f !== null) v += Math.max(0, (b.wallTopAt ? b.wallTopAt(x) : b.wallTop) - f) * b.dx * b.dx;
  }
  return v;
}
