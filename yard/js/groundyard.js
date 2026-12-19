// The small dirt yard (ground/index.html). the owner, 15 Dec: "just do a small little test yard ... just big enough just to test it out, look at
// it, and then go from there"; "steer clear of the ball exercises ... the ground itself, physics". 20 m square: the excavator on ground it
// can really dig (ground.js: a grid of heights at rest, real lumps wherever it moves), drawn by groundlook.js.
//   ?mach=dozer the dozer in place of the excavator
//   ?wet=dry|damp|wet the ground (damp unless you say)
//   What you dig is kept in the browser (yardsave.js) until you start over.   ?save=1 in a check too
//   ?manual=1 nothing moves until a check calls lab.step(levers)   ?r= lump radius, m   ?low=1 the slow graphics chip
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { rigFromGltf, Excavator } from './excavator.js?b=27ede1ba89';
import { bucketProfile } from './dirt.js?b=27ede1ba89';
import { armFeel } from './armfeel.js?b=27ede1ba89';
import { Controls } from './controls.js?b=27ede1ba89';
import { ballGpu } from './ballgpu.js?b=27ede1ba89';
import { centreOfMass, MASS } from './footing.js?b=27ede1ba89';
import { makeMachine } from './machinedraw.js?b=27ede1ba89';
import { Dozer, BLADE, drawDozer } from './dozer.js?b=27ede1ba89';
import { yardScene } from './yardscene.js?b=27ede1ba89';
const chipName = (ren) => { const g = ren.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); return String(e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''); };
import { Ground } from './ground.js?b=27ede1ba89';
import { SOILS, YARDS, WET } from './soils.js?b=27ede1ba89';
import { groundLook, smear, DRY } from './groundlook.js?b=27ede1ba89';
import { slabDraw } from './slabdraw.js?b=27ede1ba89';
import { groundDust } from './grounddust.js?b=27ede1ba89';
import { rockLook } from './rocklook.js?b=27ede1ba89';
import { ROCK, CODE } from './rocks.js?b=27ede1ba89';
import { keepYard, getYard, dropYard } from './yardsave.js?b=27ede1ba89';

const Q = new URLSearchParams(location.search), num = (k, d) => (Q.has(k) ? +Q.get(k) : d), D2R = Math.PI / 180, $ = (id) => document.getElementById(id), HZ = 60;
const L = window.lab = { ready: false, error: null, times: {} }, T0 = performance.now(), lap = (k) => { L.times[k] = Math.round(performance.now() - T0); };
try { await main(); } catch (e) { L.error = String(e && e.stack || e); $('info').textContent = /no graphics/.test(L.error) ? 'This page needs a newer browser: use Chrome or Edge on a computer, or Safari on iOS 26.' : 'error: ' + L.error; }

