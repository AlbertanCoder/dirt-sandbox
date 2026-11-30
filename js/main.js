// Dirt Sandbox, stage 2: the measured excavator digging on a dirt pad. Physics in dirt.js / excavator.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DirtGrid, Clods, Bucket, bucketStep, measurePile, SOIL, setSeed, rand } from './dirt.js';
import { rigFromGltf, Excavator } from './excavator.js';
import { AutoOperator } from './operator.js';
import { Controls } from './controls.js';
import { TouchUI } from './touch.js';
import { Truck } from './truck.js';
import { Sounds } from './audio.js';

const Q = new URLSearchParams(location.search);
const SHOT = Q.has('shot');
const TOUCH = Q.has('touch') || matchMedia('(pointer: coarse)').matches;   // phone or tablet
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
const renderer = new THREE.WebGLRenderer({ antialias: !TOUCH, preserveDrawingBuffer: SHOT, powerPreference: 'high-performance' });
renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (window.__showErr) window.__showErr('The phone reset the 3D graphics (usually low memory). Close other apps, then reload.'); });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, TOUCH ? 1.25 : 2));   // phones: lighter, they have far less memory
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = skyTexture();
scene.fog = new THREE.Fog(0xd5dde4, 50, 190);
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
  site: [[12, 44, 34], [13, 0, -12]],
  top: [[-1.5, 24, 0.6], [-1.5, 0, 0.5]],
  loading: [[6.5, 3.2, -4.5], [-2.5, 1.8, 0.0]],
};
let follow = true;
function view(name) {
  setCab(name === 'cab');
  if (name === 'cab') return;
  const v = VIEWS[name] || VIEWS.overview;
  camera.position.set(...v[0]); controls.target.set(...v[1]); controls.update();
  follow = name === 'overview';
}

scene.add(new THREE.HemisphereLight(0xdbe8f7, 0x7a5a3e, 1.45));
const sun = new THREE.DirectionalLight(0xffe9cc, 3.0);
sun.position.set(-11, 18, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(TOUCH ? 1024 : 4096, TOUCH ? 1024 : 4096);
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
  const oct = [[4, 0.35], [8, 0.25], [16, 0.18], [32, 0.12], [64, 0.10], [128, 0.08], [256, 0.06]];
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

// ------------------------------------------------------------------ the dirt pad and the dump yard (physics grids + meshes)
const grid = new DirtGrid({ nx: N, nz: N, dx: DX });
function shapeGround() {
  for (let cz = 0; cz < N; cz++) for (let cx = 0; cx < N; cx++) {
    const x = grid.wx(cx), z = grid.wz(cz), i = grid.idx(cx, cz);
    const edge = Math.min(1, Math.min(HALF - Math.abs(x), HALF - Math.abs(z)) / 3);
    const e = (0.035 * Math.sin(x * 0.7 + 1.3) * Math.cos(z * 0.55 - 0.4) + 0.02 * Math.sin(x * 1.9 + z * 1.3)) * edge * edge;
    grid.bank[i] = grid.orig[i] = e; grid.loose[i] = 0; grid.ltop[i] = 0; grid.wet[i] = 0;
  }
  grid.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  grid.dirty = { x0: 0, x1: N - 1, z0: 0, z1: N - 1 };
}
shapeGround();

// dump yard: a far corner of the site on the stripped ground, where the truck end-dumps its loads (demo mode)
const yard = new DirtGrid({ nx: Math.round((YARD.x1 - YARD.x0) / YARD.dx) + 1, nz: Math.round((YARD.z1 - YARD.z0) / YARD.dx) + 1, dx: YARD.dx,
  cx: (YARD.x0 + YARD.x1) / 2, cz: (YARD.z0 + YARD.z1) / 2 });
function shapeYard() {
  for (let cz = 0; cz < yard.nz; cz++) for (let cx = 0; cx < yard.nx; cx++) {
    const x = yard.wx(cx), z = yard.wz(cz), i = yard.idx(cx, cz);
    const edge = Math.min(1, Math.min(x - YARD.x0, YARD.x1 - x, z - YARD.z0, YARD.z1 - z) / 3);
    const e = (0.03 * Math.sin(x * 0.6 + 0.4) * Math.cos(z * 0.5 + 1.1) + 0.015 * Math.sin(x * 1.7 - z * 1.1)) * edge * edge;
    yard.bank[i] = yard.orig[i] = e; yard.loose[i] = 0; yard.ltop[i] = 0; yard.wet[i] = 0;
  }
  yard.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  yard.dirty = { x0: 0, x1: yard.nx - 1, z0: 0, z1: yard.nz - 1 };
}
shapeYard();

const col = (hex) => new THREE.Color(hex);
const TOP = col('#4a3726'), TOP_LOOSE = col('#5c4530'), TILL = col('#9a7350'), TILL_LOOSE = col('#ab8560'), STONE = col('#8e8577');
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// a dirt grid drawn as ground: a mesh that follows every cell, plus a skirt hanging from its edge down to the outer ground,
// so dirt piled at the edge (or a hole dug at the edge) never shows a gap or the sky. (X0..X1, Z0..Z1) = where its edge is drawn.
function groundPatch(g, X0, X1, Z0, Z1, seed = 0, soft = false) {
  const nx = g.nx, nz = g.nz, n = g.n, dx = g.dx;
  const vHash = new Float32Array(n), vStone = new Uint8Array(n);
  for (let i = 0; i < n; i++) { vHash[i] = hash(i * 3 + 7 + seed); vStone[i] = hash(i * 5 + 11 + seed) > 0.985 ? 1 : 0; }
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), cols = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let cz = 0; cz < nz; cz++) for (let cx = 0; cx < nx; cx++) {
    const i = cz * nx + cx;
    const x = cx === 0 ? X0 : cx === nx - 1 ? X1 : g.wx(cx), z = cz === 0 ? Z0 : cz === nz - 1 ? Z1 : g.wz(cz);
    pos[3 * i] = x; pos[3 * i + 2] = z; uv[2 * i] = x / 1.9; uv[2 * i + 1] = z / 1.9;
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
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((X0 + X1) / 2, 0, (Z0 + Z1) / 2), Math.hypot(X1 - X0, Z1 - Z0) * 0.75);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: GRAIN, roughness: 0.97, metalness: 0 }));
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
  const skirt = new THREE.Mesh(sGeo, new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1, side: THREE.DoubleSide }));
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
  function update() {
    const r = g.dirty;
    if (r.x0 > r.x1) return;
    const x0 = Math.max(0, r.x0 - 1), x1 = Math.min(nx - 1, r.x1 + 1), z0 = Math.max(0, r.z0 - 1), z1 = Math.min(nz - 1, r.z1 + 1);
    const { bank, loose, ltop, orig, wet } = g;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = z * nx + x, s = bank[i] + loose[i];
      pos[3 * i + 1] = s;
      const sl = x > 0 ? bank[i - 1] + loose[i - 1] : s, sr = x < nx - 1 ? bank[i + 1] + loose[i + 1] : s;
      const sd = z > 0 ? bank[i - nx] + loose[i - nx] : s, su = z < nz - 1 ? bank[i + nx] + loose[i + nx] : s;
      const gx = (sl - sr) / (2 * dx), gz = (sd - su) / (2 * dx), l = Math.hypot(gx, 1, gz);
      nor[3 * i] = gx / l; nor[3 * i + 1] = 1 / l; nor[3 * i + 2] = gz / l;
      // colour: black topsoil over brown clay till, stones in the till, fresh cuts damp, loose dirt by what it came from
      const d = orig[i] - bank[i], t = smooth(0.25, 0.37, d);
      let cr = TOP.r + (TILL.r - TOP.r) * t, cg = TOP.g + (TILL.g - TOP.g) * t, cb = TOP.b + (TILL.b - TOP.b) * t;
      if (vStone[i] && d > 0.42) { cr = (cr + STONE.r) / 2; cg = (cg + STONE.g) / 2; cb = (cb + STONE.b) / 2; }
      const wk = 1 - 0.3 * wet[i] * t;
      cr *= wk; cg *= wk; cb *= wk;
      let L = loose[i], T = ltop[i];
      if (soft) {   // coarse cells: let a pile's colour reach half a cell past its foot, so the edge isn't a row of saw teeth
        const nL = (x > 0 ? loose[i - 1] : 0) + (x < nx - 1 ? loose[i + 1] : 0) + (z > 0 ? loose[i - nx] : 0) + (z < nz - 1 ? loose[i + nx] : 0);
        if (0.15 * nL > L) { const nT = (x > 0 ? ltop[i - 1] : 0) + (x < nx - 1 ? ltop[i + 1] : 0) + (z > 0 ? ltop[i - nx] : 0) + (z < nz - 1 ? ltop[i + nx] : 0); L = 0.15 * nL; T = 0.15 * nT; }
      }
      if (L > 0) {
        const f = T / L, cover = Math.min(1, L / 0.02);
        const lr = TILL_LOOSE.r + (TOP_LOOSE.r - TILL_LOOSE.r) * f, lg = TILL_LOOSE.g + (TOP_LOOSE.g - TILL_LOOSE.g) * f, lb = TILL_LOOSE.b + (TOP_LOOSE.b - TILL_LOOSE.b) * f;
        cr += (lr - cr) * cover; cg += (lg - cg) * cover; cb += (lb - cb) * cover;
      }
      const v = 0.88 + 0.24 * vHash[i];
      cols[3 * i] = cr * v; cols[3 * i + 1] = cg * v; cols[3 * i + 2] = cb * v;
    }
    for (const name of ['position', 'normal', 'color']) {
      const a = geo.getAttribute(name);
      a.clearUpdateRanges(); a.addUpdateRange(z0 * nx * 3, (z1 - z0 + 1) * nx * 3); a.needsUpdate = true;
    }
    if (x0 === 0 || z0 === 0 || x1 === nx - 1 || z1 === nz - 1) updateSkirt();
    g.dirty = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  }
  return { g, pos, mesh, skirt, update, vHash, onEdge };
}
const padPatch = groundPatch(grid, -HALF, HALF, -HALF, HALF);
const yardPatch = groundPatch(yard, YARD.x0, YARD.x1, YARD.z0, YARD.z1, 1e6, true);
const vHash = padPatch.vHash;
function updateGround() { padPatch.update(); yardPatch.update(); }

