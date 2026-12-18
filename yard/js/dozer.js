// The dozer: D6 size, on the same tracks as the excavator. It drives, its blade goes up and down and tilts. Its blade is real steel to the
// lumps (ballgpu.js), built of the same shapes as the bucket, so what it cuts builds up, rolls ahead and spills off both ends by itself.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeTracks } from './tracks.js?b=5704dfb36d';
const D = Math.PI / 180;
// the blade's face from the side, its own frame: 0 is the cutting edge, x ahead, y up. 3.3 m wide, 1.4 m high, hollow by about 0.8 of its height
export const BLADE = { line: [[0, 0], [-0.17, 0.2], [-0.28, 0.46], [-0.32, 0.74], [-0.28, 1.02], [-0.18, 1.26], [-0.1, 1.38]], tip: [0.03, -0.02], half: 1.65, plate: 0.06, tooth: [[-0.06, 0.01], [0.015, -0.015], [0.03, 0.02], [-0.04, 0.08]], teethZ: [-1.57, -0.5, 0.5, 1.57] };
const HUB = [-0.2, 0.45], EDGE = [2.78, 0], ARM = Math.hypot(EDGE[0] - HUB[0], EDGE[1] - HUB[1]), A0 = Math.atan2(HUB[1] - EDGE[1], EDGE[0] - HUB[0]);   // the push arms' pins on the track frames, and the edge at rest on the ground
const LOW = -0.5, HIGH = 1.05, TILT = 8, angle = (lift) => Math.asin((lift - HUB[1]) / ARM) + A0;
// how hard the shoes hold in each soil, as a share of the machine's weight; and dry, damp, wet
const HOLDS = { topsoil: 0.75, clay: 0.85, gravel: 0.55, 'wet dirt': 0.45, sand: 0.5, snow: 0.35 }, WETS = [1, 0.95, 0.7];

export class Dozer {
  constructor() {
    this.kg = 21500; this.com = [0.1, 0.95, 0]; this.q = { lift: 0.4, tilt: 0 }; this.pos = [0, 0, 0]; this.heading = 0; this.trackV = [0, 0]; this.gauge = 2.39; this.I = [19e3, 42e3];
    this.travel = { want: 'slow', slow: 1.05, fast: 1.75 }; this.go = [0, 0]; this.valve = { lift: 0, tilt: 0 }; this.push = 0; this.slip = 0; this.soil = 'topsoil'; this.wet = 1; this.lean = [0, 0, 0, 0]; this.hold = null; this.floor = () => 0;
  }
  setTravel() { this.travel.want = this.travel.want === 'slow' ? 'fast' : 'slow'; }
  // the cutting edge's middle, seen from the machine, and how far the blade is pitched and rolled (right side down is +)
  blade(q = this.q) { const a = angle(q.lift), t = a - A0; return { P: [HUB[0] + ARM * Math.cos(t), HUB[1] + ARM * Math.sin(t), 0], a, roll: q.tilt * D }; }
  edgeY() { const { P } = this.blade(), [y, p] = this.lean; return y + P[0] * Math.sin(p) + P[1] * Math.cos(p); }
  // lv: left, right tracks, blade (+ up), tilt (+ right side down), each -1..1. F: what pushes on the blade in the world (N)
  step(dt, lv, F) {
    const h = this.heading * D, ch = Math.cos(h), sh = Math.sin(h), W = this.kg * 9.81, most = W * (HOLDS[this.soil] || 0.6) * WETS[this.wet], top = this.travel[this.travel.want];
    this.push += ((F[0] * ch - F[2] * sh) - this.push) * 0.15; const u = 0.5 * (this.go[0] + this.go[1]), want = [lv.left || 0, lv.right || 0], way = Math.sign(want[0] + want[1]) || Math.sign(u), load = Math.max(0, -this.push * way), r = load / most;
    // the engine: the harder it pushes the slower the tracks turn; the ground: the closer to what the shoes can hold the more they spin
    this.slip = Math.min(1, 0.02 + 0.1 * r + 4.4 * Math.max(0, r - 0.8)); const ease = Math.max(0.12, 1 - load / 2.6e5), turn = 1 - 0.6 * Math.min(1, r);
    let L = want[0], R = want[1]; { const m = 0.5 * (L + R), d = 0.5 * (R - L) * 0.6 * turn; L = m - d; R = m + d; }
    [L, R].forEach((c, i) => { const to = c * top * ease, a = (Math.abs(to) < Math.abs(this.trackV[i]) ? 2.6 : 1.3) * dt; this.trackV[i] += Math.max(-a, Math.min(a, to - this.trackV[i])); const g = this.trackV[i] * (1 - this.slip), b = 3 * dt; this.go[i] += Math.max(-b, Math.min(b, g - this.go[i])); });
    const v = 0.5 * (this.go[0] + this.go[1]); this.heading += (this.go[1] - this.go[0]) / this.gauge / D * dt; this.pos[0] += v * ch * dt; this.pos[2] -= v * sh * dt;
    // the blade. A steel edge doesn't drop through firm ground: standing still it only bites slowly, going it digs in as fast as it is shown
    const V = this.valve, q = this.q, k = (a, b, t) => a + Math.max(-dt / t, Math.min(dt / t, b - a)); V.lift = k(V.lift, lv.blade || 0, 0.2); V.tilt = k(V.tilt, lv.tilt || 0, 0.2); const inGround = this.edgeY() < this.floor() + 0.01, down = inGround ? 0.04 + 0.3 * Math.abs(v) : 0.5;
    if (Math.abs(V.lift) > 0.02) { q.lift += Math.max(-down, (V.lift > 0 ? 0.45 : 0.5) * V.lift) * dt; this.hold = null; }
    // (let go near the ground it keeps its height while the machine rocks over what it left, as the blade control on a real one does)
    else { const { P } = this.blade(), [y, p] = this.lean, e = this.edgeY(); if (this.hold === null) this.hold = Math.abs(e - this.floor()) < 0.35 || e < 0.05 ? e : NaN; if (this.hold === this.hold) { const to = (this.hold - y - P[0] * Math.sin(p)) / Math.cos(p), m = 0.3 * dt; q.lift += Math.max(-Math.min(m, down * dt), Math.min(m, to - q.lift)); } }
    q.lift = Math.max(LOW, Math.min(HIGH, q.lift)); q.tilt = Math.max(-TILT, Math.min(TILT, q.tilt + 7 * V.tilt * dt));
  }
}

