// Slides throw rolling clods (drawing only: the slide itself moves the dirt on the grid and the books never see these).
// Where a spot of loose dirt lets go (DirtGrid._looseGo notes it in grid.slides), a few clods break out of it and roll
// down the slope: faster where it is steeper than they can rest on, slowing where it flattens, turning to run downhill,
// spinning as they roll, and sinking into the dirt where they stop (or after 3 s). A big let-go also lifts a small puff
// of dust. makeTumble(THREE, opt): opt.geos (clod shapes), opt.mat, opt.max (clods at once, default 60: the oldest goes
// first), opt.rate (clods a second at most, default 24), opt.puffs (puffs a second at most, default 3), opt.puff(at, vol)
// to make one. Returns { meshes, take(grid, height, colour) after each grid.slide (empties grid.slides), step(dt),
// draw(), count() }; height(x, z) is the drawn surface of that grid, colour(x, z, out) its loose dirt's colour.
export function makeTumble(THREE, opt) {
  const MAX = opt.max || 60, RATE = opt.rate || 24, PUFFS = opt.puffs || 3, NS = opt.geos.length;
  const G = 9.81, MU = Math.tan(31 * Math.PI / 180), STOP = 0.35, LIFE = 3;   // rolls on past about 31 deg; sinks in 0.35 s
  const meshes = opt.geos.map((geo) => {
    const m = new THREE.InstancedMesh(geo, opt.mat, MAX);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
    return m;
  });
  const live = [];   // { x, z, y, ux, uz, v, r, age, stop (time since it stopped, -1 rolling), h (height fn), shape, ax, ang, c, q0 }
  let budget = RATE, pbudget = PUFFS, seed = 0x1b873593;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const C = new THREE.Color(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), A = new THREE.Vector3();
  // the way down at a point: the drawn surface's slope (5 cm either side), as [gx, gz] (rise per metre)
  function grad(h, x, z) { const e = 0.05; return [(h(x + e, z) - h(x - e, z)) / (2 * e), (h(x, z + e) - h(x, z - e)) / (2 * e)]; }
  function take(grid, h, colour, clods = true) {   // (clods false: this grid's slides lift their dust but throw no clods: the grain dig's own ground, js/main.js)
    const s = grid.slides;
    if (!s || !s.length) return;
    for (let k = 0; k + 2 < s.length; k += 3) {
      const x = s[k], z = s[k + 1], vol = s[k + 2];
      if (!(vol > 2e-4) || !Number.isFinite(x) || !Number.isFinite(z)) continue;
      const g = grad(h, x, z), sl = Math.hypot(g[0], g[1]);
      if (!(sl > 0.3) || !Number.isFinite(h(x, z))) continue;   // hardly a slope (or no surface): nothing to roll down
      if (vol > 0.002 && pbudget >= 1 && opt.puff) { pbudget -= 1; opt.puff([x, h(x, z) + 0.15, z], vol); }
      const n = clods ? Math.min(3, 1 + Math.floor(vol / 0.0015)) : 0;
      for (let j = 0; j < n && budget >= 1; j++) {
        budget -= 1;
        if (live.length >= MAX) live.shift();   // the oldest goes first: never more than MAX
        const r = 0.04 + 0.06 * Math.pow(rnd(), 1.6), ux = -g[0] / sl, uz = -g[1] / sl, sw = (rnd() - 0.5) * 0.6;   // a little each its own way
        const cx = x + (rnd() - 0.5) * 0.1, cz = z + (rnd() - 0.5) * 0.1;
        colour(cx, cz, C); C.multiplyScalar(0.78 + 0.3 * rnd());
        live.push({ x: cx, z: cz, y: h(cx, cz) + r, ux: ux - uz * sw, uz: uz + ux * sw, v: 0.3 + 0.5 * rnd(), r, age: 0, stop: -1, h,
          shape: rnd() < 0.5 ? 0 : Math.min(1, NS - 1), ang: rnd() * 6.283, c: [C.r, C.g, C.b], q0: [rnd(), rnd(), rnd()] });
      }
    }
    s.length = 0;
  }
  function step(dt) {
    budget = Math.min(RATE, budget + RATE * dt); pbudget = Math.min(PUFFS, pbudget + PUFFS * dt);
    for (let k = live.length - 1; k >= 0; k--) {
      const c = live[k];
      c.age += dt;
      if (c.stop >= 0) { c.stop += dt; if (c.stop >= STOP) live.splice(k, 1); continue; }
      const g = grad(c.h, c.x, c.z), sl = Math.hypot(g[0], g[1]), cos = 1 / Math.sqrt(1 + sl * sl), sin = sl * cos;
      if (sl > 1e-3) {   // turn toward the way down, more the steeper it is
        const t = Math.min(1, dt * 6 * Math.min(1, sl)), dx = -g[0] / sl, dz = -g[1] / sl;
        let ux = c.ux + (dx - c.ux) * t, uz = c.uz + (dz - c.uz) * t; const l = Math.hypot(ux, uz) || 1; c.ux = ux / l; c.uz = uz / l;
      }
      const down = sl > 1e-3 ? -(c.ux * g[0] + c.uz * g[1]) / sl : 0;   // how much of its way is downhill (1: straight down)
      c.v += G * (sin * down - MU * cos) * dt;   // rolling uphill gravity pulls it back too (checker: it climbed 1.36 m up a 45 deg wall)
      if (c.v <= 0 || c.age > LIFE) { c.v = 0; c.stop = 0; continue; }
      c.v = Math.min(c.v, 4);
      const d = c.v * dt * cos;
      c.x += c.ux * d; c.z += c.uz * d; c.y = c.h(c.x, c.z) + c.r * 0.85;
      c.ang += c.v * dt / c.r;
      if (!Number.isFinite(c.x + c.y + c.z + c.v)) live.splice(k, 1);   // a surface that isn't a number: never a broken clod drawn
    }
  }
  function draw() {
    const n = new Array(NS).fill(0);
    for (const c of live) {
      const k = c.shape, j = n[k]++, m = meshes[k];
      const sink = c.stop >= 0 ? c.stop / STOP : 0, sc = c.r * Math.min(1, 0.4 + c.age / 0.15 * 0.6) * (1 - 0.6 * sink);
      Q.setFromAxisAngle(A.set(c.q0[0] - 0.5, c.q0[1] - 0.5, c.q0[2] - 0.5).normalize(), c.q0[0] * 6.283);
      Q2.setFromAxisAngle(A.set(c.uz, 0, -c.ux), c.ang); Q.premultiply(Q2);   // rolling: about the level axis across its way
      M.compose(P.set(c.x, c.y - sink * c.r, c.z), Q, S.set(sc * (0.8 + 0.4 * c.q0[1]), sc * (0.7 + 0.3 * c.q0[2]), sc));
      M.toArray(m.instanceMatrix.array, 16 * j);
      m.instanceColor.array[3 * j] = c.c[0]; m.instanceColor.array[3 * j + 1] = c.c[1]; m.instanceColor.array[3 * j + 2] = c.c[2];
    }
    meshes.forEach((m, k) => { if (m.count || n[k]) { m.count = n[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } });
  }
  return { meshes, take, step, draw, count: (h) => (h ? live.reduce((a, c) => a + (c.h === h ? 1 : 0), 0) : live.length), clear() { live.length = 0; } };   // (count(h): those on the ground whose height function is h)
}