// ------------------------------------------------------------------ surroundings: stripped site, dry grass, trees
// 0 = stripped site (the pad, the dump yard and a margin round both), 1 = dry grass; the drawn ground and groundAt() share it
function grassT(x, z) {
  const w = 3 * Math.sin(x * 0.21) * Math.cos(z * 0.17), r = Math.max(Math.abs(x), Math.abs(z)) + w;
  const dy = Math.hypot(Math.max(YARD.x0 - x, 0, x - YARD.x1), Math.max(YARD.z0 - z, 0, z - YARD.z1)) + 0.6 * w;
  return Math.min(smooth(22, 29, r), smooth(3, 9, dy));
}
const outerY = (x, z) => grassT(x, z) * (0.25 * (Math.sin(x * 0.05) + Math.cos(z * 0.043)) - 0.004);
{
  const S = 416, SEG = 208, geo = new THREE.PlaneGeometry(S, S, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const p = geo.getAttribute('position'), cols = new Float32Array(p.count * 3), uv = geo.getAttribute('uv');
  const STRIP = col('#4a3726'), GRASS = col('#b09a55'), GRASS2 = col('#8c9447');
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), z = p.getZ(k);
    const t = grassT(x, z), h = hash(k * 13 + 5), g2 = smooth(0.3, 0.7, hash(Math.floor(x / 9) * 31 + Math.floor(z / 9) * 17));
    const gr = GRASS.r + (GRASS2.r - GRASS.r) * g2, gg = GRASS.g + (GRASS2.g - GRASS.g) * g2, gb = GRASS.b + (GRASS2.b - GRASS.b) * g2;
    const v = 0.9 + 0.2 * h;
    cols[3 * k] = (STRIP.r + (gr - STRIP.r) * t) * v; cols[3 * k + 1] = (STRIP.g + (gg - STRIP.g) * t) * v; cols[3 * k + 2] = (STRIP.b + (gb - STRIP.b) * t) * v;
    p.setY(k, outerY(x, z));
    uv.setXY(k, x / 1.9, z / 1.9);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  // cut the outer ground out under the pad and the yard plus a 2 m frame round each (their own meshes and skirts fill the
  // holes). The frame is rebuilt so its inner edge uses the dirt grid's own edge points: a coarse mesh butted against a fine
  // one leaves hairline cracks (dark dots along the seam), a shared edge doesn't.
  const STEP = S / SEG, F = STEP, near = (x, z, r) => x >= r[0] - F - 0.001 && x <= r[1] + F + 0.001 && z >= r[2] - F - 0.001 && z <= r[3] + F + 0.001;
  const rects = [[-HALF, HALF, -HALF, HALF], [YARD.x0, YARD.x1, YARD.z0, YARD.z1]];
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
      const I = inner[s].map((vi) => { const x = pt.pos[3 * vi], z = pt.pos[3 * vi + 2], k = add(x, 0, z, c.copy(STRIP).multiplyScalar(0.9 + 0.2 * hash(vi * 7 + s))); link.push([k, vi]); return k; });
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
    fm.receiveShadow = true; scene.add(fm);
    // inner edge follows the grid's edge while it is at ground level (then they are the same points); when dirt is piled
    // or dug at the edge it stays at ground level and the skirt closes the step
    pt.onEdge.push(() => { for (const [k, vi] of link) { const y = pt.pos[3 * vi + 1]; fp[3 * k + 1] = Math.abs(y) < 0.02 ? y : 0; } fg.getAttribute('position').needsUpdate = true; });
  };
  frame(padPatch, rects[0]); frame(yardPatch, rects[1]);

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
  m.receiveShadow = true; scene.add(m);

  const trunk = new THREE.CylinderGeometry(0.18, 0.25, 2.2, 6); trunk.translate(0, 1.1, 0);
  const crown = new THREE.ConeGeometry(1.9, 7.5, 7); crown.translate(0, 5.2, 0);
  const nT = 150, tr = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }), nT);
  const cr = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), nT);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3(), c = new THREE.Color();
  for (let k = 0; k < nT; k++) {
    const a = hash(k * 7 + 1) * Math.PI * 2, r = 42 + hash(k * 7 + 2) * 80, sc = 0.7 + hash(k * 7 + 3) * 0.8;
    pp.set(Math.cos(a) * r, -0.1, Math.sin(a) * r);
    if (pp.z > -44 && pp.z < -9 && pp.x > -16) pp.set(Math.cos(a) * r, -0.1, Math.abs(Math.sin(a) * r) + 6);   // keep the haul road clear
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(k) * 6); s.set(sc, sc * (0.9 + hash(k * 3) * 0.4), sc);
    M.compose(pp, q, s); tr.setMatrixAt(k, M); cr.setMatrixAt(k, M);
    c.setHSL(0.28 + hash(k * 9) * 0.08, 0.42, 0.22 + hash(k * 11) * 0.1); cr.setColorAt(k, c);
  }
  scene.add(tr, cr);
}

