// What stands round the dirt yard: a real sky (a free photo, Poly Haven, CC0) that also lights the steel, a line of spruce and
// poplar on the horizon, grass past the stakes, and the stakes themselves. None of it touches the dirt.
import * as THREE from 'three';

// the same noise as the ground's shader (groundlook.js), so the tufts stand where the shader draws grass
const fr = (x) => x - Math.floor(x), h31 = (x, y, z) => { x = fr(x * 0.1031); y = fr(y * 0.1031); z = fr(z * 0.1031); const d = x * (z + 31.32) + y * (y + 31.32) + z * (x + 31.32); x += d; y += d; z += d; return fr((x + y) * z); };
const mixf = (a, b, t) => a + (b - a) * t, sm = (t) => t * t * (3 - 2 * t);
function vn(x, y, z) { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = sm(x - i), v = sm(y - j), w = sm(z - k), h = (a, b, c) => h31(i + a, j + b, k + c); return mixf(mixf(mixf(h(0, 0, 0), h(1, 0, 0), u), mixf(h(0, 1, 0), h(1, 1, 0), u), v), mixf(mixf(h(0, 0, 1), h(1, 0, 1), u), mixf(h(0, 1, 1), h(1, 1, 1), u), v), w); }
// how far into the grass a place is (m): the bare pad ends in a ragged line past the stakes. GLSL and here, word for word
export const GRASS = (half) => `(max(abs(vW.x), abs(vW.z)) - ${(half + 3).toFixed(2)} + 5.0 * (vn(vec3(vW.x, 0.0, vW.z) * 0.23) - 0.5) + 1.6 * (vn(vec3(vW.x, 0.0, vW.z) * 1.1) - 0.5))`;
const grass = (half, x, z) => Math.max(Math.abs(x), Math.abs(z)) - (half + 3) + 5 * (vn(x * 0.23, 0, z * 0.23) - 0.5) + 1.6 * (vn(x * 1.1, 0, z * 1.1) - 0.5);
const rand = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

const HAZE = 0xbac4d0;   // the sky just over the horizon, and what far things fade into

// a strip of trees as a picture: spruces like saw teeth, poplars like clouds, on a low rise
function treePicture(snowy) {
  const W = 4096, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), rnd = rand(snowy ? 9 : 4), rise = (x) => 26 + 9 * Math.sin(x / W * 6.2832 * 3) + 6 * Math.sin(x / W * 6.2832 * 7 + 1);
  const tone = (h, s, l) => `hsl(${h} ${s}% ${l}%)`, both = (x, f) => { for (const o of [-W, 0, W]) if (x + o > -90 && x + o < W + 90) f(x + o); };
  for (let row = 0; row < 3; row++) for (let i = 0; i < 330; i++) {
    const x0 = rnd() * W, thick = 0.55 + 0.45 * Math.sin(x0 / W * 6.2832 * 5 + 2) + 0.3 * Math.sin(x0 / W * 6.2832 * 11), r1 = rnd(), r2 = rnd(), r3 = rnd(); if (r1 > 0.35 + 0.6 * thick) continue;
    const base = H - rise(x0) + 6, dark = row * 2.2, seed = Math.floor(rnd() * 1e6) + 1;
    if (r2 < 0.68) both(x0, (x) => {   // a spruce
      const r = rand(seed), h = 70 + 100 * r3, w = h * (0.15 + 0.06 * r()); g.fillStyle = tone(112 + 30 * r(), 16 + 10 * r(), (snowy ? 30 : 19) + 5 * r() - dark); g.beginPath(); g.moveTo(x, base - h); const n = 9 + Math.floor(h / 14); for (let k = 1; k <= n; k++) { const y = base - h + h * k / n, q = w * k / n * (0.8 + 0.4 * r()); g.lineTo(x + q, y); g.lineTo(x + q * 0.55, y - 1); } for (let k = n; k >= 1; k--) { const y = base - h + h * k / n, q = w * k / n * (0.8 + 0.4 * r()); g.lineTo(x - q * 0.55, y - 1); g.lineTo(x - q, y); } g.closePath(); g.fill(); });
    else both(x0, (x) => {   // a poplar
      const r = rand(seed), h = 60 + 70 * r3; g.fillStyle = tone(snowy ? 30 : 78 + 25 * r(), snowy ? 8 : 24 + 10 * r(), (snowy ? 42 : 28) + 7 * r() - dark); g.fillRect(x - 1.5, base - h * 0.6, 3, h * 0.6); const l0 = (snowy ? 40 : 22) - dark; for (let k = 0; k < 150; k++) { const t = r(), y = base - h * (0.28 + 0.72 * t), q = h * 0.2 * Math.sin(Math.PI * (0.14 + 0.8 * t)); g.fillStyle = tone(snowy ? 30 : 84 + 14 * r(), snowy ? 8 : 24, l0 + 8 * t + 6 * r()); g.beginPath(); g.ellipse(x + (r() + r() - 1) * 1.5 * q, y, 2 + 4 * r(), 1.5 + 3 * r(), 0, 0, 6.3); g.fill(); } });
  }
  g.fillStyle = snowy ? '#c9d2da' : '#5c6138'; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 16) g.lineTo(x, H - rise(x)); g.lineTo(W, H); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// one tuft of grass: a few bent blades from one foot, all facing the light the way the ground does
