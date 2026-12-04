// Falling dirt as a ragged grainy sheet, not a string of beads (dirt Step 6, the pour).
// Real dirt leaving a bucket or a truck's tail falls as a curtain of grains with chunks in it: a camera sees it smeared
// along its fall. Each flying clod also draws a grainy streak, stretched along its speed (about a 20th of a second's
// travel) and turned to face the camera across its fall. Many overlapping streaks read as one sheet with a ragged edge
// and holes where the flow is thin; a few clods alone read as a few falling crumbs. The clods themselves still fly and
// land as before: this is drawing only, the books never see it.
// makeStreaks(THREE, max, opt) -> { mesh, draw(clods, camera, colour(k, out), keep(k)) } (keep: optional, which clods get one)
//   opt.width (times the clod's radius across the fall, default 3.2), opt.blur (seconds of travel shown, default 0.05),
//   opt.minLen (times the radius along the fall, default 3), opt.tex (canvas size for the grain picture, default 64).

// the grain picture: fine specks (short dashes along the fall), most of them near the middle line, thinning toward both
// ends; nothing solid, so a few streaks read as falling grains and many overlapping ones as a sheet. Returned as a chain
// of smaller copies for distance, each keeping the same share of grains past the alpha cut (a plain average would thin
// the grains away to nothing a few metres off). lum carries the colour: specks a little lighter than the gaps.
function grainMips(n, cut, dens) {
  const w0 = n, h0 = n * 4;
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return ((s >>> 8) & 0xffff) / 65536; };   // imul: a plain * lost digits and the numbers ran in a short loop (3.5% grains whatever the count)
  const a0 = new Float32Array(w0 * h0);
  for (let k = 0; k < w0 * h0 * dens; k++) {
    const u = rnd(), v = rnd(), across = Math.abs(u - 0.5) * 2;
    if (rnd() > Math.exp(-4 * across * across)) continue;
    const along = Math.min(1, Math.min(v, 1 - v) / 0.2);
    if (rnd() > along) continue;
    const x = Math.floor(u * w0), y = Math.floor(v * h0), len = 1 + Math.floor(rnd() * 5), wd = rnd() < 0.25 ? 2 : 1;
    for (let j = 0; j < len; j++) for (let i = 0; i < wd; i++) { const xx = x + i, yy = y + j; if (xx < w0 && yy < h0) a0[yy * w0 + xx] = 1; }
  }
  const covered = (a, sc) => { let c = 0; for (let k = 0; k < a.length; k++) if (a[k] * sc > cut) c++; return c / a.length; };
  const want = covered(a0, 1), out = [];
  let a = a0, w = w0, h = h0;
  for (;;) {
    let sc = 1;
    if (out.length) { let lo = 1, hi = 32; for (let it = 0; it < 24; it++) { const m = (lo + hi) / 2; if (covered(a, m) < want) lo = m; else hi = m; } sc = hi; }
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d'), img = cx.createImageData(w, h), d = img.data;
    for (let k = 0; k < w * h; k++) { const v = Math.min(1, a[k] * sc), o = 4 * k, lum = 170 + 85 * v; d[o] = d[o + 1] = d[o + 2] = lum; d[o + 3] = Math.round(255 * v); }
    cx.putImageData(img, 0, 0); out.push(cv);
    if (w === 1 && h === 1) break;
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), b = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let t = 0, c = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const xx = Math.min(w - 1, 2 * x + i), yy = Math.min(h - 1, 2 * y + j); t += a[yy * w + xx]; c++; }
      b[y * nw + x] = t / c;
    }
    a = b; w = nw; h = nh;
  }
  return out;
}

