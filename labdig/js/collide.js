// Steel stops steel: the excavator's boom, arm, bucket and bucket links cannot pass through the rock truck. No three.js here.
// The shapes come from the machines session's collision file (assets/collision_vN.json): convex hulls of up to 64 points,
// each in the frame of the model part it belongs to (glTF axes: x forward, y up, z right; metres). Nothing about a shape is
// typed in here: boom, arm, bucket and link hulls are whatever the file gives for those parts, and so is the truck.
// How it works, each physics step:
//   1. before(ex) remembers where the machine is before the step moves it: joints, place, heading, height and tilt.
//   2. limit(ex, truck, dt), called after the levers AND the footing have moved it, looks at the move made: the smallest
//      gap between any excavator front part and any truck part, before and after. A move that leaves the smallest gap
//      inside the skin (1.5 cm) and smaller than it was is not allowed: each lever is then tried alone, the ones that push
//      steel into steel are put back (as far as they can go: up to the skin) and their speed is zeroed, like a cylinder on
//      relief or a swing that hit something. The other levers keep their move, so sliding along a wall with another lever
//      works. A move that keeps or opens the smallest gap is always allowed.
//      The levers are: swing, boom, arm, bucket, and the machine's own pose in two halves: its travel (place and
//      heading: the tracks, sliding) and its settling (height, pitch and roll: the footing, the ground giving way). So a
//      bucket resting on the truck holds the machine up: it cannot track, roll or sink its steel into the truck; it can
//      still track away while its settling stays held, and it goes on settling the moment the bucket is lifted.
//      A knock (ex.knock, the closing speed in m/s, for the page's jolt and bang) is the moment of impact only: once
//      when a lever of the player's (swing, boom, arm, bucket, travel) is first stopped, not again while that lever goes
//      on being refused, and never for the machine's settling being held.
//   3. stepTruck(ex, truck, dt, clods) steps the truck and applies the same rule the other way round: a truck whose move
//      this step brings its steel inside the skin of the excavator's front parts has that move taken back (truck.held):
//      backing in blind it stops with a bang, any other time it waits until the way is clear.
//   4. Steel already INSIDE steel at the start of a step (nothing the player does can cause that any more; the truck's
//      own height changing under a resting bucket still can): the rule does nothing that step, to machine or truck.
//      Everything is free until the gap is open again, so nothing can get stuck, and no "deeper or not" sums are needed.
// Gap between two hulls: GJK (closest distance between two convex shapes, 0 when they overlap), after a cheap
// ball-against-box test. Nothing is made (no arrays, no objects) in the per-step path: it all lives in fixed scratch arrays.
// The shapes are placed where the game's own sums put the machines (Excavator's joints, truck.toWorld / boxToWorld), which
// is where the page draws them, except that the truck is drawn sitting down on its tyres and springs (front unit 5 to 8 cm,
// rear unit 2 to 10 cm, more with the box full: js/tyres.js RIDE) and its steel here is not: drawn steel is always that far BELOW its shape.
// Repairs made to the file's hulls (each says what it did: `trimmed`, `standIn`, `dropped`, `split`): cylinder points are
// taken out of part hulls; a bucket whose hulls do not wrap the bucket the game digs with gets one stand-in shape; a truck
// hull that fills the inside of the box is left out; a box hull that bends and so bulges into the box is cut at the bend.
// Not in here: cylinders (capsules in the file) are left out (the truck's sit inside its outline, the excavator's ride on
// top of the boom and arm); the truck's height changing and its box tipping are not held back; dirt in the box is not steel.
const D2R = Math.PI / 180;

