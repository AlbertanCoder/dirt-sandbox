// The grain lab (lab/grains.html): one bucket of dirt dumped (or with ?truck=1 a rock truck's load tipped) as dry,
// damp or wet grains (js/grains.js), to prove the
// real physics looks right and runs on a phone before it goes into the game. Drag to turn the view, pinch or wheel
// to zoom. window.lab drives it from the tests.
import * as THREE from 'three';
import { Grains, makeBucket, dumpPose, loadBucket, TruckBox, loadTruck, TUNE, MOIST, TRUCK, ShellBucket, CARRY_SHELL, DUMP_SHELL } from './grains.js?b=c63dfc67bd';
import { groundBlock, holdGround } from './soilblock.js?b=c63dfc67bd';
import { Soil2D, digDrag } from './soil2d.js?b=c63dfc67bd';
import { bucketProfile } from './dirt.js?b=c63dfc67bd';
import { GRAINTIP } from './graintip.js?b=c63dfc67bd';
import { makeRestSkin } from './grainlook.js?b=c63dfc67bd';
import { dirtSurface, loadSoils } from './dirtlook.js?b=c63dfc67bd';
import { makeDust } from './smoke.js?b=c63dfc67bd';
import { gpuDevice, GpuGrains, GPU_TUNE } from './grainsgpu.js?b=c63dfc67bd';
if (new URLSearchParams(location.search).has('ease')) GPU_TUNE.ease = new URLSearchParams(location.search).get('ease');
for (const [k, q] of [['mu', 'gmu'], ['relax', 'relax'], ['iters', 'giters'], ['sub', 'gsub'], ['onePass', 'onepass'], ['dbg', 'dbg'], ['sleepK', 'sleepk'], ['pmu', 'pmu'], ['muAll', 'muall'], ['sep', 'sep']]) if (new URLSearchParams(location.search).has(q)) GPU_TUNE[k] = +new URLSearchParams(location.search).get(q);

const Q = new URLSearchParams(location.search);
// (test knob: ?set=damp.rest:1.5,wet.mu:0.6 sets a moisture's numbers)
for (const kv of (Q.get('set') || '').split(',').filter(Boolean)) { const [a, v] = kv.split(':'), [m, f] = a.split('.'); if (MOIST[m]) MOIST[m][f] = +v; }
const PHONE = matchMedia('(pointer: coarse)').matches;
// the graphics chip when the device has one (finer grains); ?cpu=1 or ?sync=1 (the tests): the core version
const DEV = Q.has('cpu') || Q.has('sync') ? null : await gpuDevice();
const DIG = Q.get('dig') === '1';   // ?dig=1: the bucket digs a bonded block of ground (Run 5 step 3) instead of dumping
const TRUCKM = !DIG && Q.get('truck') === '1'; if (Q.has('sscale')) TUNE.scale = +Q.get('sscale');   // a rock truck's box tipped instead of the bucket
const R = +(Q.get('r') || (DIG ? (PHONE ? 0.06 : 0.045) : TRUCKM ? (DEV ? 0.06 : 0.09) : DEV ? 0.028 : 0.045));
const renderer = new THREE.WebGLRenderer({ antialias: !PHONE });
renderer.setPixelRatio(Math.min(devicePixelRatio, PHONE ? 2 : 1.5));
renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xb9c9d6); scene.fog = new THREE.Fog(0xb9c9d6, 25, 70);
const cam = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 200);
scene.add(new THREE.HemisphereLight(0xdfe9f2, 0x6b5a45, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); sun.position.set(-4, 9, 5); sun.castShadow = true;
sun.shadow.mapSize.set(PHONE ? 1024 : 2048, PHONE ? 1024 : 2048); Object.assign(sun.shadow.camera, TRUCKM ? { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 } : { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 25 }); sun.shadow.bias = -0.0005;
scene.add(sun);
// the ground and the dirt at rest wear the game's dirt look (js/dirtlook.js: photo-scanned soil); ?skin=0: grains only
const soil = loadSoils(THREE, '../assets/soil/', 8, PHONE);
const BLOCK = { x0: 1.0, x1: 4.9, y0: 0, y1: +(Q.get('gh') || 0.7), zh: 0 };   // (dig: the undug ground's block; zh set from the bucket)
const yardGeo = (zh, inset = 0.1) => {   // dig: the yard at the block's top, open over the block (the block's grains are the ground there)
  const sh = new THREE.Shape([[-30, -30], [30, -30], [30, 30], [-30, 30]].map(([x, y]) => new THREE.Vector2(x, y)));
  sh.holes.push(new THREE.Path([[BLOCK.x0 + inset, -zh], [BLOCK.x0 + inset, zh], [BLOCK.x1 - inset, zh], [BLOCK.x1 - inset, -zh]].map(([x, y]) => new THREE.Vector2(x, y))));
  const geo = new THREE.ShapeGeometry(sh), a = new Float32Array(geo.attributes.position.count * 3);
  for (let k = 0; k < a.length; k += 3) { a[k + 1] = 1; a[k + 2] = 1; } geo.setAttribute('aDirt', new THREE.BufferAttribute(a, 3)); return geo;
};
const groundGeo = DIG ? yardGeo(1.0) : new THREE.PlaneGeometry(60, 60); if (!DIG) groundGeo.setAttribute('aDirt', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1]), 3));
const groundMat = new THREE.MeshStandardMaterial({ color: 0x9c8a6c, roughness: 1 }); dirtSurface(THREE, groundMat, { soil });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; if (DIG) ground.position.y = BLOCK.y1 - 0.02; scene.add(ground);
if (DIG) { const pit = new THREE.Mesh(new THREE.BoxGeometry(BLOCK.x1 - BLOCK.x0 + 0.1, BLOCK.y1, 2 * 1.05), new THREE.MeshStandardMaterial({ color: 0x3a2f22, roughness: 1, side: THREE.BackSide })); pit.position.set((BLOCK.x0 + BLOCK.x1) / 2, BLOCK.y1 / 2 - 0.03, 0); pit.receiveShadow = true; scene.add(pit); }   // (dig: the pit's walls and floor under the yard, dark: through the gap at the hole's edge the sky showed)
// (dig: the undug ground and what has come to rest on it are drawn as one dirt surface too, finer, with its cracks)
const skin = Q.get('skin') === '0' ? null : DIG ? makeRestSkin(THREE, scene, { soil, D: PHONE ? 0.05 : 0.03, x0: -1, z0: -1.7, size: [6.6, 3.4], every: 2 }) : makeRestSkin(THREE, scene, { soil, D: PHONE ? 0.08 : 0.05, x0: -9, z0: -6, size: [14, 12] });
const YARD = [0.612, 0.541, 0.424], MASSK = +(Q.get('mass') || 2.1), LOOSEK = +(Q.get('loose') || 1.45);   // (dig: the untouched top's colour, the yard's; how big a grain still bonded into a chunk is drawn, so a chunk reads as one torn mass)