// ------------------------------------------------------------------ physics objects
const clods = new Clods(6000);
const grounds = [grid, yard];   // falling dirt lands on whichever of these it is over
const bucket = new Bucket();
const input = new Controls();
if (TOUCH) input.touch = new TouchUI(input);
let ex = null, op = null, prevLip = null, simTime = 0, testDirt = 0;   // testDirt: bank m3 the test hooks dropped in (never dug)

// ------------------------------------------------------------------ the bucket's load and flying clods
const NU = 30, NW = 14;
const loadGeo = new THREE.BufferGeometry();
const lPos = new Float32Array(NU * NW * 3), lUv = new Float32Array(NU * NW * 2), lIdx = [];
for (let a = 0; a < NU - 1; a++) for (let b = 0; b < NW - 1; b++) { const i = a * NW + b; lIdx.push(i, i + 1, i + NW, i + 1, i + NW + 1, i + NW); }
loadGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3).setUsage(THREE.DynamicDrawUsage));
loadGeo.setAttribute('uv', new THREE.BufferAttribute(lUv, 2).setUsage(THREE.DynamicDrawUsage));
loadGeo.setIndex(lIdx);
const loadMat = new THREE.MeshStandardMaterial({ color: 0x3d3024, map: GRAIN, roughness: 1, side: THREE.DoubleSide });
const loadMesh = new THREE.Mesh(loadGeo, loadMat);
loadMesh.castShadow = true; loadMesh.receiveShadow = true; loadMesh.frustumCulled = false;
scene.add(loadMesh);

function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute('position');
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, jit = new Map();
  for (let k = 0; k < p.count; k++) {
    const kk = key(p.getX(k), p.getY(k), p.getZ(k));
    if (!jit.has(kk)) jit.set(kk, 0.72 + 0.5 * hash(seed * 131 + jit.size * 17));
    const f = jit.get(kk); p.setXYZ(k, p.getX(k) * f, p.getY(k) * f * 0.8, p.getZ(k) * f);
  }
  g.computeVertexNormals(); return g;
}
const clodMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, map: GRAIN });
const clodMesh = new THREE.InstancedMesh(rockGeometry(3), clodMat, clods.max);
clodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
clodMesh.castShadow = true; clodMesh.frustumCulled = false; clodMesh.count = 0;
{ const c = new THREE.Color(); for (let k = 0; k < clods.max; k++) clodMesh.setColorAt(k, c.setRGB(1, 1, 1)); }
scene.add(clodMesh);
const NLC = 44;
const lumpMesh = new THREE.InstancedMesh(rockGeometry(9), clodMat, NLC);
lumpMesh.castShadow = true; lumpMesh.frustumCulled = false;
const lumpSpot = [];
for (let k = 0; k < NLC; k++) lumpSpot.push([2 + Math.floor(hash(k * 3 + 1) * (NU - 4)), 1 + Math.floor(hash(k * 3 + 2) * (NW - 2)), 0.05 + 0.06 * hash(k * 3 + 3), hash(k * 7)]);
{ const c = new THREE.Color(); for (let k = 0; k < NLC; k++) lumpMesh.setColorAt(k, c.setRGB(1, 1, 1)); }
scene.add(lumpMesh);