// ------------------------------------------------------------------ closest distance between two convex hulls (GJK)
// the working corner set (1 to 4 points of "A minus B"), which hull points each came from, and the closest point found
const S = new Float64Array(12), SI = new Int32Array(8);
let sn = 0, cx = 0, cy = 0, cz = 0;
// closest point to the origin on the segment a-b (offsets into S); returns which ends it rests on (bit 0 = a, bit 1 = b)
function seg(a, b) {
  const ax = S[a], ay = S[a + 1], az = S[a + 2], dx = S[b] - ax, dy = S[b + 1] - ay, dz = S[b + 2] - az;
  const dd = dx * dx + dy * dy + dz * dz, t = dd > 0 ? -(ax * dx + ay * dy + az * dz) / dd : 0;
  if (t <= 0) { cx = ax; cy = ay; cz = az; return 1; }
  if (t >= 1) { cx = S[b]; cy = S[b + 1]; cz = S[b + 2]; return 2; }
  cx = ax + t * dx; cy = ay + t * dy; cz = az + t * dz; return 3;
}
// the same on the triangle a-b-c (bits 0, 1, 2)
function tri(a, b, c) {
  const ax = S[a], ay = S[a + 1], az = S[a + 2], bx = S[b], by = S[b + 1], bz = S[b + 2], qx = S[c], qy = S[c + 1], qz = S[c + 2];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = qx - ax, acy = qy - ay, acz = qz - az;
  const d1 = -(abx * ax + aby * ay + abz * az), d2 = -(acx * ax + acy * ay + acz * az);
  if (d1 <= 0 && d2 <= 0) { cx = ax; cy = ay; cz = az; return 1; }
  const d3 = -(abx * bx + aby * by + abz * bz), d4 = -(acx * bx + acy * by + acz * bz);
  if (d3 >= 0 && d4 <= d3) { cx = bx; cy = by; cz = bz; return 2; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 - d3 !== 0 ? d1 / (d1 - d3) : 0; cx = ax + v * abx; cy = ay + v * aby; cz = az + v * abz; return 3; }
  const d5 = -(abx * qx + aby * qy + abz * qz), d6 = -(acx * qx + acy * qy + acz * qz);
  if (d6 >= 0 && d5 <= d6) { cx = qx; cy = qy; cz = qz; return 4; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 - d6 !== 0 ? d2 / (d2 - d6) : 0; cx = ax + w * acx; cy = ay + w * acy; cz = az + w * acz; return 5; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const e = d4 - d3 + (d5 - d6), w = e !== 0 ? (d4 - d3) / e : 0; cx = bx + w * (qx - bx); cy = by + w * (qy - by); cz = bz + w * (qz - bz); return 6; }
  const sum = va + vb + vc;
  if (!(sum !== 0)) return seg(a, b) | 0;      // a triangle squashed to a line: rest on its first edge
  const v = vb / sum, w = vc / sum;
  cx = ax + abx * v + acx * w; cy = ay + aby * v + acy * w; cz = az + abz * v + acz * w; return 7;
}
// one face of the four-corner set: is the origin on its outer side (away from the fourth corner l)? Then the closest point on it
let fbest = 0, fx = 0, fy = 0, fz = 0, fm = 0;
function face(i, j, k, l) {
  const a = 3 * i, b = 3 * j, c = 3 * k, d = 3 * l;
  const ux = S[b] - S[a], uy = S[b + 1] - S[a + 1], uz = S[b + 2] - S[a + 2], vx = S[c] - S[a], vy = S[c + 1] - S[a + 1], vz = S[c + 2] - S[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const so = -(S[a] * nx + S[a + 1] * ny + S[a + 2] * nz), sd = (S[d] - S[a]) * nx + (S[d + 1] - S[a + 1]) * ny + (S[d + 2] - S[a + 2]) * nz;
  if (so * sd > 0) return;                     // the origin is on the inner side of this face
  const m = tri(a, b, c), q = cx * cx + cy * cy + cz * cz;
  if (q < fbest) { fbest = q; fx = cx; fy = cy; fz = cz; fm = (m & 1 ? 1 << i : 0) | (m & 2 ? 1 << j : 0) | (m & 4 ? 1 << k : 0); }
}
// closest point of the corner set to the origin -> cx, cy, cz; returns which corners it rests on (0 = the origin is inside)
function closest() {
  if (sn === 1) { cx = S[0]; cy = S[1]; cz = S[2]; return 1; }
  if (sn === 2) return seg(0, 3);
  if (sn === 3) return tri(0, 3, 6);
  fbest = Infinity; fm = 0;
  face(0, 1, 2, 3); face(0, 2, 3, 1); face(0, 3, 1, 2); face(1, 3, 2, 0);
  if (fm === 0) return 0;
  cx = fx; cy = fy; cz = fz; return fm;
}
// Smallest distance between hull A (na points at PA[oa...], put into B's frame by F[fo .. fo+12): 9 turn numbers row by
// row, then the shift) and hull B (nb points at PB[ob...], in its own frame). 0 = they touch or overlap.
// D[dof .. dof+3]: the direction between the two kept from the last call for this pair (a good first guess: updated here).
// limit: stop as soon as the gap is known to be more than this; what comes back then is only "at least this far" (> limit).
export function hullGap(PA, oa, na, PB, ob, nb, F, fo, D, dof, limit) {
  const r0 = F[fo], r1 = F[fo + 1], r2 = F[fo + 2], r3 = F[fo + 3], r4 = F[fo + 4], r5 = F[fo + 5], r6 = F[fo + 6], r7 = F[fo + 7], r8 = F[fo + 8];
  const tx = F[fo + 9], ty = F[fo + 10], tz = F[fo + 11], l2 = limit * limit;
  let vx = D[dof], vy = D[dof + 1], vz = D[dof + 2];
  if (!(vx * vx + vy * vy + vz * vz > 1e-16)) {   // no guess yet: from B's first point toward A's
    vx = r0 * PA[oa] + r1 * PA[oa + 1] + r2 * PA[oa + 2] + tx - PB[ob]; vy = r3 * PA[oa] + r4 * PA[oa + 1] + r5 * PA[oa + 2] + ty - PB[ob + 1]; vz = r6 * PA[oa] + r7 * PA[oa + 1] + r8 * PA[oa + 2] + tz - PB[ob + 2];
    if (!(vx * vx + vy * vy + vz * vz > 1e-16)) { vx = 1; vy = 0; vz = 0; }
  }
  sn = 0;
  for (let it = 0; it < 64; it++) {
    // the corner of "A minus B" furthest back along v: A's point furthest along -v, B's furthest along +v
    const lx = -(r0 * vx + r3 * vy + r6 * vz), ly = -(r1 * vx + r4 * vy + r7 * vz), lz = -(r2 * vx + r5 * vy + r8 * vz);
    let ia = 0, ib = 0, best = -Infinity;
    for (let i = 0, o = oa; i < na; i++, o += 3) { const d = PA[o] * lx + PA[o + 1] * ly + PA[o + 2] * lz; if (d > best) { best = d; ia = i; } }
    best = -Infinity;
    for (let i = 0, o = ob; i < nb; i++, o += 3) { const d = PB[o] * vx + PB[o + 1] * vy + PB[o + 2] * vz; if (d > best) { best = d; ib = i; } }
    const a = oa + 3 * ia, b = ob + 3 * ib, px = PA[a], py = PA[a + 1], pz = PA[a + 2];
    const wx = r0 * px + r1 * py + r2 * pz + tx - PB[b], wy = r3 * px + r4 * py + r5 * pz + ty - PB[b + 1], wz = r6 * px + r7 * py + r8 * pz + tz - PB[b + 2];
    const vw = vx * wx + vy * wy + vz * wz, vv = vx * vx + vy * vy + vz * vz;
    if (vw > 0 && vw * vw > l2 * vv) { D[dof] = vx; D[dof + 1] = vy; D[dof + 2] = vz; return vw / Math.sqrt(vv); }   // far enough: no need for the exact gap
    if (sn > 0) {
      let done = vv - vw <= 1e-10 * vv;        // no corner lies further back: v is the closest point
      for (let k = 0; k < sn && !done; k++) if (SI[2 * k] === ia && SI[2 * k + 1] === ib) done = true;
      if (done) { D[dof] = vx; D[dof + 1] = vy; D[dof + 2] = vz; return Math.sqrt(vv); }
    }
    const had = sn;
    S[3 * sn] = wx; S[3 * sn + 1] = wy; S[3 * sn + 2] = wz; SI[2 * sn] = ia; SI[2 * sn + 1] = ib; sn++;
    const m = closest();
    if (m === 0) return 0;                     // the origin is inside: the hulls overlap
    let n = 0;
    for (let k = 0; k < sn; k++) if (m & (1 << k)) { if (n !== k) { S[3 * n] = S[3 * k]; S[3 * n + 1] = S[3 * k + 1]; S[3 * n + 2] = S[3 * k + 2]; SI[2 * n] = SI[2 * k]; SI[2 * n + 1] = SI[2 * k + 1]; } n++; }
    sn = n;
    const nn = cx * cx + cy * cy + cz * cz;
    if (nn < 1e-18) return 0;                  // touching
    if (had > 0 && nn >= vv) { D[dof] = vx; D[dof + 1] = vy; D[dof + 2] = vz; return Math.sqrt(vv); }   // rounding: no closer than last time
    vx = cx; vy = cy; vz = cz;
  }
  D[dof] = vx; D[dof + 1] = vy; D[dof + 2] = vz;
  return Math.sqrt(vx * vx + vy * vy + vz * vz);
}

// The flat faces of a hull: every outward face direction with how far the hull reaches along it (nx, ny, nz, reach). Every
// real face is kept (only the same face found again is skipped). Worked out when the file is read (this makes arrays).
// Used to ask whether a point is inside a hull (reading the file, and in the tests), never by the rule itself.
export function hullFaces(P, o, n) {
  const out = [], TOL = 1e-4;
  const add = (x, y, z) => {
    for (let i = 0; i < out.length; i += 4) if (out[i] * x + out[i + 1] * y + out[i + 2] * z > 0.9999995) return;
    let h = -Infinity;
    for (let i = 0, q = o; i < n; i++, q += 3) h = Math.max(h, P[q] * x + P[q + 1] * y + P[q + 2] * z);
    out.push(x, y, z, h);
  };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const a = o + 3 * i, b = o + 3 * j, c = o + 3 * k;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) continue;                  // three points in a line
    nx /= len; ny /= len; nz /= len;
    let pos = false, neg = false;
    for (let m = 0, q = o; m < n && !(pos && neg); m++, q += 3) { const s = (P[q] - P[a]) * nx + (P[q + 1] - P[a + 1]) * ny + (P[q + 2] - P[a + 2]) * nz; if (s > TOL) pos = true; else if (s < -TOL) neg = true; }
    if (pos && neg) continue;                  // points on both sides: not a face
    if (!pos) add(nx, ny, nz);
    if (!neg) add(-nx, -ny, -nz);
  }
  return out;
}
// The straight edges of a hull, as directions (x, y, z each; one of two opposite ones, near-parallel ones once): where two
// of its faces meet along at least two of its points. With the faces, they give the exact depth of an overlap (a figure
// for the tests and probes only: see depth).
export function hullEdges(P, o, n, F) {
  const on = [], out = [];
  for (let q = 0; q < F.length; q += 4) { const s = []; for (let i = 0, a = o; i < n; i++, a += 3) if (Math.abs(F[q] * P[a] + F[q + 1] * P[a + 1] + F[q + 2] * P[a + 2] - F[q + 3]) < 1e-3) s.push(i); on.push(s); }
  for (let a = 0; a < on.length; a++) for (let b = a + 1; b < on.length; b++) {
    let both = 0; for (const i of on[a]) if (on[b].includes(i) && ++both > 1) break;
    if (both < 2) continue;
    const A = 4 * a, B = 4 * b; let x = F[A + 1] * F[B + 2] - F[A + 2] * F[B + 1], y = F[A + 2] * F[B] - F[A] * F[B + 2], z = F[A] * F[B + 1] - F[A + 1] * F[B];
    const l = Math.hypot(x, y, z); if (l < 0.05) continue;
    x /= l; y /= l; z /= l;
    let seen = false; for (let k = 0; k < out.length && !seen; k += 3) if (Math.abs(out[k] * x + out[k + 1] * y + out[k + 2] * z) > 0.9998) seen = true;
    if (!seen) out.push(x, y, z);
  }
  return out;
}

