// The two flexible bucket-cylinder hoses across the boom-to-arm joint (rig file excavator.hose_loops; they are not in the
// model). Each point sits in a named node's frame in Blender axes; every frame the points are moved with their nodes and
// the tube's vertices are rewritten in place (no new geometry per frame: about 150 vertices a hose).
// THREE is passed in so the node checks can use it too.
export function makeHoses(THREE, root, rigJson, tubular = 20, radial = 6) {
  const loops = (rigJson && rigJson.excavator && rigJson.excavator.hose_loops) || [], out = [];
  const mat = new THREE.MeshStandardMaterial({ color: 0x151412, roughness: 0.8, metalness: 0 });   // black rubber
  for (const h of loops) {
    const nodes = h.points.map((p) => root.getObjectByName(p.frame));
    if (nodes.some((n) => !n)) continue;
    const local = h.points.map((p) => { const [x, y, z] = p.blender_xyz; return new THREE.Vector3(x, z, -y); });   // Blender -> glTF axes
    const curve = new THREE.CatmullRomCurve3(local.map((v) => v.clone()));
    const nv = (tubular + 1) * (radial + 1), geo = new THREE.BufferGeometry(), idx = [];
    for (let i = 0; i < tubular; i++) for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    geo.setIndex(idx);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.name = h.name; mesh.castShadow = true;
    out.push({ mesh, nodes, local, curve, r: h.radius_m || 0.02 });
  }
  const P = new THREE.Vector3(), T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), Q = new THREE.Vector3();
  // call after the arm and the cylinders are posed: their world matrices must be current
  function update() {
    for (const h of out) {
      for (let k = 0; k < h.local.length; k++) { h.nodes[k].updateWorldMatrix(false, false); h.curve.points[k].copy(h.local[k]).applyMatrix4(h.nodes[k].matrixWorld); }
      const pos = h.mesh.geometry.getAttribute('position'), nor = h.mesh.geometry.getAttribute('normal'), pa = pos.array, na = nor.array;
      for (let i = 0; i <= tubular; i++) {
        const t = i / tubular;
        h.curve.getPoint(t, P); h.curve.getTangent(t, T);
        // carry the ring's sideways direction along the hose (no twisting): last ring's, made square to the new direction
        if (i === 0) { N.set(0, 1, 0); if (Math.abs(T.y) > 0.9) N.set(1, 0, 0); }
        N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
        for (let j = 0; j <= radial; j++) {
          const a = j / radial * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = 3 * (i * (radial + 1) + j);
          Q.set(c * N.x + s * B.x, c * N.y + s * B.y, c * N.z + s * B.z);
          na[k] = Q.x; na[k + 1] = Q.y; na[k + 2] = Q.z;
          pa[k] = P.x + h.r * Q.x; pa[k + 1] = P.y + h.r * Q.y; pa[k + 2] = P.z + h.r * Q.z;
        }
      }
      pos.needsUpdate = true; nor.needsUpdate = true;
    }
  }
  return { meshes: out.map((h) => h.mesh), hoses: out, update };
}