const _c = new THREE.Color(), _M = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
function drawLoad() {
  if (!bucket.edges) return;
  const B = bucket.basis(), e = bucket.edges, [ux, uy] = bucket.uAxis, [wx, wy] = bucket.wAxis;
  const { su, sw, samp, ns } = bucket;
  let uMin = 1e9, uMax = -1e9;
  for (let k = 0; k < ns; k++) if (samp[3 * k + 2] === 0) { uMin = Math.min(uMin, su[k]); uMax = Math.max(uMax, su[k]); }
  const floor = new Float32Array(NU).fill(1e9), du = (uMax - uMin) / (NU - 1);
  for (let k = 0; k < ns; k++) if (samp[3 * k + 2] === 0) { const a = Math.round((su[k] - uMin) / du); if (a >= 0 && a < NU) floor[a] = Math.min(floor[a], sw[k]); }
  const has = bucket.fill > 1e-4, tanH = e.tanH, halfW = bucket.W / 2 - 0.02, topAt = new Float32Array(NU);
  for (let a = 0; a < NU; a++) {
    const u = uMin + a * du;
    if (floor[a] > 1e8) floor[a] = a > 0 ? floor[a - 1] : 0;
    topAt[a] = Math.min(bucket.level, Math.min(e.w1 + tanH * Math.abs(u - e.u1), e.w2 + tanH * Math.abs(u - e.u2)));
  }
  for (let a = 0; a < NU; a++) {
    const u = uMin + a * du, inMouth = u >= e.uLo && u <= e.uHi && e.mouthUp > 0.05;
    const chordW = inMouth ? e.w1 + (e.w2 - e.w1) * (u - e.u1) / ((e.u2 - e.u1) || 1e-6) : 1e9;
    for (let b = 0; b < NW; b++) {
      const y = -halfW + 2 * halfW * b / (NW - 1);
      let top = topAt[a];
      if (top > chordW) top = Math.min(top, chordW + tanH * (halfW - Math.abs(y)) + 0.01);
      if (!has || top < floor[a] + 0.004) top = floor[a] - 0.035;
      const w = bucket.toWorld(u * ux + top * wx, u * uy + top * wy, y, B), i = a * NW + b;
      lPos[3 * i] = w[0]; lPos[3 * i + 1] = w[1]; lPos[3 * i + 2] = w[2];
      lUv[2 * i] = w[0] / 1.9; lUv[2 * i + 1] = w[2] / 1.9;
    }
  }
  loadGeo.getAttribute('position').needsUpdate = true; loadGeo.getAttribute('uv').needsUpdate = true;
  loadGeo.computeVertexNormals();
  const f = bucket.fill > 0 ? bucket.fillTop / bucket.fill : 0;
  loadMat.color.copy(TILL_LOOSE).lerp(TOP_LOOSE, f).multiplyScalar(0.9);
  loadMesh.visible = has;
  for (let k = 0; k < NLC; k++) {
    const [a, b, r, h] = lumpSpot[k], i = a * NW + b;
    const ok = has && topAt[a] >= floor[a] + 0.04 && bucket.fill > 0.08;
    _p.set(lPos[3 * i], lPos[3 * i + 1] + r * 0.15, lPos[3 * i + 2]);
    _q.setFromEuler(_e.set(h * 6, h * 11, h * 3)); _s.setScalar(ok ? r : 0);
    _M.compose(_p, _q, _s); lumpMesh.setMatrixAt(k, _M);
    _c.copy(TILL_LOOSE).lerp(TOP_LOOSE, f).multiplyScalar(0.75 + 0.35 * h); lumpMesh.setColorAt(k, _c);
  }
  lumpMesh.instanceMatrix.needsUpdate = true; if (lumpMesh.instanceColor) lumpMesh.instanceColor.needsUpdate = true;
}
function drawClods() {
  const n = clods.n;
  for (let k = 0; k < n; k++) {
    const sd = clods.seed[k], h1 = (sd & 1023) / 1023, h2 = ((sd >>> 10) & 1023) / 1023, h3 = ((sd >>> 20) & 1023) / 1023;
    _p.set(clods.px[k], clods.py[k], clods.pz[k]);
    _q.setFromEuler(_e.set(h1 * 6.3 + simTime * (h2 - 0.5) * 8, h2 * 6.3 + simTime * (h3 - 0.5) * 8, h3 * 6.3));
    _s.setScalar(clods.r[k] * 1.08);
    _M.compose(_p, _q, _s); clodMesh.setMatrixAt(k, _M);
    const f = clods.vol[k] > 0 ? clods.top[k] / clods.vol[k] : 0;
    _c.copy(TILL_LOOSE).lerp(TOP_LOOSE, f).multiplyScalar(0.72 + 0.4 * h1); clodMesh.setColorAt(k, _c);
  }
  clodMesh.count = n;
  clodMesh.instanceMatrix.needsUpdate = true; if (clodMesh.instanceColor) clodMesh.instanceColor.needsUpdate = true;
}

// ------------------------------------------------------------------ the excavator model, driven by the physics
const loader = new GLTFLoader();
const prog = {};
const loadGlb = (url) => new Promise((res, rej) => loader.load(url, res, (e) => {   // show the download, so a slow phone connection isn't a mystery
  prog[url] = [e.loaded, e.total || 0];
  const got = Object.values(prog).reduce((a, p) => a + p[0], 0), all = Object.values(prog).reduce((a, p) => a + p[1], 0);
  const t = document.getElementById('loadText'); if (t && all) t.textContent = `Loading the machines: ${(got / 1e6).toFixed(1)} of ${(all / 1e6).toFixed(1)} MB`;
}, rej));
const shadowAll = (o) => o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
const M = {};          // model nodes
let aimers = [];
const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);

