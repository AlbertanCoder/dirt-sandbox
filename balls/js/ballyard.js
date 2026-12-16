// The ball yard (balls/index.html). the owner, 15 Dec: "rip out all the dirt, mud and sand. Keep only the equipment and the rock
// truck. Replace the material with balls": a half-kilometre yard, one pit, the excavator, the rock truck, and 1, 2, 100 or
// 10,000 balls worked out one by one on the graphics chip (ballgpu.js). The steel drawn is the steel the balls hit.
//   ?n=1 | 2 | 100 | 10000   ?manual=1 nothing moves until a check calls lab.step(levers)   ?nosteel=1 ?notruck=1 the balls don't feel the bucket / the truck (prove the checks)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { rigFromGltf, Excavator } from './excavator.js?b=a90f2ae9c9';
import { bucketProfile, SOIL } from './dirt.js?b=a90f2ae9c9';
import { armFeel } from './armfeel.js?b=a90f2ae9c9';
import { Controls } from './controls.js?b=a90f2ae9c9';
import { ballGpu } from './ballgpu.js?b=a90f2ae9c9';
import { centreOfMass, MASS } from './footing.js?b=a90f2ae9c9';
import { makeMachine } from './machinedraw.js?b=a90f2ae9c9';
import { makeTruck } from './truckdraw.js?b=a90f2ae9c9';
import { Truck, TIPMASS, TRUCKHOOK } from './truck.js?b=a90f2ae9c9';
import { truckParts, truckNow, partPoses, inTruck } from './solids.js?b=a90f2ae9c9';
import { World, HALF, PITS } from './ballworld.js?b=a90f2ae9c9';
import { Far, PAL } from './ballfar.js?b=a90f2ae9c9';

const Q = new URLSearchParams(location.search), num = (k, d) => (Q.has(k) ? +Q.get(k) : d), D2R = Math.PI / 180, $ = (id) => document.getElementById(id), HZ = 60, YARD = 250;
const L = window.lab = { ready: false, error: null, times: {} }, T0 = performance.now(), lap = (k) => { L.times[k] = Math.round(performance.now() - T0); };   // (how long each part of opening took, ms from the start)
// the stages: how many, and how big (the radius, m). The first two are big enough to watch, and two fit side by side in the bucket (0.91 m inside); from 100 up they get small
const STAGES = { 1: 0.2, 2: 0.2, 100: 0.1, 10000: 0.04, 40000: 0.1 };   // (40000: no pit, a fenced field 22 m square, knee-deep in balls that sleep until something touches them)
try { await main(); } catch (e) { L.error = String(e && e.stack || e); $('info').textContent = /no graphics/.test(L.error) ? 'This page needs a newer browser: use Chrome or Edge on a computer, or Safari on iOS 26.' : 'error: ' + L.error; }