async function main() {
  const A = '../assets/', DZ = Q.get('mach') === 'dozer', J = async (f) => (await fetch(A + f)).json(), bytes = (f) => fetch(A + f).then((r) => r.arrayBuffer()), latest = DZ ? null : await J('LATEST.json'), own = 'files/dozer';
  const [rigJ, data, coll, glb] = await Promise.all(DZ ? [fetch(own + '_rig_v1.json').then((r) => r.json()), null, null, fetch(own + '_v1.glb').then((r) => r.arrayBuffer())] : [J(latest.rig), J(latest.data), J(latest.collision), bytes(latest.excavator)]); lap('files');
  const gltf = DZ ? null : JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, new DataView(glb).getUint32(12, true)))), R = num('r', 0.032), CAP = num('cap', 26000), E = new Ground({ R, dx: 2 * R, n: 2 * Math.round(10.2 / (2 * R)), cap: CAP, yard: YARDS[Q.get('yard')] ? Q.get('yard') : 'dirt', wet: WET.includes(Q.get('wet')) ? WET.indexOf(Q.get('wet')) : 1 }), KG = E.kg; E.stays = Q.get('mass') === '1' && !DZ; E.blocky = Q.get('blocks') !== '0'; E.towers = Q.get('towers') === '1'; E.eases = Q.get('ease') !== '0'; E.bites = Q.get('bite') === '1'; E.along = Q.get('along') !== '0'; E.fades = Q.get('fade') !== '0'; E.rises = Q.get('rise') !== '0'; E.holds = Q.get('hold') !== '0'; E.firsts = Q.get('first') !== '0'; E.pics = Q.get('pic') !== '0'; E.airholds = Q.get('airhold') !== '0'; E.blends = Q.get('blendsoil') !== '0'; E.shadowsEach = Q.get('shadoweach') !== '0';   // (the try-it switch: dirt that moves as a mass, not marbles)
  // ---- the bucket's steel in its own frame: the curved shell as flat plates, two sides, the teeth
  const prof = DZ ? { inner: BLADE.line, outer: [], teeth: BLADE.tooth } : bucketProfile(data.bucket_interior), W2 = DZ ? BLADE.half : prof.width / 2, PLATE = DZ ? BLADE.plate : 0.04, inner = prof.inner, shell = [], line = [];
  { let last = null; for (let i = 0; i < inner.length; i++) { const p = inner[i]; if (!last || i === inner.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.12) { line.push(p); last = p; } } }
  const cen = line.reduce((s, p) => [s[0] + p[0] / line.length, s[1] + p[1] / line.length], [0, 0]);
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); let n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if ((m[0] - cen[0]) * n[0] + (m[1] - cen[1]) * n[1] < 0) n = [-n[0], -n[1]];
    shell.push({ q: [a, b, [b[0] + n[0] * PLATE, b[1] + n[1] * PLATE], [a[0] + n[0] * PLATE, a[1] + n[1] * PLATE]], z0: -W2 - PLATE, z1: W2 + PLATE, kind: 'shell' });
  }
  for (const s of [-1, 1]) shell.push({ q: line.slice(), z0: s > 0 ? W2 : -W2 - PLATE, z1: s > 0 ? W2 + PLATE : -W2, kind: s > 0 ? 'near' : 'far' });
  const tip = DZ ? BLADE.tip : prof.teeth[1]; for (let t = 0; t < 4; t++) { const z = DZ ? BLADE.teethZ[t] : -W2 + 0.08 + t * (2 * W2 - 0.16) / 3; shell.push({ q: prof.teeth, z0: z - 0.04, z1: z + 0.04, kind: 'tooth' }); }
  const E1 = line[0], E2 = line[line.length - 1], ml = Math.hypot(E2[0] - E1[0], E2[1] - E1[1]), mu = [(E2[0] - E1[0]) / ml, (E2[1] - E1[1]) / ml]; let nOut = [mu[1], -mu[0]]; if ((cen[0] - E1[0]) * nOut[0] + (cen[1] - E1[1]) * nOut[1] > 0) nOut = [-nOut[0], -nOut[1]];
  const inCav = (x, y) => { let c = false; for (let i = 0, j = line.length - 1; i < line.length; j = i++) { const a = line[i], b = line[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const held = DZ ? (x, y, z) => x > -0.34 && x < 2.6 && Math.abs(z) < W2 + 0.03 && y > -0.1 : (x, y, z) => { if (Math.abs(z) > W2 + PLATE) return false; if (inCav(x, y)) return true; const dx = x - E1[0], dy = y - E1[1], s = dx * nOut[0] + dy * nOut[1], t = dx * mu[0] + dy * mu[1]; return s >= 0 && s < 0.6 && t > 0 && t < ml + 0.1; };
  // where the steel without a mouth bears on firm ground: the shell's underside, well inside its width (the cut's own walls don't hold it up) and short of the lip (the teeth cut, ground.js)
  const feelers = []; if (DZ) for (const p of [[-0.3, 0.2], [-0.4, 0.5]]) for (const z of [-0.8 * W2, 0, 0.8 * W2]) feelers.push([p[0], p[1], z]); else for (const p of [...line.slice(0, -2), ...prof.outer.filter((_, i) => i % 4 === 0 && i < prof.outer.length * 0.8)]) for (const z of [-0.7 * W2, 0.7 * W2]) feelers.push([p[0], p[1], z]);
  function hull(pts) {
    const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (l) => { const h = []; for (const p of l) { while (h.length > 1) { const [a, b] = [h[h.length - 2], h[h.length - 1]]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-7) h.pop(); else break; } h.push(p); } h.pop(); return h; };
    return [...half(s), ...half(s.reverse())];
  }
  // the tracks: their outline from the side, how far out they reach, and the part that stands on the ground (x0 to x1)
  const FT = DZ ? { x0: rigJ.foot.x0, x1: rigJ.foot.x1, z0: rigJ.foot.y0, z1: rigJ.foot.y1 } : { x0: -1.8, x1: 1.8, z0: 0.895, z1: 1.495 }, MID = (FT.z0 + FT.z1) / 2, TRK = { hull: hull(DZ ? rigJ.track_hull : coll.shapes.find((q) => q.body === 'EX_TrackBelt_R').points.filter((q) => q[2] > 0).map((q) => [q[0], q[1] + 0.4])), z0: FT.z0, z1: FT.z1 }, BELLY = DZ ? { box: [[-1.9, 0.42], [1.6, 0.42], [1.6, 1.45], [-1.9, 1.45]], z: 0.5 } : { box: [[-1, 0.37], [1, 0.37], [1, 1.02], [-1, 1.02]], z: 0.9 };

  const START = { x: 6.6, y: 1.2, curl: -10 }, AT = [DZ ? -6.5 : -3.6, 0, 0], NEAR = DZ ? 3.1 : 2.2; let ex, feel, MT = [0, 0, 0, 0], B0 = null, sent = null, G = null, newest = null, F = [0, 0, 0, 0], auto = null, tipWas = null, kept = null; const run = [0, 0], ring = []; let dust = null, rk = 0, shake = 0, curlWas = 0, way = 0;
  const C = { inB: 0, kg: 0, moving: 0, fast: 0, bursts: 0, push: 0, over: 0, short: 0, cut: 0, crossed: 0 }, yWas = new Float32Array(CAP), vWas = new Float32Array(CAP), air = new Uint8Array(CAP), airH = new Uint8Array(CAP), airK = new Int32Array(CAP), loc = new Float32Array(3 * CAP).fill(NaN);
  const axes = (P, a, yaw) => { const ca = Math.cos(a), sa = Math.sin(a), cy = Math.cos(yaw), sy = Math.sin(yaw); return { P, a, yaw, ex: [ca * cy, sa, -ca * sy], ey: [-sa * cy, ca, sa * sy], ez: [sy, 0, cy] }; };
  const heft = (S, P) => {
    const c = centreOfMass(ex, 0, [0, 0, 0]), hy = ex.rig.house[1], b = ex.rig.boom, sw = ex.q.swing * D2R, cs = Math.cos(sw), sn = Math.sin(sw); let Ix = 18e3, Iz = 23.4e3;
    for (const [m, x, y] of [[MASS.under, 0, MASS.underY - hy], [MASS.upper, MASS.upperX, MASS.upperY], [MASS.boom, (b[0] + S[0]) / 2, (b[1] + S[1]) / 2], [MASS.arm, (S[0] + P[0]) / 2, (S[1] + P[1]) / 2], [MASS.bucket, P[0], P[1] - 0.5]]) { const X = x * cs - c[0], Y = y + hy - c[1], Z = -x * sn - c[2]; Ix += m * (Y * Y + Z * Z); Iz += m * (X * X + Y * Y); }
    return [Ix, Iz];
  };
  const pose = () => {
    if (DZ) { const b = ex.blade(), cr = Math.cos(b.roll), sr = Math.sin(b.roll), B = axes(b.P, b.a, 0), y = B.ey, z = B.ez; return { ...B, ey: y.map((v, i) => v * cr + z[i] * sr), ez: z.map((v, i) => v * cr - y[i] * sr), roll: b.roll, curl: 0, foot: [0, 0, 0], q: { ...ex.q }, com: ex.com.slice(), kg: ex.kg, I: ex.I, o: [0, 0, 0], at: { x: ex.pos[0], z: ex.pos[2], h: ex.heading * D2R }, belt: ex.trackV.slice(), run: run.slice(), cut: [0, 0, 0], tip }; }
    const h = ex.heading, at = ex.pos.slice(); ex.heading = 0; ex.pos[0] = 0; ex.pos[2] = 0;
    const p = ex.bucketPose(), { S, P } = ex.pinsHouse(), b = ex.rig.boom, foot = ex.houseToWorld(b[0], b[1], 0);
    const B = { ...axes(p.P, -(p.curl + 90) * D2R, p.yaw), curl: p.curl, foot, q: { ...ex.q }, com: [...centreOfMass(ex, 0, [0, 0, 0])], kg: MASS.under + MASS.upper + MASS.boom + MASS.arm + MASS.bucket, I: heft(S, P) };
    ex.heading = h; ex.pos[0] = at[0]; ex.pos[2] = at[2]; B.o = [0, 0, 0]; B.at = { x: at[0], z: at[2], h: h * D2R }; B.belt = [ex.trackV[0], ex.trackV[1]]; B.run = run.slice(); B.shake = shake; B.cut = [0, 0, 0]; B.tip = tip; return B;
  };
  const lean = (B, M) => {
    const turn = (a, e, v) => { const c = Math.cos(a), s = Math.sin(a), k = (v[0] * e[0] + v[1] * e[1] + v[2] * e[2]) * (1 - c); return [v[0] * c + (e[1] * v[2] - e[2] * v[1]) * s + e[0] * k, v[1] * c + (e[2] * v[0] - e[0] * v[2]) * s + e[1] * k, v[2] * c + (e[0] * v[1] - e[1] * v[0]) * s + e[2] * k]; };
    const cr = Math.cos(M[2]), sr = Math.sin(M[2]), cp = Math.cos(M[1]), sp = Math.sin(M[1]), ch = Math.cos(B.at.h), sh = Math.sin(B.at.h), o = B.o;
    const v = (p) => { const y = p[1] * cr - p[2] * sr, X = p[0] * cp - y * sp, Z = p[1] * sr + p[2] * cr; return [X * ch + Z * sh, p[0] * sp + y * cp, Z * ch - X * sh]; };
    const P = v(turn(M[3], B.ez, B.P.map((x, i) => x - B.foot[i])).map((x, i) => x + B.foot[i]));
    return { ...B, P: [P[0] + B.at.x + o[0], P[1] + M[0], P[2] + B.at.z + o[2]], ex: v(turn(M[3], B.ez, B.ex)), ey: v(turn(M[3], B.ez, B.ey)), ez: v(B.ez), curl: B.curl + (M[1] + M[3]) / D2R };
  };
  const at = (B, x, y, z) => [0, 1, 2].map((i) => B.P[i] + x * B.ex[i] + y * B.ey[i] + z * B.ez[i]);

  // ---- the hollow of the bucket with its teeth: what goes through the ground, and which of its sides are open (no steel behind them)
  const zone = hull([...line, tip]), open = zone.map((p, k) => [p, zone[(k + 1) % zone.length]].some((q) => q[0] === tip[0] && q[1] === tip[1])), SHAPE = { zone, open, tip, half: W2, plate: PLATE, wide: DZ, teeth: DZ ? null : { z0: -W2 + 0.08, pitch: (2 * W2 - 0.16) / 3, half: 0.04 } };
  const quads = shell.map((s) => { let a = 0; s.q.forEach((p, i) => { const b = s.q[(i + 1) % s.q.length]; a += p[0] * b[1] - b[0] * p[1]; }); return { ...s, q: a > 0 ? s.q : s.q.slice().reverse() }; }), BOUND = Math.max(...quads.flatMap((s) => s.q.map((p) => Math.hypot(p[0] - cen[0], p[1] - cen[1], W2 + PLATE))));
  const off = (q, x, y) => { let sIn = -1e9, best = 1e9; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey), wx = x - a[0], wy = y - a[1]; sIn = Math.max(sIn, (wx * ey - wy * ex) / l); const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (l * l))); best = Math.min(best, Math.hypot(wx - ex * t, wy - ey * t)); } return sIn <= 0 ? sIn : best; };
  const inB = (B, x, y, z) => { const a = x - B.P[0], b = y - B.P[1], c = z - B.P[2]; return [a * B.ex[0] + b * B.ex[1] + c * B.ex[2], a * B.ey[0] + b * B.ey[1] + c * B.ey[2], a * B.ez[0] + b * B.ez[1] + c * B.ez[2]]; };
  // is there steel within a lump's radius of a place: the bucket, or the tracks
  const under = (x, y, z, g) => { const c = Math.cos(ex.heading * D2R), s = Math.sin(ex.heading * D2R), X = x - ex.pos[0], Z = z - ex.pos[2], a = X * c - Z * s, b = X * s + Z * c; return Math.abs(a) < (DZ ? 2.2 : 2.35) + g && Math.abs(b) < 1.5 + g && y - MT[0] < 1.05 + g; };
  const solid = (x, y, z) => { const [a, b, c] = inB(B0, x, y, z); if (Math.hypot(a - cen[0], b - cen[1], c) < BOUND + R) for (const s of quads) { const dz = Math.max(s.z0 - c, c - s.z1); if (dz < R && off(s.q, a, b) < 0.95 * R) return true; } return under(x, y, z, 0) && y - MT[0] < 0.9; };
  const keep = (x, y, z) => { const [a, b, c] = inB(B0, x, y, z); return (DZ ? a > -0.45 && a < 0.1 && b < 1.5 && Math.abs(c) < W2 + 0.12 : Math.hypot(a - cen[0], b - cen[1], c) < BOUND + 0.06) || (under(x, y, z, 0.02) && y > E.h(E.at(x, z)) + 0.12); };

  const crushed = (x, y, z) => { const [a, b, c] = inB(B0, x, y, z); if (Math.hypot(a - cen[0], b - cen[1], c) > BOUND) return false; for (const s of quads) if (c > s.z0 && c < s.z1 && off(s.q, a, b) < 0.008) return true; return false; };

  // ---- start over
  const fresh = () => {
    if (L.yard) L.yard.fresh();
    if (DZ) ex = L.ex = new Dozer(); else { ex = L.ex = new Excavator(rigFromGltf(gltf, rigJ, data)); const q = ex.ik(START.x, START.y - ex.rig.house[1], START.curl); if (!q.inRange) throw new Error('start out of reach');
    ex.q = { swing: 0, boom: q.boom, stick: q.stick, bucket: q.bucket }; ex.loadKg = () => C.kg; feel = armFeel(ex); } ex.pos[0] = AT[0]; ex.pos[2] = AT[2]; run.fill(0); MT = [0, 0, 0, 0]; F = [0, 0, 0, 0]; Object.assign(C, { inB: 0, kg: 0, moving: 0, fast: 0, bursts: 0, push: 0, over: 0, short: 0, cut: 0, crossed: 0 }); loc.fill(NaN); vWas.fill(0); air.fill(0); airH.fill(0); airK.fill(-99); E.air = E.stays && E.airholds ? airH : air; if (dust) dust.clear(); auto = null; sent = pose(); B0 = lean(sent, MT); tipWas = null; E.reset();
    others = kept && kept.machs || {}; if (kept && E.back(kept)) { const m = DZ ? others.dozer : others.digger || kept.mach; if (m) { Object.assign(ex.q, m.q); ex.pos[0] = m.x; ex.pos[2] = m.z; ex.heading = m.h; sent = pose(); B0 = lean(sent, MT); } } kept = null; L.books0 = E.books(); E.sets = DZ ? 15 : 0; E.heap = DZ ? 1.8 : 0.6;   // (a berm the blade has left lies still in a quarter of a second)
  };
  // what was dug stays dug: kept every few seconds and when you leave
  const KEEP = Q.get('manual') !== '1' || Q.get('save') === '1'; let keptVer = -1, others = {}; const store = async () => { if (!KEEP || !newest || keptVer === E.ver) return; keptVer = E.ver; await keepYard(E.yard, { ...E.keep(), machs: { ...others, [DZ ? 'dozer' : 'digger']: { q: { ...ex.q }, x: ex.pos[0], z: ex.pos[2], h: ex.heading } } }); };
  const engine = async () => {
    // (the blade keeps the stickiness it had when the owner approved how it pushes; the bucket's was raised since, so damp clay leaves some behind)
    const teeth = shell.filter((q) => q.kind === 'tooth');   // (stiff and sub, the dozer: at 0.15 a load a metre high shivers itself flat, its front at 27 degrees; at 0.07 it stands at 30 to 40, as a real one does, in fewer small steps)
    const g = await ballGpu({ cap: CAP, R, kg: KG, HZ, SUB: num('sub', DZ ? 20 : 24), every: num('every', DZ ? 10 : 8), stiff: num('stiff', DZ ? 0.07 : 0.15), mu: [0.7, 0.4, 0.75], bounce: num('bounce', 0.12), crush: num('crush', 1), grip: num('grip', 0.16), tracks: { ...TRK, belly: BELLY }, stand: DZ ? { x0: FT.x0, x1: FT.x1, z: MID } : null, low: Q.get('low') === '1', world: { near: 100, bucket: 100 }, nap: { wake: 0.16, push: 60, rest: num('rest', 0.09), after: 0.3 }, grid: [64, 16, 64], give: 1.65e7, floor: 1.2e6, yields: 2.2e4, roll: num('roll', 0.5), shut: true, soil: [...(DZ ? Array(5).fill(E.S) : E.T).flat(), ...Array(CODE + 1 - 5 * SOILS.length).fill(ROCK)].map((q) => { const w = KG / 1600 * q.loose * 9.81; return { mass: q.loose / 1600, mu: q.mu, grip: q.grip, steel: q.steel, glue: (q === ROCK ? q.glue : num('glue', q.glue)) * w, cling: num('cling', q.cling) * w, stick: num('stick', (DZ && E.wet === 1 && { topsoil: 0.2, clay: 0.8 }[q.name]) || q.stick) * w }; }),   // (soil by soil, at each step of dampness; the last is rock)
     
      pit: { hx: 1e3, hz: 1e3, y0: 0 }, land: { nx: E.n, nz: E.n, dx: E.dx, x0: E.x0, z0: E.x0 }, feelers, shape: { shell: shell.filter((q) => q.kind === 'shell').map((q) => q.q), hull: hull(line), tooth: teeth[0].q, teethZ: teeth.map((t) => [t.z0, t.z1]), zi: W2, zo: W2 + PLATE, cen: [cen[0], cen[1], 0], bound: BOUND } });
    if (!g) throw new Error('no graphics chip for it'); lap('engine'); return g;
  };
  const snap = (f) => { const r = ring[rk++ & 7]; r.set(f); return r; };
  const reset = async (again = false) => { E.same = DZ; E.rocky = Q.get('rocks') !== '0'; if (KEEP && !again) kept = await getYard(E.yard); else if (KEEP) await dropYard(E.yard); fresh(); if (G && G.wet !== E.wet) { G.end(); G = null; } if (!G) { G = L.G = await engine(); G.wet = E.wet; ring.length = 0; for (let i = 0; i < 8; i++) ring.push(new Float32Array(8 * CAP)); } G.empty([0, 0, 0, 0]); G.land(E.phys); for (let i = 0; i < 30; i++) await stepRaw({}); newest = { f: snap(E.f), B: sent, M: MT, live: E.live, at: E.k }; keptVer = E.ver; };

  // ---- what is in the bucket; did a lump go through its steel; is anything thrown up into the air
  const seg = (ax, ay, bx, by, cx, cy, dx, dy) => { const o = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px); return o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < 0 && o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < 0; };
  // (a lump that goes round the cutting edge, within 6 cm of it, has not gone through a plate)
  const middle = shell.filter((s) => s.kind === 'shell').map((s) => [[(s.q[0][0] + s.q[3][0]) / 2, (s.q[0][1] + s.q[3][1]) / 2], [(s.q[1][0] + s.q[2][0]) / 2, (s.q[1][1] + s.q[2][1]) / 2]]);
  const read = () => { const f = E.f; let k = 0, kg = 0, mv = 0, fast = 0, wl = 0; for (let i = 0; i < CAP; i++) { const j = 3 * i; if (!E.on[i]) { loc[j] = NaN; continue; } const a = 8 * i, sp = f[a + 3]; if (sp >= 0) mv++; const was = E.born[i] >= E.k - 2 ? f[a + 1] : yWas[i]; if (f[a + 1] - was > 0.045 && Math.hypot(f[a] - B0.P[0], f[a + 1] - B0.P[1], f[a + 2] - B0.P[2]) > NEAR) C.bursts++; yWas[i] = f[a + 1]; const vy = (f[a + 1] - was) * HZ, v0 = vWas[i], m = E.kgOf(i), J = E.born[i] < E.k - 2 && v0 < -1 && vy > v0 + 0.3 ? 0.5 * m * (v0 * v0 - Math.min(0, vy) ** 2) : 0, lands = () => { if (J && dust) dust.land(f[a], f[a + 1], f[a + 2], E.kind[i], J, E.T[E.lv(E.wl[i])][E.kind[i]].dust || 0); }; vWas[i] = E.born[i] < E.k - 2 ? vy : 0; air[i] = vWas[i] < -0.6 || (vWas[i] < -0.1 && f[a + 1] - E.h(E.at(f[a], f[a + 2])) > 0.6) ? 1 : 0; if (sp > fast) fast = sp;
      const q = inB(B0, f[a], f[a + 1], f[a + 2]); if (Math.hypot(q[0], q[1], q[2]) > NEAR) { lands(); loc[j] = NaN; continue; } if (held(...q)) { k++; kg += m; wl += E.wl[i]; if (!DZ) air[i] = 1; } else lands(); const ox = loc[j], oy = loc[j + 1], oz = loc[j + 2]; loc.set(q, j); if (ox === ox && E.born[i] < E.k - 2 && Math.abs(q[2]) < W2 && Math.abs(oz) < W2) for (const m of middle) if (seg(ox, oy, q[0], q[1], m[0][0], m[0][1], m[1][0], m[1][1])) { if (Math.hypot((ox + q[0]) / 2 - E2[0], (oy + q[1]) / 2 - E2[1]) < 0.06) break; C.crossed++; (C.where ||= []).push(`${auto && auto.ph} from ${ox.toFixed(2)},${oy.toFixed(2)},${oz.toFixed(2)} to ${q.map((v) => v.toFixed(2))} plate ${middle.indexOf(m)} of ${middle.length}, age ${E.k - E.born[i]}, speed ${sp.toFixed(1)}`); break; } }
    if (E.air === airH) for (let i = 0; i < CAP; i++) { if (!E.on[i]) { airH[i] = 0; continue; } if (air[i]) { airK[i] = E.k; airH[i] = 1; } else airH[i] = airK[i] >= E.birth[i] && E.k - airK[i] <= 3 ? 1 : 0; }   /* (mass: a lump stays "in the air" for 3 steps after it last was, so the fines the drawing lays under lumps that lie on something don't come and go with a lump that bounces or turns over: about 1,000 such flips a round, most in the curl. Chapter 2, 19 Dec; &airhold=0 the old way) */
    C.inB = E.load = k; if (k > 20) C.damp = wl / k; C.kg = kg; C.moving = mv; C.now = fast; C.fast = Math.max(C.fast, fast); };

  // ---- one step of 1/60 s: the levers, the arm (slowed by what it pushes on), the ground, the lumps
  const stepRaw = async (lv) => {
    const dt = 1 / HZ, was = [ex.pos[0], ex.pos[2], ex.heading]; if (DZ) { const t = E.at(ex.pos[0], ex.pos[2]), P = B0.P; ex.lean = MT; ex.wet = E.wet; ex.soil = SOILS[E.loose[t] > 0.05 ? E.main(t) : E.sort(t)].name; ex.floor = () => E.heightAt(P[0] + 0.1 * B0.ex[0], P[2] + 0.1 * B0.ex[2]); ex.step(dt, lv, F); } else ex.step(dt, lv, feel.slow(F)); if (Math.max(Math.abs(ex.pos[0]), Math.abs(ex.pos[2])) > 7.2 && Math.max(Math.abs(ex.pos[0]), Math.abs(ex.pos[2])) > Math.max(Math.abs(was[0]), Math.abs(was[1]))) { ex.pos[0] = was[0]; ex.pos[2] = was[1]; ex.heading = was[2]; ex.trackV[0] = ex.trackV[1] = 0; if (DZ) ex.go.fill(0); }
    if (!DZ) { const r = (ex.q.bucket - curlWas) / dt; curlWas = ex.q.bucket; if (Math.abs(r) > 12 && Math.sign(r) !== way) { if (way) shake = Math.min(1, shake + 0.35); way = Math.sign(r); } shake *= Math.exp(-dt / 0.9); }   // (rocking the bucket: each time it is thrown the other way, what sticks to the steel holds less, for about a second)
    run[0] += ex.trackV[0] * dt; run[1] += ex.trackV[1] * dt; const A = sent, B = pose(); sent = B; B0 = lean(B, MT); const T = at(B0, tip[0], tip[1], 0), v = tipWas ? T.map((q, i) => (q - tipWas[i]) / dt) : [0, 0, 0]; tipWas = T;
    const c = Math.cos(B.at.h), s = Math.sin(B.at.h), ms = []; const hw = MID - FT.z0 - 0.02; for (let x = FT.x0; x <= FT.x1; x += 0.9 * E.dx) for (const e of [-MID, MID]) for (let z = e - hw; z <= e + hw; z += 0.9 * E.dx) ms.push([B.at.x + x * c + z * s, B.at.z - x * s + z * c, MT[0] + x * Math.sin(MT[1]) - z * Math.sin(MT[2]), ...((w) => [B.at.x + x * c + w * s, B.at.z - x * s + w * c])(e + (z > e ? hw + 0.14 : -hw - 0.14))]); E.tracks(ms, Math.abs(ex.trackV[0]) + Math.abs(ex.trackV[1]) > 0.05, B.at.h);
    const t0 = performance.now(), f = E.step(B0, v, SHAPE, dt, { solid, keep, crushed, inside: (x, y, z) => { if (solid(x, y, z)) return true; const [a, b, c] = inB(B0, x, y, z); return Math.abs(c) <= W2 + PLATE && inCav(a, b); }, under: (x, y, z) => under(x, y, z, 0.1), mach: [B.at.x, B.at.z] }); C.cut = Math.hypot(...f); B.cut = f; if (E.rocks) { for (const [r, o] of E.rocks.news.splice(0)) G.rock(r, o); B.rocks = E.rocks.slots; } if (E.nr) G.edit(E.rows, E.nr); G.land(E.phys); C.cpu = (C.cpu || 0) * 0.95 + (performance.now() - t0) * 0.05; const k = E.k; L.steps = k;
    const r = await G.step(A, B); E.merge(r, k); MT = r.M; C.over += r.full[0] + r.full[1]; C.short += r.short; for (let i = 0; i < 4; i++) F[i] += (r.F[i] - F[i]) * 0.3; C.push = Math.hypot(F[0], F[1], F[2]); read(); if (dust) { const ch = Math.cos(B.at.h), sh = Math.sin(B.at.h); for (const [q, z] of [[0, -MID], [1, MID]]) { const v = ex.trackV[q], x = v > 0 ? FT.x0 : FT.x1, X = B.at.x + x * ch + z * sh, Z = B.at.z - x * sh + z * ch, o = E.at(X, Z), k = E.loose[o] > 0.05 ? E.main(o) : E.sort(o); dust.track(q, dt, X, E.h(o), Z, Math.abs(v), k, E.T[E.lv(E.shows(o))][k].dust || 0); } dust.step(dt); }
    return newest = { f: snap(E.f), B, M: r.M, at: E.k };
  };

  // ---- it works by itself: dig, curl, lift, swing, tip out on a heap, back; each pass deeper
  const reach = (x, y, curl, sw) => {
    const q = ex.ik(x, y - ex.rig.house[1], curl, undefined, sw), k = (a, b, g) => { const v = Math.max(-1, Math.min(1, (b - a) * g)); return Math.abs(v) < 0.02 ? 0 : v; };
    return { lv: { boom: k(ex.q.boom, q.boom, 0.12), stick: k(ex.q.stick, q.stick, 0.12), bucket: k(ex.q.bucket, q.bucket, 0.1), swing: k(ex.q.swing, sw, 0.035) }, far: Math.abs(q.boom - ex.q.boom) + Math.abs(q.stick - ex.q.stick) + Math.abs(q.bucket - ex.q.bucket) + Math.abs(sw - ex.q.swing), ok: q.inRange };
  };
  // (how far the bucket is curled when its mouth is level: any less and the load pours over the teeth all the way to the heap)
  const LEVEL = num('level', Math.round(90 + Math.atan2(mu[1], mu[0]) / D2R)), BACK = LEVEL + num('back', 8), D = 1 / HZ, work = (o = {}) => { auto = { ph: 'over', t: 0, loads: 0, want: DZ ? 3 : 4, deep: DZ ? 0.15 : 0.42, far: 10, side: 78, ...o }; };
  // (the dozer by itself: cut to a depth, push so far, lift, back up; the next pass in the same slot)
  const dozeLevers = () => {
    const a = auto, to = (n) => { a.ph = n; a.t = 0; }, e = ex.edgeY(), k = (y) => { const d = y - e; return Math.abs(d) < 0.012 ? 0 : Math.max(-1, Math.min(1, 6 * d)); }, far = (ex.pos[0] - a.x0) * Math.cos(ex.heading * D2R) - (ex.pos[2] - a.z0) * Math.sin(ex.heading * D2R); a.t += D;
    if (a.ph === 'over') { const c = Math.cos(ex.heading * D2R), s = -Math.sin(ex.heading * D2R), room = (d) => Math.min(...[[ex.pos[0], c * d], [ex.pos[2], s * d]].map(([p, v]) => (Math.abs(v) < 1e-3 ? 99 : ((v > 0 ? 7 : -7) - p) / v)));   // (too near the end of the yard: back up first)
      if (room(1) < a.far && room(-1) > 0.3 && a.t < 20) return { left: -1, right: -1, blade: k(0.5) }; a.far = Math.min(a.far, room(1)); a.x0 = ex.pos[0]; a.z0 = ex.pos[2]; to('push'); }
    if (a.ph === 'push') { if (far > a.far || a.t > 40 || (a.t > 4 && Math.abs(ex.go[0]) < 0.03)) { a.got = C.kg; to('up'); } return { left: 1, right: 1, blade: k(-a.deep * (a.loads + 1)) }; }
    if (a.ph === 'up') { if (e > 0.45 || a.t > 4) to('back'); return { left: a.t < 0.8 ? 0.4 : 0, right: a.t < 0.8 ? 0.4 : 0, blade: 1 }; }
    if (a.ph === 'back') { if (far < 0.05 || a.t > 25) { a.loads++; to(a.loads >= a.want ? 'done' : 'push'); } return { left: -1, right: -1, blade: k(0.5) }; }
    return {};
  };
  const autoLevers = () => { if (DZ) return dozeLevers();
    const a = auto, to = (n) => { a.ph = n; a.t = 0; }; a.t += D; const sw0 = [0, -13, 13, 0, -13, 13][a.loads % 6], deep = a.deep * (a.loads % 6 > 2 ? 1.75 : 1), px = (u) => 7.1 - 2.5 * u;
    if (a.ph === 'over') { const r = reach(7.1, 0.35, 8, sw0); if ((r.far < 4 && a.t > 0.5) || a.t > 9) to('down'); return r.lv; }
    if (a.ph === 'down') { const y = 0.3 - 0.7 * a.t, r = reach(7.1, Math.max(-deep, y), 12, sw0); if (y < -deep - 0.15 || a.t > 5) to('drag'); return r.lv; }
    if (a.ph === 'drag') { const u = Math.min(1, a.t / 2.6); if (u >= 1) to('curl'); return reach(px(u), -deep, 12 + 33 * u, sw0).lv; }
    if (a.ph === 'curl') {   // (turned about its pin, curled shut inside the pile, then up through it; the pin stays high enough that the belly clears the hole's floor)
      const u = Math.min(1, a.t / 2.8), w = Math.max(0, (u - 0.2) / 0.8), c = 45 + (LEVEL - 45) * Math.min(1, u * 1.25), t = -(c + 90) * D2R; if ((B0.curl > LEVEL - 4 && u >= 1) || a.t > 7) to('lift');
      return reach(5.68 - 0.3 * u + 1.525 * Math.cos(t), -deep + 1.1 + 1.525 * Math.sin(t) + 0.5 * w * w, c, sw0).lv; }
    if (a.ph === 'lift') { if (B0.P[1] > 2.2 || a.t > 5) { a.got = C.kg; to('swing'); } return { boom: 0.8, bucket: Math.max(0, Math.min(1, (BACK - B0.curl) * 0.15)) }; }   // (carried curled back a little past level, as an operator does)
    if (a.ph === 'swing') { const r = reach(Math.abs(ex.q.swing - a.side) > 22 ? 4.7 : 5.6, 2.6, BACK, a.side);   // (carried close in, reached out at the end)
      r.lv.bucket = Math.max(-0.3, Math.min(1, (BACK - B0.curl) * 0.15));
      if (E.stays) { const d = a.side - ex.q.swing; r.lv.swing = Math.sign(d) * Math.min(1, a.t / 1.2, Math.sqrt(2 * 22 * Math.abs(d)) / ex.swingMax);   /* (mass: eased in over a second and braked gently all the way in, 22 deg/s^2, as an operator carries a full bucket: a hard start and stop slops the heap over the sides) */
        if ((Math.abs(d) < 3 && Math.abs(ex.swingRate) < 5 && a.t > 2) || a.t > 14) to('tip'); return r.lv; }
      if ((Math.abs(ex.q.swing - a.side) < 3 && a.t > 2) || a.t > 12) to('tip'); return r.lv; }
    if (a.ph === 'tip') { if (!E.stays) { if ((B0.curl < -35 && a.t > 2.5) || a.t > 6) { a.loads++; to('back'); } return { bucket: B0.curl > -40 ? -0.8 : 0 }; }
      /* (mass: once the stream has all but stopped, a few quick knocks of the bucket over the pile, as an operator does with damp dirt
         that clings, then swing back empty rather than flinging what is left round the pile) */
      if (!a.w) a.w = [];
      a.w.push(C.kg); const flow = a.w.length > 30 ? a.w[a.w.length - 31] - C.kg : 1e9;   // (kg out in the last half second)
      if (a.shake == null && B0.curl < -35 && a.t > 2.5 && (flow < 6 || C.kg < 25)) a.shake = a.t;
      if (a.shake != null) { const u = a.t - a.shake; if (u > 1.6 || C.kg < 10 || a.t > 10) { a.w = null; a.shake = null; a.loads++; to('back'); } return { bucket: Math.floor(u / 0.2) % 2 ? -1 : 1 }; }
      if (a.t > 9) { a.w = null; a.loads++; to('back'); } return { bucket: B0.curl > -40 ? -0.8 : 0 }; }
    if (a.ph === 'back') { if (E.stays && B0.curl < LEVEL - 10 && a.t < 2.5) return { bucket: 1, boom: 0.15 };   /* (mass: curls the bucket shut over the pile before swinging back, so the damp dirt still clinging rides back to the dig instead of dropping in a trail) */
      const r = reach(7.1, 1.2, 8, sw0); if (r.far < 8 || a.t > 12) to(a.loads >= a.want ? 'done' : 'over'); return r.lv; }
    return {};
  };

  // ---- drawing
  const canvas = $('c'), ren = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: Q.get('low') === '1' ? 'low-power' : 'high-performance', preserveDrawingBuffer: true }); let crisp = Math.min(1.5, devicePixelRatio || 1); ren.setPixelRatio(crisp); ren.shadowMap.enabled = true; ren.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 500), orb = new OrbitControls(cam, canvas); orb.maxPolarAngle = 1.5; orb.maxDistance = 45; orb.minDistance = 1.5;
  scene.add(new THREE.HemisphereLight(0xdfeaf5, 0x7a6a5a, 0.8)); const sun = new THREE.DirectionalLight(0xfff1dd, 3.1); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 60 }); sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0005; scene.add(sun, sun.target);
  scene.environmentIntensity = 0.62; const yard = await yardScene(scene, ren, { half: E.half, sun: { x: 10, z: 13 }, fine: !/intel/i.test(chipName(ren)), snowy: E.yard === 'snow' });
  const mix = { value: 1 }, rigM = DZ ? await drawDozer(glb, rigJ) : await makeMachine(glb, rigJ, new Excavator(rigFromGltf(gltf, rigJ, data))); scene.add(rigM.root); let steel = null, mud = 0, mudK = 0; if (!DZ) rigM.root.traverse((n) => { if (n.name === 'EX_BucketPivot_mesh') steel = n; }); const paint = steel && smear(THREE, steel, { cen, W2 });
  lap('models'); await reset(); lap('ground'); const slow = Q.get('slow') === '1' || !/nvidia|amd|apple/i.test(G.name); L.slow = slow;   /* (&slow=1: as on a slow graphics chip, for tests) */ E.most = slow ? 2500 : 6000; E.biting = num('bite', 1) > 0; const look = L.look = groundLook(THREE, scene, E, { fine: !slow, cap: CAP, mix, mouth: DZ || Q.get('fines') === '0' ? null : { E1, mu, out: nOut, ml, W2, inCav }, teeth: SHAPE.teeth, blend: Q.get('blend') !== '0', surf: Q.get('surf') !== '0' }); L.slabs = E.stays && E.blocky ? slabDraw(scene, E, look.ready) : null;   /* (mass: cave-ins come down as a few solid blocks, slabs.js. Chapter 3, 19 Dec) */ if (look.surfObj) look.surfObj.noBody = Q.get('body') !== '1'; look.skirt(Q.get('skirt') === '1'); look.crust = Q.get('crust') !== '0';   /* (the pile's foot drawn the 19 Dec way only with &skirt=1: parked after 5 tries, judge grades 6, 5.5, 5, waiting on the owner) */   /* (Stage B's soil body is off unless &body=1: parked 18 Dec, best judge grade 6 of 10, waiting on the owner) */ const stones = L.stones = rockLook(scene, E, { fine: !slow }); dust = L.dust = Q.get('dust') === '0' ? null : groundDust(THREE, scene, ren, cam, { slow, hues: DRY }); if (slow) { crisp = Math.min(1, crisp); ren.setPixelRatio(crisp); } await look.ready;
  const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (canvas._w !== w || canvas._h !== h) { canvas._w = w; canvas._h = h; ren.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); } };
  let seen = [0, 0]; const frame = (x, y, z, cx, cy, cz) => { orb.target.set(x, y, z); cam.position.set(cx, cy, cz); orb.update(); };
  // (mass: ground that drops is drawn dropping at once only within 1 m of the bucket; further out it eases, or pits blink in. Each picture of the lumps
  // carries the step it was taken at, so a lump made since is not drawn where the lump that had its place in the list was)
  const draw = (m0 = null, m1 = null, t = 1) => {
    size(); if (!m1) m0 = m1 = newest; { const P = m1.B.P; let steel = [P[0], P[2], DZ ? 2.6 : P[1] < 2.4 ? (E.stays ? 1.0 : 1.7) : 0]; if (E.stays && E.eases && !DZ && steel[2]) { const T = at(m1.B, tip[0], tip[1], 0), l = Math.hypot(T[0] - P[0], T[2] - P[2]) / 2; steel = [(P[0] + T[0]) / 2, (P[2] + T[2]) / 2, Math.max(0.45, Math.hypot(l, W2) + 0.12)]; } look.ground(steel); look.follow(steel, m0.at + (m1.at - m0.at) * t); }   /* (mass: the ground eases on the step the picture shows, and ground the steel cut shows when the drawn bucket gets there, not up to 2 steps before it. Chapter 2, 19 Dec; &pic=0 the old way) */ look.choose(); look.put('a', m0.f, m0.at); look.put('b', m1.f, m1.at); mix.value = t; stones(m0.f, m1.f, t); const a = m0.B, b = m1.B, lp = (x, y) => x.map((v, i) => v + (y[i] - v) * t), mx = (x, y) => { const r = {}; for (const k in y) r[k] = typeof y[k] === 'number' ? x[k] + (y[k] - x[k]) * t : y[k]; return r; };   // (mass: the ground drops at once only where the bucket's steel is, a circle round its middle as wide as it; the heap beside it and the block ahead of the teeth follow over a third of a second. The 1 m circle round the pin dropped them at once: a black crack opened along a block as it let go, and a heap's long shadow blinked on and off. Chapter 2, 19 Dec. The old way with &ease=0)
    const MM = lp(m0.M, m1.M), j = mx(a.q, b.q), w = mx(a.at, b.at); j.boom += MM[3] / D2R; rigM.pose(j, MM, w, lp(a.run, b.run)); if (paint) { if (C.kg > 150) { const k = E.kindAt(-0.2), S = E.S[k], to = Math.min(0.72, 0.2 * S.stick); mud += (to - mud) * (to > mud ? 0.02 : 0.004); mudK = k; } if (C.kg < 1 && E.k < 40) mud = 0; paint(mud, mudK, C.damp ?? E.deep); } if (look.load) { const p = lean(a, m0.M), q = lean(b, m1.M); look.load(m1.f, q, ['ex', 'ey', 'ez', 'P'].map((k) => lp(p[k], q[k])), m1.at); } const dx = w.x - seen[0], dz = w.z - seen[1]; if (dx || dz) { for (const v of [orb.target, cam.position]) { v.x += dx; v.z += dz; } seen = [w.x, w.z]; }
    const s = [w.x + 3.6 * Math.cos(w.h), w.z - 3.6 * Math.sin(w.h)]; yard.near((x, z) => { const o = E.at(x * 0.985, z * 0.985); return Math.max(E.loose[o], E.cover[o]); }, w, DZ ? [-3.4, 3.1, 1.75] : [-2.3, 2.3, 1.6]); sun.target.position.set(s[0], 0, s[1]); sun.position.set(s[0] + 10, 17, s[1] + 13); if (L.slabs) L.slabs.draw(m0 === m1 ? 1 : t); if (look.surf) look.surf(ren, cam); ren.render(scene, cam);
  };
  const big = (n) => Math.round(n).toLocaleString('en-CA'), tell = () => { $('info').textContent = `${DZ ? 'In front of the blade' : 'In the bucket'}: ${big(C.kg)} kg\nDug out so far: ${E.dug().toFixed(2)} cubic metres\nLoose lumps moving: ${big(C.moving)}`; };
  Object.assign(L, { SOILS, E2, E1, held, line, ren, scene, sun, cam, E, C, KG, R, SHAPE, store, step: (lv = {}) => stepRaw(lv).then(() => C), draw, reset, tell, work, frame, pose: () => B0, lean: () => MT, tip: () => at(B0, tip[0], tip[1], 0), auto: () => auto, autoStep: () => stepRaw(autoLevers()).then(() => auto.ph), feel: () => feel, reach, rigM, yard, look: look });
  seen = [ex.pos[0], ex.pos[2]]; if (DZ) frame(ex.pos[0] + 2.2, 0.4, ex.pos[2], ex.pos[0] + 8.4, 4, ex.pos[2] + 7.4); else frame(1.4, 0.1, -0.6, 8.4, 4.6, 8.8); draw(); tell(); lap('first picture'); L.ready = true; if (Q.get('manual') === '1') { $('keys').style.display = $('bar').style.display = $('stages').style.display = $('wet').style.display = 'none'; return; }

  // ---- played by hand: up to two steps on their way at once, the picture about a step and a half behind, gliding between two moments
  const ctl = new Controls(); let odd = false, slowmo = false, last = performance.now(), acc = 0, busy = 0, seq = [], view = 0, gen = 0, filling = false, drawn = 0, fine = { t: performance.now() + 1000, n: 0 };
  const again = async (wipe = true) => { if (filling) return; filling = true; gen++; auto = null; while (busy) await new Promise((r) => setTimeout(r, 4)); await reset(wipe); seq = []; acc = 0; filling = false; };
  setInterval(() => { if (!filling && !document.hidden) store(); }, 4000); addEventListener('pagehide', () => { if (!filling) store(); }); document.addEventListener('visibilitychange', () => { if (document.hidden && !filling) store(); });
  const keys = () => { if (DZ) ctl.drive = true; $('keys').innerHTML = matchMedia('(pointer: coarse)').matches ? `<b>Watch it work</b> ${DZ ? 'pushes' : 'digs'} by itself. Drag to look around. Working it by hand needs a keyboard for now.` : DZ ? '<b>W / S</b> forward / back &nbsp; <b>A / D</b> turn &nbsp; <b>I / K</b> blade down / up &nbsp; <b>J / L</b> tilt the blade &nbsp; <b>T</b> fast or slow &nbsp; <b>R</b> start over &nbsp; <b>Mouse</b> look around' : ctl.drive ? '<b>Driving.</b> <b>W / S</b> forward / back &nbsp; <b>A / D</b> turn &nbsp; <b>T</b> fast or slow &nbsp; <b>Tab</b> back to digging' : '<b>W / S</b> arm out / in &nbsp; <b>A / D</b> swing &nbsp; <b>I / K</b> boom down / up &nbsp; <b>J / L</b> curl in / out &nbsp; <b>Tab</b> drive &nbsp; <b>R</b> start over &nbsp; <b>Mouse</b> look around'; $('bDrive').classList.toggle('on', ctl.drive); }; keys();
  $('bAuto').onclick = () => { if (auto && auto.ph !== 'done') auto = null; else work(); }; $('bReset').onclick = () => again(); $('bSlow').onclick = () => { slowmo = !slowmo; $('bSlow').classList.toggle('on', slowmo); }; $('bDrive').onclick = () => ctl.toggleDrive(); if (DZ) $('bDrive').style.display = 'none';
  // the other machine: the same yard, the hole as you left it
  $('bMach').textContent = DZ ? 'Excavator' : 'Dozer'; $('bMach').onclick = async () => { if (filling) return; filling = true; gen++; while (busy) await new Promise((r) => setTimeout(r, 4)); keptVer = -1; await store(); const q = new URLSearchParams(location.search); if (DZ) q.delete('mach'); else q.set('mach', 'dozer'); q.set('yard', E.yard); q.set('wet', WET[E.wet]); location.search = q; };
  const yards = Object.entries(YARDS).map(([k, y]) => { const b = document.createElement('button'); b.textContent = y.name; b.classList.toggle('on', E.yard === k); b.onclick = async () => { if (filling || E.yard === k) return; await store(); E.yard = k; for (const [q, o] of yards) o.classList.toggle('on', q === k); await again(false); }; $('stages').append(b); return [k, b]; });
  // dry, damp or wet: the hole stays as it is, the ground in it changes
  const wets = WET.map((w, k) => { const b = document.createElement('button'); b.textContent = w[0].toUpperCase() + w.slice(1); b.classList.toggle('on', E.wet === k); b.onclick = async () => { if (filling || E.wet === k) return; await store(); E.wet = k; for (const [q, o] of wets) o.classList.toggle('on', q === k); await again(false); }; $('wet').append(b); return [k, b]; });
  for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => b.blur());
  const loop = (now) => {
    requestAnimationFrame(loop); if (now - last < 11) return;   // (a fast screen asks for 240 pictures a second: that only makes heat)
    const dt = Math.min(0.05, (now - last) / 1000); last = now; let lv = ctl.update(dt); if (DZ) lv = { left: lv.left, right: lv.right, blade: -(ctl.raw.RY || 0) * ctl.slow, tilt: (ctl.raw.RX || 0) * ctl.slow };
    for (const e of ctl.events.splice(0)) { if (e === 'KeyR') again(); else if (e === 'mode') keys(); else if (e === 'travel') ex.setTravel(); } if (ctl.active()) auto = null; $('bAuto').classList.toggle('on', !!(auto && auto.ph !== 'done'));
    if (filling || L.error) return; const sp = slowmo ? 0.25 : 1; if (!seq.length) { seq.push({ ...newest, k: 0 }); view = 0; } acc = Math.min(acc + dt * sp, 4 / HZ);
    const pump = () => { while (!filling && acc >= 1 / HZ && busy < 2) { acc -= 1 / HZ; busy++; const me = gen; stepRaw(auto && auto.ph !== 'done' ? autoLevers() : lv).then((m) => { busy--; if (me !== gen) return; seq.push({ ...m, k: seq[seq.length - 1].k + 1 }); if (seq.length > 6) seq.shift(); pump(); }, (e) => { L.error = String(e && e.stack || e); $('info').textContent = 'error: ' + L.error; }); } }; pump();
    const top = seq[seq.length - 1].k; view += dt * sp * HZ; view += (top - 1.2 - view) * 0.05; view = Math.max(seq[0].k, Math.min(top, view)); while (seq.length > 2 && seq[1].k <= view) seq.shift(); orb.update(); const behind = acc >= 1 / HZ; if (behind && now - drawn < (slow ? 31 : 20)) return; drawn = now;
    ren.shadowMap.autoUpdate = (E.stays && E.shadowsEach) || !(slow && behind) || (odd = !odd); if (!ren.shadowMap.autoUpdate) L.stale = (L.stale || 0) + 1;   // (falling behind on the slow chip: 30 pictures a second, the shadows new in every other one; mass: new in every picture, as drawn every other one the arm's and bucket's shadows lagged the steel in steps. Chapter 2, 19 Dec; &shadoweach=0 the old way)
    fine.n++; if (now - fine.t > 1500) { const s = (now - fine.t) / 1000, fps = fine.n / s, sp1 = ((L.steps || 0) - fine.k) / s / HZ / sp; if ((fps < 38 || sp1 < 0.95) && fine.k !== undefined && crisp > 0.8 && document.hasFocus()) { crisp = Math.max(0.8, crisp * 0.85); ren.setPixelRatio(crisp); canvas._w = 0; } L.crisp = crisp; fine = { t: now, n: 0, k: L.steps }; }
    if (seq.length > 1) draw(seq[0], seq[1], Math.max(0, Math.min(1, view - seq[0].k))); else draw(seq[0], seq[0], 0); L.frames = (L.frames || 0) + 1; tell();
  };
  requestAnimationFrame(loop);
}