// what each moisture looks like (research: wet about half as bright as dry, damp nearly as dark as wet; wet shines a little)
const LOOK = {   // (colours: real clips' medians, research/run4_real_tips.md: dry #98755A, damp clods #5E5137, wet #6C5D4E-#463729; a
  // median has the shadow between lumps in it, and the lumps here shade their own hollows)
  dry: { col: [0.56, 0.45, 0.32], rough: 1, var: 0.16, lump: 0.02 },
  damp: { col: [0.37, 0.31, 0.21], rough: 0.95, var: 0.2, lump: 0.06 },
  wet: { col: [0.30, 0.245, 0.19], rough: 0.55, var: 0.12, lump: 0.07 },
};

const BOX = Q.get('box') === '1';
const g = new Grains(DIG ? 14000 : DEV ? 16000 : PHONE ? 3000 : 6000), bk = DIG ? Object.assign(new ShellBucket(bucketProfile((await (await fetch('../assets/game_data_v6.json')).json()).bucket_interior), { teeth: true }),   // (the game's own bucket: the plain default shape heaved the whole block and threw it, 3.3x the steel)
   { pos: [0, 3, 0], carry: CARRY_SHELL, end: DUMP_SHELL }) : TRUCKM ? new TruckBox() : makeBucket(BOX);