export function makeStreaks(THREE, max, opt = {}) {
  const WIDTH = opt.width ?? 3.2, BLUR = opt.blur ?? 0.05, MINLEN = opt.minLen ?? 3;
  const { blend } = opt, CUT = opt.cut ?? 0.5, BLEND = !!blend, mips = grainMips(opt.tex || 128, CUT, opt.grain ?? 0.3), tex = new THREE.CanvasTexture(mips[0]);
  // cut-out grains keep their share past the cut at each smaller copy; blended grains want the plain average, so a far
  // stream fades to a see-through haze the way real falling dirt does
  if (BLEND) tex.generateMipmaps = true; else { tex.mipmaps = mips; tex.generateMipmaps = false; }
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const geo = new THREE.PlaneGeometry(1, 1);
  // cut-out (default): no sorting troubles, the grains cut out sharp, and the sun's shadow map takes the same cut-out
  // (three gives a material with alphaMap and alphaTest its own shadow material). Blended (the blend option): soft grains that
  // thicken into a hazy sheet where streaks overlap; one colour of dirt, so the order they are drawn in hardly shows. Its
  // shadow keeps the sharp cut-out through its own depth material. No colour map: the see-through pixels' colour is lost
  // in the canvas, so averaged copies would darken the haze.
  const mat = BLEND
    ? new THREE.MeshStandardMaterial({ alphaMap: tex, transparent: true, depthWrite: false, alphaTest: 0.02, opacity: opt.opacity ?? 0.9, roughness: 1, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ map: tex, alphaMap: tex, alphaTest: CUT, roughness: 1, side: THREE.DoubleSide });
  // a curtain of grains is lit like the ground under the same sky: each grain shows its sunlit side whichever way the
  // flat picture faces (lit as a card, a stream with the sun behind it drew as black specks)
  const FLOOR = (opt.shadeFloor ?? 0.65).toFixed(3);
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize( mat3( viewMatrix ) * vec3( 0.0, 1.0, 0.0 ) );');
    if (BLEND) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replaceAll('? getShadow(', `? ${FLOOR} + ${(1 - FLOOR).toFixed(3)} * getShadow(`));
  };
  mat.customProgramCacheKey = () => 'dirt-streak' + (BLEND ? '-blend-' + FLOOR : '');
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = true; mesh.frustumCulled = false; mesh.count = 0;
  if (BLEND) mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaMap: tex, alphaTest: CUT });
  // cut-out: no shadows taken (a thin curtain lit through, taking its own streaks' shadows, drew dark brown against the sky).
  // Blended: shadows taken, but only in part (opt.shadeFloor of the sun stays): a stream falling through the truck's or the
  // boom's shade must darken (taking none, it glowed tan inside the box's shadow; checker 41), its own shade must not
  mesh.receiveShadow = BLEND || !!opt.selfShade;
  const M = new THREE.Matrix4(), A = new THREE.Vector3(), V = new THREE.Vector3(), S = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Color();
  const draw = (clods, camera, colour, keep = null) => {
    const n = Math.min(clods.n, max), eye = camera.position;
    let c = 0;
    for (let k = 0; k < n; k++) {
      const r = clods.r[k], vx = clods.vx[k], vy = clods.vy[k], vz = clods.vz[k], sp = Math.hypot(vx, vy, vz);
      if (sp < 0.3 || (keep && !keep(k))) continue;   // resting in a heap, not falling (or not one of the kept)
      A.set(vx / sp, vy / sp, vz / sp);
      V.set(eye.x - clods.px[k], eye.y - clods.py[k], eye.z - clods.pz[k]);
      S.crossVectors(A, V); const sl = S.length(); if (sl < 1e-6) continue;   // seen end-on: no sheet to see
      const sd = clods.seed[k], h1 = (sd & 1023) / 1023, h2 = ((sd >>> 10) & 1023) / 1023;
      const wd = WIDTH * r * (0.75 + 0.5 * h1), len = Math.max(MINLEN * r, sp * BLUR) * (0.85 + 0.3 * h2);
      S.multiplyScalar(wd * (h2 < 0.5 ? 1 : -1) / sl);   // a flipped grain picture on half of them
      N.crossVectors(S, A).normalize();
      V.copy(A).multiplyScalar(0.3 * len);   // the trail: behind the clod, whichever way its picture is flipped
      A.multiplyScalar(len * (h1 < 0.5 ? 1 : -1));
      // centred a little behind the clod, so the smear trails it (the eye keeps where it has been, not where it goes)
      M.set(S.x, A.x, N.x, clods.px[k] - V.x,
        S.y, A.y, N.y, clods.py[k] - V.y,
        S.z, A.z, N.z, clods.pz[k] - V.z,
        0, 0, 0, 1);
      mesh.setMatrixAt(c, M);
      colour(k, C); mesh.setColorAt(c, C);
      c++;
    }
    mesh.count = c;
    if (c === 0) return;
    for (const a of [mesh.instanceMatrix, mesh.instanceColor]) { a.clearUpdateRanges(); a.addUpdateRange(0, c * a.itemSize); a.needsUpdate = true; }
  };
  return { mesh, draw };
}
