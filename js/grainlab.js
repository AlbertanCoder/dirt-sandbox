// The grain lab (lab/grains.html): one bucket of dirt dumped (or with ?truck=1 a rock truck's load tipped) as dry,
// damp or wet grains (js/grains.js), to prove the
// real physics looks right and runs on a phone before it goes into the game. Drag to turn the view, pinch or wheel
// to zoom. window.lab drives it from the tests.
import * as THREE from 'three';
import { Grains, makeBucket, dumpPose, loadBucket, TruckBox, loadTruck, TUNE, MOIST, TRUCK } from './grains.js?b=659eca17ad';
import { makeRestSkin } from './grainlook.js?b=659eca17ad';
import { dirtSurface, loadSoils } from './dirtlook.js?b=659eca17ad';
import { makeDust } from './smoke.js?b=659eca17ad';
import { gpuDevice, GpuGrains, GPU_TUNE } from './grainsgpu.js?b=659eca17ad';
if (new URLSearchParams(location.search).has('ease')) GPU_TUNE.ease = new URLSearchParams(location.search).get('ease');
for (const [k, q] of [['mu', 'gmu'], ['relax', 'relax'], ['iters', 'giters'], ['sub', 'gsub'], ['onePass', 'onepass'], ['dbg', 'dbg'], ['sleepK', 'sleepk'], ['pmu', 'pmu'], ['muAll', 'muall'], ['sep', 'sep']]) if (new URLSearchParams(location.search).has(q)) GPU_TUNE[k] = +new URLSearchParams(location.search).get(q);

const Q = new URLSearchParams(location.search);
// (test knob: ?set=damp.rest:1.5,wet.mu:0.6 sets a moisture's numbers)
for (const kv of (Q.get('set') || '').split(',').filter(Boolean)) { const [a, v] = kv.split(':'), [m, f] = a.split('.'); if (MOIST[m]) MOIST[m][f] = +v; }
const PHONE = matchMedia('(pointer: coarse)').matches;
// the graphics chip when the device has one (finer grains); ?cpu=1 or ?sync=1 (the tests): the core version
const DEV = Q.has('cpu') || Q.has('sync') ? null : await gpuDevice();
const TRUCKM = Q.get('truck') === '1'; if (Q.has('sscale')) TUNE.scale = +Q.get('sscale');   // a rock truck's box tipped instead of the bucket
const R = +(Q.get('r') || (TRUCKM ? (DEV ? 0.06 : 0.09) : DEV ? 0.028 : 0.045));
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
const groundGeo = new THREE.PlaneGeometry(60, 60); groundGeo.setAttribute('aDirt', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1]), 3));
const groundMat = new THREE.MeshStandardMaterial({ color: 0x9c8a6c, roughness: 1 }); dirtSurface(THREE, groundMat, { soil });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const skin = Q.get('skin') === '0' ? null : makeRestSkin(THREE, scene, { soil, D: PHONE ? 0.08 : 0.05, x0: -9, z0: -6, size: [14, 12] });

// what each moisture looks like (research: wet about half as bright as dry, damp nearly as dark as wet; wet shines a little)
const LOOK = {   // (colours: real clips' medians, research/run4_real_tips.md: dry #98755A, damp clods #5E5137, wet #6C5D4E-#463729; a
  // median has the shadow between lumps in it, and the lumps here shade their own hollows)
  dry: { col: [0.56, 0.45, 0.32], rough: 1, var: 0.16, lump: 0.02 },
  damp: { col: [0.37, 0.31, 0.21], rough: 0.95, var: 0.2, lump: 0.06 },
  wet: { col: [0.30, 0.245, 0.19], rough: 0.55, var: 0.12, lump: 0.07 },
};

