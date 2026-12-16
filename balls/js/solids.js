// The truck's solid shapes for the balls (assets/collision: hulls by their corners, tyres as wheels) as flat sides, three
// moving parts: the front unit, the rear frame, the box. And where those parts are for a given truck (js/truck.js).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// a hull's sides from its corners: [n out, distance along it]
export function sidesOf(P) {
  const out = []; for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) for (let k = j + 1; k < P.length; k++) { let n = cross(sub(P[j], P[i]), sub(P[k], P[i])); const l = Math.hypot(...n); if (l < 1e-7) continue; n = n.map((v) => v / l); let d = dot(n, P[i]), up = 0, dn = 0; for (const q of P) { const s = dot(n, q) - d; if (s > 2e-4) up++; else if (s < -2e-4) dn++; if (up && dn) break; } if (up && dn) continue; if (up) { n = n.map((v) => -v); d = -d; }
    d = Math.max(...P.map((q) => dot(n, q))); if (!out.some((o) => dot(o, n) > 0.9995 && Math.abs(o[3] - d) < 0.004)) out.push([...n, d]); }
  return out;
}
const ballRound = (P) => { const lo = [0, 1, 2].map((i) => Math.min(...P.map((p) => p[i]))), hi = [0, 1, 2].map((i) => Math.max(...P.map((p) => p[i]))), c = lo.map((v, i) => (v + hi[i]) / 2); return [...c, Math.max(...P.map((p) => Math.hypot(...sub(p, c))))]; };
export function truckParts(shapes, gltf) {
  const node = (n) => gltf.nodes.find((q) => q.name === n).translation || [0, 0, 0], parts = ['TR_Front', 'TR_RearPivot', 'TR_BodyHinge'].map((b) => ({ solids: shapes.filter((s) => s.body === b && s.type === 'hull').map((s) => ({ name: s.name, ball: ballRound(s.points), sides: sidesOf(s.points) })) }));
  for (const s of shapes) if (/^TR_WheelPivot/.test(s.body)) { const c = node(s.body); parts[/front/.test(s.body) ? 0 : 1].solids.push({ name: s.body, ball: [...c, Math.hypot(s.radius, s.half_height)], wheel: [s.radius, s.half_height] }); }
  for (const q of parts) { const P = q.solids.flatMap((h) => [0, 1, 2].flatMap((i) => [-1, 1].map((e) => h.ball.slice(0, 3).map((v, k) => v + (k === i ? e * h.ball[3] : 0))))); q.ball = ballRound(P); q.ball[3] = Math.max(...q.solids.map((h) => Math.hypot(...sub(h.ball, q.ball)) + h.ball[3])); }
  return { parts, pivot: node('TR_RearPivot'), hinge: node('TR_BodyHinge') };
}
// a truck's pose worth remembering (the truck itself moves on)
export const truckNow = (t) => ({ x: t.F[0], z: t.F[1], y: t.y, h: t.hf, g: t.gamma, tip: t.tip, odo: t.odo, on: t.visible, sag: 0.07 * Math.min(1, t.loadKg() / t.p.payload) });
// [front, rear, box]: each its place and its x, y, z axes end to end, in the world less o. Off down the road: far underground
export function partPoses(T, pivot, hinge, o) {
  if (!T.on) return [0, 1, 2].map(() => ({ P: [0, -900, 0], R: [1, 0, 0, 0, 1, 0, 0, 0, 1] }));
  const yaw = (h) => { const c = Math.cos(h), s = Math.sin(h); return [c, 0, -s, 0, 1, 0, s, 0, c]; }, at = (A, v) => [0, 1, 2].map((i) => A.P[i] + v[0] * A.R[i] + v[1] * A.R[3 + i] + v[2] * A.R[6 + i]);
  const a = { P: [T.x - o[0], T.y, T.z - o[2]], R: yaw(T.h) }, b = { P: at(a, pivot), R: yaw(T.h - T.g) }; b.P[1] -= T.sag; const c = Math.cos(T.tip), s = Math.sin(T.tip), R = b.R, box = { P: at(b, hinge), R: [0, 1, 2].map((i) => R[i] * c + R[3 + i] * s).concat([0, 1, 2].map((i) => R[3 + i] * c - R[i] * s), R.slice(6)) };
  return [a, b, box];
}
// is a place inside any of the truck's solids (grown by g)
export function inTruck(parts, poses, p, g = 0) {
  for (let j = 0; j < 3; j++) { const A = poses[j], d = sub(p, A.P), q = [dot(d, A.R.slice(0, 3)), dot(d, A.R.slice(3, 6)), dot(d, A.R.slice(6, 9))]; const B = parts[j].ball; if (Math.hypot(q[0] - B[0], q[1] - B[1], q[2] - B[2]) > B[3] + g) continue;
    for (const h of parts[j].solids) { if (Math.hypot(q[0] - h.ball[0], q[1] - h.ball[1], q[2] - h.ball[2]) > h.ball[3] + g) continue; if (h.wheel ? Math.hypot(q[0] - h.ball[0], q[1] - h.ball[1]) < h.wheel[0] + g && Math.abs(q[2] - h.ball[2]) < h.wheel[1] + g : h.sides.every((s) => dot(s, q) - s[3] < g)) return h.name; } }
  return null;
}
