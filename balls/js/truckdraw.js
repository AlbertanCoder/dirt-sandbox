// The rock truck's model posed for a page of its own (the same posing as the game's driveTruck, js/main.js): fold, box, wheels, rams.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), v = new THREE.Vector3(), q = new THREE.Quaternion();
export async function makeTruck(bytes, rigJson) {
  const g = await new Promise((res, rej) => new GLTFLoader().parse(bytes, '', res, rej)), root = g.scene, N = (n) => root.getObjectByName(n), rear = N('TR_RearPivot'), box = N('TR_BodyHinge'), y0 = rear.position.y, wheels = [];
  root.traverse((m) => { if (/^TR_WheelPivot_/.test(m.name) && !m.isMesh && !/_mesh$/.test(m.name)) wheels.push({ o: m, y0: m.position.y, rear: m.parent === rear }); if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; if (/glass/i.test(m.material.name) && !/mirror/i.test(m.material.name)) { m.material = m.material.clone(); Object.assign(m.material, { transparent: true, opacity: 0.32, depthWrite: false }); m.castShadow = false; } });
  const pins = {}; for (const c of rigJson.cylinders || []) { pins[c.barrel] = c.pin_axis; pins[c.rod] = c.pin_axis; } root.updateMatrixWorld(true);
  const aim = [], add = (o, to) => { if (!o || !to) return; o.parent.worldToLocal(to.getWorldPosition(v)); const y = pins[o.name] === 'Z'; aim.push({ o, to, y, q0: o.quaternion.clone(), a0: y ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x) }); };
  root.traverse((o) => { if (/_barrel$/.test(o.name)) add(o, N(o.name.replace(/_barrel$/, '_pinB'))); if (/_rod$/.test(o.name)) add(o, N(o.name.replace(/_rod$/, '_pinA'))); });
  return { root, pose(T) { root.visible = T.on; if (!T.on) return; root.position.set(T.x, T.y, T.z); root.rotation.set(0, T.h, 0); rear.rotation.set(0, -T.g, 0); rear.position.y = y0 - T.sag; box.quaternion.setFromAxisAngle(Z, T.tip); for (const w of wheels) { w.o.position.y = w.y0 + (w.rear ? T.sag : 0); w.o.quaternion.setFromAxisAngle(Z, -T.odo / 0.805); }
    root.updateMatrixWorld(true); for (const a of aim) { a.o.parent.worldToLocal(a.to.getWorldPosition(v)); a.o.quaternion.copy(q.setFromAxisAngle(a.y ? Y : Z, (a.y ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x)) - a.a0)).multiply(a.q0); } } };
}
