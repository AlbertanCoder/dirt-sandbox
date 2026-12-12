// Dirt Sandbox, stage 2: the measured excavator digging on a dirt pad. Physics in dirt.js / excavator.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { jobStore, packGround, unpackGround } from './jobsave.js?b=7c9866f644';
import { DirtGrid, Clods, Bucket, bucketProfile, bucketStep, measurePile, SOIL, SHED, INTAKE, PRESS, setSeed, rand, BUCKETHOOK } from './dirt.js?b=7c9866f644';
import { PILES, makePiles, shapePiles, pileTally } from './piles.js?b=7c9866f644';
import { rigFromGltf, Excavator } from './excavator.js?b=7c9866f644';
import { AutoOperator } from './operator.js?b=7c9866f644';
import { Controls } from './controls.js?b=7c9866f644';
import { TouchUI } from './touch.js?b=7c9866f644';
import { Truck, TIPMASS, TRUCKHOOK } from './truck.js?b=7c9866f644';
import { truckSpecFromModel, bedFromModel as measureBed } from './truckbox.js?b=7c9866f644';
import { makeHoses } from './hoses.js?b=7c9866f644';
import { makeTracks } from './tracks.js?b=7c9866f644';
import { makeTyres, RIDE } from './tyres.js?b=7c9866f644';
import { cakeMud } from './grime.js?b=7c9866f644';
import { dirtSurface, loadSoils } from './dirtlook.js?b=7c9866f644';
import { makeRestSkin } from './grainlook.js?b=7c9866f644';
import { makeDirtBody } from './dirtbody.js?b=7c9866f644'; import { bodyClip } from './bodynets.js?b=7c9866f644';
import { makeLumps, makeFaceLumps } from './lumps.js?b=7c9866f644';
import { makeBite } from './bite.js?b=7c9866f644';
import { makeFall, hullVolume, FALL_MAX, SETTLE, BIG_V } from './fall.js?b=7c9866f644';
import { makeTumble } from './tumble.js?b=7c9866f644';
import { makeStreaks } from './pour.js?b=7c9866f644';
import { makeLoadLook, brokenClodGeometry, plates } from './loadlook.js?b=7c9866f644';
import { makePileSkin } from './pileskin.js?b=7c9866f644';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { Sounds } from './audio.js?b=7c9866f644';
import { ExEngine, TruckEngine } from './engine.js?b=7c9866f644';
import { makeSmoke, makeDust } from './smoke.js?b=7c9866f644';
import { JobSite } from './jobsite.js?b=7c9866f644';
import { Fleet, TRIP_S } from './fleet.js?b=7c9866f644';
import { Menu } from './menu.js?b=7c9866f644';
import { settle, traction, stamp, pressed, pressShade, treads, pressedBank, forgetPressed, plantCheck, plantHold, footReset, swingDirt } from './footing.js?b=7c9866f644';
import { rock, unrock, clearRock } from './rock.js?b=7c9866f644';
import { repaintTrackFrames } from './trackframe.js?b=7c9866f644';
import { Steel } from './collide.js?b=7c9866f644';
if (window.__step) window.__step('Setting up the site');   // (the loading steps: index.html)

const Q = new URLSearchParams(location.search);
if (Q.get('tipmass') === '0') TIPMASS.on = false;   // ?tipmass=0: the yard tip the old way (runs out grain by grain, in dust)
const SHOT = Q.has('shot');
const TOUCH = Q.has('touch') || matchMedia('(pointer: coarse)').matches;   // phone or tablet
// the lighter graphics phones had from 30 Nov (lower sharpness, no smoothed edges, coarser shadows and dirt, a third of
// the lumps, halved machine paint): now only with ?lite=1. Phones draw what the computer draws (the owner, 4 Dec: the pictures
// sent to him and his phone must look the same); a phone that can't keep up drops to the lighter sharpness on its own
const LITE = Q.get('lite') === '1';
if (SHOT) document.body.classList.add('shot');
if (Q.has('icon')) document.body.classList.add('icon');   // clean frames for the app icon: no panels
setSeed(+(Q.get('seed') || 1));

const PAD = 24, DX = 0.05, N = Math.round(PAD / DX), HALF = PAD / 2;   // 480 x 480 cells of 5 cm
const DT = 1 / 120;
// dump yard on the truck's side of the site, between the haul road out (z -35) and back (z -17): the truck end-dumps in the
// 16 x 12 m DUMP area; the dirt grid (10 cm cells) runs 2 m past it all round so a pile's foot never reaches the grid's edge
const DUMP = { x0: 18, x1: 34, z0: -32, z1: -20 };
const YARD = { x0: DUMP.x0 - 2, x1: DUMP.x1 + 2, z0: DUMP.z0 - 2, z1: DUMP.z1 + 2, dx: 0.1 };
const MACHINE_AT = [-4, 3], DUMP_HEADING = -90;   // excavator; it loads trucks on its left (cab side), spoil pile on its right

// ------------------------------------------------------------------ renderer, scene, camera
const renderer = (() => { try { return new THREE.WebGLRenderer({ antialias: !LITE, preserveDrawingBuffer: SHOT, powerPreference: 'high-performance' }); } catch (e) { if (window.__showErr) window.__showErr('gl', e && e.message); throw e; } })();   // no 3D at all: say so in plain words
renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (window.__showErr) window.__showErr('lost', 'WebGL context lost'); });
// the 3D given back (three.js rebuilds itself and the game draws on): take the red bar down again (audit 10 Dec, L11: it
// stayed over the Drive switch, Fast and HONK with the game playing behind it)
renderer.domElement.addEventListener('webglcontextrestored', () => { const bn = document.getElementById('errBanner'); if (bn && window.__firstErr === 'WebGL context lost') { bn.remove(); window.__firstErr = null; } });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, LITE ? 1.25 : 2));   // ?lite=1: lighter
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;   // three r187 dropped the soft kind: it already drew as this, with a console warning
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// how bright the picture is made, as a camera sets its exposure: the dirt as bright as in the yardstick's video frames
// (1.12 before the sky light came in left it about half as bright); ?exp= for tests
renderer.toneMappingExposure = +(Q.get('exp') || 1.5);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
{ // sky: a big inside-out dome that moves with the camera, pale haze at the horizon to deep blue overhead (one cheap draw, no texture)
  const g = new THREE.SphereGeometry(600, 24, 16), p = g.getAttribute('position'), c = new Float32Array(p.count * 3);
  const haze = new THREE.Color('#d9e0e4'), blue = new THREE.Color('#7ea6d6'), deep = new THREE.Color('#5d8bc8'), k = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const e = Math.max(0, p.getY(i) / 600); if (e < 0.5) k.copy(haze).lerp(blue, Math.pow(e / 0.5, 0.6)); else k.copy(blue).lerp(deep, (e - 0.5) / 0.5); k.toArray(c, 3 * i); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
  sky.renderOrder = -10; sky.frustumCulled = false;
  sky.onBeforeRender = (r, s, cam) => { sky.position.setFromMatrixPosition(cam.matrixWorld); sky.updateMatrixWorld(); };
  scene.add(sky);
}
scene.fog = new THREE.Fog(0xd9e0e4, 50, 190);   // the same colour as the sky at the horizon
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.05, 700);
const controls = new OrbitControls(camera, renderer.domElement);
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.enablePan = false; controls.enableDamping = !SHOT;
controls.maxPolarAngle = 1.53; controls.minDistance = 3; controls.maxDistance = 80;

const VIEWS = {
  overview: [[10, 9, 14], [-3, 0.8, -0.5]],
  loading: [[7.5, 6.5, 3.5], [-4, 1.8, -5]],
  truck: [[1.5, 5.5, 11], [-4.5, 1.5, -8]],
  dig_side: [[3.2, 2.0, 10.5], [0.6, 0.6, 3.0]],
  pile: [[5.0, 3.6, 18.5], [-4, 1.6, 8.8]],
  yard: [[12, 9, -41], [26, 0.6, -26]],
  site: [[4, 58, 36], [17, 0, -19]],
  top: [[-1.5, 24, 0.6], [-1.5, 0, 0.5]],
  loading: [[6.5, 3.2, -4.5], [-2.5, 1.8, 0.0]],
};
let follow = true;
const PHONE_NEAR = +(Q.get('near') || (Q.get('phonecam') === '0' ? 0.75 : 0.5)),   // (0.5 since Run 3 step 0b, the work view; 0.75 before)
      PHONE_UP = +(Q.get('up') || (Q.get('phonecam') === '0' ? 0.06 : 0.13)), PHONE_ELEV = +(Q.get('elev') || 32);   // a phone's outside view: how much closer, how far up the screen the work sits
function view(name) {
  if (name === 'bucket') { setBucketCam(); return; }
  setCab(name === 'cab');
  if (name === 'cab') return;
  const v = VIEWS[name] || VIEWS.overview;
  camera.position.set(...v[0]); controls.target.set(...v[1]);
  // a phone, outside: 40% closer (the owner, 4 Dec: "can't see the bucket well", the machine small and far off on a phone)
  // and higher, looking down more steeply, so a raised boom and bucket stay on the screen and the hole shows
  if (TOUCH && name === 'overview') {
    const o = camera.position.clone().sub(controls.target), flat = Math.hypot(o.x, o.z), r = o.length() * PHONE_NEAR, e = PHONE_ELEV * Math.PI / 180;
    camera.position.set(controls.target.x + o.x / flat * r * Math.cos(e), controls.target.y + r * Math.sin(e), controls.target.z + o.z / flat * r * Math.cos(e));
  }
  controls.update();
  follow = name === 'overview';
  autoB = false; autoS = 0; autoHold = 0; autoKept = 9; autoT = -1; bcInit = false;   // the phone's auto switch starts outside
}

// the sky's soft light, from a free sky photo (dev/sky_light.mjs makes these numbers): blue-white from above, brighter
// round the sun, a warm bounce off the sunlit dirt from below. The sun gives level ground about 5 times what the sky
// does, as on a clear day (the old flat fill was over half the sun's light, so everything looked flat and the shade
// brown); lit ground is as bright as before, shade darker and bluer
const SKY_SH = [0.9379, 0.9279, 1.0899, -0.0782, 0.0645, 0.3446, 0.1151, 0.1473, 0.2188, -0.1191, -0.1483, -0.2125, -0.1222, -0.149, -0.2171, 0.1158, 0.1478, 0.2259, -0.0514, -0.047, -0.0492, -0.0711, -0.0892, -0.1347, -0.0219, -0.0191, -0.026];
const skyLight = new THREE.LightProbe(); skyLight.sh.fromArray(SKY_SH); skyLight.intensity = +(Q.get('sky') || 0.5); scene.add(skyLight);
const sun = new THREE.DirectionalLight(new THREE.Color('#' + (Q.get('sunc') || 'ffe6c4')), +(Q.get('sun') || 5));
// a low, warm sun (28 degrees up), as in the yardstick's video frames: long shadows off every lump and deep shade
// on the far side of a pile (at 50 degrees the dirt looked flat and grey); ?sunel= ?sun= ?sunc= ?sky= for tuning
sun.position.set(-15.3, 11, 13.9);
if (Q.get('sunel')) { const e = +Q.get('sunel') * Math.PI / 180, r = sun.position.length(), h = Math.hypot(-11, 10); sun.position.set(-11 / h * r * Math.cos(e), r * Math.sin(e), 10 / h * r * Math.cos(e)); }   // tests only
sun.castShadow = true;
sun.shadow.mapSize.set(LITE ? 1024 : 2048, LITE ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 70 });
sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ------------------------------------------------------------------ textures (made in code, no downloads)
function skyTexture() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#6f9bd1'); gr.addColorStop(0.55, '#a9c3df'); gr.addColorStop(1, '#e3e8ea');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = Math.imul(n, 9); n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15; return (n >>> 0) / 4294967296; }
function grainTexture(size = 512) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  const oct = [[4, 0.30], [8, 0.21], [16, 0.15], [32, 0.10], [64, 0.14], [128, 0.13], [256, 0.11]];   // fine octaves strong: grit within a few metres
  const val = (p, x, y, s) => hash((((x % p) + p) % p) * 7919 + (((y % p) + p) % p) * 104729 + s * 1299709);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    oct.forEach(([p, a], s) => {
      const fx = x / size * p, fy = y / size * p, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a0 = val(p, ix, iy, s), a1 = val(p, ix + 1, iy, s), b0 = val(p, ix, iy + 1, s), b1 = val(p, ix + 1, iy + 1, s);
      v += a * ((a0 * (1 - sx) + a1 * sx) * (1 - sy) + (b0 * (1 - sx) + b1 * sx) * sy);
    });
    const k = Math.max(0, Math.min(255, (0.62 + 0.5 * (v - 0.57) + 0.28) * 255));
    const o = (y * size + x) * 4; d[o] = d[o + 1] = d[o + 2] = k; d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace;
  return t;
}
const GRAIN = grainTexture();
const SOILS = loadSoils(THREE, 'assets/soil/', LITE ? 4 : 8, LITE);   // the photo-scanned soils the dirt surfaces are drawn with (js/dirtlook.js)

// ------------------------------------------------------------------ the dirt pad and the dump yard (physics grids + meshes)
const grid = new DirtGrid({ nx: N, nz: N, dx: DX });
function shapeGround() {
  for (let cz = 0; cz < N; cz++) for (let cx = 0; cx < N; cx++) {
    const x = grid.wx(cx), z = grid.wz(cz), i = grid.idx(cx, cz);
    const edge = Math.min(1, Math.min(HALF - Math.abs(x), HALF - Math.abs(z)) / 3);
    const e = (0.035 * Math.sin(x * 0.7 + 1.3) * Math.cos(z * 0.55 - 0.4) + 0.02 * Math.sin(x * 1.9 + z * 1.3)) * edge * edge;
    grid.bank[i] = grid.orig[i] = e; grid.loose[i] = 0; grid.ltop[i] = 0; grid.lsand[i] = 0; grid.wet[i] = 0;
  }
  grid.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  grid.dirty = { x0: 0, x1: N - 1, z0: 0, z1: N - 1 };
  if (grid.tear) grid.tear.fill(0);   // (fresh ground has no slabs either: the dig's broken-ground record, js/graindig.js. The code checker, 9 Dec)
  forgetPressed(grid);   // fresh ground: no ruts on the books or the shading
}
shapeGround();
// a sand pocket under the auto dig's face (Step 5, layers and kinds of dirt): a lens of clean sand in the till, 0.55 m
// down at its middle and up to ~1 m thick, thinning out to nothing at its edge. A cut that reaches it runs.
// OFF unless ?sand=1 (the owner, 10 Dec: the dug dirt "looks more like sand"; it came up pale cream from about the 4th bucket.
// His pick: take it out, every bucket brown topsoil and clay. Audit 10 Dec, H4-1)
if (Q.get('sand') === '1') {
  const SX = 2.4, SZ = 3.0, RX = 3.4, RZ = 2.7, r2 = (x, z) => ((x - SX) / RX) ** 2 + ((z - SZ) / RZ) ** 2 * (1 + 0.12 * Math.sin(1.7 * x + 0.6));
  grid.setSand((x, z) => 0.55 + 0.35 * r2(x, z) + 0.04 * Math.sin(2.3 * x + 1.1 * z), (x, z) => 1.55 - 0.65 * r2(x, z) + 0.05 * Math.sin(1.3 * x - 2.1 * z + 0.7));
}

// dump yard: a far corner of the site on the stripped ground, where the truck end-dumps its loads (demo mode)
// (with the yard tip as one mass, js/truck.js TIPMASS: the dumped damp clay lands as chunks that stand up steeper and
// rougher than loose dry dirt, so a load stands as a tall lumpy heap, not a low smooth sandy cone: the owner, 5 Dec)
// ?ysoil=looseDeg,settleJit,standMax,clump (tuning the yard's piles)
function yardSoil() {
  // (5 Dec, the pile look: 40 deg with small 40 cm clumps stood up as a tall even cone; real dumped loads are 3-4x as
  // wide as tall, sides 30-35 deg, lopsided with slumped lobes: run3_step4_piles_real.md. 36 deg, settling 9 deg either
  // side, standing up to 16 deg steeper, in 1 m clumps: 1.8 m high, 35 deg sides, lumpy and lopsided)
  const k = { looseDeg: 36, settleJit: 9, standMin: 3, standMax: 16, clump: 10 };
  if (Q.has('ysoil')) { const v = Q.get('ysoil').split(',').map(Number); k.looseDeg = v[0]; k.settleJit = v[1]; k.standMax = v[2]; if (v[3]) k.clump = v[3]; }
  return k;
}
const yard = new DirtGrid({ nx: Math.round((YARD.x1 - YARD.x0) / YARD.dx) + 1, nz: Math.round((YARD.z1 - YARD.z0) / YARD.dx) + 1, dx: YARD.dx,
  cx: (YARD.x0 + YARD.x1) / 2, cz: (YARD.z0 + YARD.z1) / 2, soil: TIPMASS.on ? yardSoil() : null });
function shapeYard() {
  for (let cz = 0; cz < yard.nz; cz++) for (let cx = 0; cx < yard.nx; cx++) {
    const x = yard.wx(cx), z = yard.wz(cz), i = yard.idx(cx, cz);
    const edge = Math.min(1, Math.min(x - YARD.x0, YARD.x1 - x, z - YARD.z0, YARD.z1 - z) / 3);
    const e = (0.03 * Math.sin(x * 0.6 + 0.4) * Math.cos(z * 0.5 + 1.1) + 0.015 * Math.sin(x * 1.7 - z * 1.1)) * edge * edge;
    yard.bank[i] = yard.orig[i] = e; yard.loose[i] = 0; yard.ltop[i] = 0; yard.lsand[i] = 0; yard.wet[i] = 0;
  }
  yard.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  yard.dirty = { x0: 0, x1: yard.nx - 1, z0: 0, z1: yard.nz - 1 };
}
shapeYard();
// the pile area north of the pad (js/piles.js): topsoil and backfill kept on site, dumped on by the bucket
const piles = makePiles(DirtGrid);
const WALK = [PILES.x0 + 2, PILES.x1 - 2, PILES.z1 - 2.5];   // where the machine's swing centre may go off the pad's north edge: x from, x to, z out to
const offPad = (z = ex.pos[2]) => z > HALF - 3;   // the machine out on the walk-off (the pile area side)

const col = (hex) => new THREE.Color(hex);
// Edmonton soils at their real colour and brightness (soil colour charts; the share of light they give back, dry unless
// said): the undug black topsoil, dry on top, about 7 percent (10YR 3/1 to 4/1); fresh-dug topsoil, still moist, about
// 4 percent (10YR 2/1); grey-brown clay till fresh-cut and damp about 13 percent (2.5Y 4/2), dug and broken up about 11;
// the stripped site, dried till packed by the trucks, about 20 percent (2.5Y 5/2); the haul roads, packed and dusty,
// about 24 (2.5Y 6/1). Set a little above those: the clods, crumbs and hollows drawn on them take about 8 percent off.
// 3 Dec: the till colours (loose, packed, stripped, road) moved warmer and tanner to match the yardstick's real frames
// (sunlit loose dirt there about 200/160/110 with deep warm shade, ours read grey); the black topsoil stays as charted.
// ?lc= ?tlc= ?tc= ?sc= ?rc= ?topc= (hex, no #) for tuning
// loose dirt is damp, as on a real site (the owner, 5 Dec: the half-sand truck load read as pale sand, 6-7; a real hauler's
// moist earth renders #746556 in the CC0 clip against our #bea174): damp soil is a third darker than dry, damp sand a
// mid tan, not pale. ?damp=0: the old dry colours
const DAMP = Q.get('damp') !== '0';
// (the owner 12 Dec, "the dirt doesn't look like real dirt"; his picks: "dug dirt dark, a bit lighter deep, the same colour
// everywhere", the blotchy hole and the pale pointed pile in his pictures. On the plain link the deep clay was drawn pale
// (cut #96805f, loose #6a5440) and a hole's floor near 30 cm flipped topsoil/clay in patches (the change took 12 cm).
// Now: clay a little lighter than the dark dug topsoil (the owner's 8 Dec pick, kept), not pale; fresh cuts a little darker
// (moist, as on the try-it link); the change from topsoil to clay over 20-50 cm. ?look12=0: as before)
const LOOK12 = Q.get('look12') !== '0';
// (the new dig's look, Run 5 step 4b: dug topsoil is the ground's own colour, a shade darker, as fresh damp dirt is
// beside its weathered surface in real footage: same hue, 0 to 16 points darker, never more vivid. The old dug-topsoil
// brown was redder and more colourful than the ground it came from: part of the "pop". ?gdtop= how much darker)
// The subsoil with it: a fresh damp cut is darker than the weathered surface, never lighter (real footage); the old
// pale tan floor and its loose orange-brown glowed out of the hole (the cold checker, 8 Dec). Still yellower than the
// topsoil: the layers show. (GDLOOK only where the grain dig can run: the chip, as GT_ON below)
const GDLOOK = Q.get('gdig') === '1' && Q.get('gdsoft') !== '0' && Q.get('grains') !== '0' && !!navigator.gpu;
// THE HOLE A BITE LEAVES (Run 5 step 4b item 2, cold checker 7, 8 Dec: 38 out of 100, "a dent pressed into foam", "rock
// rubble", three colours for one soil). Real damp topsoil is cut clean: near-upright smeared walls, a sharp rim, a floor of
// dark crumbs. With the bare ground drawn alone the grain dig's trench already is that; what spoiled it was the old
// dig's dressing: the broken-edge shaping (faceAt: spikes along the wall), the chunks set in cut faces and the lying lumps
// (flat-faced clods), and a subsoil lighter than the surface. So with the new dig: the face shaping and face chunks only where the ground is being broken (FACE_LIVE below), the
// lying lumps as soft clumps like the dug pieces, the subsoil a shade under the surface. ?gdhole=0: as before
const HOLE_ON = GDLOOK && Q.get('gdhole') !== '0';
// (and the shade in a hole: the sky's light cut by the dirt standing round a point, at full strength, left the shaded half
// of a half-metre trench pitch black, "holes in the picture"; a real trench's shade still shows its soil, lit by the
// sunlit wall across from it. So the cut is at most 55% there. ?gdao=1: full)
const AO_K = Q.has('gdao') ? +Q.get('gdao') : HOLE_ON ? 0.55 : 1;
// (and a fresh cut is damp: darker than the weathered surface it was cut through, topsoil and subsoil alike, near the dug
// dirt's own shade. Undarkened, the wall facing the low sun stood lighter than the ground: ground, dark heap and tan
// hole read as three soils. ?gdcut=0: off)
const CUT_DARK = Q.has('gdcut') ? +Q.get('gdcut') : HOLE_ON ? 0.28 : LOOK12 ? 0.2 : 0;
// (a cut wall's own look, js/dirtlook.js opt.wall: bumps that change with height, fine and 1.5 cm deep (3 cm with wide ones in it read as blobs plastered on, the hole's shape vague: cold checkers 21, 22), and the damp dark of a fresh
// cut (on top of CUT_DARK, which only reaches the points below the surface: the wall's top edge has none): the wall stood pale tan and evenly fluted like a curtain beside a dark brown
// heap, every cold checker's first or second fault, 9 Dec. ?gdwall=bump,dark or bump,dark,own,k for tests (own: how far a wall of firm topsoil takes its own colour, the dug topsoil's, or the topsoil's times k; only on topsoil ground, the pad; a face that reaches below the topsoil is the cut clay's colour on its lower half, and loose heaps of topsoil or clay keep theirs (a steep face of loose SAND does not: its cover number is scaled down for the clods; known). A wall through the sand pocket is drawn as clay: known, not yet done), ?gdwall=0: off)
const WALL_LOOK = (() => {
  const q = Q.get('gdwall'), v = q ? q.split(',').map(Number) : [];
  if (q === '0') return null;
  const c = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  if ((v.length === 2 || v.length === 4) && v.every(Number.isFinite)) return [c(v[0], 0, 0.1), c(v[1], 0, 0.8), c(v[2] ?? 0, 0, 1), v[3] > 0 ? c(v[3], 0.1, 1.5) : 0];
  return HOLE_ON ? [0.015, 0.35, 1, 0] : null;   // (its own colour, the dug dirt's: with the points' colours it was still "a straight, yellow-tan sheet with regular up-and-down streaks" in the sun, cold checkers 25, 26)
})();
// (the cut's edges and faces, cold checker 8: "a pale rounded lip, like moulded sand", "a smooth, evenly lit ramp". RIM:
// at a firm cut's edge a point's shading takes the slope of its flatter side, so the ground stays the ground right up to
// the edge and the face starts there, a crease, not a bead rounded over two cells; ?gdrim=0 off. WALL_ROUGH: a firm slope
// steeper than about 20 degrees is crumb-rough, bumps of up to 3 cm a hand apart; ?gdrough2=0 off)
// (LIP: firm ground standing over a drop (a cut's top edge, a step in it) is crumbled: its points sit a few cm low (up to
// about 10 at the default), unevenly, and some wear the dug dirt's colour,
// so the lip is not a ruler line between pale ground and dark wall: "a flat slab with a ruler-straight lip", "a box
// cut", four cold checkers, 9 Dec, once the wall was dark enough to show it. Drawing only. ?gdlip=0 off, ?gdlip= scales)
const LIP = Q.has('gdlip') ? Math.max(0, Math.min(2, +Q.get('gdlip') || 0)) : HOLE_ON ? 1.5 : 0;
// (LIPC: which of the lip's points wear the dug colour, by their own hash: none under [0], all over [1]; [2]: how strongly
// the points one cell back from the lip wear it too, a smear of dug dirt beside the hole; 0 none. ?gdlipc=a,b,c)
const LIPC = (Q.get('gdlipc') || '0.3,0.7,0').split(',').map(Number);
// (a stale lock, js/dirt.js DirtGrid.LOCK: ?gdlock=land,cap in degrees, each 0 for off; a number left out keeps its usual value; ?gdlock=0,0 as before 9 Dec)
if (Q.has('gdlock')) { const a = Q.get('gdlock').split(','), t = (d) => d > 0 && d < 89 ? Math.tan(d * Math.PI / 180) : 0; for (const [k, i] of [['land', 0], ['cap', 1]]) if (a[i] !== undefined && a[i] !== '' && Number.isFinite(+a[i])) DirtGrid.LOCK[k] = t(+a[i]); }
// (the top of a fresh wall crumbles, js/dirt.js DirtGrid.RIM: on both links since 12 Dec, the owner "firm walls with a crumbled
// rim"; ?gdwalltop=0 off, ?gdwalltop=none,d0,d1,back its numbers)
if (Q.get('gdwalltop') !== '0') { DirtGrid.RIM.on = true; const a = (Q.get('gdwalltop') || '').split(',').map(Number); if (a.length >= 4 && a.every(Number.isFinite)) Object.assign(DirtGrid.RIM, { none: a[0], d0: a[1], d1: a[2], back: a[3] }); }
const RIM_ON = Q.get('gdrim') !== '0',   // (both links since 12 Dec)
  WALL_ROUGH = Q.has('gdrough2') ? +Q.get('gdrough2') : HOLE_ON ? 0.03 : 0;
const TOP = col('#' + (Q.get('topc') || '544c44')), TOP_LOOSE = !Q.get('tlc') && GDLOOK ? TOP.clone().multiplyScalar(+Q.get('gdtop') || 0.62) : col('#' + (Q.get('tlc') || (DAMP ? '3a2e23' : '4b3c2e'))), TILL = col('#' + (Q.get('tc') || (GDLOOK && DAMP ? '6b5c46' : LOOK12 && DAMP ? '76644c' : '96805f'))), TILL_LOOSE = col('#' + (Q.get('lc') || (DAMP ? (GDLOOK ? '574a3b' : LOOK12 ? '574636' : '6a5440') : '866c4e'))), STONE = col('#8a8478');
const SAND = col('#' + (Q.get('sandc') || 'd0b98a')), SAND_LOOSE = col('#' + (Q.get('sandlc') || (DAMP ? '8e7a5c' : 'c2aa7f')));   // the sand pocket: pale yellow-grey, a little darker loose (js/dirt.js setSand)
// loose dirt's colour from what it is: f its topsoil share, s its sand share
const looseMix = (out, f, s) => { out.copy(TILL_LOOSE).lerp(TOP_LOOSE, f); return s > 0 ? out.lerp(SAND_LOOSE, Math.min(1, s)) : out; };
const STRIP = col('#' + (Q.get('sc') || 'a48f76')), ROAD = col('#' + (Q.get('rc') || '7d7568'));   // stripped site (topsoil off: dried till), haul roads (packed, dusty, greyer)
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Ragged loose dirt (drawing only: the grids and their books are untouched). Loose dirt is drawn lumpy: rounded mounds with
// sharp creases between them, about 15 to 40 cm across and a few cm high, so a pile shows a broken outline against the sky
// and the low sun throws real shadows into the creases (the gap between our dirt and the real frames is local contrast).
// The pattern follows the dirt's surface height as well as its place, so dirt poured on or slid down shows new lumps
// instead of sliding under a fixed pattern. It fades out on thin dirt (the pile's toe stays crisp), where the tracks
// pressed the ground, and at the grid's edge (whose points the frame round it shares). ?relief= (metres) for tuning.
const RELIEF = +(Q.get('relief') ?? 0.1);   // the owner, 3 Dec, from 0/4/7/10 cm beside the real pile: 10 cm
function vnoise3(x, y, z, sd) {   // smooth value noise, -1..1
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const c = (a, b, d) => hash(Math.imul(ix + a, 73856093) ^ Math.imul(iy + b, 19349663) ^ Math.imul(iz + d, 83492791) ^ sd) * 2 - 1;
  const l = (p, q, t) => p + (q - p) * t;
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
// the lump shape at a point, about -0.3..0.6, averaging 0 (abs of this value noise averages near 0.3): the fine part only where cells are small enough
function reliefAt(x, z, s, fine) {
  const a = Math.abs(vnoise3(x / 0.34, s / 0.3, z / 0.34, 0x51ed));
  const b = fine ? Math.abs(vnoise3(x / 0.15, s / 0.14, z / 0.15, 0x2b79)) : 0.3;
  return 0.7 * a + 0.3 * b - 0.3;
}
// Broken cut faces (drawing only, like the ragged relief). A wall cut in firm ground is drawn smooth and straight by the
// grid; real faces are broken, with chunks out of the top edge and rubble at the foot. So near a firm face (the bank's
// height changing by more than about 6 cm within 2 cells): the top edge loses chunks (some points drop by up to 70% of
// the drop beside them, at most about 28 cm), the foot gets rubble (points rise by up to 35% of the face above them, at
// most about 10 cm), a sloped face gets both, and a slope steeper than about 27 degrees gets lumps and hollows of up to
// about 6 cm (as the bank's slope to its nearest neighbour gets steeper), so it reads broken rather than planed. The pattern, like the relief's, follows the height,
// so each new cut shows a new broken edge. ?face=0 turns it off, ?face= scales it (tests).
// With the new dig the shaping and the chunks are for ground that is BEING BROKEN (FACE_LIVE): full where the teeth are
// working and where they have worked this bite, fading out once the bucket has lifted clear (grid.fresh, kept by
// js/graindig.js). Three cold checkers in a row, 8 Dec: with the shaping the bite reads right (crumbs lifting at the
// tooth tips at once, a ragged heap edge, a torn slot beside the bucket) and the hole it leaves reads wrong ("pitted
// like sponge", "a row of evenly spaced notches", "spikes"); without it the other way round. A limit by the cut's
// depth did not do: the cut under the teeth is deep within a frame or two. ?gdlive=0: everywhere, always (as before)
const FACE_LIVE = HOLE_ON && Q.get('gdlive') !== '0';
// THE GROUND BREAKS INTO SLABS BEFORE IT CRUMBLES (9 Dec). Where the dig's top grains have been pushed out of place
// (js/graindig.js grid.tear, 0 to 1 a cell) the drawn ground is slabs: each lifted a little and tilted its own way,
// with a gap of dug dirt's colour between them, all growing with how far the grains have gone. Drawing only.
// (A first try drew thin dark crack lines in the surface's picture: both cold checkers, "drawn on, hairlines on a
// flat floor, give the ground height".) The numbers are the best of five settings ranked blind on the same frozen
// frames: slabs of 26 cm lifted 3 cm read as "a pillow", small ones (18 cm) as "dumplings", patches of two sizes with
// darker tops as "a fringe of crumbs on a flat floor"; 34 cm, steep, one size was first with both checkers. ?gdtear=0 off; ?gdteark=slab size m, lift m, tilt (rise per metre), gap depth m,
// gap width (share of a slab), how far a gap goes to the dug dirt's colour, how far a slab's own top does as it nears
// crumbling, how much darker a gap is, the small slabs' size as a share of the big ones' (patches of each; 0: one size),
// how far past a gap its colour reaches onto the slab's torn edge (times the gap's width), from, to (the last two:
// GRAINDIG.tear, in grain radii)
// (the link's numbers are laid over the standard ones: a short or broken list must not draw the ground at no height at all)
const TEAR = HOLE_ON && Q.get('gdtear') !== '0' ? (() => {
  const a = [0.34, 0.04, 0.55, 0.07, 0.2, 1, 0.4, 0.45, 0, 1], u = (Q.get('gdteark') || '').split(',');
  for (let i = 0; i < u.length && i < 12; i++) { const v = u[i].trim() === '' ? NaN : Number(u[i]); if (Number.isFinite(v) && (i > 0 || v >= 0.05)) a[i] = v; }
  return a;
})() : null;
// The hole's rim breaks too (the eleventh change of 4b item 2; cold checkers 59, 60: "a neat box cut into a perfectly
// flat floor, the rim a ruled line; the real rim is ragged"). Standing ground within a few cells of a drop is in
// small pieces, and some of them have sunk toward the hole, the more the nearer the edge: bites out of the rim.
// (A first try lifted and tilted the rim's ground as the slabs round the teeth are: first of four blind with both
// checkers, but "a crater, ridges fanning out; the real rim stays straight, the ground beside it flat, the breakage
// small and falling inward".) Drawing only. OFF unless ?gdrimt=1: over three blind rounds no setting beat the plain rim with both checkers at once (62 v 50 and 54 v 57 the last; "what is missing is the dark fresh soil under the edge", which is the dug dirt's colour). ?gdrimk=reach in cells, the gaps between pieces (share of
// the slabs' gap depth), sink at the edge m, the drop that counts as an edge m, piece size m, how much of the slabs'
// lift and tilt the rim takes (0: none), how many cells further the bigger bites reach (0: all bites alike; else
// stretches of rim with bigger bites, stretches with hardly any), how far in from a piece's edge its bite is full
// depth (0: square steps), how much of the drop beside it a bigger bite sinks at the very edge (0: no more than
// the small ones' 1.6 times), how far ground that has sunk 5 cm goes to the dug dirt's colour, and no other ground
// does (0: coloured by nearness to the edge instead)
const TRIM = TEAR && Q.get('gdrimt') === '1' ? (() => {
  const a = [2, 0.6, 0.08, 0.12, 0.1, 0, 3, 0, 0.4, 1], u = (Q.get('gdrimk') || '').split(',');
  for (let i = 0; i < u.length && i < 10; i++) { const v = u[i].trim() === '' ? NaN : Number(u[i]); if (Number.isFinite(v) && v >= 0 && (i > 0 || (v >= 1 && v <= 8)) && (i !== 4 || v >= 0.05) && (i !== 6 || v <= 6)) a[i] = i && i !== 6 ? v : Math.round(v); }
  return a;
})() : null;
const _tp = [0, 0, 0];
let _rbig = false, _rd = 0;   // (the rim rule's last answer: a stretch of bigger bites; the drop beside the cell, m)
// the slab at a point (metres): _tp[0] 0 on a gap rising to about 1 at a slab's middle, _tp[1] the slab's own number 0..1,
// _tp[2] how far the point is along the slab's own tilt, metres (its own hash: no rand())
function tearPlate(px, pz, S) {
  const fx = px / S, fz = pz / S, ix = Math.floor(fx), iz = Math.floor(fz); let d1 = 1e9, d2 = 1e9, bx = 0, bz = 0, bid = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    let h = Math.imul(ix + a, 0x27d4eb2d) ^ Math.imul(iz + b, 0x165667b1); h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    const sx = ix + a + 0.15 + 0.7 * ((h & 1023) / 1023), sz = iz + b + 0.15 + 0.7 * (((h >>> 10) & 1023) / 1023), d = Math.hypot(sx - fx, sz - fz);
    if (d < d1) { d2 = d1; d1 = d; bx = sx; bz = sz; bid = (h >>> 20) / 4095; } else if (d < d2) d2 = d;
  }
  const ang = 6.2832 * ((bid * 7.31) % 1);
  _tp[0] = d2 - d1; _tp[1] = bid; _tp[2] = ((fx - bx) * Math.cos(ang) + (fz - bz) * Math.sin(ang)) * S;
}
// the slab at a ground point: wavy edges, and (TEAR[8] over 0) patches of big slabs and of small ones
function tearAt(X, Z) { tearPlate(X + 0.07 * vnoise3(X / 0.23, 0.3, Z / 0.23, 0x51f1), Z + 0.07 * vnoise3(X / 0.23, 0.7, Z / 0.23, 0x2b97), TEAR[8] > 0 && vnoise3(X / 0.45, 0.11, Z / 0.45, 0x7a3d) < 0 ? TEAR[0] * TEAR[8] : TEAR[0]); }
let FACE = +(Q.get('face') ?? 1); const FR = 2;
// (the cut faces' roughness, the lip's crumbling and the wall's bumps are noise on a square lattice, and the dig's
// hole stands square on the ground's grid: along a wall the bumps came a lattice step apart, "evenly spaced upright
// grooves", "flutes", "scallops like teeth", nearly every cold checker, 9 Dec. With the hole's look the noise is read
// at points turned 31 degrees and bent by a wide slow noise, so no wall runs along the lattice. OFF unless ?gdfw=1:
// blind, old against new at one frozen frame, the pair split (58 v 52 and 50 v 55) and both checkers found the
// grooves "in the same places" in both: the grooves are not this noise. They are the wall's own line in the dig's
// ground, which steps in and out 3 to 5 cm about every 0.3 m along the trench (measured with sim.groundAt))
// (a trench that runs a few degrees off the ground grid has a staircase for a wall: a 5 cm step every 0.3 m or so,
// and each step is drawn as an upright rib from lip to floor: "evenly spaced upright grooves, a curtain", nearly
// every cold checker, 9 Dec; measured, the first bite's trench is 11 degrees off. And the dig takes the ground a grain
// at a time, which leaves teeth in the wall's top 14 cm: two to four cells of uncut ground standing one cell into
// the hole, each a crease from the rim down. STAIR: at a wall the drawn height is the MIDDLE one of the 2 STAIR + 1
// points along the wall, so a tooth or a notch up to STAIR cells wide goes and a real step stays sharp; SNAP below
// then straightens the steps. Along the wall only. Drawing only. ?gdstair=0 off, ?gdstair=cells)
let STAIR = HOLE_ON ? (Q.has('gdstair') ? Math.max(0, Math.min(7, Math.round(+Q.get('gdstair')) || 0)) : 4) : 0;
// (SNAP: the cure for the staircase itself. A wall's points slide sideways, up to 0.9 of a cell, onto the wall's
// own line smoothed over SNAP cells each way along it, so a wall at an angle to the grid is drawn as one face and
// its steps cast no upright shadow stripes. Top and foot of a wall slide together. Drawing only: heights, colours
// and what lies on the ground are untouched. ?gdsnap=0 off, ?gdsnap=cells)
let SNAP = HOLE_ON ? (Q.has('gdsnap') ? Math.max(0, Math.min(12, Math.round(+Q.get('gdsnap')) || 0)) : 8) : 0;
const STAIR_STAT = [0, 0];   // (tests: wall points drawn off their own cell's height, the furthest m, at the last redraw)
const SNAP_STAT = [0, 0, 0];   // (tests: wall points seen, slid, the largest slide m, at the last redraw)
let FACE_WARP = HOLE_ON && Q.get('gdfw') === '1' ? 1 : 0; const _fw = [0, 0];
function warpXZ(x, z) {
  if (!FACE_WARP) { _fw[0] = x; _fw[1] = z; return; }
  _fw[0] = 0.857 * x + 0.515 * z + 0.09 * vnoise3(x / 0.43, 0.21, z / 0.43, 0x5d21); _fw[1] = -0.515 * x + 0.857 * z + 0.09 * vnoise3(x / 0.43, 0.63, z / 0.43, 0x2f87);
}
function faceAt(x, z, s, up, dn, sl) {
  if (FACE_WARP) { warpXZ(x, z); x = _fw[0]; z = _fw[1]; }
  let h = sl > 0.5 ? 0.06 * smooth(0.5, 1.2, sl) * (Math.abs(vnoise3(x / 0.13, s / 0.11, z / 0.13, 0x19a3)) * 1.6 - 0.5) : 0;   // a steep slope: lumpy
  if (dn > 0) h -= Math.min(dn, 0.4) * 0.7 * smooth(-0.15, 0.45, vnoise3(x / 0.16, s / 0.22, z / 0.16, 0x7c15));
  if (up > 0) h += Math.min(up, 0.3) * 0.35 * Math.abs(vnoise3(x / 0.09, s / 0.12, z / 0.09, 0x3e61));
  return h * FACE;
}

// a dirt grid drawn as ground: a mesh that follows every cell, plus a skirt hanging from its edge down to the outer ground,
// so dirt piled at the edge (or a hole dug at the edge) never shows a gap or the sky. (X0..X1, Z0..Z1) = where its edge is drawn.
const TREAD_ON = Q.get('tread') !== '0';   // the tracks' tread marks drawn in the pad's ground (the owner 12 Dec: "doesn't leave track marks")
function groundPatch(g, X0, X1, Z0, Z1, seed = 0, soft = false, base = TOP) {   // base: the undug surface colour
  const nx = g.nx, nz = g.nz, n = g.n, dx = g.dx;
  const vHash = new Float32Array(n), vStone = new Uint8Array(n);
  const shX = HOLE_ON && g === grid ? new Float32Array(n) : null, shZ = shX ? new Float32Array(n) : null, HX = shX ? new Float32Array(nx) : null, HZ = shX ? new Float32Array(nz) : null, _snL = new Float32Array(16), _snR = new Float32Array(16), _md = new Float32Array(16); let snapUsed = false, stairUsed = false, flipUsed = false;   // (SNAP: how far a wall point is slid sideways, m; its home place)
  const stOff = shX ? new Float32Array(n) : null;   // (STAIR: how far a wall point is drawn off its own cell's ground, m)
  for (let i = 0; i < n; i++) { vHash[i] = hash(i * 3 + 7 + seed); vStone[i] = hash(i * 5 + 11 + seed) > 0.985 ? 1 : 0; }
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), cols = new Float32Array(n * 3), uv = new Float32Array(n * 2), dl = new Float32Array(n * 3);
  for (let cz = 0; cz < nz; cz++) for (let cx = 0; cx < nx; cx++) {
    const i = cz * nx + cx;
    const x = cx === 0 ? X0 : cx === nx - 1 ? X1 : g.wx(cx), z = cz === 0 ? Z0 : cz === nz - 1 ? Z1 : g.wz(cz);
    pos[3 * i] = x; pos[3 * i + 2] = z; uv[2 * i] = x / 1.9; uv[2 * i + 1] = z / 1.9;
    if (HX) { HX[cx] = x; HZ[cz] = z; }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let cz = 0, k = 0; cz < nz - 1; cz++) for (let cx = 0; cx < nx - 1; cx++) {
    const a = cz * nx + cx, b = a + 1, c = a + nx, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aDirt', new THREE.BufferAttribute(dl, 3).setUsage(THREE.DynamicDrawUsage));   // how loose, topsoil share: the clods drawn in its surface
  const tdA = TREAD_ON && g === grid ? new Float32Array(n * 3) : null;   // the tread marks: the way the shoes ran (x, z) and how deep they pressed (0..1)
  if (tdA) geo.setAttribute('aTread', new THREE.BufferAttribute(tdA, 3).setUsage(THREE.DynamicDrawUsage));
  const ao = new Float32Array(n).fill(1);   // how much of the sky each point sees past the dirt round it (1: all of it)
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1).setUsage(THREE.DynamicDrawUsage));
  // where to look for dirt standing round a point: 8 ways, about 12 and 45 cm out (whole cells; diagonals a cell further apart)
  const AOX = [], AOZ = [], AOD = [];
  for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) for (const r of [0.12, 0.45]) {
    const o = Math.max(1, Math.round(r / dx / Math.hypot(ux, uz))); AOX.push(ux * o); AOZ.push(uz * o); AOD.push(o * dx * Math.hypot(ux, uz));
  }
  const AOR = Math.max(...AOX);
  // the drawn height of every point: the dirt's surface plus the ragged relief on loose dirt (see reliefAt)
  const hd = new Float32Array(n), FINE = dx < 0.07;
  for (let i = 0; i < n; i++) hd[i] = g.bank[i] + g.loose[i];
  // the drawn surface's height at a world point (lumps and landed clods sit on what is drawn, not on the bare grid)
  function drawnAt(x, z) {
    const fx = (x - g.x0) / dx, fz = (z - g.z0) / dx;
    const ix = Math.max(0, Math.min(nx - 2, Math.floor(fx))), iz = Math.max(0, Math.min(nz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix)), tz = Math.max(0, Math.min(1, fz - iz)), i = iz * nx + ix;
    return (hd[i] * (1 - tx) + hd[i + 1] * tx) * (1 - tz) + (hd[i + nx] * (1 - tx) + hd[i + nx + 1] * tx) * tz;
  }
  const idxA = new THREE.BufferAttribute(idx, 1); if (shX) idxA.setUsage(THREE.DynamicDrawUsage);
  geo.setIndex(idxA);
  // (SNAP: a quad is cut b to c. Where a slid wall steps against that cut the step's rib would stay; such a quad is
  // cut a to d instead: flip, one byte a quad; fq0, fq1: the quads of each row whose cut changed, till the upload)
  const NQ = nx - 1, flip = shX ? new Uint8Array(NQ * (nz - 1)) : null, fq0 = shX ? new Int32Array(nz - 1).fill(1e9) : null, fq1 = shX ? new Int32Array(nz - 1).fill(-1) : null; let fz0 = 1e9, fz1 = -1;
  if (shX) idxA.onUpload(() => { for (let z = Math.max(0, fz0); z <= fz1; z++) { fq0[z] = 1e9; fq1[z] = -1; } fz0 = 1e9; fz1 = -1; });
  const cutQuad = (x, z, w) => {
    const q = z * NQ + x; if (flip[q] === w) return;
    const a = z * nx + x, b = a + 1, c = a + nx, d = c + 1, k = 6 * q; flip[q] = w;
    if (w) { idx[k] = a; idx[k + 1] = c; idx[k + 2] = d; idx[k + 3] = a; idx[k + 4] = d; idx[k + 5] = b; } else { idx[k] = a; idx[k + 1] = c; idx[k + 2] = b; idx[k + 3] = b; idx[k + 4] = c; idx[k + 5] = d; }
    if (x < fq0[z]) fq0[z] = x; if (x > fq1[z]) fq1[z] = x; if (z < fz0) fz0 = z; if (z > fz1) fz1 = z;
  };
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((X0 + X1) / 2, 0, (Z0 + Z1) / 2), Math.hypot(X1 - X0, Z1 - Z0) * 0.75);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 }));
  mesh.userData.dirt = dirtSurface(THREE, mesh.material, { soil: SOILS, road: base === ROAD, ao: true, tread: !!tdA, wall: WALL_LOOK, wallColor: WALL_LOOK && WALL_LOOK[2] > 0 && base === TOP ? (WALL_LOOK[3] > 0 ? TOP.clone().multiplyScalar(WALL_LOOK[3]) : TOP_LOOSE.clone()) : null, wallColorDeep: TILL.clone().multiplyScalar(1 - CUT_DARK) });   // the yard's undug ground is packed road
  mesh.receiveShadow = true; mesh.castShadow = true;
  scene.add(mesh);

  const ring = [];
  for (let x = 0; x < nx - 1; x++) ring.push(x);
  for (let z = 0; z < nz - 1; z++) ring.push(z * nx + nx - 1);
  for (let x = nx - 1; x > 0; x--) ring.push((nz - 1) * nx + x);
  for (let z = nz - 1; z > 0; z--) ring.push(z * nx);
  const NS = ring.length, sGeo = new THREE.BufferGeometry(), sPos = new Float32Array(NS * 2 * 3), sIdx = [];
  for (let k = 0; k < NS; k++) { const a = 2 * k, b = 2 * ((k + 1) % NS); sIdx.push(a, a + 1, b, b, a + 1, b + 1); }
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage)); sGeo.setIndex(sIdx);
  const skirt = new THREE.Mesh(sGeo, new THREE.MeshStandardMaterial({ color: 0x3a332b, roughness: 1, side: THREE.DoubleSide }));
  skirt.frustumCulled = false; scene.add(skirt);
  function updateSkirt() {
    // the wall must close the gap both ways: dirt piled up at the edge, or a hole dug down at the edge (the ground outside sits at 0).
    // Where the edge is at ground level the frame round the grid shares its edge points, so there is no gap: the wall's top stays
    // just under the surface there (a 2 mm lip poking up draws as a dotted line from low angles)
    ring.forEach((i, k) => {
      const y = pos[3 * i + 1], top = y >= 0.02 ? y : y <= -0.02 ? 0 : y - 0.004;
      for (let j = 0; j < 2; j++) { sPos[6 * k + 3 * j] = pos[3 * i]; sPos[6 * k + 3 * j + 1] = j ? Math.min(y, 0) - 2.5 : top; sPos[6 * k + 3 * j + 2] = pos[3 * i + 2]; }
    });
    sGeo.getAttribute('position').needsUpdate = true; sGeo.computeVertexNormals();
    for (const f of onEdge) f();
  }
  const onEdge = [];
  // only the parts that really changed go to the graphics chip: each row is cut into 16-cell pieces, a piece is marked
  // when one of its points moved or changed colour, and stays marked until the chip has it (onUpload clears the marks)
  const NCH = (nx + 15) >> 4, chg = new Uint8Array(nz * NCH);
  let pz0 = 1e9, pz1 = -1;
  geo.getAttribute('position').onUpload(() => { if (pz0 <= pz1) chg.fill(0, pz0 * NCH, (pz1 + 1) * NCH); pz0 = 1e9; pz1 = -1; });
  function update() {
    let r = g.dirty;
    if (r.x0 > r.x1) return;
    // a point's broken-face shape (faceAt) depends on the bank FR cells round it: redraw that much further out
    if (FACE > 0) r = { x0: Math.max(0, r.x0 - FR), x1: Math.min(nx - 1, r.x1 + FR), z0: Math.max(0, r.z0 - FR), z1: Math.min(nz - 1, r.z1 + FR) };
    const rx = FACE > 0 || !(LIP > 0 || WALL_ROUGH > 0) ? 1 : 2;   // (the lip lowers a point by its neighbours, and its neighbours' normals follow it: one more ring when nothing else widened the redraw)
    const rxr = TRIM && g === grid ? Math.max(rx, TRIM[0] + TRIM[6] + 1) : rx;   // (the rim's slabs look TRIM[0] cells out for a drop, and their neighbours' normals follow them)
    let x0 = Math.max(0, r.x0 - rxr), x1 = Math.min(nx - 1, r.x1 + rxr), z0 = Math.max(0, r.z0 - rxr), z1 = Math.min(nz - 1, r.z1 + rxr);
    if (g === grid) { digPerf.cells += (x1 - x0 + 1) * (z1 - z0 + 1); digPerf.redraws++; }   // (tests: the pad's cells redrawn, sim.grainScoop().perf; audit 10 Dec, H1-3)
    const { bank, loose, ltop, orig, wet } = g, pr = pressed(g), twd = tdA ? treads(g) : null, gc = g.crack, lf = g.heave || null, tr = TEAR && g === grid ? g.tear || null : null, fr = FACE_LIVE && g === grid && g.fresh ? g.fresh : null;   // (no fresh field: no grain dig running, the old dig's faces are broken everywhere)   // (lf: the ground bulging over the dig's grains before it breaks, drawn only: js/graindig.js drape)   // pr: footing's pressed-ground record (track ruts)
    const ST = g.sandTop, SB = g.sandBot, LS = g.lsand;   // a sand pocket (only the pad has one)
    // (how much a cell's ground is slabs: firm ground the dig has pushed out of place and that is still at the surface,
    // bulged or not. Not the dug-out floor, not under loose dirt, not where the tracks have pressed it since)
    const tearK = tr ? (i, x, z) => { const t = tr[i]; if (!(t > 0)) return 0; const up = lf ? lf[i] : 0, L = loose[i]; if (pr && pr[i] - bank[i] - L > 0.002) return 0; const dc = up > 0.004 ? orig[i] - bank[i] - L - up : orig[i] - bank[i], e = Math.min(x, z, nx - 1 - x, nz - 1 - z); return t * (up > 0.002 ? 1 : 1 - smooth(0.004, 0.015, L)) * (1 - smooth(0.02, 0.05, dc)) * (e < 3 ? e / 3 : 1); } : null;   // (faded out over the pad's last three cells, as the relief is: the frame round the pad shares its edge points)
    // (how near a cell of standing ground is to a drop, 1 beside it to 0 past TRIM[0] cells: along the four grid
    // directions, the drop measured to what is drawn there, as the edge rules below do)
    const rimK = TRIM && g === grid ? (i, x, z) => {
      const L = loose[i]; if (L > 0.015 || (lf && lf[i] > 0.002)) return 0;
      const b0 = bank[i], dc = orig[i] - b0; if (dc > 0.05 || (pr && pr[i] - b0 - L > 0.002)) return 0;
      const R2 = TRIM[0] + TRIM[6], D = TRIM[3]; let n = 0;
      for (let a = 1; a <= R2 && !n; a++) {
        const d = Math.max(x - a >= 0 ? b0 - bkh(i - a) - loose[i - a] : 0, x + a < nx ? b0 - bkh(i + a) - loose[i + a] : 0, z - a >= 0 ? b0 - bkh(i - a * nx) - loose[i - a * nx] : 0, z + a < nz ? b0 - bkh(i + a * nx) - loose[i + a * nx] : 0);
        if (d > D) { n = a; _rd = d; }
      }
      if (!n) return 0;
      const zn = TRIM[6] > 0 ? vnoise3(pos[3 * i] / 0.5, 0.37, pos[3 * i + 2] / 0.5, 0x3c6f) : 0, R = (_rbig = TRIM[6] > 0 && zn > 0.2) ? R2 : TRIM[0];   // (stretches of rim half a metre or so long)
      if (n > R) return 0;
      const e = Math.min(x, z, nx - 1 - x, nz - 1 - z);
      return (1 - (n - 1) / R) * (TRIM[6] > 0 && !_rbig ? 0.3 + 0.7 * smooth(-0.5, -0.1, zn) : 1) * (1 - smooth(0.004, 0.015, L)) * (1 - smooth(0.02, 0.05, dc)) * (e < 3 ? e / 3 : 1);
    } : null;
    // (how far a rim cell has sunk, m: its piece's gap and bite. Call after rimK and tearPlate at the rim's piece size)
    const rimSink = (rk) => rk * (TRIM[1] * TEAR[3] * (1 - smooth(0, 0.3, _tp[0])) + (_rbig ? Math.max(1.6 * TRIM[2], TRIM[8] * _rd) : TRIM[2]) * rk * smooth(0.3, 0.8, (_tp[1] * 3.71) % 1) * (TRIM[7] > 0 ? smooth(0, TRIM[7], _tp[0]) : 1));
    // (the firm ground beside a point, for the three edge rules below: where the grain dig holds the drawn ground up over ground it has taken out (lf), the ground is as high as it is drawn. Read off the grid alone, the emptied block under the still-drawn ground was a cliff nobody sees: the flat ground beside it was dented as a broken edge, a row of black slots behind a curb all through the bite, 9 Dec)
    const sf = lf ? (j) => bank[j] + loose[j] + lf[j] : (j) => bank[j] + loose[j];   // (the surface as it is drawn before any roughness)
    const bkh = stOff ? (lf ? (j) => bank[j] + lf[j] + stOff[j] : (j) => bank[j] + stOff[j]) : lf ? (j) => bank[j] + lf[j] : (j) => bank[j], bkl = stOff ? (lf ? (j) => (lf[j] > 0 ? bank[j] + loose[j] + lf[j] : bank[j]) + stOff[j] : (j) => bank[j] + stOff[j]) : lf ? (j) => (lf[j] > 0 ? bank[j] + loose[j] + lf[j] : bank[j]) : (j) => bank[j];   // (stOff: a wall point STAIR moved counts at the height it is drawn, or a tooth taken out would still be crumbled as an edge and become a pit. The code checker, 9 Dec)   // (bkl: for the face and the wall's roughness, which read firm ground alone: under held-up ground the loose dirt counts too, it is drawn as ground. The code checker, 9 Dec)
    if (stOff && (STAIR > 0 || stairUsed)) {   // STAIR: the wall's narrow teeth out of the drawn ground, a little further out than the redraw
      const T = STAIR, e = T + 4, m = T + 3, ax0 = Math.max(e, x0 - m), ax1 = Math.min(nx - 1 - e, x1 + m), az0 = Math.max(e, z0 - m), az1 = Math.min(nz - 1 - e, z1 + m);
      let any = false, bx0 = 1e9, bx1 = -1, bz0 = 1e9, bz1 = -1; STAIR_STAT[0] = STAIR_STAT[1] = 0;
      for (let z = az0; z <= az1; z++) for (let x = ax0; x <= ax1; x++) {
        const i = z * nx + x; let off = 0;
        if (T > 0) {
          const mz = Math.abs(sf(i + 3 * nx) - sf(i - 3 * nx)), mx = Math.abs(sf(i + 3) - sf(i - 3));
          if (mz > 0.15 || mx > 0.15) {
            const ac = mz >= mx ? nx : 1, al = mz >= mx ? 1 : nx; let steep = 0, pv = sf(i - 3 * ac);
            for (let r = -2; r <= 3; r++) { const h = sf(i + r * ac); if (Math.abs(h - pv) > steep) steep = Math.abs(h - pv); pv = h; }
            if (steep >= 0.1) {   // a wall runs by: the middle height of the 2T + 1 points along it
              let c = 0;
              for (let k = -T; k <= T; k++) { const h = sf(i + k * al); let q = c++; while (q > 0 && _md[q - 1] > h) { _md[q] = _md[q - 1]; q--; } _md[q] = h; }
              off = _md[T] - sf(i);
            }
          }
        }
        if (off !== 0) { any = true; STAIR_STAT[0]++; if (Math.abs(off) > STAIR_STAT[1]) STAIR_STAT[1] = Math.abs(off); }
        if (off !== stOff[i]) { stOff[i] = off; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (z < bz0) bz0 = z; if (z > bz1) bz1 = z; }
      }
      if (bx0 <= bx1) { x0 = Math.min(x0, bx0 - 1); x1 = Math.max(x1, bx1 + 1); z0 = Math.min(z0, bz0 - 1); z1 = Math.max(z1, bz1 + 1); r = { x0: Math.min(r.x0, bx0), x1: Math.max(r.x1, bx1), z0: Math.min(r.z0, bz0), z1: Math.max(r.z1, bz1) }; }   // (their neighbours' normals follow them; the sky's shade and what lies on the ground follow r)
      if (any) stairUsed = true; else if (az0 <= e && ax0 <= e && az1 >= nz - 1 - e && ax1 >= nx - 1 - e) stairUsed = false;
    }
    const sfs = stOff ? (j) => sf(j) + stOff[j] : sf;   // (the surface with the wall's teeth out: what SNAP straightens)
    let sx0 = 1e9, sx1 = -1, sz0 = 1e9, sz1 = -1;   // (the points whose slide changed this redraw)
    if (shX && (SNAP > 0 || snapUsed)) {   // SNAP: where each wall point is drawn, a little further out than the redraw (a wall's line is read SNAP cells along it)
      const S = SNAP, e = Math.ceil(1.5 * S) + 6, ax0 = Math.max(e, x0 - S - 1), ax1 = Math.min(nx - 1 - e, x1 + S + 1), az0 = Math.max(e, z0 - S - 1), az1 = Math.min(nz - 1 - e, z1 + S + 1);
      // (a wall's line: where the ground crosses the level halfway between the wall's top and foot, read column by
      // column along the wall. cross(): that crossing in the column through j nearest p cells from j, into _snC)
      let _snC = 0;
      const cross = (j, ac, L, inc, p) => {
        const r0 = Math.floor(p); let best = 9;
        for (let r = r0 - 3; r <= r0 + 2; r++) {
          const ha = sfs(j + r * ac), hb = sfs(j + (r + 1) * ac);
          if (ha === hb || (hb > ha) !== inc || (ha - L) * (hb - L) > 0) continue;
          const q = r + (L - ha) / (hb - ha), d = Math.abs(q - p); if (d < best) { best = d; _snC = q; }
        }
        return best;
      };
      // (how far point i slides across the wall, m. ac: the grid step across the wall, al: along it. Every point of a
      // column within 1.5 cells of the wall's line slides alike, fading out over the next two; the line is smoothed
      // over the same number of columns each way, so a straight wall at any angle is left alone at its ends)
      const slide = (i, ac, al) => {
        let hi = -1e9, lo = 1e9, ih = 0, il = 0, steep = 0, pv = 0;
        for (let r = -3; r <= 3; r++) { const h = sfs(i + r * ac); if (h > hi) { hi = h; ih = r; } if (h < lo) { lo = h; il = r; } if (r > -3 && Math.abs(h - pv) > steep) steep = Math.abs(h - pv); pv = h; }
        if (hi - lo < 0.15 || steep < 0.1) return 0;
        const L = 0.5 * (hi + lo), inc = ih > il;
        if (cross(i, ac, L, inc, 0) > 3.5) return 0;
        const c0 = _snC, w0 = Math.min(1, (3.5 - Math.abs(c0)) / 2); if (!(w0 > 0)) return 0;
        let kl = 0, kr = 0;
        for (let side = 0; side < 2; side++) {
          const st = side ? al : -al, out = side ? _snR : _snL; let prev = c0, k = 1;
          for (; k <= S; k++) { if (cross(i + k * st, ac, L, inc, prev) > 1.5) break; out[k] = _snC; prev = _snC; }
          if (side) kr = k - 1; else kl = k - 1;
        }
        const K = Math.min(kl, kr); if (K < 1) return 0;
        let sum = (K + 1) * c0, w = K + 1;
        for (let k = 1; k <= K; k++) { const wk = K + 1 - k; sum += wk * (_snL[k] + _snR[k]); w += 2 * wk; }
        return Math.max(-0.9, Math.min(0.9, sum / w - c0)) * w0 * dx;
      };
      let any = false; SNAP_STAT[0] = SNAP_STAT[1] = SNAP_STAT[2] = 0; sx0 = 1e9; sx1 = -1; sz0 = 1e9; sz1 = -1;
      for (let z = az0; z <= az1; z++) for (let x = ax0; x <= ax1; x++) {
        const i = z * nx + x; let mx2 = 0, mz2 = 0;
        if (S > 0) {
          const mz = Math.abs(sfs(i + 3 * nx) - sfs(i - 3 * nx)), mx = Math.abs(sfs(i + 3) - sfs(i - 3));   // (which way the wall runs: by the ground three cells each side)
          if (mz > 0.15 || mx > 0.15) { SNAP_STAT[0]++; if (mz >= mx) mz2 = slide(i, nx, 1); else mx2 = slide(i, 1, nx); }
        }
        if (mx2 !== 0 || mz2 !== 0) { any = true; SNAP_STAT[1]++; SNAP_STAT[2] = Math.max(SNAP_STAT[2], Math.abs(mx2), Math.abs(mz2)); }
        if (mx2 !== shX[i] || mz2 !== shZ[i]) {
          shX[i] = mx2; shZ[i] = mz2; pos[3 * i] = HX[x] + mx2; pos[3 * i + 2] = HZ[z] + mz2; chg[z * NCH + (x >> 4)] = 1; if (z < pz0) pz0 = z; if (z > pz1) pz1 = z;
          if (x < sx0) sx0 = x; if (x > sx1) sx1 = x; if (z < sz0) sz0 = z; if (z > sz1) sz1 = z;
        }
      }
      if (any) snapUsed = true; else if (az0 <= e && ax0 <= e && az1 >= nz - 1 - e && ax1 >= nx - 1 - e) snapUsed = false;
    }
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {   // drawn heights first: the normals below need the neighbours'
      const i = z * nx + x, L = loose[i]; let s = bank[i] + L;
      if (shX) { pos[3 * i] = HX[x]; pos[3 * i + 2] = HZ[z]; }   // (the noise below reads a point's home place)
      if (stOff) s += stOff[i];
      const up = lf ? lf[i] : 0;
      let a = L > 0.015 && RELIEF > 0 && !(up > 0.002) ? RELIEF * smooth(0.015, 0.12, L) : 0;
      if (a > 0) {
        const e = Math.min(x, z, nx - 1 - x, nz - 1 - z); if (e < 3) a *= e / 3;
        if (pr) { const d = pr[i] - s; if (d > 0.002) a *= Math.max(0, 1 - d / 0.02); }   // pressed by the tracks: flattened
      }
      hd[i] = (a > 0 ? s + a * reliefAt(pos[3 * i], pos[3 * i + 2], s, FINE) : s) + up;
      // a firm cut face near this point: broken top edge, rubble at its foot (faceAt). Not on loose dirt (it has the relief),
      // not where the tracks pressed it, faded at the grid's edge
      const fm = FACE > 0 && !(up > 0.002) ? (1 - smooth(0.015, 0.12, L)) * (fr ? fr[i] : 1) : 0;   // (fr: only where the dig is breaking the ground, FACE_LIVE)
      if (fm > 0) {
        const b0 = stOff ? bank[i] + stOff[i] : bank[i]; let up = 0, dn = 0, sl = 0;   // the face's rise and drop beside it (the outer ring counts half: the edge crumbles most)
        for (let dz = -FR; dz <= FR; dz++) {
          const zz = z + dz; if (zz < 0 || zz >= nz) continue;
          for (let dx2 = -FR; dx2 <= FR; dx2++) {
            const xx = x + dx2; if (xx < 0 || xx >= nx) continue;
            const far = Math.abs(dz) > 1 || Math.abs(dx2) > 1, dd = (bkl(zz * nx + xx) - b0) * (far ? 0.5 : 1);
            if (!far && (dz === 0 || dx2 === 0)) { const g1 = Math.abs(dd) / dx; if (g1 > sl) sl = g1; }
            if (dd > up) up = dd; else if (-dd > dn) dn = -dd;
          }
        }
        const k = Math.max(smooth(0.06, 0.2, Math.max(up, dn)), smooth(0.4, 0.6, sl)) * fm;
        if (k > 0) {
          let w = k; const e = Math.min(x, z, nx - 1 - x, nz - 1 - z); if (e < 3) w *= e / 3;
          if (pr) { const d = pr[i] - s; if (d > 0.002) w *= Math.max(0, 1 - d / 0.02); }
          if (w > 0) hd[i] += w * faceAt(pos[3 * i], pos[3 * i + 2], b0, up, dn, sl);
        }
      }
      if (LIP > 0 && L < 0.015 && !(up > 0.002) && x > 0 && z > 0 && x < nx - 1 && z < nz - 1) {   // firm ground over a drop: crumbled, unevenly, fading out as loose dirt or the bulge covers it (no jump)
        const b0 = stOff ? bank[i] + stOff[i] : bank[i], dr = Math.max(b0 - bkh(i - 1) - loose[i - 1], b0 - bkh(i + 1) - loose[i + 1], b0 - bkh(i - nx) - loose[i - nx], b0 - bkh(i + nx) - loose[i + nx]);
        if (dr > 0.06) { const lw = Math.max(0.11, 2.2 * dx); hd[i] -= LIP * 0.045 * smooth(0.06, 0.2, dr) * (1 - smooth(0.004, 0.015, L)) * (1 - smooth(0.0005, 0.002, up)) * Math.max(0, (warpXZ(pos[3 * i], pos[3 * i + 2]), vnoise3(_fw[0] / lw, b0 / 0.2, _fw[1] / lw, 0x6d2f)) + 0.35 * (vHash[i] - 0.5) + 0.25); }
      }
      if (WALL_ROUGH > 0 && L < 0.015 && !(up > 0.002) && x > 2 && z > 2 && x < nx - 3 && z < nz - 3) {
        const b0 = stOff ? bank[i] + stOff[i] : bank[i], g1 = Math.max(Math.abs(bkl(i - 1) - b0), Math.abs(bkl(i + 1) - b0), Math.abs(bkl(i - nx) - b0), Math.abs(bkl(i + nx) - b0)) / dx;
        if (g1 > 0.35) hd[i] += WALL_ROUGH * smooth(0.35, 1.0, g1) * (warpXZ(pos[3 * i], pos[3 * i + 2]), 0.6 * vnoise3(_fw[0] / 0.08, b0 / 0.07, _fw[1] / 0.08, 0x4d2f) + 0.4 * vnoise3(_fw[0] / 0.19, b0 / 0.21, _fw[1] / 0.19, 0x61b7));
      }
      if (tearK || rimK) {   // slabs: lifted, tilted, a gap between them; at the hole's rim sinking toward it
        const rk = rimK ? rimK(i, x, z) : 0, k = Math.max(tearK ? tearK(i, x, z) : 0, rk * (TRIM ? TRIM[5] : 0));
        if (rk > 0) {   // the rim's own small pieces: gaps, and a bite where a piece has sunk
          tearPlate(pos[3 * i], pos[3 * i + 2], _rbig ? 3 * TRIM[4] : TRIM[4]);
          hd[i] -= rimSink(rk);
        }
        if (k > 0) {
          tearAt(pos[3 * i], pos[3 * i + 2]);
          const gp = 1 - smooth(0, TEAR[4], _tp[0]);
          hd[i] += k * ((TEAR[1] * (0.2 + 0.8 * _tp[1]) + TEAR[2] * _tp[2]) * (1 - gp) - TEAR[3] * gp);
        }
      }
    }
    if (flip && (snapUsed || flipUsed)) {   // SNAP: which way each quad round a slid point is cut: the cut joins the two corners nearer in height, so it runs along the wall
      const qx0 = Math.max(0, Math.min(x0, sx0) - 1), qx1 = Math.min(NQ - 1, Math.max(x1, sx1)), qz0 = Math.max(0, Math.min(z0, sz0) - 1), qz1 = Math.min(nz - 2, Math.max(z1, sz1)); let any = false;
      for (let z = qz0; z <= qz1; z++) for (let x = qx0; x <= qx1; x++) {
        const a = z * nx + x, b = a + 1, c = a + nx, d = c + 1; let w = 0;
        if (shX[a] !== 0 || shZ[a] !== 0 || shX[b] !== 0 || shZ[b] !== 0 || shX[c] !== 0 || shZ[c] !== 0 || shX[d] !== 0 || shZ[d] !== 0) w = Math.abs(hd[a] - hd[d]) + 0.02 < Math.abs(hd[b] - hd[c]) ? 1 : 0;
        if (w) any = true;
        cutQuad(x, z, w);
      }
      if (any) flipUsed = true; else if (qx0 === 0 && qz0 === 0 && qx1 === NQ - 1 && qz1 === nz - 2) flipUsed = false;
      if (fz0 <= fz1) { idxA.clearUpdateRanges(); for (let z = fz0; z <= fz1; z++) if (fq0[z] <= fq1[z]) idxA.addUpdateRange(6 * (z * NQ + fq0[z]), 6 * (fq1[z] - fq0[z] + 1)); idxA.needsUpdate = true; }
    }
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = z * nx + x, s = hd[i];
      const o = 3 * i, p1 = pos[o + 1], n0 = nor[o], n1 = nor[o + 1], n2 = nor[o + 2], c0 = cols[o], c1 = cols[o + 1], c2 = cols[o + 2], d0 = dl[o], d1 = dl[o + 1], d2 = dl[o + 2];
      pos[3 * i + 1] = s;
      const sl = x > 0 ? hd[i - 1] : s, sr = x < nx - 1 ? hd[i + 1] : s;
      const sd = z > 0 ? hd[i - nx] : s, su = z < nz - 1 ? hd[i + nx] : s;
      let gx = (sl - sr) / (2 * dx), gz = (sd - su) / (2 * dx);
      if (RIM_ON && loose[i] < 0.015 && !(lf && lf[i] > 0.002)) {
        const a = (sl - s) / dx, b = (s - sr) / dx, c = (sd - s) / dx, e = (s - su) / dx;
        if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(e)) > 1) { gx = a * b > 0 ? (Math.abs(a) < Math.abs(b) ? a : b) : 0; gz = c * e > 0 ? (Math.abs(c) < Math.abs(e) ? c : e) : 0; }
      }
      const l = Math.hypot(gx, 1, gz);
      nor[3 * i] = gx / l; nor[3 * i + 1] = 1 / l; nor[3 * i + 2] = gz / l;
      // colour: black topsoil over brown clay till, stones in the till, fresh cuts damp, loose dirt by what it came from
      const d = (lf && lf[i] > 0.004 ? orig[i] - bank[i] - loose[i] - lf[i] : orig[i] - bank[i]) - (stOff ? stOff[i] : 0), t = LOOK12 ? smooth(0.2, 0.5, d) : smooth(0.25, 0.37, d);   // (bulged ground: as deep as it is drawn, not as deep as the grid under it has been emptied)
      let cr = base.r + (TILL.r - base.r) * t, cg = base.g + (TILL.g - base.g) * t, cb = base.b + (TILL.b - base.b) * t;
      const sb = ST && ST[i] < 1e8 ? smooth(ST[i] - 0.03, ST[i] + 0.03, d) * (1 - smooth(SB[i] - 0.03, SB[i] + 0.03, d)) : 0;   // cut into the sand pocket
      if (sb > 0) { cr += (SAND.r - cr) * sb; cg += (SAND.g - cg) * sb; cb += (SAND.b - cb) * sb; }
      if (vStone[i] && d > 0.42 && sb < 0.5) { cr = (cr + STONE.r) / 2; cg = (cg + STONE.g) / 2; cb = (cb + STONE.b) / 2; }
      const wk = (1 - 0.38 * wet[i] * t) * (CUT_DARK > 0 ? 1 - CUT_DARK * smooth(0.01, 0.06, d) : 1);
      cr *= wk; cg *= wk; cb *= wk;
      if (LIP > 0 && loose[i] < 0.015 && !(lf && lf[i] > 0.002)) {   // the crumbled lip: some of its points in the dug dirt's colour
        const dr = s - Math.min(sl, sr, sd, su);
        if (dr > 0.06) { const f = Math.min(1, LIP) * 0.8 * smooth(LIPC[0], LIPC[1], hash(i * 7 + 3 + seed)) * smooth(0.06, 0.15, dr) * (1 - smooth(0.004, 0.015, loose[i])) * (1 - smooth(0.0005, 0.002, lf ? lf[i] : 0)); cr += (TOP_LOOSE.r - cr) * f; cg += (TOP_LOOSE.g - cg) * f; cb += (TOP_LOOSE.b - cb) * f; }
        else if (LIPC[2] > 0 && x > 1 && z > 1 && x < nx - 2 && z < nz - 2) {   // one cell back from the lip
          const dr2 = s - Math.min(hd[i - 2], hd[i + 2], hd[i - 2 * nx], hd[i + 2 * nx], hd[i - nx - 1], hd[i - nx + 1], hd[i + nx - 1], hd[i + nx + 1]);
          if (dr2 > 0.06) { const f = Math.min(1, LIP) * LIPC[2] * (0.35 + 0.65 * hash(i * 11 + 5 + seed)) * smooth(0.06, 0.15, dr2) * (1 - smooth(0.004, 0.015, loose[i])) * (1 - smooth(0.0005, 0.002, lf ? lf[i] : 0)); cr += (TOP_LOOSE.r - cr) * f; cg += (TOP_LOOSE.g - cg) * f; cb += (TOP_LOOSE.b - cb) * f; }
        }
      }
      let L = lf && lf[i] > 0.004 ? 0 : loose[i], T = ltop[i], S = LS[i], lc = 0;   // (bulged ground wears its own top, not the loose dirt under it)
      if (soft) {   // coarse cells: let a pile's colour reach half a cell past its foot, so the edge isn't a row of saw teeth
        const nL = (x > 0 ? loose[i - 1] : 0) + (x < nx - 1 ? loose[i + 1] : 0) + (z > 0 ? loose[i - nx] : 0) + (z < nz - 1 ? loose[i + nx] : 0);
        if (0.15 * nL > L) { const nT = (x > 0 ? ltop[i - 1] : 0) + (x < nx - 1 ? ltop[i + 1] : 0) + (z > 0 ? ltop[i - nx] : 0) + (z < nz - 1 ? ltop[i + nx] : 0); L = 0.15 * nL; T = 0.15 * nT; S = 0.15 * ((x > 0 ? LS[i - 1] : 0) + (x < nx - 1 ? LS[i + 1] : 0) + (z > 0 ? LS[i - nx] : 0) + (z < nz - 1 ? LS[i + nx] : 0)); }   // and its sand (checker: a brown ring round sand heaps)
      }
      if (L > 0) {
        const f = T / L, cover = Math.min(1, L / 0.008); lc = cover;   // a crisp toe: 8 mm of loose dirt already hides the ground
        let lr = TILL_LOOSE.r + (TOP_LOOSE.r - TILL_LOOSE.r) * f, lg = TILL_LOOSE.g + (TOP_LOOSE.g - TILL_LOOSE.g) * f, lb = TILL_LOOSE.b + (TOP_LOOSE.b - TILL_LOOSE.b) * f;
        if (S > 0) { const fs = Math.min(1, S / L); lr += (SAND_LOOSE.r - lr) * fs; lg += (SAND_LOOSE.g - lg) * fs; lb += (SAND_LOOSE.b - lb) * fs; }
        cr += (lr - cr) * cover; cg += (lg - cg) * cover; cb += (lb - cb) * cover;
      }
      if (gc) {   // a crack opening behind a trench wall: dark (55 to 85 percent) from the moment it opens, its edge cells a bit less
        let cv = gc[i], cf = 1;
        if (!(cv > 0)) { cv = Math.max(x > 0 ? gc[i - 1] : 0, x < nx - 1 ? gc[i + 1] : 0, z > 0 ? gc[i - nx] : 0, z < nz - 1 ? gc[i + nx] : 0); cf = 0.6; }
        if (cv > 0) { const k = 1 - cf * (0.55 + 0.3 * cv); cr *= k; cg *= k; cb *= k; }
      }
      if (tearK || rimK) {   // slabs: the gaps show the dirt under the top, each slab a touch lighter or darker
        const rk = rimK ? rimK(i, x, z) : 0, k = Math.max(tearK ? tearK(i, x, z) : 0, rk * (TRIM ? TRIM[5] : 0));
        if (rk > 0) {   // a sunk piece of the rim and the gaps show the dug dirt
          tearPlate(pos[3 * i], pos[3 * i + 2], _rbig ? 3 * TRIM[4] : TRIM[4]);
          const f = TRIM[9] > 0 ? Math.min(1, TRIM[9] * smooth(0.015, 0.05, rimSink(rk))) : Math.min(1, rk * (0.8 * TRIM[1] * (1 - smooth(0, 0.3, _tp[0])) + 0.8 * rk * smooth(0.3, 0.8, (_tp[1] * 3.71) % 1) * (TRIM[7] > 0 ? smooth(0, TRIM[7], _tp[0]) : 1)));   // (TRIM[9]: dark only where the ground has really dropped. By nearness it was "stains spreading onto the flat ground with no drop under them, airbrushed", cold checkers 69, 70)
          cr += (TOP_LOOSE.r - cr) * f; cg += (TOP_LOOSE.g - cg) * f; cb += (TOP_LOOSE.b - cb) * f;
        }
        if (k > 0) {
          tearAt(pos[3 * i], pos[3 * i + 2]);
          const gp = 1 - smooth(0, TEAR[4], _tp[0]), gc2 = 1 - smooth(0, TEAR[4] * (TEAR[9] || 1), _tp[0]), k2 = Math.min(1, 1.5 * k), f = Math.min(1, k2 * gc2 * TEAR[5] + TEAR[6] * smooth(0.3, 1, k) * (1 - gc2)), sh = (1 + 0.2 * k * (((_tp[1] * 5.37) % 1) - 0.5)) * (1 - TEAR[7] * k2 * gp);
          cr = (cr + (TOP_LOOSE.r - cr) * f) * sh; cg = (cg + (TOP_LOOSE.g - cg) * f) * sh; cb = (cb + (TOP_LOOSE.b - cb) * f) * sh;
        }
      }
      // a gentle light/dark mottle per point (the clods and cracks themselves are drawn in the surface: js/dirtlook.js);
      // ground pressed by the tracks reads darker
      const v = (0.9 - 0.12 * lc + (0.2 + 0.2 * lc) * vHash[i]) * (pr ? pressShade(pr[i] - bank[i] - loose[i]) : 1);
      cols[3 * i] = cr * v; cols[3 * i + 1] = cg * v; cols[3 * i + 2] = cb * v;
      if (tdA) { const hh = twd ? twd[i] : NaN, dp = pr && hh === hh ? pr[i] - bank[i] - loose[i] : 0, kt = dp > 0.0005 && dp < 0.2 ? smooth(0.0005, 0.003, dp) : 0;
        tdA[3 * i] = kt > 0 ? Math.cos(hh) : 0; tdA[3 * i + 1] = kt > 0 ? -Math.sin(hh) : 0; if (tdA[3 * i + 2] !== kt) { tdA[3 * i + 2] = kt; chg[z * NCH + (x >> 4)] = 1; if (z < pz0) pz0 = z; if (z > pz1) pz1 = z; } }
      dl[o] = S > 0 && L > 0 ? lc * (1 - 0.8 * Math.min(1, S / L)) : lc; dl[o + 1] = L > 0 ? Math.min(1, T / L) : 0; dl[o + 2] = 1 - t;   // the undug ground: its own surface layer, or cut into the till
      if (shX) { pos[o] = HX[x] + shX[i]; pos[o + 2] = HZ[z] + shZ[i]; }
      if (pos[o + 1] !== p1 || nor[o] !== n0 || nor[o + 1] !== n1 || nor[o + 2] !== n2 || cols[o] !== c0 || cols[o + 1] !== c1 || cols[o + 2] !== c2 || dl[o] !== d0 || dl[o + 1] !== d1 || dl[o + 2] !== d2) {
        chg[z * NCH + (x >> 4)] = 1; if (z < pz0) pz0 = z; if (z > pz1) pz1 = z;
      }
    }
    // shade from the dirt's own shape: for each of 8 ways, the steepest dirt standing round the point; the sky's soft light
    // reaching it falls as cos^2 of that horizon (a hollow, a pile's foot, a trench floor, the gap under a lump see less sky).
    // For the sky's light only: the sun has its own shadows. Worked out again only round what changed
    const xa = Math.max(0, r.x0 - AOR), xb = Math.min(nx - 1, r.x1 + AOR), za = Math.max(0, r.z0 - AOR), zb = Math.min(nz - 1, r.z1 + AOR);
    for (let z = za; z <= zb; z++) for (let x = xa; x <= xb; x++) {
      const i = z * nx + x, s = hd[i];   // the drawn surface: the relief's creases see less sky too
      let occ = 0;
      for (let k = 0; k < 16; k += 2) {
        let best = 0;
        for (let m = k; m < k + 2; m++) {
          const xx = x + AOX[m], zz = z + AOZ[m];
          const out = xx < 0 || zz < 0 || xx >= nx || zz >= nz, j = zz * nx + xx;
          const dh = (out ? 0 : hd[j]) - s;   // past the grid: the untouched ground round it, at 0
          if (dh > 0) { const d = AOD[m], s2 = dh * dh / (dh * dh + d * d); if (s2 > best) best = s2; }
        }
        occ += best;
      }
      const v = 1 - AO_K * occ / 8;
      if (Math.abs(v - ao[i]) > 0.004) { ao[i] = v; chg[z * NCH + (x >> 4)] = 1; if (z < pz0) pz0 = z; if (z > pz1) pz1 = z; }
    }
    const A = ['position', 'normal', 'color', 'aDirt'].concat(tdA ? ['aTread'] : []).map((name) => geo.getAttribute(name)), aAO = geo.getAttribute('aAO');
    for (const a of A) a.clearUpdateRanges();
    aAO.clearUpdateRanges();
    for (let z = pz0; z <= pz1; z++) for (let c = 0; c < NCH; c++) {   // one range per run of marked pieces in a row
      if (!chg[z * NCH + c]) continue;
      let e = c; while (e + 1 < NCH && chg[z * NCH + e + 1]) e++;
      const start = z * nx + c * 16, count = Math.min(nx, e * 16 + 16) - c * 16;
      for (const a of A) a.addUpdateRange(start * 3, count * 3);
      aAO.addUpdateRange(start, count);
      c = e;
    }
    if (pz0 <= pz1) { for (const a of A) a.needsUpdate = true; aAO.needsUpdate = true; }
    if (x0 === 0 || z0 === 0 || x1 === nx - 1 || z1 === nz - 1) updateSkirt();
    for (const f of onDirty) f(r);
    g.dirty = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  }
  const onDirty = [];   // more drawing to redo where the dirt changed: f(dirty rectangle in cells)
  // (tests only. wallReset: every wall rule's field cleared and every point home, before a setting is changed by hand.
  // wallStats: what the wall rules hold now, with no redraw, and what is DRAWN: the area of the pad's steep triangles
  // (over 60 degrees), and of those among them that face ALONG the wall they stand in, the sides of teeth and steps)
  const wallReset = () => {
    if (!shX) return;
    stOff.fill(0); shX.fill(0); shZ.fill(0); snapUsed = stairUsed = flipUsed = false;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const i = z * nx + x; pos[3 * i] = HX[x]; pos[3 * i + 2] = HZ[z]; }
    for (let z = 0; z < nz - 1; z++) for (let x = 0; x < NQ; x++) cutQuad(x, z, 0);
    idxA.clearUpdateRanges(); idxA.needsUpdate = true; chg.fill(1); pz0 = 0; pz1 = nz - 1;
  };
  const wallStats = () => {
    const o = { off: 0, slid: 0, cut: 0, steep: 0, along: 0 }; if (!shX) return o;
    const { bank, loose } = g, lf = g.heave || null, h = (j) => bank[j] + loose[j] + (lf ? lf[j] : 0) + stOff[j];
    for (let i = 0; i < n; i++) { if (stOff[i] !== 0) o.off++; if (shX[i] !== 0 || shZ[i] !== 0) o.slid++; }
    for (let q = 0; q < flip.length; q++) if (flip[q]) o.cut++;
    for (let z = 4; z < nz - 5; z++) for (let x = 4; x < nx - 5; x++) {
      const q = z * NQ + x, i = z * nx + x; if (Math.abs(hd[i] - hd[i + nx + 1]) < 0.05 && Math.abs(hd[i + 1] - hd[i + nx]) < 0.05) continue;
      const alongX = Math.abs(h(i + 3 * nx) - h(i - 3 * nx)) >= Math.abs(h(i + 3) - h(i - 3));
      for (let t = 0; t < 2; t++) {
        const A = 3 * idx[6 * q + 3 * t], B = 3 * idx[6 * q + 3 * t + 1], C = 3 * idx[6 * q + 3 * t + 2];
        const ux = pos[B] - pos[A], uy = pos[B + 1] - pos[A + 1], uz = pos[B + 2] - pos[A + 2], vx = pos[C] - pos[A], vy = pos[C + 1] - pos[A + 1], vz = pos[C + 2] - pos[A + 2];
        const nX = uy * vz - uz * vy, nY = uz * vx - ux * vz, nZ = ux * vy - uy * vx, l = Math.hypot(nX, nY, nZ); if (!(l > 0) || Math.abs(nY) / l > 0.5) continue;
        o.steep += l / 2; if (alongX ? Math.abs(nX) > Math.abs(nZ) : Math.abs(nZ) > Math.abs(nX)) o.along += l / 2;
      }
    }
    return o;
  };
  return { g, pos, mesh, skirt, update, vHash, onEdge, onDirty, base, drawnAt, hd, cols, dl, ao, stOff, wallReset, wallStats };
}
const padPatch = groundPatch(grid, -HALF, HALF, -HALF, HALF);
const yardPatch = groundPatch(yard, YARD.x0, YARD.x1, YARD.z0, YARD.z1, 1e6, true, ROAD);   // the yard: stripped ground packed by the trucks, like the roads into it
const vHash = padPatch.vHash;
const pilesPatch = groundPatch(piles, PILES.x0, PILES.x1, PILES.z0, PILES.z1, 2e6, true, STRIP);   // on the stripped ground north of the pad
// the yard's piles drawn finer, lumpy with clods (js/pileskin.js; ?skin=0 off): 3.3 cm points on a desktop, 5 cm on phones
const pileSkin = Q.get('skin') === '0' ? null : makePileSkin(THREE, scene, yardPatch, { sub: LITE || TOUCH ? 2 : 3, perFrame: LITE || TOUCH ? 2 : 4, budget: LITE || TOUCH ? 2 : 3,
  a: Q.has('skinA') ? Q.get('skinA').split(',').map(Number) : null, c: Q.has('skinC') ? Q.get('skinC').split(',').map(Number) : null, dark: Q.has('skinD') ? +Q.get('skinD') : null, tilt: Q.has('skinT') ? +Q.get('skinT') : null, mode: Q.has('skinM') ? +Q.get('skinM') : null, keep: Q.has('skinK') ? +Q.get('skinK') : null,
  crack: Q.has('skinX') ? +Q.get('skinX') : null, push: Q.has('skinP') ? +Q.get('skinP') : null,
  bulge: Q.has('bulge') ? Q.get('bulge').split(',').map(Number) : null,
  colour: Q.has('pcol') ? (([d, m, u, y]) => ({ damp: d, mottle: m, sub: u, dry: y }))(Q.get('pcol').split(',').map(Number)) : null });
if (pileSkin) { const flat = yardPatch.drawnAt; yardPatch.drawnAt = (x, z) => (x < YARD.x0 || x > YARD.x1 || z < YARD.z0 || z > YARD.z1 ? flat(x, z) : pileSkin.surfaceAt(x, z)); }   // lumps and resting clods sit on the skin
// the same clod skin over loose dirt on the pad, where the digging is (the owner 12 Dec, on his phone: dirt spilled beside the
// machine stood as a smooth pale cone; the yard's piles had clods, the pad's had none). ?padskin=0 off
const padSkin = Q.get('padskin') === '1' && pileSkin ? makePileSkin(THREE, scene, padPatch, { sub: LITE || TOUCH ? 2 : 3, perFrame: LITE || TOUCH ? 2 : 4, budget: LITE || TOUCH ? 2 : 3, order: Q.has('skinorder') ? +Q.get('skinorder') : -1 }) : null;
if (padSkin) { const flat = padPatch.drawnAt; padPatch.drawnAt = (x, z) => (x < -HALF || x > HALF || z < -HALF || z > HALF ? flat(x, z) : padSkin.surfaceAt(x, z)); }
const skinMs = { pad: 0, n: 0 };   // (tests: the pad skin's build time, sim.padSkin())
function updateGround() { padPatch.update(); yardPatch.update(); pilesPatch.update(); if (pileSkin) pileSkin.update(); if (padSkin) { const t0 = performance.now(); padSkin.update(); skinMs.pad += performance.now() - t0; skinMs.n++; } }

// ------------------------------------------------------------------ surroundings: stripped site, dry grass, trees
// 0 = stripped site (the pad, the dump yard, the pile area and a margin round them), 1 = dry grass; the drawn ground and groundAt() share it
// stripped haul roads (where the trucks drive): out along z -35, back along z -17, and the yard's turning area and loop
const ROADS = [[-6, 125, -37, -33], [14, 125, -19, -15], [YARD.x0 - 2, YARD.x1 + 12, YARD.z0 - 19, YARD.z0 - 1], [YARD.x1 + 8, YARD.x1 + 12, YARD.z0 - 19, YARD.z1 + 3]];
function grassT(x, z) {
  const w = 3 * Math.sin(x * 0.21) * Math.cos(z * 0.17), r = Math.max(Math.abs(x), Math.abs(z)) + w;
  const dy = Math.hypot(Math.max(YARD.x0 - x, 0, x - YARD.x1), Math.max(YARD.z0 - z, 0, z - YARD.z1)) + 0.6 * w;
  const dq = Math.hypot(Math.max(PILES.x0 - x, 0, x - PILES.x1), Math.max(PILES.z0 - z, 0, z - PILES.z1)) + 0.6 * w;
  let t = Math.min(smooth(22, 29, r), smooth(3, 9, dy), smooth(3, 9, dq));
  for (const [x0, x1, z0, z1] of ROADS) t = Math.min(t, smooth(0.5, 3.5, Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) + 0.3 * w));
  return t;
}
const outerY = (x, z) => grassT(x, z) * (0.25 * (Math.sin(x * 0.05) + Math.cos(z * 0.043)) - 0.004);
{
  const S = 416, SEG = 208, geo = new THREE.PlaneGeometry(S, S, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const p = geo.getAttribute('position'), cols = new Float32Array(p.count * 3), uv = geo.getAttribute('uv');
  const GRASS = col('#b09a55'), GRASS2 = col('#8c9447');
  const vn = (x, z, s, o) => {   // smooth value noise on an s-metre lattice (blends the 4 corners, so no square blocks)
    const X = x / s, Z = z / s, ix = Math.floor(X), iz = Math.floor(Z), fx = smooth(0, 1, X - ix), fz = smooth(0, 1, Z - iz), H = (a, b) => hash(a * 31 + b * 17 + o);
    return (H(ix, iz) * (1 - fx) + H(ix + 1, iz) * fx) * (1 - fz) + (H(ix, iz + 1) * (1 - fx) + H(ix + 1, iz + 1) * fx) * fz;
  };
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), z = p.getZ(k);
    const t = grassT(x, z), h = hash(k * 13 + 5), g2 = smooth(0.25, 0.75, (vn(x, z, 9, 0) + 0.5 * vn(x, z, 3, 7001)) / 1.5);
    const gr = GRASS.r + (GRASS2.r - GRASS.r) * g2, gg = GRASS.g + (GRASS2.g - GRASS.g) * g2, gb = GRASS.b + (GRASS2.b - GRASS.b) * g2;
    const v = 0.9 + 0.2 * h;
    let rd = 1;   // 0 on a haul road, 1 off it: roads packed lighter and greyer than the stripped ground beside them
    for (const [x0, x1, z0, z1] of ROADS) rd = Math.min(rd, smooth(0.3, 2.5, Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1))));
    let sr = ROAD.r + (STRIP.r - ROAD.r) * rd, sg = ROAD.g + (STRIP.g - ROAD.g) * rd, sb = ROAD.b + (STRIP.b - ROAD.b) * rd;
    // the pad's topsoil runs on past its edge and gives way to the stripped ground raggedly, 1 to 5 m out (a ruler-straight
    // colour line round the pad read as a dark square laid on the ground); roads stay roads
    const dp = Math.hypot(Math.max(-HALF - x, 0, x - HALF), Math.max(-HALF - z, 0, z - HALF));
    const tp = (1 - smooth(0, 1, (dp - 1 - 4 * vn(x, z, 5, 4243)) / 1.5)) * rd;
    sr += (TOP.r - sr) * tp; sg += (TOP.g - sg) * tp; sb += (TOP.b - sb) * tp;
    cols[3 * k] = (sr + (gr - sr) * t) * v; cols[3 * k + 1] = (sg + (gg - sg) * t) * v; cols[3 * k + 2] = (sb + (gb - sb) * t) * v;
    p.setY(k, outerY(x, z));
    uv.setXY(k, x / 1.9, z / 1.9);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const undug = (n) => new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3);   // aDirt: undug, its own topsoil surface
  geo.setAttribute('aDirt', undug(p.count));
  // the photo soils carry on past the pad's and the yard's edges and fade out 2.5 to 6.5 m out, so the grain doesn't
  // change at an edge (the yard's undug ground is packed road). The pad's rectangle runs on north over the pile area
  // (the look takes two rectangles; the pile area lies inside the pad's width, 4 m off its edge)
  const nearPad = { soil: SOILS, near: [[-HALF, HALF, -HALF, Math.max(HALF, PILES.z1), 0], [YARD.x0, YARD.x1, YARD.z0, YARD.z1, 1]], nearW: [2.5, 4] };
  // cut the outer ground out under the pad and the yard plus a 2 m frame round each (their own meshes and skirts fill the
  // holes). The frame is rebuilt so its inner edge uses the dirt grid's own edge points: a coarse mesh butted against a fine
  // one leaves hairline cracks (dark dots along the seam), a shared edge doesn't.
  const STEP = S / SEG, F = STEP, near = (x, z, r) => x >= r[0] - F - 0.001 && x <= r[1] + F + 0.001 && z >= r[2] - F - 0.001 && z <= r[3] + F + 0.001;
  const rects = [[-HALF, HALF, -HALF, HALF], [YARD.x0, YARD.x1, YARD.z0, YARD.z1], [PILES.x0, PILES.x1, PILES.z0, PILES.z1]];
  const idx = geo.getIndex().array, keep = [];
  for (let k = 0; k < idx.length; k += 3) {
    const cut = rects.some((r) => near(p.getX(idx[k]), p.getZ(idx[k]), r) && near(p.getX(idx[k + 1]), p.getZ(idx[k + 1]), r) && near(p.getX(idx[k + 2]), p.getZ(idx[k + 2]), r));
    if (!cut) keep.push(idx[k], idx[k + 1], idx[k + 2]);
  }
  geo.setIndex(keep); geo.computeVertexNormals();
  const vAt = (x, z) => Math.round((z + S / 2) / STEP) * (SEG + 1) + Math.round((x + S / 2) / STEP);
  const frame = (pt, [X0, X1, Z0, Z1]) => {
    const { nx, nz } = pt.g, P = [], C = [], U = [], T = [], link = [];
    const add = (x, y, z, c) => { P.push(x, y, z); C.push(c.r, c.g, c.b); U.push(x / 1.9, z / 1.9); return P.length / 3 - 1; };
    const inner = [[...Array(nx).keys()], [...Array(nz).keys()].map((z) => z * nx + nx - 1), [...Array(nx).keys()].reverse().map((x) => (nz - 1) * nx + x), [...Array(nz).keys()].reverse().map((z) => z * nx)];
    const corner = [[X0 - F, Z0 - F], [X1 + F, Z0 - F], [X1 + F, Z1 + F], [X0 - F, Z1 + F]], c = new THREE.Color();
    for (let s = 0; s < 4; s++) {
      const A = corner[s], B = corner[(s + 1) % 4], len = Math.hypot(B[0] - A[0], B[1] - A[1]), ux = (B[0] - A[0]) / len, uz = (B[1] - A[1]) / len;
      const I = inner[s].map((vi) => { const x = pt.pos[3 * vi], z = pt.pos[3 * vi + 2], k = add(x, 0, z, c.copy(pt.base).multiplyScalar(0.9 + 0.2 * hash(vi * 7 + s))); link.push([k, vi]); return k; });
      const nO = Math.round(len / STEP), O = [];
      for (let j = 0; j <= nO; j++) { const x = A[0] + ux * j * STEP, z = A[1] + uz * j * STEP, v = vAt(x, z); O.push(add(x, p.getY(v), z, c.fromArray(cols, 3 * v))); }
      const along = (k) => (P[3 * k] - A[0]) * ux + (P[3 * k + 2] - A[1]) * uz;   // metres along this side from the outer corner
      const fi = (k) => (along(k) - F) / (len - 2 * F), fo = (k) => along(k) / len;   // 0..1 along the inner / outer edge
      const tri = (a, b, d) => { const cr = (P[3 * b + 2] - P[3 * a + 2]) * (P[3 * d] - P[3 * a]) - (P[3 * b] - P[3 * a]) * (P[3 * d + 2] - P[3 * a + 2]); if (cr > 0) T.push(a, b, d); else T.push(a, d, b); };
      let i = 0, j = 0;   // zip the two edges together, always stepping whichever is behind
      while (i < I.length - 1 || j < O.length - 1) {
        if (j >= O.length - 1 || (i < I.length - 1 && fi(I[i + 1]) <= fo(O[j + 1]))) { tri(I[i], O[j], I[i + 1]); i++; }
        else { tri(I[i], O[j], O[j + 1]); j++; }
      }
    }
    const fg = new THREE.BufferGeometry(), fp = new Float32Array(P);
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(P.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    fg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); fg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
    fg.setIndex(T);
    const fm = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ vertexColors: true, map: GRAIN, roughness: 1 }));
    fg.setAttribute('aDirt', undug(P.length / 3)); dirtSurface(THREE, fm.material, nearPad);
    fm.receiveShadow = true; scene.add(fm);
    // inner edge follows the grid's edge while it is at ground level (then they are the same points); when dirt is piled
    // or dug at the edge it stays at ground level and the skirt closes the step
    pt.onEdge.push(() => { for (const [k, vi] of link) { const y = pt.pos[3 * vi + 1]; fp[3 * k + 1] = Math.abs(y) < 0.02 ? y : 0; } fg.getAttribute('position').needsUpdate = true; });
  };
  frame(padPatch, rects[0]); frame(yardPatch, rects[1]); frame(pilesPatch, rects[2]);

  const lath = new THREE.BoxGeometry(0.045, 1.25, 0.018); lath.translate(0, 0.5, 0);
  const flag = new THREE.PlaneGeometry(0.32, 0.05); flag.translate(0.16, 1.05, 0);
  const lathMat = new THREE.MeshStandardMaterial({ color: 0xd2b07a, roughness: 0.9 }), flagMat = new THREE.MeshStandardMaterial({ color: 0xff5b14, roughness: 0.7, side: THREE.DoubleSide });
  for (const [x, z] of [[DUMP.x0, DUMP.z0], [DUMP.x1, DUMP.z0], [DUMP.x1, DUMP.z1], [DUMP.x0, DUMP.z1]]) {
    const st = new THREE.Group(), a = new THREE.Mesh(lath, lathMat), b = new THREE.Mesh(flag, flagMat);
    b.rotation.y = 0.6 + hash(x * 7 + z) * 2; b.rotation.z = -0.25;
    st.add(a, b); st.position.set(x, 0, z); st.rotation.z = 0.04; a.castShadow = true;
    scene.add(st);
  }
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: GRAIN, roughness: 1 }));
  dirtSurface(THREE, m.material, nearPad);
  m.receiveShadow = true; scene.add(m);

  const trunk = new THREE.CylinderGeometry(0.18, 0.25, 2.2, 6); trunk.translate(0, 1.1, 0);
  const crown = new THREE.ConeGeometry(1.9, 7.5, 7); crown.translate(0, 5.2, 0);
  const nT = 150, tr = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }), nT);
  const cr = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), nT);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3(), c = new THREE.Color();
  for (let k = 0; k < nT; k++) {
    const a = hash(k * 7 + 1) * Math.PI * 2, r = 42 + hash(k * 7 + 2) * 80, sc = 0.7 + hash(k * 7 + 3) * 0.8;
    pp.set(Math.cos(a) * r, -0.1, Math.sin(a) * r);
    if (pp.z > -60 && pp.z < -9 && pp.x > -16) pp.set(Math.cos(a) * r, -0.1, Math.abs(Math.sin(a) * r) + 6);   // keep the haul roads and the yard loop clear
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(k) * 6); s.set(sc, sc * (0.9 + hash(k * 3) * 0.4), sc);
    M.compose(pp, q, s); tr.setMatrixAt(k, M); cr.setMatrixAt(k, M);
    if (hash(k * 13) < 0.7) c.setHSL(0.36 + hash(k * 9) * 0.08, 0.30, 0.12 + hash(k * 11) * 0.07);   // 7 in 10 spruce: dark blue-green
    else c.setHSL(0.17 + hash(k * 9) * 0.05, 0.35, 0.28 + hash(k * 11) * 0.06);                        // the rest aspen/poplar: yellow-green
    cr.setColorAt(k, c);
  }
  scene.add(tr, cr);
}

// ------------------------------------------------------------------ physics objects
const clods = new Clods(6000);
const grounds = [grid, yard, piles];   // falling dirt lands on whichever of these it is over
// the truck tip as grains (Run 4 step 4; the graphics chip only; ?moist=dry|damp|wet): js/graintip.js takes the box's
// load at let-go, the chip moves it, each grain that comes to rest merges into the grid under it. The normal tip since
// green-100 (the owner scored it 9-10, 6 Dec); ?grains=0 gives the old tip, and without a graphics chip that runs compute
// (WebGPU), or once the chip is lost (a phone putting the page to sleep), the old tip carries on by itself
const GT_ON = Q.get('grains') !== '0' && !!navigator.gpu;
// (the try-it link says which dig is on screen: on a browser that cannot run the new one it silently showed the old
// dig, and the owner could not tell he was not seeing the new work, 9 Dec. A line of words at the top, gone after a
// while when all is well; it stays when the new dig could not start)
const TRY_DIG = Q.get('gdig') === '1' && Q.get('grains') !== '0';
function digNote(msg, ms) {
  let d = document.getElementById('digNote');
  if (!d) { d = document.createElement('div'); d.id = 'digNote'; d.style.cssText = 'position:fixed;left:50%;top:114px;transform:translateX(-50%);max-width:80vw;padding:7px 12px;border-radius:8px;background:rgba(18,18,18,0.82);color:#ffd24a;font:600 13px system-ui,sans-serif;z-index:60;text-align:center;pointer-events:none;transition:opacity 1s'; document.body.appendChild(d); }
  d.textContent = msg; d.style.opacity = '1';
  if (ms > 0) setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 1100); }, ms);
}
const DIG_OLD = 'The new dig cannot run in this browser, so this is the old dig. Update the phone, or open the link on the computer.';
if (TRY_DIG && !GT_ON) digNote(DIG_OLD, 0);
let loadPeak = 0;   // (the readout's load while the bucket fills: see the Bucket load row)
let grainTip = null, grainDump = null, grainScoop = null, grainAcc = 0, dumpAcc = 0, scoopAcc = 0;   // (the truck's tip, the bucket's dump)
let gtInit = null;   // (the grain machines' setting up: the loading screen waits for it, below)
if (GT_ON) gtInit = Promise.all([import('./graintip.js?b=7c9866f644'), import('./grainsgpu.js?b=7c9866f644'), import('./graindump.js?b=7c9866f644'), import('./grainscoop.js?b=7c9866f644'), import('./graindig.js?b=7c9866f644')]).then(async ([gt, gg, gd, gs, gdig]) => {
  const dev = await gg.gpuDevice(); if (!dev) { if (TRY_DIG) digNote(DIG_OLD, 0); return; }
  try { if (Q.get('gpwait') === '0') gg.gpuPrograms(dev); else await gg.gpuProgramsReady(dev); } catch (e) { console.warn('grains off:', e); if (TRY_DIG) digNote(DIG_OLD, 0); return; }   // (built now: the first tip or dump starts without a stall)
  if (Q.get('gdig') === '1' && Q.get('gdmpm') === '1' && Q.get('gpwait') !== '0') { try { await (await import('./mpmgrains.js?b=7c9866f644')).mpmProgramsReady(dev); } catch (e) { console.warn('soil programs:', e); } }   // (the soil solver's programs too: the first block starts without a stall)
  if (Q.has('gtrelax')) gg.GPU_TUNE.relax = Math.min(2, Math.max(0.5, +Q.get('gtrelax') || 1.5)); if (Q.has('gtiters')) gg.GPU_TUNE.iters = Math.min(32, Math.max(2, +Q.get('gtiters') || 8)); if (Q.has('gtsub')) gg.GPU_TUNE.sub = Math.min(8, Math.max(0, Math.round(+Q.get('gtsub')) || 0));   // (tests: the chip solver's settings)
  const gopt = { R: Math.min(0.15, Math.max(0.04, +Q.get('gtr') || (TOUCH || LITE ? 0.09 : 0.06))), landCap: Q.has('gtland') ? Math.max(0, +Q.get('gtland') || 0) : undefined, popLog: Q.has('poplog'), buryAll: Q.get('gtbury') !== '0', buryM: Q.has('gtburym') ? +Q.get('gtburym') || 0 : 0.5, heavy: Q.has('gtheavy') ? Math.max(0, +Q.get('gtheavy') || 0) : undefined, groundAt, moist: () => Q.get('moist') || (menu && menu.settings && menu.settings.moist) || 'damp', land: landGrain };
  grainTip = new gt.GrainTip(dev, gopt);
  if (Q.get('gtmass') !== '0') Object.assign(grainTip, { mass: 2.4, clodShare: 1, lift: 1.45, tint: { r: 0.30, g: 0.20, b: 0.12, isColor: true } });   // (the truck tip drawn the way the bucket dump scored 8: one torn mass of medium-brown dirt; the owner's answers, 6 Dec)
  grainDump = new gd.GrainDump(dev, { ...gopt, trucks: () => fleet ? fleet.trucks : (truck ? [truck] : []) });
  grainDump.shell(bucket.prof);   // (the bucket's shape for the grains: built now, not at the first dump; again if the models bring a new one)
  TRUCKHOOK.letGo = (t) => grainTip.start(t); TRUCKHOOK.boxLoad = (t) => grainTip.boxLoad(t);
  if (Q.get('gdump') !== '0') BUCKETHOOK.letGo = (bk) => { if (grainScoop && grainScoop.release && bk.riding) grainScoop.release(); return grainDump.start(bk); };   // (the dig's grains riding as the load: put away, the dump's own start from the same load)   // (?gdump=0: the bucket's old spill)
  // (the dig as bonded grains, Run 5 step 4, js/graindig.js: ?gdig=1 until it has beaten the scoop below)
  if (Q.get('gdig') === '1') { grainScoop = new gdig.GrainDig(dev, { ...gopt, lite: LITE || TOUCH, mpm: Q.get('gdmpm') === '1', mpmR: +Q.get('gdmpmr') || 0, mpmCfl: +Q.get('gdmpmcfl') || 0, mpmE: +Q.get('gdmpme') || 0, mpmGrip: Q.has('gdmpmgrip') ? +Q.get('gdmpmgrip') : -1, mpmBand: +Q.get('gdmpmband') || 0, mpmMoved: +Q.get('gdmpmmoved') || 0, mpmCut: Q.get('gdmpmcut') !== '0', riderHeapDeg: Q.has('gdheap') ? +Q.get('gdheap') : 50, mpmSet: Q.get('gdmpmset') || '',   /* (tests: any of js/mpmgrains.js MPMDIG, as key:value,key:value) */ grid: () => grid, busy: () => Q.get('gdbusy') === '1' && !!(grainDump && grainDump.busy), digR: +Q.get('gdr') || 0, digTintK: Q.has('gdtk') ? +Q.get('gdtk') : undefined, digDark: +Q.get('gddark') || undefined, digForce: Q.get('gdforce') !== '0', digWall: Q.has('gdwall') ? +Q.get('gdwall') : undefined, digMoved: +Q.get('gdmoved') || 0, digHold: Q.get('gdhold') !== '0', digHeave: Q.get('gdheave') !== '0', digHeaveK: Q.has('gdheavek') ? Q.get('gdheavek').split(',').map(Number) : null, digTear: !!TEAR, digTearK: TEAR && TEAR[10] >= 0 && TEAR[11] > TEAR[10] ? [TEAR[10], TEAR[11]] : null, digLift: +Q.get('gdlift') || 0, digClods: Q.has('gdclod') ? Q.get('gdclod') === '1' : !HOLE_ON, digCrumble: Q.has('gdcrumble') ? +Q.get('gdcrumble') : (HOLE_ON ? undefined : -1), digFloorOver: Q.get('gdfloorover') !== '0', digSpread: Q.has('gdspread') ? +Q.get('gdspread') : (HOLE_ON ? 0.2 : 0), digFresh: FACE_LIVE, leave: leaveLump, digLid: Q.has('gdlid') ? Q.get('gdlid') === '1' : !HOLE_ON, digHeapK: Q.has('gdheapk') ? +Q.get('gdheapk') : (HOLE_ON ? undefined : 0), digDeep: Q.get('gddeep') !== '0' ? () => (op && op.on ? op.bite + 0.05 : 0) : null, digNudge: Q.get('gdnudge') !== '0', digFlat: Q.get('gdflat') !== '0', groundFill: Q.get('gdwin') !== '0' ? groundFill : null, winCheck: Q.get('gdwincheck') === '1', winTwice: Q.get('gdwintwice') === '1', onBlock: () => { digBlocksMade++; },   /* (a new block made faster: audit 10 Dec, H1-2) */   /* (the block as deep as auto dig's bite, and the fast nudge of what is brought over: audit 10 Dec, H1-1) */ digMass: +Q.get('gdmass2') || 0, digOwn: Q.has('gdown') ? +Q.get('gdown') : (GDLOOK ? 0.7 : undefined) /* soft look: a lump is mostly its own layer's dirt, so the first dirt to move is the ground's own topsoil; the subsoil's tan comes up with the deeper dirt */ }); grainScoop.shell(bucket.prof); }
  // (the owner, 8 Dec: dug dirt one dark brown, the live game's dug-dirt colour, from the ground to the bucket to the pile:
  // with the new dig on, the bucket dump's and the truck tip's lumps take the dig's colour too)
  if (grainScoop && grainScoop.watch && Q.get('gdone') !== '0') for (const o of [grainDump, grainTip]) if (o) { o.tintK = grainScoop.game.digTintK ?? gdig.GRAINDIG.tintK; o.dark = grainScoop.game.digDark || gdig.GRAINDIG.dark; }
  // (the owner, 9 Dec, "dirt appears and disappears": at the dump the bucket's lumps swapped in one frame for bigger, lighter
  // ones, the dump's grains being 0.09 on a phone against the dig's 0.06, lifted 1.45 against 1.7. Same size and shade
  // now, so the dirt that leaves the bucket is the dirt that was in it. ?gdsame=0: the old sizes)
  // (the size read afresh at every dump: the slow-PC guard, digGuard, grows the dig's grains mid-game; not with ?gdone=0)
  if (grainScoop && grainScoop.watch && Q.get('gdsame') !== '0' && Q.get('gdone') !== '0') { const dg = grainScoop; Object.defineProperty(grainDump.game, 'R', { get: () => dg.pieceR(), configurable: true }); grainDump.game.dumpLift = grainScoop.game.digLift || 1.7; }
  if (ONEDIRT && grainDump) { grainDump.soft = true; grainDump.tintK = gdig.GRAINDIG.tintK; grainDump.dark = gdig.GRAINDIG.dark; grainDump.game.dumpLift = 1.7; }   // (one dirt: the plain link's dump in the dig's look, see ONEDIRT)
  if (grainScoop && grainScoop.watch && SOFT_ON) { grainScoop.soft = true; if (Q.get('gdone') !== '0') grainDump.soft = true; }   // (soft clumps: the dig and the bucket's dump; the truck tip keeps its scored look for now)
  if (grainScoop && TRY_DIG && Q.get('shot') !== '1') digNote('New dig is on.', 3000);   /* (3 s, was 8: it sits over the bucket on a phone and hid the whole first scoop) */   // (not in the checks' pictures)
  else if (Q.get('gscoop') === '1') { grainScoop = new gs.GrainScoop(dev, { ...gopt, lite: LITE || TOUCH }); grainScoop.shell(bucket.prof); BUCKETHOOK.cut = (bk, v, t, s) => grainScoop.cut(bk, v, t, s); }   // (the scoop as grains, Run 4 step 6; ?gscoop=0: the old way)
  menu.grains = true;   // (Settings shows the site's dirt only when the grains run)
  // the chip lost: the grains in flight back into the box, and the old tip from then on (a lost chip takes loads it
  // cannot move: the box would never empty again; checker, 6 Dec)
  dev.lost.then(() => {
    TRUCKHOOK.letGo = TRUCKHOOK.boxLoad = null; BUCKETHOOK.letGo = BUCKETHOOK.cut = null; menu.grains = false;
    if (grainScoop) { try { grainScoop.flush(); } catch (e) { /* the chip is gone */ } } grainScoop = null;
    if (grid.fresh) { grid.fresh = grid.hot = null; grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; }   // (the old dig from here: its cut faces drawn broken everywhere, as it always drew them)
    if (grainDump) { try { grainDump.flush(); } catch (e) { /* the chip is gone */ } } grainDump = null;
    if (bucket.stuck > 0) { bucket.fill += bucket.stuck; bucket.fillTop += bucket.stuckTop || 0; bucket.fillSand = (bucket.fillSand || 0) + (bucket.stuckSand || 0); bucket.stuck = bucket.stuckTop = bucket.stuckSand = 0; }   // (wet dirt stuck in it: its load again)
    if (grainTip) { try { grainTip.flush(); } catch (e) { /* the chip is gone */ } } grainTip = null;
  });
}).catch((e) => { console.warn('grains off:', e); if (TRY_DIG) digNote(DIG_OLD, 0); });
// a grain's dirt into the ground grid it is over (or the nearest, kept its landIn inside the edge, as a landing clod)
function landGrain(x, z, vol, top, sand, radius, lump = 0, lumpAt = null) {
  let g = grounds[0], best = g.gap(x, z);
  for (let j = 1; j < grounds.length && best > 0; j++) { const d = grounds[j].gap(x, z); if (d < best) { best = d; g = grounds[j]; } }
  if (g.landIn > 0 && g.gap(x, z) > 0) { const m = g.landIn, X1 = g.x0 + (g.nx - 1) * g.dx, Z1 = g.z0 + (g.nz - 1) * g.dx; x = Math.max(g.x0 + m, Math.min(X1 - m, x)); z = Math.max(g.z0 + m, Math.min(Z1 - m, z)); }
  g.deposit(x, z, vol, top, radius, sand);
  landPuff(g, x, z, vol);   // (light dust where it lands: clods.onLand)
  // a lone grain out on the bare ground: drawn as the clod it is, lying there (its dirt spread a few mm thin under it:
  // as a little cone of loose dirt each one stood as a molehill, a hundred of them round the heap; 6 Dec)
  if (lump > 0) {
    if (lumpAt) { x = lumpAt[0]; z = lumpAt[1]; }   // (its dirt went to the heap's edge; the clod lies where it stopped)
    const j = rest.next; rest.next = (j + 1) % REST_MAX;
    rest.x[j] = x; rest.z[j] = z; rest.y0[j] = NaN; rest.r[j] = lump; rest.seed[j] = (Math.imul(Math.round(x * 1000), 73856093) ^ Math.imul(Math.round(z * 1000), 19349663)) >>> 0;
    rest.f[j] = vol > 0 ? top / vol : 0; rest.s[j] = vol > 0 ? sand / vol : 0; rest.g[j] = g; rest.p[j] = 0; rest.t0[j] = simTime; rest.v[j] = 0; rest.sp[j] = 0;
  }
}
let bucket = new Bucket();   // rebuilt from the game data's bucket shape once the models load
const input = new Controls();
if (TOUCH) input.touch = new TouchUI(input);
let ex = null, op = null, prevLip = null, digV = null, simTime = 0, testDirt = 0;   // testDirt: bank m3 the test hooks dropped in (never dug)

// ------------------------------------------------------------------ the bucket's load and flying clods
const NU = 30, NW = 14;
const loadGeo = new THREE.BufferGeometry();
const lPos = new Float32Array(NU * NW * 3), lUv = new Float32Array(NU * NW * 2), lIdx = [];
for (let a = 0; a < NU - 1; a++) for (let b = 0; b < NW - 1; b++) { const i = a * NW + b; lIdx.push(i, i + 1, i + NW, i + 1, i + NW + 1, i + NW); }
loadGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3).setUsage(THREE.DynamicDrawUsage));
loadGeo.setAttribute('uv', new THREE.BufferAttribute(lUv, 2).setUsage(THREE.DynamicDrawUsage));
const lLoc = new Float32Array(NU * NW * 3), lDirt = new Float32Array(NU * NW * 3);
loadGeo.setAttribute('aDlLocal', new THREE.BufferAttribute(lLoc, 3).setUsage(THREE.DynamicDrawUsage));   // each point in the bucket's frame
loadGeo.setAttribute('aDirt', new THREE.BufferAttribute(lDirt, 3).setUsage(THREE.DynamicDrawUsage));
loadGeo.setIndex(lIdx);
loadGeo.computeVertexNormals();   // its normals from the start, so the shader built while loading is the one it draws with
const loadMat = new THREE.MeshStandardMaterial({ color: 0x3d3024, roughness: 1, side: THREE.DoubleSide });
dirtSurface(THREE, loadMat, { at: 'aDlLocal', soil: SOILS });
const loadMesh = new THREE.Mesh(loadGeo, loadMat);
loadMesh.castShadow = true; loadMesh.receiveShadow = true; loadMesh.frustumCulled = false;
scene.add(loadMesh);

// clods: broken lumps, not beads. Clay till breaks into blocky clods with flat broken faces; topsoil into rounder crumbs.
// Three base shapes, each stretched and turned differently per clod, so no two look alike.
function clodGeometry(seed, cuts, round, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position');
  const planes = [];
  for (let c = 0; c < cuts; c++) {
    const u = 2 * hash(seed * 977 + c * 31) - 1, t = 2 * Math.PI * hash(seed * 563 + c * 17), s = Math.sqrt(1 - u * u);
    planes.push([s * Math.cos(t), u, s * Math.sin(t), 0.5 + 0.3 * hash(seed * 211 + c * 7)]);   // a broken face this far out
  }
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, jit = new Map();
  for (let k = 0; k < p.count; k++) {
    let x = p.getX(k), y = p.getY(k), z = p.getZ(k);
    const kk = key(x, y, z);
    if (!jit.has(kk)) jit.set(kk, 1 - round / 2 + round * hash(seed * 131 + jit.size * 17));
    const f = jit.get(kk); x *= f; y *= f; z *= f;
    for (const [nx, ny, nz, d] of planes) { const o = x * nx + y * ny + z * nz - d; if (o > 0) { x -= o * nx; y -= o * ny; z -= o * nz; } }
    p.setXYZ(k, x, y * 0.82, z);
  }
  g.computeVertexNormals(); return g;
}
// the flying, landed and bucket-load clods wear the photo soils like the ground and the lying lumps (the grain picture
// they had was wrapped round them and smeared into stripes under the low sun)
const markDirt = (geo, top) => { const n = geo.getAttribute('position').count, a = new Float32Array(3 * n); for (let v = 0; v < n; v++) { a[3 * v] = 1; a[3 * v + 1] = top; } geo.setAttribute('aDirt', new THREE.BufferAttribute(a, 3)); return geo; };
const clodMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
dirtSurface(THREE, clodMat, { soil: SOILS, inst: 'local' });   // the pattern rides on each clod as it flies, rolls or rides in the bucket
const CLOD_GEOS = [clodGeometry(3, 6, 0.25), clodGeometry(7, 5, 0.3), clodGeometry(11, 2, 0.5)];   // two blocky till clods, one topsoil crumb
CLOD_GEOS.forEach((geo, k) => markDirt(geo, k === 2 ? 1 : 0));
// lumps that land stay lying where they stop until the dirt under them is dug, slides or is covered (drawing only: their
// dirt is already in the grid's books). Bigger ones roll further, so big clods end up at a pile's foot.
const REST_MAX = LITE ? 200 : 900;   // (900: a truck's whole load of chunks lies on its heap, 5 Dec)
// (REST_STAY more places after the lumps': the bucket's crumbs that stay lying on bare ground, CRUMB_STAY below)
const REST_STAY = LITE ? 250 : 600, REST_ALL = REST_MAX + REST_STAY;
const rest = { next: 0, nextC: 0, cell: new Int32Array(REST_STAY).fill(-1), inCell: null, x: new Float32Array(REST_ALL), z: new Float32Array(REST_ALL), y0: new Float32Array(REST_ALL), r: new Float32Array(REST_ALL),
  seed: new Uint32Array(REST_ALL), f: new Float32Array(REST_ALL), s: new Float32Array(REST_ALL), g: new Array(REST_ALL).fill(null),
  p: new Uint8Array(REST_ALL), lx: new Float32Array(REST_ALL), ly: new Float32Array(REST_ALL), lz: new Float32Array(REST_ALL), t0: new Float64Array(REST_ALL), v: new Float32Array(REST_ALL), sp: new Float64Array(REST_ALL) };
const clodMeshes = CLOD_GEOS.map((geo) => {
  const m = new THREE.InstancedMesh(geo, clodMat, clods.max + REST_MAX);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
  m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(m); return m;
});
const clodMesh = clodMeshes[0];
// the truck tip's grains: each drawn as a clod of the game's own look, coloured by the dirt it carries
const GT_MAX = GT_ON ? (LITE || TOUCH ? 6000 : 30000) : 1, gtMeshes = [0, 1, 2, 3].map((k) => {   // (0, 1: clods; 2, 3: crumbs, plainer: small, and four a grain; phones: 9 cm grains, ~3,800 a load)
  const m = new THREE.InstancedMesh(k < 2 ? CLOD_GEOS[k] : k === 2 ? clodGeometry(11, 2, 0.5, 0) : clodGeometry(5, 4, 0.35, 0), clodMat, k < 2 ? GT_MAX : 2 * GT_MAX);   // (crumbs: two a grain in each)
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = Q.get('gtshadow') === '0' ? false : Q.get('gtshadow') === '1' || k === 0 || (k === 2 && !LITE); m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
  m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m;
});
// Damp topsoil as it really breaks (Run 5 step 4b; real close-up footage, autopilot/research/run5_4b_pop.md): one dark
// crumbly mass, fine crumbs gathered into soft rounded clumps like cauliflower, no flat faces, no separate stones. The
// clods above are flat-faced and all of a size: beside the game's flat ground they read as a row of rocks that "pop"
// (the owner, 8 Dec). So the new dig's dirt (and the bucket dump's, with it on) is drawn as soft clumps: rounded, bulging,
// shaded smoothly, the crumb pattern on them, with small crumbs sitting on each. ?gdsoft=0: the flat-faced clods
function softClodGeometry(seed, detail, amp = 1) {   // (amp: how far it bulges; the lying lumps are rounder)
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position'), W = [];
  for (let k = 0; k < 14; k++) { const f = k < 3 ? 1.5 : k < 7 ? 3.2 : k < 10 ? 5.6 : 8.5, u = 2 * hash(seed * 811 + k * 13) - 1, t = 6.283 * hash(seed * 577 + k * 29), q = Math.sqrt(1 - u * u); W.push([f * q * Math.cos(t), f * u, f * q * Math.sin(t), 6.283 * hash(seed * 353 + k * 7), k < 3 ? 0.17 : k < 7 ? 0.1 : detail > 1 ? (k < 10 ? 0.075 : 0.05) : (k < 10 ? 0.04 : 0)]); }
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, at = new Map(), nrm = new Map();
  for (let k = 0; k < p.count; k++) {   // bulges: a few slow waves over the ball, a few quicker ones on them
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), kk = key(x, y, z);
    if (!at.has(kk)) { let f = 1; for (const [a, b, c, ph, am] of W) f += amp * am * Math.sin(a * x + b * y + c * z + ph); at.set(kk, [x * f * 1.12, y * f * 0.78, z * f]); }
    p.setXYZ(k, ...at.get(kk));
  }
  g.computeVertexNormals();   // (per face; then each point takes the mean of the faces round it: smooth shading, no facets)
  const n = g.getAttribute('normal'), kOf = [];
  for (let k = 0; k < p.count; k++) { const kk = key(p.getX(k), p.getY(k), p.getZ(k)); kOf.push(kk); const a = nrm.get(kk) || [0, 0, 0]; a[0] += n.getX(k); a[1] += n.getY(k); a[2] += n.getZ(k); nrm.set(kk, a); }
  for (let k = 0; k < p.count; k++) { const a = nrm.get(kOf[k]), l = Math.hypot(a[0], a[1], a[2]) || 1; n.setXYZ(k, a[0] / l, a[1] / l, a[2] / l); }
  return g;
}
// ONE DIRT (Run 5 step 4c-3, the owner 10 Dec: the dump "changes colors"). On the plain link the bucket's dump fell as pale
// angular rocks: 20 cm flat-faced lumps lifted 1.45 in a redder tint, 15-20 lighter and 13 more colourful than the ground
// they came from (dev/probe_onedirt.mjs). With it on the dump takes the grain dig's look, the one that went live with
// green-127: soft crumbly clumps in the dug dirt's own dark brown. ?onedirt=0: as before
const ONEDIRT = GT_ON && Q.get('gdig') !== '1' && Q.get('onedirt') !== '0' && Q.get('gdsoft') !== '0';
const SOFT_ON = GT_ON && (Q.get('gdig') === '1' || ONEDIRT) && Q.get('gdsoft') !== '0', SOFT_MAX = SOFT_ON ? (LITE || TOUCH ? 6000 : 10000) : 1, SOFT_CRUMBS = Math.min(16, Math.max(0, Math.round(Q.has('gdcrumbs') ? +Q.get('gdcrumbs') || 0 : Q.get('gdmpm') === '1' ? (LITE || TOUCH ? 3 : 4) : (LITE || TOUCH ? 5 : 12))));   // (SOFT_MAX: the dig's most grains and a bucket's dump at once)
const softMat = new THREE.MeshStandardMaterial({ roughness: 1 });
if (SOFT_ON) dirtSurface(THREE, softMat, { soil: SOILS, inst: 'local', clod: 0.12, crumb: +Q.get('gdcrumb') || 0.03, rough: +Q.get('gdrough') || 2.2, fillUp: Q.has('gdfillup') ? +Q.get('gdfillup') : (HOLE_ON && Q.get('gdleft') !== '0' ? 0.1 : 0.45), fill: Q.has('gdfill') ? +Q.get('gdfill') || 1e-9 : 0.4 });   // (rough: the crumb pattern stands out more on a clump than on flat ground; fill: creases between clumps are lit by the sunlit dirt round them, where the sun is found fillUp over the point. 0.1 with the kept lumps: at 0.45 pieces lying in a hole's shade were lit as if the sun reached them, pale flat patches on a near-black floor, 'camouflage', the cold checkers 8 Dec; with a weaker fill instead the whole heap went darker than the ground)
if (SOFT_ON) { const sd = Math.min(3, Math.max(1, +Q.get('gdsd') || (LITE || TOUCH || Q.get('gdmpm') === '1' ? 1 : 2)));   /* (?gdmpm=1: the soil solver's 3 cm points are crumb-sized already; 4 crumbs and the plainer clump draw it at the grains' frame rate, 45 fps against 35) */ for (const [seed, det, max, shadow] of [[31, sd, SOFT_MAX, true], [47, sd, SOFT_MAX, true], [59, 0, SOFT_CRUMBS * SOFT_MAX || 1, false]]) {   // (4, 5: clumps; 6: the crumbs on them)
  const m = new THREE.InstancedMesh(markDirt(softClodGeometry(seed, det), 0.6), softMat, max);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = Q.get('gtshadow') === '0' ? false : shadow && (Q.get('gtshadow') === '1' || !LITE || seed === 31); m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
  m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); scene.add(m); gtMeshes.push(m);
} }
// WHAT THE DIG LEAVES LYING stays drawn as it lay (Run 5 step 4b item 2, cold checker 14, 8 Dec: "the hole keeps
// changing after the bucket has gone; real: once the bucket leaves, nothing moves"). A leftover piece's dirt goes back
// into the ground grid half a second after it lies still; drawn from then as the grid's smooth loose dirt, the heap in
// the hole shrank to a dented floor in half a second (pieces heaped loosely stand about twice as high as their dirt
// does packed). So the piece's own lump and crumbs stay drawn (a plainer shape of the same lump), lying on the ground
// the grid now shows there: drawing only, no physics, the books are the grid's. Each settles down on to that ground or
// rides up with it while the dig's dirt is still going in under it, its middle LEFT_SUNK of its size under the surface
// (more than half buried): a lumpy cover on the true floor. Kept at the height they lay, the heap filled the hole to
// the rim and the floor was never seen (cold checker 16); left to the grid alone, the floor was flat and blotchy.
// A lump goes when the ground under it is dug or slides away (8 cm lower than it has been), when other dirt lands on
// it (a tip, a dump, a slide: buried), or when it is left on an edge or a spike of the ground (leftEdge). When all are
// in use an old one makes room. They take the shade of the ground they lie on (leftSky).
// ?gdleft=0: without
// One lump for each hand's width of ground (LEFT_CELL): a heap's pieces lie three and four deep, and the ones underneath
// are never seen; the higher piece takes the place (all of them kept cost 10 frames a second in a dig, 8 Dec).
// A PIECE CRUMBLES AS IT COMES TO REST (9 Dec). Lying at the size and colour they fell with, the dig's leftover pieces
// read as "quarry rubble", "pale sandstone boulders, lighter than the undug ground" (cold checkers 97 to 102: as live 24
// to 40; no lumps at all 57 and 62 but "too bare, too smooth"). Real dug dirt lies as one dark crumbly mass with a few
// fist-size clods half buried in it. So a piece of the dig that has slowed down, away from the bucket, shrinks to
// LEFT_SIZE of its size and darkens to LEFT_TONE of its colour over LEFT_CRUMBLE seconds, toward the dug ground's own
// dark brown (the owner, 8 Dec: dug dirt one dark brown from ground to pile), and is kept as a lump like that. Ranked
// blind on one frozen run: size 0.5 tone 0.7 58 and 58; size 0.5 tone 0.55 55 and 62 ("the heap a near-black blob");
// size 0.7 42 to 48; size 1 tone 0.7 30 and 34; as before 24 and 28. A first build did it AFTER the piece was kept, over
// 1.5 s: on film "the pale lumps fade to small dark pebbles while lying still", a toss-up with before (48 v 55, 58 v
// 61, checks 103, 104); as the piece comes to rest, 61 v 48 and 60 v 50 (checks 105, 106). How far a piece has crumbled
// is the dig's own number (GrainDig.cp: it goes with the piece when the dig moves on to a new block), and a kept lump
// carries on from where its piece was (left.cr). A piece shown small because it has not moved yet (GROW0) is not made
// smaller again: the smaller of the two. Drawing only. ?gdleftsize=1&gdlefttone=1 as before.
let LEFT_TONE = Q.has('gdlefttone') ? Math.min(1.5, Math.max(0.2, +Q.get('gdlefttone') || 1)) : 0.7, LEFT_SIZE = Q.has('gdleftsize') ? Math.min(1, Math.max(0.2, +Q.get('gdleftsize') || 1)) : 0.5;
const LEFT_CRUMBLE = Q.has('gdcrumblet') ? Math.max(0.02, +Q.get('gdcrumblet') || 0.25) : 0.25, LEFT_REST = Q.has('gdcrumbleat') ? Math.max(0, +Q.get('gdcrumbleat') || 0) : 0.2, M3 = [0, 1, 2, 4, 5, 6, 8, 9, 10];   // (LEFT_REST: slow for this long, seconds, before it starts: at 0.05 the ground just broken ahead of the teeth could start, the code check)
// FEWER LUMPS, BEDDED DEEPER: TRIED 9 Dec, LEFT OFF. One lump in every 10 cm square, a third sunk, the heap is "a
// stack of separate same-size round stones, river cobbles" (cold checkers 113 to 118). On one frozen run half the lumps
// bedded deeper won with both (57 and 60 against 38 and 46; a quarter "putty with potatoes on it"; mixed sizes with all
// of them "boulders"). But on FILM it lost with both (56 v 63, 59 v 66): "the lumpy loose dirt on the floor flattens
// into a smooth ochre skin with nothing touching it", "a bare smooth skin with pebbles sprinkled on it: two materials".
// The pieces that leave no lump vanish as they go into the ground, and the ground between lumps is too smooth to
// stand on its own. The lumps are not the fault to cure: the bed between them is. ?gdleftkeep=0.5&gdsunk=-0.7: the try.
const LEFT_KEEP = Q.has('gdleftkeep') ? Math.min(1, Math.max(0.05, +Q.get('gdleftkeep') || 1)) : 1;
let LEFT_SUNK = Q.has('gdsunk') ? +Q.get('gdsunk') : -0.3; const LEFT_DOWN = Q.has('gdleftdown') ? +Q.get('gdleftdown') : 1.2, LEFT_AIR = 0.4, LEFT_BURY = 0.06, LEFT_AO = Q.has('gdleftao') ? +Q.get('gdleftao') : 0.85, LEFT_EDGE = Q.has('gdleftedge') ? +Q.get('gdleftedge') : 0.1, LEFT_CELL = Q.has('gdleftcell') ? +Q.get('gdleftcell') : 0.1, LEFT_SD = Q.has('gdleftsd') ? +Q.get('gdleftsd') : 1, LEFT_ON = SOFT_ON && HOLE_ON && Q.get('gdleft') !== '0', LEFT_MAX = LEFT_ON ? (LITE || TOUCH ? 900 : 2400) : 0, LEFT_CRUMBS = Q.has('gdleftcrumbs') ? Math.min(SOFT_CRUMBS, Math.max(0, Math.round(+Q.get('gdleftcrumbs')))) : SOFT_CRUMBS, leftCr = new Array(SOFT_CRUMBS).fill(0);
const left = LEFT_ON ? { hi: 0, live: 0, old: 0, scan: 0, tKeep: -9, fr: 0, ks: null, ksG: null, off: false, tv: new Float64Array(LEFT_MAX), free: [], at: new Map(), on: new Uint8Array(LEFT_MAX), x: new Float32Array(LEFT_MAX), y: new Float32Array(LEFT_MAX), z: new Float32Array(LEFT_MAX), r: new Float32Array(LEFT_MAX), h0: new Float32Array(LEFT_MAX),
  key: new Float64Array(LEFT_MAX), sh: new Float32Array(LEFT_MAX), cm: new Uint8Array(LEFT_MAX), cs: new Int32Array(LEFT_MAX), chi: [0, 0], cfree: [[], []],
  meshes: [[4, 1], [5, 1], [6, LEFT_CRUMBS]].map(([k, per]) => {   // (the grains' own two clump shapes and their crumbs)
    if (!per) return null;   // (LEFT_SD: the clumps' own shapes with fewer points. The kept lumps throw shadows as the live ones do: about 2 frames a second in 70 on this PC, dev/probe_left_cost.mjs; without them they read as pale balls on a black floor, cold checker 18; ?gdleftshadow=0 without)
    const m = new THREE.InstancedMesh(k < 6 && LEFT_SD > 0 ? markDirt(softClodGeometry(k === 4 ? 31 : 47, LEFT_SD), 0.6) : gtMeshes[k].geometry, softMat, LEFT_MAX * per); m.castShadow = gtMeshes[k].castShadow && Q.get('gdleftshadow') !== '0'; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); m.visible = false; scene.add(m); m.userData = { per, lo: 1e9, hi: -1, llo: 1e9, lhi: -1, klo: 1e9, khi: -1 }; return m;   // (shown only while it holds a lump, leftTick. lo, hi: slots written anew; llo, lhi: slots only moved; klo, khi: only shaded)
  }) } : null;
function leftPut(mi, slot, C, e, f, x, y, z) {   // (e < 0: nothing there)
  const m = left.meshes[mi]; if (!m) return; const a = m.instanceMatrix.array, o = 16 * slot, u = m.userData;
  if (e < 0) a.fill(0, o, o + 16);
  else {
    const rs = C.rs, q = 9 * e, off = C.off, col = C.col, c = m.instanceColor.array;
    a[o] = rs[q] * f; a[o + 1] = rs[q + 1] * f; a[o + 2] = rs[q + 2] * f; a[o + 3] = 0; a[o + 4] = rs[q + 3] * f; a[o + 5] = rs[q + 4] * f; a[o + 6] = rs[q + 5] * f; a[o + 7] = 0;
    a[o + 8] = rs[q + 6] * f; a[o + 9] = rs[q + 7] * f; a[o + 10] = rs[q + 8] * f; a[o + 11] = 0; a[o + 12] = x + off[3 * e] * f; a[o + 13] = y + off[3 * e + 1] * f; a[o + 14] = z + off[3 * e + 2] * f; a[o + 15] = 1;
    c[3 * slot] = col[3 * e]; c[3 * slot + 1] = col[3 * e + 1]; c[3 * slot + 2] = col[3 * e + 2];
  }
  if (slot < u.lo) u.lo = slot; if (slot > u.hi) u.hi = slot;
}
function leftLift(j, dy) {
  for (let mi = 0; mi < 3; mi++) {
    const m = left.meshes[mi]; if (!m || (mi < 2 && mi !== left.cm[j])) continue;
    const a = m.instanceMatrix.array, u = m.userData, s0 = mi < 2 ? left.cs[j] : j * LEFT_CRUMBS, s1 = mi < 2 ? s0 : s0 + LEFT_CRUMBS - 1;
    for (let sl = s0; sl <= s1; sl++) if (a[16 * sl + 15] === 1) a[16 * sl + 13] += dy;
    if (s0 < u.llo) u.llo = s0; if (s1 > u.lhi) u.lhi = s1;
  }
  left.y[j] += dy;
}
// (a kept lump takes the shade of the ground it lies on: how much sky that point of the ground sees, padPatch.ao. Without
// it the lumps in a hole's shade stood pale on a near-black floor)
if (left) { left.sz = new Float32Array(LEFT_MAX).fill(1); left.cr = new Float32Array(LEFT_MAX); left.g0 = new Float32Array(LEFT_MAX).fill(1); }   // (each kept lump's size now, times the size it fell with; how far it has crumbled, 0 to 1; and how small it was shown for not having moved)
// (a kept lump drawn f times its size, about its own middle)
function leftScale(j, f) {
  const cx = left.x[j], cy = left.y[j], cz = left.z[j];
  for (let mi = 0; mi < 3; mi++) {
    const m = left.meshes[mi]; if (!m || (mi < 2 && mi !== left.cm[j])) continue;
    const a = m.instanceMatrix.array, u = m.userData, s0 = mi < 2 ? left.cs[j] : j * LEFT_CRUMBS, s1 = mi < 2 ? s0 : s0 + LEFT_CRUMBS - 1;
    for (let sl = s0; sl <= s1; sl++) { const o = 16 * sl; if (a[o + 15] !== 1) continue; for (const q of M3) a[o + q] *= f; a[o + 12] = cx + (a[o + 12] - cx) * f; a[o + 13] = cy + (a[o + 13] - cy) * f; a[o + 14] = cz + (a[o + 14] - cz) * f; }
    if (s0 < u.llo) u.llo = s0; if (s1 > u.lhi) u.lhi = s1;
  }
  left.r[j] *= f;
}
function leftSky(x, z) { const cx = Math.round((x - grid.x0) / grid.dx), cz = Math.round((z - grid.z0) / grid.dx); return cx < 0 || cz < 0 || cx >= grid.nx || cz >= grid.nz ? 1 : Math.max(0.05, 1 - LEFT_AO * (1 - padPatch.ao[cz * grid.nx + cx])); }
// (a piece in the air keeps its own colour; the ground's shade comes on over its last 30 cm down to 15 cm, not at a line)
function leftKs(x, y, z) { const up = y - grid.heightAt(x, z); return up < 0.3 ? 1 - (1 - leftSky(x, z)) * Math.min(1, (0.3 - up) / 0.15) : 1; }
function leftShade(j, k) {
  const f = k / left.sh[j]; left.sh[j] = k;
  for (let mi = 0; mi < 3; mi++) {
    const m = left.meshes[mi]; if (!m || (mi < 2 && mi !== left.cm[j])) continue;
    const c = m.instanceColor.array, u = m.userData, s0 = mi < 2 ? left.cs[j] : j * LEFT_CRUMBS, s1 = mi < 2 ? s0 : s0 + LEFT_CRUMBS - 1;
    for (let q = 3 * s0; q < 3 * s1 + 3; q++) c[q] *= f;
    if (s0 < u.klo) u.klo = s0; if (s1 > u.khi) u.khi = s1;
  }
}
// (not on an edge or a spike of the ground, where it falls away by more than LEFT_EDGE within 7 cm on any side: a lump
// sunk into a thin spike of the rim stuck out of both its sides, its crumbs a black speckle on it; the cold checker, 9 Dec)
function leftEdge(x, z, h) { const d = 0.07; return h - Math.min(grid.heightAt(x - d, z), grid.heightAt(x + d, z), grid.heightAt(x, z - d), grid.heightAt(x, z + d)) > LEFT_EDGE; }
function leftDrop(j) {
  if (!left.on[j]) return; left.on[j] = 0; left.live--; left.free.push(j); if (left.at.get(left.key[j]) === j) left.at.delete(left.key[j]);
  const mi = left.cm[j]; leftPut(mi, left.cs[j], null, -1); left.cfree[mi].push(left.cs[j]);
  for (let c = 0; c < LEFT_CRUMBS; c++) leftPut(2, j * LEFT_CRUMBS + c, null, -1);
}
// (called by the dig as a leftover piece's dirt goes into the ground, js/graintip.js look)
function leaveLump(gt, i, x, y, z) {
  if (left && gt === grainScoop) left.tKeep = simTime;   // (the dig is putting dirt into the ground: leftTick's `own`)
  const C = gtCache[1]; if (!left || left.off || gt !== grainScoop || !C || C.g !== gt.g || NO_LUMPS) return;   // (left.off: this computer cannot afford them, digGuard)
  if ((gt.draped && gt.draped[i]) || (gt.skinned && digSkin && digSkin.mesh.visible && gt.skinned[i])) return;   // (not drawn as a piece just now: under the bulging ground)
  const per = 1 + SOFT_CRUMBS, e0 = i * per; if (C.own[e0] !== i || C.mk[e0] < 4) return;
  let f = gt.drawK ? gt.drawK(i) : 1, gk = 1;   // (its size as drawGrainTip draws it)
  if (gt.home && gt.F && i < gt.home.x.length && Q.get('gdgrow') !== '0') { const hm = gt.home, dx = x - hm.x[i], dy = y - hm.y[i], dz = z - hm.z[i], t = Math.min(1, Math.max(0, (Math.sqrt(dx * dx + dy * dy + dz * dz) / gt.F.R - GROW_AT) / 2)); gk = GROW0 + (1 - GROW0) * t * t * (3 - 2 * t); }
  const cl = gt.cp && (LEFT_SIZE < 1 || LEFT_TONE !== 1) ? gt.cp[i] : 1, cr0 = cl * cl * (3 - 2 * cl), sz0 = Math.min(gk, 1 - (1 - LEFT_SIZE) * cr0); f *= sz0;   // (as small as it is drawn now)
  const h = grid.heightAt(x, z);
  if (!(f > 0.05) || grid.gap(x, z) > 0 || y - h > LEFT_AIR || leftEdge(x, z, h)) return;   // (off the dig's own ground: the old way. LEFT_AIR: put away in the air, as when the bucket could not take it: its dirt lands below, no lump hangs there)
  const kx = Math.floor(x / LEFT_CELL), kz = Math.floor(z / LEFT_CELL), key = kx * 65536 + kz;
  if (LEFT_KEEP < 1) { let hh = Math.imul(kx, 0x9E3779B1) ^ Math.imul(kz, 0x85EBCA6B); hh ^= hh >>> 15; hh = Math.imul(hh, 0x2C1B3C6D); hh ^= hh >>> 12; if ((hh >>> 0) / 4294967296 >= LEFT_KEEP) return; }   // (this square keeps none: its dirt is in the ground as loose dirt all the same)
  const was = left.at.get(key);
  if (was !== undefined) { if (left.y[was] > y) return; leftDrop(was); }   // (the piece under it: never seen again)
  if (left.live >= LEFT_MAX) { while (!left.on[left.old]) left.old = (left.old + 1) % LEFT_MAX; leftDrop(left.old); left.old = (left.old + 1) % LEFT_MAX; }   // (all in use: an old one goes, the slots in turn)
  const j = left.free.length ? left.free.pop() : left.hi++; left.on[j] = 1; left.live++; left.key[j] = key; left.at.set(key, j);
  left.x[j] = x; left.y[j] = y; left.z[j] = z; left.r[j] = gt.g.r[i] * f; left.h0[j] = h; left.tv[j] = simTime; left.sz[j] = sz0; left.cr[j] = cl; left.g0[j] = gk;
  const mi = C.mk[e0] - 4, cs = left.cfree[mi].length ? left.cfree[mi].pop() : left.chi[mi]++; left.cm[j] = mi; left.cs[j] = cs; leftPut(mi, cs, C, e0, f, x, y, z);
  // (its highest crumbs: the lump lies more than half in the ground, the lower ones would never be seen)
  const cr = leftCr; for (let c = 0; c < SOFT_CRUMBS; c++) cr[c] = c; if (LEFT_CRUMBS < SOFT_CRUMBS) cr.sort((a, b) => C.off[3 * (e0 + 1 + b) + 1] - C.off[3 * (e0 + 1 + a) + 1]);
  for (let c = 0; c < LEFT_CRUMBS; c++) leftPut(2, j * LEFT_CRUMBS + c, C, e0 + 1 + cr[c], f, x, y, z);
  left.sh[j] = 1; { const k = (LEFT_AO > 0 ? leftKs(x, y, z) : 1) * (1 - (1 - LEFT_TONE) * cr0); if (k < 0.999 || k > 1.001) leftShade(j, k); }   // (the shade its live piece was drawn with)
}
function leftTick() {
  if (!left || (!left.hi && !left.meshes[0].visible && !left.meshes[1].visible)) return;
  // (own: the dig has a block out, or put dirt into the ground within the last second: ground rising under a lump is
  // then its neighbours' dirt going in under it, and it rides up. Any other time it is something else landing on it, a
  // tip, a dump, a slide: it stays where it is and goes once 6 cm are over it)
  if (grainScoop && grainScoop.busy) left.tKeep = simTime;
  const own = simTime - left.tKeep < 1;
  for (let t = Math.min(left.hi, 300); t > 0 && left.live > 0; t--) {
    const j = left.scan = (left.scan + 1) % left.hi; if (!left.on[j]) continue;
    const h = grid.heightAt(left.x[j], left.z[j]);   // (the dig's own ground only: leaveLump)
    const el = Math.max(0, Math.min(0.5, simTime - left.tv[j])); left.tv[j] = simTime;   // (game time since this lump was last looked at: its settling is by the clock, whatever the screen's rate and however many lumps there are)
    if (h > left.h0[j]) { if (own) left.h0[j] = h; else if (h > left.h0[j] + LEFT_BURY) { leftDrop(j); continue; } }
    if (h < left.h0[j] - 0.08 || leftEdge(left.x[j], left.z[j], h)) { leftDrop(j); continue; }
    if (left.off) { if (left.y[j] + 2 * left.r[j] < h) leftDrop(j); else if (el > 0) leftLift(j, -(0.04 + 0.25 * left.r[j]) * el); continue; }   // (given up for the frame rate, digGuard: they sink into the floor over a few seconds, the big ones a little faster so none is left standing alone: at 4 cm a second flat one of 15 cm on ground that had dropped under it was still there after 8 s; 2 r: a clod stands up to 1.9 r, its crumbs lie a little further out)
    if (el > 0 && left.cr[j] < 1) { const c = left.cr[j] = Math.min(1, left.cr[j] + el / LEFT_CRUMBLE), s1 = Math.min(left.g0[j], 1 - (1 - LEFT_SIZE) * c * c * (3 - 2 * c)); if (s1 < left.sz[j] - 1e-4) { leftScale(j, s1 / left.sz[j]); left.sz[j] = s1; } }   // (it goes on crumbling from where its piece was)
    if (LEFT_AO > 0 || LEFT_TONE !== 1) { const c = left.cr[j], k = leftSky(left.x[j], left.z[j]) * (1 - (1 - LEFT_TONE) * c * c * (3 - 2 * c)), d = k - left.sh[j]; if (d > 0.03 || d < -0.03) leftShade(j, left.sh[j] + Math.max(-0.08, Math.min(0.08, d))); }   // (a step at a time: no jump)
    const up = h + LEFT_SUNK * left.r[j] - left.y[j]; if (up > 0.002) { if (own || h <= left.h0[j] + 1e-4) leftLift(j, up); } else if (up < -0.002 && LEFT_DOWN > 0 && el > 0) leftLift(j, Math.max(up, -LEFT_DOWN * el));   // (down on to the ground where its heap has spread out from under it, LEFT_DOWN metres a second)
  }
  if (!left.live) { left.hi = 0; left.free.length = 0; left.chi[0] = left.chi[1] = 0; left.cfree[0].length = left.cfree[1].length = 0; left.at.clear(); }
  left.meshes.forEach((m, mi) => {
    if (!m) return; const u = m.userData; m.count = mi < 2 ? left.chi[mi] : left.hi * u.per; m.visible = m.count > 0 && left.show !== false && (mi < 2 || left.showCrumbs !== false);
    // (only what changed goes up to the graphics card: the whole of it every frame cost a millisecond)
    const M = m.instanceMatrix, c = m.instanceColor, cl = Math.min(u.lo, u.klo), ch = Math.max(u.hi, u.khi);
    if (u.hi >= u.lo || u.lhi >= u.llo) { M.clearUpdateRanges(); M.needsUpdate = true; }
    if (u.hi >= u.lo) M.addUpdateRange(u.lo * 16, (u.hi - u.lo + 1) * 16);
    if (u.lhi >= u.llo && !(u.hi >= u.lo && u.llo >= u.lo && u.lhi <= u.hi)) M.addUpdateRange(u.llo * 16, (u.lhi - u.llo + 1) * 16);
    if (ch >= cl) { c.clearUpdateRanges(); c.addUpdateRange(cl * 3, (ch - cl + 1) * 3); c.needsUpdate = true; }
    u.lo = u.llo = u.klo = 1e9; u.hi = u.lhi = u.khi = -1;
  });
}
function clearLeft() { if (!left) return; for (let j = 0; j < left.hi; j++) leftDrop(j); left.old = left.scan = 0; left.tKeep = -9; }
// how the tip's grains are drawn (as the lab's truck tip, scored 8+ by the owner): most as 4 small crumbs round the grain's
// centre, a share (more in damp and wet earth, which comes out in lumps) as one whole clod of its own size. One round
// chunk a grain, all the same size, read as popcorn (the owner, 6 Dec). Each crumb's place round its grain, turn, size and
// colour never change: worked out once per tip; each frame only the grains' places are added, and only the slots in use
// go up to the graphics card.
const GT_CLODS = { dry: 0.05, damp: 0.16, wet: 0.22, mud: 0.22 }, GT_TET = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => new THREE.Vector3(...v).normalize());
let gtCache = [null, null, null];   // (the truck tip's, the bucket dump's)
function grainTipShapes(gt, n, rOf) {
  const clodK = (GT_CLODS[gt.moist] ?? 0.16) * (gt.clodShare ?? 1), hu = (i, s) => { let h = Math.imul(i + 1, 2654435761) ^ Math.imul(s, 40503); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
  const NC = gt.mass ? 1 : Q.has('gtcrumbs') ? Math.min(4, Math.max(1, +Q.get('gtcrumbs') || 1)) : 4;   // (tests: crumbs a grain; mass: one big lump a grain)
  const soft = SOFT_ON && gt.soft;
  let E = 0; for (let i = 0; i < n; i++) E += soft ? 1 + SOFT_CRUMBS : hu(i, 21) < clodK || NC === 1 ? 1 : NC;
  const own = new Int32Array(E), mk = new Uint8Array(E), off = new Float32Array(3 * E), rs = new Float32Array(9 * E), wt = new Float64Array(E), first = new Int32Array(n + 1), _q2 = new THREE.Quaternion();
  let e = 0;
  const put = (i, k, ox, oy, oz, q, sx, sy, sz, w) => {
    own[e] = i; mk[e] = k; off[3 * e] = ox; off[3 * e + 1] = oy; off[3 * e + 2] = oz;
    _s.set(sx, sy, sz); _M.compose(_p.set(0, 0, 0), q, _s); const m = _M.elements, q9 = 9 * e;
    rs[q9] = m[0]; rs[q9 + 1] = m[1]; rs[q9 + 2] = m[2]; rs[q9 + 3] = m[4]; rs[q9 + 4] = m[5]; rs[q9 + 5] = m[6]; rs[q9 + 6] = m[8]; rs[q9 + 7] = m[9]; rs[q9 + 8] = m[10];
    wt[e] = w; e++;   // (w: the piece's shade, its grain's colour times it: grainTipCache)
  };
  for (let i = 0; i < n; i++) {
    first[i] = e;
    const r = rOf(i) * (gt.mass || 1.35), shade = (gt.lift || 1) * (0.62 + 0.25 * hu(i, 4));   // (lift: the bucket dump's, near the box dirt's own shade; darker read as "wet and soggy", the owner 6 Dec)
    _q.setFromEuler(_e.set(hu(i, 1) * 6.28, hu(i, 2) * 6.28, hu(i, 6) * 6.28));
    if (soft) {   // soft crumbly pieces, each hardly lighter or darker than the next (one mass): real damp topsoil is four parts crumbs to one part
      // clods (autopilot/research/real_dig/CLIPS.md). One ball a grain, all near a size, read as potatoes (the cold checker, 8 Dec): so four
      // grains in five are a small piece, just big enough to close the gaps to the next grain, one in five a clod, and crumbs sit all round each
      const cr = r * (hu(i, 22) < (+Q.get('gdclods') || 0.2) ? 0.95 + 0.5 * hu(i, 25) : 0.56 + 0.2 * hu(i, 25)), sh = (gt.lift || 1) * (0.7 + 0.1 * hu(i, 4));
      put(i, hu(i, 5) < 0.5 ? 4 : 5, 0, 0, 0, _q, cr, cr * (0.75 + 0.2 * hu(i, 23)), cr * (0.9 + 0.2 * hu(i, 24)), sh);
      for (let c = 0; c < SOFT_CRUMBS; c++) {
        // (crumbs: a skin of them all over the piece, a few thrown a little way off it: the fine dirt between the lumps and at the heap's foot)
        const sdc = i * 17 + c, u = 2 * hu(sdc, 31) - 1, t = 6.283 * hu(sdc, 32), q = Math.sqrt(1 - u * u), d = cr * (hu(sdc, 35) < 0.15 ? 1.1 + 0.5 * hu(sdc, 33) : 0.66 + 0.24 * hu(sdc, 33)), kr = rOf(i) * (0.4 + 0.9 * hu(sdc, 34) * hu(sdc, 36));   // (most sunk half into the piece: bumps on it, not beads laid on it)
        _q2.setFromEuler(_e.set(hu(sdc, 13) * 6.28, hu(sdc, 14) * 6.28, 0));
        put(i, 6, q * Math.cos(t) * d, u * d * 0.8, q * Math.sin(t) * d, _q2, kr * (0.8 + 0.5 * hu(sdc, 16)), kr * (0.55 + 0.4 * hu(sdc, 15)), kr, sh * (0.96 + 0.1 * hu(sdc, 11)));
      }
      continue;
    }
    if (hu(i, 21) < clodK || NC === 1) {   // a clod: one whole lump, fist to football size
      const cr = r * (0.7 + 0.6 * hu(i, 22));
      put(i, hu(i, 5) < 0.5 ? 0 : 1, 0, 0, 0, _q, cr, cr * (0.7 + 0.25 * hu(i, 23)), cr * (0.85 + 0.3 * hu(i, 24)), shade);
      continue;
    }
    for (let c = 0; c < NC; c++) {   // crumbs: a tetrahedron's corners half a radius out, each turned its own way
      _p.copy(GT_TET[c & 3]).applyQuaternion(_q).multiplyScalar(rOf(i) * 0.5); const ox = _p.x, oy = _p.y, oz = _p.z;
      const cr = r * 0.62 * (0.85 + 0.3 * hu(i * 7 + c, 12));
      _q2.setFromEuler(_e.set(hu(i * 7 + c, 13) * 6.28, hu(i * 7 + c, 14) * 6.28, 0));
      put(i, 2 + (c & 1), ox, oy, oz, _q2, cr, cr * (0.85 + 0.3 * hu(i * 7 + c, 15)), cr, shade * 1.12 * (1 + (hu(i * 7 + c, 11) - 0.5) * 0.15));
    }
  }
  first[n] = e;
  return { n, own, mk, off, rs, wt, first };
}
// a grain set's pieces and their colours, for drawGrainTip. The dig's blocks have every grain one size, so a grain number's
// pieces are the same block to block: kept (gtShapes), and only the colours worked out for a new block. All of it took 13
// to 26 ms of the frame the teeth go in (audit 10 Dec, H1-2). The same numbers either way; ?gdshape=0: all of it each block
const SHAPE_KEEP = Q.get('gdshape') !== '0', SHAPE_CHECK = Q.get('gdshapecheck') === '1', gtShapes = new Map();
function grainTipCache(gt) {
  const g = gt.g, N = g.n; let S = null;
  if (SHAPE_KEEP && N > 0) {
    const r0 = g.r[0]; let same = true; for (let i = 1; i < N; i++) if (g.r[i] !== r0) { same = false; break; }
    if (same) {
      const key = `${r0}|${gt.mass || 0}|${SOFT_ON && gt.soft ? 1 : 0}|${gt.moist}|${gt.clodShare ?? 1}|${gt.lift || 1}`;
      S = gtShapes.get(key);
      if (!S || S.n < N) { if (gtShapes.size >= 6) gtShapes.clear(); S = grainTipShapes(gt, Math.ceil(N * 1.3), () => r0); gtShapes.set(key, S); }
    }
  }
  if (!S) S = grainTipShapes(gt, N, (i) => g.r[i]);
  const E = S.first[N], col = new Float32Array(3 * E), F = S.first, wt = S.wt, dk = gt.dark ?? 1, gcol = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) {
    const e0 = F[i], e1 = F[i + 1];
    // (shareTop: the dig's grains, whose dirt is still in the ground when this is worked out)
    const v = gt.vol[i] || 1; if (gt.shareTop) looseMix(_c, gt.shareTop[i], gt.shareSand[i]); else looseMix(_c, gt.top[i] / v, gt.sand[i] / v);
    if (gt.tint) _c.lerp(gt.tint, gt.tintK ?? 0.6);   // (tintK, dark: the dig's lumps, the live game's dug-dirt brown, js/graindig.js)
    const cr = _c.r, cg = _c.g, cb = _c.b;
    for (let e = e0; e < e1; e++) { const k = wt[e] * dk; col[3 * e] = cr * k; col[3 * e + 1] = cg * k; col[3 * e + 2] = cb * k; }
    { const k = (e1 > e0 ? wt[e0] : 1) * dk; gcol[3 * i] = cr * k; gcol[3 * i + 1] = cg * k; gcol[3 * i + 2] = cb * k; }   // (the grain's own: its first piece's)
  }
  if (SHAPE_CHECK && S.n !== N && gt.log) {   // (tests, ?gdshapecheck=1: the kept pieces against ones made for this block alone)
    const T = grainTipShapes(gt, N, (i) => g.r[i]); let bad = T.first[N] !== E ? 1 : 0;
    for (const k of ['own', 'mk', 'off', 'rs', 'wt']) { const A = S[k], B = T[k]; for (let q = 0; q < B.length; q++) if (A[q] !== B[q]) { bad++; break; } }
    gt.log.push(`kept pieces: ${bad ? 'DIFFERENT' : 'the same'} (${E} pieces)`);
  }
  return { g, own: S.own.subarray(0, E), mk: S.mk.subarray(0, E), off: S.off.subarray(0, 3 * E), rs: S.rs.subarray(0, 9 * E), col, gcol, E };
}
// the dig's dirt at rest as one surface (js/grainlook.js, as the lab's dig): a window moved over each dig's block
let digSkin = null, digSkinG = null;
const GROW0 = Q.has('gdgrow0') ? +Q.get('gdgrow0') : 0.5, GROW_AT = +Q.get('gdmoved') || 0.35;   // (a piece's size as it leaves the ground, and how far from where it lay, in grain radii, that is: drawGrainTip's grow. 0.35: js/graindig.js GRAINDIG.moved, keep the two in step)
const NO_LUMPS = Q.get('gdlumps') === '0';   // (a test switch: the dig's grains not drawn, to tell what drawing them costs)
let digBlocksMade = 0;   // (sim.digBlocks())
const digPerf = { step: 0, skin: 0, draw: 0, ground: 0, frames: 0, cells: 0, redraws: 0, flips: 0 };   // (ms spent on the dig's grains, summed; sim.grainScoop().perf reads and clears it)
if (Q.has('slidestats')) DirtGrid.stats = { chg: 0, big: 0, tiles: 0, area: 0, areaBig: 0, calls: 0, abs: 0 };   // (tests: what the slide step's redraw box is made of)
const srgb = (c) => { const k = c.clone().convertLinearToSRGB(); return [k.r, k.g, k.b]; };
function drawDigSkin() {
  const t = grainScoop;
  if (!t || !t.watch || !t.busy || !t.F || (Q.get('gdskin') || (SOFT_ON ? '0' : '1')) === '0') {   /* soft look: dirt at rest stays the crumbly pieces it was on the move; as one smooth surface it flipped between crumbs and a dark smooth tent, the cold checker 8 Dec. ?gdskin=1: the surface */ if (digSkin) digSkin.mesh.visible = false; digSkinG = null; return; }
  const SZ = 7;
  // (the surface's colour: the lumps' own, at half strength by eye: their shape and creases darken the lumps, and at full strength the surface lay cream-pale among them)
  if (!digSkin) { digSkin = makeRestSkin(THREE, scene, { D: LITE || TOUCH ? 0.05 : 0.03, x0: 0, z0: 0, size: [SZ, SZ], every: 2, soil: SOILS }); const tc = (c) => srgb(t.tint ? c.clone().lerp(t.tint, t.tintK ?? 0.6).multiplyScalar((t.dark ?? 1) * (+Q.get('gdsk') || 0.85)) : c); digSkin.setColour(tc(TILL_LOOSE), 0.04); digSkin.setMix(tc(TOP_LOOSE)); }
  // (the sheet's empty part lies under the lowest ground in its window: beside a hole deeper than the block it showed
  // as a dark false floor across the hole)
  if (digSkinG !== t.g) { digSkinG = t.g; const c = t.toW((t.F.u0 + t.F.u1) / 2, 0); let lowG = t.F.y0; for (let a = 0; a <= SZ; a += 0.25) for (let b = 0; b <= SZ; b += 0.25) { const h = grid.heightAt(c[0] - SZ / 2 + a, c[1] - SZ / 2 + b); if (h < lowG) lowG = h; } digSkin.place(c[0] - SZ / 2, c[1] - SZ / 2, lowG - 0.12); }
  digSkin.mesh.visible = true;
  const p0 = performance.now(); digSkin.update(t.g, (i) => t.skinned[i] === 1, false, { mix: t.shareTop }); digPerf.skin += performance.now() - p0;
}
let DIG_HIDE = false;   // (tests only, sim.digShow: the dig's live pieces not drawn)
// the dig's dug dirt as one surface (the computer; a try, ?gdbody=1. the owner 10 Dec, "smooth surface": the load and the heap
// round the bucket one continuous dirt surface, like the soil lab's Unreal clip, crumbs only at the edges): js/dirtbody.js,
// with the soft clumps' own crumbly bumps (rough 2.2, crumbs 3 cm; at the dirt look's plain 1 the load lay like a polished ball).
// Its points are then not drawn as pieces. ?gdbodyd: the cell (m)
const BODY_ON = SOFT_ON && Q.get('gdbody') === '1', BODY_D = +Q.get('gdbodyd') || 0.025;   // (2.5 cm: a build 4x quicker than at 2 cm, ~11 ms for 6k points, and no different to look at)
// Two surfaces: the heap (the dirt out of the ground, in the world), and the load riding in the bucket (in the bucket's
// own frame: worked out again only when its riders change, carried with the bucket every frame, so it never trails it).
// A point is not drawn as a piece once the surface it went into is drawn (bodyShown, loadShown: who was in the last one).
const body = { heap: null, load: null, g: null, shown: null, sent: null, lShown: null, lSent: null, skip: null, ver: 0, nR: -1, lSentVer: -1, lVer: -1, M: new THREE.Matrix4(), t: 0, ep: 0 };
// (moving dirt shows its pieces, the owner's Run 4 answer: a point faster than BODY_FAST m/s is drawn as a piece, not in the
// surface, until it has slowed under half that; falling dirt in the surface hung in gooey strings. ?gdbodyfast)
const BODY_FAST = Q.has('gdbodyfast') ? +Q.get('gdbodyfast') : 0.5, BODY_FAST_READ = Q.get('gdbodyfastv') !== '0';
// (a crust: the owner 10 Dec on the plain smooth surface, under 70: "too smooth, like mud"; dug topsoil looks a little like sand, not
// exactly: the points on the surface's outer layer, fewer than BODY_CRUST others within 2.6 radii, are drawn over it as
// crumbly pieces, BODY_CRUSTK their size. ?gdbodycrust, ?gdbodycrustk)
const BODY_CRUST = Q.has('gdbodycrust') ? +Q.get('gdbodycrust') : 12, BODY_CRUSTK = +Q.get('gdbodycrustk') || 0.6;   // (the owner picked this, D of four looks, 10 Dec: the fine crust; ?gdbodycrust=0: the plain smooth surface)
// (12 Dec, the owner: "the dirt curls up in a fake way": a pale sheet flipping to dark lumps. The stand-in brown below was
// drawn for a whole block's first frame (the cache was made after this, in the same frame) and always with the soft
// crumbs off; now each point has its own colour from the cache, made here when stale. ?gdbodycol=0: as before)
const BODY_COL = Q.get('gdbodycol') !== '0';
function bodyColour(t, C, per, i, out, q) {
  if (BODY_COL && C && C.g === t.g && C.gcol) { const e = 3 * i; out[q] = C.gcol[e]; out[q + 1] = C.gcol[e + 1]; out[q + 2] = C.gcol[e + 2]; }
  else if (!BODY_COL && C && C.g === t.g && per && C.own[i * per] === i) { const e = 3 * i * per; out[q] = C.col[e]; out[q + 1] = C.col[e + 1]; out[q + 2] = C.col[e + 2]; }
  else { out[q] = 0.2; out[q + 1] = 0.15; out[q + 2] = 0.11; }
}
// the two surfaces (the heap's, the load's), made once: behind the loading screen when ?gdbody=1, so their shader is
// built and first drawn there (made at the first dig, it stalled that frame, dev/probe_shaders.mjs 10 Dec)
const CLIPS = new WeakMap(), loadClip = (sb) => { let c = CLIPS.get(sb); if (!c) { c = bodyClip(sb, undefined, Q.has('gdbodyflare') ? -Math.abs(+Q.get('gdbodyflare') || 0) : -1); CLIPS.set(sb, c); } return c; };   // (the bucket's steel for the load's surface, once a bucket)
function makeBodies() {
  const B = body; if (B.heap) return;
  const o = { D: BODY_D, soil: SOILS, crumb: +Q.get('gdcrumb') || 0.03, crust: BODY_CRUST, rough: +Q.get('gdbodyrough') || 2.2, worker: Q.get('gdbodysync') !== '1', mode: Q.get('gdbodymode') || undefined, S: +Q.get('gdbodys') || undefined, K: +Q.get('gdbodyk') || undefined, RA: +Q.get('gdbodyra') || undefined, near: Q.has('gdbodynear') ? +Q.get('gdbodynear') : undefined }; 
  B.heap = makeDirtBody(THREE, scene, o); B.load = makeDirtBody(THREE, scene, o); B.load.mesh.matrixAutoUpdate = false;   // (?gdbodysync=1: built in the frame, for stepped films)
}
// tests only (sim.bodyFlick, dev/audit_12dec/dig_check.mjs): how many points were sent to be drawn in another colour
// than they were last time in the same block (a flicker), the most in one send
function bodyFlickCount(B, ix, cc, n) {
  const L = B.lastCol; if (!L) return; let f = 0;
  for (let q = 0; q < n; q++) { const i = ix[q], e = 3 * i, c = 3 * q;
    if (L[e] >= 0 && Math.max(Math.abs(L[e] - cc[c]), Math.abs(L[e + 1] - cc[c + 1]), Math.abs(L[e + 2] - cc[c + 2])) > 0.03) f++;
    L[e] = cc[c]; L[e + 1] = cc[c + 1]; L[e + 2] = cc[c + 2]; }
  if (f > (B.flick || 0)) B.flick = f;
}
function drawDigBody() {
  const t = grainScoop, B = body;
  if (!BODY_ON || !t || !t.busy || !t.g || !t.F || NO_LUMPS || DIG_HIDE) { if (B.heap) { B.heap.hide(); B.load.hide(); } B.g = null; return null; }
  if (BODY_COL && (!gtCache[1] || gtCache[1].g !== t.g)) gtCache[1] = grainTipCache(t);   // (made now, not after this frame: drawGrainTip finds it made)
  const g = t.g, N = g.n, C = gtCache[1], per = SOFT_ON && t.soft ? 1 + SOFT_CRUMBS : 0, r = t.pieceR ? t.pieceR() : g.r[0], rd = t.ride, dr = t.draped;
  if (!B.heap) makeBodies();
  if (B.g !== g || B.shown.length < N) {   // (a new block: its points numbered anew)
    B.g = g; B.lastCol = new Float32Array(3 * N).fill(-1); B.shown = new Uint8Array(N); B.hIdx = new Int32Array(N); B.lShown = new Uint8Array(N); B.lIdx = new Int32Array(N); B.skip = new Uint8Array(N); B.hCr = new Uint8Array(N); B.lCr = new Uint8Array(N); B.cr = new Uint8Array(N);
    B.px = Float32Array.from(g.x.subarray ? g.x.subarray(0, N) : g.x.slice(0, N)); B.py = Float32Array.from(g.y.subarray ? g.y.subarray(0, N) : g.y.slice(0, N)); B.pz = Float32Array.from(g.z.subarray ? g.z.subarray(0, N) : g.z.slice(0, N)); B.fast = new Uint8Array(N); B.t = simTime;
    B.heap.drop(); B.load.drop(); B.nR = -1; B.lVer = -1; B.lSentVer = -1; B.ra = -1;   // (drop: a build still out for the old block is not drawn, the checker 10 Dec)
  }
  // which points are moving fast (riders aside: they ride in the load's own surface)
  const dt = simTime - B.t; B.t = simTime;
  // (the speed over the chip's own time between the two sets of points: they come back from it every few frames, and over
  // one frame's time each new set read 2 to 3 times too fast, the next frame not at all, so the dirt flipped between the
  // surface and pieces from one picture to the next as it curled: "glitching", the owner 11 Dec. ?gdbodyfastv=0: as before)
  const ra = t.lastRead || 0, byRead = BODY_FAST_READ && ra !== B.ra, dtv = BODY_FAST_READ ? (byRead ? (B.ra >= 0 ? Math.max(1, ra - B.ra) / 60 : 0) : 0) : dt;
  if (byRead) B.ra = ra;
  if (dtv > 1e-4 && BODY_FAST > 0) { const f2 = (BODY_FAST * dtv) ** 2, s2 = f2 / 4, X = B.px, Y = B.py, Z = B.pz, FA = B.fast; let fl = 0; for (let i = 0; i < N; i++) { const dx = g.x[i] - X[i], dy = g.y[i] - Y[i], dz = g.z[i] - Z[i], d2 = dx * dx + dy * dy + dz * dz; X[i] = g.x[i]; Y[i] = g.y[i]; Z[i] = g.z[i]; const v = (rd && rd[i]) ? 0 : d2 > f2 ? 1 : d2 < s2 ? 0 : FA[i]; if (v !== FA[i]) fl++; FA[i] = v; } digPerf.flips += fl; }
  else if (byRead) { const X = B.px, Y = B.py, Z = B.pz; for (let i = 0; i < N; i++) { X[i] = g.x[i]; Y[i] = g.y[i]; Z[i] = g.z[i]; } }
  // the load: its riders where they lie in the bucket
  // (a riding spell: from the first rider to none. Within one, the last load surface stays drawn while the next is worked
  // out (riders lodged since are drawn as pieces till then): redrawn only when it came back, it blinked to pieces 1-3
  // frames at each lodge and spill, the checker 10 Dec)
  const nR = t.riders || 0; if (nR !== B.nR) { if (!nR || B.nR <= 0) { B.ep++; B.lVer = -1; B.load.drop(); } B.nR = nR; B.ver++; }
  if (nR && B.lSentVer !== B.ver && !B.load.busy() && rd && t.rl) {
    const { P, C: cc } = B.load.buf(nR), rl = t.rl, ix = B.lIdx, ver = B.ver, ep = B.ep, G = g; let n = 0;
    for (let i = 0; i < N; i++) if (rd[i]) { P[3 * n] = rl[3 * i]; P[3 * n + 1] = rl[3 * i + 1]; P[3 * n + 2] = rl[3 * i + 2]; bodyColour(t, C, per, i, cc, 3 * n); ix[n++] = i; }
    if (B.watch) bodyFlickCount(B, ix, cc, n);
    B.lSentVer = ver; B.load.send(P, n, r, cc, (ms, lo) => { if (B.g !== G || B.ep !== ep) return; B.lShown.fill(0); B.lCr.fill(0); for (let q = 0; q < n; q++) { if (!lo || !lo[q]) B.lShown[ix[q]] = 1; else if (lo[q] === 2) B.lCr[ix[q]] = 1; } B.lVer = ver; }, t.sb && Q.get('gdbodyclip') !== '0' ? loadClip(t.sb) : null);   // (clip: kept inside the steel, ?gdbodyclip=0 not)
  }
  const loadOn = nR > 0 && B.lVer >= 0;
  if (loadOn && t.sb && t.fromShell) {   // (the bucket's frame now: shell-local to the world, as poseRiders does it)
    const f = (a, b, c) => { const U = t.sb.toWorld(a, b, c); return t.fromShell(U[0], U[1], U[2]); }, o = f(0, 0, 0), ex = f(1, 0, 0), ey = f(0, 1, 0), ez = f(0, 0, 1);
    B.M.set(ex[0] - o[0], ey[0] - o[0], ez[0] - o[0], o[0], ex[1] - o[1], ey[1] - o[1], ez[1] - o[1], o[1], ex[2] - o[2], ey[2] - o[2], ez[2] - o[2], o[2], 0, 0, 0, 1);
    B.load.mesh.matrix.copy(B.M); B.load.mesh.matrixWorldNeedsUpdate = true; B.load.mesh.visible = B.load.stats.tris > 0;
  } else B.load.hide();
  // the heap: every point out of the ground (riders too, until the load's own surface is drawn)
  if (!B.heap.busy()) {
    let m = 0; for (let i = 0; i < N; i++) if ((!t.done[i] || (rd && rd[i] && !loadOn)) && !(dr && dr[i]) && !B.fast[i]) m++;
    const { P, C: cc } = B.heap.buf(m), ix = B.hIdx, G = g; let n = 0;
    for (let i = 0; i < N; i++) if ((!t.done[i] || (rd && rd[i] && !loadOn)) && !(dr && dr[i]) && !B.fast[i]) { P[3 * n] = g.x[i]; P[3 * n + 1] = g.y[i]; P[3 * n + 2] = g.z[i]; bodyColour(t, C, per, i, cc, 3 * n); ix[n++] = i; }
    if (B.watch) bodyFlickCount(B, ix, cc, n);
    if (n) B.heap.send(P, n, r, cc, (ms, lo) => { if (B.g !== G) return; B.shown.fill(0); B.hCr.fill(0); for (let q = 0; q < n; q++) { if (!lo || !lo[q]) B.shown[ix[q]] = 1; else if (lo[q] === 2) B.hCr[ix[q]] = 1; } digPerf.body = (digPerf.body || 0) + ms; }); else { B.heap.hide(); B.shown.fill(0); }
  }
  const sk = B.skip, cr = B.cr; for (let i = 0; i < N; i++) { const inL = loadOn && rd && rd[i]; sk[i] = (B.shown[i] && !B.fast[i]) | (inL ? B.lShown[i] : 0); cr[i] = inL ? B.lCr[i] : B.hCr[i]; }
  return sk;
}
function drawGrainTip() {
  const n = gtMeshes.map(() => 0); leftTick();
  drawDigSkin(); const bodyIs = drawDigBody();
  [grainDump, grainScoop, grainTip].forEach((gt, ci) => {   // (the dump's few hundred first: a tip's thousands fill what is left)
  if (gt && gt.busy && !(gt === grainScoop && (NO_LUMPS || DIG_HIDE))) {
    const g = gt.g;
    if (!gtCache[ci] || gtCache[ci].g !== g) { const t0 = performance.now(); gtCache[ci] = grainTipCache(gt); if (gt.log) gt.log.push(`drawing cache ms: ${(performance.now() - t0).toFixed(0)}, ${gtCache[ci].E} pieces`); }   // (tests: a new block's drawing cache; audit 10 Dec, H1-2)
    const dk = !!gt.drawK, rd = gt.ride || null, sk = gt === grainScoop && digSkin && digSkin.mesh.visible ? gt.skinned : null, { own, mk, off, rs, col, E } = gtCache[ci], MA = gtMeshes.map((m) => m.instanceMatrix.array), CA = gtMeshes.map((m) => m.instanceColor.array);
    // (grow: a piece of the dig's dirt comes up small and grows as it leaves where it lay, full size three grain
    // radii from there. At full size from its first frame a whole row of them stood up out of flat ground between two
    // frames: the "one-jump arrival", the cold checker, 8 Dec. ?gdgrow=0: off)
    const dr = gt === grainScoop && gt.draped ? gt.draped : null; const bd = gt === grainScoop ? bodyIs : null, bsk = bd && BODY_CRUST ? body.cr : null;   // (the dig's points drawn as its surface, drawDigBody)   // (the dig's let-go grains still under the bulging ground: js/graindig.js drape)
    const sky = gt === grainScoop && left && !left.off && LEFT_AO > 0; let ks = 1, ki = -1;   // (the dig's pieces lying in a hole take the shade of the ground there, as the kept lumps do: leftSky. Worked out for a quarter of them a frame, left.ks: all of them every frame cost a frame a second)
    if (sky && (!left.ks || left.ks.length < g.n)) left.ks = new Float32Array(g.n);
    const kq = sky ? (left.ksG !== g ? -1 : left.fr++ & 3) : 0, KS = sky ? left.ks : null; if (sky) left.ksG = g;   // (-1: a new block, its grains numbered anew: all of them this frame)
    // (the dig's pieces crumble as they come to rest, LEFT_SIZE: one that has slowed down away from the steel starts, then
    // goes on by the clock and never grows back; the steel is looked for on a quarter of them a frame)
    const crum = gt === grainScoop && left && (LEFT_SIZE < 1 || LEFT_TONE !== 1) && gt.slowT && gt.cp ? gt : null; let CP = null, cdt = 0, cq = 0, cs = 0;   // (left.off, the frame-rate guard's give-up, does not stop it: the pieces out would jump back to full size)
    if (crum) { CP = crum.cp; cdt = Math.max(0, Math.min(0.1, simTime - (left.cpT ?? simTime))) / LEFT_CRUMBLE; left.cpT = simTime; cq = (left.cpF = ((left.cpF || 0) + 1) & 3); }
    let fi = -1, f = 1; const hm = dk && SOFT_ON && gt.soft && gt.home && gt.F && Q.get('gdgrow') !== '0' ? gt.home : null, hR = hm ? gt.F.R : 1;
    for (let e = 0; e < E; e++) {
      const i = own[e]; if ((gt.done[i] && !(rd && rd[i])) || (sk && sk[i]) || (dr && dr[i]) || (bd && bd[i])) continue;   // (sk: the dig's dirt drawn as its surface)
      const k = mk[e], s = n[k]; if (s >= gtMeshes[k].instanceMatrix.count) continue;
      const a = MA[k], o = 16 * s, q = 9 * e; if (dk && i !== fi) { fi = i; f = gt.drawK(i); let gk = 1; if (hm && i < hm.x.length) { const dx = g.x[i] - hm.x[i], dy = g.y[i] - hm.y[i], dz = g.z[i] - hm.z[i], t = Math.min(1, Math.max(0, (Math.sqrt(dx * dx + dy * dy + dz * dz) / hR - GROW_AT) / 2)); gk = GROW0 + (1 - GROW0) * t * t * (3 - 2 * t); } if (CP) { let t = CP[i]; if (t > 0) { if (t < 1) CP[i] = t = Math.min(1, t + cdt); } else if ((i & 3) === cq && crum.slowT[i] > LEFT_REST && !(rd && rd[i]) && !crum.nearBucket(g.x[i], g.y[i], g.z[i])) CP[i] = t = 1e-3; cs = t * t * (3 - 2 * t); const sz = 1 - (1 - LEFT_SIZE) * cs; if (sz < gk) gk = sz; } f *= gk; if (bsk && bsk[i]) f *= BODY_CRUSTK; }   // (f: the dig's lumps, smaller beside the steel; once a grain, its pieces follow one another)
      a[o] = rs[q] * f; a[o + 1] = rs[q + 1] * f; a[o + 2] = rs[q + 2] * f; a[o + 3] = 0;
      a[o + 4] = rs[q + 3] * f; a[o + 5] = rs[q + 4] * f; a[o + 6] = rs[q + 5] * f; a[o + 7] = 0;
      a[o + 8] = rs[q + 6] * f; a[o + 9] = rs[q + 7] * f; a[o + 10] = rs[q + 8] * f; a[o + 11] = 0;
      a[o + 12] = g.x[i] + off[3 * e] * f; a[o + 13] = g.y[i] + off[3 * e + 1] * f; a[o + 14] = g.z[i] + off[3 * e + 2] * f; a[o + 15] = 1;
      if (sky && i !== ki) { ki = i; if (kq < 0 || (i & 3) === kq) KS[i] = leftKs(g.x[i], g.y[i], g.z[i]); ks = KS[i]; }
      const c = CA[k], kc = CP ? ks * (1 - (1 - LEFT_TONE) * cs) : ks; c[3 * s] = col[3 * e] * kc; c[3 * s + 1] = col[3 * e + 1] * kc; c[3 * s + 2] = col[3 * e + 2] * kc;
      n[k]++;
    }
  } else gtCache[ci] = null;
  });
  gtMeshes.forEach((m, k) => {
    if (!m.count && !n[k]) return;
    m.count = n[k]; if (!n[k]) return;   // (a zero-length range would send the whole buffer)
    for (const b of [m.instanceMatrix, m.instanceColor]) { b.clearUpdateRanges(); b.addUpdateRange(0, n[k] * b.itemSize); b.needsUpdate = true; }
  });
}
// the bite (js/bite.js, drawing only): firm ground breaking off ahead of the teeth in chunks that tumble into the bowl,
// coloured as the ground they came from (black topsoil in its top 25 to 37 cm, clay till under it). ?bite=0: without
const BITE_ON = Q.get('bite') !== '0';
const CROWN_ON = Q.get('crown') !== '0';   // ?crown=0: heaps keep a sharp point on top again (js/dirt.js DirtGrid.crown)
if (Q.get('press') === '0') PRESS.on = false;   // ?press=0: dirt the bucket pushes without scooping piles beside it, as before 12 Dec (the spikes)
if (Q.get('intake') != null) INTAKE.k = +Q.get('intake');   // ?intake=0: the bucket takes all it cuts (before Run 3); ?intake=k sets how soon it slows
if (Q.get('shed') === '0') SHED.rate = 0;   // ?shed=0: no crumbs off the side plates (dirt.js shed), for comparing
// CRUMBS OFF THE LIFTING BUCKET, with the grain dig (its soft look). The same litres leave the heap (dirt.js shed), as
// more and smaller crumbs of mixed sizes (mostly 1 cm fines, a few clods up to 4 cm; not all 2 to 4.5), leaving in
// streams (SHED.stream), most of them drawn broken in three, in the brown of the load
// they fall from: as single pale plates the size of a fist they were "a handful of hard chips" against "a curtain of
// crumbs for many frames" in the real video (the cold checkers, 9 Dec). ?gdshed=0: as before
const SHED_SOFT = SOFT_ON && Q.get('gdig') === '1' && Q.get('gdshed') !== '0';   // (the grain dig only, for now: one change at a time)
// A CRUMB THAT LANDS ON BARE GROUND STAYS LYING THERE. A small piece's plates sank into the ground in half a second
// wherever it landed ("black pepper-dot crumbs on the flat ground left of the hole are gone two tiles later"; and of
// the rim: "nothing lies on it, no crumbs, no clods: a cut-out in a flat sheet", three cold checkers, 9 Dec). On a
// heap that is right, the heap is the crumbs. On firm ground that has not been dug and has next to no loose dirt on
// it, the crumb now lies as the pieces it fell as, like the bigger lumps do (rest), until the ground under it is dug,
// slides or is covered. Its dirt is in the ground grid as before: the books are the same. ?gdstay=0: as before
const CRUMB_STAY = SHED_SOFT && Q.get('gdstay') !== '0';
// (how light a lying crumb is drawn, times its colour in the air: small flat pieces with no shadow of their own read
// near black on the pale ground, "pepper on a sheet, not crumbs of the same brown soil", both cold checkers. ?gdstayc=)
let CRUMB_LIE = Q.has('gdstayc') ? Math.max(0.5, Math.min(8, +Q.get('gdstayc') || 1)) : 2.9, _plateK = 1;   // (ranked blind, 9 Dec: 1 "black specks" 44/45, 1.6 52/56, 2.3 60/68 and 50/55, 3.2 68/68 "a shade pale on the rim", 4.5 "limestone chips" 40/48)
if (SHED_SOFT) { const a = (Q.get('gdshedr') || '0.008,0.034,3,0.35,1').split(',').map(Number); SHED.r0 = a[0] > 0.002 ? a[0] : 0.008; SHED.r1 = a[1] >= 0 ? a[1] : 0.034; SHED.pw = a[2] > 0 ? a[2] : 1; SHED.stream = a[3] > 0 ? a[3] : 0; SHED.spots = a[4] >= 1 ? Math.min(3, Math.round(a[4])) : 1; }
// IN CLUMPS, THROWN CLEAR OF THE PLATE (9 Dec, the first cold look at the curl from the side, checkers 121, 122: "a
// string of round beads clinging to the vertical side plate for 1.5 seconds; no frame with that in it could be taken
// for real"). The crumbs left at 0.15 to 0.4 m/s sideways, so they fell down the plate's face, and steadily, from one
// spot. Now: (1) they leave at 0.5 to 1.2 m/s (SHED.out0, out1; ranked blind on film 66 and 68 against 54 and 58; three
// streams 64, 51; none at all 60, 64: "a tap from one fixed spot for over a second"); (2) what is due is saved up and
// let go as a clump of about 4 litres (SHED.burst; 68 and 62 against the steady pour's 56 and 50; 2 litres 60, 60:
// "rocks dropped one at a time like a metronome"); (3) a clump leaves along a third of the mouth, not a tenth
// (SHED.stream 0.35), all at once (55 and 66: "a clod breaking off the heap, the nearest to damp soil"; let go 5 crumbs
// a step it was "thrown gravel, pepper on the steel", 50 and 49, and a tenth wide "a tap" again, 62 and 50). The same
// litres leave the load. Still named: "a tight bunch of same-size sharp stones with nothing fine behind it".
// ?gdshedr=0.008,0.034,3,0.1,1&gdshedout=0.15,0.25&gdshedburst=0: as before
if (SHED_SOFT) { SHED.out0 = 0.5; SHED.out1 = 0.7; SHED.burst = 0.004; SHED.burstN = 20; }
if (SHED_SOFT && Q.has('gdshedburst')) { const a = Q.get('gdshedburst').split(',').map(Number); SHED.burst = Math.max(0, Math.min(0.01, a[0] / 1000 || 0)); if (a[1] >= 1) SHED.burstN = Math.min(20, Math.round(a[1])); }   // (?gdshedburst=litres: the crumbs leave in clumps of about this much; tests)
if (SHED_SOFT && Q.has('gdshedlip')) { const a = Q.get('gdshedlip').split(',').map(Number); SHED.lip = Math.max(0, Math.min(0.02, a[0] / 1000 || 0)); if (a[1] >= 0.05 && a[1] <= 3) SHED.lipT = a[1]; }   // (?gdshedlip=litres[,seconds]: fines off the lip as the bucket leaves the ground; tests)
if (SHED_SOFT && Q.has('gdshedout')) { const a = Q.get('gdshedout').split(',').map(Number); if (a[0] >= 0 && a[0] <= 3) SHED.out0 = a[0]; if (a[1] >= 0 && a[1] <= 3) SHED.out1 = a[1]; }   // (?gdshedout=lo,span: how fast a crumb leaves the side plate sideways, m/s; tests)   // (r0, r1, pw, stream, spots. ?gdshedr=0.012,0.018,1,0: the first try, all pea-size, from anywhere along the flank; 0.008,0.034,3,0.14,3: three uneven streams a side, which split its blind pair against the one stream: "pepper over the whole plate" against "a string of beads")
// The finest of them (under CRUMB_NS, 0.05 litres: 2.3 cm) throw no shadow: the shadow map cannot hold a 2 cm crumb, it
// drew each as a soft dark blob bigger than the crumb on the bucket's side; they go in lists of their own that cast
// none. The few clods among them keep theirs (with no shadow at all the fall read as "pasted on", "confetti": the
// cold checkers). This look only for a piece under CRUMB_V (0.4 litres): a bigger falling piece (a spill over the
// lip, a truck's, a slide's) is drawn as before. ?gdshedsh=1: the fines cast shadows too; ?gdshedc=lo,span: the shade
// (0.8,0.3, a shade lighter, read as "tan, lighter than the load they came from")
const CRUMB_V = SHED_SOFT ? 0.0004 : 0, CRUMB_NS = SHED_SOFT ? +(Q.get('gdshedns') ?? 0.00005) : 0, CRUMB_SH = Q.get('gdshedsh') === '1', CRUMB_C = (Q.get('gdshedc') || '0.66,0.2').split(',').map(Number), CRUMB_MAX = LITE ? 2500 : 4000;   // (code check: up to about 1100 fine pieces in one list at once, falling and settling)
// broken slabs, their own three shapes (the load's lumps change their soil marks with the load), once marked as till and
// once as topsoil; coloured as the loose dirt of the load they join (its topsoil and sand shares), so they match it
const BITE_GEOS = [21, 22, 23].map((sd) => brokenClodGeometry(THREE, ConvexGeometry, sd)), BITE_GEOS_TOP = BITE_GEOS.map((geo) => geo.clone());
BITE_GEOS.forEach((geo) => markDirt(geo, 0)); BITE_GEOS_TOP.forEach((geo) => markDirt(geo, 1));
const bite = makeBite(THREE, { geos: BITE_GEOS, geosTop: BITE_GEOS_TOP, mat: clodMat, max: LITE ? 50 : 120, height: (x, z) => padPatch.drawnAt(x, z), firm: (x, z) => grid.bankAt(x, z),
  surf: (t, y, out) => (LOADLOOK ? loadLook.surfAt(t, y, out) : null),   // (both set further down; null: the old load drawing, nothing to lie on)
  colour: (x, y, z, out, mix) => looseMix(out, mix.top, mix.sand) });
// the falling dirt (js/fall.js, drawing only): every flying clod of dirt drawn as a broken plate holding its own dirt
// (the bite's slab shapes), so a dump leaves the bucket as one body of plates, not a see-through haze with crumbs in
// it (the owner, 4 Dec: "when you dump it, it turns to dust"). Sand stays the old way. ?plates=0: the old crumbs
// which falling clods draw as plates: dirt does; sand runs as grain (fading over 25 to 60% sand, js/fall.js). The trucks'
// own pour at the yard stays the old way, a sheet in its dust cloud (as plates it read as gravel: checker, round 1):
// its clods carry tag 1 (clods.tag, drawing only)
// tag 2: a truck's load leaving as one mass (js/truck.js TIPMASS): damp, packed, half sand or not, it comes out as solid
// broken pieces, never as see-through grain (the owner, 5 Dec: "looks like dust coming out"; the load was 46% sand, so half
// of it drew as grain haze)
// (3, the bucket tipped out: solid unless it is mostly sand, which still runs as grain by its share: the look by material)
const asPlate = (k) => { const t = clods.tag[k], v = clods.vol[k], s = v > 0 ? clods.sand[k] / v : 0; if (t === 2 || (t === 3 && s < 0.5)) return true; if (t && t !== 3) return false; return fall.plate(clods.seed[k], s); };
const notPlate = (k) => !asPlate(k);
// the fines between the pieces: about one plate clod in ten (not the big chunks) also carries its grainy streak, a
// little grain between the pieces (round 3 had one in three: a brown haze by the truck, the "dust" the owner first
// disliked; real clay drops no dust)
const FINES = +(Q.get('fines') ?? 0.1), FINES_C = Q.has('fines') ? FINES : 0.3;   // (FINES_C: the grain dig's crumbs, pieces under CRUMB_V: three in ten, the fall's blurred streaks)
const streakKeep = (k) => !asPlate(k) || (clods.vol[k] < BIG_V && ((clods.seed[k] >>> 4) & 1023) / 1023 < (clods.vol[k] < CRUMB_V ? FINES_C : FINES));
const PLATES = Q.get('plates') !== '0', FALL_GEOS = [BITE_GEOS[0], BITE_GEOS[1], BITE_GEOS_TOP[2]];
const fall = makeFall(THREE, { vols: FALL_GEOS.map(hullVolume), small: SHED_SOFT ? { v: CRUMB_V, share: [0.15, 0.15] } : null }), plateCnt = [0, 0, 0, 0, 0, 0], PLATE_MAX = LITE ? 3000 : 8000;
const fallM = Array.from({ length: FALL_MAX }, () => new THREE.Matrix4()), fallS = new Int8Array(FALL_MAX);
// a clod's plates into the lists, coloured as the bite's slabs (the old crumbs started darker)
// each piece its own shade (the real dump's pieces run from pale dry faces to dark damp breaks, not one brown): 0.72 to
// 1.18 of the dirt's colour, and about one in four a dry face, a fifth of the way to pale clay
const PALE = new THREE.Color().setStyle('#a89a84'), _c0 = new THREE.Color();
function putPlates(sd, x, y, z, vol, f, s, spin, key = vol) {   // (key: the clod's whole volume, which picks its look; vol may be shrinking as it settles in)
  const np = fall.put(sd, x, y, z, vol, f, s, spin, fallM, fallS, key);
  looseMix(_c0, f, s);
  for (let i = 0; i < np; i++) {
    const li = fallS[i] + (CRUMB_NS > 0 && key < CRUMB_NS ? 3 : 0), m = plateMeshes[li], j = plateCnt[li];
    if (j >= (li < 3 ? PLATE_MAX : CRUMB_MAX)) continue;   // (a bigger dump than any yet: the rest go undrawn this frame)
    const g = Math.imul((sd + 977 * i) | 0, 2654435761) >>> 0, a = ((g >>> 8) & 1023) / 1023, b = ((g >>> 18) & 1023) / 1023;
    if (key < CRUMB_V) _c.copy(_c0).multiplyScalar(((grainScoop && grainScoop.dark) || 0.6) * (CRUMB_C[0] + CRUMB_C[1] * a) * _plateK);   // (the dig's lumps' own brown: grainTipCache's dark and shade)
    else _c.copy(_c0).lerp(PALE, b < 0.25 ? 0.2 : 0).multiplyScalar(0.72 + 0.46 * a);
    plateCnt[li]++; m.setMatrixAt(j, fallM[i]); m.setColorAt(j, _c);
  }
}
// the plates settling into the dirt where they landed (the ones that melt in): a ring, the oldest (all but gone) first out
const SETTLE_MAX = LITE ? 450 : 1000;   // (5 Dec: the dump's smaller pieces, up to ~330 sinking in at once)
const settleS = { next: 0, x: new Float32Array(SETTLE_MAX), y: new Float32Array(SETTLE_MAX), z: new Float32Array(SETTLE_MAX), v: new Float32Array(SETTLE_MAX),
  f: new Float32Array(SETTLE_MAX), s: new Float32Array(SETTLE_MAX), t0: new Float64Array(SETTLE_MAX).fill(-1e9), seed: new Uint32Array(SETTLE_MAX), sp: new Float64Array(SETTLE_MAX) }, _st = [0, 1];
// the yard tip's pieces (tag 2) tumble slowly, a third of the usual rate: the real curtain falls as a sheet, its crumbs
// turning little, not slabs flipping every frame (the owner, 5 Dec: "forced and glitchy"); a piece keeps its angle as it lands
const ROLL_OUT = Q.get('rollout') !== '0';   // ?rollout=0: the yard's loose clods stop on the pile's face as before
const spinOf = (k) => (clods.tag[k] >= 2 ? 0.3 : 1) * simTime;   // (3: the bucket's dump, the same)
const plateMeshes = PLATES ? (CRUMB_V > 0 ? [0, 1, 2, 0, 1, 2] : [0, 1, 2]).map((gi, li) => {   // (3 to 5: the small crumbs' own lists, no shadow)
  const geo = FALL_GEOS[gi], m = new THREE.InstancedMesh(geo, clodMat, li < 3 ? PLATE_MAX : CRUMB_MAX);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.castShadow = li < 3 || CRUMB_SH; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
  m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(m); return m;
}) : [];
for (const m of bite.meshes) scene.add(m);
// slides throw rolling clods and a puff of dust (js/tumble.js, drawing only): where loose dirt lets go (grid.slides), a few
// clods roll down the slope and sink in where they stop. ?tumble=0: without
const TUMBLE_ON = Q.get('tumble') !== '0';
// NO ROLLING CLODS ON THE GRAIN DIG'S OWN GROUND (9 Dec). The dig's pieces now lie as small soft dark clumps (LEFT_SIZE);
// beside them these clods, blocky, flat-faced and 8 to 20 cm, were "a big pale triangular wedge, a shard of broken
// flagstone", "a lump of coal", "slate or flint lying on dirt: two materials" (cold checkers 107 to 110; found by hiding
// each kind of drawn piece in turn on one frozen frame, sim.hideKind). Blind on one frozen run: without them 58 and 62,
// with 50 and 52; then of four (as before 44 and 47, soft clump shapes at 0.6 of the size 46 and 41 "river cobbles",
// at 0.45 54 and 50 "pea gravel", none 60 and 62). The slides' dust stays; the yard and the piles keep their clods.
// ?gdtumble=1: as before.
const TUMBLE_PAD = !(HOLE_ON && Q.get('gdtumble') !== '1');
const tumble = makeTumble(THREE, { geos: [CLOD_GEOS[0], CLOD_GEOS[1]], mat: clodMat, max: LITE ? 30 : 60,
  puff: (at, vol) => dust.puff(at, { vel: [0, 0.35, 0], spread: 0.35, size: 0.5, grow: 1.1, life: 2.5, lift: 0.2, thick: (0.2 + 0.25 * Math.min(1, vol / 0.01)) * (LAND_DUST ? DUST_WET : 1), color: DUST_COL }) });   // (thinner when damp, the owner 12 Dec: LAND_DUST below)
for (const m of tumble.meshes) scene.add(m);
// a grid's loose dirt colour at a point (black topsoil to clay till by its topsoil share), for the clods that roll off it
const looseColour = (g) => (x, z, out) => { const cx = Math.max(0, Math.min(g.nx - 1, Math.round((x - g.x0) / g.dx))), cz = Math.max(0, Math.min(g.nz - 1, Math.round((z - g.z0) / g.dx))), i = g.idx(cx, cz);
  return looseMix(out, g.loose[i] > 0 ? Math.min(1, g.ltop[i] / g.loose[i]) : 0, g.loose[i] > 0 ? g.lsand[i] / g.loose[i] : 0); };
// falling dirt also draws as grainy streaks along its fall: a pour reads as a ragged sheet, not a string of beads (Step 6).
// ?streak=0: off; ?streakw= width, ?streakb= seconds of blur (tests)
const CHUNKS = +(Q.get('chunks') ?? 0.15), STREAK_ON = Q.get('streak') !== '0', streaks = makeStreaks(THREE, clods.max, { width: +(Q.get('streakw') || 5), blur: +(Q.get('streakb') || 0.05), grain: +(Q.get('grain') || 0.45), selfShade: Q.get('streakrs') === '1', blend: Q.get('streakbl') !== '0', opacity: +(Q.get('streako') || 0.9), shadeFloor: +(Q.get('streaksf') || 0.65) });
streaks.mesh.visible = STREAK_ON; scene.add(streaks.mesh);
// with the grain dig's crumbs (SHED_SOFT above) NO grain card casts a shadow (the sand's and the trucks' pours too: one
// list holds them all): three crumbs in ten also have a card (FINES_C),
// see-through grains strung along its fall, and its shadow is the whole card: a soft black square on the bucket's side
// plate ("fuzzy black squares", "soot stains": every cold checker, 9 Dec; found with sim.castOf). ?gdstreaksh=1: they cast
if (SHED_SOFT && Q.get('gdstreaksh') !== '1') streaks.mesh.castShadow = false;
const STREAK_L = +(Q.get('streakl') || 0.65);   // the grains' brightness: the grain picture is light, the real stream warm brown
const streakColour = (k, out) => { const v = clods.vol[k], f = v > 0 ? clods.top[k] / v : 0, h = (clods.seed[k] >>> 20 & 1023) / 1023; return looseMix(out, f, v > 0 ? clods.sand[k] / v : 0).multiplyScalar(STREAK_L * (0.75 + 0.5 * h)); };
// lumps lying in the loose dirt on the pad and in the yard (js/lumps.js): real 3D lumps with real shadows, the deep gaps
// and bright tops loose dirt shows in sun
// Clods, not stones: rounder than the flying ones (few broken faces), smooth-shaded, the loose dirt's own colour
// wearing the same photo soils as the ground (till for the first two shapes, topsoil for the crumb), so they read as dirt
const LUMP_MAX = LITE ? 1500 : 5000, LUMP_MAX_SMALL = LITE ? 3000 : 5000, LUMP_GEOS = HOLE_ON ? [softClodGeometry(21, 1, 0.55), softClodGeometry(23, 1, 0.55), softClodGeometry(11, 1, 0.55)] : [clodGeometry(21, 3, 0.35), clodGeometry(23, 2, 0.4), clodGeometry(11, 2, 0.5)];   // (the new dig: soft clumps, as its dug pieces)
const LUMP_SMALL = HOLE_ON ? [softClodGeometry(21, 0, 0.55), softClodGeometry(23, 0, 0.55), softClodGeometry(11, 0, 0.55)] : [clodGeometry(21, 2, 0.35, 0), clodGeometry(23, 2, 0.4, 0), clodGeometry(11, 1, 0.5, 0)];   // 20 faces, for lumps under 3.5 cm (no shadow; ?lumpsr= for tests)
LUMP_GEOS.concat(LUMP_SMALL).forEach((geo, k) => markDirt(geo, k % 3 === 2 ? 1 : 0));
const lumpMat = new THREE.MeshStandardMaterial({ roughness: 1, shadowSide: THREE.BackSide });   // back faces into the shadow map: no striped self-shadow on the lit faces under the low sun
dirtSurface(THREE, lumpMat, { soil: SOILS, inst: true, cull: +(Q.get('lumpcull') ?? 0.0016) });   // far lumps under about a pixel shrink away (checker batch 36: a full yard cost 3-3.5 ms)
// the yard is seen from 10 m and more: no crumbs under 2.5 cm there (half its lumps; the painted clods in its surface show that size)
const LUMPS_ON = Q.get('lumps') !== '0';
// the owner, 3 Dec: over budget, the yard (seen from 10 m) gives way first and the pad keeps everything. Thinning the yard to
// 0.3 met the 2 ms but flattened its piles; most of the cost was shadows from 3.5-6 cm lumps (a pixel or two from 10 m),
// so in the yard only lumps over 6 cm cast shadows (the rest take the plain shadowless shapes). ?yardd ?yardr ?yardsr: tests.
// lumps of 3.5-6 cm take the plain shapes but keep their shadows (the full shapes' corners were the cost); ?lumpmid=0: full
const LUMP_MID = +(Q.get('lumpmid') ?? 0.06), LUMP_SR = +(Q.get('lumpsr') || 0.035), YARD_LUMPS = { dens: +(Q.get('yardd') ?? 0.7), minR: +(Q.get('yardr') ?? 0.025), sr: +(Q.get('yardsr') ?? 0.06) };
const groundLumps = [[padPatch, 11, 0, 0.7, LUMP_SR], [yardPatch, 29, YARD_LUMPS.minR, YARD_LUMPS.dens, Math.max(LUMP_SR, YARD_LUMPS.sr)],
  [pilesPatch, 37, YARD_LUMPS.minR, YARD_LUMPS.dens, Math.max(LUMP_SR, YARD_LUMPS.sr)]].map(   // the pile area: seen from 5 m and more, thinned like the yard
([pt, sd, minR, dens, smallR]) => {
  const L = makeLumps(THREE, pt.g, { geos: LUMP_GEOS, small: LUMP_SMALL, smallR, midR: LUMP_MID, mat: lumpMat, max: LUMP_MAX, maxSmall: LUMP_MAX_SMALL, minR, seed: sd, height: pt.drawnAt, density: dens, colour: (i, top, out) => out.copy(TILL_LOOSE).lerp(TOP_LOOSE, top) });
  for (const m of L.meshes) { scene.add(m); m.visible = LUMPS_ON; }   // ?lumps=0: without them, and without their work each frame (tests)
  L.all = () => L.update({ x0: 0, x1: pt.g.nx - 1, z0: 0, z1: pt.g.nz - 1 });
  L.live = LUMPS_ON; if (LUMPS_ON) { pt.onDirty.push(L.update); L.all(); }
  L.patch = pt;
  return L;
});
// chunks standing out of the pad's cut faces and fallen at their foot (js/lumps.js makeFaceLumps): with the broken top
// edge (faceAt) they make a dug wall read broken instead of a smooth strip. Coloured as the cut ground at their height:
// black topsoil in its top 25 to 37 cm, clay till under it. ?facel=0: without them (tests)
const FACE_LUMPS_ON = Q.get('facel') !== '0';
// (with the new dig they keep their angular shapes: a chunk breaking out of firm ground at the teeth is a broken piece,
// "ragged angular slabs"; in the rounder shapes of the lumps lying on loose dirt they read as "round same-size balls".
// Cold checker 12, 8 Dec)
const FACE_GEOS = HOLE_ON ? [clodGeometry(21, 3, 0.35), clodGeometry(23, 2, 0.4), clodGeometry(21, 2, 0.35, 0), clodGeometry(23, 2, 0.4, 0)] : null;
if (FACE_GEOS) FACE_GEOS.forEach((geo) => markDirt(geo, 0));   // (the soil photos' marking, as LUMP_GEOS have it)
const faceLumps = makeFaceLumps(THREE, grid, { geos: FACE_GEOS ? [FACE_GEOS[0], FACE_GEOS[1]] : [LUMP_GEOS[0], LUMP_GEOS[1]], small: FACE_GEOS ? [FACE_GEOS[2], FACE_GEOS[3]] : [LUMP_SMALL[0], LUMP_SMALL[1]], midR: LUMP_MID, mat: lumpMat, max: LITE ? 1200 : 3000, seed: 47, height: padPatch.drawnAt, live: FACE_LIVE ? (i) => (grid.hot ? grid.hot[i] : 1) : null,   // (with the new dig only where the teeth are breaking the ground just now: grid.hot)
  colour: (i, y, out) => out.copy(TOP).lerp(TILL, smooth(0.25, 0.37, grid.orig[i] - y)) });
for (const m of faceLumps.meshes) { scene.add(m); m.visible = FACE_LUMPS_ON && FACE > 0; }
if (FACE_LUMPS_ON) { padPatch.onDirty.push(faceLumps.update); faceLumps.update({ x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }); }
// light dust where dumped or spilt dirt lands on the ground (the owner 12 Dec, his picks: "light dust and small crumbs", "follow
// the dry/damp/wet setting"): a soft puff, about one in 0.12 s at most, thinner when damp. ?landdust=0: none
const LAND_DUST = Q.get('landdust') !== '0', DUST_WET = DAMP ? 0.4 : 1, landDust = { t: -1 };
function landPuff(g, x, z, v) {   // (the bucket's dump lands as grains, landGrain; a spill as clods, clods.onLand)
  if (!LAND_DUST || !(g === grid || g === yard || g === piles) || !(v > 0.0005) || simTime - landDust.t < 0.12) return;
  landDust.t = simTime; landDust.n = (landDust.n || 0) + 1;
  dust.puff([x, g.heightAt(x, z) + 0.2, z], { vel: [0, 0.4, 0], spread: 0.45, size: 0.6, grow: 1.2, life: 2.2, lift: 0.25, thick: 0.3 * DUST_WET * Math.min(1, 0.4 + v / 0.01), color: DUST_COL });
}
clods.onLand = (k, g, x, z) => {
  const r = clods.r[k], pl = PLATES && asPlate(k), v = clods.vol[k];
  landPuff(g, x, z, v);
  const lx = clods.px[k], ly = clods.py[k] + reliefLift(clods.px[k], clods.py[k], clods.pz[k]), lz = clods.pz[k];   // where its plates were drawn
  // the yard tip's many small pieces: one in four stays out on the heap (three in four left big slabs standing up all
  // over it, flickering as newer ones took their places)
  const out = clods.tag[k] >= 2 ? (clods.seed[k] & 3) === 0 : (clods.seed[k] & 3) !== 0;
  if (CRUMB_STAY && pl && g === grid && v < CRUMB_V && !(clods.tag[k] >= 2) && !(clods.sand[k] > 0.5 * v) && !(left && left.off)) {   // (crumb-sized only: a bigger spilt piece has its own look and heaps its own cell. left.off: this computer cannot afford them, digGuard)
    const cx = Math.round((x - g.x0) / g.dx), cz = Math.round((z - g.z0) / g.dx), ci = g.inside(cx, cz) ? g.idx(cx, cz) : -1;
    // (two to a 5 cm cell at most: bite after bite drops its crumbs along the same line, and the ring's oldest, the
    // first bite's, would go as the newest land on top of others)
    const N = rest.inCell || (rest.inCell = new Uint8Array(g.nx * g.nz));
    // (and level where it lands: next to a dug cell it would be drawn part way down the wall, the height there being a blend of the cells round it)
    if (ci >= 0 && N[ci] < 2 && g.loose[ci] < 0.015 && g.orig[ci] - g.bank[ci] < 0.03 && !(g.gap(x, z) > 0) && Math.abs(g.heightAt(x, z) - (g.bank[ci] + g.loose[ci])) < 0.015) {
      const j = REST_MAX + rest.nextC; rest.nextC = (rest.nextC + 1) % REST_STAY;
      if (rest.g[j]) restFree(j);
      rest.cell[j - REST_MAX] = ci; N[ci]++;
      rest.x[j] = x; rest.z[j] = z; rest.y0[j] = NaN; rest.r[j] = r; rest.seed[j] = clods.seed[k]; rest.f[j] = v > 0 ? clods.top[k] / v : 0; rest.s[j] = v > 0 ? clods.sand[k] / v : 0; rest.g[j] = g;
      rest.p[j] = 1; rest.lx[j] = lx; rest.ly[j] = ly; rest.lz[j] = lz; rest.t0[j] = simTime; rest.v[j] = v; rest.sp[j] = spinOf(k);
      return;
    }
  }
  if (r < 0.06 || !out || clods.sand[k] > 0.5 * v) {   // only the bigger lumps stay out (and not all of them; never sand, which has none); the rest melt in
    if (pl) {   // its plates settle in where they landed
      const j = settleS.next; settleS.next = (j + 1) % SETTLE_MAX;
      settleS.x[j] = lx; settleS.y[j] = ly; settleS.z[j] = lz; settleS.v[j] = v; settleS.t0[j] = simTime; settleS.seed[j] = clods.seed[k]; settleS.sp[j] = spinOf(k);
      settleS.f[j] = v > 0 ? clods.top[k] / v : 0; settleS.s[j] = v > 0 ? clods.sand[k] / v : 0;
    }
    return;
  }
  let px = x, pz = z;
  // a load tipped in the yard (tags 2, 3): its loose clods roll on down the pile and out past its foot, the big ones
  // furthest (real dumped loads: run3_step4_piles_real.md, up to about a pile's height past the toe; the owner, 5 Dec: no
  // sharp shards lying on the face), and lie as rounded lumps
  const roll = ROLL_OUT && clods.tag[k] >= 2 && g === yard;
  const d = 0.04, steps = Math.round(6 + r * 150) * (roll ? 4 : 1);
  let ux = 0, uz = 0;
  for (let s = 0; s < steps; s++) {   // roll down while the slope is steeper than about 37 degrees (rolling out: 24)
    const gx = g.heightAt(px + d, pz) - g.heightAt(px - d, pz), gz = g.heightAt(px, pz + d) - g.heightAt(px, pz - d), l = Math.hypot(gx, gz);
    if (l / (2 * d) < (roll ? 0.45 : 0.75)) break;
    ux = -gx / l; uz = -gz / l; px += ux * d; pz += uz * d;
  }
  if (roll && (ux || uz)) {   // its speed carries it on over the flatter foot and the ground beyond: 0.3 to 1.8 m, more for a big one
    const run = (0.3 + 0.6 * (((clods.seed[k] >>> 4) & 255) / 255)) * Math.min(2, r / 0.06);
    for (let s = 0, h0 = g.heightAt(px, pz); s * d < run; s++) {
      const h1 = g.heightAt(px + ux * d, pz + uz * d); if (h1 > h0 + 0.01) break;   // stops against a rise
      px += ux * d; pz += uz * d; h0 = h1;
    }
  }
  const j = rest.next; rest.next = (j + 1) % REST_MAX;
  rest.x[j] = px; rest.z[j] = pz; rest.y0[j] = NaN; rest.r[j] = r; rest.seed[j] = clods.seed[k];
  rest.f[j] = clods.vol[k] > 0 ? clods.top[k] / clods.vol[k] : 0; rest.s[j] = clods.vol[k] > 0 ? clods.sand[k] / clods.vol[k] : 0; rest.g[j] = g;
  rest.p[j] = pl && !roll ? 1 : 0; rest.lx[j] = lx; rest.ly[j] = ly; rest.lz[j] = lz; rest.t0[j] = simTime; rest.v[j] = v; rest.sp[j] = spinOf(k);   // a plate lies as the same pieces it fell as
};
function restFree(j) { rest.g[j] = null; if (j >= REST_MAX) { const c = rest.cell[j - REST_MAX]; if (c >= 0 && rest.inCell && rest.inCell[c] > 0) rest.inCell[c]--; rest.cell[j - REST_MAX] = -1; } }   // (a lying lump or crumb goes)
function clearRest() { rest.g.fill(null); rest.next = 0; rest.nextC = 0; rest.cell.fill(-1); if (rest.inCell) rest.inCell.fill(0); settleS.t0.fill(-1e9); clearLeft(); }
const NLC = Q.get('loadbump') === '0' ? 44 : 110;   // clods lying on the load (44 before the bumps)
const lumpMesh = new THREE.InstancedMesh(markDirt(clodGeometry(9, 5, 0.3), 0), clodMat, NLC);
lumpMesh.castShadow = true; lumpMesh.frustumCulled = false;
const lumpSpot = [];
for (let k = 0; k < NLC; k++) lumpSpot.push([2 + Math.floor(hash(k * 3 + 1) * (NU - 4)), 1 + Math.floor(hash(k * 3 + 2) * (NW - 2)), (NLC > 44 ? 0.04 + 0.05 * hash(k * 3 + 3) : 0.035 + 0.035 * hash(k * 3 + 3)), hash(k * 7)]);   // clods of 4 to 9 cm (3.5 to 7 with ?loadbump=0), not boulders
{ const c = new THREE.Color(); for (let k = 0; k < NLC; k++) lumpMesh.setColorAt(k, c.setRGB(1, 1, 1)); }
scene.add(lumpMesh);

// the bucket's load drawn as broken dirt: bumps of +/- LOAD_BUMP/2 m (?loadbump=0 for the old smooth top)
const LOAD_BUMP = Q.has('loadbump') ? +Q.get('loadbump') : 0.14;
// smooth value noise 0..1 on a 1-unit lattice (bilinear, eased), its own hash so no seeded test moves
function loadNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const h = (i, j) => hash(Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 0x5bd1);
  const a = h(ix, iz), b = h(ix + 1, iz), c = h(ix, iz + 1), d = h(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
const _c = new THREE.Color(), _M = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
function drawLoadOld() {
  if (!bucket.edges) return;
  const B = bucket.basis(), e = bucket.edges, [ux, uy] = bucket.uAxis, [wx, wy] = bucket.wAxis;
  const { su, sw, samp, ns } = bucket;
  let uMin = 1e9, uMax = -1e9;
  for (let k = 0; k < ns; k++) if (samp[3 * k + 2] === 0) { uMin = Math.min(uMin, su[k]); uMax = Math.max(uMax, su[k]); }
  // floor and ceiling of the hollow, column by column (the ceiling: the load never shows through the bucket's own steel)
  const floor = new Float32Array(NU).fill(1e9), ceil = new Float32Array(NU).fill(-1e9), du = (uMax - uMin) / (NU - 1);
  // the ceiling: each 5 cm sample counts in every column its own 5 cm reaches, so no column ever loses all its samples as
  // the bucket turns (checker 61: one column's ceiling jumped 20 cm in a quarter degree when it did)
  for (let k = 0; k < ns; k++) if (samp[3 * k + 2] === 0) {
    const a = Math.round((su[k] - uMin) / du); if (a >= 0 && a < NU) floor[a] = Math.min(floor[a], sw[k]);
    const a0 = Math.max(0, Math.ceil((su[k] - 0.025 - uMin) / du)), a1 = Math.min(NU - 1, Math.floor((su[k] + 0.025 - uMin) / du));
    for (let c = a0; c <= a1; c++) ceil[c] = Math.max(ceil[c], sw[k]);
  }
  const level = bucket.level, tanH = e.tanH;
  const has = bucket.fill > 1e-4, halfW = bucket.W / 2 - 0.02, topAt = new Float32Array(NU), cTop = new Float32Array(NU);
  const topV = new Float32Array(NU * NW), mouthCol = new Uint8Array(NU);
  const heapOut = e.mouthUp > 0.05;   // a heap stands above the mouth only while it faces up; sideways or down, the load ends at the mouth
  for (let a = 0; a < NU; a++) {
    if (floor[a] > 1e8) floor[a] = a > 0 ? floor[a - 1] : 0;
    if (ceil[a] < -1e8) ceil[a] = a > 0 ? ceil[a - 1] : floor[a];
  }
  for (let a = 0; a < NU; a++) cTop[a] = ceil[a] + 0.012;   // the drawn load stops just short of the steel's inside face
  for (let a = 0; a < NU; a++) {
    const u = uMin + a * du;
    topAt[a] = Math.min(level, Math.min(e.w1 + tanH * Math.abs(u - e.u1), e.w2 + tanH * Math.abs(u - e.u2)));
    const inMouth = u >= e.uLo && u <= e.uHi;
    if (!inMouth || !heapOut) topAt[a] = Math.min(topAt[a], cTop[a]);   // closed by steel above (or the open mouth): no higher than the hollow
  }
  for (let a = 0; a < NU; a++) {
    const u = uMin + a * du, inMouth = u >= e.uLo && u <= e.uHi && heapOut;
    const chordW = inMouth ? e.w1 + (e.w2 - e.w1) * (u - e.u1) / ((e.u2 - e.u1) || 1e-6) : 1e9;
    for (let b = 0; b < NW; b++) {
      const y = -halfW + 2 * halfW * b / (NW - 1);
      let top = topAt[a];
      if (top > chordW) top = Math.min(top, chordW + tanH * (halfW - Math.abs(y)) + 0.01);
      // broken dirt, not a sheet: bumps fixed to the bucket (smooth noise on the spot's place in the bucket, so they ride
      // with it and never crawl as it turns), only where there is real load under them, never up through the steel
      // (faded in with the depth of load under them, so a thin load's bumps never switch on and off, and never cut a pit)
      if (has && top > floor[a] + 0.004 && LOAD_BUMP > 0) {
        const fade = Math.min(1, (top - floor[a] - 0.004) / 0.07);
        const bump = fade * LOAD_BUMP * (loadNoise((u * ux + top * wx) / 0.07, y / 0.07) - 0.5);
        top = Math.max(floor[a] + 0.005, Math.min(top + bump, topAt[a] + 0.012));
      }
      topV[a * NW + b] = top; mouthCol[a] = inMouth ? 1 : 0;
      if (!has || top < floor[a] + 0.004) top = floor[a] - 0.035;
      const w = bucket.toWorld(u * ux + top * wx, u * uy + top * wy, y, B), i = a * NW + b;
      lPos[3 * i] = w[0]; lPos[3 * i + 1] = w[1]; lPos[3 * i + 2] = w[2];
      lLoc[3 * i] = u * ux + top * wx; lLoc[3 * i + 1] = u * uy + top * wy; lLoc[3 * i + 2] = y;
      lUv[2 * i] = w[0] / 1.9; lUv[2 * i + 1] = w[2] / 1.9;
    }
  }
  const f = bucket.fill > 0 ? bucket.fillTop / bucket.fill : 0, fsL = bucket.fill > 0 ? Math.min(1, (bucket.fillSand || 0) / bucket.fill) : 0;
  for (let i = 0; i < NU * NW; i++) { lDirt[3 * i] = 1 - 0.8 * fsL; lDirt[3 * i + 1] = f; }
  for (const a of ['position', 'uv', 'aDlLocal', 'aDirt']) loadGeo.getAttribute(a).needsUpdate = true;
  loadGeo.computeVertexNormals();
  looseMix(loadMat.color, f, fsL);   // the same colour as the loose dirt it will make on the ground
  loadMesh.visible = has;
  for (let k = 0; k < NLC; k++) {
    const [a, b, r, h] = lumpSpot[k], i = a * NW + b;
    // a clod stands about 1.1 of its size proud of its spot: under the bucket's own steel it must fit below it
    const ok = has && topAt[a] >= floor[a] + 0.04 && bucket.fill > 0.08 && (mouthCol[a] || topV[i] + 1.1 * r <= cTop[a]);
    _p.set(lPos[3 * i], lPos[3 * i + 1] + r * 0.15, lPos[3 * i + 2]);
    _q.setFromEuler(_e.set(h * 6, h * 11, h * 3)); _s.setScalar(ok ? r : 0);
    _M.compose(_p, _q, _s); lumpMesh.setMatrixAt(k, _M);
    _c.copy(TILL_LOOSE).lerp(TOP_LOOSE, f).multiplyScalar(0.9 + 0.2 * h); lumpMesh.setColorAt(k, _c);
  }
  lumpMesh.instanceMatrix.needsUpdate = true; if (lumpMesh.instanceColor) lumpMesh.instanceColor.needsUpdate = true;
}
// The load in the bucket (js/loadlook.js, PLAN_RUN2 item 1): fixed to the bucket like the packed dirt it is (no liquid
// level sliding about as it turns), heaped as a rounded mound when full, its top broken plates with angular lumps set into
// it, the lumps the dirt's own colour. Drawn in the bucket's own frame: the mesh rides on the bucket's matrix and its
// points change only when the fill does. ?loadlook=0: the old drawing (green-61) for comparing
const LOADLOOK = Q.get('loadlook') !== '0';
// ?heap=0: the top picked by the fill as before (green-74), not moved by gravity (js/heapflow.js, the study of 4 Dec)
const loadLook = makeLoadLook({ nu: LITE || TOUCH ? 40 : 64, nw: LITE || TOUCH ? 34 : 54, tilt: +(Q.get('ptilt') ?? 0.55), heapOpt: { stand: Q.has('stand') ? +Q.get('stand') : undefined, rest: Q.has('rest') ? +Q.get('rest') : undefined }, relief: +(Q.get('loadrelief') ?? 1), outRate: +(Q.get('outrate') ?? 1.2), heap: +(Q.get('heap') ?? 1), heaveOn: Q.get('heave') == null ? undefined : +Q.get('heave') });   // ?heave=1: the heave over the heap   // ?outrate=: m3 a second (1000: the drawing at the physics' fill at once)
const llGeo = new THREE.BufferGeometry();
{
  const n = loadLook.NU * loadLook.NW, idx = [];
  // each triangle turned so its face looks out of the mouth (loadlook's own order looks into the bowl)
  for (let k = 0; k < loadLook.index.length; k += 3) idx.push(loadLook.index[k], loadLook.index[k + 2], loadLook.index[k + 1]);
  llGeo.setAttribute('position', new THREE.BufferAttribute(loadLook.pos, 3).setUsage(THREE.DynamicDrawUsage));
  llGeo.setAttribute('aDirt', new THREE.BufferAttribute(new Float32Array(3 * n), 3).setUsage(THREE.DynamicDrawUsage));
  llGeo.setIndex(idx);
  llGeo.computeVertexNormals();
}
const llMat = new THREE.MeshStandardMaterial({ color: 0x3d3024, roughness: 1, flatShading: true, side: THREE.DoubleSide });
dirtSurface(THREE, llMat, { soil: SOILS });   // the pattern in the bucket's frame (the mesh's own), so it rides with the load
const llMesh = new THREE.Mesh(llGeo, llMat);
llMesh.castShadow = true; llMesh.receiveShadow = true; llMesh.frustumCulled = false; llMesh.matrixAutoUpdate = false; llMesh.visible = false;
scene.add(llMesh);
// the lumps: three broken shapes, each spot keeps its own for good
const LL_GEOS = [brokenClodGeometry(THREE, ConvexGeometry, 1), brokenClodGeometry(THREE, ConvexGeometry, 2), brokenClodGeometry(THREE, ConvexGeometry, 4)];
LL_GEOS.forEach((geo) => markDirt(geo, 0));
const llSpots = [[], [], []];
const llLumpMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
dirtSurface(THREE, llLumpMat, { soil: SOILS, inst: 'local' });   // the pattern rides on each lump
const llLumps = LL_GEOS.map((geo, g) => {
  const m = new THREE.InstancedMesh(geo, llLumpMat, loadLook.nClod);
  m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.matrixAutoUpdate = false; m.count = 0; m.visible = false;
  m.setColorAt(0, new THREE.Color(1, 1, 1));
  scene.add(m); return m;
});
for (let k = 0; k < loadLook.nClod; k++) llSpots[k % 3].push(k);
llLumps.forEach((m, g) => { m.count = llSpots[g].length; });
{ const c = new THREE.Color(); for (let g = 0; g < 3; g++) llSpots[g].forEach((k, j) => { const h = hash(k * 31 + 7); llLumps[g].setColorAt(j, c.setScalar(0.86 + 0.18 * h)); }); }
const _llB = new THREE.Matrix4();
let maskMat = null, popMat = null;   // sim.loadMask's flat green, sim.digMask's flat magenta
let llCol = -1;
function drawLoadNew() {
  if (!bucket.edges) return;
  if (loadLook.bucket !== bucket) loadLook.prepare(bucket);
  const has = bucket.fill > 1e-4 || loadLook.fill > 1e-4;   // (the drawing follows a load going out a few frames behind)
  llMesh.visible = has; for (const m of llLumps) m.visible = has;
  if (!has) { if (loadLook.fill !== 0) loadLook.update(bucket, simTime); return; }   // empty: the next bite fills from the lip
  // the bucket's frame: profile x, y and across, at the pin
  const B = bucket.basis(), P = bucket.P;
  _llB.set(B.ex[0], B.ey[0], B.ez[0], P[0], B.ex[1], B.ey[1], B.ez[1], P[1], B.ex[2], B.ey[2], B.ez[2], P[2], 0, 0, 0, 1);
  llMesh.matrix.copy(_llB); llMesh.matrixWorldNeedsUpdate = true;
  for (const m of llLumps) { m.matrix.copy(_llB); m.matrixWorldNeedsUpdate = true; }
  const f = bucket.fill > 0 ? Math.min(1, bucket.fillTop / bucket.fill) : 0, fsL = bucket.fill > 0 ? Math.min(1, (bucket.fillSand || 0) / bucket.fill) : 0;
  const col = Math.round(f * 1000) * 1001 + Math.round(fsL * 1000);
  if (bucket.fill > 1e-4) { looseMix(llMat.color, f, fsL); llLumpMat.color.copy(llMat.color); }   // the same colour as the loose dirt it will make on the ground (kept while the last of it is drawn going)
  if (col !== llCol && bucket.fill > 1e-4) {   // what the dirt is: the soil pattern on the load and on its lumps
    llCol = col;
    for (const geo of [llGeo, ...LL_GEOS]) {
      const a = geo.getAttribute('aDirt');
      for (let i = 0; i < a.count; i++) { a.array[3 * i] = 1 - 0.8 * fsL; a.array[3 * i + 1] = f; }
      a.needsUpdate = true;
    }
  }
  if (!loadLook.update(bucket, simTime)) return;   // the shape changes only with the fill (the heave and dirt going out by the sim clock)
  llGeo.getAttribute('position').needsUpdate = true;
  llGeo.computeVertexNormals();
  const C = loadLook.clod;
  for (let g = 0; g < 3; g++) {
    llSpots[g].forEach((k, j) => {
      const sd = C[5 * k + 4], h1 = (sd & 1023) / 1023, h2 = ((sd >>> 10) & 1023) / 1023, h3 = ((sd >>> 20) & 1023) / 1023;
      _p.set(C[5 * k], C[5 * k + 1], C[5 * k + 2]); _q.setFromEuler(_e.set(h1 * 6.3, h2 * 6.3, h3 * 6.3)); _s.setScalar(C[5 * k + 3]);
      _M.compose(_p, _q, _s); llLumps[g].setMatrixAt(j, _M);
    });
    llLumps[g].instanceMatrix.needsUpdate = true;
  }
}
function drawLoad() {
  if (bucket.riding > 0) { loadMesh.visible = lumpMesh.visible = llMesh.visible = false; for (const m of llLumps) m.visible = false; return; }   // (the load is riding as the grains it was dug as, js/graindig.js)
  if (LOADLOOK) { loadMesh.visible = false; lumpMesh.visible = false; drawLoadNew(); }
  else { lumpMesh.visible = true; drawLoadOld(); }
}
const _w = new THREE.Vector3(), cnt = [0, 0, 0];
// one clod's pose and colour into its shape's list: h1..h3 = its own numbers, f = its topsoil share
function putClod(sd, x, y, z, r, f, spin, s = 0) {
  const h1 = (sd & 1023) / 1023, h2 = ((sd >>> 10) & 1023) / 1023, h3 = ((sd >>> 20) & 1023) / 1023;
  const shape = f > 0.5 ? 2 : (sd >>> 30) & 1, m = clodMeshes[shape], k = cnt[shape]++;
  _p.set(x, y, z);
  _q.setFromEuler(_e.set(h1 * 6.3 + spin * (h2 - 0.5) * 8, h2 * 6.3 + spin * (h3 - 0.5) * 8, h3 * 6.3));
  let big = r * (0.5 + 0.75 * h2 * h2);   // lots of small ones, a few big
  if (spin && STREAK_ON) big *= 0.6;   // in flight most of a clod's dirt is drawn as its grainy streak: a smaller solid chunk rides in it
  _s.set(big * (0.8 + 0.4 * h3), big * (0.8 + 0.4 * h1), big * (0.8 + 0.4 * h2));
  _M.compose(_p, _q, _s); m.setMatrixAt(k, _M);
  looseMix(_c, f, s).multiplyScalar(0.6 + 0.28 * h1); m.setColorAt(k, _c);   // a lump's lit faces read lighter than the dirt: start darker
}
// a flying clod flies over the grid's real height but comes to rest on the drawn (ragged) surface: within 40 cm of the
// ground it is drawn eased onto the relief, so it doesn't hop by up to 6 cm the moment it lands (checker 39)
function reliefLift(x, y, z) {
  for (const [g, pt] of [[grid, padPatch], [yard, yardPatch], [piles, pilesPatch]]) {
    if (x < g.x0 || z < g.z0 || x > g.x0 + (g.nx - 1) * g.dx || z > g.z0 + (g.nz - 1) * g.dx) continue;
    const h = g.heightAt(x, z), w = 1 - (y - h - 0.05) / 0.4;   // fully on the relief by the time it lands (about half a radius up)
    return w <= 0 ? 0 : Math.min(1, w) * (pt.drawnAt(x, z) - h);
  }
  return 0;
}
function drawClods() {
  cnt[0] = cnt[1] = cnt[2] = 0; plateCnt.fill(0);
  const n = clods.n;
  for (let k = 0; k < n; k++) {
    if (PLATES && asPlate(k)) {   // broken plates holding its own dirt (sand and the trucks' pour: the old way, below)
      const v = clods.vol[k];
      putPlates(clods.seed[k], clods.px[k], clods.py[k] + reliefLift(clods.px[k], clods.py[k], clods.pz[k]), clods.pz[k], v, v > 0 ? clods.top[k] / v : 0, v > 0 ? clods.sand[k] / v : 0, spinOf(k));
      continue;
    }
    // with the streaks on, most falling dirt is grains: about one clod in three also shows a solid chunk (?chunks= share)
    if (STREAK_ON && ((clods.seed[k] >>> 20) & 1023) / 1023 > CHUNKS && Math.abs(clods.vy[k]) > 1) continue;   // (a clod skidding after its bounce still shows)
    putClod(clods.seed[k], clods.px[k], clods.py[k] + reliefLift(clods.px[k], clods.py[k], clods.pz[k]), clods.pz[k], clods.r[k], clods.vol[k] > 0 ? clods.top[k] / clods.vol[k] : 0, simTime, clods.vol[k] > 0 ? clods.sand[k] / clods.vol[k] : 0);
  }
  // the grain cards: with the plates on, only sand (it runs as grain); dirt falls as plates, no haze round it ("turns to dust")
  if (STREAK_ON) streaks.draw(clods, camera, streakColour, PLATES ? streakKeep : null);
  // plates settling in where they landed (spun as they were the moment they landed)
  if (PLATES) for (let j = 0; j < SETTLE_MAX; j++) {
    const k = (simTime - settleS.t0[j]) / SETTLE; if (!(k >= 0 && k < 1)) continue;
    fall.settle(k, _st);
    putPlates(settleS.seed[j], settleS.x[j], settleS.y[j] - _st[0] * fall.size(settleS.v[j]), settleS.z[j], settleS.v[j] * _st[1] ** 3, settleS.f[j], settleS.s[j], settleS.sp[j], settleS.v[j]);
  }
  // the ones lying where they stopped: gone once the dirt under them is dug, slides away or covers them
  const boxes = bedsDrawn();
  for (const b of boxes) if (b.on) b.mesh.updateWorldMatrix(true, false);
  for (let j = 0; j < REST_ALL; j++) {
    const g = rest.g[j]; if (!g) continue;
    const h = g.heightAt(rest.x[j], rest.z[j]), r = rest.r[j];
    if (Number.isNaN(rest.y0[j])) rest.y0[j] = h;
    if (h < rest.y0[j] - 0.8 * r || h > rest.y0[j] + 0.9 * r) { restFree(j); continue; }
    const box = g === grid || g === yard || g === piles ? null : boxes.find((b) => b.g === g);
    if (box) { if (!box.on) continue; _w.set(rest.x[j], h - 0.1 * r, rest.z[j]).applyMatrix4(box.mesh.matrixWorld); }   // half sunk in, in its own truck's box
    else _w.set(rest.x[j], (g === grid ? padPatch.drawnAt(rest.x[j], rest.z[j]) : g === yard ? yardPatch.drawnAt(rest.x[j], rest.z[j]) : g === piles ? pilesPatch.drawnAt(rest.x[j], rest.z[j]) : h) - 0.1 * r, rest.z[j]);   // on the drawn surface (ragged relief)
    if (rest.p[j]) {   // the same plates it fell as, moving the last few cm from where it landed to where it lies
      const k = simTime < rest.t0[j] ? 1 : Math.min(1, (simTime - rest.t0[j]) / SETTLE), u = k * k * (3 - 2 * k);
      if (u < 1) _w.set(rest.lx[j] + (_w.x - rest.lx[j]) * u, rest.ly[j] + (_w.y - rest.ly[j]) * u, rest.lz[j] + (_w.z - rest.lz[j]) * u);
      if (j >= REST_MAX) _plateK = 1 + (CRUMB_LIE - 1) * u;   // (lighter as it comes to rest, no jump)
      putPlates(rest.seed[j], _w.x, _w.y, _w.z, rest.v[j], rest.f[j], rest.s[j], rest.sp[j]);
      _plateK = 1;
    } else putClod(rest.seed[j], _w.x, _w.y, _w.z, r, rest.f[j], 0, rest.s[j]);
  }
  for (let s = 0; s < 3 + plateMeshes.length; s++) {
    const m = s < 3 ? clodMeshes[s] : plateMeshes[s - 3], c = s < 3 ? cnt[s] : plateCnt[s - 3];
    if (!m) continue;
    if (c === 0 && m.count === 0) continue;
    m.count = c;
    if (c === 0) continue;   // a zero-length range would send the whole buffer
    for (const a of [m.instanceMatrix, m.instanceColor]) { a.clearUpdateRanges(); a.addUpdateRange(0, c * a.itemSize); a.needsUpdate = true; }
  }
}

// ------------------------------------------------------------------ the excavator model, driven by the physics
const loader = new GLTFLoader();
// phones: machine paint pictures bigger than 1024 are halved as they load (a 2048 picture takes about 22 MB of graphics
// memory, a 1024 one about 5.6 MB). The browser's image decoder does the shrink; a picture it can't shrink stays as it was.
if (LITE) loader.register(() => ({ name: 'phonePictures', afterRoot: (gltf) => {
  const users = new Map();   // picture -> the textures that use it (one picture can serve several)
  gltf.scene.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) for (const k in m) { const t = m[k]; if (t && t.isTexture && t.image && t.image.width > 1024) users.set(t.image, (users.get(t.image) || new Set()).add(t)); } });
  if (typeof createImageBitmap === 'undefined') return null;
  return Promise.all([...users].map(async ([im, ts]) => {
    try {
      const b = await createImageBitmap(im, { resizeWidth: im.width >> 1, resizeHeight: im.height >> 1, resizeQuality: 'low', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (b.width >= im.width) { b.close(); return; }
      for (const t of ts) { t.image = b; t.needsUpdate = true; }
      if (im.close) im.close();
    } catch (e) { /* keep the full-size picture */ }
  }));
} }));
const prog = {};
const loadGlb = (url) => new Promise((res, rej) => loader.load(url, res, (e) => {   // show the download, so a slow phone connection isn't a mystery
  // a gzip-packed download reports the packed size as the total but counts unpacked bytes, so the server's total is not trusted:
  // the real unpacked sizes come from assets/LATEST.json ("bytes"); without them only a plain line is shown
  prog[url] = e.loaded;
  const got = Object.values(prog).reduce((a, p) => a + p, 0);
  const t = document.getElementById('loadText'); if (!t) return;
  const pct = loadBytes > 0 ? Math.min(100, Math.floor(100 * got / loadBytes)) : -1;
  t.textContent = pct >= 0 ? `Loading the machines: ${pct}%` : 'Loading the machines…';
  const bar = document.querySelector('#loadBar i'); if (bar && pct >= 0) bar.style.width = `${pct}%`;
}, rej));
let loadBytes = 0;     // total unpacked size of the machine files, from assets/LATEST.json (0 = unknown)
const shadowAll = (o) => o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
const M = {};          // model nodes
let aimers = [], hoses = null, tracks = null;   // hoses: the bucket cylinder's hoses (rig file), redrawn every frame; tracks: the shoes going round
const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);

// cylinders and links: each piece turns only about its pin so it points at the other pin (stand-in v0 also stretches)
function setupAimers(root, rigJson, stretchCyl) {
  const out = [], v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  // the rig file says how each cylinder is pinned: about glTF z ('Y' in Blender), about glTF y ('Z'), or a ball joint (full look-at)
  const pinAxis = {}; for (const c of (rigJson && rigJson.cylinders) || []) { pinAxis[c.barrel] = c.pin_axis; pinAxis[c.rod] = c.pin_axis; }
  const add = (obj, target, stretch) => {
    if (!obj || !target || !obj.parent) return;
    obj.parent.worldToLocal(target.getWorldPosition(v));
    const pa = pinAxis[obj.name], axis = pa === 'Z' ? 'y' : pa === 'Y' ? 'z' : /steercyl/i.test(obj.name) ? 'y' : 'z';
    out.push({ obj, target, axis, ball: pa === 'BALL', dir0: v.clone().normalize(), q0: obj.quaternion.clone(), a0: axis === 'y' ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x), d0: axis === 'y' ? Math.hypot(v.x, v.z) : Math.hypot(v.x, v.y), s0: obj.scale.clone(), stretch });
  };
  root.traverse((o) => {
    if (/_barrel$/.test(o.name)) add(o, root.getObjectByName(o.name.replace(/_barrel$/, '_pinB')), stretchCyl);
    if (/_rod$/.test(o.name)) add(o, root.getObjectByName(o.name.replace(/_rod$/, '_pinA')), stretchCyl);
  });
  const links = rigJson && rigJson.links ? rigJson.links.map((l) => [l.link, l.aims_at])
    : [['EX_guide_link_L', 'EX_link_tgt_gL'], ['EX_guide_link_R', 'EX_link_tgt_gR'], ['EX_power_link_L', 'EX_link_tgt_pL'], ['EX_power_link_R', 'EX_link_tgt_pR']];
  for (const [a, b] of links) add(root.getObjectByName(a), root.getObjectByName(b), false);
  return out;
}
const _v = new THREE.Vector3(), _qa = new THREE.Quaternion();
function driveModel() {
  if (!ex) return;
  M.root.position.set(...ex.pos); M.root.rotation.set((ex.roll || 0) * Math.PI / 180, ex.heading * Math.PI / 180, (ex.pitch || 0) * Math.PI / 180, 'YZX');   // footing tilt
  M.house.quaternion.setFromAxisAngle(Y, ex.q.swing * Math.PI / 180);
  M.boom.quaternion.setFromAxisAngle(Z, ex.q.boom * Math.PI / 180);
  M.stick.quaternion.setFromAxisAngle(Z, -ex.q.stick * Math.PI / 180);
  M.bucket.quaternion.setFromAxisAngle(Z, -ex.q.bucket * Math.PI / 180);
  if (M.link) { const p = ex.linkPin(ex.q.bucket); M.link.position.x = p[0]; M.link.position.y = p[1]; }
  M.root.updateMatrixWorld(true);
  aimAll(aimers);
  if (hoses) hoses.update();
  if (tracks) tracks.update(trackDist);
  for (const s of spinners) s.obj.quaternion.copy(s.q0).multiply(_qa.setFromAxisAngle(Z, -trackDist[s.side] / s.r));
}

// cab camera
let cab = false, cabYaw = 0, cabPitch = -0.12, bucketCam = false;
const cabEye = new THREE.Vector3(0.9, 1.25, -0.75);
let cabEyeNode = null;   // EX_cab_eye in the v3 models: an empty at the seated operator's eyes, looking along its +X
const _cq = new THREE.Quaternion(), _cq2 = new THREE.Quaternion(), _cq3 = new THREE.Quaternion(), _cm = new THREE.Matrix4(), _cx = new THREE.Vector3(), _cy = new THREE.Vector3(), _cz = new THREE.Vector3();
// the cab view, clear (the owner, 5 Dec: "posts/frame in the way, too dark/cramped, super dark inside"): the cab itself (the
// house's own shape, not the boom, arm or bucket) is not drawn within CAB_CLEAR of the eye, so its posts, roof edge and
// the dark inside by the seat go, and a little more light (CAB_EXP). (Not drawing everything that near cut the arm away
// and left the bucket floating.) ?cabclear= ?cabexp= (?cabclear=0 ?cabexp=1.5: as before)
const CAB_CLEAR = +(Q.get('cabclear') ?? 1.8), CAB_EXP = +(Q.get('cabexp') || 1.8), EXP0 = renderer.toneMappingExposure, CAB_NEAR = 0.05;
const cabClearU = { cabEye: { value: new THREE.Vector3() }, cabR: { value: 0 } };
function cabClearPatch(root) {   // the house's own meshes: a fragment within cabR of cabEye is not drawn
  root.traverse((m) => {
    if (!m.isMesh) return;
    m.material = m.material.clone();
    m.material.onBeforeCompile = (sh) => {
      sh.uniforms.cabEye = cabClearU.cabEye; sh.uniforms.cabR = cabClearU.cabR;
      sh.vertexShader = 'varying vec3 vCabW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvCabW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform vec3 cabEye; uniform float cabR; varying vec3 vCabW;\n' + sh.fragmentShader.replace('void main() {', 'void main() {\n  if (cabR > 0.0 && distance(vCabW, cabEye) < cabR) discard;');
    };
    m.material.customProgramCacheKey = () => 'cabclear';
  });
}
function setCab(on) {
  cab = on; bucketCam = false; controls.enabled = !on;
  camera.fov = on ? (cabEyeNode ? 72 : 68) / LOOK.cabZoom : 42; camera.near = on ? CAB_NEAR : 0.05; camera.updateProjectionMatrix();
  renderer.toneMappingExposure = on ? CAB_EXP : EXP0; cabClearU.cabR.value = on ? CAB_CLEAR : 0;
  if (input.touch && input.touch.bCab) input.touch.bCab.textContent = 'Cab view';
}
// the bucket view (the owner, 4 Dec: his phone should show what the pictures sent to him show): the pictures' camera, above
// and beside the bucket looking down into the bowl, from further back so the bucket and its dirt fit a phone's short
// screen (3.6 m up, 3 m to the side away from the truck, 2.3 m back toward the machine: about 5 m off), eased so it
// never jumps. On a phone the bottom middle is taken by the low row of Fast, Drive and HONK and the top by the buttons:
// the view turns so the bucket sits a little under halfway down; on a computer it is in the middle.
// The Cab view button steps outside, cab, bucket.
// BC_UP: the bucket's place on a phone, below the middle by that share of half the screen (0.16 = 58% down, then under
// the floor plate's top 8% of the auto switch's frames; -0.1 since Run 3 step 0b: 45% down, above the middle)
const BC_UP = +(Q.get('bcup') || (Q.get('phonecam') === '0' ? 0.16 : -0.1));
const bcP = new THREE.Vector3(), bcT = new THREE.Vector3(), bcE = new THREE.Vector3(), _bw = new THREE.Vector3(), _bt = new THREE.Vector3();
// the player's own look and zoom (the owner, 5 Dec: "bring back the zoom ... look at anything, not a fixed position"): the bucket
// view turned round the bucket (bYaw, bPitch radians) and moved in or out (bZoom: distance times this); the cab's zoom
// (cabZoom: how much narrower it sees). The outside view keeps its own in the camera's place (the orbit). Double tap: back.
const LOOK = { bYaw: 0, bPitch: 0, bZoom: 1, cabZoom: 1 };
function bucketEye(out) {   // where the bucket view's eye is with the player's turn and zoom on it (never under the ground)
  const o = _v.copy(bcP).sub(bcT), r = o.length() * LOOK.bZoom;
  const th = Math.atan2(o.x, o.z) + LOOK.bYaw, ph = Math.max(-0.15, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, o.y / (o.length() || 1)))) + LOOK.bPitch));
  out.set(bcT.x + r * Math.cos(ph) * Math.sin(th), bcT.y + r * Math.sin(ph), bcT.z + r * Math.cos(ph) * Math.cos(th));
  const gy = groundAt(out.x, out.z) + 0.4; if (out.y < gy) out.y = gy;
  return out;
}
let bcSide = 1, bcInit = false;
function setBucketCam() {
  setCab(false); bucketCam = true; controls.enabled = false; bcInit = false;
  if (input.touch && input.touch.bCab) input.touch.bCab.textContent = 'Bucket view';
}
function placeBucketCam(cam = camera, kP = 0.15, kT = 0.2) {   // (k: the easing each call; the auto switch gives it by time)
  const B = bucket.basis(), P = bucket.P, L = bucket.lipWorld(B), cx = (P[0] + L[0]) / 2, cy = (P[1] + L[1]) / 2, cz = (P[2] + L[2]) / 2;
  let dx = cx - ex.pos[0], dz = cz - ex.pos[2]; const n = Math.hypot(dx, dz) || 1; dx /= n; dz /= n;
  let sx = -dz * bcSide, sz = dx * bcSide;
  if (truck && truck.visible) {   // away from the truck; the other side only once it is clearly better (no flip-flop)
    const H = truck.hinge();
    if (Math.hypot(cx + sx - H[0], cz + sz - H[1]) + 0.5 < Math.hypot(cx - sx - H[0], cz - sz - H[1])) { bcSide = -bcSide; sx = -sx; sz = -sz; }
  }
  // raised (over the truck or the pile, 0.8 to 2 m up) it comes round in front of the bucket instead of back toward the
  // machine: from back there the stick and boom filled half a phone's screen (Run 3 step 0b, the auto switch's dump)
  const up = Q.get('phonecam') === '0' ? 0 : Math.max(0, Math.min(1, (cy - groundAt(cx, cz) - 0.8) / 1.2)), back = 2.3 - 3.3 * up * up * (3 - 2 * up);
  _bw.set(cx + sx * 3.0 - dx * back, cy + 3.6, cz + sz * 3.0 - dz * back); _bt.set(cx, cy, cz);
  const gy = groundAt(_bw.x, _bw.z) + 0.6; if (_bw.y < gy) _bw.y = gy;   // never under the ground beside a deep hole
  if (!bcInit) { bcP.copy(_bw); bcT.copy(_bt); bcInit = true; } else { bcP.lerp(_bw, kP); bcT.lerp(_bt, kT); }
  bucketEye(bcE); cam.position.copy(bcE); cam.lookAt(bcT);
  if (input.touch) {   // the bucket in the middle, BC_UP below it (45% down: above the floor plate of Fast, Drive, HONK)
    const tv = Math.tan(camera.fov * Math.PI / 360);
    cam.rotateX(Math.atan(BC_UP * tv));
  }
}
function placeCab() {
  if (cabEyeNode) {   // follow the eye node exactly (it moves with the house and the machine's pitch and roll); look-around turns about its up and right
    cabEyeNode.updateWorldMatrix(true, false);
    cabEyeNode.matrixWorld.decompose(camera.position, _cq, _v);
    _cq.multiply(_cq2.setFromAxisAngle(_cy.set(0, 1, 0), cabYaw)).multiply(_cq3.setFromAxisAngle(_cz.set(0, 0, 1), cabPitch));
    _cm.makeRotationFromQuaternion(_cq); _cm.extractBasis(_cx, _cy, _cz);   // node +X forward, +Y up, +Z right
    _cm.makeBasis(_cz, _cy, _cx.negate()); camera.quaternion.setFromRotationMatrix(_cm);
    return;
  }
  _v.copy(cabEye); M.house.localToWorld(_v); camera.position.copy(_v);
  const yaw = (ex.heading + ex.q.swing) * Math.PI / 180 + cabYaw;
  const dir = new THREE.Vector3(Math.cos(yaw) * Math.cos(cabPitch), Math.sin(cabPitch), -Math.sin(yaw) * Math.cos(cabPitch));
  camera.lookAt(_v.add(dir));
}
// free look and zoom in every view (the owner, 5 Dec: "bring back the ability where I can zoom in ... at anything, it doesn't
// have to be a fixed position"): one finger (or the mouse) drags to look, two fingers pinch to zoom (the wheel on a
// computer), a double tap puts the view back. Outside: the camera turns round what it follows and moves in or out (kept
// as the phone's auto switch comes and goes); bucket view: round the bucket (LOOK); cab: look round and zoom the eye.
// The sticks, pedals and buttons keep their own fingers (they catch them first), so looking never fights the controls.
// On a computer the outside view keeps the orbit controls for the mouse; touches always come here (caught before them).
const ptrs = new Map(); let pinchD = 0, tapT = -1, tapX = 0, tapY = 0;
const camViewNow = () => (cab ? 'cab' : bucketCam || autoB || autoS > 0 ? 'bucket' : 'out');
function lookBy(dx, dy) {
  const v = camViewNow();
  if (v === 'cab') { cabYaw -= dx * 0.004; cabPitch = Math.max(-1.2, Math.min(0.6, cabPitch - dy * 0.004)); return; }
  if (v === 'bucket') {   // (up and down only as far as the eye can go: -0.15 to 1.5 rad over the bucket, see bucketEye)
    const o = _v.copy(bcP).sub(bcT), ph0 = Math.asin(Math.max(-1, Math.min(1, o.y / (o.length() || 1))));
    LOOK.bYaw -= dx * 0.006; LOOK.bPitch = Math.max(-0.15 - ph0, Math.min(1.5 - ph0, LOOK.bPitch + dy * 0.005)); return;
  }
  const o = _v.copy(camera.position).sub(controls.target), r = o.length();   // outside: round what it follows
  const th = Math.atan2(o.x, o.z) - dx * 0.006, ph = Math.max(0.05, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, o.y / r))) + dy * 0.005));
  camera.position.set(controls.target.x + r * Math.cos(ph) * Math.sin(th), controls.target.y + r * Math.sin(ph), controls.target.z + r * Math.cos(ph) * Math.cos(th));
  _ocOff.copy(camera.position).sub(controls.target);
}
function zoomBy(f) {   // f over 1: closer
  const v = camViewNow();
  if (v === 'cab') { LOOK.cabZoom = Math.max(1, Math.min(3, LOOK.cabZoom * f)); camera.fov = (cabEyeNode ? 72 : 68) / LOOK.cabZoom; camera.updateProjectionMatrix(); return; }
  if (v === 'bucket') { LOOK.bZoom = Math.max(0.35, Math.min(3, LOOK.bZoom / f)); return; }
  const o = _v.copy(camera.position).sub(controls.target), r = Math.max(3, Math.min(80, o.length() / f));
  camera.position.copy(controls.target).add(o.setLength(r)); _ocOff.copy(camera.position).sub(controls.target);
}
function resetLook() {
  const v = camViewNow();
  if (v === 'cab') { cabYaw = 0; cabPitch = -0.12; LOOK.cabZoom = 1; camera.fov = cabEyeNode ? 72 : 68; camera.updateProjectionMatrix(); }
  else if (v === 'bucket') { LOOK.bYaw = 0; LOOK.bPitch = 0; LOOK.bZoom = 1; }
  else if (TOUCH && AUTOCAM) { const k = autoN; view('overview'); autoN = k; } else view('overview');
}
const lookTouch = (e) => e.target === renderer.domElement && !menu.camera() && (e.pointerType === 'touch' || !controls.enabled);
addEventListener('pointerdown', (e) => {
  if (!lookTouch(e)) return;
  if (e.pointerType === 'touch') e.stopPropagation();   // (before the orbit controls see it)
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinchD = Math.hypot(a.x - b.x, a.y - b.y); }
}, true);
addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  if (e.pointerType === 'mouse' && e.buttons === 0) { ptrs.delete(e.pointerId); return; }   // a lost button-up: stop turning
  if (e.pointerType === 'touch') e.stopPropagation();
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 1) lookBy(dx, dy);
  else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinchD > 0 && d > 0) zoomBy(d / pinchD); pinchD = d; }
}, true);
const lift = (e) => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  ptrs.delete(e.pointerId); pinchD = 0;
  if (ptrs.size === 1) { const q = [...ptrs.values()][0]; q.x0 = q.x; q.y0 = q.y; q.t0 = -1e9; }   // the other finger of a pinch: no tap
  if (e.type !== 'pointerup' || e.pointerType !== 'touch') return;
  const now = performance.now();
  if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 12 || now - p.t0 > 300) return;   // a drag or a long press: not a tap
  if (now - tapT < 350 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 40) { tapT = -1; resetLook(); }
  else { tapT = now; tapX = e.clientX; tapY = e.clientY; }
};
addEventListener('pointerup', lift, true); addEventListener('pointercancel', lift, true);
renderer.domElement.addEventListener('wheel', (e) => { if (controls.enabled || menu.camera()) return; e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });

// ------------------------------------------------------------------ the rock truck model, driven by truck.js
const T = {};
let truck = null, beds = [], truckAimers = [], wheels = [], spinners = [], bedMesh = null, bedGeo = null, rear0Y = 0, front0Y = 0, tyres = null;
// The rock trucks (js/fleet.js: a job hires 1 to 3, taking turns). `truck` and the drawn parts above (T, beds, wheels,
// the box's dirt mesh, its engine) are always ONE truck's: the one the machine works with (fleet.focus). Each truck keeps
// its own set in views[k]; useView(k) swaps them in, so the truck code below runs unchanged for each truck in turn.
let fleet = null, views = [], vi = 0;
const viewNow = () => ({ T: { ...T }, beds, truckAimers, wheels, tyres, bedMesh, bedGeo, bedDraw, rear0Y, front0Y, bedWall, bedClip, bedU, trEngine, pourWas, truck, steel });
function useView(k) {
  if (k === vi || !views[k]) return;
  views[vi] = viewNow(); vi = k; const v = views[k];
  for (const key of Object.keys(T)) delete T[key];
  Object.assign(T, v.T);
  ({ beds, truckAimers, wheels, tyres, bedMesh, bedGeo, bedDraw, rear0Y, front0Y, bedWall, bedClip, bedU, trEngine, pourWas, truck, steel } = v);
}
// run fn(truck) with each truck's view in (all: parked ones too, to hide them), then back to the one the machine works with
function eachTruck(fn, all = false) {
  if (!fleet) { if (truck) fn(truck); return; }
  const back = vi, list = all ? fleet.trucks : fleet.active;
  try { for (const t of list) { useView(fleet.trucks.indexOf(t)); fn(t); } } finally { useView(back); }
}
function focusTruck() {   // the machine works with this truck now: its view in, the operator told
  if (!fleet) return;
  useView(fleet.trucks.indexOf(fleet.focus));
  if (op && op.truck !== truck) { op.truck = truck; op.bumps0 = truck.bumps; op.placeN = 0; }   // a new truck: its own count of bumps
}
// every truck's box and its dirt mesh (the resting lumps on a load are drawn with their own truck)
const bedsDrawn = () => { const out = []; eachTruck((t) => { if (bedMesh) out.push({ g: t.bed, mesh: bedMesh, on: t.visible }); }, true); return out; };
const allBeds = () => { const out = []; eachTruck((t) => { if (t.visible) out.push(...beds); }); return out; };
let steel = null;      // js/collide.js: the bucket, arm and boom cannot pass through the truck (null: no collision file, rule off)
const sounds = new Sounds();
// the two diesels (js/engine.js): how hard each works drives the engine sound and the exhaust smoke (js/smoke.js)
let exEngine = new ExEngine(), trEngine = new TruckEngine(), smokeK = 0;
const smoke = makeSmoke(THREE, scene, renderer, camera, { max: LITE ? 300 : 420 });
// dust off dry ground (js/smoke.js makeDust): the truck's tyres and its pour here; anything else can call dust.emit / dust.puff
const dust = makeDust(THREE, scene, renderer, camera, { max: LITE ? 120 : 180 });
const DUST_COL = (() => { const c = col('#a2937e'); return [c.r, c.g, c.b]; })();   // dry till and road dust, lighter in the air than on the ground
// jobs (js/job.js rules and money, js/jobsite.js marks, GPS and the running job)
const jobs = new JobSite(THREE, scene, grid);
// the job's topsoil and backfill piles go on the pile area (js/piles.js, Dirt Physics): its spots, its tally, its ground
jobs.setPiles({ area: [PILES.x0, PILES.z0, PILES.x1, PILES.z1], tally: (a, b, c, d) => pileTally(piles, a, b, c, d), groundAt: (x, z) => groundAt(x, z) }, SOIL);
// where a job's floor (14 by 11 m with its working room) goes on today's 24 m pad: long side along x, from the front of
// the machine's tracks to the pad's far edge, on the side away from the truck. The truck loads on a line 6 m out on the
// machine's cab side (z -3, its body out to z -1.5); the floor starts 0.6 m past that, so the truck's call-in, backing
// and backing past its spot all stay 0.5 m clear of it (checker 3 Dec: at the 1 Dec spot, x 1 to 12 by z -4.5 to 9.5,
// the truck backed 1.7 m into the dig, 3 m with no stop honk). The machine's track fronts stand 0.35 m onto it.
function jobSpot() { const xMax = grid.x0 + (grid.nx - 1) * grid.dx, L = 14, W = 11, lane = MACHINE_AT[1] - 6.0 + 1.5; return { cx: xMax - 0.05 - L / 2, cz: lane + 0.6 + W / 2, heading: 0 }; }
// the stacks' outlets where the machines are NOW (the drawn models are only posed at the next picture): place the
// machine and its house, and the truck, then let the smoke come out (every 2 steps = 60 times a game second)
// what the engine sound gets: each engine's speed and load, the pumps, the tracks, how far each is from the camera
function nearTruck() {   // the truck nearest the camera that is in sight: its engine, where it is, whether it is backing
  let best = null;
  eachTruck((t) => { if (!t.visible) return; const d = camera.position.distanceTo(T.root.position); if (!best || d < best.d) best = { d, E: trEngine, t }; });
  return best;
}
function engineVoices(run) {
  const E = exEngine, near = nearTruck(), TE = near ? near.E : trEngine;
  return [{ on: run, rpm: E.rpm, effort: E.fuel, boost: E.boost, flow: ex.flowUse, press: E.press, relief: E.squeal,
    trackV: ex.trackV.slice(), swingRate: ex.swingRate, swingMax: ex.swingMax, swingLoad: ex.swingLoad, trackOn: ex.foot && ex.foot.trackOn, trackPress: ex.foot && ex.foot.press, trackSlip: ex.foot && ex.foot.slip, dist: camera.position.distanceTo(M.root.position) },
  truck && { on: run && !!near, rpm: TE.rpm, effort: TE.fuel, boost: TE.boost, dist: near ? near.d : 1e3 }];
}
function poseExStack() {
  M.root.position.set(...ex.pos); M.root.rotation.set((ex.roll || 0) * Math.PI / 180, ex.heading * Math.PI / 180, (ex.pitch || 0) * Math.PI / 180, 'YZX');
  M.house.quaternion.setFromAxisAngle(Y, ex.q.swing * Math.PI / 180);
  M.exhaust.updateWorldMatrix(true, false);
}
function poseTruckStack() {
  T.root.position.set(truck.F[0], truck.y, truck.F[1]); T.root.rotation.set(truck.rollF, truck.hf, truck.pitch, 'YZX');   // as driveTruck poses it: on its tyres, pitch and roll
  T.exhaust.updateWorldMatrix(true, false);
}
// the truck's dust: the last axle's tyres throw it up behind them on bare dirt (more the faster it goes, none on grass),
// and the load pouring out of the tipped box raises a cloud where it lands
let pourWas = null;
function truckDust(dt) {
  if (!truck || !truck.visible) { pourWas = null; return; }
  const v = truck.v, s = Math.abs(v), dir = Math.sign(v);
  if (s > 0.8) {
    const W = truck.wheelList().filter((w) => w.rear), last = Math.min(...W.map((w) => w.x)), h = truck.hf - truck.gamma, u = [Math.cos(h), -Math.sin(h)];
    for (const w of W) {
      if (Math.abs(w.x - last) > 0.1) continue;
      const c = truck.toWorld(w.x - dir * (w.r || 0.8) * 0.8, 0, w.z), dry = 1 - grassT(c[0], c[2]);
      if (dry < 0.05) continue;
      const out = Math.sign(w.z) * 0.25, side = [-u[1] * out, u[0] * out];   // a little out to the side of each tyre
      // thrown up off the back of the tread, then carried along a little in the wake and stirred up to the box's height
      dust.emit(w, dt, Math.min(12, 1.8 * s) * dry, [c[0], groundAt(c[0], c[2]) + 0.6, c[2]],
        { vel: [u[0] * dir * 0.15 * s + side[0], 0.6 + 0.15 * s, u[1] * dir * 0.15 * s + side[1]], spread: 0.45, size: 1.1, grow: 1.5, life: 6,
          lift: 0.45 + 0.12 * s, thick: 0.26 * Math.min(1, Math.max(0, (s - 0.8) / 2.5)) * dry, color: DUST_COL });
    }
  }
  if (truck.state === 'tipping' || truck.state === 'lowering') {
    const now = truck.loadLoose(), flow = pourWas === null ? 0 : Math.max(0, pourWas - now) / dt;   // loose m3 a second leaving the box
    pourWas = now;
    if (flow > 0.02) {
      const t = truck.toWorld(truck.p.tail - 1.0, 0, 0);
      // a mass tip makes only a little low dust where it lands (the owner, 5 Dec: "looks dusty"); the old pour its cloud
      if (truck.massing()) dust.emit('pour', dt, Math.min(6, 1.2 * flow), [t[0], groundAt(t[0], t[2]) + 0.25, t[2]], { vel: [0, 0.35, 0], spread: 0.7, size: 0.9, grow: 1.0, life: 2.5, thick: 0.1, color: DUST_COL });
      else dust.emit('pour', dt, Math.min(30, 12 * flow), [t[0], groundAt(t[0], t[2]) + 0.5, t[2]], { vel: [0, 1.0, 0], spread: 0.9, size: 1.2, grow: 1.4, life: 5, thick: 0.35, color: DUST_COL });
    }
  } else pourWas = null;
}
function smokeTick(dt) {
  if (M.exhaust) { poseExStack(); smoke.emit(M.exhaust, dt, exEngine.fuel, exEngine.soot); }
  eachTruck((t) => { if (T.exhaust && t.visible) { poseTruckStack(); smoke.emit(T.exhaust, dt, trEngine.fuel, trEngine.soot); } truckDust(dt); });
  smoke.step(dt);
  dust.step(dt);
}
// test hook: smoke from one stack with set effort and black smoke, the game standing still, to judge how it looks.
// plan: [[seconds, effort, soot], ...]
function smokeLab(which, plan) {
  const tr = which === 'truck', node = tr ? T.exhaust : M.exhaust;
  if (!node || (tr && !truck)) return -1;
  if (tr) poseTruckStack(); else poseExStack();
  for (const [secs, effort, soot] of plan) for (let t = 0; t < secs - 1e-9; t += 1 / 60) { smoke.emit(node, 1 / 60, effort, soot); smoke.step(1 / 60); }
  render(); return smoke.live;
}
const EX_MUD = 1.45;   // how much mud on the excavator's tracks (1 = as set in its cakeMud call; the owner, 2 Dec, on the stills: more)
let trackDist = [0, 0], shake = 0, honkFlash = 0;
// a buried line struck (the job's gas or water service, js/jobsite.js): for STRIKE_S game seconds the machine stands
// (levers held still), gas blows dirt up out of the cut or water sprays, and the message says what it costs
const STRIKE_S = 8, STILL = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
const WATER_COL = (() => { const c = col('#c9d6df'); return [c.r, c.g, c.b]; })();
const strike = { t: 0, line: null, at: null };
function startStrike(h) {
  Object.assign(strike, { t: STRIKE_S, line: h.line, at: h.at, hushed: false });
  sounds.bang(0.35); sounds.leak(h.line.id, STRIKE_S); shake = Math.max(shake, 0.3);
}
// a strike in progress ends with the run it was in: start over, a new job, finishing or leaving it (checker 3 Dec: it
// carried into the next run, the machine frozen and the old message up)
function clearStrike() { if (strike.t > 0) sounds.leakStop(); Object.assign(strike, { t: 0, line: null, at: null, hushed: false }); }
function strikeStep(dt) {
  if (!(strike.t > 0)) return;
  strike.t = Math.max(0, strike.t - dt);
  const [x, , z] = strike.at, y = groundAt(x, z) + 0.15, f = Math.min(1, strike.t / 1.5);   // dies down over the last 1.5 s
  if (strike.line.id === 'gas') dust.emit('leak', dt, 28 * f, [x, y, z], { vel: [0, 3.5, 0], spread: 1.0, size: 0.7, grow: 1.2, life: 3, thick: 0.4, lift: 1.5, color: DUST_COL });
  else dust.emit('leak', dt, 60 * f, [x, y, z], { vel: [0, 5.5, 0], spread: 0.7, size: 0.35, grow: 0.5, life: 1.4, thick: 0.5, color: WATER_COL });
}
const strikeMsg = () => { const l = strike.line; return `${l.what.toUpperCase()} HIT, ${l.depth.toFixed(1)} m down. ${l.note[0].toUpperCase()}${l.note.slice(1)}. Repair $${l.cost.toLocaleString('en-CA')}, the job stands ${l.delay} h. ${jobs.run && jobs.run.strikes.length >= 2 ? 'No stars now' : 'One star at most now'}.`; };   // (was "a star off": a strike takes one off the work, and the schedule star only goes on top of two. Audit 10 Dec, H6-3)
let welcomeT = SHOT ? 0 : 8;   // the welcome line: first 8 seconds, gone at the first key or touch
const WELCOME = `The machine is digging by itself. ${TOUCH ? 'Move a stick' : 'Press W, A, S or D'} to take over.`;
for (const ev of ['keydown', 'pointerdown']) addEventListener(ev, () => { welcomeT = 0; }, { capture: true });
// the dig's ground window filled fast (js/graindig.js window(); audit 10 Dec, H1-2): the same heights as groundAt() at each
// point, the pad's worked out here as grid.heightAt does, the yard's and the pile area's from their grids where their boxes
// hold the point (as gap() === 0), the ground round the site as outerY. The pad's were most of the 6 to 22 ms
function groundFill(w) {
  const { NX, NZ, D, x0, z0, h } = w;
  const G = grid, gx0 = G.x0, gz0 = G.z0, gdx = G.dx, gnx = G.nx, gnz = G.nz, bank = G.bank, loose = G.loose;
  const box = (q) => [q.x0, q.x0 + (q.nx - 1) * q.dx, q.z0, q.z0 + (q.nz - 1) * q.dx];
  const [yx0, yx1, yz0, yz1] = box(yard), [px0, px1, pz0, pz1] = box(piles);
  for (let j = 0; j < NZ; j++) {
    const z = z0 + j * D, inZ = Math.abs(z) < HALF, yZ = z >= yz0 && z <= yz1, pZ = z >= pz0 && z <= pz1;
    // (the pad's rows: grid.heightAt's sums, in its order)
    const fz = (z - gz0) / gdx; let iz = Math.floor(fz); iz = Math.max(0, Math.min(gnz - 2, iz)); const tz = Math.max(0, Math.min(1, fz - iz));
    for (let i = 0; i < NX; i++) {
      const x = x0 + i * D, q = j * NX + i;
      if (inZ && Math.abs(x) < HALF) {
        const fx = (x - gx0) / gdx; let ix = Math.floor(fx); ix = Math.max(0, Math.min(gnx - 2, ix)); const tx = Math.max(0, Math.min(1, fx - ix));
        const c = iz * gnx + ix, c2 = c + gnx;
        h[q] = ((bank[c] + loose[c]) * (1 - tx) + (bank[c + 1] + loose[c + 1]) * tx) * (1 - tz) + ((bank[c2] + loose[c2]) * (1 - tx) + (bank[c2 + 1] + loose[c2 + 1]) * tx) * tz;
        continue;
      }
      if (yZ && x >= yx0 && x <= yx1) { h[q] = yard.heightAt(x, z); continue; }
      if (pZ && x >= px0 && x <= px1) { h[q] = piles.heightAt(x, z); continue; }
      h[q] = outerY(x, z);
    }
  }
}
function groundAt(x, z) {   // the pad, the dump yard, the pile area, or the stripped ground and grass around them (same shape as the drawn ground)
  if (Math.abs(x) < HALF && Math.abs(z) < HALF) return grid.heightAt(x, z);
  if (yard.gap(x, z) === 0) return yard.heightAt(x, z);
  if (piles.gap(x, z) === 0) return piles.heightAt(x, z);
  return outerY(x, z);
}
// the distance from (x, y) in the EX_Root frame (x forward, y up) to the track's pin line (rig file), m; 0 without one
function pinLineDist(rig, x, y) {
  const P = rig && rig.excavator && rig.excavator.track && rig.excavator.track.path_xz;
  if (!Array.isArray(P) || P.length < 3) return 0;
  let best = Infinity;
  for (let k = 0; k < P.length; k++) {
    const a = P[k], c = P[(k + 1) % P.length], dx = c[0] - a[0], dy = c[1] - a[1], L2 = dx * dx + dy * dy || 1e-12;
    const f = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
    best = Math.min(best, Math.hypot(a[0] + dx * f - x, a[1] + dy * f - y));
  }
  return best > 0.05 && best < 1 ? best : 0;
}
const radiusOf = (o) => { const b = new THREE.Box3().setFromObject(o); return Math.max(0.05, (b.max.y - b.min.y) / 2); };
function wheelPivots(root) {
  const named = []; root.traverse((o) => { if (/^TR_WheelPivot_/.test(o.name) && !o.isMesh && !/_mesh$/.test(o.name)) named.push(o); });
  if (named.length) return named.map((o) => ({ obj: o, r: radiusOf(o), q0: o.quaternion.clone() }));
  // stand-in model: the wheel parts are loose, so give each wheel its own pivot at its centre
  const groups = {}, out = [];
  root.traverse((o) => { const m = /^TR_wheel_(.+?)_(L|R)_/.exec(o.name); if (m && o.isMesh) (groups[m[1] + m[2]] ||= []).push(o); });
  for (const parts of Object.values(groups)) {
    const parent = parts[0].parent, box = new THREE.Box3();
    parts.forEach((p) => box.expandByObject(p));
    const c = parent.worldToLocal(box.getCenter(new THREE.Vector3()));
    const piv = new THREE.Group(); piv.position.copy(c); parent.add(piv);
    parts.forEach((p) => { piv.add(p); p.position.sub(c); });
    out.push({ obj: piv, r: (box.max.y - box.min.y) / 2, q0: piv.quaternion.clone() });
  }
  return out;
}
// the box's inside, measured off the truck model (js/truckbox.js, shared with the number tests)
// measured once per truck model and box data: the three trucks are copies of one model, and it was measured four times at
// every start (each truck, then once more for M.bedMeasured): 0.9 s of a computer's start-up, about 4 s on a slow phone
// (dev/probe_loadprof.mjs, 10 Dec; the owner: "over a minute" to load on his phone). The truck only reads it (Truck.setBed).
const BEDS = new WeakMap();   // the box's first mesh's shape -> { box, bed }
function bedFromModel(box) {
  let g = null; T.body.traverse((o) => { if (!g && o.isMesh) g = o.geometry; });
  const had = g && BEDS.get(g); if (had && had.box === box) return had.bed;
  const bed = measureBed(THREE, T, box); if (g) BEDS.set(g, { box, bed }); return bed;
}
function makeBedMesh() {
  const g = truck.bed;
  bedWall = null;   // a new box: its wall tops are measured again
  bedGeo = new THREE.BufferGeometry();
  // drawn BED_SUB times finer than the 10 cm cells, so the load's top can show broken clods (the owner, 5 Dec: "it looks like
  // sand in the back but comes out in chunks"): each drawn point is the cells' height, blended, plus clod relief
  const S = BED_SUB, NX = (g.nx - 1) * S + 1, NZ = (g.nz - 1) * S + 1, nv = NX * NZ, idx = [];
  // the wall cells next to the dirt ('edge' cells) carry their open neighbours' dirt and are drawn half a cell in, at the
  // wall's face: without them the drawing stopped half a cell short of every wall and the tail, a slot you saw the
  // ground and the pile through (the owner, 5 Dec: "you can see the gap on the box ... and the pile seeing through it")
  const edge = new Int32Array(g.n).fill(-1), nb = [], OX = new Float32Array(g.n), OZ = new Float32Array(g.n);
  for (let z = 0; z < g.nz; z++) for (let x = 0; x < g.nx; x++) {
    const i = g.idx(x, z); if (!g.solid[i]) continue;
    let list = [];
    for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + ox, Z = z + oz; if (X >= 0 && X < g.nx && Z >= 0 && Z < g.nz && !g.solid[g.idx(X, Z)]) list.push([ox, oz]); }
    if (!list.length) for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const X = x + ox, Z = z + oz; if (X >= 0 && X < g.nx && Z >= 0 && Z < g.nz && !g.solid[g.idx(X, Z)]) list.push([ox, oz]); }
    if (!list.length) continue;
    let sx = 0, sz = 0; for (const [ox, oz] of list) { sx += ox; sz += oz; }
    OX[i] = 0.5 * Math.sign(sx); OZ[i] = 0.5 * Math.sign(sz);
    edge[i] = nb.length; nb.push(list.length, ...list.map(([ox, oz]) => g.idx(x + ox, z + oz)));
  }
  const drawn = (i) => !g.solid[i] || edge[i] >= 0;
  bedDraw = { S, NX, NZ, nv, edge, nb: Int32Array.from(nb), OX, OZ, Bk: new Float32Array(g.n), Dp: new Float32Array(g.n), H: new Float32Array(g.n), F: new Float32Array(g.n), FS: new Float32Array(g.n), L: new Float32Array(g.n) };
  for (let vz = 0; vz < NZ - 1; vz++) for (let vx = 0; vx < NX - 1; vx++) {
    const x = Math.floor(vx / S), z = Math.floor(vz / S), a0 = g.idx(x, z), q = [a0, a0 + 1, a0 + g.nx, a0 + g.nx + 1];
    if (!q.every(drawn) || q.every((i) => g.solid[i])) continue;
    const a = vz * NX + vx, b = a + 1, c = a + NX, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const uv = new Float32Array(nv * 2);
  for (let k = 0; k < nv; k++) {
    const vx = k % NX, vz = (k / NX) | 0, x = Math.min(g.nx - 2, Math.floor(vx / S)), z = Math.min(g.nz - 2, Math.floor(vz / S)), fx = vx / S - x, fz = vz / S - z;
    uv[2 * k] = (g.wx(x) + fx * (g.wx(x + 1) - g.wx(x))) / 1.9; uv[2 * k + 1] = (g.wz(z) + fz * (g.wz(z + 1) - g.wz(z))) / 1.9;
  }
  bedGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  bedGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  bedGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  bedGeo.setAttribute('aDirt', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  bedGeo.setIndex(idx);
  bedMesh = new THREE.Mesh(bedGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  dirtSurface(THREE, bedMesh.material, { soil: SOILS });
  bedMesh.castShadow = bedMesh.receiveShadow = true; bedMesh.frustumCulled = false;
  T.body.updateMatrix(); bedMesh.matrixAutoUpdate = false; bedMesh.matrix.copy(T.body.matrix).invert();
  T.body.add(bedMesh);
  g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 };
}
// the box's wall tops, station by station along it (the lowest wall a cell's dirt could run over at its station)
let bedWall = null, bedClip = false; const _bc = new THREE.Color();
// the box load drawn finer than its cells (3: 3.3 cm), with broken clod relief by material: clay and topsoil heaped as
// clods 5-12 cm across, a few cm proud (as the bucket's load, js/loadlook.js); sand smooth. ?boxclods=0: the old smooth top
const BED_SUB = LITE || TOUCH ? 2 : 3,   // (phones 2: a rebuild costs about 4 ms on a desktop at 3)
      BOX_CLODS = Q.get('boxclods') !== '0', BOX_CLOD_A = [0.05, 0.015];
let bedDraw = null, bedU = 0;
function updateBed() {
  const g = truck.bed;
  if (!bedWall) {
    bedWall = new Float64Array(g.nx).fill(Infinity);
    for (const [i, rim] of truck.rim) { const x = i % g.nx; bedWall[x] = bedWall[x] === Infinity ? rim : Math.max(bedWall[x], rim); }
  }
  // box up: the box's 'up' points out over the pile, so dirt held at the tail past the wall tops (it waits there, dammed by
  // the pile, until the truck creeps ahead) drew as a plank sticking out of the box. It is drawn no higher than the walls
  // (drawing only: the books keep it in the box, and it shows again as the truck pulls ahead and it runs out)
  // (a mass tip: the heap rides up whole and is drawn whole; cutting it to the walls is what made "the top layer
  // disappear" the moment the box started up: the owner, 5 Dec)
  const clip = truck.tip > 0.1 && !truck.massing();
  if (clip !== bedClip) { bedClip = clip; g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 }; }
  // a mass tip moves the load a whole cell (10 cm) at a time; drawn, it slides the part of a cell it has gone since
  // (truck.mass.s), so it glides instead of jumping 10 cm every few frames (the owner, 5 Dec: "forced and glitchy")
  const u = truck.mass ? Math.min(0.999, Math.max(0, truck.mass.s / g.dx)) : 0;
  if (u !== bedU) { bedU = u; g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 }; }
  const r = g.dirty;
  if (!bedGeo || r.x0 > r.x1) return;
  const P = bedGeo.getAttribute('position').array, C = bedGeo.getAttribute('color').array, D = bedGeo.getAttribute('aDirt').array;
  const { S, NX, nv, H, F, FS, L: LL, Bk, Dp } = bedDraw;
  for (let i = 0; i < g.n; i++) {
    const L = g.loose[i], has = L > 0.004;
    H[i] = has ? (clip ? Math.min(g.bank[i] + L, Math.max(g.bank[i], bedWall[i % g.nx] + 0.03)) : g.bank[i] + L) : g.bank[i] - 0.06;
    F[i] = L > 0 ? Math.min(1, g.ltop[i] / L) : 0; FS[i] = L > 0 ? Math.min(1, g.lsand[i] / L) : 0; LL[i] = L;
  }
  // edge cells: their open neighbours' dirt, averaged
  const { edge, nb, OX, OZ } = bedDraw;
  for (let i = 0; i < g.n; i++) {
    const e = edge[i]; if (e < 0) continue;
    const m = nb[e]; let h = 0, f = 0, fs = 0, l = 0;
    for (let k = 1; k <= m; k++) { const j = nb[e + k]; h += H[j]; f += F[j]; fs += FS[j]; l += LL[j]; }
    H[i] = h / m; F[i] = f / m; FS[i] = fs / m; LL[i] = l / m;
  }
  // the box floor (Bk) stays put; the dirt on it (Dp, its depth drawn) is read u cells further in
  for (let i = 0; i < g.n; i++) {
    const e = edge[i];
    if (e < 0) Bk[i] = g.bank[i];
    else { const m = nb[e]; let b = 0; for (let k = 1; k <= m; k++) b += g.bank[nb[e + k]]; Bk[i] = b / m; }
    Dp[i] = H[i] - Bk[i];
  }
  const at = (A, px, pz) => {
    const x = Math.max(0, Math.min(g.nx - 2, Math.floor(px))), z = Math.max(0, Math.min(g.nz - 2, Math.floor(pz)));
    const fx = Math.max(0, Math.min(1, px - x)), fz = Math.max(0, Math.min(1, pz - z)), a = g.idx(x, z);
    return A[a] * (1 - fx) * (1 - fz) + A[a + 1] * fx * (1 - fz) + A[a + g.nx] * (1 - fx) * fz + A[a + g.nx + 1] * fx * fz;
  };
  // the clods ride with the load: their pattern is laid in cells counted from the load's own start, so as the mass tip
  // shifts it tailward a cell at a time, the clods go with it instead of the dirt sliding under a fixed pattern
  const n = truck.mass ? truck.mass.n : 0, dx = g.dx;
  for (let k = 0; k < nv; k++) {
    const vx = k % NX, vz = (k / NX) | 0, x = Math.min(g.nx - 2, Math.floor(vx / S)), z = Math.min(g.nz - 2, Math.floor(vz / S)), fx = vx / S - x, fz = vz / S - z;
    const a = g.idx(x, z), w00 = (1 - fx) * (1 - fz), w10 = fx * (1 - fz), w01 = (1 - fx) * fz, w11 = fx * fz;
    const bl = (A) => A[a] * w00 + A[a + 1] * w10 + A[a + g.nx] * w01 + A[a + g.nx + 1] * w11;
    const px = vx / S + u, pz = vz / S, L = at(LL, px, pz), f = at(F, px, pz), fs = Math.min(1, at(FS, px, pz)), has = L > 0.004;
    // clod relief where the dirt is earth (not sand) and deep enough to have a top of its own
    let rel = 0;
    if (BOX_CLODS && has) {
      const kc = (1 - fs) * smooth(0.02, 0.12, L), X = (px + n) * dx, Z = pz * dx;
      if (kc > 0.01) rel = kc * (plates(X, Z, 0.11, BOX_CLOD_A[0], 41) + plates(X, Z, 0.045, BOX_CLOD_A[1], 57));
    }
    P[3 * k] = g.wx(x) + (fx + bl(OX)) * (g.wx(x + 1) - g.wx(x)); P[3 * k + 1] = bl(Bk) + at(Dp, px, pz) + rel; P[3 * k + 2] = g.wz(z) + (fz + bl(OZ)) * (g.wz(z + 1) - g.wz(z));
    // mottled like the loose dirt on the ground; the creases between clods darker, their tops a touch lighter
    const v = (0.78 + 0.4 * vHash[(Math.floor(px) + n + z * g.nx) % vHash.length]) * (1 + Math.max(-0.35, Math.min(0.15, 5 * rel)));
    D[3 * k] = has ? 1 - 0.8 * fs : 0; D[3 * k + 1] = f;
    looseMix(_bc, f, fs); C[3 * k] = _bc.r * v; C[3 * k + 1] = _bc.g * v; C[3 * k + 2] = _bc.b * v;
  }
  bedGeo.getAttribute('position').needsUpdate = true; bedGeo.getAttribute('color').needsUpdate = true; bedGeo.getAttribute('aDirt').needsUpdate = true;
  bedGeo.computeVertexNormals();
  g.dirty = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
}
function aimAll(list) {
  for (const a of list) {
    a.obj.parent.worldToLocal(a.target.getWorldPosition(_v));
    if (a.ball) { a.obj.quaternion.copy(_qa.setFromUnitVectors(a.dir0, _v.normalize())).multiply(a.q0); continue; }   // ball-jointed: turn freely to face the far pin
    const ang = a.axis === 'y' ? Math.atan2(-_v.z, _v.x) : Math.atan2(_v.y, _v.x);
    a.obj.quaternion.copy(_qa.setFromAxisAngle(a.axis === 'y' ? Y : Z, ang - a.a0)).multiply(a.q0);
    if (a.stretch) a.obj.scale.z = a.s0.z * (a.axis === 'y' ? Math.hypot(_v.x, _v.z) : Math.hypot(_v.x, _v.y)) / a.d0;
  }
}
function driveTruck() {
  if (!truck) return;
  T.root.visible = truck.visible;
  if (!truck.visible) return;   // away, or not hired: nothing to pose
  T.root.position.set(truck.F[0], truck.y, truck.F[1]); T.root.rotation.set(truck.rollF, truck.hf, truck.pitch, 'YZX');   // on its tyres: pitch, roll (as truck.frame())
  T.rear.rotation.set(truck.rollR - truck.rollF, -truck.gamma, 0, 'YXZ');
  T.body.quaternion.copy(T.bodyQ0).multiply(_qa.setFromAxisAngle(Z, truck.tip));   // box tip about its hinge (front up)
  // the truck sits down on its tyres as the box fills: the front unit by what the front tyres give, the rear unit by what
  // the bogie's tyres give (models with their own tyre meshes: js/tyres.js; older models: the rear springs squat 7 cm)
  const ld = Math.min(1, truck.loadKg() / truck.p.payload);
  if (tyres) {
    const sF = RIDE.spring.front * ld, sR = RIDE.spring.bogie * ld;   // the frames settle on their springs as well; the wheels do not
    const dF = RIDE.front[0] + (RIDE.front[1] - RIDE.front[0]) * ld + sF, dR = RIDE.bogie[0] + (RIDE.bogie[1] - RIDE.bogie[0]) * ld + sR;
    T.front.position.y = front0Y - dF; T.rear.position.y = rear0Y + dF - dR;   // the rear unit hangs on the front unit's node
    for (const w of wheels) w.obj.position.y = w.y0 + (w.obj.parent === T.rear ? sR : sF);
  } else T.rear.position.y = rear0Y - 0.07 * ld;
  for (const w of wheels) w.obj.quaternion.copy(w.q0).multiply(_qa.setFromAxisAngle(Z, -truck.odo / w.r));
  swayTruck();
  T.root.updateMatrixWorld(true);
  aimAll(truckAimers);
  if (tyres) tyres.update(groundAt, ld);   // rubber flat on the ground, sidewalls bulging by the load
  updateBed();
}
// the frames sway on their springs (truck.ride, js/truck.js). A real hauler's hitch only steers and twists: braking and
// pulling away pitch BOTH units together, about a point between the front axle and the bogie (truck.p.sway.pivotShare of
// the way back: the front springs give more than the bogie's), at hitch height; in a turn each unit leans on its own (the
// front about the hitch, the rear about the bogie middle at axle height). The wheels stay where the tyres put them.
// In matrices, each node in its parent's frame: front F' = F Sp Sr; front wheels W' = (Sp Sr)^-1 W; rear unit
// R' = Sr^-1 R Rr (it pitches with the front, not its lean, and leans on its own); rear wheels W' = Rr^-1 R^-1 Sp^-1 R W.
const _sw = { Sp: new THREE.Matrix4(), Sr: new THREE.Matrix4(), Rr: new THREE.Matrix4(), R0: new THREE.Matrix4(), K: new THREE.Matrix4(), m: new THREE.Matrix4(),
  t: new THREE.Matrix4(), e: new THREE.Euler(), v: new THREE.Vector3(), b: new THREE.Vector3() };
function turnAbout(out, p, rx, rz) {   // out = T(p) rot T(-p)
  const { m, t, e } = _sw;
  return out.makeTranslation(p.x, p.y, p.z).multiply(m.makeRotationFromEuler(e.set(rx, 0, rz, 'ZXY'))).multiply(t.makeTranslation(-p.x, -p.y, -p.z));
}
function setLocal(node, M) { M.decompose(node.position, node.quaternion, node.scale); }
function swayTruck() {
  if (!T.sway) return;
  const W = T.sway, r = truck.ride, S = _sw;
  // back to the unswayed pose: the lines above set the heights (with tyres) and the turns they own; older models without
  // tyre meshes never set the front unit's or the wheels' height, so those come back too (else each frame's sway adds up)
  T.front.position.x = W.f0.x; T.front.position.z = W.f0.z; T.front.quaternion.copy(W.fq0); T.front.scale.copy(W.fs0);
  if (!tyres) T.front.position.y = W.f0.y;
  T.rear.position.x = W.r0.x; T.rear.position.z = W.r0.z; T.rear.scale.copy(W.rs0);
  for (const w of wheels) { w.obj.position.x = w.p0.x; w.obj.position.z = w.p0.z; w.obj.scale.copy(w.s0); if (!tyres) w.obj.position.y = w.y0; }
  if (!r || !truck.visible) return;
  T.front.updateMatrix(); T.rear.updateMatrix(); S.R0.copy(T.rear.matrix);
  // the pitch point, in the front unit's frame: between the front axle and the bogie middle, at hitch height
  S.b.copy(W.mid).applyMatrix4(S.R0);
  const k = (truck.p.sway || {}).pivotShare ?? 0.65;
  S.v.copy(W.fmid).lerp(S.b, k); S.v.y = T.rear.position.y;
  turnAbout(S.Sp, S.v, 0, r.pitch);
  S.v.copy(T.rear.position); turnAbout(S.Sr, S.v, r.roll, 0);
  turnAbout(S.Rr, W.mid, r.rollR, 0);
  // the front unit and its wheels
  S.K.multiplyMatrices(S.Sp, S.Sr);
  setLocal(T.front, S.m.multiplyMatrices(T.front.matrix, S.K));
  S.K.invert();
  for (const o of W.wheelsF) { o.updateMatrix(); setLocal(o, S.m.multiplyMatrices(S.K, o.matrix)); }
  // the rear unit: pitches with the front, does not take its lean, leans on its own
  S.K.copy(S.Sr).invert().multiply(S.R0).multiply(S.Rr); setLocal(T.rear, S.K);
  // its wheels: back where they were
  S.K.copy(S.Rr).invert().multiply(S.t.copy(S.R0).invert()).multiply(S.m.copy(S.Sp).invert()).multiply(S.R0);
  for (const o of W.wheelsR) { o.updateMatrix(); setLocal(o, S.m.multiplyMatrices(S.K, o.matrix)); }
}
function doHonk(own = true) {
  sounds.horn(); if (own) honkFlash = 0.7;
  // called in while the machine is off the pad (out on the pile area): it loads beside the machine, so it would drive
  // through the piles. The driver stays put and says so
  // (also an empty truck standing at the machine: the honk would send it round to back in beside it again: checker)
  const callIn = truck && (truck.state === 'waiting' || truck.state === 'loading' && truck.loadKg() < 1000 && truck.placeMove() !== 'ok');
  if (callIn && offPad()) { truck.say("Driver: I can't get to you up there. Come back onto the pad and honk.", 4); return; }
  if (fleet) fleet.honk(); else if (truck) truck.honk();
}   // the banner is for the player's own horn, not the auto operator's
const HORN = TOUCH ? 'tap HONK' : 'press H';
const TRUCK_SAYS = { waiting: 'waiting to be called in', coming: 'coming around', backing: 'backing up', stopping: 'stopping',
  leaving: 'heading out with the load', away: 'at the dump', returning: 'coming back empty',
  parked: 'parked', tipping: 'tipping the box', lowering: 'lowering the box', dumped: 'empty, box down',
  toYard: 'driving to the dump yard', backIn: 'backing up to its dump spot', fromYard: 'coming back empty', yardFull: 'dump yard full: nowhere left to dump' };
// what the truck is doing, in words that fit who is running the machine: the auto operator uses the horn itself, a player is told how
function truckSays(t) {
  if (t.state === 'loading') return `loading: ${(t.loadKg() / 1000).toFixed(1)} t of ${t.p.payload / 1000} t${t.isFull() ? ', heaped full' : ''}${t.loadKg() >= 1000 ? (autoOn ? (t.isFull() ? ': the operator is sending it' : ', the operator sends it when full') : `, ${HORN} to send it away`) : ''}`;
  if (t.state === 'waiting') return autoOn ? 'waiting: the operator will call it in' : `waiting: ${HORN} to call it in`;
  if (t.state === 'backing') return autoOn ? 'backing up to the machine' : `backing up: ${HORN} to stop it!`;
  return TRUCK_SAYS[t.state];
}

// one rock truck from a copy of the model (sc): frames, wheels, steering cylinders and its box, into the current view
function buildTruck(sc, rigJson, gameData) {
  T.root = sc.getObjectByName('TR_Root') || sc; T.front = T.root.getObjectByName('TR_Front') || T.root;
  T.rear = T.root.getObjectByName('TR_RearPivot'); T.body = T.root.getObjectByName('TR_BodyHinge'); T.bodyQ0 = T.body.quaternion.clone();
  T.root.position.set(0, 0, 0); T.root.rotation.set(0, 0, 0); T.root.updateMatrixWorld(true);
  wheels = wheelPivots(T.root); T.root.updateMatrixWorld(true);
  truckAimers = setupAimers(T.root, rigJson, !rigJson);
  rear0Y = T.rear.position.y; front0Y = T.front.position.y;
  tyres = T.front !== T.root ? makeTyres(THREE, T.root) : null;   // null on models without their own tyre meshes (or front unit)
  // mud caked on it (js/grime.js), as on a hauler working a wet site: the tyres and rims all over, the frames, arches and
  // lower body thick low down and splashed higher, the box's underside and its tail where the load runs out
  { const tail = T.body ? new THREE.Box3().setFromObject(T.body).min.x : -7.5;
    T.mud = cakeMud(THREE, T.root, [
      { match: /_rod$/, amount: 0 },   // the cylinders' chrome rods: wiped clean as they slide in and out
      { match: /^TR_Tyre_/, amount: 0.6, size: 0.25, film: 0.45 },
      { match: /^TR_WheelPivot_/, amount: 0.5, size: 0.2, film: 0.35 },
      { match: /^TR_BodyHinge/, amount: 0.6, upTo: [1.5, 2.3], along: [0, tail, tail + 1.4], size: 0.4, film: 0.22 },
      { match: /^TR_(Front|RearPivot|hoist|steercyl)/, amount: 0.7, upTo: [1.1, 2.1], film: 0.18 },
    ]); }
  for (const w of wheels) { w.y0 = w.obj.position.y; w.p0 = w.obj.position.clone(); }
  if (T.front !== T.root && T.rear && T.rear.parent === T.front) {   // the frames can sway on their springs
    const wheelsF = wheels.filter((w) => w.obj.parent === T.front).map((w) => w.obj);
    const wheelsR = wheels.filter((w) => w.obj.parent === T.rear).map((w) => w.obj);
    const avg = (L) => L.reduce((a, o) => a.add(o.position), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, L.length));
    for (const w of wheels) w.s0 = w.obj.scale.clone();
    T.sway = wheelsR.length && wheelsF.length ? { wheelsF, wheelsR, fmid: avg(wheelsF), mid: avg(wheelsR), f0: T.front.position.clone(), fq0: T.front.quaternion.clone(),
      fs0: T.front.scale.clone(), r0: T.rear.position.clone(), rs0: T.rear.scale.clone() } : null;
  }
  const spec = truckSpecFromModel(THREE, T, wheels.map((w) => w.obj), rigJson);
  const bed = bedFromModel(gameData && gameData.box_interior);
  if (bed) spec.tail = bed.tail;
  T.exhaust = T.root.getObjectByName('TR_exhaust') || null;    // the truck's tailpipe outlet
  shadowAll(sc); scene.add(sc);
  truck = new Truck(ex, { ground: groundAt, bed: bed || undefined, spec });
  // the yard's dump spots (where the tail lip starts each end-dump), filled far row first so the near row never blocks it:
  // 3 across, 5 m apart (a ~4.5 m wide pile each), 2 rows 5 m apart (a pile runs ~7 m as the truck pulls ahead, so rows touch)
  const spots = [];
  for (const z of [DUMP.z1 - 2.5, DUMP.z1 - 7.5]) for (let k = 0; k < 3; k++) spots.push({ x: DUMP.x0 + 3 + 5 * k, z });
  truck.setYard({ spots, R: 7, exitZ: YARD.z0 - 16, loopX: YARD.x1 + 10 });
  truck.yardMode = Q.has('yard');
  { const me = truck; beds = [{ grid: me.bed, toLocal: (x, y, z) => me.toBox(x, y, z) }]; }   // this truck's own box (truck is swapped per view)
  makeBedMesh();
  return truck;
}
async function loadModels() {
  if (window.__step) window.__step('Downloading the machines');
  let files = { excavator: 'excavator_v0.glb', rocktruck: 'rocktruck_v0.glb', rig: null };
  try { const r = await fetch('./assets/LATEST.json', { cache: 'no-store' }); if (r.ok) files = await r.json(); } catch (e) { /* stand-in models */ }
  loadBytes = files.bytes ? Object.values(files.bytes).reduce((a, n) => a + (+n || 0), 0) : 0;
  const rigJson = files.rig ? await (await fetch(`./assets/${files.rig}?b=7c9866f644`)).json() : null;
  // the bucket and truck box sizes from the machines session (game data); missing or unreadable: the built-in numbers
  const gameData = files.data ? await fetch(`./assets/${files.data}?b=7c9866f644`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  // the machines' steel as simple shapes, for "steel stops steel" (js/collide.js); no such file, or unreadable: that rule is off
  const hullsFile = files.collision ? fetch(`./assets/${files.collision}?b=7c9866f644`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;   // fetched alongside the models
  const [exG, trG] = await Promise.all([loadGlb(`./assets/${files.excavator}?b=7c9866f644`), loadGlb(`./assets/${files.rocktruck}?b=7c9866f644`)]);
  const hulls = await hullsFile;
  if (window.__step) window.__step('Putting the machines together');
  ex = new Excavator(rigFromGltf(exG.parser.json, rigJson, gameData));   // game data: the tooth point the levers aim
  if (gameData && gameData.bucket_interior) { if (grainScoop) grainScoop.flush(); bucket = new Bucket(bucketProfile(gameData.bucket_interior)); if (grainDump) grainDump.shell(bucket.prof); if (grainScoop) grainScoop.shell(bucket.prof); }
  ex.bucketEnv = bucket.env;   // the bucket's outline: it can plant on firm ground and push the machine up (js/footing.js plantCheck)
  ex.bucketHalfSide = bucket.halfSide;   // and how far out its side cutters are: the swing feels the dirt just past them (swingDirt)
  M.root = exG.scene; M.house = M.root.getObjectByName('EX_HousePivot'); M.boom = M.root.getObjectByName('EX_BoomPivot');
  M.stick = M.root.getObjectByName('EX_StickPivot'); M.bucket = M.root.getObjectByName('EX_BucketPivot'); M.link = M.root.getObjectByName('EX_link_pin');
  M.root.traverse((m) => { if (m.isMesh && /glass/i.test(m.material.name) && !/mirror/i.test(m.material.name)) { m.material = m.material.clone(); m.material.transparent = true; m.material.opacity = 0.32; m.material.depthWrite = false; m.material.roughness = 0.05; m.material.metalness = 0.6; m.castShadow = false; } });
  M.bucket.traverse((m) => { if (m.isMesh && /steel_dark/.test(m.material.name)) { m.material = m.material.clone(); m.material.color.set(0x2e2c29); m.material.metalness = 0.35; m.material.roughness = 0.6; } });
  { const hm = M.root.getObjectByName('EX_HousePivot_mesh'); if (hm) cabClearPatch(hm); }   // (after the glass is made see-through: its own copy gets the patch too)
  aimers = setupAimers(M.root, rigJson, !rigJson);
  hoses = makeHoses(THREE, M.root, rigJson); for (const m of hoses.meshes) scene.add(m);
  tracks = makeTracks(THREE, M.root, rigJson);   // null on models without a track path: their rigid belts stay
  M.frames = repaintTrackFrames(THREE, M.root);   // the track frames in dark steel of their own: the model's picture smears them red and green
  // mud caked on the tracks (js/grime.js, as on the truck): the shoes, sprockets, idlers and rollers all over (they turn,
  // so it goes round with them; each shoe its own splashes), the painted track frames thick low down and splashed higher.
  // EX_MUD scales it all (the owner's call on the stills). The topsoil it works in, wet and dried (the truck's road-dust
  // colours, the default, made the shoes look whitish against the dark ground)
  const exMudCol = { wet: '#3d342b', dry: '#74665a' };
  M.mud = cakeMud(THREE, M.root, [
    { match: /^EX_TrackShoe_/, amount: 0.6 * EX_MUD, size: 0.15, film: 0.3 },
    { match: /^EX_(Sprocket|Idler|Roller|Carrier)Pivot_/, amount: 0.55 * EX_MUD, size: 0.15, film: 0.25 },
  ], exMudCol);
  M.frameMud = M.frames ? cakeMud(THREE, M.root, [{ match: /^EX_TrackFrames_painted$/, amount: 0.7 * EX_MUD, upTo: [0.4, 1.15], size: 0.3, film: 0.25 }], { ...exMudCol, only: /^track_frame_painted$/ }) : null;
  shadowAll(M.root); scene.add(M.root);
  // cab eye: the model's own EX_cab_eye node when it has one, else the middle of the cab parts at seated height
  cabEyeNode = M.root.getObjectByName('EX_cab_eye') || null; if (cab) setCab(true);
  M.exhaust = M.root.getObjectByName('EX_exhaust') || null;   // the stack's outlet (v5 models on): no node, no smoke
  const box = new THREE.Box3(); let any = false;
  M.root.updateMatrixWorld(true);
  M.house.traverse((o) => { if (o.isMesh && /cab/i.test(o.name)) { box.expandByObject(o); any = true; } });
  if (any) { const c = box.getCenter(new THREE.Vector3()); cabEye.set(c.x - 0.1, box.min.y + 1.3, c.z); M.house.worldToLocal(cabEye); }
  // track sprockets, idlers and rollers turn with each track
  // (the sprocket and idler, which the chain wraps, at their distance to its pin line, 0.31 m: by their outer edge the idler
  // (0.27 m) turned 17% too fast and the sprocket (0.33) 6% too slow; the rollers ride on their treads, which the model
  // does not give: their outer edge)
  const pinR = (o, m) => (m[1] === 'Sprocket' || m[1] === 'Idler') && o.parent && o.parent.name === 'EX_Root' ? pinLineDist(rigJson, o.position.x, o.position.y) : 0;
  M.root.traverse((o) => { const m = /^EX_(Sprocket|Idler|Roller|Carrier)Pivot_(L|R)(_\d+)?$/.exec(o.name); if (m) spinners.push({ obj: o, side: m[2] === 'L' ? 0 : 1, r: pinR(o, m) || radiusOf(o), q0: o.quaternion.clone() }); });
  // the trucks: the first from the model file, two more as copies (js/fleet.js: a job hires 1 to 3). Copies are made
  // before the first is coated in mud, each with its own materials (the mud wraps a material's shader once)
  const copies = [1, 2].map(() => { const c = trG.scene.clone(true); c.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone(); }); return c; });
  ex.pos = [MACHINE_AT[0], 0, MACHINE_AT[1]];
  views = []; vi = 0;
  const trucks = [trG.scene, ...copies].map((sc, k) => {
    if (k) { views[vi] = viewNow(); vi = k; for (const key of Object.keys(T)) delete T[key]; trEngine = new TruckEngine(); bedWall = null; bedClip = false; bedU = 0; pourWas = null; bedMesh = null; bedGeo = null; }
    return buildTruck(sc, rigJson, gameData);
  });
  views[vi] = viewNow(); useView(0);
  fleet = new Fleet(trucks, { trip: TRIP_S }); fleet.use(1);   // a job hires more (js/jobsite.js)
  // the steel rule, one for each truck (each fitted to its truck once: one shared was refitted at every switch: checker)
  eachTruck(() => { try { steel = hulls ? new Steel(hulls, exG.parser.json, trG.parser.json, gameData && gameData.bucket_interior ? { bucket: { outline: bucket.env, half: bucket.halfSide } } : {}) : null; if (steel) steel.fit(truck); } catch (e) { steel = null; console.warn('collision shapes not usable: the bucket will pass through the truck', e); } }, true);
  M.bedMeasured = !!bedFromModel(gameData && gameData.box_interior);
  M.files = files;
  resetMachine();
  built = true;          // last line: only now is the game complete enough to start (see the .then below)
}
let built = false;

function groundUnderTracks() {
  const h = ex.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
  let top = -1e9;
  for (const lx of [-1.9, -0.6, 0.6, 1.9]) for (const lz of [-1.2, 1.2]) top = Math.max(top, grid.heightAt(ex.pos[0] + lx * c + lz * s, ex.pos[2] - lx * s + lz * c));
  return top;
}
let autoOn = true;
function resetMachine() {
  clearStrike();
  clearRock(ex);         // start still: no rock carried over (it would snap to the start pose in one step)
  footReset(ex);         // nor a planted bucket or a tilt: it snaps onto the ground at the start (js/footing.js)
  ex.pos = [MACHINE_AT[0], 0, MACHINE_AT[1]]; ex.heading = 0; ex.pos[1] = groundUnderTracks();
  ex.q = { swing: 30, boom: 30, stick: 90, bucket: 100 };
  ex.loadKg = () => bucket.fill * SOIL.bankDensity / SOIL.swell;   // the swing speeds up slower with a full bucket
  bucket.fill = 0; bucket.fillTop = 0; bucket.fillSand = 0; bucket.stuck = bucket.stuckTop = bucket.stuckSand = 0; bucket.Pprev = null; bucket.vPrev = null; bucket.aSmooth = [0, 0, 0]; bucket.pen = 0; digV = null;
  ex.stopMotion();       // valves shut, swing and tracks still: nothing creeps after Start over
  if (fleet) { fleet.reset(); useView(0); } else if (truck) truck.reset();
  exEngine = new ExEngine(); eachTruck(() => { trEngine = new TruckEngine(); pourWas = null; }, true); smoke.clear(); dust.clear();   // every truck's engine starts over
  op = new AutoOperator(ex, grid, bucket, { truck, dump: { heading: DUMP_HEADING, r: 5.8, height: 3.3 }, waitTruck: Q.get('opwait') !== '0', fullCurl: Q.get('gdig') === '1' ? (Q.has('opfull') ? +Q.get('opfull') : 0.9) : 0 });   // (the dig as soil: curls once the bucket is 90% full of its struck load, bites learnt from that; ?opfull=0: as before. the owner 11 Dec, "exploding in the bucket")   // (?opwait=0: the first bucket on the pile while the truck comes, as before 10 Dec)
  if (fleet) for (const t of fleet.trucks) t.canReach = op.canReach;
  op.onHonk = () => doHonk(false);
  op.on = autoOn; prevLip = null;
  const p = ex.bucketPose(); bucket.P = p.P; bucket.yaw = p.yaw; bucket.curl = p.curl; bucket.updateHold();
}
function setAuto(on, force = false) {
  // (in a job the digging is the player's: auto dig knows only its own pit, sent the topsoil to the trucks and dug past
  // the stakes. the owner, 10 Dec: Auto dig off in jobs. Audit 10 Dec, L10; tests can still force it)
  if (on && !force && jobs.run && menu.mode !== 'demo') { padNote('Auto dig is off in jobs: the digging is yours'); on = false; }
  // the auto operator digs the pad and loads the truck: off the pad it would aim at the pad's ground and call the truck
  // where it cannot go (checker)
  if (on && ex && offPad()) { padNote('Auto dig works on the pad: drive back onto it first'); on = false; }
  autoOn = on; if (op) { op.on = on; if (on) op.resume(); }
  const b = document.getElementById('bAuto'); b.textContent = `Auto dig: ${on ? 'on' : 'off'}`; b.classList.toggle('off', !on); b.classList.toggle('locked', !!jobs.run && !force && menu.mode !== 'demo');
}
function reset() { shapeGround(); shapeYard(); shapePiles(piles); clods.n = 0; clearRest(); tumble.clear(); bite.clear(); for (const g of [grid, yard, piles]) { g.slides.length = 0; g.packed = 0; g.packedSand = 0; if (g.packD) g.packD.fill(0); if (g.pushH) g.pushH.fill(0); } testDirt = 0;   /* (nor ground a bucket packed or heaved, js/dirt.js PRESS) */ if (grainTip) grainTip.finish(); if (grainDump) grainDump.finish(); if (grainScoop) grainScoop.finish(); resetMachine(); }
document.getElementById('bAuto').onclick = () => setAuto(!autoOn);
document.getElementById('bReset').onclick = () => menu.askStartOver();

// ------------------------------------------------------------------ simulation step
// how far the undercarriage's corners and side middles (4.5 x 3.0 m) reach into the truck (m, added up; each point counts
// from 0.1 m off the truck's sides, as truck.hits(x, z, 0.1) would); 0 = clear
// every 0.75 m round the outline, so a truck corner can't slip between two points
const TRACK_PTS = [];
for (const lx of [2.25, 1.5, 0.75, 0, -0.75, -1.5, -2.25]) TRACK_PTS.push([lx, 1.5], [lx, -1.5]);
for (const lz of [0.75, 0, -0.75]) TRACK_PTS.push([2.25, lz], [-2.25, lz]);
function tracksOnTruck() {
  if (!truck || !truck.visible) return 0;
  const h = ex.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
  let sum = 0;
  for (const [lx, lz] of TRACK_PTS) {
    const x = ex.pos[0] + lx * c + lz * s, z = ex.pos[2] - lx * s + lz * c;
    for (const b of truck.footprint()) {
      const bc = Math.cos(b.h), bs = Math.sin(b.h), dx = x - b.O[0], dz = z - b.O[1], u = dx * bc - dz * bs, w = dx * bs + dz * bc;
      const out = Math.hypot(u - Math.max(b.x0, Math.min(b.x1, u)), w - Math.max(-b.hw, Math.min(b.hw, w)));
      const d = out > 0 ? out : -Math.min(u - b.x0, b.x1 - u, w + b.hw, b.hw - w);   // inside: minus the depth
      if (d < 0.1) sum += 0.1 - d;
    }
  }
  return sum;
}
const rockRoom = (dp, dr) => (steel && truck ? steel.rockRoom(ex, truck, dp, dr) : 1);
let digWarmed = false, testLv = null;   // (tests only: the levers held by a check, sim.levers)
function simStep(dt) {
  if (!ex) return;
  unrock(ex);   // the machine's rocking on its tracks off: the footing, grip and ruts work on the pose the ground gives (rock, below)
  const mine = input.update(dt);
  if (autoOn && input.active() && menu.takeOver()) setAuto(false);          // grab the sticks and you're driving (the demo asks first)
  const lv = strike.t > 0 ? { ...STILL } : testLv ? { ...STILL, ...testLv } : autoOn ? op.step(dt) : mine;   // a struck line being fixed: the machine stands
  const was = [ex.pos[0], ex.pos[2], ex.heading], hitsBefore = tracksOnTruck();   // a truck that backed into it may already touch
  if (steel) steel.before(ex);
  const qWas = { boom: ex.q.boom, stick: ex.q.stick, bucket: ex.q.bucket, swing: ex.q.swing };
  ex.rpmShare = exEngine.rpm / exEngine.workRpm;   // the pumps turn with the engine: off auto-idle the machine speeds up as it revs
  ex.step(dt, lv, Math.max(0.06, Math.min(1, 1 - bucket.forceSmooth / ex.Fmax)));
  traction(ex, grid, dt, bucket.fill * 1600, digV);   // footing: tracks slip, spin and slide on loose dirt and slopes; the dig pulls
  // stay on the pad every frame (a machine sliding with its tracks stopped too). Held at the edge, the tracks go ahead no
  // faster than the share of their levers' ask that runs along it: driven straight in they stop as at a wall (they turned
  // at full speed on the spot: audit 13.5), aimed a little in they drive along it. Turning (the levers ask for a turn of
  // a quarter of their going-ahead or more), it is left to turn and slide along the edge as before. (Stopping both tracks
  // at any hold-back stuck it there, and holding a pivot's going-ahead every step kept its motors from building the
  // turn: checker, batch 34)
  // The pad, and north of it a walk-off onto the pile area (x across most of it, out to near its far edge): the machine
  // tracks off the pad's north edge, over the plain ground and onto the pile ground to reach the far side of the piles
  // (by where it stood at the step's start: off the pad it is held to the lane's sides; on it, it may only cross the
  // north edge inside the lane. Judged by where the step put it, a touch on a lane side snapped it 11 m back: checker)
  { const px = ex.pos[0], pz = ex.pos[2];
    if (offPad(was[1])) { ex.pos[0] = Math.max(WALK[0], Math.min(WALK[1], px)); ex.pos[2] = Math.max(-HALF + 3, Math.min(WALK[2], pz)); }
    else { const lane = px >= WALK[0] && px <= WALK[1]; ex.pos[0] = Math.max(-HALF + 3, Math.min(HALF - 3, px)); ex.pos[2] = Math.max(-HALF + 3, Math.min(lane ? WALK[2] : HALF - 3, pz)); }
    const nx = ex.pos[0] < px ? 1 : ex.pos[0] > px ? -1 : 0, nz = ex.pos[2] < pz ? 1 : ex.pos[2] > pz ? -1 : 0;   // the edge held against
    const cm = ex.trackCmd || ex.trackV, askGo = (cm[0] + cm[1]) / 2, askTurn = (cm[0] - cm[1]) / 2;
    if ((nx || nz) && Math.abs(askTurn) < 0.25 * Math.abs(askGo)) {
      const h = ex.heading * Math.PI / 180, fx = Math.cos(h), fz = -Math.sin(h), tv = ex.trackV, go = (tv[0] + tv[1]) / 2, turn = (tv[0] - tv[1]) / 2;
      const ax = nx && go * fx * nx > 0 ? 0 : fx, az = nz && go * fz * nz > 0 ? 0 : fz, along = ax * fx + az * fz;   // the share not into it
      const allow = Math.abs(askGo) * along;
      if (Math.abs(go) > allow) {
        const g2 = Math.sign(go) * allow; ex.trackV = [g2 + turn, g2 - turn];
        const F = ex.foot && ex.foot.V; if (F) { const ft = (F[0] - F[1]) / 2, fg = Math.sign(F[0] + F[1]) * Math.min(Math.abs(F[0] + F[1]) / 2, allow); ex.foot.V = [fg + ft, fg - ft]; }
      }
    } }
  // the tracks can't drive through the truck: undo this frame's move if it pushes the undercarriage further onto it
  if (tracksOnTruck() > hitsBefore + 1e-9) { ex.pos[0] = was[0]; ex.pos[2] = was[1]; ex.heading = was[2]; ex.trackV = [0, 0]; if (ex.foot && ex.foot.V) ex.foot.V = [0, 0]; }
  settle(ex, groundAt, dt, bucket.fill * 1600, grid);   // footing: rest on the dirt every frame (height, pitch, roll; sinks into deep loose heaps)
  plantHold(ex, qWas);   // tipped as far as it goes on its planted bucket: the arm moves that pushed it further stall
  // steel stops steel, AFTER the footing: a lever that pushed the bucket, arm or boom into the truck this step is put back
  // and stopped (the others keep their move; a move away from the truck is never refused, so nothing can get stuck). The
  // machine's own pose counts as two more levers: its travel (place, heading: tracks, sliding) and its settling (height,
  // pitch, roll), so a bucket resting on the truck holds the machine up but it can still track away. The ruts (stamp,
  // next) are pressed where the machine ends up
  eachTruck((t) => { if (steel && t.visible && Math.hypot(t.F[0] - ex.pos[0], t.F[1] - ex.pos[2]) < 25) steel.limit(ex, t, dt); });
  stamp(ex, grid, dt);                             // footing: tracks press ruts, pushed dirt goes to the sides
  rock(ex, dt, bucket.fill * 1600, digV, rockRoom);   // and back on: the machine rocks on its tracks (js/rock.js), never into the truck's steel; the bucket digs where that puts it
  const p = ex.bucketPose(); bucket.P = p.P; bucket.yaw = p.yaw; bucket.curl = p.curl;
  bucketStep(bucket, grid, clods, dt, prevLip, truck ? truck.bucketGrids() : null);   // the box's dirt too: plough it, level it, scoop it back out
  if (BITE_ON) bite.cut(bucket, simTime);
  // the job's buried lines: the teeth (both ends and the middle of the cutting edge) reaching one strike it
  if (jobs.on && !(strike.t > 0)) {
    // (points every 10 cm or less along the edge: a pipe is 6 to 10 cm across, so none can pass between them: checker)
    const B = bucket.basis(), [lx, ly] = bucket.lipLocal, h = 0.95 * bucket.halfSide, n = Math.ceil(2 * h / 0.1), pts = [];
    for (let k = 0; k <= n; k++) pts.push(bucket.toWorld(lx, ly, -h + 2 * h * k / n, B));
    const hit = jobs.strikeCheck(pts);
    if (hit) startStrike(hit);
  }
  strikeStep(dt);
  // the digging force for the rocking (next step): the bucket's soil force, against the way the teeth moved this step
  const lipNow = bucket.lipWorld(bucket.basis());
  if (prevLip && bucket.forceSmooth > 0) {
    const d = [lipNow[0] - prevLip[0], lipNow[1] - prevLip[1], lipNow[2] - prevLip[2]], n = Math.hypot(d[0], d[1], d[2]);
    const u = n > 1e-6 ? d.map((v) => v / n) : digV ? digV.u : null;   // teeth standing still: the way they last moved
    digV = u ? { u, F: u.map((v) => -v * bucket.forceSmooth), at: lipNow } : null;
  } else digV = null;
  prevLip = lipNow;
  // the dirt pushes up harder than the weight holds down: the bucket plants, the machine goes up. Read off this step's
  // push, not the smoothed one (driven down at 3 m/s the smoothing alone lets it 0.5 m further in)
  plantCheck(ex, digV && { F: digV.u.map((v) => -v * Math.max(bucket.force, bucket.forceSmooth)), at: digV.at }, bucket.fill * 1600);
  swingDirt(ex, groundAt, grid);   // the dirt beside the bucket the swing must shove it through (next step's ex.step)
  eachTruck((t) => { if (t.state === 'unhired') return; const n0 = clods.n; if (steel) steel.stepTruck(ex, t, dt, clods); else t.step(dt, clods); for (let k = n0; k < clods.n; k++) clods.tag[k] = t.massing() ? 2 : 1; /* (a mass tip's lumps fall as solid pieces) */ trEngine.step(dt, t); });   // with the rule: a truck cannot drive into the bucket, arm or boom either
  if (fleet) { fleet.step(); focusTruck(); }
  clods.step(dt, grounds, allBeds());
  if (grainTip && grainTip.busy) { grainAcc += dt; while (grainAcc > 1 / 60 - 1e-9) { grainAcc -= 1 / 60; grainTip.step(); } } else grainAcc = 0;
  if (grainDump && !grainDump.busy) grainDump.idle(bucket);
  if (grainScoop && grainScoop.warm && !digWarmed && bucket.P && simTime > 0.2) { digWarmed = true; if (Q.get('gdwarm') !== '0') grainScoop.warm(bucket); }   // (once, at the start: the chip's programs made ready)
  if (grainScoop && grainScoop.fz) grainScoop.freshFade(dt);   // (the broken look of ground the dig has left, fading: js/graindig.js)
  if (grainScoop && !grainScoop.busy && grainScoop.watch) grainScoop.watch(bucket);   // (the teeth coming down to the ground: the dig's block of grains)
  if (grainScoop && grainScoop.busy) { const p0 = performance.now(); scoopAcc += dt; while (scoopAcc > 1 / 60 - 1e-9 && grainScoop.busy) { scoopAcc -= 1 / 60; grainScoop.step(); } digPerf.step += performance.now() - p0; } else scoopAcc = 0;
  if (grainDump && grainDump.busy) { dumpAcc += dt; while (dumpAcc > 1 / 60 - 1e-9 && grainDump.busy) { dumpAcc -= 1 / 60; grainDump.step(); } } else dumpAcc = 0;
  exEngine.step(dt, ex, bucket.forceSmooth, ex.loadKg());   // the engines: how hard each works (sound, smoke)
  if (++smokeK % 2 === 0) smokeTick(2 * dt);   // 60 times a game second: the fast jet at the stack moves smoothly
  trackDist[0] += ex.trackV[0] * dt; trackDist[1] += ex.trackV[1] * dt;
  grid.slide(slideN); yard.slide(slideN); piles.slide(slideN);
  if (CROWN_ON && ((simTime / dt) | 0) % 4 === 1) { grid.crown(); yard.crown(); piles.crown(); }   // heaps get a rounded crown, not a point (js/dirt.js DirtGrid.crown)
  if (TUMBLE_ON) { tumble.take(grid, padPatch.drawnAt, looseColour(grid), TUMBLE_PAD || !grainScoop /* the chip did not start: the old dig took over */); tumble.take(yard, yardPatch.drawnAt, looseColour(yard)); tumble.take(piles, pilesPatch.drawnAt, looseColour(piles)); tumble.step(dt); }
  simTime += dt;
  if (jobs.on) {   // the job's clock and fuel: every truck hired burns fuel, on the road to the dump too (about half power)
    let trOn = 0, trEff = 0; eachTruck((t) => { if (t.visible || t.state === 'away') { trOn++; trEff += t.state === 'away' ? 0.5 : trEngine.effort; } });
    jobs.tick(dt, exEngine.effort, trEff, trOn);
    if (jobs.run && menu.mode === 'playing') { jobSaveT += dt; if (jobSaveT >= 60) saveJob(); }   // (a job in progress kept every game minute: js/jobsave.js)
  }
  if (((simTime / dt) | 0) % 60 === 0) { grid.dry(0.5); yard.dry(0.5); piles.dry(0.5); }
  if (((simTime / dt) | 0) % 60 === 30) {   // trench walls stand, crack, then cave (every 0.5 s); each track: 0.6 m shoe, 3.66 m on the ground, 45 kPa
    const h = ex.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h), g2 = ex.gauge / 2;
    grid.walls(simTime, [-1, 1].map((k) => ({ x: ex.pos[0] + k * g2 * s, z: ex.pos[2] + k * g2 * c, ux: c, uz: -s, halfLen: 1.83, halfWid: 0.3, kPa: 45 })), clods);
  }
}
let padMsg = '', padMsgT = 0;
function padNote(t) { padMsg = t; padMsgT = performance.now() + 3000; }
function handleEvents() {
  for (const ev of input.events.splice(0)) {
    if (ev === 'Space') setAuto(!autoOn);
    if (ev === 'KeyR') menu.askStartOver();
    if (ev === 'zoomIn' || ev === 'zoomOut') zoomBy(ev === 'zoomIn' ? 1 / 0.96 : 0.96);   // a game controller: the same zoom as a pinch, in every view
    if (ev === 'resetView') resetLook();
    if (ev === 'padOn') padNote('Controller ready');
    if (ev === 'padOff') padNote('Controller unplugged');
    if (ev === 'padBad') padNote('This controller is not supported. Try a standard console-style controller.');
    if (ev === 'honk' && menu.mode !== 'demo') doHonk();                            // a horn is not a lever: leave auto dig as it is
    if (ev === 'travel' && menu.mode !== 'demo') { const w = ex.setTravel(); if (input.touch) input.touch.travel(w); }   // travel speed: fast or slow (not a lever either)
    if (ev === 'KeyC' && menu.mode !== 'demo') view(cab ? 'bucket' : bucketCam ? 'overview' : 'cab');   // outside, cab, bucket
    if (ev === 'KeyC' && menu.mode !== 'demo' && input.touch) input.touch.bCab.classList.toggle('off', !cab && !bucketCam);
    if (input.touch && (ev === 'pattern' || ev === 'togglePattern')) input.touch.labels();
    if (ev === 'mode' || ev === 'pattern' || ev === 'togglePattern') { if (autoOn && menu.takeOver()) setAuto(false); document.getElementById('help').innerHTML = helpHtml(); }
  }
}

// ------------------------------------------------------------------ on-screen numbers (plain English)
const hudBody = document.getElementById('hudBody');
// the key help: three short lines (digging / driving / other) instead of one long sentence
function helpHtml() {
  if (input.drive) return '<b>Driving:</b> <b>W / S</b> drive forward / back &nbsp;·&nbsp; <b>A / D</b> turn &nbsp;·&nbsp; <b>T</b> travel speed, fast or slow &nbsp;·&nbsp; <b>Shift</b> (hold) slow, fine work &nbsp;·&nbsp; <b>Tab</b> back to digging';
  const iso = input.pattern === 'ISO', other = iso ? 'SAE' : 'ISO';
  return `<div><b>Dig:</b> <b>W / S</b> ${iso ? 'arm out / in' : 'boom down / up'} &nbsp;·&nbsp; <b>A / D</b> swing left / right &nbsp;·&nbsp; <b>I / K</b> ${iso ? 'boom down / up' : 'arm out / in'} &nbsp;·&nbsp; <b>J / L</b> bucket curl / dump</div>` +
    '<div><b>Drive:</b> <b>Tab</b> switches to driving the tracks &nbsp;·&nbsp; <b>Truck:</b> <b>H</b> honks: call it in, stop it backing, send it away</div>' +
    `<div><b>Other:</b> <b>Shift</b> (hold) slow, fine work &nbsp;·&nbsp; <b>Space</b> auto dig &nbsp;·&nbsp; <b>C</b> cab view &nbsp;·&nbsp; <b>R</b> start over &nbsp;·&nbsp; <b>P</b> lever pattern (now ${input.pattern}, switches to ${other}) &nbsp;·&nbsp; right mouse looks around &nbsp;·&nbsp; wheel zooms &nbsp;·&nbsp; a game controller works too</div>`;
}
let pile = null, fps = 60;
// the dig's grains kept light (js/graindig.js): where the frame rate sags while a block of grains is out (under 50 a
// second over a whole bite), the next bites use bigger, fewer grains: 9 cm, then 10.5, then the phone's 12; and the
// hole's kept lumps go at the first such bite, on a phone too (left.off: they cost 2 frames a second on this PC,
// 9 Dec; the hole's floor is then the ground grid's alone and the live pieces lose the ground's shade, much as before
// them; ?gdleft=1 keeps them whatever). Never back up in the same game. Off with ?gdguard=0 or when ?gdr= picks the size. Every half second.
const digG = { sum: 0, n: 0, step: 0, sizes: [0, 0.052, 0.06], base: 0 };
function digGuard() {
  const t = grainScoop; if (!t || !t.watch || (t.game.lite && (!left || left.off)) || Q.has('gdr') || Q.get('gdguard') === '0' || SHOT) return;   // (lite, the phone: its grains are the biggest already, only its kept lumps can go)
  // (judged against this screen's own frame rate with no grains out: a 30 or 48 a second screen, or a browser saving
  // power, is under 50 all the time and no bigger grains would help it. Not while a truck tip's or a dump's grains are out)
  const other = (grainTip && grainTip.busy) || (grainDump && grainDump.busy);
  if (!t.busy) { if (!other) digG.base = digG.base ? digG.base + 0.2 * (fps - digG.base) : fps; }
  else if (!t.warming && t.out > 200 && !other) { digG.sum += fps; digG.n++; return; }
  if (!t.busy && digG.n) { const a = digG.sum / digG.n; if (digG.n >= 6 && a < 50 && digG.base > 0 && a < 0.8 * digG.base) { if (digG.step < 2 && !t.game.lite) t.game.digR = digG.sizes[++digG.step]; if (left && Q.get('gdleft') !== '1') left.off = true; } digG.sum = digG.n = 0; }
}
// every bank m3 dug out of the pad must be somewhere: loose on the pad, in the bucket, in the air, in the truck (or hauled
// away), in the dump yard, or in the pile area. Dirt the test hooks dropped in (never dug) is taken back out.
// a job in progress kept on this device (js/jobsave.js; audit 10 Dec, H6-1). Dirt that is in a truck, the bucket or the air
// when it is kept counts as hauled away, so the dirt book still balances when it is put back
function jobSnap() {
  if (!jobs.run || !jobs.def) return null;
  const T = fleet ? fleet.trucks : truck ? [truck] : [], inBed = T.reduce((a, t) => a + t.bed.totals().looseBank, 0);
  const inBucket = (bucket.fill + (bucket.stuck || 0)) / SOIL.swell, inAir = (clods.looseVol() + (grainTip ? grainTip.total() : 0) + (grainDump ? grainDump.total() : 0) + (grainScoop ? grainScoop.total() : 0)) / SOIL.swell;
  const R = jobs.run;
  return { v: 1, at: Date.now(), id: jobs.def.id, name: jobs.def.name, trucks: R.trucks, run: { t: R.t, exL: R.exL, trL: R.trL, strikes: R.strikes, tipovers: R.tipovers, bumps: R.bumps },
    pile0: jobs.pile0, loads: T.reduce((a, t) => a + t.loads, 0), hauled: T.reduce((a, t) => a + t.hauled, 0) + inBed + inBucket + inAir - testDirt,
    pad: packGround(grid), piles: packGround(piles) };
}
let jobSaveT = 0;
function saveJob() { const s = jobSnap(); if (s) { jobSaveT = 0; jobStore.put(s); } return !!s; }
function restoreJob(s) {
  if (!s || !jobs.run || jobs.def.id !== s.id) return false;
  // (both grounds the same size as kept, checked before either is touched: the pad written and the piles not, the job
  // started over on a changed pad and its dirt book was off. Checker, 11 Dec)
  if (!s.pad || !s.piles || s.pad.N !== grid.bank.length || s.piles.N !== piles.bank.length) return false;
  if (!unpackGround(grid, s.pad) || !unpackGround(piles, s.piles)) return false;
  for (const g of [grid, piles]) g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 };
  Object.assign(jobs.run, s.run); if (s.pile0) jobs.pile0 = s.pile0;
  const T = fleet ? fleet.trucks : [truck]; T.forEach((t, k) => { t.loads = k ? 0 : s.loads; t.hauled = k ? 0 : s.hauled; });
  jobs.floorT = 1;   // (the floor and piles measured again on the next step)
  return true;
}
// kept every minute of a job, and the moment the page is hidden (a phone switching apps: when a reload is likely)
addEventListener('visibilitychange', () => { if (document.hidden && jobs.run) saveJob(); });
addEventListener('pagehide', () => { if (jobs.run) saveJob(); });
function dirtBook() {
  const tot = grid.totals();
  const inBucket = (bucket.fill + (bucket.stuck || 0)) / SOIL.swell, inAir = (clods.looseVol() + (grainTip ? grainTip.total() : 0) + (grainDump ? grainDump.total() : 0) + (grainScoop ? grainScoop.total() : 0)) / SOIL.swell;
  const inTruck = fleet ? fleet.trucks.reduce((a, t) => a + t.bed.totals().looseBank + t.hauled, 0) : truck ? truck.bed.totals().looseBank + truck.hauled : 0, yt = yard.totals(), pt = piles.totals();
  // bank the tracks pressed out of their ruts (pushed aside as loose berms) was never dug: take it off both sides of the book
  const rut = pressedBank(grid), dug = tot.dug - rut;
  const kept = tot.looseBank + inBucket + inAir + tot.raised + inTruck + yt.looseBank + yt.raised - yt.dug + pt.looseBank + pt.raised - pt.dug - testDirt - rut;
  return { tot, dug, kept, lost: dug > 0.001 ? (dug - kept) / dug * 100 : 0 };
}
// the job's rows on the panel: how much of the floor is on grade, what is left, the clock against the schedule, the money
// the job's piles on the pile ground (bank m3, as it lay in the ground): green once good enough for the stars
function pileRows(row, p) {
  return row('Topsoil pile', `${p.top.toFixed(0)} of ${p.need.topsoil.toFixed(0)} m³${p.clayInTop > 0.5 ? ` · ${Math.round(p.clayShare * 100)}% clay` : ''}`, p.clayInTop > 0.5 && p.clayShare > jobs.def.piles.topsoilClay ? 'warn' : p.topOk ? 'ok' : '') +
    row('Backfill pile', `${p.fill.toFixed(0)} of ${p.need.backfill.toFixed(0)} m³ clay`, p.fillOk ? 'ok' : '');
}
function jobRows(row) {
  const so = jobs.sofar(fleet ? fleet.loads : truck ? truck.loads : 0), f = so.floor, d = jobs.def, h = Math.floor(so.hours), m = Math.floor((so.hours - h) * 60);
  return row('Job', d.name, '', true) +
    row('Floor on grade', `${(f.share * 100).toFixed(0)}%${f.deep ? ` · too deep in ${(f.deep * jobs.grid.A).toFixed(1)} m²` : ''}`, f.deep ? 'warn' : f.share >= 0.95 ? 'ok' : '', true, true) +
    row('Still to dig', `${f.toDig.toFixed(0)} m³ above grade`) +
    (so.piles ? pileRows(row, so.piles) : '') +
    row('Time on the job', `${h} h ${String(m).padStart(2, '0')} min of ${d.hours} h`, so.hours > d.hours ? 'warn' : '') +
    row('Spent so far', `$${Math.round(so.spent).toLocaleString('en-CA')} (contract $${d.price.toLocaleString('en-CA')})`) +
    (f.share >= 0.95 ? row('Floor done', 'pause and pick Finish the job to get paid', 'ok', true, true) : '');
}
function hud() {
  if (!ex) return;
  const { dug, kept, lost } = dirtBook(), okLost = Math.abs(lost) < 1;
  const dh = (ex.heading + DUMP_HEADING) * Math.PI / 180;
  pile = measurePile(grid, ex.pos[0] + Math.cos(dh) * 5.8, ex.pos[2] - Math.sin(dh) * 5.8, 3.4);
  const F = bucket.forceSmooth / 1000, Fm = ex.Fmax / 1000, stalled = F >= Fm * 0.94;
  const row = (a, b, cls = '', key = false, brief = false) => `<div class="row${key ? ' key' : ''}${brief ? ' brief' : ''}"><span>${a}</span><span class="${cls}">${b}</span></div>`;   // brief: on a phone's two-line panel
  const bar = (f) => `<div class="bar"><i style="width:${Math.min(100, f * 100).toFixed(0)}%"></i></div>`;
  const slowNote = input.slow < 1 ? ', slow' : '';
  const who = autoOn ? `digging by itself (scoop ${op.pass + 1})` : input.drive ? `you: driving the tracks${slowNote}` : `you: digging (${input.pattern} pattern)${slowNote}`;
  const TV = ex.travel, travelSays = TV.want === 'slow' ? '\u{1F422} slow' : TV.gear === 'slow' ? '\u{1F422} slow for now: working hard' : '\u{1F407} fast';
  const bench = Q.has('test');   // the test-bench rows (checks and the owner's physics trust) stay one address-bar flag away
  let loadNow = Math.min(bucket.fill + (bucket.scoopHeld || 0), Math.max(bucket.fill, bucket.cap)) + (grainDump && grainDump.truck === bucket ? grainDump.inBox || 0 : 0);   /* (the cap is for the dig's part only: as the bucket tips its cap falls to nothing, and the readout went to zero while the dirt still poured. Audit 10 Dec, H5-3) */   /* (and the dump's grains still in the bucket: the load is all grains from the moment it tips, and the readout fell from 0.84 to 0.00 in one step with the dirt still pouring out. the owner's glitches, 9 Dec) */   // (with the dirt in it that is still grains: the dig, js/graindig.js)
  /* (while the bucket is still filling, all of its dirt grains: the reading does not fall back. It is capped by what the bucket holds at its tilt just then, which dips as the bucket curls through level: 0.60, 0.46, 0.70 in half a second at every break-out. the owner's glitches, 9 Dec) */
  if (bucket.scoopHeld > 0 && !(bucket.fill > 1e-3) && grainScoop && grainScoop.digging && !(grainDump && grainDump.truck === bucket)) loadNow = loadPeak = Math.max(loadPeak, loadNow); else loadPeak = 0;
  hudBody.innerHTML =
    row('Operator', who, '', true) +
    row('Travel speed', travelSays, '', true) +
    row('Bucket load', `${loadNow.toFixed(2)} m³ loose · ${(loadNow * SOIL.bankDensity / SOIL.swell / 1000).toFixed(2)} t`, '', true, true) +
    (TOUCH ? `<div class="gauge"><i style="width:${Math.min(100, loadNow / ((op && op.heaped) || 0.92) * 100).toFixed(0)}%"></i></div>` : '') +   // a phone: the load against a full heaped bucket
    (bench ? row('Digging force', stalled ? `${Fm.toFixed(0)} kN: at its limit, dig shallower` : `${F.toFixed(0)} kN of ${Fm.toFixed(0)}`, stalled ? 'warn' : '') + bar(F / Fm) : '') +
    (truck ? row('Rock truck', truckSays(truck), truck.state === 'backing' && !autoOn ? 'warn' : '', true, true) +
      (truck.yardMode ? row('Loads dumped in the yard', `${truck.yardLoads}${truck.yardLoads ? ` (${(truck.yardM3 * SOIL.bankDensity / SOIL.swell / 1000).toFixed(1)} t)` : ''} · ${truck.spotsLeft()} of ${truck.yard.spots.length} spots left`)
        : row('Loads hauled away', (() => { const L = fleet ? fleet.loads : truck.loads, H = fleet ? fleet.hauled : truck.hauled, B = fleet ? fleet.active.reduce((a, t) => a + t.bumps, 0) : truck.bumps;   // every truck's
          return `${L}${L ? ` (${(H * SOIL.bankDensity / 1000).toFixed(1)} t)` : ''}${B ? ` · bumped ${B}x` : ''}${fleet && fleet.n > 1 ? ` · ${fleet.n} trucks` : ''}`; })())) : '') +
    (bench ? row('Pump oil in use', `${(ex.flowUse * 100).toFixed(0)}%${ex.ask > 1.05 ? ' (sharing: each moves slower)' : ''}`) + bar(ex.flowUse) +
      row('Last dig-swing-dump cycle', op.lastCycle ? `${op.lastCycle.toFixed(1)} s (real machine 15-22 s)` : '–') +
      row('Dug out of the ground', `${dug.toFixed(2)} m³ as it sat`) +
      row('Same dirt, now loose', `${(kept * SOIL.swell).toFixed(2)} m³ (dug dirt swells 25%)`) : '') +
    (jobs.on ? jobRows(row) : '') +
    row('Dirt lost or made', `${Math.abs(lost).toFixed(3)}% ${okLost ? '✓' : '✗'}`, okLost ? 'ok' : 'warn', true) +
    (bench ? row('Pile sides', pile ? `${pile.deg.toFixed(1)}° (loose dirt rests near ${SOIL.looseDeg}°)` : '–') + (SHOT ? '' : row('Frame rate', `${fps.toFixed(0)} fps`)) : '');
}

// ------------------------------------------------------------------ loop
const camT = new THREE.Vector3();
// THE PHONE'S WORK VIEW (Run 3 step 0b; the owner 7-8 on the cab layout, "mostly can't see the bucket"). Measured on green-76
// (dev/bucket_on_screen.mjs, a landscape phone, the auto dig): the bucket was in the clear 95% of the time and hardly ever
// behind the machine, but tiny, 49 px pin to teeth on an 844 px screen, the dirt in it unreadable. (A view riding behind
// the cab and turning with the swing put the cab and boom in the way half the time.) So the same view, nearer, and
// following a point most of the way out to the bucket: PC_W of the way (0.4 before), PC_NEAR of the old distance.
// ?phonecam=0: the old outside view
const PHONECAM = Q.get('phonecam') !== '0', PC_W = PHONECAM ? +(Q.get('pcw') || 0.7) : 0.4;
// the owner's pick (5 Dec, from the picture of both): the phone SWITCHES by itself: the bucket view (as the Cab view button's
// third step) while digging and dumping, this closer outside view while driving or turning round (calm since 10 Dec:
// the swing to the truck stays on the bucket). Blended over BLEND_S seconds so it never jumps; a drive has to last a
// moment before it switches (no flicker), and each view is kept at least 2.5 s. ?autocam=0: no switching
const AUTOCAM = PHONECAM && Q.get('autocam') !== '0', BLEND_S = 1.5;   // (0.6 until 10 Dec: most of the move in 0.2 s, a swoop. the owner's pick: calm)
const _ocOff = new THREE.Vector3(3, 6, 8), _bCam = new THREE.PerspectiveCamera();
let autoB = false, autoS = 0, autoHold = 0, autoKept = 9, autoT = -1, autoSw = 0, autoRate = 0, autoN = 0, autoSwA = 0, autoCalmT = 0, autoDrT = 0;
function autoCam() {
  const dt = autoT < 0 ? 0 : Math.max(0, Math.min(0.25, simTime - autoT)); autoT = simTime;
  const dSw = ((ex.q.swing - autoSw + 540) % 360) - 180;   // (the swing is kept within +-180: across that seam too)
  if (dt > 0) { autoRate = Math.abs(dSw) / dt; }
  autoSw = ex.q.swing;
  const V = ex.foot && ex.foot.V ? Math.abs(ex.foot.V[0]) + Math.abs(ex.foot.V[1]) : 0;
  // out for a drive (m/s, either track: a turn on the spot too) held 0.6 s, or one swing (deg/s over 12, pauses under 0.5 s
  // kept) past 135 deg: the swing to the truck and back (70-100 deg) stays in the bucket view (audit 10 Dec, H2-1: it went
  // out on every swing; the owner's pick: calm)
  if (autoRate > 12) { autoSwA += dSw; autoCalmT = 0; } else if ((autoCalmT += dt) > 0.5) autoSwA = 0;
  autoDrT = V > 0.2 ? autoDrT + dt : 0;
  // (already outside, driving keeps it there at once: the 0.6 s wait counted again after each stop, so a 0.4 s stop sent
  // it back to the bucket mid-drive. Checker, 11 Dec)
  const wantOut = autoDrT > 0.6 || (!autoB && V > 0.2) || Math.abs(autoSwA) > 135;
  autoKept += dt;
  if (wantOut === autoB && !ptrs.size) autoHold += dt; else autoHold = 0;   // wantOut while in the bucket view (or not, in the outside one); never while a finger is looking
  if (autoKept >= 2.5 && autoHold >= (autoB ? 0.05 : 1.0)) {   // (each view kept 2.5 s; back in 1 s after the drive or swing stops)
    autoB = !autoB; autoHold = 0; autoKept = 0; autoN++;
    if (autoB && autoS === 0) {
      bcInit = false;   // the bucket view starts from where the bucket is now, not where it was last time
      if (controls._sphericalDelta) controls._sphericalDelta.set(0, 0, 0);   // a flick of the outside view does not play out on the way back
    }
  }
  autoS = Math.max(0, Math.min(1, autoS + (autoB ? 1 : -1) * dt / BLEND_S));
  // the outside view's place goes on following the work (as below) even while the bucket view shows
  const b = bucket.P, w = PC_W, wy = 0.85, y0 = ex.pos[1] + 1.2;
  const k = (a) => 1 - Math.pow(1 - a, dt * 60);   // the easing by time (the same as before at 60 frames a second)
  camT.lerp(_v.set(ex.pos[0] * (1 - w) + b[0] * w, y0 + (b[1] - y0) * wy, ex.pos[2] * (1 - w) + b[2] * w), k(0.04));
  if (autoS === 0 && !autoB) { controls.enabled = true; return false; }   // all outside: as before (the player can still turn it)
  controls.enabled = false;
  controls.target.copy(camT);
  _bCam.fov = camera.fov; placeBucketCam(_bCam, k(0.15), k(0.2));   // (keeps bcP, bcT, where the bucket view would be)
  // blended by where it stands AND where it looks (blending the two turns could swing the bucket off the screen on the way)
  const e = autoS * autoS * (3 - 2 * autoS), tv = Math.tan(camera.fov * Math.PI / 360);
  camera.position.copy(camT).add(_ocOff).lerp(bcE, e);
  camera.lookAt(_v.copy(camT).lerp(bcT, e));
  camera.rotateX(-Math.atan(PHONE_UP * 2 * tv) * (1 - e) + Math.atan(BC_UP * tv) * e);
  if (autoS === 0) controls.enabled = true;
  return true;
}

function followCamera() {
  if (menu.camera()) return;   // menu and demo: the show camera (js/democam.js) has it
  if (cab) { placeCab(); cabClearU.cabEye.value.copy(camera.position); return; }
  if (bucketCam && ex) { placeBucketCam(); return; }
  if (!follow || !ex) return;
  if (AUTOCAM && input.touch && bucket && autoCam()) return;
  if (AUTOCAM && input.touch) { const d = camT.clone().sub(controls.target); controls.target.add(d); camera.position.add(d); camera.lookAt(controls.target); camera.rotateX(-Math.atan(PHONE_UP * 2 * Math.tan(camera.fov * Math.PI / 360))); _ocOff.copy(camera.position).sub(controls.target); return; }
  const b = bucket.P, w = input.touch ? PC_W : 0.4, wy = input.touch && PHONECAM ? 0.85 : 0, y0 = ex.pos[1] + 1.2;   // (a phone: nearer the bucket, and up and down with it)
  const want = new THREE.Vector3(ex.pos[0] * (1 - w) + b[0] * w, y0 + (b[1] - y0) * wy, ex.pos[2] * (1 - w) + b[2] * w);
  camT.lerp(want, 0.04);
  const d = camT.clone().sub(controls.target);
  controls.target.add(d); camera.position.add(d);
  // a phone: the sticks and the lever row fill the bottom 40% of the screen, so the work goes in the open part above them:
  // the camera turned down until what it follows sits PHONE_UP of the screen's height above the middle (as the bucket view does)
  if (input.touch) { camera.lookAt(controls.target); camera.rotateX(-Math.atan(PHONE_UP * 2 * Math.tan(camera.fov * Math.PI / 360))); }
}
const sunOff = sun.position.clone(), shadowAt = new THREE.Vector3();
function placeSun() {   // the shadow map covers 36 m: keep it centred where the camera looks (moved in steps, so edges don't shimmer)
  const t = controls.target;
  if (Math.hypot(t.x - shadowAt.x, t.z - shadowAt.z) < 8) return;
  shadowAt.set(Math.round(t.x / 4) * 4, 0, Math.round(t.z / 4) * 4);
  if (Math.hypot(shadowAt.x, shadowAt.z) < 8) shadowAt.set(0, 0, 0);
  sun.target.position.copy(shadowAt); sun.position.copy(shadowAt).add(sunOff);
}
function render() {
  placeSun(); driveModel(); eachTruck(() => driveTruck(), true); drawLoad(); bite.draw(bucket, simTime); tumble.draw(); drawClods(); { const p0 = performance.now(); drawGrainTip(); const p1 = performance.now(); updateGround(); digPerf.draw += p1 - p0; digPerf.ground += performance.now() - p1; digPerf.frames++; } followCamera();
  if (truck && truck.bump) { truck.bump = 0; sounds.bang(); shake = 0.5; }
  if (ex && ex.knock) { if (ex.knock > 0.5) { shake = Math.max(shake, Math.min(0.25, 0.06 + 0.03 * ex.knock)); sounds.bang(Math.min(0.5, 0.12 + 0.05 * ex.knock)); } ex.knock = 0; }   // a fast swing or boom stopped by the truck: a small jolt and a dull knock (closing speed in m/s)
  const msg = document.getElementById('msg');
  const text = honkFlash > 0 ? 'HONK' : strike.t > 0 ? strikeMsg() : performance.now() < padMsgT ? padMsg : truck && truck.msgT > 0 ? truck.msg : welcomeT > 0 && autoOn ? WELCOME : '';
  if (msg.textContent !== text) { msg.textContent = text; msg.style.display = text ? 'block' : 'none'; }
  let saved = null;
  if (shake > 0) { saved = camera.position.clone(); camera.position.x += (Math.random() - 0.5) * 0.3 * shake; camera.position.y += (Math.random() - 0.5) * 0.3 * shake; }
  if (jobs.on) jobs.drawGps(ex.pos, bucket.lipWorld(bucket.basis()));
  renderer.render(scene, camera);
  if (saved) camera.position.copy(saved);
}
let acc = 0, last = performance.now(), fpsT = 0, fpsN = 0, lastHud = 0, slowT = 0, lighter = LITE;
// a slow device: when a frame hits the 10-step cap 3 frames running, settle dirt once a step instead of 3 times until the
// game catches up (dirt slumps a little slower, the machines stay at real speed); slideN is read by simStep
let slideN = 3, capRun = 0, slowDevice = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dtf = Math.min(0.1, (now - last) / 1000); last = now;
  fpsT += dtf; fpsN++; if (fpsT > 0.5) { fps = fpsN / fpsT; fpsT = 0; fpsN = 0; digGuard(); }
  // a phone under 24 frames a second for 3 s running (after the first 8 s): the lighter sharpness, once
  if (TOUCH && !lighter) { slowT = fps && fps < 24 && now > 8000 ? slowT + dtf : 0; if (slowT > 3) { lighter = true; renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25)); console.log('slow phone: lighter sharpness'); } }
  handleEvents(); menu.tick();
  acc = menu.running() ? acc + dtf * menu.speed() : 0;   // menu.js: paused = no steps; time-lapse = more steps (same step cap)
  let n = 0;
  while (acc >= DT && n < 10) { simStep(DT); acc -= DT; n++; }
  if (n === 10) acc = Math.min(acc, DT * 10);   // still at most 10 steps a frame; one slow frame no longer throws away time-lapse time
  if (n === 10) { if (++capRun >= 3) slowDevice = true; } else { capRun = 0; if (n <= 4) slowDevice = false; }
  slideN = slowDevice ? 1 : 3;
  if (!cab && !bucketCam && !(autoS > 0 || autoB)) controls.update();
  welcomeT = Math.max(0, welcomeT - dtf); shake = Math.max(0, shake - dtf); honkFlash = Math.max(0, honkFlash - dtf);
  if (truck) { const nb = nearTruck(); sounds.update(dtf, menu.running() && !!nb && nb.t.reversing, nb ? nb.d : 1e3); }   // the beeper of the nearest truck in sight
  if (ex) sounds.engines(dtf, ...engineVoices(menu.running() && menu.mode !== 'menu'));   // engine sound; quiet while paused or in the main menu
  if (strike.t > 0) {   // a struck line's roar stops while paused and picks up again for the time left (it played on before)
    if (!menu.running() && !strike.hushed) { sounds.leakStop(); strike.hushed = true; }
    else if (menu.running() && strike.hushed) { strike.hushed = false; sounds.leak(strike.line.id, strike.t); }
  }
  render();
  if (now - lastHud > 200) { hud(); lastHud = now; }
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// the menu, pause card and demo (js/menu.js): what it may touch in here
const menu = new Menu({ Q, SHOT, TOUCH, input, camera, controls, grid, sounds, helpHtml, dirtBook, setAuto, reset, view, setCab, cab: () => cab || bucketCam, saveJob, restoreJob, loadJob: () => jobStore.get(), clearJob: () => jobStore.clear(),   /* the bucket view keeps the orbit controls off too (audit 10 Dec, H7-4) */
  get ex() { return ex; }, get op() { return op; }, get truck() { return truck; }, get fleet() { return fleet; }, get bucket() { return bucket; }, get t() { return simTime; },
  zeroClock() { simTime = 0; acc = 0; },
  startJob: (id, n = 1) => { clearStrike(); if (grainTip) grainTip.flush(); if (grainDump) grainDump.flush(); if (grainScoop) grainScoop.flush(); if (fleet) { fleet.use(n); focusTruck(); } return jobs.start(id, jobSpot(), n); },
  endJob: () => { clearStrike(); jobs.stop(); if (grainTip) grainTip.flush(); if (grainDump) grainDump.flush(); if (grainScoop) grainScoop.flush(); if (fleet && fleet.n !== 1) { fleet.use(1); focusTruck(); } },   // back to the one truck outside a job
  finishJob: () => { clearStrike(); return jobs.finish(fleet ? fleet.loads : truck ? truck.loads : 0); }, get jobs() { return jobs; } });

// hooks for headless screenshots and number checks
window.sim = {
  ready: false,
  // (tests, the dig as grains: start a block under the bucket where it is, put it away again; how high its loose grains are over the ground)
  digBlock: (on) => !grainScoop || !grainScoop.watch ? false : on ? (grainScoop.warming && (grainScoop.warming = false, grainScoop.flush()), grainScoop.start(bucket)) : (grainScoop.flush(), true),
  digAt(x0, x1, z0, z1) {   // (test hook: the dig's grains whose place in the ground is in this box: where each lay [x, y, z, cm], how far it has gone [cm], and its state letters: m moved, d done, c crumb (the drawn ground let go of it), u under the drawn ground (not drawn as a piece), h held, l loose from the start, r riding in the bucket)
    const t = grainScoop, o = []; if (!t || !t.watch || !t.home || !t.g) return o; const H = t.home, g = t.g, r = (v) => Math.round(100 * v);
    for (let i = 0; i < H.x.length; i++) if (H.x[i] >= x0 && H.x[i] <= x1 && H.z[i] >= z0 && H.z[i] <= z1) o.push([r(H.x[i]), r(H.y[i]), r(H.z[i]), r(g.x[i] - H.x[i]), r(g.y[i] - H.y[i]), r(g.z[i] - H.z[i]), (t.moved && t.moved[i] ? 'm' : '') + (t.done && t.done[i] ? 'd' : '') + (t.crumb && t.crumb[i] ? 'c' : '') + (t.draped && t.draped[i] ? 'u' : '') + (g.held && g.held[i] ? 'h' : '') + (t.looseHome && t.looseHome[i] ? 'l' : '') + (t.ride && t.ride[i] ? 'r' : '')]);
    return o;
  },
  bodyFlick() { body.watch = true; const f = body.flick || 0; body.flick = 0; return f; },   // tests only: the most dug points that changed colour in one send since the last ask (bodyFlickCount)
  landDust() { return landDust.n || 0; },   // tests only: puffs of landing dust so far (LAND_DUST)
  pressCell(x, z) { const c = grid.idx(grid.cellX(x), grid.cellZ(z)), r = (v) => Math.round(1000 * v) / 10; return { bank: r(grid.bank[c]), orig: r(grid.orig[c]), loose: r(grid.loose[c]), pushed: grid.pushH ? r(grid.pushH[c]) : 0, packed: grid.packD ? r(grid.packD[c]) : 0, packedAll: grid.packed || 0 }; },   // tests only: one pad cell in cm (js/dirt.js PRESS: pushed dirt landed on it, packed under it)
  digCell(x, z) { const cx = Math.round((x - grid.x0) / grid.dx), cz = Math.round((z - grid.z0) / grid.dx), c = cz * grid.nx + cx, r = (v) => Math.round(100 * v); return [r(grid.surf(c)), grid.heave ? r(grid.heave[c]) : 0, grid.own ? grid.own[c] : 0, grainScoop && grainScoop.digging === false ? 1 : 0, grid.crack ? r(grid.crack[c]) : 0]; },   // (test hook: a cell's grid top and the drawn ground's rise over it, cm; whether it is the dig block's own; whether the bucket has left (only while a dig is live); how far a crack behind a wall has opened, 0 to 100)
  digTop() { const t = grainScoop; if (!t || !t.watch || !t.busy) return 0; let m = -9; for (let i = 0; i < t.g.n; i++) if (!t.done[i] && !t.wasHeld[i]) m = Math.max(m, t.g.y[i] - t.F.G0); return m; },
  // (tests: the pad's points standing more than `min` m over all four neighbours, as the grid has them (firm + loose + the
  // drawn bulge): [x, z, how far over, cut depth, loose, bulge, the dig's own cell]. A spike in the picture that is not
  // in this list is the drawing's)
  groundPeaks(min = 0.06) {
    const { nx, nz, bank, loose, orig, heave: hv, own } = grid, o = [], S = (i) => bank[i] + loose[i] + (hv ? hv[i] : 0);
    for (let z = 2; z < nz - 2; z++) for (let x = 2; x < nx - 2; x++) { const i = z * nx + x, d = S(i) - Math.max(S(i - 1), S(i + 1), S(i - nx), S(i + nx)); if (d > min) o.push([x, z, +d.toFixed(3), +(orig[i] - bank[i]).toFixed(3), +loose[i].toFixed(3), hv ? +hv[i].toFixed(3) : 0, own ? own[i] : -1]); }
    return o;
  },
  digHeave() { const t = grainScoop, D = t && t.drp; return D ? { max: D.max, hidden: D.n } : null; },   // (tests: how high the drawn ground bulges over the grid just now, m, and how many let-go grains lie under it)
  tearK(a) { if (!TEAR) return null; if (a) { for (let i = 0; i < a.length && i < 10; i++) if (Number.isFinite(a[i]) && (i > 0 || a[i] >= 0.05)) TEAR[i] = a[i]; grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; updateGround(); render(); } return TEAR.slice(); },   // tests only: the slabs' numbers (TEAR), redrawn at once
  rimLoose(a) { if (a) { for (const [k, i] of [['none', 0], ['d0', 1], ['d1', 2], ['back', 3]]) if (Number.isFinite(a[i])) DirtGrid.RIM[k] = a[i]; } const n = a ? grid.rimAll() : 0; if (a) { for (let k = 0; k < 120; k++) grid.slide(3); updateGround(); render(); } return [n, DirtGrid.RIM.on, DirtGrid.RIM.none, DirtGrid.RIM.d0, DirtGrid.RIM.d1, DirtGrid.RIM.back]; },   // tests only: loosen the top of every wall there is now with these numbers; how many cells changed
  leftLook(size, tone, spread, sunk, keep) {   // tests only: every kept lump at once at this size (times as it fell) and tone, seated on the ground, and a redraw
    if (!left || !(size > 0.05) || !(tone > 0.02)) return 0; LEFT_TONE = tone; LEFT_SIZE = Math.min(1, size); if (typeof sunk === 'number') LEFT_SUNK = sunk; let n = 0;   // (spread [lo, hi, power]: each lump's own size, times `size`; sunk: LEFT_SUNK; keep: the share of lumps left lying)   // (it changes the two settings for the rest of the page's life)
    for (let j = 0; j < left.hi; j++) { if (!left.on[j]) continue; if (keep > 0 && keep < 1 && (Math.imul(j + 7, 0x9E3779B1) >>> 0) / 4294967296 > keep) { leftDrop(j); continue; } n++; const want = size * (spread ? spread[0] + (spread[1] - spread[0]) * Math.pow((Math.imul(j + 1, 2654435761) >>> 0) / 4294967296, spread[2] || 1) : 1), f = want / left.sz[j]; if (Math.abs(f - 1) > 1e-6) { leftScale(j, f); left.sz[j] = want; } left.cr[j] = 1; leftLift(j, grid.heightAt(left.x[j], left.z[j]) + LEFT_SUNK * left.r[j] - left.y[j]); leftShade(j, Math.max(0.02, leftSky(left.x[j], left.z[j]) * tone)); }
    leftTick(); render(); return n; },
  lockCap() { return [DirtGrid.LOCK.land, DirtGrid.LOCK.cap]; },   // tests only: the stale-lock numbers in force (tan; 0 off)
  spikes() { const g = grid, nx = g.nx, L = g.loose, B = g.bank; let n = 0, worst = 0; const tall = []; for (let z = 1; z < g.nz - 1; z++) for (let x = 1; x < nx - 1; x++) { const i = z * nx + x; if (L[i] < 0.08) continue; const h = B[i] + L[i]; let k = 0, sum = 0; for (const o of [-1, 1, -nx, nx]) { const d = h - B[i + o] - L[i + o]; sum += d; if (d >= 0.07) k++; } if (k >= 3) { n++; if (sum / 4 > worst) worst = sum / 4; if (sum / 4 > 0.12 && tall.length < 40) tall.push(i); } } return [n, Math.round(worst * 100), tall]; },   // tests only: loose dirt standing as a spike on the pad (8 cm and more of it in a cell with three or four of its neighbours 7 cm and more lower): how many, the tallest (cm above its neighbours), and the cells of those over 12 cm (a nub up to about 11 cm can stand by the rules)
  cellInfo(cx, cz, n = 0) { const g = grid, i = cz * g.nx + cx; for (let k = 0; k < n; k++) g.slide(3); const t = (cz >> 4) * g.ntx + (cx >> 4), r = (v) => Math.round(v * 1000) / 1000; return { bank: r(g.bank[i]), loose: r(g.loose[i]), lstand: r(g.lstand[i]), lset: r(g.lset[i]), lmv: r(g.lmv[i]), hold: g.hold[i] > 1e8 ? 'firm' : r(g.hold[i]), solid: g.solid ? g.solid[i] : 0, own: g.own ? g.own[i] : 0, awake: g.tAwake[t], heave: g.heave ? r(g.heave[i]) : 0, around: [-1, 1, -g.nx, g.nx].map((o) => r(g.bank[i + o] + g.loose[i + o])), moved: g.moved }; },   // tests only: one pad cell's own state, after n x 3 slide passes
  lipC(a) { if (a) { for (let i = 0; i < 3; i++) if (Number.isFinite(a[i])) LIPC[i] = a[i]; grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; updateGround(); render(); } return LIPC.slice(); },   // tests only: the lip's colour numbers (LIPC), redrawn at once
  rimK(a) { if (!TRIM) return null; if (a) { for (let i = 0; i < a.length && i < 10; i++) if (Number.isFinite(a[i]) && a[i] >= 0 && (i > 0 || (a[i] >= 1 && a[i] <= 8)) && (i !== 4 || a[i] >= 0.05) && (i !== 6 || a[i] <= 6)) TRIM[i] = i && i !== 6 ? a[i] : Math.round(a[i]); grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; updateGround(); render(); } return TRIM.slice(); },   // tests only: the rim slabs' numbers (TRIM), redrawn at once
  faceWarp(v) { if (v !== undefined) { FACE_WARP = v ? 1 : 0; for (const p of [padPatch, yardPatch]) p.g.dirty = { x0: 0, x1: p.g.nx - 1, z0: 0, z1: p.g.nz - 1 }; updateGround(); render(); } return FACE_WARP; },   // tests only: the faces' noise turned off the lattice or not, redrawn at once
  wallStats() { return padPatch.wallStats(); },   // tests only: what the wall rules hold and what is drawn (groundPatch wallStats), no redraw
  snap(v) { if (v !== undefined) { SNAP = Math.max(0, Math.min(12, Math.round(+v) || 0)); padPatch.wallReset(); grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; updateGround(); render(); } return [SNAP, ...SNAP_STAT]; },   // tests only: how far along a wall its line is smoothed for the sideways slide, cells (0 off), redrawn at once
  drawnCells(xa, za, xb, zb) { const g = grid, o = { x0: g.cellX(xa), z0: Math.round((za - g.z0) / g.dx), rows: [] }; const x1 = g.cellX(xb), z1 = Math.round((zb - g.z0) / g.dx); for (let z = o.z0; z <= z1; z++) { const r = []; for (let x = o.x0; x <= x1; x++) { const i = z * g.nx + x; r.push([Math.round(padPatch.hd[i] * 100), Math.round(g.bank[i] * 100), Math.round(g.loose[i] * 100), Math.round((g.heave ? g.heave[i] : 0) * 100), Math.round((padPatch.pos[3 * i] - g.wx(x)) * 1000), Math.round((padPatch.pos[3 * i + 2] - g.wz(z)) * 1000)]); } o.rows.push(r); } return o; },   // tests only: a block of the pad's cells as drawn: height, firm ground, loose, bulge (cm), sideways slide x and z (mm)
  stair(v) { if (v !== undefined) { STAIR = Math.max(0, Math.min(7, Math.round(+v) || 0)); padPatch.wallReset(); grid.dirty = { x0: 0, x1: grid.nx - 1, z0: 0, z1: grid.nz - 1 }; updateGround(); render(); } return [STAIR, ...STAIR_STAT]; },   // tests only: how wide a tooth STAIR takes out of the drawn wall, cells (0 off), redrawn at once
  digTear() { const T = grid.tear; if (!T) return null; const H = grid.heave, hd = padPatch.hd; let mx = 0, n = 0, sh = 0, dr = 0; for (let i = 0; i < T.length; i++) { const v = T[i]; if (v > mx) mx = v; if (v > 0.2) { n++; const up = H ? H[i] : 0; if (grid.loose[i] < 0.004 || up > 0.004) { if ((up > 0.004 ? grid.orig[i] - grid.bank[i] - grid.loose[i] - up : grid.orig[i] - grid.bank[i]) < 0.03) sh++; } if (up > 0.004 && Math.abs(hd[i] - (grid.bank[i] + grid.loose[i] + up + (padPatch.stOff ? padPatch.stOff[i] : 0))) > 0.01) dr++; } } return { max: mx, cells: n, shown: sh, drawn: dr }; },   // (tests: the broken ground, js/graindig.js grid.tear: its strongest cell, how many cells are over 0.2, how many of those are still ground at the surface, where the slabs are drawn, and how many are DRAWN a centimetre or more off the bulged ground they stand on: nothing else moves a bulged cell, so that is the slabs themselves)
  digReach() { const t = grainScoop; if (!t || !t.watch || !t.busy || !t.F) return null; const L = bucket.lipWorld(bucket.basis()), lu = t.toB(L[0], L[2])[0]; let far = 0, n = 0; for (let i = 0; i < t.g.n; i++) if (t.moved[i] && !t.done[i]) { n++; far = Math.max(far, lu - t.toB(t.g.x[i], t.g.z[i])[0]); } return n ? far : 0; },   // tests only: how far ahead of the teeth (toward the machine), m, the dig's broken dirt reaches
  digPlates() { return grainScoop && grainScoop.plateStats ? grainScoop.plateStats() : null; },
  digRaw() { return grainScoop; },   // tests only (dev/probe_mpm_block.mjs)
  lumpCount() { return (gtMeshes[4] ? gtMeshes[4].count : 0) + (gtMeshes[5] ? gtMeshes[5].count : 0); },
  bodyWhy() { const B = body, t = grainScoop; if (!B.g || !t || !t.g) return null; const g = t.g, o = { out: 0, riders: 0, fast: 0, draped: 0, shown: 0, lShown: 0, lumps: 0, slowOut: 0 }; for (let i = 0; i < g.n; i++) { const out = !t.done[i], rdi = t.ride && t.ride[i]; if (out) o.out++; if (rdi) o.riders++; if ((out || rdi) && B.fast[i]) o.fast++; if (t.draped && t.draped[i]) o.draped++; if (B.shown[i]) o.shown++; if (B.lShown[i]) o.lShown++; if ((out || rdi) && !B.skip[i]) { o.lumps++; if (!B.fast[i] && !rdi) o.slowOut++; } } return o; },   // tests only
  // (tests only: the load's surface against its bucket's steel, in the bucket's own frame: vertices outside the side
  // plates or behind the inside line by over 5 mm, of all; the owner 10 Dec "pokes through the sides")
  bodyLoadOut() { const B = body, t = grainScoop; if (!B.load || !B.load.mesh.visible || !t || !t.sb) return null; const sb = t.sb, geo = B.load.mesh.geometry, a = geo.attributes.position, ix = geo.index; if (!a || !ix) return null; const n = geo.drawRange.count; let out = 0;
    for (let k = 0; k < n; k++) { const v = ix.getX(k), x = a.getX(v), y = a.getY(v), z = a.getZ(v); if (Math.abs(z) > sb.W / 2 + 0.005) { out++; continue; } if ((x - sb.E1[0]) * sb.nOut[0] + (y - sb.E1[1]) * sb.nOut[1] > 0) continue; let ins = false; const c = sb.cav; for (let k = 0, j = c.length - 1; k < c.length; j = k++) { const [xi, yi] = c[k], [xj, yj] = c[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } if (!ins) { let b = 1e9; for (let k = 0; k < c.length - 2; k++) { const [ax, ay] = c[k], ex = c[k + 1][0] - ax, ey = c[k + 1][1] - ay, l2 = ex * ex + ey * ey || 1e-12, tt = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2)); b = Math.min(b, Math.hypot(x - ax - ex * tt, y - ay - ey * tt)); } if (b > 0.005) out++; } }
    return { out, n }; },
  bodyStats() { const B = body; return B.heap ? { heap: B.heap.stats, load: B.load.stats, heapOn: B.heap.mesh.visible, loadOn: B.load.mesh.visible } : null; },   // tests only (?gdbody=1: the dug dirt's surface, js/dirtbody.js)   // tests only (dev/probe_mpm_fps.mjs: the dig's soft clumps drawn)
  digBlocks() { return digBlocksMade; },   // (tests: how many dig blocks made so far, cheap enough to read every frame; audit 10 Dec, H1-2)
  grainScoop() { const t = grainScoop; return t ? { busy: t.busy, dig: !!t.watch, n: t.g ? t.g.n - (t.nDone || 0) : 0, left: t.total(), held: bucket.scoopHeld || 0, F: t.F ? { x: t.F.x, z: t.F.z, c: t.F.c, s: t.F.s, u0: t.F.u0, u1: t.F.u1, hw: t.F.hw, G0: t.F.G0 } : null, inflight: t.gg ? t.gg.inflight || 0 : 0, pops: t.pops || 0, sc: { ...t.sc }, size: 2 * (t.F ? t.F.R : 0), guard: digG.step, perf: (() => { const p = { ...digPerf }; if (DirtGrid.stats) { p.slide = { ...DirtGrid.stats }; for (const k in DirtGrid.stats) DirtGrid.stats[k] = 0; const S0 = DirtGrid.statsSnap || (DirtGrid.statsSnap = new Float64Array(grid.n).fill(NaN)); let net = 0; for (let i = 0; i < grid.n; i++) { const v = grid.bank[i] + grid.loose[i]; if (v === v && S0[i] === S0[i]) net += Math.abs(v - S0[i]); S0[i] = v; } p.slide.net = net; } digPerf.step = digPerf.skin = digPerf.draw = digPerf.ground = digPerf.frames = digPerf.cells = digPerf.redraws = digPerf.flips = 0; return p; })() } : null; },
  dumpSizeFollows(r) { if (!grainScoop || !grainDump) return null; const was = grainScoop.game.digR; grainScoop.game.digR = r; const got = [grainDump.game.R, grainScoop.pieceR()]; grainScoop.game.digR = was; return got; },   // tests only: the dump's grain size and the dig's once the guard has set the dig's to r
  dumpLook() { const m = (t) => { if (!t || !t.g || !t.g.n) return null; let s = 0; for (let i = 0; i < t.g.n; i++) s += t.g.r[i]; return [s / t.g.n * (t.mass || 1.35), t.lift || 1]; }; return [m(grainDump), m(grainScoop)]; },   // tests only: [dump, dig] drawn lump size and shade
  grainDump() { const t = grainDump; return t ? { busy: t.busy, n: t.g ? t.g.n : 0, done: t.nDone || 0, left: t.left, held: t.inBox || 0, age: t.age || 0, inflight: t.gg ? t.gg.inflight || 0 : 0, pops: t.pops || 0, truck: !!t.tr, sum: { ...t.sum }, gLog: t.gLog } : null; },   // tests only
  grainTip() { const t = grainTip; return t ? { busy: t.busy, n: t.g ? t.g.n : 0, done: t.nDone || 0, left: t.left, inBox: t.inBox || 0, age: t.age || 0, ms: t.gg ? t.gg.ms || 0 : 0, inflight: t.gg ? t.gg.inflight || 0 : 0, pops: t.pops || 0, popsG: t.popsG || 0, popLog: t.popLog, fly: [t.flyN || 0, t.flyBox || 0, t.flySteel || 0, +(t.flyUp || 0).toFixed(1)] } : null; },   // tests only
  advance(sec) { handleEvents(); const n = Math.round(sec / DT); for (let k = 0; k < n; k++) simStep(DT); render(); hud(); return this.state(); },
  view(name) { view(name); render(); },
  dig(x, z, r, depth) { const c0 = grid.cellX(x - r), c1 = grid.cellX(x + r), d0 = grid.cellZ(z - r), d1 = grid.cellZ(z + r); for (let cz = Math.max(0, d0); cz <= Math.min(N - 1, d1); cz++) for (let cx = Math.max(0, c0); cx <= Math.min(N - 1, c1); cx++) { const i = grid.idx(cx, cz); grid.bank[i] -= depth; grid.touch(cx, cz); } render(); },
  loadShape() { return { fill: loadLook.fill, grav: loadLook.grav, ha: loadLook.ha, S: Array.from(loadLook.S), pos: Array.from(loadLook.pos), dirt: Array.from(loadLook.dirt), clod: Array.from(loadLook.clod), NU: loadLook.NU, NW: loadLook.NW, M: Array.from(llMesh.matrix.elements), shown: llMesh.visible }; },   // the drawn load, bucket frame (probes)
  // tests only (Run 3 step 0b): a world point on the screen (CSS px), and whether the machine itself (not its bucket) stands
  // between the camera and it
  project(p) { const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera), r = renderer.domElement.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, behind: v.z > 1 }; },
  occluded(p) { if (!M.root) return false; const to = new THREE.Vector3(p[0], p[1], p[2]), d = to.clone().sub(camera.position), L = d.length(); const rc = new THREE.Raycaster(camera.position.clone(), d.normalize(), 0.05, L - 0.05); const skip = new Set(); if (M.bucket) M.bucket.traverse((m) => skip.add(m)); return rc.intersectObject(M.root, true).some((h) => !skip.has(h.object) && h.object.visible); },
  camMode() { return { auto: AUTOCAM && !!input.touch, bucket: autoB, blend: autoS, switches: autoN, follow, rate: autoRate, sw: ex ? ex.q.swing : 0, V: ex && ex.foot && ex.foot.V ? Math.abs(ex.foot.V[0]) + Math.abs(ex.foot.V[1]) : 0, phase: op ? op.phase : '' }; },   // tests: the phone's auto switch
  levers(lv) { testLv = lv || null; },
  padSkin() { if (!padSkin) return null; let vis = 0; for (const t of padSkin.tiles) if (t && t.mesh.visible) vis++; const o = { tiles: vis, waiting: padSkin.waiting(), msPerFrame: skinMs.n ? +(skinMs.pad / skinMs.n).toFixed(2) : 0 }; skinMs.pad = 0; skinMs.n = 0; return o; },   // tests only
  treadAt(x, z) { const cx = grid.cellX(x), cz = grid.cellZ(z), i = grid.idx(cx, cz), t = treads(grid), p = pressed(grid); return { heading: t ? t[i] : null, depth: p ? p[i] - grid.bank[i] - grid.loose[i] : null, loose: grid.loose[i] }; },   // tests only: the tread mark record under a point
  digMove() { const t = grainScoop; if (!t || !t.F || !t.truck || !t.recentre) return false; t.recentre(t.truck, !!t.away); return true; },   // tests only: the dig moves on to a new block now, as at a block's end (dev/check_grain_dig.mjs)
  digLog(on) { if (!grainScoop) return null; if (on) grainScoop.log = []; return grainScoop.log || null; },   // tests only: when each block of the dig as grains started and ended   // tests only: hold the levers (boom, stick, bucket, swing, left, right: -1..1), null lets go
  bucketInfo() { return { P: bucket.P, lip: bucket.lipWorld(bucket.basis()), yaw: bucket.yaw, curl: bucket.curl, fill: bucket.fill, cap: bucket.cap, struck: bucket.struck, capHold: bucket.capHold, phase: op.phase, pass: op.pass }; },
  // dev/check_load.mjs: the bucket's load drawn flat green (on) or as itself (off), to find its pixels
  loadMask(on) {
    const meshes = [llMesh, ...llLumps, loadMesh, lumpMesh];
    maskMat = maskMat || new THREE.MeshBasicMaterial({ color: 0x00ff00, side: THREE.DoubleSide });
    for (const m of meshes) {
      if (on && !m.userData.mat) { m.userData.mat = m.material; m.material = maskMat; m.userData.ic = m.instanceColor || null; if (m.isInstancedMesh) m.instanceColor = null; }
      else if (!on && m.userData.mat) { m.material = m.userData.mat; m.userData.mat = null; if (m.isInstancedMesh) m.instanceColor = m.userData.ic; }
    }
    render();
  },
  // dev/check_pop.mjs: the dig's dirt (its lumps and its resting surface) drawn flat magenta (on) or as itself (off), to
  // find its pixels and compare them with the untouched ground beside it
  digMask(on) {
    const meshes = [...gtMeshes, ...(digSkin ? [digSkin.mesh] : [])];
    // (its own little program: the lumps' colours stay where they are, the drawing goes on reading them)
    popMat = popMat || new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: ['void main() {', '  vec4 p = vec4( position, 1.0 );', '#ifdef USE_INSTANCING', '  p = instanceMatrix * p;', '#endif', '  gl_Position = projectionMatrix * modelViewMatrix * p;', '}'].join(String.fromCharCode(10)), fragmentShader: 'void main() { gl_FragColor = vec4( 1.0, 0.0, 1.0, 1.0 ); }' });
    for (const m of meshes) {
      if (on && !m.userData.mat) { m.userData.mat = m.material; m.material = popMat; }
      else if (!on && m.userData.mat) { m.material = m.userData.mat; m.userData.mat = null; }
    }
    render();
  },
  // dev/probe_onedirt.mjs: every kind of dirt drawn flat in its own colour (on) or as itself (off), to measure each against
  // the ground in the same picture: the ground blue, the bucket's load green, the grains (falling, in the truck, tipped) magenta,
  // the loose pieces on the ground (bite, tumble, face and ground lumps) yellow, the truck box's dirt cyan
  partMask(on) {
    const C = [[[padPatch.mesh, yardPatch.mesh, pilesPatch.mesh], 0x0000ff], [[llMesh, ...llLumps, loadMesh, lumpMesh], 0x00ff00], [[...gtMeshes, ...clodMeshes, ...(plateMeshes || [])].filter(Boolean), 0xff00ff], [[...bite.meshes, ...tumble.meshes, ...faceLumps.meshes, ...groundLumps.flatMap((L) => L.meshes)], 0xffff00], [[bedMesh].filter(Boolean), 0x00ffff]];
    for (const [meshes, col] of C) {
      const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: ['void main() {', '  vec4 p = vec4( position, 1.0 );', '#ifdef USE_INSTANCING', '  p = instanceMatrix * p;', '#endif', '  gl_Position = projectionMatrix * modelViewMatrix * p;', '}'].join(String.fromCharCode(10)), fragmentShader: `void main() { gl_FragColor = vec4( ${((col >> 16) & 255) / 255}, ${((col >> 8) & 255) / 255}, ${(col & 255) / 255}, 1.0 ); }` });
      for (const m of meshes) {
        if (on && !m.userData.pmat) { m.userData.pmat = m.material; m.material = mat; }
        else if (!on && m.userData.pmat) { m.material = m.userData.pmat; m.userData.pmat = null; }
      }
    }
    render();
    return truck && truck.visible && truck.boxCenterWorld ? Array.from(truck.boxCenterWorld()) : null;   // (where the truck's box is, for a camera on it)
  },
  fov(f) { camera.fov = f; camera.updateProjectionMatrix(); },
  pile(x, z, vol) { testDirt += vol / SOIL.swell; grid.deposit(x, z, vol, 0, 0.5); for (let k = 0; k < 400; k++) grid.slide(3); render(); },
  smokeLab(which, plan) { return smokeLab(which, plan); },
  smokeClear() { smoke.clear(); render(); },
  look(px, py, pz, tx, ty, tz) { setCab(false); follow = false; camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); controls.update(); render(); },
  debug() { return { stick: ex.q.stick, boom: ex.q.boom, swing: ex.q.swing, x: ex.pos[0], z: ex.pos[2], heading: ex.heading, fps, y: ex.pos[1], pitch: ex.pitch || 0, roll: ex.roll || 0, bellyF: ex.foot ? ex.foot.bellyF || 0 : 0, bellyShare: ex.foot ? ex.foot.bellyShare || 0 : 0, slip: ex.foot && ex.foot.slip ? ex.foot.slip.slice() : [0, 0], speed: ex.foot && ex.foot.V ? (ex.foot.V[0] + ex.foot.V[1]) / 2 : 0, plant: !!(ex.foot && ex.foot.plant), bucketShare: ex.foot ? ex.foot.bucketShare || 0 : 0 }; },
  // drop loose dirt (m3) as falling clods over a spot, like a pour: proves clods land on whichever ground they are over
  pour(x, z, vol, h = 3, R = 0.35, n = 1500, topShare = 0, sandShare = 0) {   // a falling stream: clods strung out over 5 m of height, so they land one after another (topShare: the part that is black topsoil)
    const top = groundAt(x, z) + h; testDirt += vol / SOIL.swell;
    for (let k = 0; k < n; k++) { const a = rand() * 6.283, r = R * Math.sqrt(rand()); clods.spawn(x + r * Math.cos(a), top + rand() * 5, z + r * Math.sin(a), (rand() - 0.5) * 0.3, -2 - rand(), (rand() - 0.5) * 0.3, vol / n, vol / n * topShare, vol / n * sandShare); }
  },
  yardInfo(x, z, R = 4) {
    const t = yard.totals();
    return { looseM3: t.looseBank * SOIL.swell, raised: t.raised, dug: t.dug, pile: measurePile(yard, x, z, R), padLooseM3: grid.totals().looseBank * SOIL.swell, inAirM3: clods.looseVol() };
  },
  groundAt(x, z) { return groundAt(x, z); },
  cellAt(x, z) { const cx = grid.cellX(x), cz = grid.cellZ(z); if (!grid.inside(cx, cz)) return null; const i = grid.idx(cx, cz); return [+grid.bank[i].toFixed(3), +grid.loose[i].toFixed(3), grid.hold[i] > 1e8 ? 1 : +grid.hold[i].toFixed(2), grid.fresh ? +grid.fresh[i].toFixed(2) : -1, grid.hold[i] > 1e8 && grid._fin(i, cx, cz) ? 1 : 0]; },   // (tests: the pad cell there: firm top, loose depth, 1 if it stands as cut or the slope it holds, how fresh the dig left it, 1 if it is a fin that cannot stand)
  // park the truck straight, with the back of its box over (x, z), facing headingDeg (0 = +x, 90 = -z)
  truckAt(x, z, headingDeg) {
    const h = headingDeg * Math.PI / 180, u = [Math.cos(h), -Math.sin(h)], back = truck.p.tail - truck.p.Lf;
    truck.F = [x - u[0] * back, z - u[1] * back]; truck.hf = h; truck.gamma = truck.gammaT = 0; truck.v = 0;
    truck.state = 'parked'; truck.visible = true; truck.pending = null; truck.legs = [];
    truck.sit();
    render();
  },
  // heap loose dirt (m3) into the box like a careful operator: each small portion on the lowest spot along the middle
  // (away from the walls and the open tail), settled, so the heap is even and nothing runs over the sides
  loadTruck(m3) {
    const g = truck.bed, c = truck.bedCenter, N = 60;
    testDirt += m3 / SOIL.swell;
    for (let k = 0; k < N; k++) {
      let best = null, bh = 1e9;
      for (let cx = Math.round(0.3 * (g.nx - 1)); cx <= Math.round(0.9 * (g.nx - 1)); cx += 2) for (const dz of [-0.4, 0, 0.4]) {
        const cz = g.cellZ(c[1] + dz), i = g.idx(cx, cz); if (g.solid[i]) continue;
        const h = g.bank[i] + g.loose[i]; if (h < bh) { bh = h; best = [g.wx(cx), g.wz(cz)]; }
      }
      g.deposit(best[0], best[1], m3 / N, 0.15 * m3 / N, 0.5); g.slide(30);
    }
    for (let k = 0; k < 30; k++) g.slide(40);
    render();
  },
  dump() { return truck.dump(); },
  auto(on) { setAuto(on, true); },   // (tests: forced, jobs too)
  useYard(on) { truck.yardMode = on; },
  truck() { return truck; },   // tests only
  scene() { return scene; }, draw() { render(); }, travel() { return `${ex.travel.want} ${ex.travel.gear}`; },   // tests only: the drawn models, and one picture without a step
  dust() { return dust; },   // tests only: the dust in the air
  mud() { return T.mud; },   // tests only: the mud on the truck
  // tests only: each tyre (give by its load, pressed flat as drawn, bulge, all m) and how high the drawn truck sits (the box hinge and the front unit, world y)
  tyres() { if (!tyres) return null; const v = new THREE.Vector3(); return { tyres: tyres.tyres.map((t) => ({ name: t.mesh.name, give: t.give, pressed: t.pressed, bulge: t.u.bulge.value, axleY: t.y, ground: t.g, r: t.r })), boxY: T.body.getWorldPosition(v).y, frontY: T.front.getWorldPosition(v).y }; },
  steel() { return steel; },   // tests only: the steel-stops-steel rule (undone = steps a lever was refused, stops = lever by lever; standIn, trimmed, dropped, split = what it did to the file's shapes)
  state() {
    const { tot, dug, kept } = dirtBook();
    return { t: simTime, kept, pass: op.pass, phase: op.phase, fill: bucket.fill, cap: bucket.cap, dug, loose: tot.looseBank,
      clods: clods.n, force: bucket.forceSmooth, feel: bucket.feelDbg, pile: pile && pile.deg, log: op.log, lastCycle: op.lastCycle, flow: ex.flowUse, files: M.files,
      truck: truck && { state: truck.state, loadT: truck.loadKg() / 1000, loads: truck.loads, bumps: truck.bumps, boxDist: truck.boxDistance(), gap: truck.spotGap(), bedMeasured: M.bedMeasured,
        tipDeg: truck.tip * 180 / Math.PI, loadM3: truck.loadLoose(), crept: truck.crept || 0, yardLoads: truck.yardLoads, yardM3: truck.yardM3,
        spotsLeft: truck.spotsLeft(), spot: truck.spot && [truck.spot.x, truck.spot.z], F: truck.F.slice(), v: truck.v, hauled: truck.hauled },
      engines: { ex: { effort: exEngine.effort, soot: exEngine.soot, rpm: exEngine.rpm, boost: exEngine.boost }, truck: { effort: trEngine.effort, soot: trEngine.soot, rpm: trEngine.rpm, boost: trEngine.boost, gear: trEngine.gear, F: trEngine.F, grade: trEngine.grade, a: trEngine.a }, smokeLive: smoke.live } };
  },
  biteCount() { return bite.count(); },
  restLumps() { let n = 0; for (let j = 0; j < REST_MAX; j++) if (rest.g[j]) n++; return n; },
  stayC(v) { if (v !== undefined) { CRUMB_LIE = Math.max(0.5, Math.min(8, +v || 1)); render(); } return CRUMB_LIE; },   // tests only: how light the lying crumbs are drawn, redrawn at once
  restCrumbs() { let n = 0; for (let j = REST_MAX; j < REST_ALL; j++) if (rest.g[j]) n++; return n; },
  restCells() { let n = 0, sum = 0, most = 0; for (let j = REST_MAX; j < REST_ALL; j++) if (rest.g[j]) n++; const N = rest.inCell; if (N) for (let i = 0; i < N.length; i++) { sum += N[i]; if (N[i] > most) most = N[i]; } return [n, sum, most, REST_STAY]; },   // tests only: lying crumbs, their cells' counts added up, the fullest cell, the ring's size   // tests only: the bucket's crumbs lying where they landed (CRUMB_STAY)
  leftLumps() { return left ? left.live : 0; }, leftStat() { return left ? [left.live, left.hi, left.chi[0], left.chi[1], left.at.size, left.off ? 1 : 0] : null; }, digShow(v) { DIG_HIDE = !v; render(); return DIG_HIDE; }, groundLook(o) { const u = padPatch.mesh.userData.dirt; if (!u) return null; for (const k in (o || {})) if (u[k]) u[k].value = o[k]; render(); return ['uDlRough', 'uDlLoose', 'uDlBigH', 'uDlCrumb', 'uDlClod'].map((k) => (u[k] ? +u[k].value.toFixed(3) : null)); },   // tests only: the pad's own surface look (js/dirtlook.js uniforms), and a redraw
  hideKind(name, v) { const K = { face: faceLumps.meshes, bite: bite.meshes, tumble: tumble.meshes, clods: clodMeshes, plates: plateMeshes || [], lump: [lumpMesh], ll: [llMesh] }[name]; if (!K) return null; let n = 0; for (const m of K) if (m) { n += m.count ?? 1; m.visible = !!v; } render(); return [n, K.map((m) => (m && m.visible ? 1 : 0)).join('')]; },   // tests only: one kind of drawn piece shown or not, and a redraw
  groundLumpK(k) { const L = groundLumps[0]; L.setK(k); L.all(); render(); return L.count(); },   // tests only: the pad's own lumps at this size (0.06 as built), and a redraw
  digPieces() { const t = grainScoop; if (!t || !t.g) return null; const g = t.g, o = { out: 0, uncrumbled: 0, slowUnder: 0, nearBucket: 0, digging: !!t.digging, list: [] }; for (let i = 0; i < g.n; i++) { if (!t.moved[i] || t.done[i] || (t.skinned && t.skinned[i]) || (t.draped && t.draped[i])) continue; o.out++; const c = t.cp ? t.cp[i] : -1, nb = t.nearBucket(g.x[i], g.y[i], g.z[i]); if (c < 1) { o.uncrumbled++; if (t.slowT[i] <= LEFT_REST) o.slowUnder++; if (nb) o.nearBucket++; if (o.list.length < 12) o.list.push([+g.x[i].toFixed(2), +g.y[i].toFixed(2), +g.z[i].toFixed(2), +t.slowT[i].toFixed(2), +c.toFixed(2), nb ? 1 : 0, +(g.y[i] - grid.heightAt(g.x[i], g.z[i])).toFixed(2)]); } } return o; },   // tests only: the dig's pieces out now, and those not crumbled yet [x, y, z, slow s, crumbled, near the bucket, height over the ground]
  leftSizes() { if (!left) return null; let n = 0, lo = 9, hi = 0, over = 0, busy = 0; for (let j = 0; j < left.hi; j++) if (left.on[j]) { n++; const v = left.sz[j]; if (v < lo) lo = v; if (v > hi) hi = v; if (left.cr[j] < 1) busy++; else if (v > LEFT_SIZE + 0.02) over++; } return [n, lo, hi, LEFT_SIZE, LEFT_TONE, over, busy]; }, /* over: done crumbling and still bigger than LEFT_SIZE; busy: still crumbling */ leftGiveUp() { if (left) left.off = true; }, leftShow(v, crumbs = v) { if (left) { left.show = !!v; left.showCrumbs = !!crumbs; left.meshes.forEach((m, k) => { if (m) m.visible = m.count > 0 && !!(k < 2 ? v : crumbs); }); } },   // tests only: the dig's leftover pieces still drawn where they lay   // tests only: lumps lying where flying clods landed
  tumbleCount(pad) { return tumble.count(pad ? padPatch.drawnAt : null); },   // tests only: the clods rolling off slides now
  sandProbe(x0, z0, x1, z1, n) { const o = []; for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n, z = z0 + (z1 - z0) * k / n, i = grid.idx(grid.cellX(x), grid.cellZ(z)); o.push([x, z, grid.orig[i] - grid.bank[i], grid.loose[i], grid.sandTop ? grid.sandTop[i] : -1, grid.sandBot ? grid.sandBot[i] : -1, grid.hold[i]].map((v) => +v.toFixed(2))); } return o; },   // tests only: x, z, depth cut, loose, sand top, sand bottom, hold along a line
  sandInfo() { if (!grid.sandTop) return null; let ls = 0, run = 0, deep = -1e9; const t = Math.fround(Math.tan(32 * Math.PI / 180)); for (let i = 0; i < grid.n; i++) { ls += grid.lsand[i]; if (grid.hold[i] === t) run++; const d = grid.orig[i] - grid.bank[i]; if (d > deep) deep = d; } let bl = 0, bs = 0; const B = truck && truck.bed; if (B) for (let i = 0; i < B.n; i++) { bl += B.loose[i]; bs += B.lsand[i]; } return { looseSand: ls * grid.A, running: run, deepest: deep, box: B ? { loose: bl * B.A, sand: bs * B.A, at: truck.boxToWorld((B.x0 + B.x0 + (B.nx - 1) * B.dx) / 2, 0, (B.z0 + B.z0 + (B.nz - 1) * B.dx) / 2) } : null, bucket: { fill: bucket.fill, sand: bucket.fillSand || 0 } }; },   // tests only: the sand pocket (loose sand m3, cells running, deepest cut m)
  shedTotal() { return bucket.shedTotal || 0; },   // tests only: loose m3 shed off the side plates so far (dirt.js shed)   // tests only: the bite's chunks in the air now
  // the pile area for the job (js/piles.js): the live grid, and the loose dirt and topsoil inside a rectangle (m3, loose)
  place(x, z, heading) { ex.pos[0] = x; ex.pos[2] = z; ex.heading = heading; ex.trackV = [0, 0]; ex.foot = null; settle(ex, groundAt, DT, 0, grid); render(); return this.debug(); },   // tests only: the machine stood here
  piles() { return piles; }, pileTally(x0, z0, x1, z1) { return pileTally(piles, x0, z0, x1, z1); }, padGrid() { return grid; },   // tests only: the dig pad's DirtGrid
  cam() { const o = camera.position.clone().sub(controls.target); return { view: camViewNow(), dist: o.length(), yaw: Math.atan2(o.x, o.z), elev: Math.asin(o.y / o.length()), fov: camera.fov, cabYaw, cabPitch, look: { ...LOOK } }; },   // tests only: the free look (check_camera)
  // (test hook: a kind of dirt's shadows on or off, to find what throws a shadow: 'crumbs' (the small falling pieces), 'plates', 'clods', 'grains', 'load', 'lumps', 'bite', 'tumble', 'cards' (the grain cards along a fall); 'sun': all shadows; 'list': every list that casts, numbered; 'from:a-b': those numbers; gives how many lists)
  castOf(what, on) { if (what === 'sun') { sun.castShadow = on !== false; render(); return 1; } if (what === 'list' || /^(from|only):/.test(what)) { const all = []; scene.traverse((m) => { if ((m.isMesh || m.isPoints || m.isLine || m.isSprite) && (m.castShadow || m.userData.castWas)) all.push(m); }); if (what === 'list') return all.map((m, i) => i + ' ' + (m.name || m.type) + ' ' + (m.isInstancedMesh ? m.count + ' of ' + m.instanceMatrix.count + (m.count ? ' at ' + [12, 13, 14].map((k) => m.instanceMatrix.array[k].toFixed(2)).join(',') : '') : '') + ' ' + ((m.parent && m.parent.name) || '') + (m.visible ? '' : ' hidden')); const [lo, hi] = what.slice(5).split('-').map(Number); for (let i = 0; i < all.length; i++) { all[i].userData.castWas = true; all[i].castShadow = (i >= lo && i <= (hi ?? lo)) ? on !== false : all[i].castShadow; } render(); return all.length; } const L = ({ crumbs: plateMeshes.slice(3), plates: plateMeshes.slice(0, 3), clods: clodMeshes, grains: gtMeshes, load: [loadMesh], lumps: [lumpMesh], bite: bite.meshes, tumble: tumble.meshes, cards: [streaks.mesh] })[what] || []; for (const m of L) if (m) m.castShadow = on !== false; render(); return L.length; },
  face(v) { FACE = +v; for (const m of faceLumps.meshes) m.visible = FACE_LUMPS_ON && FACE > 0; for (const p of [padPatch, yardPatch]) p.g.dirty = { x0: 0, x1: p.g.nx - 1, z0: 0, z1: p.g.nz - 1 }; updateGround(); render(); return [FACE, faceLumps.count()]; },   // tests only: the broken cut faces' strength (0 off)
  lumps(on) { for (const L of groundLumps) { for (const m of L.meshes) m.visible = on !== false; if (on !== false && !L.live) { L.live = true; L.patch.onDirty.push(L.update); L.all(); } } render(); return groundLumps.reduce((a, L) => a + L.count(), 0); },   // tests only: the lumps in the loose dirt shown or not; how many there are
  soilLook(on) { for (const u of SOILS.users) u.uSoilOn.value = on ? SOILS.on : 0; render(); return SOILS.on; },   // tests only: the photo soils on or off (dev/probe_dirtcost.mjs)
  voices() { return engineVoices(true); },   // tests only: what the engine sound is fed right now (dev/sound_samples.mjs)
  honk() { doHonk(); 
  },
  strike(id) { const h = jobs.testStrike(id); if (h) startStrike(h); return h && { id: h.line.id, at: h.at }; },   // tests only: strike a job's line where it passes the floor's middle
  loadSteps() { return loadSteps(); },   // tests only: how long each loading step took (dev/probe_ready.mjs)
  strikeState() { return { t: strike.t, id: strike.line && strike.line.id, msg: document.getElementById('msg').textContent }; },   // tests only
};

// how long each loading step took: kept for the tests (sim.loadSteps), and put on screen when the load ran over 30 s (or
// ?loadinfo=1) for 40 s or until tapped, so a slow phone shows where its time went (the owner 10 Dec: "over a minute")
function loadSteps() { const S = window.__steps || []; return S.slice(0, -1).map((s, k) => ({ step: s.n, s: +((S[k + 1].t - s.t) / 1000).toFixed(1) })); }
function showLoadSteps() {
  const S = window.__steps || [], total = S.length ? S[S.length - 1].t / 1000 : 0;
  if (!(total > 30 || Q.has('loadinfo'))) return;
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'loadInfo' }));
  box.textContent = `Loading took ${Math.round(total)} s: ` + loadSteps().map((x) => `${x.step} ${x.s.toFixed(x.s < 10 ? 1 : 0)} s`).join(' \u00b7 ') + ' (tap to close)';
  const off = () => box.remove(); box.addEventListener('pointerdown', off); setTimeout(off, 40000);
}
document.getElementById('help').innerHTML = helpHtml();
document.querySelector('#hud h1').textContent = 'Dirt Sandbox';
view(Q.get('view') || 'overview');
loadModels().catch((e) => { console.error('models failed to load', e); if (window.__showErr) window.__showErr('net', `Could not load the machine models: ${e && e.message ? e.message : e}`); }).then(async () => {
  if (!built) return;     // a half-built game keeps the loading screen and its real error message
  if (window.__step) window.__step('Soil pictures');
  await SOILS.ready;      // the soil pictures (if they fail, the dirt draws without them)
  // the grain machines too (the tip, the dump, the dig), for at most 4 s: set up once the game showed, their bucket shapes
  // froze the first second for 0.1 to 0.25 s on a computer (dev/probe_hitch.mjs, 10 Dec; the owner 9 Dec: "stutters")
  if (gtInit && window.__step) window.__step('Starting the dirt solver');
  if (gtInit && Q.get('gtwait') !== '0') await Promise.race([gtInit.catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  // build every surface's shader now, behind the loading screen, the bucket's load too (it only shows from the first
  // scoop: building its shader then froze that frame for about a quarter second)
  if (window.__step) window.__step('Getting the graphics ready');
  if (LOADLOOK) loadLook.prepare(bucket);   // the load's shape tables for this bucket, now rather than on the first scoop
  { const was = [loadMesh.visible, llMesh.visible, ...llLumps.map((m) => m.visible)]; loadMesh.visible = llMesh.visible = true; for (const m of llLumps) m.visible = true;
    try { renderer.compile(scene, camera); } catch (e) { console.warn('shader warm-up', e); }
    // and one real draw of everything, nothing hidden or left out for being off screen: the graphics card (ANGLE on
    // Direct3D) finishes each shader only at its first draw, and the rock truck's paint and glass, first in sight about
    // 5 s in, froze those frames 45 ms each on a computer (dev/probe_shaders.mjs, 10 Dec). ?gwarmdraw=0: not done
    if (BODY_ON) makeBodies();
    if (Q.get('gwarmdraw') !== '0') {
      const vis = [], cull = []; scene.traverse((o) => { if (!o.visible) { vis.push(o); o.visible = true; } if (o.frustumCulled) { cull.push(o); o.frustumCulled = false; } });
      try { renderer.render(scene, camera); } catch (e) { console.warn('shader warm-up draw', e); }
      for (const o of vis) o.visible = false; for (const o of cull) o.frustumCulled = true;
    }
    loadMesh.visible = was[0]; llMesh.visible = was[1]; llLumps.forEach((m, k) => { m.visible = was[2 + k]; }); }
  if (window.__step) { window.__step('Ready'); showLoadSteps(); }
  document.getElementById('loading').remove(); document.documentElement.classList.add('ready');
  camT.copy(controls.target);
  updateGround(); hud();
  window.sim.ready = true;
  menu.boot();
  if (!SHOT) requestAnimationFrame(frame); else render();
});