const BOX = Q.get('box') === '1';
const g = new Grains(DEV ? 16000 : PHONE ? 3000 : 6000), bk = TRUCKM ? new TruckBox() : makeBucket(BOX);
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
  mat.roughness = L.rough; if (skin) { skin.setColour(L.col, L.lump); skin.mesh.material.roughness = L.rough; }
  for (let i = 0; i < g.n; i++) {
    const k = Math.floor(hu(i, 5) * SHAPES); kind[i] = k; slot[i] = cnt[k]++;
    const v = 1 + (hu(g.clump[i] >>> 0, 3) - 0.5) * L.var + (hu(i, 4) - 0.5) * L.var * 0.6;   // a clod a shade of its own
    for (let c = 0; c < CRUMB; c++) {
      const w = CRUMB > 1 ? v * (1 + (hu(i * 7 + c, 11) - 0.5) * L.var * 0.5) : v;
      const lift = skin ? 1.18 : 1;   // (crumbs shade their own hollows and each other: a shade lighter, to match the surface they land on)
      _c.setRGB(L.col[0] * w * lift, L.col[1] * w * lift, L.col[2] * w * lift, THREE.SRGBColorSpace); meshes[k].setColorAt(slot[i] * CRUMB + c, _c);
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
  if (g.n) { let sx = 0; for (let i = 0; i < g.n; i++) sx += g.x[i]; aimX += (sx / g.n - aimX) * 0.05; }
  if (skin && pver !== rVer) {
    rVer = pver; const dt = T - rT; rT = T;
    for (let i = 0; i < g.n; i++) {
      const d = Math.hypot(g.x[i] - rX[i], g.y[i] - rY[i], g.z[i] - rZ[i]); rX[i] = g.x[i]; rY[i] = g.y[i]; rZ[i] = g.z[i];
      if (dt > 0 && d < 0.35 * dt && g.y[i] < 2.6 && !nearSteel(g.x[i], g.y[i], g.z[i])) { if (restN[i] < 255) restN[i]++; } else if (dt > 0) restN[i] = 0;
    }
    skin.update(g, atRest);
  }
  const clodK = CLODS[moist] ?? 0.1; let nRest = 0;
  for (let i = 0; i < g.n; i++) {
    _e.set(hu(i, 1) * 6.28, hu(i, 2) * 6.28, hu(i, 6) * 6.28); _q.setFromEuler(_e); let r = g.r[i] * DRAW;
    if (skin && restN[i] >= 3) {   // at rest: under the surface (hidden), or a clod lying on it
      if (hu(i, 21) >= clodK) { if (g.y[i] + g.r[i] * 0.3 < skin.heightAt(g.x[i], g.z[i]) + 0.02) r = 0; }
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
if (!DEV && !Q.has('sync') && typeof Worker !== 'undefined') {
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
function reset(m = moist) {
  moist = m; if (TRUCKM) loadTruck(g, bk, R, 7, m); else loadBucket(g, bk, R, 7, m);
  if (DEV) { if (gg) gg.destroy(); gg = new GpuGrains(DEV, g, bk); }
  gen++; if (worker) { worker.postMessage({ type: 'reset', max: g.max, R, moist: m, gen, box: BOX, truck: TRUCKM }); busy = false; owed = 0; }
  dumping = false; T = 0; rT = -1; rVer = -1; restN.fill(0); dust.clear(); for (let i = 0; i < g.n; i++) { pY[i] = g.y[i]; pV[i] = 0; } paint(); drawGrains(); drawBucket();
  for (const b of document.querySelectorAll('[data-m]')) b.classList.toggle('on', b.dataset.m === m);
  go.textContent = TRUCKM ? 'Tip' : 'Dump';
}
const go = document.getElementById('go');
go.onclick = () => { if (dumping || bk.ang > bk.carry + 0.01) reset(); else { dumping = true; tDump = 0; go.textContent = 'Again'; if (worker) worker.postMessage({ type: 'dump' }); } };
for (const b of document.querySelectorAll('[data-m]')) b.onclick = () => reset(b.dataset.m);
// bucket or truck: the other one's page (same moisture)
const what = document.getElementById('what');
if (what) { what.textContent = TRUCKM ? 'Bucket' : 'Truck'; what.onclick = () => { const q = new URLSearchParams(location.search); if (TRUCKM) q.delete('truck'); else q.set('truck', '1'); q.set('m', moist); location.search = q.toString(); }; }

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
  bk.place();
  const t0 = performance.now(); if (gg) { gg.step(); if (gg.fresh) { gg.into(g); pver++; } } else { g.step(dt); pver++; } simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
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
  manual: () => { auto = false; if (worker) { worker.terminate(); worker = null; } },
  advance: (sec) => gg ? (async () => { for (let t = 0; t < sec - 1e-9; t += 1 / 60) tick(1 / 60); await gg.settle(); gg.into(g); pver++; drawGrains(); drawBucket(); look(); renderer.render(scene, cam); return { T, ang: bk.ang, simMs }; })() : window.lab._x(sec),
  _x: (sec) => { for (let t = 0; t < sec - 1e-9; t += 1 / 60) tick(1 / 60); drawGrains(); drawBucket(); look(); renderer.render(scene, cam); return { T, ang: bk.ang, simMs }; },
  view: (y, p, d) => { yaw = y; pitch = p; dist = d * VIEWK; look(); renderer.render(scene, cam); },
};
