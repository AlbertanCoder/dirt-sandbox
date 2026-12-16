// The machine's model posed by its joints: the house, boom, arm, the rams and links that follow them, the track shoes.
// (The same posing as the game's own, js/main.js driveModel, for a page of its own: lab/marbles.html)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeTracks } from './tracks.js?b=16be470af3';
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), D = Math.PI / 180, v = new THREE.Vector3(), q = new THREE.Quaternion();

export async function makeMachine(bytes, rigJson, ex) {
  const g = await new Promise((res, rej) => new GLTFLoader().parse(bytes, '', res, rej)), root = g.scene, N = (n) => root.getObjectByName(n), house = N('EX_HousePivot'), boom = N('EX_BoomPivot'), stick = N('EX_StickPivot'), bucket = N('EX_BucketPivot'), link = N('EX_link_pin');
  root.traverse((m) => { if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; if (/glass/i.test(m.material.name) && !/mirror/i.test(m.material.name)) { m.material = m.material.clone(); Object.assign(m.material, { transparent: true, opacity: 0.32, depthWrite: false }); m.castShadow = false; } });
  const pins = {}; for (const c of rigJson.cylinders || []) { pins[c.barrel] = c.pin_axis; pins[c.rod] = c.pin_axis; } root.updateMatrixWorld(true);
  const aim = [], add = (o, to) => { if (!o || !to) return; o.parent.worldToLocal(to.getWorldPosition(v)); const y = pins[o.name] === 'Z'; aim.push({ o, to, y, q0: o.quaternion.clone(), a0: y ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x) }); };
  root.traverse((o) => { if (/_barrel$/.test(o.name)) add(o, N(o.name.replace(/_barrel$/, '_pinB'))); if (/_rod$/.test(o.name)) add(o, N(o.name.replace(/_rod$/, '_pinA'))); });
  for (const l of rigJson.links ? rigJson.links.map((l) => [l.link, l.aims_at]) : []) add(N(l[0]), N(l[1]));
  const tracks = makeTracks(THREE, root, rigJson); if (tracks) tracks.update([0, 0]);
  return { root, bucketMesh: N('EX_BucketPivot_mesh'),
    // at: where it stands { x, z, h heading rad }; run: how far each track has run (m); j: the joints (deg); M: [height, nose up, right side down] of the machine on its tracks (m, rad, rad)
    pose(j, M, at = null, run = null) { root.position.set(at ? at.x : 0, M[0], at ? at.z : 0); root.rotation.set(M[2], at ? at.h : 0, M[1], 'YZX'); if (run && tracks) tracks.update(run); house.quaternion.setFromAxisAngle(Y, j.swing * D); boom.quaternion.setFromAxisAngle(Z, j.boom * D); stick.quaternion.setFromAxisAngle(Z, -j.stick * D); bucket.quaternion.setFromAxisAngle(Z, -j.bucket * D);
      if (link) { const p = ex.linkPin(j.bucket); link.position.x = p[0]; link.position.y = p[1]; } root.updateMatrixWorld(true);
      for (const a of aim) { a.o.parent.worldToLocal(a.to.getWorldPosition(v)); a.o.quaternion.copy(q.setFromAxisAngle(a.y ? Y : Z, (a.y ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x)) - a.a0)).multiply(a.q0); } } };
}