// cylinders and links: each piece turns only about its pin so it points at the other pin (stand-in v0 also stretches)
function setupAimers(root, rigJson, stretchCyl) {
  const out = [], v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  const add = (obj, target, stretch) => {
    if (!obj || !target || !obj.parent) return;
    obj.parent.worldToLocal(target.getWorldPosition(v));
    const axis = /steercyl/i.test(obj.name) ? 'y' : 'z';
    out.push({ obj, target, axis, q0: obj.quaternion.clone(), a0: axis === 'y' ? Math.atan2(-v.z, v.x) : Math.atan2(v.y, v.x), d0: axis === 'y' ? Math.hypot(v.x, v.z) : Math.hypot(v.x, v.y), s0: obj.scale.clone(), stretch });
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
  M.root.position.set(...ex.pos); M.root.rotation.set(0, ex.heading * Math.PI / 180, 0);
  M.house.quaternion.setFromAxisAngle(Y, ex.q.swing * Math.PI / 180);
  M.boom.quaternion.setFromAxisAngle(Z, ex.q.boom * Math.PI / 180);
  M.stick.quaternion.setFromAxisAngle(Z, -ex.q.stick * Math.PI / 180);
  M.bucket.quaternion.setFromAxisAngle(Z, -ex.q.bucket * Math.PI / 180);
  if (M.link) { const p = ex.linkPin(ex.q.bucket); M.link.position.x = p[0]; M.link.position.y = p[1]; }
  M.root.updateMatrixWorld(true);
  aimAll(aimers);
  for (const s of spinners) s.obj.quaternion.copy(s.q0).multiply(_qa.setFromAxisAngle(Z, -trackDist[s.side] / s.r));
}

// cab camera
let cab = false, cabYaw = 0, cabPitch = -0.12;
const cabEye = new THREE.Vector3(0.9, 1.25, -0.75);
function setCab(on) {
  cab = on; controls.enabled = !on;
  camera.fov = on ? 68 : 42; camera.updateProjectionMatrix();
}
function placeCab() {
  _v.copy(cabEye); M.house.localToWorld(_v); camera.position.copy(_v);
  const yaw = (ex.heading + ex.q.swing) * Math.PI / 180 + cabYaw;
  const dir = new THREE.Vector3(Math.cos(yaw) * Math.cos(cabPitch), Math.sin(cabPitch), -Math.sin(yaw) * Math.cos(cabPitch));
  camera.lookAt(_v.add(dir));
}
let dragging = null;
renderer.domElement.addEventListener('pointerdown', (e) => { if (cab) dragging = [e.clientX, e.clientY]; });
addEventListener('pointerup', () => { dragging = null; });
addEventListener('pointermove', (e) => {
  if (!cab || !dragging) return;
  cabYaw -= (e.clientX - dragging[0]) * 0.004; cabPitch = Math.max(-1.2, Math.min(0.6, cabPitch - (e.clientY - dragging[1]) * 0.004));
  dragging = [e.clientX, e.clientY];
});

// ------------------------------------------------------------------ the rock truck model, driven by truck.js
const T = {};
let truck = null, beds = [], truckAimers = [], wheels = [], spinners = [], bedMesh = null, bedGeo = null, rear0Y = 0;
const sounds = new Sounds();
let trackDist = [0, 0], shake = 0, honkFlash = 0;
function groundAt(x, z) {   // the pad, the dump yard, or the stripped ground and grass around them (same shape as the drawn ground)
  if (Math.abs(x) < HALF && Math.abs(z) < HALF) return grid.heightAt(x, z);
  if (yard.gap(x, z) === 0) return yard.heightAt(x, z);
  return outerY(x, z);
}
const radiusOf = (o) => { const b = new THREE.Box3().setFromObject(o); return Math.max(0.05, (b.max.y - b.min.y) / 2); };
function wheelPivots(root) {
  const named = []; root.traverse((o) => { if (/^TR_WheelPivot_/.test(o.name)) named.push(o); });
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
// the box's inside, measured off the truck model: look straight down at a 10 cm grid; the floor is the low, up-facing surface
function bedFromModel() {
  const meshes = []; T.body.traverse((o) => { if (o.isMesh) meshes.push(o); });
  if (!meshes.length) return null;
  T.root.updateMatrixWorld(true);
  const bb = new THREE.Box3(), v = new THREE.Vector3();
  for (const m of meshes) { const p = m.geometry.getAttribute('position'); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); T.rear.worldToLocal(v); bb.expandByPoint(v); } }
  const dx = 0.1, nx = Math.round((bb.max.x - bb.min.x) / dx) + 1, nz = Math.round((bb.max.z - bb.min.z) / dx) + 1;
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
  const hy = new Float32Array(nx * nz).fill(NaN), up = new Float32Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    o.set(bb.min.x + ix * dx, bb.max.y + 1, bb.min.z + iz * dx); T.rear.localToWorld(o);
    ray.set(o, down);
    const h = ray.intersectObjects(meshes, false)[0];
    if (!h) continue;
    hy[iz * nx + ix] = T.rear.worldToLocal(h.point.clone()).y;
    up[iz * nx + ix] = h.face.normal.clone().transformDirection(h.object.matrixWorld).y;
  }
  const side = [];                     // side wall tops: the highest hits along both long edges, middle of the box
  for (let ix = Math.round(nx * 0.2); ix < Math.round(nx * 0.8); ix++) for (const z0 of [0, nz - 3]) {
    let m = -1e9; for (let iz = z0; iz < z0 + 3; iz++) { const y = hy[iz * nx + ix]; if (!isNaN(y)) m = Math.max(m, y); }
    if (m > -1e9) side.push(m);
  }
  side.sort((a, b) => a - b);
  const wallTop = side.length ? side[side.length >> 1] : bb.max.y - 0.05;
  let n = 0;
  const inside = (i) => !isNaN(hy[i]) && up[i] > 0.6 && hy[i] < wallTop - 0.25;
  for (let i = 0; i < hy.length; i++) if (inside(i)) n++;
  if (n < 200) return null;
  return { dx, nx, nz, cx: (bb.min.x + bb.max.x) / 2, cz: (bb.min.z + bb.max.z) / 2, wallTop, tail: bb.min.x,
    floor: (x, z) => { const ix = Math.round((x - bb.min.x) / dx), iz = Math.round((z - bb.min.z) / dx), i = iz * nx + ix; return ix >= 0 && iz >= 0 && ix < nx && iz < nz && inside(i) ? hy[i] : null; } };
}
function makeBedMesh() {
  const g = truck.bed;
  bedGeo = new THREE.BufferGeometry();
  const idx = [];
  for (let z = 0; z < g.nz - 1; z++) for (let x = 0; x < g.nx - 1; x++) {
    const a = g.idx(x, z), b = a + 1, c = a + g.nx, d = c + 1;
    if (g.solid[a] || g.solid[b] || g.solid[c] || g.solid[d]) continue;
    idx.push(a, c, b, b, c, d);
  }
  const uv = new Float32Array(g.n * 2);
  for (let i = 0; i < g.n; i++) { uv[2 * i] = g.wx(i % g.nx) / 1.9; uv[2 * i + 1] = g.wz((i / g.nx) | 0) / 1.9; }
  bedGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(g.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  bedGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  bedGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  bedGeo.setIndex(idx);
  bedMesh = new THREE.Mesh(bedGeo, new THREE.MeshStandardMaterial({ vertexColors: true, map: GRAIN, roughness: 1 }));
  bedMesh.castShadow = bedMesh.receiveShadow = true; bedMesh.frustumCulled = false;
  T.rear.add(bedMesh);
  g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 };
}
function updateBed() {
  const g = truck.bed, r = g.dirty;
  if (!bedGeo || r.x0 > r.x1) return;
  const P = bedGeo.getAttribute('position').array, C = bedGeo.getAttribute('color').array;
  for (let i = 0; i < g.n; i++) {
    const L = g.loose[i], has = L > 0.004;
    P[3 * i] = g.wx(i % g.nx); P[3 * i + 1] = has ? g.bank[i] + L : g.bank[i] - 0.06; P[3 * i + 2] = g.wz((i / g.nx) | 0);
    const f = L > 0 ? g.ltop[i] / L : 0, v = 0.88 + 0.24 * vHash[i % vHash.length];
    C[3 * i] = (TILL_LOOSE.r + (TOP_LOOSE.r - TILL_LOOSE.r) * f) * v; C[3 * i + 1] = (TILL_LOOSE.g + (TOP_LOOSE.g - TILL_LOOSE.g) * f) * v; C[3 * i + 2] = (TILL_LOOSE.b + (TOP_LOOSE.b - TILL_LOOSE.b) * f) * v;
  }
  bedGeo.getAttribute('position').needsUpdate = true; bedGeo.getAttribute('color').needsUpdate = true; bedGeo.computeVertexNormals();
  g.dirty = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
}
function aimAll(list) {
  for (const a of list) {
    a.obj.parent.worldToLocal(a.target.getWorldPosition(_v));
    const ang = a.axis === 'y' ? Math.atan2(-_v.z, _v.x) : Math.atan2(_v.y, _v.x);
    a.obj.quaternion.copy(_qa.setFromAxisAngle(a.axis === 'y' ? Y : Z, ang - a.a0)).multiply(a.q0);
    if (a.stretch) a.obj.scale.z = a.s0.z * (a.axis === 'y' ? Math.hypot(_v.x, _v.z) : Math.hypot(_v.x, _v.y)) / a.d0;
  }
}
function driveTruck() {
  if (!truck) return;
  T.root.visible = truck.visible;
  T.root.position.set(truck.F[0], truck.y, truck.F[1]); T.root.rotation.set(0, truck.hf, 0);
  T.rear.rotation.set(0, -truck.gamma, 0);
  T.rear.position.y = rear0Y - 0.07 * Math.min(1, truck.loadKg() / truck.p.payload);   // springs squat under the load
  for (const w of wheels) w.obj.quaternion.copy(w.q0).multiply(_qa.setFromAxisAngle(Z, -truck.odo / w.r));
  T.root.updateMatrixWorld(true);
  aimAll(truckAimers);
  updateBed();
}
function doHonk() { sounds.horn(); honkFlash = 0.7; if (truck) truck.honk(); }
const TRUCK_SAYS = { waiting: 'waiting: honk (H) to call it in', coming: 'coming around', backing: 'backing up: honk to stop it!', stopping: 'stopping',
  leaving: 'heading out with the load', away: 'at the dump', returning: 'coming back empty' };

