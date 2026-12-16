// Exhaust smoke: puffs from the excavator's stack (EX_exhaust) and the truck's tailpipe (TR_exhaust). How much comes out
// follows how hard the engine works; how dark it is follows its black smoke (js/engine.js soot).
// How real exhaust behaves, and what this copies:
//  - it leaves the stack as a fast narrow jet that slows within a fraction of a second as it pulls air in and widens;
//    the hot gas then floats up a little and the breeze bends it over (the breeze is stronger a few metres up, and gusts);
//  - black smoke is darkest right at the stack and thins as it spreads: the same soot over a bigger area lets more light
//    through (each puff's thickness falls with its area), so a plume fades out downwind instead of growing into a fog;
//  - a clean diesel shows next to nothing: a faint blue-grey haze;
//  - puffs are lumpy (cauliflower edges), lit on top and shaded underneath, and each drifts its own way.
// One set of points shared by both exhausts, drawn with four lumpy puff pictures.
const WIND = [1.5, 0, 0.75];   // m/s: a light breeze (about 6 km/h)

// four lumpy puff pictures in one 2 x 2 sheet: a cluster of soft round lumps with fine noise inside, so each puff has
// ragged edges and texture. Alpha = how thick the smoke is there; red = its light and shade, worked out here once
// (light from above: thick here and thin just above = a lit top; thin here and thick above = an underside in shadow),
// so drawing reads the picture once per pixel
function puffSheet(THREE) {
  const C = 128, S = 2 * C, D = new Uint8Array(S * S * 4), dens = new Float32Array(C * C);
  let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const H = new Float32Array(64 * 64); for (let i = 0; i < H.length; i++) H[i] = rnd();
  const vn = (x, y) => {   // smooth value noise
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const h = (i, j) => H[(j & 63) * 64 + (i & 63)];
    return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
  };
  const fbm = (x, y) => (0.5 * vn(x, y) + 0.25 * vn(2 * x + 17, 2 * y + 5) + 0.125 * vn(4 * x + 3, 4 * y + 31) + 0.0625 * vn(8 * x + 41, 8 * y + 11)) / 0.9375;
  const Z = 0.8, UP = 9;   // Z: the lumps fill the square (less wasted drawing); UP: pixels to look above for the light
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * C, oy = (cell >> 1) * C;
    const lumps = [[0.5, 0.5, 0.25]];
    for (let k = 0; k < 9; k++) { const a = rnd() * 6.283, r = 0.07 + 0.11 * rnd(); lumps.push([0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, 0.09 + 0.1 * rnd()]); }
    const nx = rnd() * 40, ny = rnd() * 40;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {   // row 0 is the top of the puff on screen
      const u = 0.5 + ((x + 0.5) / C - 0.5) * Z, v = 0.5 + ((y + 0.5) / C - 0.5) * Z;
      let d = 0; for (const [cx, cy, r] of lumps) { const q = Math.hypot(u - cx, v - cy) / r; if (q < 1) d += (1 - q * q) * (1 - q * q); }
      d = Math.min(1, d) * (0.4 + 0.8 * fbm(u * 7 + nx, v * 7 + ny));   // fine texture inside
      d = Math.max(0, Math.min(1, (d - 0.05) * 1.3));
      const e = Math.hypot(u - 0.5, v - 0.5) / Z; if (e > 0.48) d = 0; else if (e > 0.43) d *= (0.48 - e) / 0.05;   // nothing at the cell's edge
      dens[y * C + x] = d;
    }
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const d = dens[y * C + x], up = y >= UP ? dens[(y - UP) * C + x] : 0;
      const lit = Math.max(0.2, Math.min(1.25, 0.6 + 2.4 * (d - up) - 0.5 * ((y + 0.5) / C - 0.5)));
      const o = 4 * ((oy + y) * S + ox + x); D[o] = Math.round(255 * lit / 1.25); D[o + 1] = D[o + 2] = 255; D[o + 3] = Math.round(255 * d);
    }
  }
  const t = new THREE.DataTexture(D, S, S, THREE.RGBAFormat);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

