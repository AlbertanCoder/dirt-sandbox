// The dozer: D6 size, on the same tracks as the excavator. It drives, its blade goes up and down and tilts. Its blade is real steel to the
// lumps (ballgpu.js), built of the same shapes as the bucket, so what it cuts builds up, rolls ahead and spills off both ends by itself.
// Plain shapes for now: the owner wants the push right first, then the detailed model.
import * as THREE from 'three';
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

// drawn in plain shapes on the excavator's own tracks. under: the excavator's model (machinedraw.js), its house hidden
export function drawDozer(under) {
  const root = under.root, house = root.getObjectByName('EX_HousePivot'); house.visible = false; const M = (c, r = 0.55, m = 0.1) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }), paint = M(0xd9a31a), dark = M(0x2b2e31, 0.7), steel = M(0x6d6a66, 0.45, 0.8), glass = new THREE.MeshStandardMaterial({ color: 0x9fb4bf, roughness: 0.1, transparent: true, opacity: 0.35, depthWrite: false });
  const add = (g, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = mat !== glass; m.receiveShadow = true; g.add(m); return m; }, box = (g, x0, x1, y0, y1, z0, z1, mat) => add(g, new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const body = new THREE.Group(); root.add(body); box(body, -1.75, 1.72, 0.62, 1.05, -0.8, 0.8, dark); box(body, 0.25, 1.75, 1.05, 1.95, -0.55, 0.55, paint); box(body, 1.75, 1.83, 0.8, 1.9, -0.5, 0.5, dark); box(body, -1.85, -0.95, 1.05, 1.75, -0.95, 0.95, paint);
  for (const s of [-1, 1]) box(body, -1.5, 0.6, 1.0, 1.06, s > 0 ? 0.8 : -1.5, s > 0 ? 1.5 : -0.8, paint); box(body, -0.95, 0.25, 1.05, 1.6, -0.75, 0.75, paint); box(body, -0.92, 0.22, 1.6, 2.6, -0.72, 0.72, glass); box(body, -1.05, 0.35, 2.6, 2.72, -0.82, 0.82, paint); for (const x of [-0.93, 0.2]) for (const z of [-0.72, 0.72]) box(body, x - 0.04, x + 0.04, 1.6, 2.6, z - 0.04, z + 0.04, dark);
  add(body, new THREE.CylinderGeometry(0.06, 0.06, 0.7, 16), dark, 1.25, 2.25, 0.25);
  const arms = new THREE.Group(); arms.position.set(HUB[0], HUB[1], 0); root.add(arms); for (const s of [-1, 1]) { const a = add(arms, new THREE.BoxGeometry(2.5, 0.2, 0.1), paint, 1.25, -0.06, s * 1.57); a.rotation.z = -0.06; add(arms, new THREE.CylinderGeometry(0.14, 0.14, 0.14, 20).rotateX(Math.PI / 2), dark, 0, 0, s * 1.57); }
  const blade = new THREE.Group(); arms.add(blade); blade.position.set(EDGE[0] - HUB[0], EDGE[1] - HUB[1], 0); { const { line, plate, half } = BLADE, s = new THREE.Shape(), back = line.map((p, i) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [p[0] - (b[1] - a[1]) / l * plate, p[1] + (b[0] - a[0]) / l * plate]; });
    [...line, ...back.reverse()].forEach((p, i) => (i ? s.lineTo(...p) : s.moveTo(...p))); add(blade, new THREE.ExtrudeGeometry(s, { depth: 2 * half, bevelEnabled: false }).translate(0, 0, -half), paint); const e = new THREE.Shape(); [[0.02, -0.01], [0.005, 0.03], [-0.15, 0.21], [-0.17, 0.19]].forEach((p, i) => (i ? e.lineTo(...p) : e.moveTo(...p))); add(blade, new THREE.ExtrudeGeometry(e, { depth: 2 * half + 0.02, bevelEnabled: false }).translate(0, 0, -half - 0.01), steel);
    const w = new THREE.Shape(); line.forEach((p, i) => (i ? w.lineTo(...p) : w.moveTo(...p))); for (const z of [-half - 0.03, half]) add(blade, new THREE.ExtrudeGeometry(w, { depth: 0.03, bevelEnabled: false }).translate(0, 0, z), paint); box(blade, -0.46, -0.34, 0.35, 0.95, -half + 0.1, half - 0.1, dark); }
  const rams = [-1, 1].map((s) => ({ s, a: add(root, new THREE.CylinderGeometry(0.065, 0.065, 1, 16), dark), b: add(root, new THREE.CylinderGeometry(0.035, 0.035, 1, 16), steel) })), p = new THREE.Vector3(), q = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const lay = (m, a, b) => { m.position.copy(a).add(b).multiplyScalar(0.5); const d = b.clone().sub(a), l = d.length(); m.scale.set(1, l, 1); m.quaternion.setFromUnitVectors(up, d.divideScalar(l)); };
  return { root, pose(j, lean, at, run) { under.pose({ swing: 0, boom: 20, stick: 95, bucket: 95 }, lean, at, run); arms.rotation.z = angle(j.lift); blade.rotation.x = j.tilt * D; root.updateMatrixWorld(true); for (const r of rams) { p.set(1.5, 1.72, r.s * 0.62); q.set(-0.4, 0.62, r.s * 0.62); blade.localToWorld(q); root.worldToLocal(q); const m = p.clone().lerp(q, 0.55); lay(r.a, p, m); lay(r.b, m, q); } } };
}
