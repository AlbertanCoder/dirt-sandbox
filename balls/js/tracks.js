// The track shoes going round (machine models v5 and later: the rig file's excavator.track block and one shoe node per
// side). The model's rigid belts are hidden; each side's shoes are drawn as copies of that one shoe, linked pin to pin
// along the track's pin line (which hangs a little along the top run), and moved by how far that track has run. So a
// track that spins on the spot visibly spins, and the inside track of a turn visibly runs slower or backwards.
// An older model (no track block, or no shoe node): returns null and the belts stay as they were.
// path_xz: the closed pin line in the machine's own frame (x forward, y up here), in the order the shoes travel when the
// machine drives forward: back along the ground, up round the sprocket, forward along the top, down round the idler.
export function makeTracks(THREE, root, rigJson) {
  const tk = rigJson && rigJson.excavator && rigJson.excavator.track;
  if (!tk || !Array.isArray(tk.path_xz) || tk.path_xz.length < 8 || !(tk.shoes > 2)) return null;
  const P = tk.path_xz, n = P.length, cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const len = cum[n], count = tk.shoes, pitch = len / count;   // evenly round the loop (the file's pitch to a fraction of a millimetre)
  const sides = [], found = [];
  for (const name of tk.shoe_nodes || []) {   // look first, change nothing until both sides are known to be there
    const node = root.getObjectByName(name), meshes = []; if (node) node.traverse((o) => { if (o.isMesh) meshes.push(o); });
    if (!meshes.length) return null;
    found.push({ name, node, meshes });
  }
  for (const { name, node, meshes } of found) {
    const left = /_L$/.test(name);
    for (const m of meshes) {
      const inst = new THREE.InstancedMesh(m.geometry, m.material, count);
      inst.name = `${name}_run`; inst.frustumCulled = false;   // the copies reach round the whole undercarriage: never culled by the one shoe's own size
      root.add(inst);
      sides.push({ inst, z: -(left ? tk.y_left : tk.y_right), side: left ? 0 : 1, last: NaN });
    }
    node.visible = false;
  }
  if (!sides.length) return null;
  for (const b of tk.belts || []) { const o = root.getObjectByName(b); if (o) o.visible = false; }
  const pin = new Float64Array(2 * (count + 1)), M4 = new THREE.Matrix4();
  // the pin line at s metres round the loop -> pin[k], pin[k + 1]
  const at = (s, k) => {
    let lo = 0, hi = n;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const a = P[lo], b = P[(lo + 1) % n], f = (s - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
    pin[k] = a[0] + (b[0] - a[0]) * f; pin[k + 1] = a[1] + (b[1] - a[1]) * f;
  };
  return {
    count, length: len, pitch,
    // dist: metres each track has run so far ([left, right], forward +)
    update(dist) {
      for (const S of sides) {
        // each copy is one shoe all the way round the loop (it was put back a pitch every 19 cm, unseen while every shoe was
        // the same; with mud on them, js/grime.js, each copy has its own splashes, which would have jumped back)
        const off = ((dist[S.side] % len) + len) % len;
        if (Math.abs(off - S.last) < 1e-5) continue;
        S.last = off;
        for (let k = 0; k <= count; k++) at((off + k * pitch) % len, 2 * k);
        for (let k = 0; k < count; k++) {
          // a link between two pins: its middle, and its own axes (x along travel, y out of the loop, z across the machine)
          const ax = pin[2 * k], ay = pin[2 * k + 1], bx = pin[2 * k + 2], by = pin[2 * k + 3], l = Math.hypot(bx - ax, by - ay) || 1, tx = (bx - ax) / l, ty = (by - ay) / l;
          M4.set(tx, -ty, 0, (ax + bx) / 2,
            ty, tx, 0, (ay + by) / 2,
            0, 0, 1, S.z,
            0, 0, 0, 1);
          S.inst.setMatrixAt(k, M4);
        }
        S.inst.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