async function main() {
  const A = '../assets/', J = async (f) => (await fetch(A + f)).json(), latest = await J('LATEST.json'), bytes = (f) => fetch(A + f).then((r) => r.arrayBuffer());
  const [rigJ, data, coll, glb, glbT] = await Promise.all([J(latest.rig), J(latest.data), J(latest.collision), bytes(latest.excavator), PITS ? null : bytes(latest.rocktruck)]);   // (no truck in the pit: a third less to fetch)
  lap('files'); const head = (b) => JSON.parse(new TextDecoder().decode(new Uint8Array(b, 20, new DataView(b).getUint32(12, true)))), gltf = head(glb), gltfT = glbT && head(glbT);
  // ?n=yard: the whole half kilometre full, 21 million balls; the 40,000 places on the graphics chip hold the ones round the machine (ballworld.js)
  const WORLD = PITS || Q.get('n') === 'yard', N = L.N = WORLD ? 40000 : STAGES[num('n', 1)] ? num('n', 1) : 1, R = STAGES[N], FIELD = N === 40000, FH = WORLD ? HALF + R : 11, FENCE = WORLD ? 1.4 : 1, NEAR = num('near', PITS ? 4.5 : 5.5), BUCKET = num('nearb', PITS ? 3.5 : 4.5), EDGE = PITS ? 1.8 : 2.5, KG = 2600 * 4 / 3 * Math.PI * R ** 3;   // (as heavy as stone its size)

  // ---- the bucket's steel in its own frame: the curved shell as flat plates, two sides, the teeth
  const prof = bucketProfile(data.bucket_interior), W2 = prof.width / 2, PLATE = 0.04, inner = prof.inner, shell = [], line = [];
  { let last = null; for (let i = 0; i < inner.length; i++) { const p = inner[i]; if (!last || i === inner.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.12) { line.push(p); last = p; } } }
  const cen = line.reduce((s, p) => [s[0] + p[0] / line.length, s[1] + p[1] / line.length], [0, 0]);
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); let n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if ((m[0] - cen[0]) * n[0] + (m[1] - cen[1]) * n[1] < 0) n = [-n[0], -n[1]];
    shell.push({ q: [a, b, [b[0] + n[0] * PLATE, b[1] + n[1] * PLATE], [a[0] + n[0] * PLATE, a[1] + n[1] * PLATE]], z0: -W2 - PLATE, z1: W2 + PLATE, kind: 'shell' });
  }
  for (const s of [-1, 1]) shell.push({ q: line.slice(), z0: s > 0 ? W2 : -W2 - PLATE, z1: s > 0 ? W2 + PLATE : -W2, kind: s > 0 ? 'near' : 'far' });
  const tip = prof.teeth[1]; for (let t = 0; t < 4; t++) { const z = -W2 + 0.08 + t * (2 * W2 - 0.16) / 3; shell.push({ q: prof.teeth, z0: z - 0.04, z1: z + 0.04, kind: 'tooth' }); }
  const E1 = line[0], E2 = line[line.length - 1], ml = Math.hypot(E2[0] - E1[0], E2[1] - E1[1]), mu = [(E2[0] - E1[0]) / ml, (E2[1] - E1[1]) / ml]; let nOut = [mu[1], -mu[0]]; if ((cen[0] - E1[0]) * nOut[0] + (cen[1] - E1[1]) * nOut[1] > 0) nOut = [-nOut[0], -nOut[1]];
  const inCav = (x, y) => { let c = false; for (let i = 0, j = line.length - 1; i < line.length; j = i++) { const a = line[i], b = line[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const held = (x, y, z) => { if (Math.abs(z) > W2 + PLATE) return false; if (inCav(x, y)) return true; const dx = x - E1[0], dy = y - E1[1], s = dx * nOut[0] + dy * nOut[1], t = dx * mu[0] + dy * mu[1]; return s >= 0 && s < 0.6 && t > 0 && t < ml + 0.1; };
  const feelers = []; for (const p of [...line, tip, ...prof.outer.filter((_, i) => i % 5 === 0)]) for (const z of [-W2 - PLATE, W2 + PLATE]) feelers.push([p[0], p[1], z]);
  function hull(pts) {
    const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (l) => { const h = []; for (const p of l) { while (h.length > 1) { const [a, b] = [h[h.length - 2], h[h.length - 1]]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-7) h.pop(); else break; } h.push(p); } h.pop(); return h; };
    return [...half(s), ...half(s.reverse())];
  }
  const belt = coll.shapes.find((q) => q.body === 'EX_TrackBelt_R'), TRK = { hull: hull(belt.points.filter((q) => q[2] > 0).map((q) => [q[0], q[1] + 0.4])), z0: 0.895, z1: 1.495 };

  // ---- the pit: 3.8 x 2 m and 0.65 deep, so 10,000 small balls all but fill it. The machine starts facing it
  const PIT = { x0: 3.7, x1: 7.5, y0: FIELD ? 0 : -0.65, zh: 1.0 }, START = { x: 7.0, y: FIELD ? 1.6 : 0.9, curl: -20 };
  let ex, feel, truck, zc = 0, MT = [0, 0, 0, 0], B0 = null, sent = null, G = null, newest = null, K0 = null, F = [0, 0, 0, 0], auto = null;
  let W = null, far = null, stepNo = 0, rk = 0; const ring = []; const run = [0, 0], O = () => (WORLD ? (W ? [W.o[0], 0, W.o[1]] : [0, 0, 0]) : FIELD ? [0, 0, 0] : [(PIT.x0 + PIT.x1) / 2, 0, zc]);
  const TP = gltfT ? truckParts(coll.shapes, gltfT) : { parts: [], pivot: [0, 0, 0], hinge: [0, 0, 0] }, posesOf = (T) => partPoses(T, TP.pivot, TP.hinge, O());
  const balls = { n: 0, p: null, q: null, sp: null, loc: null }, C = { crossed: 0, inB: 0, inT: 0, inPit: 0, awake: 0, fast: 0, now: 0, over: 0, push: 0, lift: [0, 0], raw: [0, 0, 0, 0] };

  // ---- where things are. The arm is worked out as the machine sees it (heading 0, standing at 0), then turned and moved to where it stands
  const axes = (P, a, yaw) => { const ca = Math.cos(a), sa = Math.sin(a), cy = Math.cos(yaw), sy = Math.sin(yaw); return { P, a, yaw, ex: [ca * cy, sa, -ca * sy], ey: [-sa * cy, ca, sa * sy], ez: [sy, 0, cy] }; };
  const heft = (S, P) => {
    const c = centreOfMass(ex, 0, [0, 0, 0]), hy = ex.rig.house[1], b = ex.rig.boom, sw = ex.q.swing * D2R, cs = Math.cos(sw), sn = Math.sin(sw); let Ix = 18e3, Iz = 23.4e3;
    for (const [m, x, y] of [[MASS.under, 0, MASS.underY - hy], [MASS.upper, MASS.upperX, MASS.upperY], [MASS.boom, (b[0] + S[0]) / 2, (b[1] + S[1]) / 2], [MASS.arm, (S[0] + P[0]) / 2, (S[1] + P[1]) / 2], [MASS.bucket, P[0], P[1] - 0.5]]) { const X = x * cs - c[0], Y = y + hy - c[1], Z = -x * sn - c[2]; Ix += m * (Y * Y + Z * Z); Iz += m * (X * X + Y * Y); }
    return [Ix, Iz];
  };
  const pose = () => {
    const h = ex.heading, at = ex.pos.slice(); ex.heading = 0; ex.pos[0] = 0; ex.pos[2] = 0;
    const p = ex.bucketPose(), { S, P } = ex.pinsHouse(), b = ex.rig.boom, foot = ex.houseToWorld(b[0], b[1], 0);
    const B = { ...axes(p.P, -(p.curl + 90) * D2R, p.yaw), curl: p.curl, foot, q: { ...ex.q }, com: [...centreOfMass(ex, 0, [0, 0, 0])], kg: MASS.under + MASS.upper + MASS.boom + MASS.arm + MASS.bucket, I: heft(S, P) };
    ex.heading = h; ex.pos[0] = at[0]; ex.pos[2] = at[2];
    const o = B.o = O(); B.at = { x: at[0] - o[0], z: at[2] - o[2], h: h * D2R }; B.belt = [ex.trackV[0], ex.trackV[1]]; B.run = run.slice(); B.T = truckNow(truck); B.truck = posesOf(B.T); return B;
  };
  // the same in the yard: the machine leaning M = [height, nose up, right side down, how far the arm has given], standing at B.at
  const lean = (B, M) => {
    const turn = (a, e, v) => { const c = Math.cos(a), s = Math.sin(a), k = (v[0] * e[0] + v[1] * e[1] + v[2] * e[2]) * (1 - c); return [v[0] * c + (e[1] * v[2] - e[2] * v[1]) * s + e[0] * k, v[1] * c + (e[2] * v[0] - e[0] * v[2]) * s + e[1] * k, v[2] * c + (e[0] * v[1] - e[1] * v[0]) * s + e[2] * k]; };
    const cr = Math.cos(M[2]), sr = Math.sin(M[2]), cp = Math.cos(M[1]), sp = Math.sin(M[1]), ch = Math.cos(B.at.h), sh = Math.sin(B.at.h), o = B.o;
    const v = (p) => { const y = p[1] * cr - p[2] * sr, X = p[0] * cp - y * sp, Z = p[1] * sr + p[2] * cr; return [X * ch + Z * sh, p[0] * sp + y * cp, Z * ch - X * sh]; };
    const P = v(turn(M[3], B.ez, B.P.map((x, i) => x - B.foot[i])).map((x, i) => x + B.foot[i]));
    return { ...B, P: [P[0] + B.at.x + o[0], P[1] + M[0], P[2] + B.at.z + o[2]], ex: v(turn(M[3], B.ez, B.ex)), ey: v(turn(M[3], B.ez, B.ey)), ez: v(B.ez), curl: B.curl + (M[1] + M[3]) / D2R };
  };
  const at = (B, x, y, z) => [0, 1, 2].map((i) => B.P[i] + x * B.ex[i] + y * B.ey[i] + z * B.ez[i]);
  const overPit = (x, z) => (FIELD ? 1e3 : Math.max(PIT.x0 - x, x - PIT.x1, Math.abs(z - zc) - PIT.zh));   // (under 0: over it)
  // the bucket where it may not go: into the pit's walls, far into the ground, into the truck
  const bang = (B0) => { const B = lean(B0, MT), o = O(); return B.T.on && feelers.some((f) => { const p = at(B, ...f); return inTruck(TP.parts, B.truck, [p[0] - o[0], p[1], p[2] - o[2]]); }); };
  const hits = (B0) => { const B = lean(B0, MT); if (feelers.some((f) => { const [x, y, z] = at(B, ...f); if (y > -0.02) return false; const w = overPit(x, z); return w > -0.02 ? w < -y || y < -0.2 : y < PIT.y0 - 0.2; })) return true; return bang(B0); };
  // the tracks over the pit's edge, off the yard, or into the truck
  const stuck = () => {
    const h = ex.heading * D2R, c = Math.cos(h), s = Math.sin(h), o = O(); if (Math.max(Math.abs(ex.pos[0]), Math.abs(ex.pos[2])) > (FIELD ? FH - 3.1 : YARD - 8)) return true; const T = posesOf(truckNow(truck));
    for (const x of [-2.3, -1.15, 0, 1.15, 2.3]) for (const z of [-1.5, -0.5, 0.5, 1.5]) { const X = ex.pos[0] + x * c + z * s, Z = ex.pos[2] - x * s + z * c; if (overPit(X, Z) < 0.1) return true; if (truck.visible && inTruck(TP.parts, T, [X - o[0], 0.8, Z - o[2]], 0.1)) return true; } return false;
  };

  // ---- start over
  TIPMASS.on = false; TRUCKHOOK.boxLoad = () => C.inT * KG * SOIL.swell / SOIL.bankDensity;   // (the truck feels the balls in its box)
  const fresh = () => {
    ex = L.ex = new Excavator(rigFromGltf(gltf, rigJ, data)); const q = ex.ik(START.x, START.y - ex.rig.house[1], START.curl); if (!q.inRange) throw new Error('start out of reach');
    ex.q = { swing: 0, boom: q.boom, stick: q.stick, bucket: q.bucket }; ex.loadKg = () => C.inB * KG; run.fill(0); C.inT = C.inB = 0; zc = ex.bucketPose().P[2];
    truck = L.truck = new Truck(ex, { spec: { minLoad: KG * 0.5 } }); const D = { x0: 18, x1: 34, z0: -32, z1: -20 }, spots = [];
    for (const z of [D.z1 - 2.5, D.z1 - 7.5]) for (let k = 0; k < 3; k++) spots.push({ x: D.x0 + 3 + 5 * k, z });
    truck.setYard({ spots, R: 7, exitZ: D.z0 - 18, loopX: D.x1 + 12 }); truck.yardMode = true; if (FIELD) truck.visible = false;
    feel = armFeel(ex); MT = [0, 0, 0, 0]; F = [0, 0, 0, 0]; Object.assign(C, { crossed: 0, inPit: 0, fast: 0, now: 0, over: 0, push: 0, lift: [0, 0] }); auto = null; sent = pose(); B0 = lean(sent, MT);
  };
  const arrays = (n) => { balls.n = n; balls.p = new Float32Array(3 * n); balls.q = new Float32Array(4 * n); balls.sp = new Float32Array(n); balls.loc = new Float32Array(3 * n).fill(NaN); };
  const engine = async () => {
    const teeth = shell.filter((q) => q.kind === 'tooth'), all = shell.flatMap((q) => q.q);
    const g = await ballGpu({ cap: PITS ? num('cap', 24000) : Math.max(Math.ceil(num('cap', 64)), N), R, kg: KG, HZ, SUB: num('sub', PITS ? 20 : 64), every: num('every', PITS ? 10 : 8), stiff: num('stiff', PITS ? 0.1 : N <= 2 ? 0.15 : 1), mu: [0.45, 0.4, 0.52], bounce: num('e', 0.3), crush: num('crush', FIELD ? 0.6 : 0), tracks: FIELD ? { ...TRK, belly: { box: [[-1, 0.37], [1, 0.37], [1, 1.02], [-1, 1.02]], z: 0.9 } } : TRK, world: WORLD ? { near: NEAR, bucket: BUCKET } : null, nap: FIELD && Q.get('nap') !== '0' ? { wake: num('wake', 0.06), push: num('push', 30), rest: num('rest', 0.05), after: 0.4 } : null, fence: FIELD ? FENCE : 0, grid: PITS ? [128, 8, 128] : FIELD ? [128, 16, 128] : undefined, give: 1.65e7, floor: 1.5e6, yields: 6e4, roll: 0.3, shut: true,
      parts: FIELD || Q.get('notruck') === '1' ? null : TP.parts, pit: FIELD ? { hx: FH, hz: FH, y0: 0 } : { hx: (PIT.x1 - PIT.x0) / 2, hz: PIT.zh, y0: PIT.y0 }, feelers, org: O().map((v) => -v),
      shape: { shell: shell.filter((q) => q.kind === 'shell').map((q) => q.q), hull: hull(line), tooth: teeth[0].q, teethZ: teeth.map((t) => [t.z0, t.z1]), zi: W2, zo: W2 + PLATE, cen: [cen[0], cen[1], 0], bound: Q.get('nosteel') === '1' ? -R : Math.max(...all.map((p) => Math.hypot(p[0] - cen[0], p[1] - cen[1], W2 + PLATE))) } });
    if (!g) throw new Error('no graphics chip for it'); lap('engine'); return g;
  };
  // the big yard: the machine starts set down on the balls; what is round it is loaded first. A start over brings the start back, holes and heaps gone
  const spots = () => { const p = at(B0, 0, -0.5, 0); return [[ex.pos[0], ex.pos[2], NEAR + EDGE], [p[0], p[2], BUCKET + EDGE]]; };
  const resetWorld = async () => {
    const first = !W; if (first) { W = L.W = new World(Float32Array.from(await (await fetch('bed.json')).json(), (v) => v / 1e4), G.cap, G); if (balls.n !== G.cap) arrays(G.cap); for (let i = 0; i < 8; i++) ring.push(new Float32Array(8 * G.cap)); }
    const M0 = K0 ? K0.M.slice() : [0.85, 0, 0, 0]; W.clear(M0); if (far) far.clear(); stepNo = 0; balls.loc.fill(NaN); sent = pose(); MT = M0; B0 = lean(sent, MT); W.roam(spots(), 1);
    if (first) { for (let i = 0; i < 420; i++) { await stepRaw({}); if (i > (PITS ? 100 : 150) && C.away === 0) break; } W.begin(); K0 = { M: MT.slice() }; for (const t of W.moved) if (!W.first.some((f) => f[0] === t)) W.moved.delete(t); } else read(W.f);
    newest = { f: snap(), B: sent, M: MT, o: W.o, ver: W.ver }; Object.assign(C, { fast: 0, crossed: 0, over: 0, short: 0 }); B0 = lean(sent, MT); mesh();
  };
  const snap = () => { const f = ring[rk++ & 7]; f.set(W.f); return f; };
  // own: a check's own balls [x, y, z, delay] in the yard
  const reset = async (own = null) => {
    fresh(); if (!G) G = L.G = await engine(); if (WORLD) return resetWorld(); const o = O(), st = 2.02 * R, pts = []; let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    if (K0 && !own) { G.back(); if (FIELD) G.tune({ tall: true }); arrays(K0.n); MT = K0.M.slice(); newest = { f: K0.f, B: sent, M: MT }; read(K0.f); }
    else {
      const go = async (k) => { let r; for (let i = 0; i < k; i++) { r = G.step(sent, sent, i < k - 1 && i % 8 !== 7); if (r) r = await r; } return r; };
      if (own) pts.push(...own.map((p) => [p[0] - o[0], p[1], p[2] - o[2], p[3] || 0]));
      else if (N <= 2) for (let i = 0; i < N; i++) pts.push([-0.35 + i * 0.75, PIT.y0 + R + 0.4, N === 1 ? 0.1 : i ? -0.21 : 0.22]);
      else if (FIELD) { // layer on layer over the whole field, but not where the machine stands
        for (let y = R; pts.length < N; y += st) for (let x = -FH + R * 1.1; x < FH - R * 1.05 && pts.length < N; x += st) for (let z = -FH + R * 1.1; z < FH - R * 1.05 && pts.length < N; z += st) { if (Math.abs(x) < 2.45 && Math.abs(z) < 1.65) continue; pts.push([x + (rnd() - 0.5) * 0.1 * R, y, z + (rnd() - 0.5) * 0.1 * R]); }
      } else {
        const hx = (PIT.x1 - PIT.x0) / 2, hz = N === 100 ? 0.75 : PIT.zh, lx = N === 100 ? 0.9 : hx;
        for (let y = PIT.y0 + R; pts.length < N; y += st) for (let x = -lx + R * 1.1; x < lx - R * 1.05 && pts.length < N; x += st) for (let z = -hz + R * 1.1; z < hz - R * 1.05 && pts.length < N; z += st) pts.push([x + (rnd() - 0.5) * 0.1 * R, y, z + (rnd() - 0.5) * 0.1 * R]);
      }
      G.tune({ loose: false }); G.set(pts, FIELD || (!own && N > 100)); arrays(pts.length); let r = await go(own ? 1 : 160); if (FIELD && !own) { const up = () => { let k = 0; for (let i = 0; i < r.n; i++) if (r.f[8 * i + 3] >= 0 && (Math.abs(r.f[8 * i]) > 2.7 || Math.abs(r.f[8 * i + 2]) > 1.9)) k++; return k; }; r = await go(90); for (let i = 0; i < 12 && up(); i++) r = await go(30); } else if (!own && N > 100) { G.tune({ tall: false }); r = await go(60); }
      const f = r.f.slice(0, 8 * r.n); MT = r.M.slice(); read(f); newest = { f, B: sent, M: MT }; if (!own) { G.keep(); K0 = { n: r.n, f, M: r.M.slice() }; }
    }
    Object.assign(C, { fast: 0, crossed: 0, over: 0 }); B0 = lean(sent, MT); mesh();
  };

  // ---- where every ball is, and my own count of them: in the bucket, in the truck's box, in the pit; and did one go through the bucket's steel
  const seg = (ax, ay, bx, by, cx, cy, dx, dy) => { const o = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px); return o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < 0 && o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < 0; };
  const mid = shell.filter((s) => s.kind === 'shell').map((s) => [[(s.q[0][0] + s.q[3][0]) / 2, (s.q[0][1] + s.q[3][1]) / 2], [(s.q[1][0] + s.q[2][0]) / 2, (s.q[1][1] + s.q[2][1]) / 2]]);
  function read(f) {
    const o = O(), { p, q, sp, loc, n } = balls, B = lean(sent, MT), T = sent.T, bx = sent.truck[2], r9 = bx.R; let inB = 0, inT = 0, inPit = 0, fast = 0, awake = 0, away = 0;
    for (let i = 0; i < n; i++) {
      const k = 8 * i, j = 3 * i, x = p[j] = f[k] + o[0], y = p[j + 1] = f[k + 1], z = p[j + 2] = f[k + 2] + o[2]; sp[i] = f[k + 3]; if (sp[i] < -2) { loc[j] = NaN; continue; } if (sp[i] >= 0) { awake++; if (WORLD && Math.hypot(x - ex.pos[0], z - ex.pos[2]) > 3.5) away++; } for (let a = 0; a < 4; a++) q[4 * i + a] = f[k + 4 + a]; if (sp[i] > fast) fast = sp[i];
      if (y < 0 && overPit(x, z) < 0) inPit++; let box = 0;
      if (T.on) { const d0 = f[k] - bx.P[0], d1 = y - bx.P[1], d2 = f[k + 2] - bx.P[2], X = d0 * r9[0] + d1 * r9[1] + d2 * r9[2], Y = d0 * r9[3] + d1 * r9[4] + d2 * r9[5], Z = d0 * r9[6] + d1 * r9[7] + d2 * r9[8]; if (X > -1.1 && X < 4.2 && Math.abs(Z) < 1.45 && Y > -0.1 && Y < 2.6) box = 1; }
      const dx = x - B.P[0], dy = y - B.P[1], dz = z - B.P[2]; if (dx * dx + dy * dy + dz * dz > 4) { loc[j] = NaN; inT += box; continue; }
      const lx = dx * B.ex[0] + dy * B.ex[1] + dz * B.ex[2], ly = dx * B.ey[0] + dy * B.ey[1] + dz * B.ey[2], lz = dx * B.ez[0] + dy * B.ez[1] + dz * B.ez[2]; if (held(lx, ly, lz)) inB++; else inT += box;
      const ox = loc[j], oy = loc[j + 1], oz = loc[j + 2]; loc[j] = lx; loc[j + 1] = ly; loc[j + 2] = lz;
      if (ox === ox) { let thru = false; if (Math.abs(lz) < W2 && Math.abs(oz) < W2) for (const m of mid) if (seg(ox, oy, lx, ly, m[0][0], m[0][1], m[1][0], m[1][1])) { thru = true; break; } for (const w of [-W2 - PLATE / 2, W2 + PLATE / 2]) if ((oz - w) * (lz - w) < 0) { const t = (w - oz) / (lz - oz); if (inCav(ox + (lx - ox) * t, oy + (ly - oy) * t)) thru = true; } if (thru) C.crossed++; }
    }
    C.awake = awake; C.away = away; C.inB = inB; C.inT = inT; C.inPit = inPit; C.now = fast; if (fast > C.fast) C.fast = fast;
  }
  // how many balls have their middle inside the truck's steel (must be none)
  const inSteel = () => { const o = O(); let k = 0; for (let i = 0; i < balls.n; i++) if (sent.T.on && inTruck(TP.parts, sent.truck, [balls.p[3 * i] - o[0], balls.p[3 * i + 1], balls.p[3 * i + 2] - o[2]])) k++; return k; };

  // ---- one step of 1/60 s: the truck, the levers, the arm (slowed by what it pushes on), the tracks, the balls
  const arm = (lv) => {
    const dt = 1 / HZ, q0 = { ...ex.q }, was = [ex.pos[0], ex.pos[2], ex.heading], undo = () => { ex.pos[0] = was[0]; ex.pos[2] = was[1]; ex.heading = was[2]; ex.trackV[0] = ex.trackV[1] = 0; };
    ex.step(dt, lv, feel.slow(F)); if ((ex.trackV[0] || ex.trackV[1]) && stuck()) undo();
    run[0] += ex.trackV[0] * dt; run[1] += ex.trackV[1] * dt; let B = pose();
    if (hits(B)) {
      const q1 = { ...ex.q }; let ok = false; for (let u = 0.1; u <= 1.5 && !ok; u += 0.1) { ex.q = { ...q1, boom: q1.boom + u }; B = pose(); ok = !hits(B); }   // (on the floor the steel slides along it and the boom rides up)
      if (!ok) for (const js of [['boom'], ['stick'], ['bucket'], ['swing'], ['boom', 'stick'], ['boom', 'bucket'], ['stick', 'bucket']]) { ex.q = { ...q1 }; for (const j of js) ex.q[j] = q0[j]; B = pose(); if (!hits(B)) { ok = true; break; } }
      if (!ok) { ex.q = q0; undo(); ex.stopMotion(); B = pose(); }
    }
    return B;
  };
  const roll = () => { const t = truck, was = [t.F[0], t.F[1], t.hf, t.gamma, t.y, t.odo, t.pitch, t.rollF, t.rollR]; t.step(1 / HZ, null); if (Math.abs(t.v) > 0 && sent.T.on && t.visible && bang(pose())) t.held(was); };
  const stepRaw = async (lv) => {
    const on = sent.T.on; if (!FIELD) roll(); if (WORLD) {
      const k = L.steps = ++stepNo, d = W.follow(ex.pos[0], ex.pos[2]); if (d) sent = { ...sent, o: O(), at: { ...sent.at, x: sent.at.x + d[0], z: sent.at.z + d[1] } }; const A = sent, B = arm(lv); sent = B; W.roam(spots(), k); const o0 = W.o, r = await G.step(A, B); W.merge(r, k, o0); MT = r.M; C.short += r.short; C.over += r.full[0] + r.full[1]; if (W.full) C.over++; B0 = lean(sent, MT); read(W.f);
      const m = newest = { f: snap(), B, M: r.M, o: W.o, ver: W.ver }; C.raw = r.F; for (let i = 0; i < 4; i++) F[i] += (r.F[i] - F[i]) * 0.3; C.push = Math.hypot(F[0], F[1], F[2]); return m; }
    L.steps = ++stepNo; const A = sent, B = arm(lv); if (on !== B.T.on) A.truck = B.truck; sent = B; const r = await G.step(A, B), m = { f: r.f, B, M: r.M }; MT = r.M; newest = m;
    if (r.full[0] || r.full[1]) C.over += r.full[0] + r.full[1]; if (B === sent) B0 = lean(B, MT); read(r.f); C.raw = r.F; for (let i = 0; i < 4; i++) F[i] += (r.F[i] - F[i]) * 0.3; C.push = Math.hypot(F[0], F[1], F[2]); C.lift = [1, -1].map((e) => Math.max(0, MT[0] + Math.sin(MT[1]) * (e > 0 ? 1.707 : -1.731))); return m;
  };

  // ---- it works by itself: call the truck, dig, swing over the box, tip out, swing back; load the truck and it is sent off
  const D = 1 / HZ, work = (opt = {}) => { auto = { ph: 'call', t: 0, deep: -PIT.y0 - 0.04, loads: 0, want: N > 100 ? 3 : N === 1 ? 1 : 2, tries: 0, ...opt }; };
  // levers that take the arm to a place: tip x ahead, tip height, curl, swing (deg)
  const reach = (x, y, curl, sw) => {
    const q = ex.ik(x, y - ex.rig.house[1], curl, undefined, sw), k = (a, b, g) => { const v = Math.max(-1, Math.min(1, (b - a) * g)); return Math.abs(v) < 0.02 ? 0 : v; };
    return { lv: { boom: k(ex.q.boom, q.boom, 0.12), stick: k(ex.q.stick, q.stick, 0.12), bucket: k(ex.q.bucket, q.bucket, 0.1), swing: k(ex.q.swing, sw, 0.035) }, far: Math.abs(q.boom - ex.q.boom) + Math.abs(q.stick - ex.q.stick) + Math.abs(q.bucket - ex.q.bucket) + Math.abs(sw - ex.q.swing), ok: q.inRange };
  };
  // up to 100 balls: go for what is left in the pit, from behind the far one, down whichever strip of it has the most
  const prey = () => { let x = 0, z = 0, k = 0; for (let i = 0; i < balls.n; i++) { const p = balls.p.subarray(3 * i, 3 * i + 3); if (p[1] < 0.2 && overPit(p[0], p[2]) < 0) { x = Math.max(x, p[0]); z += p[2]; k++; } } if (!k || N <= 2) return k ? [x, 0, z / k] : null; let best = 0, at = 0; for (const s of [0, -0.4, 0.4, -0.2, 0.2]) { let c = 0; for (let i = 0; i < balls.n; i++) { const p = balls.p.subarray(3 * i, 3 * i + 3); if (p[1] < 0.2 && overPit(p[0], p[2]) < 0 && Math.abs(p[2] - zc - s) < W2 - 0.5 * R) c++; } if (c > best) { best = c; at = s; } } return [x, 0, zc + at, k]; }, aside = () => -Math.atan2(auto.side || 0, 5) / D2R;
  const autoLevers = () => {
    const a = auto, T = truck, to = (n) => { a.ph = n; a.t = 0; }, tipW = at(B0, tip[0], tip[1], 0), tx = tipW[0] - ex.pos[0]; a.t += D;
    if (T.state === 'backing' && !T.pending && T.spotGap() < T.stopDistance() + 0.05) T.honk();
    if (a.ph === 'call') { if (T.state === 'waiting' && !FIELD) T.honk(); if (T.state === 'loading' || a.noTruck || FIELD) to('over'); return reach(START.x, START.y, START.curl, 0).lv; }
    if (a.ph === 'over') { if (N <= 100) { const b = prey(); if (b) { a.x = Math.min(6.9, b[0] - ex.pos[0] + 1.3); a.side = Math.max(-0.42, Math.min(0.42, b[2] - zc)); } } const r = reach(a.x || 6.9, FIELD ? 1.1 : 0.35, -15, FIELD ? (a.sw0 = -14 * a.loads) : aside()); if ((r.far < 4 && a.t > 0.5) || a.t > 9) to('down'); return r.lv; }
    if (a.ph === 'down') { if (tipW[1] < -a.deep + 0.04 || a.t > 4) to('drag'); return { boom: -0.45 }; }
    // up to 100: the teeth flat along the floor, the ball pinned on the pit's near wall, then up the wall with it as the bucket curls
    if (N <= 100 && (a.ph === 'drag' || a.ph === 'curl')) {
      const x1 = PIT.x0 - ex.pos[0] + (a.stop ?? 0.08), c1 = a.flat ?? 45, v = 1.1;
      if (a.ph === 'drag') { if (a.t <= D) a.from = tx; const x = Math.max(x1, a.from - v * a.t), u = Math.min(1, (a.from - x) / Math.max(0.3, a.from - x1 - 0.6)), c = -8 + (c1 + 8) * u; if (a.t > (a.from - x1) / v + 0.7) to('curl'); return reach(x, PIT.y0 + (a.low ?? 0.03), c, aside()).lv; }
      const u = Math.min(1, a.t / (a.up ?? 2.2)); if (B0.curl > 78 || a.t > 5) to('lift'); return reach(x1 + (a.off ?? 0) * u, PIT.y0 + 0.03 + (a.rise ?? 0.8) * u * u, c1 + (88 - c1) * Math.min(1, u * (a.quick ?? 1.8)), aside()).lv;
    }
    if (a.ph === 'drag') { if (tx < PIT.x0 + (a.stop ?? 1.15) || a.t > 7) to('curl'); return { stick: 0.7, bucket: 0.12, boom: tipW[1] < -a.deep - 0.03 ? 0.45 : tipW[1] > -a.deep + 0.05 ? -0.3 : 0.06 }; }
    if (a.ph === 'curl') { if (B0.curl > 80 || a.t > 6) to('lift'); return { bucket: 0.8, stick: B0.curl < 35 ? 0.25 : 0, boom: B0.curl > 30 ? 0.22 : 0.05 }; }
    if (a.ph === 'lift') { if (B0.P[1] > 2.3 || a.t > 6) { a.got = C.inB; if (a.got < (FIELD ? 15 : N > 100 ? 200 : N === 100 ? Math.min(10, 0.3 * C.inPit) : 1) && ++a.tries < 4) to('empty'); else { a.tries = 0; to('swing'); } } return { boom: 0.8, bucket: B0.curl < 88 ? 0.4 : 0 }; }
    if (a.ph === 'empty') { if (a.t > 1.5) to('over'); return { bucket: -0.9 }; }
    if (a.ph === 'swing' && FIELD) { const up = B0.P[1] > 3 || a.t > 3, r = reach(6.2, 3.6, 88, up ? (a.side ?? 75) : a.sw0 || 0); r.lv.bucket = B0.curl < 88 ? 0.4 : 0; if ((Math.abs(ex.q.swing - (a.side ?? 75)) < 3 && a.t > 2) || a.t > 14) to('tip'); return r.lv; }
    if (a.ph === 'swing') {
      const c = T.boxCenterWorld(), hb = T.hf - T.gamma, fw = a.fore ?? 0.5, dx = c[0] + fw * Math.cos(hb) - ex.pos[0], dz = c[2] - fw * Math.sin(hb) - ex.pos[2], sw = Math.atan2(-dz, dx) / D2R - ex.heading, rad = Math.hypot(dx, dz), up = B0.P[1] > 4.1 || a.t > 4, r = reach(rad - (a.near ?? 1.5), 4.7, 88, up ? sw : 0); r.lv.bucket = B0.curl < 88 ? 0.4 : 0;
      if ((Math.abs(ex.q.swing - sw) < 2 && Math.abs(ex.swingRate) < 2 && a.t > 2) || a.t > 14) to('tip'); return r.lv;
    }
    if (a.ph === 'tip') { if ((B0.curl < -35 && a.t > 2.5) || a.t > 6) { a.loads++; to('back'); } return { bucket: B0.curl > -40 ? -0.8 : 0 }; }
    if (a.ph === 'back') { const up = Math.abs(ex.q.swing) > 25, r = reach(START.x, up ? 4.4 : START.y, up ? 0 : START.curl, 0); if (r.far < 5 || a.t > 14) { if (N <= 100 ? !prey() || a.loads >= (a.max ?? 6) || (N === 100 && prey()[3] < 15) : a.loads >= a.want) { if (T.state === 'loading' && !a.keep) T.honk(); to('done'); } else to('over'); } return r.lv; }
    return {};
  };

  // ---- drawing
  lap('setup');
  const canvas = $('c'), ren = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }); let crisp = Math.min(PITS ? 1.5 : 2, devicePixelRatio || 1); ren.setPixelRatio(crisp); ren.shadowMap.enabled = true; ren.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xcfdde8); scene.fog = new THREE.Fog(0xcfdde8, 120, 420); const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 700), orb = new OrbitControls(cam, canvas); orb.maxPolarAngle = 1.52; orb.maxDistance = 120;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.35)); const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.castShadow = true; sun.shadow.mapSize.set(PITS ? 2048 : 3072, PITS ? 2048 : 3072); Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 60 }); sun.shadow.normalBias = 0.03; scene.add(sun, sun.target);
  {   // sky light: bare steel is black without something to mirror
    const sky = new THREE.Scene(), d = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main() { d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 d; void main() { vec3 c = d.y > 0.0 ? mix(vec3(0.95, 0.97, 1.0), vec3(0.42, 0.6, 0.88), pow(d.y, 0.6)) : vec3(0.42, 0.44, 0.42); gl_FragColor = vec4(c * 1.1, 1.0); }' })); sky.add(d);
    const pm = new THREE.PMREMGenerator(ren); scene.environment = pm.fromScene(sky, 0.02).texture; scene.environmentIntensity = 0.5; pm.dispose();
  }
  const steel = new THREE.MeshStandardMaterial({ color: 0xd9a12b, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }), glass = new THREE.MeshStandardMaterial({ color: 0xd9a12b, roughness: 0.4, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }), dark = new THREE.MeshStandardMaterial({ color: 0x3a4148, roughness: 0.7 });
  const bucketG = new THREE.Group(), sideP = []; bucketG.matrixAutoUpdate = false; scene.add(bucketG);
  for (const s of shell) { const g = new THREE.ExtrudeGeometry(new THREE.Shape(s.q.map((p) => new THREE.Vector2(p[0], p[1]))), { depth: s.z1 - s.z0, bevelEnabled: false }); g.translate(0, 0, s.z0); const m = new THREE.Mesh(g, s.kind === 'tooth' ? dark : steel); m.castShadow = m.receiveShadow = true; if (s.kind === 'near' || s.kind === 'far') sideP.push(m); bucketG.add(m); }
  const rigM = await makeMachine(glb, rigJ, new Excavator(rigFromGltf(gltf, rigJ, data))), truckM = glbT ? await makeTruck(glbT, rigJ) : { pose() {} }; scene.add(rigM.root); if (glbT) scene.add(truckM.root);
  const see = (on) => { for (const m of sideP) { m.material = on ? glass : steel; m.castShadow = !on; } bucketG.visible = on; rigM.bucketMesh.visible = !on; $('bSee').classList.toggle('on', on); L.seeing = on; };
  // the yard: one flat slab half a kilometre each way, a line every 5 m and a bold one every 50, with the pit cut into it
  const yardG = new THREE.Group(); scene.add(yardG);
  const slab = () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x9aa39b, roughness: 0.95 });
    m.onBeforeCompile = (s) => {
      s.vertexShader = 'varying vec3 vW;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position, 1.0)).xyz;');
      s.fragmentShader = 'varying vec3 vW; float ln(vec2 p, float st, float w) { vec2 d = abs(fract(p / st + 0.5) - 0.5) * st, a = fwidth(p) * 0.8 + 1e-4; vec2 k = (1.0 - smoothstep(vec2(w) - a, vec2(w) + a, d)) * clamp(w / a, 0.0, 1.0); return max(k.x, k.y); }\n'
        + s.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.18, 0.19), 0.55 * ln(vW.xz + 2.5, 5.0, 0.02)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.6, 0.08), 0.9 * ln(vW.xz + 25.0, 50.0, 0.12));' + (WORLD && !PITS ? ' diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.12, 0.09), smoothstep(16.0, 30.0, distance(cameraPosition, vW)));' : ''));   // (far off, a sliver of bare slab between the balls must not shine)
    }; return m;
  };
  const buildYard = () => {
    const V2 = (p) => new THREE.Vector2(...p), z0 = zc - PIT.zh, z1 = zc + PIT.zh, e = 0.2, sh = new THREE.Shape([[-YARD, -YARD], [YARD, -YARD], [YARD, YARD], [-YARD, YARD]].map(V2)); if (!FIELD) sh.holes.push(new THREE.Path([[PIT.x0, -z0], [PIT.x0, -z1], [PIT.x1, -z1], [PIT.x1, -z0]].map(V2)));
    const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, slab()); m.receiveShadow = true; yardG.add(m);
    const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }), wall = mat(0x7d878c), yel = mat(0xe0a81c), red = mat(0xb5372a);
    const bx = (x0, x1, y0, y1, a, b, mt) => { const q = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, b - a), mt); q.position.set((x0 + x1) / 2, (y0 + y1) / 2, (a + b) / 2); q.receiveShadow = true; yardG.add(q); };
    if (WORLD) { } else if (FIELD) for (const s of [-1, 1]) { bx(-FH - 0.12, FH + 0.12, 0, 1, s > 0 ? FH : -FH - 0.12, s > 0 ? FH + 0.12 : -FH, yel); bx(s > 0 ? FH : -FH - 0.12, s > 0 ? FH + 0.12 : -FH, 0, 1, -FH, FH, yel); }
    else { bx(PIT.x0 - e, PIT.x1 + e, PIT.y0 - e, PIT.y0, z0 - e, z1 + e, wall); bx(PIT.x0 - e, PIT.x0, PIT.y0, -0.004, z0 - e, z1 + e, wall); bx(PIT.x1, PIT.x1 + e, PIT.y0, -0.004, z0 - e, z1 + e, wall); bx(PIT.x0, PIT.x1, PIT.y0, -0.004, z0 - e, z0, wall); bx(PIT.x0, PIT.x1, PIT.y0, -0.004, z1, z1 + e, wall);
    for (const r of [[PIT.x0 - 0.12, PIT.x0, z0 - 0.12, z1 + 0.12], [PIT.x1, PIT.x1 + 0.12, z0 - 0.12, z1 + 0.12], [PIT.x0, PIT.x1, z0 - 0.12, z0], [PIT.x0, PIT.x1, z1, z1 + 0.12]]) bx(r[0], r[1], -0.002, 0.004, r[2], r[3], yel); }
    if (PITS) for (const s of [-1, 1]) { bx(-YARD, YARD, 0, 1, s * YARD - 0.2, s * YARD + 0.2, red); bx(s * YARD - 0.2, s * YARD + 0.2, 0, 1, -YARD, YARD, red); }
    if (WORLD) for (const s of [-1, 1]) { const a = s > 0 ? FH : -FH - 0.12, b = a + 0.12; bx(-FH - 0.12, FH + 0.12, 0, FENCE, a, b, PITS ? yel : red); bx(a, b, 0, FENCE, -FH, FH, PITS ? yel : red); }   // (the balls nearest the edge just touch it)
    else for (const s of [-1, 1]) { bx(-YARD, YARD, 0, 1, s * YARD - 0.2, s * YARD + 0.2, red); bx(s * YARD - 0.2, s * YARD + 0.2, 0, 1, -YARD, YARD, red); }
  };
  // the balls off the graphics chip's own lists, two moments of them with the picture a share of the way between
  const GL = { mix: { value: 1 }, lit: { value: 0 }, a: null, b: null }, shown = { a: null, b: null }; let bm = null;
  function mesh() {
    if (!yardG.children.length) buildYard(); if (bm) { scene.remove(bm); bm.free(); } if (WORLD && !far) { far = L.far = new Far(scene, ren, W, R, [-8, 24, 14], GL.lit); far.clear(); far.warm(ren, cam); }
    const n = balls.n, g = new THREE.InstancedBufferGeometry(), s = new THREE.SphereGeometry(PITS ? R * 1.03 : WORLD ? R * 1.015 : R, PITS ? 8 : WORLD ? 10 : N > 100 ? 12 : 36, PITS ? 6 : WORLD ? 7 : N > 100 ? 8 : 24); g.index = s.index; g.attributes.position = s.attributes.position; g.attributes.normal = s.attributes.normal; g.instanceCount = n;
    for (const w of ['a', 'b']) { const ib = GL[w] = new THREE.InstancedInterleavedBuffer(new Float32Array(8 * n), 8); ib.setUsage(THREE.DynamicDrawUsage); g.setAttribute(w + 'P', new THREE.InterleavedBufferAttribute(ib, 4, 0)); g.setAttribute(w + 'Q', new THREE.InterleavedBufferAttribute(ib, 4, 4)); }
    const hue = new Uint8Array(n); if (!WORLD) { let sd = 5; for (let i = 0; i < n; i++) { sd = (sd * 16807) % 2147483647; hue[i] = n <= 2 ? i : sd % 5; } } g.setAttribute('hue', GL.hue = new THREE.InstancedBufferAttribute(hue, 1));
    const hd = 'attribute vec4 aP, aQ, bP, bQ; attribute float hue; uniform vec3 pal[5]; uniform float mixAB, lit; varying vec3 vTint, vIn; vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }\n', qq = `vec4 qAB = normalize(mix(aQ, dot(aQ, bQ) < 0.0 ? -bQ : bQ, mixAB)); vec3 tint = pal[int(hue + 0.5)]; vTint = (mixAB > 0.5 ? bP.w : aP.w) < 0.0 ? mix(tint, vec3(0.30, 0.33, 0.36), lit) : tint; vIn = position / ${R.toFixed(4)};\n`;
    const patch = (m, depth) => {
      m.onBeforeCompile = (sh) => {
        sh.uniforms.mixAB = GL.mix; sh.uniforms.lit = GL.lit; sh.uniforms.pal = { value: PAL }; sh.vertexShader = hd + sh.vertexShader.replace('#include <beginnormal_vertex>', qq + 'vec3 objectNormal = turn(qAB, normal);').replace('#include <begin_vertex>', 'vec3 transformed = ' + (depth ? 'position' : 'turn(qAB, position)') + ' + (distance(aP.xyz, bP.xyz) > 1.0 ? (mixAB > 0.5 ? bP.xyz : aP.xyz) : mix(aP.xyz, bP.xyz, mixAB));');
        if (!depth) sh.fragmentShader = 'varying vec3 vTint, vIn;\n' + sh.fragmentShader.replace('#include <color_fragment>', '{ float s = vIn.y + 0.35 * sin(3.0 * vIn.x + 2.0 * vIn.z); diffuseColor.rgb = mix(vTint, vec3(0.93), 0.75 * (1.0 - smoothstep(0.10, 0.16, abs(s)))); }');
      }; return m;
    };
    const mt = patch(new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0 })), me = bm = new THREE.Mesh(g, mt); me.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), true); me.position.set(...O()); me.free = () => { g.dispose(); mt.dispose(); me.customDepthMaterial.dispose(); }; if (PITS) { const lo = new THREE.SphereGeometry(R * 1.05, 5, 4), g2 = new THREE.InstancedBufferGeometry(); g2.index = lo.index; for (const k of ['position', 'normal']) g2.setAttribute(k, lo.attributes[k]); for (const k of ['aP', 'aQ', 'bP', 'bQ', 'hue']) g2.setAttribute(k, g.attributes[k]); const sh = GL.shade = new THREE.Mesh(g2, mt); sh.customDepthMaterial = me.customDepthMaterial; sh.castShadow = true; sh.frustumCulled = false; sh.onBeforeShadow = () => { g2.instanceCount = GL.count; }; sh.onAfterShadow = () => { g2.instanceCount = 0; }; sh.onBeforeRender = () => { g2.instanceCount = 0; }; me.add(sh); }   // (the shadows are thrown by rougher balls, drawn into the shadow only)
    me.frustumCulled = false; me.castShadow = me.receiveShadow = true; scene.add(me); shown.a = shown.b = null;
  }
  let drawO = null, hueV = -1, pick = new Int32Array(0), picked = 0;
  // the big yard: only the balls anyone can see go to the picture, the same ones in both moments
  const choose = () => { const on = W.on, hid = W.hid, h = GL.hue.array; if (pick.length !== W.cap) pick = new Int32Array(W.cap); picked = 0; for (let i = 0; i < W.cap; i++) if (on[i] && !hid[i]) { h[picked] = W.col[i]; pick[picked++] = i; } GL.count = bm.geometry.instanceCount = picked; GL.hue.needsUpdate = true; shown.a = shown.b = null; };
  const load = (m0, m1) => { if (WORLD) { if (drawO !== m1.o) { drawO = m1.o; shown.a = shown.b = null; bm.position.set(drawO[0], 0, drawO[1]); } if (W.bare() || hueV !== W.ver || GL.count === undefined || GL.mesh !== bm) { hueV = W.ver; GL.mesh = bm; choose(); } } const has = (m) => (shown.a === m ? 'a' : shown.b === m ? 'b' : null), put = (w, m) => { const b = GL[w].array, f = m.f; if (WORLD) { const dx = m.o[0] - drawO[0], dz = m.o[1] - drawO[1]; for (let k = 0, j = 0; k < picked; k++, j += 8) { const i = 8 * pick[k]; b[j] = f[i] + dx; b[j + 1] = f[i + 1]; b[j + 2] = f[i + 2] + dz; b[j + 3] = f[i + 3]; b[j + 4] = f[i + 4]; b[j + 5] = f[i + 5]; b[j + 6] = f[i + 6]; b[j + 7] = f[i + 7]; } GL[w].clearUpdateRanges(); GL[w].addUpdateRange(0, 8 * picked); } else b.set(f.subarray(0, 8 * balls.n)); GL[w].needsUpdate = true; shown[w] = m; }; let w0 = has(m0); if (!w0) { w0 = has(m1) === 'a' ? 'b' : 'a'; put(w0, m0); } if (m1 !== m0 && !has(m1)) put(w0 === 'a' ? 'b' : 'a', m1); return w0; };
  const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (canvas._w !== w || canvas._h !== h) { canvas._w = w; canvas._h = h; ren.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); } };
  // the view goes along with the machine as it drives
  let seen = [0, 0]; const frame = (x, y, z, cx, cy, cz) => { orb.target.set(x, y, z); cam.position.set(cx, cy, cz); orb.update(); };
  const draw = (m0 = null, m1 = null, t = 1) => {
    size(); if (!m1) m0 = m1 = newest; const w0 = load(m0, m1), a = m0.B, b = m1.B, lp = (x, y) => x.map((v, i) => v + (y[i] - v) * t), mx = (x, y) => { const r = {}; for (const k in y) r[k] = typeof y[k] === 'number' ? x[k] + (y[k] - x[k]) * t : y[k]; return r; };
    GL.mix.value = m0 === m1 ? (w0 === 'a' ? 0 : 1) : w0 === 'a' ? t : 1 - t;
    const MM = lp(m0.M, m1.M), j = mx(a.q, b.q), AT = mx({ ...a.at, x: a.at.x + a.o[0], z: a.at.z + a.o[2] }, { ...b.at, x: b.at.x + b.o[0], z: b.at.z + b.o[2] }), B = lean({ o: [0, 0, 0], ...axes(lp(a.P, b.P), a.a + (b.a - a.a) * t, a.yaw + (b.yaw - a.yaw) * t), foot: lp(a.foot, b.foot), at: AT, curl: 0 }, MM), w = { x: AT.x, z: AT.z, h: AT.h }; if (far) far.look(cam, m0.ver);
    j.boom += MM[3] / D2R; rigM.pose(j, MM, w, lp(a.run, b.run)); truckM.pose(a.T.on === b.T.on ? mx(a.T, b.T) : b.T);
    const dx = w.x - seen[0], dz = w.z - seen[1]; if (dx || dz) { for (const v of [orb.target, cam.position]) { v.x += dx; v.z += dz; } seen = [w.x, w.z]; }
    const s = L.shade || [w.x + 3.5 * Math.cos(w.h) + 2, w.z - 3.5 * Math.sin(w.h) - 2]; sun.target.position.set(s[0], 0, s[1]); sun.position.set(s[0] - 8, 24, s[1] + 14);
    bucketG.matrix.set(B.ex[0], B.ey[0], B.ez[0], B.P[0], B.ex[1], B.ey[1], B.ez[1], B.P[1], B.ex[2], B.ey[2], B.ez[2], B.P[2], 0, 0, 0, 1); bucketG.matrixWorldNeedsUpdate = true; ren.render(scene, cam);
  };
  const SAYS = { waiting: 'waiting down the road. H calls it in', coming: 'on its way', backing: 'backing up. H stops it', stopping: 'stopping', loading: 'ready to load. H sends it off', toYard: 'taking the load to the dump', backIn: 'backing in to dump', tipping: 'tipping out', lowering: 'box coming down', dumped: 'empty', fromYard: 'coming back', yardFull: 'the dump is full' };
  const big = (n) => n.toLocaleString('en-CA'), kilos = (n) => (n ? ` (${big(Math.round(n * KG))} kg)` : '');
  const tell = () => { const t = truck; if (WORLD) { $('info').textContent = `Balls in the ${PITS ? 'pit' : 'yard'}: ${big(W.whole)}\nAwake: ${big(C.awake)}\nAsleep: ${big(W.whole - C.awake)}\nIn the bucket: ${big(C.inB)}${kilos(C.inB)}`; return; } if (FIELD) { $('info').textContent = `Balls: ${big(balls.n)}, ${(2 * R * 100).toFixed(0)} cm across, ${Math.round(KG)} kg each\nAwake: ${big(C.awake)}\nAsleep: ${big(balls.n - C.awake)}\nIn the bucket: ${big(C.inB)}${kilos(C.inB)}`; return; } $('info').textContent = `Balls: ${big(balls.n)}, ${(2 * R * 100).toFixed(0)} cm across, ${KG < 10 ? KG.toFixed(1) : Math.round(KG)} kg each\nIn the pit: ${big(C.inPit)}\nIn the bucket: ${big(C.inB)}${kilos(C.inB)}\nIn the truck: ${big(C.inT)}${kilos(C.inT)}\nTruck: ${SAYS[t.state] || t.state}${t.msgT > 0 && t.msg ? `\n${t.msg}` : ''}`; };
  const lit = (on) => { GL.lit.value = on ? 0.85 : 0; $('bLit').classList.toggle('on', on); };
  Object.assign(L, { ren, scene, sun, yardG, rigM, bucketG, balls3: () => bm, FIELD, FH, lit, inField: () => balls.n, C, balls, PIT, KG, R, zc: () => zc, step: (lv = {}) => stepRaw(lv).then(() => C), draw, reset, tell, see, work, frame, inSteel, pose: () => B0, lean: () => MT, sent: () => sent, tip: () => at(B0, tip[0], tip[1], 0), auto: () => auto, autoStep: () => stepRaw(autoLevers()).then(() => auto.ph), TP, overPit });
  lap('models'); await reset(); lap('balls'); if (PITS && !/nvidia|amd|apple/i.test(G.name)) { crisp = Math.min(1, crisp); ren.setPixelRatio(crisp); }   // (a slow graphics chip starts with normal sharpness)
  see(true); if (!FIELD) $('bLit').style.display = 'none'; else $('bHonk').style.display = 'none'; if (FIELD) frame(3, 0.8, -1, 15, 8.5, 12); else frame(3.2, 0.9, zc - 2.2, 12.6, 5.4, zc + 8.4); draw(); tell(); lap('first picture'); L.ready = true;
  for (const b of document.querySelectorAll('[data-n]')) { b.classList.toggle('on', WORLD ? b.dataset.n === (PITS ? 'pit' : 'yard') : +b.dataset.n === N); b.onclick = () => { const u = new URL(location.href); u.searchParams.set('n', b.dataset.n); location.href = u; }; }
  if (Q.get('manual') === '1') { $('keys').style.display = $('bar').style.display = $('stages').style.display = 'none'; return; }

  // ---- played by hand: up to two steps on their way at once, the picture about a step and a half behind, gliding between two moments
  const ctl = new Controls(); let slowmo = false, last = performance.now(), acc = 0, busy = 0, seq = [], view = 0, gen = 0, filling = false, drawn = 0, fine = { t: performance.now() + 1000, n: 0 };
  const again = async () => { if (filling) return; filling = true; gen++; auto = null; while (busy) await new Promise((r) => setTimeout(r, 4)); await reset(); seq = []; acc = 0; filling = false; };
  const keys = () => { $('keys').innerHTML = ctl.drive ? '<b>Driving.</b> <b>W / S</b> forward / back &nbsp; <b>A / D</b> turn &nbsp; <b>T</b> fast or slow &nbsp; <b>Tab</b> back to digging' : '<b>W / S</b> arm out / in &nbsp; <b>A / D</b> swing &nbsp; <b>I / K</b> boom down / up &nbsp; <b>J / L</b> curl in / out ' + (FIELD ? '' : '&nbsp; <b>H</b> horn: call, stop or send the truck') + ' &nbsp; <b>Tab</b> drive &nbsp; <b>R</b> start over &nbsp; <b>Mouse</b> look around'; $('bDrive').classList.toggle('on', ctl.drive); }; keys();
  $('bAuto').onclick = () => { if (auto && auto.ph !== 'done') auto = null; else work(); }; $('bHonk').onclick = () => truck.honk(); $('bReset').onclick = () => again(); $('bSlow').onclick = () => { slowmo = !slowmo; $('bSlow').classList.toggle('on', slowmo); }; $('bSee').onclick = () => see(!L.seeing); $('bLit').onclick = () => lit(!GL.lit.value); $('bDrive').onclick = () => ctl.toggleDrive();
  for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => b.blur());
  const loop = (now) => {
    requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000); last = now; const lv = ctl.update(dt);
    for (const e of ctl.events.splice(0)) { if (e === 'KeyR') again(); else if (e === 'honk') truck.honk(); else if (e === 'mode') keys(); else if (e === 'travel') ex.setTravel(); } if (ctl.active()) auto = null; const on = auto && auto.ph !== 'done'; $('bAuto').classList.toggle('on', !!on);
    if (filling) { draw(); return; } const sp = slowmo ? 0.25 : 1; if (!seq.length) { seq.push({ ...newest, k: 0 }); view = 0; } acc = Math.min(acc + dt * sp, (WORLD ? 4 : 2) / HZ);
    const pump = () => { while (!filling && acc >= 1 / HZ && busy < 2) { acc -= 1 / HZ; busy++; const me = gen; stepRaw(auto && auto.ph !== 'done' ? autoLevers() : lv).then((m) => { busy--; if (me !== gen) return; seq.push({ ...m, k: seq[seq.length - 1].k + 1 }); if (seq.length > 6) seq.shift(); if (WORLD) pump(); }, (e) => { L.error = String(e && e.stack || e); }); } }; pump();
    const top = seq[seq.length - 1].k; view += dt * sp * HZ; view += (top - 1.2 - view) * 0.05; view = Math.max(seq[0].k, Math.min(top, view)); while (seq.length > 2 && seq[1].k <= view) seq.shift(); orb.update();
    if (WORLD && acc >= 1 / HZ && now - drawn < (PITS ? 24 : 15)) return; drawn = now;
    if (WORLD) { fine.n++; if (now - fine.t > 1500) { const s = (now - fine.t) / 1000, fps = fine.n / s, sp1 = ((L.steps || 0) - fine.k) / s / HZ / sp; if ((fps < 38 || sp1 < 0.95) && fine.k !== undefined && crisp > 0.65 && document.hasFocus()) { crisp = Math.max(0.65, crisp * 0.8); ren.setPixelRatio(crisp); canvas._w = 0; } L.crisp = crisp; fine = { t: now, n: 0, k: L.steps }; } }   // (the balls come first: while they are behind, no more than about 60 pictures a second)
    if (seq.length > 1) draw(seq[0], seq[1], Math.max(0, Math.min(1, view - seq[0].k))); else draw(seq[0], seq[0], 0); L.frames = (L.frames || 0) + 1; tell();
  };
  requestAnimationFrame(loop);
}