if (DIG) { BLOCK.zh = bk.W / 2 + 0.35; ground.geometry.dispose(); ground.geometry = yardGeo(BLOCK.zh - 0.07 - 1.5 * R, 0.07 + 1.5 * R); }   // (the yard's hole inside the block's rim, where the drawn top dips away: no dark slit beside it)
// the bucket drawn: the game's shape (its curved back as a 5 cm shell, side plates cut to its outline, teeth at the lip),
// one group turned about the pin; the old box as plates
const steel = new THREE.MeshStandardMaterial({ color: 0xd2a72a, roughness: 0.55, metalness: 0.3, side: THREE.DoubleSide }); if (Q.has('ghost')) { steel.transparent = true; steel.opacity = 0.15; steel.depthWrite = false; }   // (?ghost=1: see-through steel, to look at the load inside)
const bucketGroup = new THREE.Group(); scene.add(bucketGroup);
let plates = [];
if (BOX || TRUCKM) {
  plates = bk.panels().map((p) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.03), steel); m.castShadow = m.receiveShadow = true; scene.add(m); m.userData.p = p; return m; });
} else {
  const pr = bk.prof, W = bk.W;
  const shell = new THREE.Shape(pr.outer.map(([x, y]) => new THREE.Vector2(x, y)).concat(pr.inner.slice().reverse().map(([x, y]) => new THREE.Vector2(x, y))));
  const back = new THREE.Mesh(new THREE.ExtrudeGeometry(shell, { depth: W, bevelEnabled: false }), steel); back.position.z = -W / 2;
  const sideShape = new THREE.Shape(pr.outer.concat(pr.teeth.slice(1, 2)).map(([x, y]) => new THREE.Vector2(x, y)));
  const sideGeo = new THREE.ExtrudeGeometry(sideShape, { depth: 0.03, bevelEnabled: false });
  const sA = new THREE.Mesh(sideGeo, steel); sA.position.z = -W / 2 - 0.03;
  const sB = new THREE.Mesh(sideGeo, steel); sB.position.z = W / 2;
  const tooth = new THREE.Shape(pr.teeth.map(([x, y]) => new THREE.Vector2(x, y))), tGeo = new THREE.ExtrudeGeometry(tooth, { depth: 0.09, bevelEnabled: false });
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x5a5148, roughness: 0.5, metalness: 0.5 });
  for (let k = 0; k < 5; k++) { const t = new THREE.Mesh(tGeo, darkSteel); t.position.z = -W / 2 + 0.08 + k * (W - 0.25) / 4; bucketGroup.add(t); }
  for (const m of [back, sA, sB]) bucketGroup.add(m);
  bucketGroup.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
}
const _m = new THREE.Matrix4(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Vector3();
function drawBucket() {
  if (!BOX && !TRUCKM) { bucketGroup.position.fromArray(bk.pos); bucketGroup.rotation.set(0, 0, bk.ang); return; }
  for (const m of plates) {
    const p = m.userData.p; _u.fromArray(p.u); _v.fromArray(p.v); _n.fromArray(p.n);
    _v.crossVectors(_n, _u); _m.makeBasis(_u, _v, _n); m.quaternion.setFromRotationMatrix(_m); m.position.fromArray(p.c).addScaledVector(_n, -0.015);
    m.scale.set(2 * p.hu, 2 * p.hv, 1);
  }
}
// the grains, drawn as clods, not marbles (5 Dec): three rough shapes (a ball pushed in and out by a coarse noise,
// knobbly and flattened), each grain a little bigger than its physics ball so neighbours merge into one rough
// surface, stretched its own way; the hollows of each shape shaded darker
const SHAPES = 3, DRAW = +(Q.get('draw') || 1.35);
// the truck's grains are 12 cm (finer ones ran at half of real speed here): each is drawn as 4 crumbs of 62% its size
// (the same earth: 4 x 0.62^3 of its volume) that ride with it. Drawing only; the physics is the grain's.
const CRUMB = +(Q.get('crumbs') || (TRUCKM ? 4 : 1)), TET = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => new THREE.Vector3(...v).normalize());
const vn = (x, y, z, s) => {   // value noise in 3D, about 1 across
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z), tx = x - fx, ty = y - fy, tz = z - fz;
  const h = (a, b, c) => ((Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(s, 40503)) >>> 0) % 10007 / 10007;
  const l = (a, b, t) => a + (b - a) * t * t * (3 - 2 * t);
  return l(l(l(h(fx, fy, fz), h(fx + 1, fy, fz), tx), l(h(fx, fy + 1, fz), h(fx + 1, fy + 1, fz), tx), ty),
           l(l(h(fx, fy, fz + 1), h(fx + 1, fy, fz + 1), tx), l(h(fx, fy + 1, fz + 1), h(fx + 1, fy + 1, fz + 1), tx), ty), tz);
};
function clodShape(seed, detail = CRUMB > 1 ? 0 : DEV ? 1 : 2) {
  const geo = new THREE.IcosahedronGeometry(1, detail), a = geo.attributes.position,   // (thousands more grains on the chip, or crumbs: plainer shapes)
    col = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const k = 0.62 + 0.55 * vn(x * 1.6 + seed * 3.1, y * 1.6, z * 1.6, seed) + 0.18 * vn(x * 4 + 9, y * 4, z * 4, seed + 7);
    a.setXYZ(i, x * k, y * k * 0.8, z * k);
    const sh = 0.62 + 0.38 * Math.min(1, Math.max(0, (k - 0.7) / 0.55));   // hollows darker
    col[3 * i] = col[3 * i + 1] = col[3 * i + 2] = sh;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  return geo;
}
const mat = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true });
const meshes = [], slot = new Int32Array(g.max), kind = new Uint8Array(g.max);
// (the moving crumbs wear the same soil look as the surface they settle into: without it they read darker and smoother,
// another material falling onto the pile)
const withDirt = (geo) => { const n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let k = 0; k < n; k++) { a[3 * k] = 1; a[3 * k + 1] = 0.6; } geo.setAttribute('aDirt', new THREE.BufferAttribute(a, 3)); return geo; };
if (skin) dirtSurface(THREE, mat, { soil, inst: 'local', clod: 0.12, crumb: 0.035 });
for (let k = 0; k < SHAPES; k++) { const m = new THREE.InstancedMesh(withDirt(clodShape(k + 1)), mat, g.max * CRUMB); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); meshes.push(m); }
// the clods left lying on the settled surface: rounder lumps (the crumbs' plain shapes read as sharp stones), with the
// soil's own look riding on each
const restMat = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true }); dirtSurface(THREE, restMat, { soil, inst: 'local', clod: 0.12, crumb: 0.035 });
const restClods = new THREE.InstancedMesh(withDirt(clodShape(5, 2)), restMat, Math.ceil(g.max * 0.3)); restClods.castShadow = restClods.receiveShadow = true; restClods.frustumCulled = false; restClods.count = 0; scene.add(restClods);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
const hu = (i, s) => { let h = Math.imul(i + 1, 2654435761) ^ Math.imul(s, 40503); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
function paint() {
  const L = LOOK[moist], cnt = new Int32Array(SHAPES);
  mat.roughness = L.rough; if (skin) { skin.setColour(L.col, L.lump); skin.mesh.material.roughness = L.rough; if (DIG) skin.setTone(YARD); }
  for (let i = 0; i < g.n; i++) {
    const k = Math.floor(hu(i, 5) * SHAPES); kind[i] = k; slot[i] = cnt[k]++;
    const v = 1 + (hu(g.clump[i] >>> 0, 3) - 0.5) * L.var + (hu(i, 4) - 0.5) * L.var * 0.6;   // a clod a shade of its own
    const cc = DIG && topG && topG[i] ? L.col.map((c, q) => c + (YARD[q] - c) * 0.3) : L.col;   // (dig: a piece of the ground's top, a shade paler: all in the top's own colour the load read as pale rocks)
    for (let c = 0; c < CRUMB; c++) {
      const w = CRUMB > 1 ? v * (1 + (hu(i * 7 + c, 11) - 0.5) * L.var * 0.5) : v;
      const lift = skin ? 1.18 : 1;   // (crumbs shade their own hollows and each other: a shade lighter, to match the surface they land on)
      _c.setRGB(cc[0] * w * lift, cc[1] * w * lift, cc[2] * w * lift, THREE.SRGBColorSpace); meshes[k].setColorAt(slot[i] * CRUMB + c, _c);
    }
  }
  meshes.forEach((m, k) => { m.count = cnt[k] * CRUMB; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
}
// at rest: moved under 0.35 m/s since the last drawing, three drawings running, outside the steel. Those are drawn as
// the one rough surface (js/grainlook.js) and hidden, all but a share of them left on top as clods (more in damp and
// wet earth, which come out in lumps)
const rX = new Float32Array(g.max), rY = new Float32Array(g.max), rZ = new Float32Array(g.max), restN = new Uint8Array(g.max);
const CLODS = { dry: 0.05, damp: 0.16, wet: 0.22 }; let rT = -1;
// near the steel: in the box or within 0.6 m of it (dirt riding the tail lip or sliding off it moves slowly with the
// box: counted at rest, it drew a tall curtain of surface beside the box mid-tip)
const nearSteel = (x, y, z) => {
  // (dig: the load itself; the ground heaving beside the steel is still the ground. Dirt well over the ground beside or
  // on the bucket rides with it: counted at rest it drew a column of surface up to it, 0.87 m high in wet; checker, 8 Dec)
  if (DIG) { if (bk.holds(x, y, z)) return true; if (!blockInfo || y < blockInfo.surface + 0.15 || Math.abs(z - bk.pos[2]) > bk.W / 2 + 0.3) return false; const M = bk.map, [bx, by] = bk.local(x, y); return bx > M.x0 && by > M.y0 && bx < M.x0 + (M.NX - 1) * M.D && by < M.y0 + (M.NY - 1) * M.D; }
  // the bucket: in it, or within 0.3 m of it (wet dirt stuck on the outside of its lip counted at rest drew a spike of
  // surface from the pile up to the lip; checker, 5 Dec)
  if (!TRUCKM || !bk.local) { const M = 0.3; return bk.holds(x, y, z) || bk.holds(x + M, y, z) || bk.holds(x - M, y, z) || bk.holds(x, y + M, z) || bk.holds(x, y - M, z); }
  const [bx, by, bz] = bk.local(x, y, z), M = 0.6;
  return bx > TRUCK.tail - M && bx < TRUCK.front + M && by > -M && by < 2.8 + M && Math.abs(bz) < TRUCK.half + M;
};
const atRest = (i) => restN[i] >= 3;
// the positions' version: rest is counted only off new positions (a drawing between two of the chip's read-backs saw
// every grain standing still, and three in a row would have marked falling grains at rest; checker, 5 Dec)
let pver = 0, rVer = -1;
function drawGrains() {
  if (DIG) aimX = 2.4; else if (g.n) { let sx = 0; for (let i = 0; i < g.n; i++) sx += g.x[i]; aimX += (sx / g.n - aimX) * 0.05; }   // (dig: a still view on the cut)
  if (skin && pver !== rVer) {
    rVer = pver; const dt = T - rT; rT = T; if (DIG) digMove();
    for (let i = 0; i < g.n; i++) {
      const d = Math.hypot(g.x[i] - rX[i], g.y[i] - rY[i], g.z[i] - rZ[i]); rX[i] = g.x[i]; rY[i] = g.y[i]; rZ[i] = g.z[i];
      if (dt > 0 && d < 0.35 * dt && g.y[i] < 2.6 && !nearSteel(g.x[i], g.y[i], g.z[i])) { if (restN[i] < 255) restN[i]++; } else if (dt > 0) restN[i] = 0;
      if (DIG && !digMoved[i] && restN[i] < 3) restN[i] = 3;   // (dig: ground that has not moved is the surface, whatever its speed or the bucket over it: a 6 mm re-settle at the start showed 400 grains as lumps for a few frames; checker)
    }
    skin.update(g, atRest, skinForce, DIG ? digLook() : null); skinForce = false;
  }
  const clodK = CLODS[moist] ?? 0.1; let nRest = 0;
  for (let i = 0; i < g.n; i++) {
    _e.set(hu(i, 1) * 6.28, hu(i, 2) * 6.28, hu(i, 6) * 6.28); _q.setFromEuler(_e); let r = g.r[i] * (DIG && skin ? (digDeg[i] >= 3 ? MASSK : LOOSEK) : DRAW);
    if (DIG && skin && r > g.r[i]) r = Math.max(g.r[i], Math.min(r, steelClear(g.x[i], g.y[i], g.z[i], g.r[i]) + 0.012));   // (never drawn through the steel)
    if (skin && restN[i] >= 3) {   // at rest: under the surface (hidden), or a clod lying on it
      if (DIG && !digMoved[i]) r = 0;   // (dig: ground that has not moved is the surface, never a clod: the block's rim stood out as a row of them)
      else if (hu(i, 21) >= clodK) { if (g.y[i] + g.r[i] * 0.3 < skin.heightAt(g.x[i], g.z[i]) + 0.02) r = 0; }
      else if (nRest < restClods.instanceMatrix.count) {   // a clod on the surface: one whole rounded lump, fist to football size
        const cr = r * (0.7 + 0.6 * hu(i, 22));
        _s.set(cr, cr * (0.7 + 0.25 * hu(i, 23)), cr * (0.85 + 0.3 * hu(i, 24))); _p.set(g.x[i], g.y[i], g.z[i]); _m.compose(_p, _q, _s); restClods.setMatrixAt(nRest, _m);
        const w = 1 + (hu(g.clump[i] >>> 0, 3) - 0.5) * LOOK[moist].var; _c.setRGB(LOOK[moist].col[0] * w, LOOK[moist].col[1] * w, LOOK[moist].col[2] * w, THREE.SRGBColorSpace); restClods.setColorAt(nRest++, _c);
        r = 0;
      }
    }
    if (CRUMB === 1) {
      _s.set(r * (0.85 + 0.3 * hu(i, 7)), r * (0.85 + 0.3 * hu(i, 8)), r * (0.85 + 0.3 * hu(i, 9))); _p.set(g.x[i], g.y[i], g.z[i]); _m.compose(_p, _q, _s); meshes[kind[i]].setMatrixAt(slot[i], _m);
      continue;
    }
    for (let c = 0; c < CRUMB; c++) {
      _p.copy(TET[c & 3]).applyQuaternion(_q).multiplyScalar(g.r[i] * 0.5); _p.x += g.x[i]; _p.y += g.y[i]; _p.z += g.z[i];
      const cr = r * 0.62 * (0.85 + 0.3 * hu(i * 7 + c, 12));
      _e.set(hu(i * 7 + c, 13) * 6.28, hu(i * 7 + c, 14) * 6.28, 0); _q2.setFromEuler(_e);
      _s.set(cr, cr * (0.85 + 0.3 * hu(i * 7 + c, 15)), cr); _m.compose(_p, _q2, _s); meshes[kind[i]].setMatrixAt(slot[i] * CRUMB + c, _m);
    }
  }
  for (const m of meshes) m.instanceMatrix.needsUpdate = true;
  restClods.count = nRest; restClods.instanceMatrix.needsUpdate = true; if (restClods.instanceColor) restClods.instanceColor.needsUpdate = true;
}

// dust where grains land hard (the game's dust, js/smoke.js): how much follows the moisture (the dust rule in
// research/run3_step5_dry_damp_wet.md: dust falls off steeply with water, so damp raises little, wet none). A landing:
// a grain that was falling faster than 2.5 m/s and has been stopped (by the ground or the pile) this update
const DUSTY = Q.has('nodust') ? {} : { dry: 1, damp: 0.008, wet: 0 },   // (damp at 0.12, then 0.03, still threw a white puff off a truck load: the real moist earth raises none to speak of)
  // (the colour of the earth it comes off, a shade lighter (finer); a truck load's thousands of landings piled up to a
  // white blob at 0.06 a landing and 0.25 thick: real dry earth off a truck raises a faint brown haze for 2-5 s)
  DUST_COL = [0.56, 0.45, 0.35];
const dust = makeDust(THREE, scene, renderer, cam, { max: PHONE ? 120 : 220 });
const pY = new Float32Array(g.max), pV = new Float32Array(g.max);
let dustCarry = 0;
function landings(dt) {
  if (!(dt > 0)) return;
  const k = DUSTY[moist] || 0; let hits = 0, hx = 0, hy = 0, hz = 0;
  for (let i = 0; i < g.n; i++) {
    const v = (g.y[i] - pY[i]) / dt;
    if (pV[i] < -2.5 && v > -0.8 && g.y[i] < 1.6) { hits += (g.r[i] / 0.045) ** 3; if (hu(i, Math.floor(T * 60)) < 0.3) { hx = g.x[i]; hy = g.y[i]; hz = g.z[i]; } }
    pY[i] = g.y[i]; pV[i] = v;
  }
  if (!k || !hits) return;
  dustCarry += Math.min(hits, 40) * k * 0.03;   // puffs: a share of the grains that landed this update (a big pour: no more than a steady haze)
  for (; dustCarry >= 1; dustCarry--) dust.puff([hx + (Math.random() - 0.5) * 0.5, hy + 0.15, hz + (Math.random() - 0.5) * 0.5], { vel: [0, 0.6, 0], spread: 0.9, size: 0.8, grow: 1.6, life: 3.5, lift: 0.15, thick: 0.12, color: DUST_COL });
}
let moist = ['dry', 'damp', 'wet'].includes(Q.get('m')) ? Q.get('m') : 'damp', T = 0, dumping = false, tDump = 0;
// the physics on its own core (a worker), so the drawing never waits for it (?sync=1: on the page, as the tests use)
let worker = null, busy = false, gen = 0, owed = 0;
let gg = null;   // the graphics chip's grains (js/grainsgpu.js), when it has one
if (!DEV && !DIG && !Q.has('sync') && typeof Worker !== 'undefined') {
  try {
    worker = new Worker(new URL('./grainworker.js' + new URL(import.meta.url).search, import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const d = e.data; busy = false; if (d.gen !== gen) return;
      for (let i = 0; i < d.n; i++) { g.x[i] = d.buf[3 * i]; g.y[i] = d.buf[3 * i + 1]; g.z[i] = d.buf[3 * i + 2]; } pver++;
      bk.ang = d.ang; if (d.x !== undefined) bk.pos[0] = d.x; bk.place(); simMs = simMs * 0.9 + d.ms * 0.1; T += (d.steps || 1) / 60; landings((d.steps || 1) / 60); drawGrains(); drawBucket();
    };
    worker.onerror = () => { worker = null; };   // no workers here: back on the page
  } catch (e) { worker = null; }
}
// dig: the ground block (js/soilblock.js), settled, then the bucket on the 2-D lab's dig path (js/soil2d.js digDrag)
let digging = false, tDig = 0, dig = null, home = null, blockInfo = null, topG = null, skinForce = false;
// how the dig is drawn, from where the grains are now (the chip hands back positions only):
//  - digDeg: how many of a grain's first bonds are still unstretched (3 or more: part of a chunk, drawn big so the chunk
//    reads as one torn mass; fewer: a crumb); digMoved: over a grain size from where it lay;
//  - cracks: a bond between two grains of the ground's top, both lying still, stretched over 15%: a groove across it
//    (js/grainlook.js), wider and deeper as it opens. Only where the physics has a gap.
const digDeg = new Uint8Array(g.max), digMoved = new Uint8Array(g.max), topTone = new Float32Array(g.max), crackBuf = new Float32Array(6 * 4000);
let lastCracks = 0;
// how far a point is from the bucket's steel (its back by the bucket's own distance map, its side plates)
// (the back only between the plates, a plate only inside its own outline: both were applied all over the map's
// rectangle and shrank 5-10% of the lumps where there is no steel; checker, 8 Dec)
const inPoly = (P, x, y) => { let c = false; for (let a = 0, b = P.length - 1; a < P.length; b = a++) if ((P[a][1] > y) !== (P[b][1] > y) && x < (P[b][0] - P[a][0]) * (y - P[a][1]) / (P[b][1] - P[a][1]) + P[a][0]) c = !c; return c; };
let plateLine = null;
function steelClear(x, y, z, r) {
  const M = bk.map, [bx, by] = bk.local(x, y), fa = Math.round((bx - M.x0) / M.D), fb = Math.round((by - M.y0) / M.D), dz = Math.abs(z - bk.pos[2]);
  if (fa < 0 || fb < 0 || fa >= M.NX || fb >= M.NY) return 9;
  plateLine ||= bk.prof.outer.concat(bk.prof.teeth.slice(1, 2));
  let d = 9; if (dz < bk.W / 2 + 0.03 + r) d = Math.abs(M.sd[fb * M.NX + fa]);
  if (inPoly(plateLine, bx, by)) d = Math.min(d, Math.abs(dz - bk.W / 2));
  return d;
}
// (from where each grain lay once the ground had settled, lookHome, and each bond's length then, lookRest: from the
// packing before the settle the untouched top was already 0.6-0.85 R "moved" and blotchy, and wet ground, whose bonds
// creep shorter as it settles, showed 58 cracks before anything touched it; checker, 8 Dec)
let lookHome = null, lookRest = null;
function digMove() {
  for (let i = 0; i < g.n; i++) {   // (the top's colour only where the top still lies: fading out as it is heaved 1 to 6 cm, so broken ground shows its dirt)
    const mv = Math.hypot(g.x[i] - lookHome.x[i], g.y[i] - lookHome.y[i], g.z[i] - lookHome.z[i]); digMoved[i] = mv > 2 * R ? 1 : 0; topTone[i] = topG[i] ? Math.min(1, Math.max(0, 1 - (mv - 0.25 * R) / (1.1 * R))) : 0;
  }
}
function digLook() {
  digDeg.fill(0, 0, g.n); let nc = 0;
  for (let l = 0; l < g.nl; l++) {
    const a = g.la[l], b = g.lb[l], dx = g.x[b] - g.x[a], dy = g.y[b] - g.y[a], dz = g.z[b] - g.z[a], d = Math.hypot(dx, dy, dz), rest = lookRest[l];
    if (d < rest * 1.15) { digDeg[a]++; digDeg[b]++; continue; }
    if (nc < 4000 && topG[a] && topG[b] && restN[a] >= 3 && restN[b] >= 3 && d < rest * 2.5) {
      const gap = d - rest, h = Math.hypot(dx, dz) || 1e-6, px = -dz / h, pz = dx / h, mx = (g.x[a] + g.x[b]) / 2, mz = (g.z[a] + g.z[b]) / 2, hl = rest * 0.62, o = 6 * nc++;
      crackBuf[o] = mx - px * hl; crackBuf[o + 1] = mz - pz * hl; crackBuf[o + 2] = mx + px * hl; crackBuf[o + 3] = mz + pz * hl; crackBuf[o + 4] = Math.min(0.045, 0.012 + gap * 0.5); crackBuf[o + 5] = Math.min(0.09, 0.02 + gap);
    }
  }
  lastCracks = nc; return { tone: topTone, cracks: crackBuf, nc };
}
const digPose = (t) => { const p = dig(t); bk.pos = [p.pin[0], p.pin[1], 0]; bk.ang = p.ang; };
function digReset(m) {
  g.shell = null; g.panels = []; g.groundY = 0;
  blockInfo = groundBlock(g, { x0: BLOCK.x0, x1: BLOCK.x1, z0: -BLOCK.zh, z1: BLOCK.zh, y0: BLOCK.y0, y1: BLOCK.y1 }, { R, moist: m });
  home = { x: Float32Array.from(g.x), y: Float32Array.from(g.y), z: Float32Array.from(g.z) };
  topG = new Uint8Array(g.max); for (let i = 0; i < g.n; i++) { topG[i] = g.y[i] + g.r[i] > blockInfo.surface - 0.5 * R ? 1 : 0; topTone[i] = topG[i]; }   // (the ground's top layer)
  for (let f = 0; f < 20; f++) { g.step(1 / 60); holdGround(g, home); }
  for (let i = 0; i < g.n; i++) g.vx[i] = g.vy[i] = g.vz[i] = 0;
  lookHome = { x: Float32Array.from(g.x), y: Float32Array.from(g.y), z: Float32Array.from(g.z) };
  lookRest = new Float32Array(Math.max(1, g.nl)); for (let l = 0; l < g.nl; l++) { const a = g.la[l], b = g.lb[l]; lookRest[l] = Math.hypot(g.x[b] - g.x[a], g.y[b] - g.y[a], g.z[b] - g.z[a]); }
  { let top = -1e9; for (let i = 0; i < g.n; i++) if (topG[i]) top = Math.max(top, g.y[i] + g.r[i]); ground.position.y = top + 0.005; }   // (the yard a hair over the settled block's drawn top: the block's rim stays under it)
  const fr = new Soil2D({ soil: 'dry', prof: bk.prof, R: 0.05, W: 0.3, H: 0.1 }); fr.surface = blockInfo.surface;
  dig = digDrag(fr, Q.has('digp') ? JSON.parse(Q.get('digp')) : {});
  digging = false; tDig = 0; digPose(0); bk.place(); g.shell = bk; g.panels = bk.panels(); bk.keep(); for (const pl of g.panels) pl.keep();
}
// dig on the chip: the yard as a ground height window, level with the block's top round it (the flat ground at 0 lay
// 0.7 m under the drawn yard: dirt spilling off the block fell out of sight and slid metres along it)
function yard() {
  const D = 0.05, x0 = -3, z0 = -5, NX = 241, NZ = 201, h = new Float32Array(NX * NZ), top = blockInfo.surface - R;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const x = x0 + i * D, z = z0 + j * D; h[j * NX + i] = x > BLOCK.x0 - D && x < BLOCK.x1 + D && Math.abs(z) < BLOCK.zh + D ? 0 : top; }
  return { x0, z0, D, NX, NZ, h };
}
function reset(m = moist) {
  moist = m; if (DIG) digReset(m); else if (TRUCKM) loadTruck(g, bk, R, 7, m); else loadBucket(g, bk, R, 7, m);
  if (DEV) { if (gg) gg.destroy(); gg = new GpuGrains(DEV, g, bk, DIG ? yard() : null); }
  // (dig: the game's landing rules, js/graintip.js: dirt rolling off the heap ahead of the bucket stops where it lands
  // on the yard; without them a clump slid 3-7 m across it)
  if (DEV && DIG) { gg.land = GRAINTIP.land; gg.landAir = GRAINTIP.air; gg.landKeep = GRAINTIP.keep; }
  gen++; if (worker) { worker.postMessage({ type: 'reset', max: g.max, R, moist: m, gen, box: BOX, truck: TRUCKM }); busy = false; owed = 0; }
  dumping = false; T = 0; rT = -1; rVer = -1; restN.fill(0); dust.clear();
  if (DIG && skin) { restN.fill(3, 0, g.n); for (let i = 0; i < g.n; i++) { rX[i] = g.x[i]; rY[i] = g.y[i]; rZ[i] = g.z[i]; } skinForce = true; }   // (the ground lies still from the start: one surface at once)
 for (let i = 0; i < g.n; i++) { pY[i] = g.y[i]; pV[i] = 0; } paint(); drawGrains(); drawBucket();
  for (const b of document.querySelectorAll('[data-m]')) b.classList.toggle('on', b.dataset.m === m);
  go.textContent = DIG ? 'Dig' : TRUCKM ? 'Tip' : 'Dump';
}
const go = document.getElementById('go');
go.onclick = () => { if (DIG) { if (digging) reset(); else { digging = true; tDig = 0; go.textContent = 'Again'; } return; } if (dumping || bk.ang > bk.carry + 0.01) reset(); else { dumping = true; tDump = 0; go.textContent = 'Again'; if (worker) worker.postMessage({ type: 'dump' }); } };
for (const b of document.querySelectorAll('[data-m]')) b.onclick = () => reset(b.dataset.m);
// bucket or truck: the other one's page (same moisture)
const what = document.getElementById('what');
if (what && DIG) what.style.display = 'none'; else if (what) { what.textContent = TRUCKM ? 'Bucket' : 'Truck'; what.onclick = () => { const q = new URLSearchParams(location.search); if (TRUCKM) q.delete('truck'); else q.set('truck', '1'); q.set('m', moist); location.search = q.toString(); }; }

// the view: drag to turn, pinch or wheel to zoom
const VIEWK = TRUCKM ? 2.2 : 1;   // the truck is about twice the bucket's size: the view stands back
let yaw = -0.75, pitch = 0.32, dist = 7.5 * VIEWK;
let aimX = 0.9;   // the view follows where the dirt is (the game's bucket drops it under its pin)
const look = () => { const tx = aimX, ty = TRUCKM ? 1.2 : 0.7, tz = 0; cam.position.set(tx + dist * Math.sin(yaw) * Math.cos(pitch), ty + dist * Math.sin(pitch), tz + dist * Math.cos(yaw) * Math.cos(pitch)); cam.lookAt(tx, ty, tz); };
const pts = new Map(); let pinch = 0;
renderer.domElement.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); renderer.domElement.setPointerCapture(e.pointerId); });
renderer.domElement.addEventListener('pointermove', (e) => {
  const o = pts.get(e.pointerId); if (!o) return;
  if (pts.size === 1) { yaw -= (e.clientX - o[0]) * 0.008; pitch = Math.min(1.3, Math.max(0.05, pitch + (e.clientY - o[1]) * 0.006)); }
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) dist = Math.min(20 * VIEWK, Math.max(2.5, dist * pinch / d)); pinch = d; }
});
const up = (e) => { pts.delete(e.pointerId); pinch = 0; };
renderer.domElement.addEventListener('pointerup', up); renderer.domElement.addEventListener('pointercancel', up);
renderer.domElement.addEventListener('wheel', (e) => { dist = Math.min(20 * VIEWK, Math.max(2.5, dist * Math.exp(e.deltaY * 0.001))); e.preventDefault(); }, { passive: false });
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); });