export function makeSmoke(THREE, scene, renderer, camera, { max = 420 } = {}) {
  const pos = new Float32Array(max * 3), size = new Float32Array(max), alpha = new Float32Array(max), shade = new Float32Array(max), flip = new Float32Array(max).fill(1);
  const P = Array.from({ length: max }, () => ({ age: 1, life: 0, v: [0, 0, 0], w: [0, 0, 0], y0: 0, s0: 0, jet: 0, g: 1, tau: 0, k0: 0, keep: 1 }));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aShade', new THREE.BufferAttribute(shade, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aFlip', new THREE.BufferAttribute(flip, 1).setUsage(THREE.DynamicDrawUsage));
  const gl = renderer.getContext();
  const maxPx = Math.min(1024, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 256);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTex: { value: null }, uScale: { value: 500 }, uMax: { value: maxPx } }]),
    vertexShader: `
      attribute float aSize; attribute float aAlpha; attribute float aShade; attribute float aFlip;
      uniform float uScale; uniform float uMax;
      varying float vAlpha; varying float vShade; varying float vFlip; varying vec2 vCell;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float px = aSize * uScale / max(0.1, -mvPosition.z);
        gl_PointSize = aAlpha > 0.0 ? clamp(px, 1.0, uMax) : 0.0;   // spent puffs are not drawn at all
        vAlpha = aAlpha; vShade = aShade; vFlip = aFlip;
        int k = gl_VertexID % 4; vCell = vec2(float(k % 2), float(k / 2)) * 0.5;   // which of the four puff pictures
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D uTex;
      varying float vAlpha; varying float vShade; varying float vFlip; varying vec2 vCell;
      #include <fog_pars_fragment>
      void main() {
        vec2 q = vec2(0.5 + (gl_PointCoord.x - 0.5) * vFlip, gl_PointCoord.y);   // some puffs drawn mirrored, for variety
        vec4 tx = texture2D(uTex, vCell + q * 0.5);
        float a = tx.a * vAlpha;
        if (a < 0.008) discard;
        vec3 tint = mix(vec3(1.0, 0.92, 0.84), vec3(0.93, 0.97, 1.05), smoothstep(0.03, 0.18, vShade));   // soot brown-black, haze blue-grey
        gl_FragColor = vec4(vShade * tint * (0.5 + 0.75 * tx.r), a);   // tx.r: lit top, shaded underside (see puffSheet)
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, fog: true,
  });
  mat.uniforms.uTex.value = puffSheet(THREE);
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.renderOrder = 5; points.name = 'exhaust smoke';
  // a puff's size on screen: from the camera it is drawn with, every picture (paused, cab view, a resized window)
  points.onBeforeRender = (r, sc, cam) => { mat.uniforms.uScale.value = r.getDrawingBufferSize(_px).y / (2 * Math.tan((cam.fov || 50) * Math.PI / 360)); };
  scene.add(points);

  let next = 0, clock = 0;
  const carry = new Map();   // per exhaust: the part-puff left over from the last step
  const _v = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _px = new THREE.Vector2();
  const smoke = {
    points, live: 0,
    // one exhaust for dt seconds: node = the outlet (its +y points out of the stack), effort and soot from js/engine.js
    emit(node, dt, effort, soot) {
      if (!node || dt <= 0) return;
      node.getWorldPosition(_v); node.getWorldQuaternion(_q); _u.set(0, 1, 0).applyQuaternion(_q);
      // puffs a second: more gas the harder it works, a thicker run while it smokes black (a clean diesel's faint haze
      // needs only a few: each puff costs drawing)
      const rate = (8 + 30 * effort) * Math.min(1, 0.25 + 4 * soot);
      let n = (carry.get(node) || 0) + rate * dt;
      for (; n >= 1; n--) {
        let i = next; for (let k = 0; k < max && P[i].age < P[i].life; k++) i = (i + 1) % max;   // a free slot if there is one (else the oldest)
        next = (i + 1) % max; const p = P[i];
        // out of the stack at 3 to 6 m/s: the puffs leave about 0.1 to 0.15 m apart, closer than a newborn puff is wide,
        // so the jet reads as one dark column, not a string of beads
        const up = (2.5 + 3.5 * effort) * (0.85 + 0.3 * Math.random()), j = () => (Math.random() - 0.5) * 0.6;
        p.v[0] = _u.x * up + j(); p.v[1] = _u.y * up; p.v[2] = _u.z * up + j();
        // spread the step's puffs along the outflow; step() moves every puff on by one step before it is drawn, so start
        // each one step back: the first drawn sits between the outlet and one step out (no gap above the stack)
        const f = Math.random() * dt - dt;
        pos[3 * i] = _v.x + p.v[0] * f; pos[3 * i + 1] = _v.y + p.v[1] * f; pos[3 * i + 2] = _v.z + p.v[2] * f;
        p.y0 = _v.y; p.age = f; p.life = 2.5 + 3 * soot + Math.random() * 0.8;
        p.g = 0.75 + 0.5 * Math.random();                    // no two puffs alike
        p.w[0] = (Math.random() - 0.5) * 1.2; p.w[1] = (Math.random() - 0.4) * 0.5; p.w[2] = (Math.random() - 0.5) * 1.2;   // each tumbles its own way
        p.s0 = 0.22 + 0.06 * effort;                         // the size of the jet at the outlet
        p.jet = (0.45 + 0.35 * effort) * p.g;                // how much the jet widens as it slows
        // how thick the smoke is at the outlet (optical depth): black soot is opaque there, a clean diesel barely shows
        p.tau = (0.05 + 0.05 * effort + 9 * Math.pow(soot, 1.4)) * (1.5 - p.g) * (1 + 1.2 * soot);   // black: the same soot in fewer, thicker puffs
        p.k0 = 0.2 - 0.185 * Math.min(1, 1.6 * soot);        // the smoke's own colour: blue-grey haze to near black
        flip[i] = Math.random() < 0.5 ? -1 : 1;
        p.keep = 0.2 + 0.65 * Math.random();                 // when it hands its share to the others (see step)
      }
      carry.set(node, n);
    },
    // move and fade every puff (dt: game seconds; 0 while paused)
    step(dt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;   // paused, or a bad step: nothing moves (a NaN would spoil the breeze for good)
      dt = Math.min(dt, 0.1);
      clock += dt;
      // the breeze gusts and swings a little
      const gust = 1 + 0.3 * Math.sin(0.37 * clock) + 0.15 * Math.sin(1.13 * clock + 2), sw = 0.2 * Math.sin(0.21 * clock);
      const wx = (WIND[0] * Math.cos(sw) - WIND[2] * Math.sin(sw)) * gust, wz = (WIND[0] * Math.sin(sw) + WIND[2] * Math.cos(sw)) * gust;
      let live = 0;
      for (let i = 0; i < max; i++) {
        const p = P[i];
        if (p.age >= p.life) { alpha[i] = 0; size[i] = 0; continue; }
        p.age += dt; live++;
        const t = Math.max(0, Math.min(1, p.age / p.life));
        // the jet slows fast as it pulls air in, then the puff drifts: the breeze is stronger higher up
        const drag = Math.min(1, (1.6 + 8 * Math.exp(-Math.max(0, p.age) / 0.25)) * dt);
        const shear = Math.min(1.5, 0.5 + 0.3 * Math.max(0, pos[3 * i + 1] - p.y0));
        const lift = 0.7 * (1 - t) * (1 - t), eddy = 0.3 + t;   // hot gas floats up, less as it cools; eddies grow
        p.v[0] += (wx * shear + p.w[0] * eddy - p.v[0]) * drag;
        p.v[1] += (lift + p.w[1] * eddy - p.v[1]) * drag;
        p.v[2] += (wz * shear + p.w[2] * eddy - p.v[2]) * drag;
        pos[3 * i] += p.v[0] * dt; pos[3 * i + 1] += p.v[1] * dt; pos[3 * i + 2] += p.v[2] * dt;
        // it widens fast as a jet, then slowly as eddies mix it in
        const a = Math.max(0, p.age), s = p.s0 + p.jet * (1 - Math.exp(-a / 0.3)) + 0.9 * p.g * Math.sqrt(a);
        size[i] = s * 0.8;   // the drawn square: the picture's lumps fill it (see puffSheet)
        // the same soot over a bigger area: thinner (optical depth falls with the area, a little slower for overlap)
        const tau = p.tau * Math.pow(p.s0 / s, 1.6);
        // big old puffs cost the most to draw: past a fifth of their life most of them retire one by one, and the rest
        // carry their share (same total soot, fewer and lumpier puffs: about half the drawing)
        // (a retiring puff fades over a twentieth of its life, so none blinks out)
        if (t >= p.keep) { p.age = p.life; alpha[i] = 0; size[i] = 0; continue; }
        const share = t > 0.2 ? Math.min(3, 1 / Math.max(0.01, 1 - (t - 0.2) / 0.65)) : 1, going = Math.min(1, (p.keep - t) / 0.05);
        alpha[i] = (1 - Math.exp(-tau * share)) * Math.min(1, (1 - t) / 0.25) * going;
        if (alpha[i] < 0.006) { alpha[i] = 0; if (t > 0.25) p.age = p.life; }   // too thin to see: spent (not drawn, slot free)
        shade[i] = p.k0 + (0.2 - p.k0) * t * 0.65;   // spreading soot reads greyer
      }
      smoke.live = live;
      for (const k of ['position', 'aSize', 'aAlpha', 'aShade', 'aFlip']) geo.getAttribute(k).needsUpdate = true;
    },
    clear() { for (const p of P) p.age = p.life = 1; alpha.fill(0); size.fill(0); geo.getAttribute('aAlpha').needsUpdate = true; geo.getAttribute('aSize').needsUpdate = true; carry.clear(); },
  };
  return smoke;
}

// ------------------------------------------------------------------ dust
// Dust kicked up off dry ground: by tyres and tracks on the move, by dirt landing from a truck's box or a bucket. Its own
// pool (dust never takes the exhaust's puffs), the same lumpy puff pictures, lit on top. A dust puff is thrown out (a
// tyre's wake, a pour's splash), slows into the breeze within a second, billows bigger as it mixes in, sinks slowly and
// thins out. Use: dust.emit(key, dt, rate, [x, y, z], opt) every step for a steady source (rate = puffs a second; key
// keeps the part-puff left over between steps), or dust.puff([x, y, z], opt) for one. opt (all optional):
//   vel [x, y, z] m/s thrown out with   spread m/s random each way   size m across at birth   grow m per sqrt(second)
//   lift m/s it keeps rising at early on (a wake or a hot pour stirs it up; fades over about a second and a half)
//   life s   thick 0..1 how dense it starts   color [r, g, b] (linear, as THREE.Color)
// dust.step(dt) moves them (game seconds), dust.clear() empties the air, dust.live = puffs in the air.
// Safe with odd input: a missing or non-number position, rate or time does nothing; a missing option takes its default;
// one emit makes at most a pool's worth. Keep emit keys steady (the same object or string each step: the wheel, 'pour').
// When the pool is full a new puff takes the faintest puff's place.
const DUST = { vel: [0, 0.6, 0], spread: 0.4, size: 0.8, grow: 1.0, life: 4, thick: 0.3, lift: 0, color: [0.36, 0.3, 0.23] };
export function makeDust(THREE, scene, renderer, camera, { max = 260 } = {}) {
  const pos = new Float32Array(max * 3), size = new Float32Array(max), alpha = new Float32Array(max), cols = new Float32Array(max * 3), flip = new Float32Array(max).fill(1);
  const P = Array.from({ length: max }, () => ({ age: 1, life: 0, v: [0, 0, 0], y0: 0, s0: 0, grow: 0, thick: 0, lift: 0 }));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aCol', new THREE.BufferAttribute(cols, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aFlip', new THREE.BufferAttribute(flip, 1).setUsage(THREE.DynamicDrawUsage));
  const gl = renderer.getContext();
  const maxPx = Math.min(1024, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 256);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTex: { value: null }, uScale: { value: 500 }, uMax: { value: maxPx } }]),
    vertexShader: `
      attribute float aSize; attribute float aAlpha; attribute vec3 aCol; attribute float aFlip;
      uniform float uScale; uniform float uMax;
      varying float vAlpha; varying vec3 vCol; varying float vFlip; varying vec2 vCell;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float px = aSize * uScale / max(0.1, -mvPosition.z);
        gl_PointSize = aAlpha > 0.0 ? clamp(px, 1.0, uMax) : 0.0;
        vAlpha = aAlpha; vCol = aCol; vFlip = aFlip;
        int k = gl_VertexID % 4; vCell = vec2(float(k % 2), float(k / 2)) * 0.5;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D uTex;
      varying float vAlpha; varying vec3 vCol; varying float vFlip; varying vec2 vCell;
      #include <fog_pars_fragment>
      void main() {
        vec2 q = vec2(0.5 + (gl_PointCoord.x - 0.5) * vFlip, gl_PointCoord.y);
        vec4 tx = texture2D(uTex, vCell + q * 0.5);
        float a = tx.a * vAlpha;
        if (a < 0.008) discard;
        gl_FragColor = vec4(vCol * (0.55 + 0.6 * tx.r), a);   // sunlit on top, its own shade underneath
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, fog: true,
  });
  mat.uniforms.uTex.value = puffSheet(THREE);
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.renderOrder = 4; points.name = 'dust';
  const _px = new THREE.Vector2();
  points.onBeforeRender = (r, sc, cam) => { mat.uniforms.uScale.value = r.getDrawingBufferSize(_px).y / (2 * Math.tan((cam.fov || 50) * Math.PI / 360)); };
  scene.add(points);
  let next = 0, clock = 0;
  const carry = new Map();
  const dust = {
    points, live: 0,
    puff(at, opt) {
      if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1]) || !Number.isFinite(at[2])) return;
      const o = Object.assign({}, DUST), r = () => Math.random() - 0.5;
      if (opt) for (const k in DUST) { const v = opt[k]; if (Array.isArray(DUST[k]) ? Array.isArray(v) && v.length >= 3 && v.every(Number.isFinite) : Number.isFinite(v)) o[k] = v; }
      let i = next, k = 0; for (; k < max && P[i].age < P[i].life; k++) i = (i + 1) % max;   // a free slot
      if (k === max) { let f = 2; for (let j = 0; j < max; j++) if (alpha[j] < f) { f = alpha[j]; i = j; } }   // none: the faintest puff's
      next = (i + 1) % max; const p = P[i];
      p.v[0] = o.vel[0] + 2 * r() * o.spread; p.v[1] = o.vel[1] + r() * o.spread; p.v[2] = o.vel[2] + 2 * r() * o.spread;
      pos[3 * i] = at[0]; pos[3 * i + 1] = at[1]; pos[3 * i + 2] = at[2]; p.y0 = at[1];
      p.age = 0; p.life = Math.min(60, Math.max(0.1, o.life)) * (0.8 + 0.4 * Math.random());
      p.s0 = Math.max(0.05, o.size) * (0.8 + 0.4 * Math.random()); p.grow = Math.max(0, o.grow) * (0.8 + 0.4 * Math.random()); p.thick = Math.min(1, Math.max(0, o.thick)) * (0.85 + 0.3 * Math.random()); p.lift = o.lift * (0.7 + 0.6 * Math.random());
      const shade = 0.92 + 0.16 * Math.random();   // no two puffs quite the same colour
      cols[3 * i] = o.color[0] * shade; cols[3 * i + 1] = o.color[1] * shade; cols[3 * i + 2] = o.color[2] * shade;
      flip[i] = Math.random() < 0.5 ? -1 : 1;
      alpha[i] = 0; size[i] = p.s0;
    },
    emit(key, dt, rate, at, opt) {
      if (!(dt > 0) || !(rate > 0) || !Number.isFinite(rate * dt)) return;
      let n = Math.min(max, (carry.get(key) || 0) + rate * dt);
      for (; n >= 1; n--) dust.puff(at, opt);
      if (carry.size > 64 && !carry.has(key)) carry.clear();   // keys made new each step would pile up
      carry.set(key, n);
    },
    step(dt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      dt = Math.min(dt, 0.1);
      clock += dt;
      const gust = 1 + 0.3 * Math.sin(0.37 * clock) + 0.15 * Math.sin(1.13 * clock + 2), sw = 0.2 * Math.sin(0.21 * clock);
      const wx = (WIND[0] * Math.cos(sw) - WIND[2] * Math.sin(sw)) * gust, wz = (WIND[0] * Math.sin(sw) + WIND[2] * Math.cos(sw)) * gust;
      let live = 0;
      for (let i = 0; i < max; i++) {
        const p = P[i];
        if (p.age >= p.life) { alpha[i] = 0; size[i] = 0; continue; }
        p.age += dt; live++;
        const t = Math.min(1, p.age / p.life);
        // thrown out, it slows into the breeze within a second (weaker near the ground), then sinks slowly
        const drag = Math.min(1, (1.2 + 5 * Math.exp(-p.age / 0.3)) * dt);
        const near = Math.min(1, 0.45 + 0.25 * Math.max(0, pos[3 * i + 1] - p.y0));
        p.v[0] += (wx * near - p.v[0]) * drag;
        p.v[1] += (p.lift * Math.exp(-p.age / 1.5) - 0.12 - p.v[1]) * drag;
        p.v[2] += (wz * near - p.v[2]) * drag;
        pos[3 * i] += p.v[0] * dt; pos[3 * i + 1] = Math.max(p.y0 - 0.3, pos[3 * i + 1] + p.v[1] * dt); pos[3 * i + 2] += p.v[2] * dt;
        // it billows bigger as it mixes in, and the same dust over a bigger cloud is thinner
        const s = p.s0 + p.grow * Math.sqrt(p.age);
        size[i] = s;
        alpha[i] = p.thick * Math.min(1, p.age / 0.2) * (1 - t) * Math.pow(p.s0 / s, 0.6);   // fine dust hangs in the air a while
        if (alpha[i] < 0.006 && p.age > 0.3) { alpha[i] = 0; p.age = p.life; }
      }
      dust.live = live;
      for (const k of ['position', 'aSize', 'aAlpha', 'aCol', 'aFlip']) geo.getAttribute(k).needsUpdate = true;
    },
    clear() { for (const p of P) p.age = p.life = 1; alpha.fill(0); size.fill(0); geo.getAttribute('aAlpha').needsUpdate = true; geo.getAttribute('aSize').needsUpdate = true; carry.clear(); dust.live = 0; },
  };
  return dust;
}