async function loadModels() {
  let files = { excavator: 'excavator_v0.glb', rocktruck: 'rocktruck_v0.glb', rig: null };
  try { const r = await fetch('./assets/LATEST.json', { cache: 'no-store' }); if (r.ok) files = await r.json(); } catch (e) { /* stand-in models */ }
  const rigJson = files.rig ? await (await fetch(`./assets/${files.rig}`)).json() : null;
  const [exG, trG] = await Promise.all([loadGlb(`./assets/${files.excavator}`), loadGlb(`./assets/${files.rocktruck}`)]);
  ex = new Excavator(rigFromGltf(exG.parser.json, rigJson));
  M.root = exG.scene; M.house = M.root.getObjectByName('EX_HousePivot'); M.boom = M.root.getObjectByName('EX_BoomPivot');
  M.stick = M.root.getObjectByName('EX_StickPivot'); M.bucket = M.root.getObjectByName('EX_BucketPivot'); M.link = M.root.getObjectByName('EX_link_pin');
  M.root.traverse((m) => { if (m.isMesh && /glass/i.test(m.material.name) && !/mirror/i.test(m.material.name)) { m.material = m.material.clone(); m.material.transparent = true; m.material.opacity = 0.32; m.material.depthWrite = false; m.material.roughness = 0.05; m.material.metalness = 0.6; m.castShadow = false; } });
  M.bucket.traverse((m) => { if (m.isMesh && /steel_dark/.test(m.material.name)) { m.material = m.material.clone(); m.material.color.set(0x2e2c29); m.material.metalness = 0.35; m.material.roughness = 0.6; } });
  aimers = setupAimers(M.root, rigJson, !rigJson);
  shadowAll(M.root); scene.add(M.root);
  // cab eye: middle of the cab parts, seated height
  const box = new THREE.Box3(); let any = false;
  M.root.updateMatrixWorld(true);
  M.house.traverse((o) => { if (o.isMesh && /cab/i.test(o.name)) { box.expandByObject(o); any = true; } });
  if (any) { const c = box.getCenter(new THREE.Vector3()); cabEye.set(c.x - 0.1, box.min.y + 1.3, c.z); M.house.worldToLocal(cabEye); }
  // track sprockets, idlers and rollers turn with each track
  M.root.traverse((o) => { const m = /^EX_(Sprocket|Idler|Roller|Carrier)Pivot_(L|R)/.exec(o.name); if (m) spinners.push({ obj: o, side: m[2] === 'L' ? 0 : 1, r: radiusOf(o), q0: o.quaternion.clone() }); });
  // the truck: frames, wheels, steering cylinders and its box
  T.root = trG.scene.getObjectByName('TR_Root') || trG.scene; T.front = T.root.getObjectByName('TR_Front') || T.root;
  T.rear = T.root.getObjectByName('TR_RearPivot'); T.body = T.root.getObjectByName('TR_BodyHinge');
  T.root.position.set(0, 0, 0); T.root.rotation.set(0, 0, 0); T.root.updateMatrixWorld(true);
  wheels = wheelPivots(T.root); T.root.updateMatrixWorld(true);
  truckAimers = setupAimers(T.root, rigJson, !rigJson);
  rear0Y = T.rear.position.y;
  const rw = T.rear.getWorldPosition(new THREE.Vector3()), rearX = [];
  for (const w of wheels) { let p = w.obj.parent, onRear = false; while (p) { if (p === T.rear) onRear = true; p = p.parent; } if (onRear) rearX.push(T.rear.worldToLocal(w.obj.getWorldPosition(new THREE.Vector3())).x); }
  const spec = { pivotY: rw.y, Lf: -rw.x };
  if (rearX.length) spec.Lr = -rearX.reduce((a, b) => a + b, 0) / rearX.length;
  const bed = bedFromModel();
  if (bed) spec.tail = bed.tail;
  shadowAll(trG.scene); scene.add(trG.scene);
  ex.pos = [MACHINE_AT[0], 0, MACHINE_AT[1]];
  truck = new Truck(ex, { ground: groundAt, bed: bed || undefined, spec });
  beds = [{ grid: truck.bed, toLocal: (x, y, z) => truck.toLocal(x, y, z) }];
  makeBedMesh();
  M.bedMeasured = !!bed;
  M.files = files;
  resetMachine();
}

