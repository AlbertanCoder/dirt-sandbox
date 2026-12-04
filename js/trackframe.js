// The track frames' own paint (the owner, 2 Dec: "paint over it in the game now"). In the machine model the track frames are
// part of the one lower-body mesh (EX_Root_mesh) and share its baked colour picture, where they got so little room that
// the colours of their neighbours in the picture (the tail lights' red, the glass's teal) leak onto them as red and green
// smears. Here their faces are lifted out of that mesh into one of their own, painted the way real ones look at work:
// dark steel, dustier low down (REFERENCE_REAL_MACHINES.md). Its material is plain (no picture), named
// 'track_frame_painted', so the caked-mud shader (cakeMud in js/grime.js, coming with the truck's mud; opt.only) can
// cover it like the truck's parts.
// The model files are not touched; a model whose frames are painted right (the machines terminal's fix,
// RESUME_MACHINES.md) can drop this.
// Which faces (by where their middles are): the lower body's faces more than 1.0 m out from the middle (outside the car
// body) and over 0.1 m up: the track frames' outsides, the roller guards along their bottoms and the track adjusters; and
// the frames' inner walls, 0.8 to 1.0 m out and under 0.5 m up (the car body's legs meet them higher). The tracks,
// shoes, rollers, idlers and sprockets are meshes of their own. Call once, on the model as loaded, before it is posed.
// Returns the new mesh, or null when the model has no such faces (then nothing is changed).
export const FRAME_PAINT = { steel: 0x3a3732, dust: 0x7d705c, out: 1.0, low: 0.1, high: 0.95, inner: 0.8, innerHigh: 0.5, metalness: 0.3, roughness: 0.8 };
// is a face with its middle cy up and cz out (EX_Root frame, m) part of the track frames?
export const isFrameFace = (cy, cz, F = FRAME_PAINT) => {
  const a = Math.abs(cz);
  return cy > F.low && (a > F.out ? cy < F.high : a > F.inner && cy < F.innerHigh);
};

export function repaintTrackFrames(THREE, root) {
  const src = root.getObjectByName('EX_Root_mesh');
  if (!src || !src.isMesh || !src.geometry || !src.geometry.index || Array.isArray(src.material)) return null;
  const g = src.geometry, P = g.attributes.position, N = g.attributes.normal, I = g.index.array, F = FRAME_PAINT;
  if (!N) return null;
  const keep = [], take = [];
  for (let t = 0; t < I.length; t += 3) {
    let cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { cy += P.getY(I[t + k]); cz += P.getZ(I[t + k]); }
    cy /= 3; cz /= 3;
    (isFrameFace(cy, cz, F) ? take : keep).push(I[t], I[t + 1], I[t + 2]);
  }
  if (!take.length) return null;
  // the frames' own mesh: their own copies of the corners they use, the steel dustier toward the ground
  const map = new Map(), pos = [], nor = [], col = [], idx = [];
  const steel = new THREE.Color(F.steel), dust = new THREE.Color(F.dust), c = new THREE.Color();
  for (const v of take) {
    if (!map.has(v)) {
      map.set(v, pos.length / 3);
      const y = P.getY(v);
      pos.push(P.getX(v), y, P.getZ(v)); nor.push(N.getX(v), N.getY(v), N.getZ(v));
      c.copy(steel).lerp(dust, 0.25 + 0.5 * Math.min(1, Math.max(0, (0.75 - y) / 0.5)));   // dust thickest at the bottom edge
      col.push(c.r, c.g, c.b);
    }
    idx.push(map.get(v));
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  fg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  fg.setIndex(idx);
  // drawn and shadowed from the same sides as the model's own paint (its shadows fall exactly as before)
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: F.metalness, roughness: F.roughness, side: src.material.side });
  mat.shadowSide = src.material.shadowSide;
  mat.name = 'track_frame_painted';
  const mesh = new THREE.Mesh(fg, mat);
  mesh.name = 'EX_TrackFrames_painted';
  mesh.position.copy(src.position); mesh.quaternion.copy(src.quaternion); mesh.scale.copy(src.scale);
  src.parent.add(mesh);
  g.setIndex(keep);   // and out of the lower body's own mesh
  return mesh;
}