// ------------------------------------------------------------------ reading the models' part trees (when the file is read)
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
// a part's own placement on its parent, as 9 turn numbers row by row, then the shift
function localOf(n) {
  if (n.matrix) { const m = n.matrix; return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[12], m[13], m[14]]; }
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, 2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz,
    2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, t[0], t[1], t[2]];
}
const join = (a, b) => [a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  a[0] * b[9] + a[1] * b[10] + a[2] * b[11] + a[9], a[3] * b[9] + a[4] * b[10] + a[5] * b[11] + a[10], a[6] * b[9] + a[7] * b[10] + a[8] * b[11] + a[11]];
const put = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[9], m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + m[10], m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + m[11]];
function tree(json) {
  const N = (json && json.nodes) || [], up = new Array(N.length), at = new Map();
  N.forEach((n, i) => { at.set(n.name, i); for (const c of n.children || []) up[c] = i; });
  const whole = (i) => { let m = IDENT; for (let k = i; k !== undefined; k = up[k]) m = join(localOf(N[k]), m); return m; };   // placement in the whole model, as built
  return { N, up, at, whole };
}
// the points of one shape of the file: a hull's own points; a tyre (cylinder) as two 16-sided rings just outside its round
function shapePoints(s) {
  if (s.type === 'hull' && Array.isArray(s.points) && s.points.length) return s.points;
  if (s.type === 'cylinder' && s.radius > 0) {
    const c = s.center || [0, 0, 0], ax = { x: 0, y: 1, z: 2 }[s.axis] ?? 2, u = (ax + 1) % 3, v = (ax + 2) % 3, r = s.radius / Math.cos(Math.PI / 16), out = [];
    for (const e of [-1, 1]) for (let k = 0; k < 16; k++) { const p = [0, 0, 0], a = k * Math.PI / 8; p[ax] = c[ax] + e * s.half_height; p[u] = c[u] + r * Math.cos(a); p[v] = c[v] + r * Math.sin(a); out.push(p); }
    return out;
  }
  return null;   // capsules (cylinders and rods): not used
}
const FRONT = { EX_BoomPivot: 0, EX_StickPivot: 1, EX_BucketPivot: 2 };   // the moving parts the excavator's hulls ride on; 3 = guide link, 4 = power link
const GUIDE_PIN = /^EX_guide_link.*_pin$/, POWER_PIN = /^EX_power_link.*_pin$/;
const TRUCK_PART = { TR_BodyHinge: 2, TR_RearPivot: 1, TR_Root: 0 };     // 0 = front frame (cab end), 1 = rear frame, 2 = the tipping box

// frame o = frame i, then moved by (x, y, z) and turned by a (radians) about its own x, y or z (ax 0, 1, 2); both in F
function hang(F, o, i, x, y, z, ax, a) {
  const c = Math.cos(a), s = Math.sin(a);
  const r0 = F[i], r1 = F[i + 1], r2 = F[i + 2], r3 = F[i + 3], r4 = F[i + 4], r5 = F[i + 5], r6 = F[i + 6], r7 = F[i + 7], r8 = F[i + 8];
  F[o + 9] = F[i + 9] + r0 * x + r1 * y + r2 * z; F[o + 10] = F[i + 10] + r3 * x + r4 * y + r5 * z; F[o + 11] = F[i + 11] + r6 * x + r7 * y + r8 * z;
  if (ax === 2) { F[o] = c * r0 + s * r1; F[o + 1] = c * r1 - s * r0; F[o + 2] = r2; F[o + 3] = c * r3 + s * r4; F[o + 4] = c * r4 - s * r3; F[o + 5] = r5; F[o + 6] = c * r6 + s * r7; F[o + 7] = c * r7 - s * r6; F[o + 8] = r8; }
  else if (ax === 1) { F[o] = c * r0 - s * r2; F[o + 1] = r1; F[o + 2] = s * r0 + c * r2; F[o + 3] = c * r3 - s * r5; F[o + 4] = r4; F[o + 5] = s * r3 + c * r5; F[o + 6] = c * r6 - s * r8; F[o + 7] = r7; F[o + 8] = s * r6 + c * r8; }
  else { F[o] = r0; F[o + 1] = c * r1 + s * r2; F[o + 2] = c * r2 - s * r1; F[o + 3] = r3; F[o + 4] = c * r4 + s * r5; F[o + 5] = c * r5 - s * r4; F[o + 6] = r6; F[o + 7] = c * r7 + s * r8; F[o + 8] = c * r8 - s * r7; }
}
// how far the point (x, y, z) is from the box B[o .. o+6) (low corner, high corner); 0 inside
function boxGap(B, o, x, y, z) {
  const dx = Math.max(B[o] - x, 0, x - B[o + 3]), dy = Math.max(B[o + 1] - y, 0, y - B[o + 4]), dz = Math.max(B[o + 2] - z, 0, z - B[o + 5]);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
const wrap = (a) => (a > 180 ? a - 360 : a < -180 ? a + 360 : a);
// a list of hulls ({ name, car: the part it rides on, pts }) laid out in flat arrays: points, a box and a ball round each, its faces
function pack(list) {
  const n = list.length, tot = list.reduce((a, h) => a + h.pts.length, 0);
  const P = new Float64Array(3 * tot), off = new Int32Array(n), cnt = new Int32Array(n), car = new Int32Array(n), box = new Float64Array(6 * n), ball = new Float64Array(4 * n), fo = new Int32Array(n), fn = new Int32Array(n), faces = [], go = new Int32Array(n), gn = new Int32Array(n), edges = [];
  let o = 0;
  list.forEach((h, i) => {
    off[i] = o; cnt[i] = h.pts.length; car[i] = h.car;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const p of h.pts) { for (let a = 0; a < 3; a++) { P[o + a] = p[a]; lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); } o += 3; }
    const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    box.set([...lo, ...hi], 6 * i); ball.set([...c, Math.max(...h.pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])))], 4 * i);
    const f = hullFaces(P, off[i], cnt[i]); fo[i] = faces.length / 4; fn[i] = f.length / 4; for (const v of f) faces.push(v);
    const g = hullEdges(P, off[i], cnt[i], f); go[i] = edges.length / 3; gn[i] = g.length / 3; for (const v of g) edges.push(v);
  });
  return { n, P, off, cnt, car, box, ball, fo, fn, face: new Float64Array(faces), go, gn, edge: new Float64Array(edges), name: list.map((h) => h.name) };
}
// how far the point (x, y, z) is inside the hull whose faces are F (m); minus: outside, by about that much
function inHull(F, x, y, z) { let least = Infinity; for (let q = 0; q < F.length; q += 4) { const d = F[q + 3] - (F[q] * x + F[q + 1] * y + F[q + 2] * z); if (d < least) least = d; } return least; }
const facesOf = (pts) => hullFaces(new Float64Array(pts.flat()), 0, pts.length);