function groundUnderTracks() {
  const h = ex.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
  let top = -1e9;
  for (const lx of [-1.9, -0.6, 0.6, 1.9]) for (const lz of [-1.2, 1.2]) top = Math.max(top, grid.heightAt(ex.pos[0] + lx * c + lz * s, ex.pos[2] - lx * s + lz * c));
  return top;
}
let autoOn = true;
function resetMachine() {
  ex.pos = [MACHINE_AT[0], 0, MACHINE_AT[1]]; ex.heading = 0; ex.pos[1] = groundUnderTracks();
  ex.q = { swing: 30, boom: 30, stick: 90, bucket: 100 }; ex.swingRate = 0; ex.trackV = [0, 0];
  bucket.fill = 0; bucket.fillTop = 0; bucket.Pprev = null; bucket.vPrev = null; bucket.aSmooth = [0, 0, 0];
  if (truck) truck.reset();
  op = new AutoOperator(ex, grid, bucket, { truck, dump: { heading: DUMP_HEADING, r: 5.8, height: 3.3 } });
  op.onHonk = doHonk;
  op.on = autoOn; prevLip = null;
  const p = ex.bucketPose(); bucket.P = p.P; bucket.yaw = p.yaw; bucket.curl = p.curl; bucket.updateHold();
}
function setAuto(on) {
  autoOn = on; if (op) { op.on = on; if (on) { op.seg = -1; op.segT = 0; } }
  const b = document.getElementById('bAuto'); b.textContent = `Auto dig: ${on ? 'on' : 'off'}`; b.classList.toggle('off', !on);
}
function reset() { shapeGround(); shapeYard(); clods.n = 0; testDirt = 0; resetMachine(); }
document.getElementById('bAuto').onclick = () => setAuto(!autoOn);
document.getElementById('bReset').onclick = () => reset();

// ------------------------------------------------------------------ simulation step
function simStep(dt) {
  if (!ex) return;
  const mine = input.update(dt);
  if (autoOn && input.active()) setAuto(false);          // grab the sticks and you're driving
  const lv = autoOn ? op.step(dt) : mine;
  ex.step(dt, lv, Math.max(0.06, Math.min(1, 1 - bucket.forceSmooth / ex.Fmax)));
  if (Math.abs(ex.trackV[0]) + Math.abs(ex.trackV[1]) > 1e-3) {
    ex.pos[0] = Math.max(-HALF + 3, Math.min(HALF - 3, ex.pos[0])); ex.pos[2] = Math.max(-HALF + 3, Math.min(HALF - 3, ex.pos[2]));
    ex.pos[1] += (groundUnderTracks() - ex.pos[1]) * Math.min(1, dt * 8);
  }
  const p = ex.bucketPose(); bucket.P = p.P; bucket.yaw = p.yaw; bucket.curl = p.curl;
  bucketStep(bucket, grid, clods, dt, prevLip);
  prevLip = bucket.lipWorld(bucket.basis());
  if (truck) truck.step(dt, clods);
  clods.step(dt, grounds, truck && truck.visible ? beds : []);
  trackDist[0] += ex.trackV[0] * dt; trackDist[1] += ex.trackV[1] * dt;
  grid.slide(3); yard.slide(3);
  simTime += dt;
  if (((simTime / dt) | 0) % 60 === 0) { grid.dry(0.5); yard.dry(0.5); }
}
function handleEvents() {
  for (const ev of input.events.splice(0)) {
    if (ev === 'Space') setAuto(!autoOn);
    if (ev === 'KeyR') reset();
    if (ev === 'honk') { if (autoOn) setAuto(false); doHonk(); }
    if (ev === 'KeyC') view(cab ? 'overview' : 'cab');
    if (ev === 'togglePattern') { input.pattern = input.pattern === 'ISO' ? 'SAE' : 'ISO'; }
    if (ev === 'KeyC' && input.touch) input.touch.bCab.classList.toggle('off', cab);
    if (input.touch && (ev === 'pattern' || ev === 'togglePattern')) input.touch.labels();
    if (ev === 'mode' || ev === 'pattern' || ev === 'togglePattern') { if (autoOn) setAuto(false); document.getElementById('help').innerHTML = input.help(); }
  }
}

// ------------------------------------------------------------------ on-screen numbers (plain English)
const hudBody = document.getElementById('hudBody');
let pile = null, fps = 60;
function hud() {
  if (!ex) return;
  const tot = grid.totals();
  const inBucket = bucket.fill / SOIL.swell, inAir = clods.looseVol() / SOIL.swell;
  const inTruck = truck ? truck.bed.totals().looseBank + truck.hauled : 0, yt = yard.totals();
  const kept = tot.looseBank + inBucket + inAir + tot.raised + inTruck + yt.looseBank + yt.raised - yt.dug - testDirt;
  const lost = tot.dug > 0.001 ? (tot.dug - kept) / tot.dug * 100 : 0, okLost = Math.abs(lost) < 1;
  const dh = (ex.heading + DUMP_HEADING) * Math.PI / 180;
  pile = measurePile(grid, ex.pos[0] + Math.cos(dh) * 5.8, ex.pos[2] - Math.sin(dh) * 5.8, 3.4);
  const F = bucket.forceSmooth / 1000, Fm = ex.Fmax / 1000, stalled = F >= Fm * 0.94;
  const row = (a, b, cls = '', key = false) => `<div class="row${key ? ' key' : ''}"><span>${a}</span><span class="${cls}">${b}</span></div>`;
  const bar = (f) => `<div class="bar"><i style="width:${Math.min(100, f * 100).toFixed(0)}%"></i></div>`;
  const who = autoOn ? `auto: pass ${op.pass + 1}, ${op.phase}` : input.drive ? 'you: driving the tracks' : `you: digging (${input.pattern} controls)`;
  hudBody.innerHTML =
    row('Operator', who, '', true) +
    row('Bucket load', `${bucket.fill.toFixed(2)} m³ loose · ${(bucket.fill * SOIL.bankDensity / SOIL.swell / 1000).toFixed(2)} t`, '', true) +
    row('Digging force', stalled ? `${Fm.toFixed(0)} kN: stalled, bite too deep` : `${F.toFixed(0)} kN of ${Fm.toFixed(0)}`, stalled ? 'warn' : '') + bar(F / Fm) +
    (truck ? row('Rock truck', truck.state === 'loading' ? `loading: ${(truck.loadKg() / 1000).toFixed(1)} t of ${truck.p.payload / 1000} t${truck.isFull() ? ', heaped full' : ''}, honk to send it` : TRUCK_SAYS[truck.state], truck.state === 'backing' ? 'warn' : '', true) +
      row('Loads hauled away', `${truck.loads}${truck.loads ? ` (${(truck.hauled * SOIL.bankDensity / 1000).toFixed(1)} t)` : ''}${truck.bumps ? ` · bumped ${truck.bumps}x` : ''}`) : '') +
    row('Pump oil in use', `${(ex.flowUse * 100).toFixed(0)}%${ex.flowUse >= 0.999 ? ' (sharing: each moves slower)' : ''}`) + bar(ex.flowUse) +
    row('Last dig-swing-dump cycle', op.lastCycle ? `${op.lastCycle.toFixed(1)} s (real machine 15-22 s)` : '–') +
    row('Dug out of the ground', `${tot.dug.toFixed(2)} m³ as it sat`) +
    row('Same dirt, now loose', `${(kept * SOIL.swell).toFixed(2)} m³ (dug dirt swells 25%)`) +
    row('Dirt lost or made', `${Math.abs(lost).toFixed(3)}% ${okLost ? '✓' : '✗'}`, okLost ? 'ok' : 'warn', true) +
    row('Pile sides', pile ? `${pile.deg.toFixed(1)}° (loose dirt rests near ${SOIL.looseDeg}°)` : '–') +
    (SHOT ? '' : row('Frame rate', `${fps.toFixed(0)} fps`));
}