// the detailed model (blender/dozer.py, dozer_body.py): the same pins, edge and face as above, posed by them. rig: its file of pins and tracks
export async function drawDozer(bytes, rig) {
  const g = await new Promise((res, rej) => new GLTFLoader().parse(bytes, '', res, rej)), root = g.scene, N = (n) => root.getObjectByName(n), arms = N('DZ_ArmPivot'), blade = N('DZ_BladePivot'), v = new THREE.Vector3(), q = new THREE.Quaternion();
  root.traverse((m) => { if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; if (/glass/i.test(m.material.name) && !/mirror/i.test(m.material.name)) { m.material = m.material.clone(); Object.assign(m.material, { transparent: true, opacity: 0.3, depthWrite: false }); m.castShadow = false; } });
  // what turns to face its other pin: first the push arms, then the braces standing on them and the lift rams
  const aim = (o, to) => { const q0 = N(o).quaternion.clone(); return { o: N(o), to: N(to), q0, x: new THREE.Vector3(1, 0, 0).applyQuaternion(q0) }; }, first = rig.links.map((l) => aim(l.link, l.aims_at)), then = rig.cylinders.flatMap((c) => [aim(c.barrel, c.pinB), aim(c.rod, c.pinA)]);
  const face = (a) => { a.o.parent.worldToLocal(a.to.getWorldPosition(v)).sub(a.o.position).normalize(); a.o.quaternion.copy(q.setFromUnitVectors(a.x, v)).multiply(a.q0); };
  const t = rig.track, tracks = makeTracks(THREE, root, { excavator: { track: t } }), wheels = []; root.traverse((o) => { const m = /^DZ_(Sprocket|Idler|Roller|Carrier)Pivot_([LR])/.exec(o.name); if (m && !o.isMesh) wheels.push([o, m[2] === 'L' ? 0 : 1, m[1] === 'Sprocket' ? 14 * t.pitch_m / (2 * Math.PI) : m[1] === 'Idler' ? 0.28 : 0.105]); });
  return { root, pose(j, M, at, run) {
    root.position.set(at.x, M[0], at.z); root.rotation.set(M[2], at.h, M[1], 'YZX'); if (run) { tracks.update(run); for (const [o, k, r] of wheels) o.rotation.z = -(run[k] / r) % (2 * Math.PI); }
    arms.rotation.z = angle(j.lift); blade.rotation.x = j.tilt * D; root.updateMatrixWorld(true); first.forEach(face); root.updateMatrixWorld(true); then.forEach(face);
  } };
}