function tuft() {
  const r = rand(21), pos = [], nor = [], sh = []; for (let i = 0; i < 9; i++) { const a = r() * 6.283, o = 0.05 * r(), h = 0.12 + 0.2 * r(), lean = 0.04 + 0.12 * r(), w = 0.006 + 0.005 * r(), c = Math.cos(a), s = Math.sin(a), x = o * Math.cos(a * 3), z = o * Math.sin(a * 3), p = (u, l, k) => { pos.push(x + c * l - s * u, k, z + s * l + c * u); nor.push(0.25 * c, 1, 0.25 * s); sh.push(0.62 + 0.5 * k / 0.3); };
    p(-w, 0, 0); p(w, 0, 0); p(w * 0.7, lean * 0.4, h * 0.6); p(-w, 0, 0); p(w * 0.7, lean * 0.4, h * 0.6); p(-w * 0.7, lean * 0.4, h * 0.6); p(-w * 0.7, lean * 0.4, h * 0.6); p(w * 0.7, lean * 0.4, h * 0.6); p(0, lean, h); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(sh.flatMap((v) => [v, v, v]), 3)); return g;
}

// half: how far the yard reaches from its middle (m). fine: a fast graphics chip. Returns { near(x, z, M) } to call before each picture
export async function yardScene(scene, ren, { half, sun, fine = true, snowy = false }) {
  scene.background = new THREE.Color(HAZE); scene.fog = new THREE.Fog(HAZE, 50, 235);
  const pic = await new THREE.TextureLoader().loadAsync('files/sky.jpg').catch(() => null);
  if (pic) {
    pic.colorSpace = THREE.NoColorSpace; pic.wrapS = THREE.RepeatWrapping; pic.generateMipmaps = false; pic.minFilter = THREE.LinearFilter;
    // the photo is turned so that its sun stands where ours does (its sun is 0.5947 of the way round)
    const turn = 0.5947 - Math.atan2(sun.z, sun.x) / (2 * Math.PI), dome = (light) => new THREE.Mesh(new THREE.SphereGeometry(light ? 10 : 400, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: !light, uniforms: { t: { value: pic }, turn: { value: turn }, haze: { value: new THREE.Color(HAZE).convertLinearToSRGB() } },
      vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D t; uniform float turn; uniform vec3 haze; varying vec3 d; void main() { vec3 n = normalize(d); float e = asin(clamp(n.y, -1.0, 1.0)) / 1.5708; vec3 c = texture2D(t, vec2(atan(n.z, n.x) / 6.2831853 + turn, clamp(e, 0.002, 0.998))).rgb; c = mix(haze, c, smoothstep(0.0, 0.11, e)); ${light ? 'c = pow(c, vec3(2.2)) * 1.25; if (n.y < 0.0) c = mix(c, vec3(0.20, 0.175, 0.145), smoothstep(0.0, 0.12, -n.y)); gl_FragColor = vec4(c, 1.0);' : 'gl_FragColor = vec4(c, 1.0);'} }` }));
    const sky = dome(false); sky.frustumCulled = false; sky.renderOrder = -10; sky.onBeforeRender = (r, s, cam) => { sky.position.setFromMatrixPosition(cam.matrixWorld); sky.updateMatrixWorld(); sky.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, sky.matrixWorld); }; scene.add(sky);
    const box = new THREE.Scene(); box.add(dome(true)); const pm = new THREE.PMREMGenerator(ren); scene.environment = pm.fromScene(box, 0.01).texture; pm.dispose();
  }
  const trees = new THREE.Mesh(new THREE.CylinderGeometry(150, 150, 17, 96, 1, true), new THREE.MeshBasicMaterial({ map: treePicture(snowy), side: THREE.BackSide, alphaTest: 0.35 })); trees.material.map.repeat.set(2, 1); trees.position.y = 8.0; scene.add(trees);

  if (!snowy) {   // tufts, thick near the pad's ragged edge, thinner farther off
    const n = fine ? 16000 : 5000, r = rand(5), m = new THREE.InstancedMesh(tuft(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), n), o = new THREE.Object3D(), c = new THREE.Color(), dry = new THREE.Color(0xb9ad74), green = new THREE.Color(0x7d8a48); let k = 0;
    for (let i = 0; i < 40 * n && k < n; i++) { const a = r() * 6.2832, d = half + 2 + 34 * r() ** 1.7, x = d * Math.cos(a) * 1.25, z = d * Math.sin(a) * 1.25, q = grass(half, x, z); if (q < 0.5 || r() > 0.35 + 0.65 * Math.min(1, q / 3)) continue; o.position.set(x, -0.01, z); o.rotation.set(0, r() * 6.28, 0); o.scale.setScalar(0.6 + 0.8 * r() ** 2 + 0.012 * d); o.updateMatrix(); m.setMatrixAt(k, o.matrix); m.setColorAt(k, c.copy(green).lerp(dry, Math.min(1, 0.15 + 0.9 * vn(x * 0.5, 2, z * 0.5) * (0.6 + 0.8 * r())))); k++; }
    m.count = k; m.frustumCulled = false; scene.add(m);
  }

  // stakes round the part that can be dug. One that dirt or the machine reaches is knocked over, until the yard is fresh again
  const e = half, post = new THREE.MeshStandardMaterial({ color: 0xc9a36b, roughness: 0.9 }), flag = new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.8 }), gp = new THREE.BoxGeometry(0.05, 0.9, 0.05), gf = new THREE.BoxGeometry(0.055, 0.22, 0.055), stakes = [];
  for (let i = 0; i < 4; i++) for (const [x, z] of [[-e + i * e / 2, -e], [e, -e + i * e / 2], [e - i * e / 2, e], [-e, e - i * e / 2]]) { const s = new THREE.Group(), a = new THREE.Mesh(gp, post), b = new THREE.Mesh(gf, flag); a.position.y = 0.4; b.position.y = 0.8; a.castShadow = b.castShadow = true; s.add(a, b); s.position.set(x, 0, z); scene.add(s); stakes.push(s); }
  return {
    trees, stakes, fresh() { for (const s of stakes) s.visible = true; },
    // top(x, z): how high dirt lies or rolls there. at: the machine { x, z, h }, reach [back, front, side]
    near(top, at, reach) { const c = Math.cos(at.h), s = Math.sin(at.h); for (const k of stakes) { if (!k.visible) continue; const X = k.position.x - at.x, Z = k.position.z - at.z, a = X * c - Z * s, b = X * s + Z * c; if ((a > reach[0] && a < reach[1] && Math.abs(b) < reach[2]) || top(k.position.x, k.position.z) > 0.12) k.visible = false; } },
  };
}