export class Steel {
  // file: the collision file; exJson, trJson: the two models' part trees (the JSON inside each .glb)
  // opt.bucket: { outline: the bucket's convex outline seen from the side, in the bucket's own frame (Bucket.env of
  // js/dirt.js: x along the bucket from the pin, y across), half: half its width over the side cutters (Bucket.halfSide) }
  constructor(file, exJson, trJson, opt = {}) {
    this.skin = opt.skin ?? 0.015;   // m: steel stops this far from steel (a hair's width on screen)
    this.on = true;
    this.undone = 0;                 // steps on which a lever move was refused
    this.stops = { swing: 0, boom: 0, stick: 0, bucket: 0, tracks: 0, settle: 0 };   // the same, lever by lever (tracks: the machine's travel; settle: its settling on the ground)
    this.held = 0;                   // levers refused the last time they moved (bits 1 swing, 2 boom, 4 arm, 8 bucket, 16 travel, 32 settling): a lever in here does not knock again
    this.last = 0;                   // which levers the last step refused: 1 swing, 2 boom, 4 arm, 8 bucket, 16 the machine's pose (32 its travel, 64 its settling)
    this.hitE = -1; this.hitT = -1;  // the pair that stopped it last (indexes into eName / tName)
    this.hit0 = 0; this.hit1 = 0;    // that pair's gap before the move and where the move would have left it
    const shapes = (file && file.shapes) || [], E = tree(exJson), T = tree(trJson);
    const ex = [], tr = [];          // { name, car, pts }
    this.link = [null, null];        // guide and power link: the angle each points at as built (the model turns them from there)
    // The file's hulls were drawn round each part with its hydraulic cylinders as the model was built. A cylinder pinned to
    // this part at one end and to another part at the other swings on its pins, so it cannot be part of a stiff hull (the
    // arm's hull reached 2.7 m back along the arm cylinder: an unseen spike). The file also gives every cylinder as a
    // capsule: hull points lying on such a cylinder (within its radius + 12 cm, but not within 30 cm of the pin on this
    // part, where the part's own lugs are) are taken out. `trimmed` says which hulls lost points.
    this.trimmed = [];
    const cyl = {};                  // cylinder name -> its two halves as built: { node index, tree, ends in the whole model, radius }
    for (const s of shapes) {
      const X = E.at.has(s.body) ? E : T.at.has(s.body) ? T : null, m = /^(.*)_(barrel|rod)$/.exec(s.body || '');
      if (s.type !== 'capsule' || !X || !m || !s.from || !s.to) continue;
      const k = X.at.get(s.body), G = X.whole(k);
      (cyl[m[1]] ||= []).push({ k, X, a: put(G, s.from), b: put(G, s.to), r: s.radius || 0, pin: [G[9], G[10], G[11]] });
    }
    const under = (X, k, top) => { for (let i = X.up[k]; i !== undefined; i = X.up[i]) if (i === top) return true; return false; };
    const trim = (X, body, name, pts) => {
      const top = X.at.get(body), G = X.whole(top), keep = [];
      const foreign = Object.values(cyl).filter((h) => h.length === 2 && h[0].X === X && under(X, h[0].k, top) !== under(X, h[1].k, top));
      if (!foreign.length) return pts;
      for (const p of pts) {
        const w = put(G, p); let on = false;
        for (const h of foreign) {
          const mine = under(X, h[0].k, top) ? h[0] : h[1];
          if (Math.hypot(w[0] - mine.pin[0], w[1] - mine.pin[1], w[2] - mine.pin[2]) < 0.3) continue;
          for (const c of h) {
            const d = [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]], dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1e-9;
            const t = Math.max(0, Math.min(1, ((w[0] - c.a[0]) * d[0] + (w[1] - c.a[1]) * d[1] + (w[2] - c.a[2]) * d[2]) / dd));
            if (Math.hypot(w[0] - c.a[0] - t * d[0], w[1] - c.a[1] - t * d[1], w[2] - c.a[2] - t * d[2]) < c.r + 0.12) on = true;
          }
        }
        if (!on) keep.push(p);
      }
      if (keep.length === pts.length || keep.length < 4) return pts;
      this.trimmed.push(`${name}: ${pts.length - keep.length} of ${pts.length} points`);
      return keep;
    };
    for (const s of shapes) {
      let pts = shapePoints(s); if (!pts) continue;
      if (s.type === 'hull' && (E.at.has(s.body) || T.at.has(s.body))) pts = trim(E.at.has(s.body) ? E : T, s.body, s.name, pts);
      if (E.at.has(s.body)) {
        // up the tree to the moving part this hull rides on, gathering the fixed placements on the way
        let m = IDENT, car = -1;
        for (let k = E.at.get(s.body); k !== undefined; k = E.up[k]) {
          const name = E.N[k].name, par = E.up[k] === undefined ? '' : E.N[E.up[k]].name;
          if (name in FRONT) { car = FRONT[name]; break; }
          const lk = GUIDE_PIN.test(par) ? 0 : POWER_PIN.test(par) ? 1 : -1;
          if (lk >= 0 && E.at.has('EX_link_pin')) {
            // a link turns about its pin to point at the link pin: keep its as-built turn, and the angle it pointed at then
            const l = localOf(E.N[k]); m = join([l[0], l[1], l[2], l[3], l[4], l[5], l[6], l[7], l[8], 0, 0, 0], m);
            const pin = E.whole(E.up[k]), tgt = E.whole(E.at.get('EX_link_pin')), dx = tgt[9] - pin[9], dy = tgt[10] - pin[10], dz = tgt[11] - pin[11];
            this.link[lk] = Math.atan2(pin[1] * dx + pin[4] * dy + pin[7] * dz, pin[0] * dx + pin[3] * dy + pin[6] * dz);
            car = 3 + lk; break;
          }
          m = join(localOf(E.N[k]), m);
        }
        if (car >= 0) ex.push({ name: s.name, car, pts: pts.map((p) => put(m, p)) });   // house, carbody and tracks: not front parts
      } else if (T.at.has(s.body)) {
        let m = IDENT, car = 0;
        for (let k = T.at.get(s.body); k !== undefined; k = T.up[k]) {
          const name = T.N[k].name;
          if (name in TRUCK_PART) { car = TRUCK_PART[name]; break; }
          m = join(localOf(T.N[k]), m);
        }
        tr.push({ name: s.name, car, pts: pts.map((p) => put(m, p)) });
      }
    }
    // The bucket. The game digs with the bucket of the game data (its outline from the side, and its width); if the file's
    // bucket hulls do not wrap that outline (more than 1 in 10 of the points tested over 3 cm outside them), they were made
    // for another bucket: one stand-in shape is used instead, that outline pushed out to the bucket's width. Hinge ears
    // and links stay the file's. (A stand-in closes the bucket's mouth: it cannot hook over a wall edge.) `standIn` says so.
    this.standIn = null;
    const bo = opt.bucket;
    if (bo && Array.isArray(bo.outline) && bo.outline.length >= 3 && bo.half > 0) {
      const isBody = (h) => h.car === 2 && /bucket|teeth/i.test(h.name), mine = ex.filter((h) => h.car === 2), F = mine.map((h) => facesOf(h.pts));
      // The outline is judged where it means something: in the bucket's centre plane, and to each side 2 cm inside the
      // narrowest bucket hull that spans the middle (the shell of a bucket is narrower than its side cutters and its lip,
      // so at the full width every corner of a good shell would count as outside)
      let w = bo.half;
      for (const h of mine) if (isBody(h)) { const lo = Math.min(...h.pts.map((q) => q[2])), hi = Math.max(...h.pts.map((q) => q[2])); if (lo < -0.05 && hi > 0.05) w = Math.min(w, -lo, hi); }
      let out = 0, n = 0;
      for (const [x, y] of bo.outline) for (const z of [0, 0.02 - w, w - 0.02]) { n++; let best = -Infinity; for (const f of F) best = Math.max(best, inHull(f, x, y, z)); if (best < -0.03) out++; }
      if (out > 0.1 * n) {
        // corners that hardly bend the outline (under 4 mm) are left out: fewer points to search each step
        const o = bo.outline.map((q) => [q[0], q[1]]);
        for (let i = 0; o.length > 8 && i < o.length;) {
          const a = o[(i + o.length - 1) % o.length], b = o[i], c = o[(i + 1) % o.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1e-9;
          if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / l < 0.004) { o.splice(i, 1); i = Math.max(0, i - 1); } else i++;
        }
        const was = ex.filter(isBody).map((h) => h.name), at = ex.findIndex(isBody), body = { name: 'bucket (stand-in shape)', car: 2, pts: o.flatMap((q) => [[q[0], q[1], -bo.half], [q[0], q[1], bo.half]]) };
        const rest = ex.filter((h) => !isBody(h)); rest.splice(at < 0 ? rest.length : Math.min(at, rest.length), 0, body);
        ex.length = 0; ex.push(...rest);
        this.standIn = `bucket: ${out} of ${n} points on the game's bucket outline (its corners, in the centre plane and near each side) lie over 3 cm outside the file's bucket hulls, so one stand-in shape of ${body.pts.length} points is used instead of: ${was.join(', ') || 'nothing'}`;
      }
    }
    tr.sort((a, b) => a.car - b.car);
    const e = pack(ex);
    this.nE = e.n; this.eP = e.P; this.eOff = e.off; this.eCnt = e.cnt; this.eCar = e.car; this.eBall = e.ball; this.eFo = e.fo; this.eFn = e.fn; this.eFace = e.face; this.eGo = e.go; this.eGn = e.gn; this.eEdge = e.edge; this.eName = e.name;
    // scratch (nothing is made after the truck has been fitted): frames, the kept direction of every pair, this step's close pairs
    this.X = new Float64Array(7 * 12);      // excavator frames in the world: machine, house, boom, arm, bucket, guide link, power link
    this.Tf = new Float64Array(3 * 12);     // truck frames in the world: front, rear, box
    this.R = new Float64Array(15 * 12);     // each excavator part as seen from each truck part
    this.B = new Float64Array(10); this.D = new Float64Array(10); this.f = new Float64Array(6); this.mj = new Float64Array(6); this.Tw = new Float64Array(9);
    this.inside = false;                    // was steel inside steel at the start of the last step (limit looks every step, moved or not)? Then the rule stood aside
    this.truckStops = 0;                    // steps on which the truck's move was taken back (see stepTruck)
    this.rockHeld = 0;                      // steps on which the machine's rocking was held short of the truck (see rockRoom)
    this.tol = 1e-7;                        // m: how much smaller the smallest gap may get in this step's move and still count as "not closer" (see pushing)
    this.rig = null; this.spec = null; this.bedSeen = null; this.rr = [0, 0, 0, 0]; this.truckR = 0;   // reach numbers, worked out the first time a machine is seen
    this.dropped = []; this.split = [];     // what fit() did to the truck's box hulls
    this.trFile = tr; this.setTruck(tr);
  }
  // the truck's hulls (sorted by part: front, rear, box) into the flat arrays, with the scratch that depends on how many there are
  setTruck(list) {
    const t = pack(list);
    this.nT = t.n; this.tP = t.P; this.tOff = t.off; this.tCnt = t.cnt; this.tCar = t.car; this.tBox = t.box; this.tFo = t.fo; this.tFn = t.fn; this.tFace = t.face; this.tGo = t.go; this.tGn = t.gn; this.tEdge = t.edge; this.tName = t.name;
    // the truck's three parts: which hulls belong to each and a box round them all
    this.tFirst = new Int32Array(4); this.cBox = new Float64Array(18);
    for (let k = 0; k < 3; k++) {
      let a = 0; while (a < t.n && t.car[a] < k) a++;
      let b = a; while (b < t.n && t.car[b] === k) b++;
      this.tFirst[k] = a; this.tFirst[k + 1] = b;
      for (let ax = 0; ax < 3; ax++) { let lo = 1e9, hi = -1e9; for (let i = a; i < b; i++) { lo = Math.min(lo, t.box[6 * i + ax]); hi = Math.max(hi, t.box[6 * i + 3 + ax]); } this.cBox[6 * k + ax] = lo; this.cBox[6 * k + 3 + ax] = hi; }
    }
    const pairs = Math.max(1, this.nE * t.n);
    this.dir = new Float64Array(3 * pairs); this.near = new Int32Array(pairs); this.d0 = new Float64Array(pairs); this.nNear = 0; this.least0 = Infinity;
  }
  // how far the front parts reach from each joint (m): bounds how far anything can move in one step
  sizes(ex) {
    const r = ex.rig, far = [0, 0, 0, 0, 0];
    for (let i = 0; i < this.nE; i++) { const b = this.eBall, c = this.eCar[i]; far[c] = Math.max(far[c], Math.hypot(b[4 * i], b[4 * i + 1], b[4 * i + 2]) + b[4 * i + 3]); }
    const bucket = Math.max(far[2], Math.hypot(...r.powerPin) + far[4]);
    const stick = Math.max(far[1], Math.hypot(...r.guidePin) + far[3], Math.hypot(...r.bucket) + bucket);
    const boom = Math.max(far[0], Math.hypot(...r.stick) + stick);
    this.rr = [Math.hypot(...r.boom) + boom, boom, stick, 3 * bucket];   // 3 x: the links whip round faster than the bucket turns
    this.rig = r;
  }
  // The truck as this game knows it: how far it reaches, and its box hulls checked against the inside of the box (the
  // space where the dirt goes, floor to wall tops, as truck.bed has it). A hull is one convex lump, so:
  //  - one drawn round a hollow part fills the hollow. A box hull that fills more than 5% of the inside would stop a bucket
  //    in mid air over the floor: it is left out (the floor and side hulls carry the steel there). `dropped` names them.
  //  - one drawn round a part that bends bridges the bend. A side wall that tapers at the tail, or the floor sweeping up
  //    into the chute, then bulges into the box (up to 9 cm): such a hull is cut across the box where it has a row of
  //    points (that is where it bends), each piece keeping that row, when that takes at least half the bulge away. `split` names them.
  // Runs once per truck (it makes arrays: call it when the truck is made, or it runs at the first step that needs it).
  fit(truck) {
    const p = truck.p, g = truck.bed, b = truck.bedSpec, list = []; let far = 0;
    this.dropped.length = 0; this.split.length = 0;
    const S = [];   // points of the inside, in the box's own frame (hinge at 0): every cell, every 10 cm up
    if (g && b) for (let cz = 0; cz < g.nz; cz++) for (let cx = 0; cx < g.nx; cx++) {
      const i = g.idx(cx, cz); if (g.solid[i]) continue;
      const top = (b.wallTopAt ? b.wallTopAt(g.wx(cx)) : b.wallTop) - p.hinge[1];
      for (let y = g.orig[i] - p.hinge[1] + 0.05; y <= top; y += 0.1) S.push(g.wx(cx) - p.hinge[0], y, g.wz(cz));
    }
    // how much of the inside a hull takes: [share of the points over 2 cm inside it, the deepest (m)]
    const bulge = (pts) => {
      const F = facesOf(pts), lo = [0, 1, 2].map((a) => Math.min(...pts.map((q) => q[a]))), hi = [0, 1, 2].map((a) => Math.max(...pts.map((q) => q[a]))); let n = 0, deep = 0;
      for (let k = 0; k < S.length; k += 3) {
        if (S[k] < lo[0] || S[k] > hi[0] || S[k + 1] < lo[1] || S[k + 1] > hi[1] || S[k + 2] < lo[2] || S[k + 2] > hi[2]) continue;
        const d = inHull(F, S[k], S[k + 1], S[k + 2]); if (d > 0.02) n++; if (d > deep) deep = d;
      }
      return [S.length ? 3 * n / S.length : 0, deep];
    };
    const cutUp = (h, deep, left) => {   // -> the pieces of hull h (itself when no cut helps)
      if (left <= 0 || deep <= 0.03) return [h];
      const xs = [...new Set(h.pts.map((q) => Math.round(q[0] * 10) / 10))].sort((u, v) => u - v);
      let best = null;
      for (const c of xs.slice(1, -1)) {
        const A = h.pts.filter((q) => q[0] >= c - 0.08), B = h.pts.filter((q) => q[0] <= c + 0.08);
        if (A.length < 4 || B.length < 4 || A.length === h.pts.length || B.length === h.pts.length) continue;
        const da = bulge(A)[1], db = bulge(B)[1], worst = Math.max(da, db);
        if (!best || worst < best.worst) best = { A, B, da, db, worst };
      }
      if (!best || best.worst > 0.5 * deep) return [h];
      return [...cutUp({ name: h.name, car: h.car, pts: best.A }, best.da, left - 1), ...cutUp({ name: h.name, car: h.car, pts: best.B }, best.db, left - 1)];
    };
    for (const h of this.trFile) {
      if (h.car !== 2 || !S.length) { list.push(h); continue; }
      const [share, deep] = bulge(h.pts);
      if (share > 0.05) { this.dropped.push(h.name); continue; }
      const parts = cutUp(h, deep, 2);
      if (parts.length > 1) this.split.push(`${h.name}: ${parts.length} pieces (it reached ${(deep * 100).toFixed(0)} cm into the box, now ${(Math.max(...parts.map((q) => bulge(q.pts)[1])) * 100).toFixed(0)} cm)`);
      list.push(...parts);
    }
    this.setTruck(list);
    this.bedSeen = truck.bedSpec;
    for (let i = 0; i < this.nT; i++) for (let k = 0, o = this.tOff[i]; k < this.tCnt[i]; k++, o += 3) {
      const c = this.tCar[i], d = Math.hypot(this.tP[o], this.tP[o + 1], this.tP[o + 2]);
      far = Math.max(far, c === 0 ? d : c === 1 ? p.Lf + p.pivotY + d : p.Lf + p.pivotY + Math.hypot(p.hinge[0], p.hinge[1]) + d);
    }
    this.truckR = far; this.spec = p;
  }
  // where the truck's three parts are (as truck.toWorld and truck.boxToWorld place them)
  placeTruck(truck) { this.placeTruckAt(truck, truck.F[0], truck.F[1], truck.y, truck.hf, truck.gamma, truck.pitch || 0, truck.rollF || 0, truck.rollR || 0); }
  // the same for a front axle place, height, heading and fold given outright (where the truck stood before its step)
  placeTruckAt(truck, fx, fz, y, hf, gamma, pitch = 0, rollF = 0, rollR = 0) {
    const F = this.Tf, p = truck.p;
    F[0] = 1; F[1] = 0; F[2] = 0; F[3] = 0; F[4] = 1; F[5] = 0; F[6] = 0; F[7] = 0; F[8] = 1; F[9] = fx; F[10] = y; F[11] = fz;
    hang(F, 0, 0, 0, 0, 0, 1, hf);
    if (pitch || rollF) { hang(F, 0, 0, 0, 0, 0, 2, pitch); hang(F, 0, 0, 0, 0, 0, 0, rollF); }   // leaning on its tyres, as truck.frame()
    hang(F, 12, 0, -p.Lf, p.pivotY, 0, 1, -gamma);
    if (rollR !== rollF) hang(F, 12, 12, 0, 0, 0, 0, rollR - rollF);
    hang(F, 24, 12, p.hinge[0], p.hinge[1], 0, 2, truck.tip);
  }
  // where the excavator's front parts are for these joint angles (deg) and this place on the ground, and each as the
  // truck's parts see it
  placeEx(ex, sw, bo, st, bk, x, y, z, hd, pitch, roll) {
    const X = this.X, r = ex.rig;
    X[0] = 1; X[1] = 0; X[2] = 0; X[3] = 0; X[4] = 1; X[5] = 0; X[6] = 0; X[7] = 0; X[8] = 1; X[9] = x; X[10] = y; X[11] = z;
    hang(X, 0, 0, 0, 0, 0, 1, hd * D2R);
    if (pitch || roll) { hang(X, 0, 0, 0, 0, 0, 2, pitch * D2R); hang(X, 0, 0, 0, 0, 0, 0, roll * D2R); }   // footing tilt (deg), as the model root
    hang(X, 12, 0, 0, r.house[1], 0, 1, sw * D2R);
    hang(X, 24, 12, r.boom[0], r.boom[1], r.boom[2], 2, bo * D2R);
    hang(X, 36, 24, r.stick[0], r.stick[1], r.stick[2], 2, -st * D2R);
    hang(X, 48, 36, r.bucket[0], r.bucket[1], r.bucket[2], 2, -bk * D2R);
    if (this.link[0] !== null || this.link[1] !== null) {
      // the link pin (where the two links meet), in the arm's frame: as Excavator.linkPin, without making arrays
      const k = bk * D2R, ck = Math.cos(k), sk = Math.sin(k), g = r.guidePin, pp = r.powerPin;
      const px = r.bucket[0] + pp[0] * ck + pp[1] * sk, py = r.bucket[1] - pp[0] * sk + pp[1] * ck;
      const dx = px - g[0], dy = py - g[1], d = Math.hypot(dx, dy) || 1e-9, a = (r.guideM * r.guideM - r.powerM * r.powerM + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r.guideM * r.guideM - a * a));
      const sg = h * dx / d > -h * dx / d ? 1 : -1, lx = g[0] + a * dx / d - sg * h * dy / d, ly = g[1] + a * dy / d + sg * h * dx / d;
      if (this.link[0] !== null) hang(X, 60, 36, g[0], g[1], g[2] || 0, 2, Math.atan2(ly - g[1], lx - g[0]) - this.link[0]);
      if (this.link[1] !== null) hang(X, 72, 48, pp[0], pp[1], pp[2] || 0, 2, Math.atan2((lx - px) * sk + (ly - py) * ck, (lx - px) * ck - (ly - py) * sk) - this.link[1]);
    }
    const T = this.Tf, R = this.R;
    for (let c = 0; c < 5; c++) for (let k = 0; k < 3; k++) {
      const a = 12 * (c + 2), b = 12 * k, o = 12 * (3 * c + k);
      for (let i = 0; i < 3; i++) {
        const t0 = T[b + i], t1 = T[b + 3 + i], t2 = T[b + 6 + i];
        R[o + 3 * i] = t0 * X[a] + t1 * X[a + 3] + t2 * X[a + 6]; R[o + 3 * i + 1] = t0 * X[a + 1] + t1 * X[a + 4] + t2 * X[a + 7]; R[o + 3 * i + 2] = t0 * X[a + 2] + t1 * X[a + 5] + t2 * X[a + 8];
        R[o + 9 + i] = t0 * (X[a + 9] - T[b + 9]) + t1 * (X[a + 10] - T[b + 10]) + t2 * (X[a + 11] - T[b + 11]);
      }
    }
  }
  // FOR THE TESTS AND PROBES ONLY (the rule never asks how deep). How deep excavator hull e and truck hull t overlap (m):
  // the least that one would have to back out, tried along every face direction of both and across every pair of their
  // edges (for two solid shapes with flat faces that is every way the least can lie). Less than 0: they do not overlap
  // after all, by at least that much
  depth(e, t, fo) {
    const R = this.R, r0 = R[fo], r1 = R[fo + 1], r2 = R[fo + 2], r3 = R[fo + 3], r4 = R[fo + 4], r5 = R[fo + 5], r6 = R[fo + 6], r7 = R[fo + 7], r8 = R[fo + 8], tx = R[fo + 9], ty = R[fo + 10], tz = R[fo + 11];
    const A = this.eP, oa = this.eOff[e], na = this.eCnt[e], B = this.tP, ob = this.tOff[t], nb = this.tCnt[t];
    let least = Infinity;
    for (let k = 0, q = 4 * this.tFo[t]; k < this.tFn[t]; k++, q += 4) {   // the truck hull's faces: how far the excavator hull reaches in behind each
      const nx = this.tFace[q], ny = this.tFace[q + 1], nz = this.tFace[q + 2], lx = r0 * nx + r3 * ny + r6 * nz, ly = r1 * nx + r4 * ny + r7 * nz, lz = r2 * nx + r5 * ny + r8 * nz;
      let mn = Infinity;
      for (let i = 0, o = oa; i < na; i++, o += 3) { const d = A[o] * lx + A[o + 1] * ly + A[o + 2] * lz; if (d < mn) mn = d; }
      const d = this.tFace[q + 3] - mn - (nx * tx + ny * ty + nz * tz);
      if (d < least) least = d;
    }
    for (let k = 0, q = 4 * this.eFo[e]; k < this.eFn[e]; k++, q += 4) {   // and the other way round
      const mx = this.eFace[q], my = this.eFace[q + 1], mz = this.eFace[q + 2], gx = r0 * mx + r1 * my + r2 * mz, gy = r3 * mx + r4 * my + r5 * mz, gz = r6 * mx + r7 * my + r8 * mz;
      let mn = Infinity;
      for (let i = 0, o = ob; i < nb; i++, o += 3) { const d = B[o] * gx + B[o + 1] * gy + B[o + 2] * gz; if (d < mn) mn = d; }
      const d = this.eFace[q + 3] - mn + (gx * tx + gy * ty + gz * tz);
      if (d < least) least = d;
    }
    for (let i = 0, q = 3 * this.eGo[e]; i < this.eGn[e]; i++, q += 3) {   // an edge of one crossing an edge of the other
      const ax = this.eEdge[q], ay = this.eEdge[q + 1], az = this.eEdge[q + 2], gx = r0 * ax + r1 * ay + r2 * az, gy = r3 * ax + r4 * ay + r5 * az, gz = r6 * ax + r7 * ay + r8 * az;
      for (let j = 0, u = 3 * this.tGo[t]; j < this.tGn[t]; j++, u += 3) {
        let nx = gy * this.tEdge[u + 2] - gz * this.tEdge[u + 1], ny = gz * this.tEdge[u] - gx * this.tEdge[u + 2], nz = gx * this.tEdge[u + 1] - gy * this.tEdge[u];
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz); if (l < 0.02) continue;
        nx /= l; ny /= l; nz /= l;
        const lx = r0 * nx + r3 * ny + r6 * nz, ly = r1 * nx + r4 * ny + r7 * nz, lz = r2 * nx + r5 * ny + r8 * nz, sh = nx * tx + ny * ty + nz * tz;
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (let k = 0, o = oa; k < na; k++, o += 3) { const d = A[o] * lx + A[o + 1] * ly + A[o + 2] * lz; if (d < a0) a0 = d; if (d > a1) a1 = d; }
        for (let k = 0, o = ob; k < nb; k++, o += 3) { const d = B[o] * nx + B[o + 1] * ny + B[o + 2] * nz; if (d < b0) b0 = d; if (d > b1) b1 = d; }
        const d = Math.min(b1 - a0 - sh, a1 + sh - b0);   // backing out one way along it, or the other
        if (d < least) least = d;
      }
    }
    return least;
  }
  // the gap between excavator hull e and truck hull t as placed now (m); 0 when they touch or overlap. Past `limit` only
  // "at least this far" comes back. This is all the rule uses
  gap(e, t, limit) {
    return hullGap(this.eP, this.eOff[e], this.eCnt[e], this.tP, this.tOff[t], this.tCnt[t], this.R, 12 * (3 * this.eCar[e] + this.tCar[t]), this.dir, 3 * (e * this.nT + t), limit);
  }
  // for the tests and probes: the same, but minus the depth when they overlap
  pairGap(e, t, limit) {
    const fo = 12 * (3 * this.eCar[e] + this.tCar[t]);
    const d = hullGap(this.eP, this.eOff[e], this.eCnt[e], this.tP, this.tOff[t], this.tCnt[t], this.R, fo, this.dir, 3 * (e * this.nT + t), limit);
    return d > 1e-9 ? d : -this.depth(e, t, fo);
  }
  // every pair closer than `reach` as placed now, with its gap: a ball round each excavator hull against a box round each
  // truck part, then round each of its hulls, and only then the real shapes. Stops at the first pair found touching or
  // overlapping (least0 = 0, inside = true: steel is inside steel, the rule stands aside)
  scan(reach) {
    const R = this.R, ball = this.eBall; let n = 0, least = Infinity;
    for (let e = 0; e < this.nE; e++) {
      const bx = ball[4 * e], by = ball[4 * e + 1], bz = ball[4 * e + 2], br = ball[4 * e + 3] + reach;
      for (let k = 0; k < 3; k++) {
        if (this.tFirst[k] === this.tFirst[k + 1]) continue;
        const o = 12 * (3 * this.eCar[e] + k), x = R[o] * bx + R[o + 1] * by + R[o + 2] * bz + R[o + 9], y = R[o + 3] * bx + R[o + 4] * by + R[o + 5] * bz + R[o + 10], z = R[o + 6] * bx + R[o + 7] * by + R[o + 8] * bz + R[o + 11];
        if (boxGap(this.cBox, 6 * k, x, y, z) > br) continue;
        for (let t = this.tFirst[k]; t < this.tFirst[k + 1]; t++) {
          if (boxGap(this.tBox, 6 * t, x, y, z) > br) continue;
          const d = this.gap(e, t, reach);
          if (d > reach) continue;
          if (!(d > 1e-9)) { this.nNear = 0; this.least0 = 0; this.inside = true; this.hitE = e; this.hitT = t; return; }
          this.near[n] = e * this.nT + t; this.d0[n] = d; n++;
          if (d < least) least = d;
        }
      }
    }
    this.nNear = n; this.least0 = least; this.inside = false;
  }
  // With the machines placed where a move would take them: is the smallest gap now inside the skin AND smaller than the
  // smallest gap was before the move? That is the one thing never allowed. Remembers the pair that is closest, its gap
  // before and its gap now.
  pushing() {
    let least = Infinity, at = -1;
    for (let i = 0; i < this.nNear; i++) {
      const p = this.near[i], e = (p / this.nT) | 0, d = this.gap(e, p - e * this.nT, this.skin);
      if (d < least) { least = d; at = i; }
    }
    // "Smaller" allows for sliding: a gap that shrinks by under a fiftieth of the distance moved is not closing (steel
    // sliding along steel that runs within about 1 deg of the move: a truck parked a fraction of a degree off the tracks,
    // the file's rounding on a flat wall top). That allowance ends at half the skin, so sliding can never work its way
    // in to touching: steel rests between 0.75 and 1.5 cm from steel
    if (!(least < this.skin && least < this.least0 - (least > 0.5 * this.skin ? this.tol : 1e-7))) return false;
    const p = this.near[at]; this.hitE = (p / this.nT) | 0; this.hitT = p - this.hitE * this.nT; this.hit0 = this.d0[at]; this.hit1 = least;
    return true;
  }
  // place the excavator part of the way through this step's move: f = how much of each lever's move (0 none, 1 all); the
  // fifth is the machine's travel (place and heading), the sixth its settling (height, pitch and roll)
  tryMove(ex, f0, f1, f2, f3, f4, f5) {
    const B = this.B, D = this.D;
    this.placeEx(ex, B[0] + f0 * D[0], B[1] + f1 * D[1], B[2] + f2 * D[2], B[3] + f3 * D[3], B[4] + f4 * D[4], B[5] + f5 * D[5], B[6] + f4 * D[6], B[7] + f4 * D[7], B[8] + f5 * D[8], B[9] + f5 * D[9]);
  }
  tryF(ex) { const f = this.f; this.tryMove(ex, f[0], f[1], f[2], f[3], f[4], f[5]); }
  // 1. call at the start of the step, before anything moves the machine
  before(ex) { const B = this.B, q = ex.q; B[0] = q.swing; B[1] = q.boom; B[2] = q.stick; B[3] = q.bucket; B[4] = ex.pos[0]; B[5] = ex.pos[1]; B[6] = ex.pos[2]; B[7] = ex.heading; B[8] = ex.pitch || 0; B[9] = ex.roll || 0; }
  // 2. call after the levers and the footing (tracks, settling) have moved it: puts back whatever pushed steel into steel.
  // Returns which levers were refused (0 = none; bits as `last`)
  limit(ex, truck, dt) {
    this.last = 0; this.inside = false;
    if (!this.on || !truck || !truck.visible || !this.nE || !this.nT) return 0;
    const B = this.B, D = this.D, q = ex.q, mj = this.mj, f = this.f;
    D[8] = (ex.pitch || 0) - B[8]; D[9] = (ex.roll || 0) - B[9];
    D[0] = wrap(q.swing - B[0]); D[1] = q.boom - B[1]; D[2] = q.stick - B[2]; D[3] = q.bucket - B[3];
    D[4] = ex.pos[0] - B[4]; D[5] = ex.pos[1] - B[5]; D[6] = ex.pos[2] - B[6]; D[7] = ex.heading - B[7];   // (the heading is never wrapped: Excavator lets it run on, so neither here nor where it is put back)
    let moved = 0;
    for (let j = 0; j < 4; j++) if (D[j] !== 0) moved |= 1 << j;
    if (D[4] !== 0 || D[6] !== 0 || D[7] !== 0) moved |= 16;                       // travel: place and heading
    if (D[5] !== 0 || D[8] !== 0 || D[9] !== 0) moved |= 32;                       // settling: height, pitch, roll
    if (this.rig !== ex.rig) this.sizes(ex);
    if (this.spec !== truck.p || this.bedSeen !== truck.bedSpec) this.fit(truck);
    const rr = this.rr, far = rr[0] + this.truckR + 1, ux = B[4] - truck.F[0], uz = B[6] - truck.F[1];
    if (ux * ux + uz * uz > far * far) { this.held &= ~moved; return 0; }          // the truck is nowhere near
    // how far any point of the front can have moved this step (m), lever by lever
    for (let j = 0; j < 4; j++) mj[j] = Math.abs(D[j]) * D2R * rr[j];
    mj[4] = Math.hypot(D[4], D[6]) + Math.abs(D[7]) * D2R * rr[0];
    mj[5] = Math.abs(D[5]) + (Math.abs(D[8]) + Math.abs(D[9])) * D2R * (rr[0] + 3);   // (tilting turns it about the ground under it: up to 3 m further from the front parts)
    const m = mj[0] + mj[1] + mj[2] + mj[3] + mj[4] + mj[5];
    this.tol = Math.max(1e-7, 0.02 * m);
    this.placeTruck(truck);
    this.tryMove(ex, 0, 0, 0, 0, 0, 0);
    this.scan(this.skin + m + 0.005);                                              // the pairs this step could bring inside the skin (and: is steel inside steel?)
    if (!moved || !this.nNear) { this.held &= ~moved; return 0; }                  // nothing moved; nothing near; or steel already inside steel: everything is free
    this.tryMove(ex, 1, 1, 1, 1, 1, 1);
    if (!this.pushing()) { this.held &= ~moved; return 0; }                        // nothing pushes into the truck: the move stands
    const hit = this.hit0 - this.hit1;                                             // how far the closest pair closed over the whole move
    // which levers do it: each one tried alone
    let bad = 0;
    if ((moved & (moved - 1)) === 0) bad = moved;
    else {
      for (let j = 0; j < 6; j++) if (moved & (1 << j)) { for (let k = 0; k < 6; k++) f[k] = k === j ? 1 : 0; this.tryF(ex); if (this.pushing()) bad |= 1 << j; }
      if (bad && bad !== moved) { for (let k = 0; k < 6; k++) f[k] = bad & (1 << k) ? 0 : 1; this.tryF(ex); if (this.pushing()) bad = moved; }
      if (!bad) bad = moved;                                                       // no single lever, only the mix: all of them stop
    }
    // how much of their move the stopped levers may keep: up to the skin, found by halving (worth it only for a real move, 2 mm or more)
    let lo = 0, hi = 0, mb = 0;
    for (let j = 0; j < 6; j++) if (bad & (1 << j)) mb += mj[j];
    if (mb > 0.002) {
      hi = 1; this.tol = 1e-7;   // (no sliding allowance here: a refused lever goes up to the skin, it does not creep past it a little each step)
      for (let it = 0; it < 6; it++) {
        const md = (lo + hi) / 2;
        for (let k = 0; k < 6; k++) f[k] = bad & (1 << k) ? md : 1;
        this.tryF(ex);
        if (this.pushing()) hi = md; else lo = md;
      }
    }
    if (bad & 1) { q.swing = wrap(B[0] + lo * D[0]); ex.swingRate = 0; ex.spool.swing = 0; this.stops.swing++; }
    if (bad & 2) { q.boom = B[1] + lo * D[1]; ex.spool.boom = 0; this.stops.boom++; }
    if (bad & 4) { q.stick = B[2] + lo * D[2]; ex.spool.stick = 0; this.stops.stick++; }
    if (bad & 8) { q.bucket = B[3] + lo * D[3]; ex.spool.bucket = 0; this.stops.bucket++; }
    if (bad & 16) {   // travel refused: the machine stays where it stood, tracks and their slip speeds stopped
      ex.pos[0] = B[4] + lo * D[4]; ex.pos[2] = B[6] + lo * D[6]; ex.heading = B[7] + lo * D[7];
      ex.trackV[0] = 0; ex.trackV[1] = 0; if (ex.foot && ex.foot.V) { ex.foot.V[0] = 0; ex.foot.V[1] = 0; }
      this.stops.tracks++;
    }
    if (bad & 32) {   // settling refused: held at the height and tilt it had, the footing's falling speed zeroed (nothing winds up behind the hold)
      ex.pos[1] = B[5] + lo * D[5];
      if (ex.pitch !== undefined) { ex.pitch = B[8] + lo * D[8]; ex.roll = B[9] + lo * D[9]; }
      if (ex.foot) ex.foot.vy = 0;
      this.stops.settle++;
    }
    // A knock: only for a lever of the player's that was stopped just now (it moved freely the last time it moved). How
    // hard: the speed the gap was closing at (m/s), never more than those levers were moving the steel
    const now = bad & ~this.held & 31;
    this.held = (this.held & ~moved) | bad;
    if (now) {
      let mk = 0; for (let j = 0; j < 5; j++) if (now & (1 << j)) mk += mj[j];
      const speed = Math.min(mk, hi > 0 ? (this.hit0 - this.hit1) / hi : hit) / dt;   // (halved: the last try that pushed was a hair past the skin, an exact gap)
      if (!(ex.knock >= speed)) ex.knock = speed;
    }
    this.undone++;
    return (this.last = (bad & 15) | (bad & 48 ? 16 : 0) | (bad & 16 ? 32 : 0) | (bad & 32 ? 64 : 0));
  }
  // 2b. after limit, for the machine rocking on its tracks (js/rock.js): how much of a rock of dp, dr (deg) on top of the
  // pose limit left has room, by the same rule (never inside the skin AND closer than it was): 1 all of it, 0 none, found
  // by halving. Nothing near, or steel already inside steel: all of it
  rockRoom(ex, truck, dp, dr) {
    if (!this.on || !truck || !truck.visible || !this.nE || !this.nT) return 1;
    if (this.rig !== ex.rig) this.sizes(ex);
    if (this.spec !== truck.p || this.bedSeen !== truck.bedSpec) this.fit(truck);
    const rr = this.rr, far = rr[0] + this.truckR + 1, ux = ex.pos[0] - truck.F[0], uz = ex.pos[2] - truck.F[1];
    if (ux * ux + uz * uz > far * far) return 1;                                   // the truck is nowhere near
    const q = ex.q, p0 = ex.pitch || 0, r0 = ex.roll || 0, m = (Math.abs(dp) + Math.abs(dr)) * D2R * (rr[0] + 3);
    const at = (f) => this.placeEx(ex, q.swing, q.boom, q.stick, q.bucket, ex.pos[0], ex.pos[1], ex.pos[2], ex.heading, p0 + f * dp, r0 + f * dr);
    this.tol = 1e-7;
    this.placeTruck(truck); at(0);
    this.scan(this.skin + m + 0.005);
    if (!this.nNear) return 1;
    at(1);
    if (!this.pushing()) return 1;
    let lo = 0, hi = 1;
    for (let it = 0; it < 6; it++) { const md = (lo + hi) / 2; at(md); if (this.pushing()) hi = md; else lo = md; }
    this.rockHeld++;
    return lo;
  }
  // 3. the truck's step: call this in place of truck.step(dt, clods). The truck cannot drive its steel into the excavator's
  // front parts either: a move (driving, steering) that leaves the smallest gap inside the skin and smaller than it was
  // is taken back, and the truck says what it does about it (truck.held: a bang when backing in blind, else it waits).
  // Returns true when the move was taken back. Steel already inside steel: the truck is free too.
  stepTruck(ex, truck, dt, clods) {
    const W = this.Tw, seen = truck.visible;
    W[0] = truck.F[0]; W[1] = truck.F[1]; W[2] = truck.hf; W[3] = truck.gamma; W[4] = truck.y; W[5] = truck.odo; W[6] = truck.pitch || 0; W[7] = truck.rollF || 0; W[8] = truck.rollR || 0;
    truck.step(dt, clods);
    if (!this.on || !seen || !truck.visible || !this.nE || !this.nT) return false;
    const dx = truck.F[0] - W[0], dz = truck.F[1] - W[1], dh = truck.hf - W[2], dg = truck.gamma - W[3];
    if (dx === 0 && dz === 0 && dh === 0 && dg === 0 && truck.y === W[4] && (truck.pitch || 0) === W[6] && (truck.rollF || 0) === W[7] && (truck.rollR || 0) === W[8]) return false;   // it did not drive, steer, sink or lean
    if (this.rig !== ex.rig) this.sizes(ex);
    if (this.spec !== truck.p || this.bedSeen !== truck.bedSpec) this.fit(truck);
    const far = this.rr[0] + this.truckR + 1, ux = ex.pos[0] - W[0], uz = ex.pos[2] - W[1];
    if (ux * ux + uz * uz > far * far) return false;                               // nowhere near the machine
    const q = ex.q, m = Math.hypot(dx, dz) + Math.abs(truck.y - W[4]) + (Math.abs(dh) + Math.abs(dg) + Math.abs((truck.pitch || 0) - W[6]) + Math.abs((truck.rollF || 0) - W[7]) + Math.abs((truck.rollR || 0) - W[8])) * this.truckR;
    this.tol = Math.max(1e-7, 0.02 * m);
    this.placeTruckAt(truck, W[0], W[1], W[4], W[2], W[3], W[6], W[7], W[8]);
    this.placeEx(ex, q.swing, q.boom, q.stick, q.bucket, ex.pos[0], ex.pos[1], ex.pos[2], ex.heading, ex.pitch || 0, ex.roll || 0);
    this.scan(this.skin + m + 0.005);
    if (!this.nNear) return false;                                                 // nothing near; or already inside: free
    this.placeTruck(truck);
    this.placeEx(ex, q.swing, q.boom, q.stick, q.bucket, ex.pos[0], ex.pos[1], ex.pos[2], ex.heading, ex.pitch || 0, ex.roll || 0);
    if (!this.pushing()) return false;
    truck.held(W); this.truckStops++;
    return true;
  }
  // ---------------------------------------------------------------- for tests and probes (not used by the game's step)
  // smallest gap between any excavator front hull and any truck hull right now (m; minus = overlapping that deep);
  // hitE / hitT then name the pair
  gapNow(ex, truck) {
    if (this.spec !== truck.p || this.bedSeen !== truck.bedSpec) this.fit(truck);
    this.placeTruck(truck);
    this.placeEx(ex, ex.q.swing, ex.q.boom, ex.q.stick, ex.q.bucket, ex.pos[0], ex.pos[1], ex.pos[2], ex.heading, ex.pitch || 0, ex.roll || 0);
    let least = Infinity;
    for (let e = 0; e < this.nE; e++) for (let t = 0; t < this.nT; t++) { const d = this.pairGap(e, t, Infinity); if (d < least) { least = d; this.hitE = e; this.hitT = t; } }
    return least;
  }
  // point i of a hull in the world, as placed by the last gapNow / limit: side 'ex' or 'truck'; out = [x, y, z]
  pointWorld(side, h, i, out) {
    const tr = side === 'truck', P = tr ? this.tP : this.eP, o = (tr ? this.tOff[h] : this.eOff[h]) + 3 * i, F = tr ? this.Tf : this.X, a = tr ? 12 * this.tCar[h] : 12 * (this.eCar[h] + 2);
    for (let k = 0; k < 3; k++) out[k] = F[a + 3 * k] * P[o] + F[a + 3 * k + 1] * P[o + 1] + F[a + 3 * k + 2] * P[o + 2] + F[a + 9 + k];
    return out;
  }
}