const info = document.getElementById('info');
// can this device run the physics on its graphics chip (WebGPU compute: iOS 26 and newer)? shown, so the owner can say
let gpu = 'checking';
(async () => { try { const a = navigator.gpu && await navigator.gpu.requestAdapter(); gpu = a ? 'yes' : 'no'; } catch (e) { gpu = 'no'; } })();
let steps = 0, since = performance.now(), speed = 1;   // physics steps a second against real time's 60
let simMs = 0, frameMs = 16, last = performance.now(), auto = true;
function tick(dt) {
  if (dumping) { tDump += dt; dumpPose(bk, tDump); }
  const tD0 = tDig; if (DIG && digging) { tDig += dt; digPose(tDig); }
  bk.place();
  const t0 = performance.now();
  if (gg) { gg.step(); if (gg.fresh) { gg.into(g); pver++; } }
  else if (DIG) { for (let s = 1; s <= 3; s++) { if (digging) { digPose(tD0 + (tDig - tD0) * s / 3); bk.place(); } g.step(dt / 3, 1); holdGround(g, home); } pver++; }   // (as dev/check_block3d.mjs: 3 small steps a frame)
  else { g.step(dt); pver++; } simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
  T += dt; landings(dt); dust.step(dt);
}
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); frameMs = frameMs * 0.95 + (now - last) * 0.05; last = now;
  if (now - since > 1000) { speed = steps * 1000 / (now - since) / 60; steps = 0; since = now; }
  if (auto && worker) {   // real time, in 1/60 s steps; if the phone's core falls behind, it runs slower, never stutters
    owed = Math.min(2, owed + dt * 60);
    if (!busy && owed >= 1) { const k = Math.floor(owed); owed -= k; busy = true; steps += k; worker.postMessage({ type: 'tick', steps: k }); }
  } else if (auto && gg) {   // the chip: real time in 1/60 s steps, up to 3 waiting on it, past that slow motion; draws what it read back
    owed = Math.min(3, owed + dt * 60);
    while (owed >= 1 && !(gg.inflight >= 3)) { tick(1 / 60); steps++; owed--; }
    drawGrains(); drawBucket();
  } else if (auto) { tick(1 / 60); steps++; drawGrains(); drawBucket(); }
  if (auto && worker) dust.step(dt);
  look(); renderer.render(scene, cam);
  info.textContent = `${moist}: ${g.n} grains, ${(2 * R * 100).toFixed(0)} cm\nphysics ${gg ? 'on the graphics chip' : simMs.toFixed(1) + ' ms a frame' + (worker ? ' (own core)' : '')}, ${Math.round(100 * Math.min(1, speed))}% of real speed\n${(1000 / frameMs).toFixed(0)} frames a second\ngraphics chip physics: ${gpu}`;
  requestAnimationFrame(frame);
}
reset(moist); requestAnimationFrame(frame);