// ------------------------------------------------------------------ loop
const camT = new THREE.Vector3();
function followCamera() {
  if (cab) { placeCab(); return; }
  if (!follow || !ex) return;
  const b = bucket.P, want = new THREE.Vector3(ex.pos[0] * 0.6 + b[0] * 0.4, ex.pos[1] + 1.2, ex.pos[2] * 0.6 + b[2] * 0.4);
  camT.lerp(want, 0.04);
  const d = camT.clone().sub(controls.target);
  controls.target.add(d); camera.position.add(d);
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
  placeSun(); driveModel(); driveTruck(); drawLoad(); drawClods(); updateGround(); followCamera();
  if (truck && truck.bump) { truck.bump = 0; sounds.bang(); shake = 0.5; }
  const msg = document.getElementById('msg');
  const text = honkFlash > 0 ? 'HONK' : truck && truck.msgT > 0 ? truck.msg : '';
  if (msg.textContent !== text) { msg.textContent = text; msg.style.display = text ? 'block' : 'none'; }
  let saved = null;
  if (shake > 0) { saved = camera.position.clone(); camera.position.x += (Math.random() - 0.5) * 0.3 * shake; camera.position.y += (Math.random() - 0.5) * 0.3 * shake; }
  renderer.render(scene, camera);
  if (saved) camera.position.copy(saved);
}
let acc = 0, last = performance.now(), fpsT = 0, fpsN = 0, lastHud = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dtf = Math.min(0.1, (now - last) / 1000); last = now;
  fpsT += dtf; fpsN++; if (fpsT > 0.5) { fps = fpsN / fpsT; fpsT = 0; fpsN = 0; }
  handleEvents();
  acc += dtf;
  let n = 0;
  while (acc >= DT && n < 10) { simStep(DT); acc -= DT; n++; }
  if (n === 10) acc = 0;
  if (!cab) controls.update();
  shake = Math.max(0, shake - dtf); honkFlash = Math.max(0, honkFlash - dtf);
  if (truck) sounds.update(dtf, truck.visible && truck.reversing, camera.position.distanceTo(T.root.position));
  render();
  if (now - lastHud > 200) { hud(); lastHud = now; }
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// hooks for headless screenshots and number checks
window.sim = {
  ready: false,
  advance(sec) { handleEvents(); const n = Math.round(sec / DT); for (let k = 0; k < n; k++) simStep(DT); render(); hud(); return this.state(); },
  view(name) { view(name); render(); },
  dig(x, z, r, depth) { const c0 = grid.cellX(x - r), c1 = grid.cellX(x + r), d0 = grid.cellZ(z - r), d1 = grid.cellZ(z + r); for (let cz = Math.max(0, d0); cz <= Math.min(N - 1, d1); cz++) for (let cx = Math.max(0, c0); cx <= Math.min(N - 1, c1); cx++) { const i = grid.idx(cx, cz); grid.bank[i] -= depth; grid.touch(cx, cz); } render(); },
  bucketInfo() { return { P: bucket.P, lip: bucket.lipWorld(bucket.basis()), yaw: bucket.yaw, curl: bucket.curl, fill: bucket.fill, phase: op.phase, pass: op.pass }; },
  fov(f) { camera.fov = f; camera.updateProjectionMatrix(); },
  pile(x, z, vol) { testDirt += vol / SOIL.swell; grid.deposit(x, z, vol, 0, 0.5); for (let k = 0; k < 400; k++) grid.slide(3); render(); },
  look(px, py, pz, tx, ty, tz) { setCab(false); follow = false; camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); controls.update(); render(); },
  debug() { return { stick: ex.q.stick, boom: ex.q.boom, swing: ex.q.swing, x: ex.pos[0], z: ex.pos[2], heading: ex.heading, fps }; },
  // drop loose dirt (m3) as falling clods over a spot, like a pour: proves clods land on whichever ground they are over
  pour(x, z, vol, h = 3, R = 0.35, n = 1500) {   // a falling stream: clods strung out over 5 m of height, so they land one after another
    const top = groundAt(x, z) + h; testDirt += vol / SOIL.swell;
    for (let k = 0; k < n; k++) { const a = rand() * 6.283, r = R * Math.sqrt(rand()); clods.spawn(x + r * Math.cos(a), top + rand() * 5, z + r * Math.sin(a), (rand() - 0.5) * 0.3, -2 - rand(), (rand() - 0.5) * 0.3, vol / n, 0); }
  },
  yardInfo(x, z, R = 4) {
    const t = yard.totals();
    return { looseM3: t.looseBank * SOIL.swell, raised: t.raised, dug: t.dug, pile: measurePile(yard, x, z, R), padLooseM3: grid.totals().looseBank * SOIL.swell, inAirM3: clods.looseVol() };
  },
  groundAt(x, z) { return groundAt(x, z); },
  state() {
    const tot = grid.totals();
    return { t: simTime, pass: op.pass, phase: op.phase, fill: bucket.fill, cap: bucket.cap, dug: tot.dug, loose: tot.looseBank,
      clods: clods.n, force: bucket.forceSmooth, pile: pile && pile.deg, log: op.log, lastCycle: op.lastCycle, flow: ex.flowUse, files: M.files,
      truck: truck && { state: truck.state, loadT: truck.loadKg() / 1000, loads: truck.loads, bumps: truck.bumps, boxDist: truck.boxDistance(), bedMeasured: M.bedMeasured } };
  },
  honk() { doHonk(); 
  },
};

document.getElementById('help').innerHTML = input.help();
document.querySelector('#hud h1').textContent = 'Dirt test: excavator';
view(Q.get('view') || 'overview');
loadModels().catch((e) => { console.error('models failed to load', e); if (window.__showErr) window.__showErr(`Could not load the machine models: ${e && e.message ? e.message : e}`); }).then(() => {
  if (!ex) return;
  document.getElementById('loading').remove();
  camT.copy(controls.target);
  updateGround(); hud();
  window.sim.ready = true;
  if (!SHOT) requestAnimationFrame(frame); else render();
});