// for the tests: step exactly, look from a set place
window.lab = {
  ready: true, g, bk, gpu: () => gg,
  set: (m) => reset(m), dump: () => { dumping = true; tDump = 0; },
  dig: () => { digging = true; tDig = 0; }, cracks: () => lastCracks, skinTop: () => skin ? skin.top() : 0, perf: () => ({ fps: 1000 / frameMs, speed, n: g.n, size: 2 * R }), digT: () => tDig, digEnd: () => dig ? dig.T || 4.2 : 0, block: () => blockInfo,
  manual: () => { auto = false; if (worker) { worker.terminate(); worker = null; } },
  advance: (sec) => gg ? (async () => { for (let t = 0; t < sec - 1e-9; t += 1 / 60) tick(1 / 60); await gg.readNow(); gg.into(g); pver++; drawGrains(); drawBucket(); look(); renderer.render(scene, cam); return { T, ang: bk.ang, simMs }; })() : window.lab._x(sec),
  _x: (sec) => { for (let t = 0; t < sec - 1e-9; t += 1 / 60) tick(1 / 60); drawGrains(); drawBucket(); look(); renderer.render(scene, cam); return { T, ang: bk.ang, simMs }; },
  view: (y, p, d) => { yaw = y; pitch = p; dist = d * VIEWK; look(); renderer.render(scene, cam); },
};
