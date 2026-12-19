// Dug soil drawn as one surface, not as beads (mass only). Each picture: how far every moving lump is from the eye (and its colour) is drawn
// into a small picture of its own (the lumps a little bigger, so neighbours overlap), that picture is smoothed, but only between neighbours
// at about the same distance (a clod in front of a hole stays in front of it), and the lumps then take their light from the smooth surface
// instead of from their own round shapes. What is smoothed is how far away it is, so it costs the same for 500 lumps or 20,000.
// (The way water is drawn from particles, retuned for soil: smoothed over about one lump, not ten, or it is "chocolate milk" again)
// Stage B, the body: small gaps between lumps (up to about one lump across, with dirt on both sides) are filled in that picture, and the
// filled, smoothed picture is drawn as one soil surface a little behind the lumps' fronts, so the stream and the heap read as one body of
// soil with the clods' tops poking out of it, and the ground no longer shows between them. The outline is not grown: a gap is filled only
// where there is dirt on both sides of it.
import * as THREE from 'three';

export function soilSurface(R, { most = 1280, passes = 2, noise = '', gap = 4.5, back = -0.3, full = 1 } = {}) {
  const make = (depth) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: depth, generateMipmaps: false });
  const A = make(true), B = make(false), scene = new THREE.Scene(), U = { surfT: { value: A.texture }, surfRes: { value: new THREE.Vector2(1, 1) }, surfP: { value: new THREE.Vector2(1, 1) }, surfOn: { value: 0 }, surfSmall: { value: 0.55 } };   // (surfSmall: how big a lump in the thick of the stream is drawn: small inside the body, or 1.5 as before when the body is off)
  const vs = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  // the gap filling: along one line of the small picture at a time; an empty pixel with dirt on both sides, close enough and at about
  // the same distance, takes the in-between of the two (distance and colour)
  const fill = new THREE.ShaderMaterial({
    uniforms: { src: { value: null }, dir: { value: new THREE.Vector2() }, focal: { value: 1 } }, vertexShader: vs,
    fragmentShader: `uniform sampler2D src; uniform vec2 dir; uniform float focal; varying vec2 vUv;
      void main() { vec4 c = texture2D(src, vUv); if (c.r > 0.0) { gl_FragColor = c; return; }
        vec4 L = vec4(0.0), Q = vec4(0.0); float il = 0.0, ir = 0.0;
        for (int i = 1; i <= 32; i++) { float fi = float(i); if (il == 0.0) { vec4 s = texture2D(src, vUv - dir * fi); if (s.r > 0.0) { L = s; il = fi; } } if (ir == 0.0) { vec4 s = texture2D(src, vUv + dir * fi); if (s.r > 0.0) { Q = s; ir = fi; } } }
        if (il == 0.0 || ir == 0.0 || abs(L.r - Q.r) > ${(3 * R).toFixed(4)} || il + ir > ${(gap * R).toFixed(4)} * focal / min(L.r, Q.r)) { gl_FragColor = vec4(0.0); return; }
        gl_FragColor = mix(L, Q, il / (il + ir)); }`,
    depthTest: false, depthWrite: false,
  });
  // the smoothing: along one line of the small picture at a time (across, then down); the colour is smoothed with the distance
  const blur = new THREE.ShaderMaterial({
    uniforms: { src: { value: null }, dir: { value: new THREE.Vector2() }, focal: { value: 1 }, wide: { value: 12 } }, vertexShader: vs,
    fragmentShader: `uniform sampler2D src; uniform vec2 dir; uniform float focal, wide; varying vec2 vUv;
      void main() { vec4 c0 = texture2D(src, vUv); float d0 = c0.r; if (d0 <= 0.0) { gl_FragColor = vec4(0.0); return; }
        float r = min(wide, 1.25 * ${R.toFixed(4)} * focal / d0), s = max(1.0, 0.5 * r), w = 1.0; vec4 sum = c0;
        for (int i = -20; i <= 20; i++) { float fi = float(i); if (i == 0 || abs(fi) > r) continue; vec4 c = texture2D(src, vUv + dir * fi); float d = c.r;
          if (d <= 0.0 || d > d0 + ${(3 * R).toFixed(4)}) continue; c.r = max(d, d0 - ${R.toFixed(4)}); float k = exp(-fi * fi / (2.0 * s * s)); sum += c * k; w += k; }
        gl_FragColor = sum / w; }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur), flat = new THREE.Scene(), cam0 = new THREE.Camera(); quad.frustumCulled = false; flat.add(quad);
  const size = new THREE.Vector2(), clear = new THREE.Color();
  // the body: one picture-wide sheet, drawn with the scene's own light and shadows, that is soil only where the small picture has soil.
  // It writes its own depth (the smooth surface, a little behind the lumps' fronts), so lumps, steel and ground cover it as they should.
  const BU = { surfT: U.surfT, surfRes: U.surfRes, surfP: U.surfP, surfProj: { value: new THREE.Matrix4() }, surfCamW: { value: new THREE.Matrix4() } };
  const bm = new THREE.MeshStandardMaterial({ roughness: 0.97, metalness: 0 }); bm.fog = false;
  bm.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, BU);
    s.vertexShader = s.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n gl_Position = vec4(position.xy, 0.0, 1.0);');
    s.fragmentShader = s.fragmentShader.replace('void main() {', `uniform sampler2D surfT; uniform vec2 surfRes, surfP; uniform mat4 surfProj, surfCamW;
vec3 sVP, sWp, sN, sTone; float sGr;   // (sVP: where it is, seen from the eye; the library's vViewPosition is the opposite of that)
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
vec4 sDSC[ NUM_DIR_LIGHT_SHADOWS ];
#define vDirectionalShadowCoord sDSC
#endif
#define vViewPosition (-sVP)
${noise}
vec4 sAt(ivec2 p) { return texelFetch(surfT, clamp(p, ivec2(0), textureSize(surfT, 0) - 1), 0); }
vec3 sPos(vec2 uv, float d) { return vec3((uv * 2.0 - 1.0) * d / surfP, -d); }
void main() {
  vec2 suv = gl_FragCoord.xy / surfRes, ts = vec2(textureSize(surfT, 0)), tc = suv * ts - 0.5, f = fract(tc); ivec2 i0 = ivec2(floor(tc));
  // (how much soil is here, and its distance and colour, read smoothly from the 4 by 4 squares around, so the outline is round, not the small picture's steps)
  vec4 wx = vec4(pow(1.0 - f.x, 3.0), 4.0 - 6.0 * f.x * f.x + 3.0 * f.x * f.x * f.x, 1.0 + 3.0 * f.x + 3.0 * f.x * f.x - 3.0 * f.x * f.x * f.x, f.x * f.x * f.x) / 6.0;
  vec4 wy = vec4(pow(1.0 - f.y, 3.0), 4.0 - 6.0 * f.y * f.y + 3.0 * f.y * f.y * f.y, 1.0 + 3.0 * f.y + 3.0 * f.y * f.y - 3.0 * f.y * f.y * f.y, f.y * f.y * f.y) / 6.0;
  vec4 sv = vec4(0.0); float cov = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { vec4 t = sAt(i0 + ivec2(i - 1, j - 1)); float k = wx[i] * wy[j] * step(1e-4, t.r); sv += t * k; cov += k; }
  if (cov < 0.25) discard;
  sv /= cov; float dc = sv.r + ${(back * R).toFixed(4)};
  sVP = sPos(suv, dc); sWp = (surfCamW * vec4(sVP, 1.0)).xyz;
  if (cov < 0.5) discard;   // (a crumbly edge, not the small picture's squares)
  ivec2 ic = ivec2(floor(tc + 0.5)); vec2 px = 1.0 / ts; float dl = sAt(ic - ivec2(1, 0)).r, dr = sAt(ic + ivec2(1, 0)).r, dd = sAt(ic - ivec2(0, 1)).r, du = sAt(ic + ivec2(0, 1)).r;
  vec3 ex = sPos(suv + vec2(px.x, 0.0), dr > 0.0 ? dr : sv.r) - sPos(suv - vec2(px.x, 0.0), dl > 0.0 ? dl : sv.r), ey = sPos(suv + vec2(0.0, px.y), du > 0.0 ? du : sv.r) - sPos(suv - vec2(0.0, px.y), dd > 0.0 ? dd : sv.r);
  sN = normalize(cross(ex, ey)); if (sN.z < 0.0) sN = -sN; if (any(isnan(sN))) sN = vec3(0.0, 0.0, 1.0); sTone = max(sv.gba, vec3(0.01)); sGr = vn(sWp * 190.0) * 0.6 + vn(sWp * 520.0) * 0.4;
  vec4 clip = surfProj * vec4(sVP, 1.0); gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = sTone * (0.80 + 0.40 * sGr) * (0.86 + 0.28 * vn(sWp * 13.0));')
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = sN; vec3 nonPerturbedNormal = normal;')
      .replace('#include <normal_fragment_maps>', `normal = knock(normal, vViewPosition, sGr * 0.004);
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  { for (int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i++) { vec3 toSun = normalize((surfCamW * vec4(directionalLights[i].direction, 0.0)).xyz); sDSC[i] = directionalShadowMatrix[i] * vec4(sWp + toSun * ${(2.5 * R).toFixed(4)}, 1.0); } }   // (looked up from a point moved toward the sun: the body sits among the lumps, and their own shadows on it read as black specks; only the bucket and arm shade it)
#endif`)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= 0.85; reflectedLight.indirectSpecular *= 0.72;');
  };
  bm.customProgramCacheKey = () => 'soilbody';
  const body = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bm); body.frustumCulled = false; body.receiveShadow = true; body.castShadow = false; body.visible = false;
  return {
    U, scene, body, noBody: false,
    // before the picture is drawn: lumps is the moving lumps (their low-detail shape, drawn n times)
    draw(ren, cam, lumps, n) {
      U.surfOn.value = n > 0 ? 1 : 0; body.visible = n > 0 && !this.noBody; U.surfSmall.value = this.noBody ? 1.5 : 0.55; if (!n) return;
      ren.getDrawingBufferSize(size); const k = Math.min(this.noBody ? 0.5 : full, most / size.x), w = Math.max(4, Math.round(size.x * k)), h = Math.max(4, Math.round(size.y * k));
      if (A.width !== w || A.height !== h) { A.setSize(w, h); B.setSize(w, h); }
      U.surfRes.value.copy(size); U.surfP.value.set(cam.projectionMatrix.elements[0], cam.projectionMatrix.elements[5]); BU.surfProj.value.copy(cam.projectionMatrix); BU.surfCamW.value.copy(cam.matrixWorld);
      const was = ren.getRenderTarget(), wc = ren.getClearColor(clear).getHex(), wa = ren.getClearAlpha(), auto = ren.autoClear, sh = ren.shadowMap.autoUpdate;
      ren.shadowMap.autoUpdate = false; ren.autoClear = false; ren.setClearColor(0x000000, 0);
      lumps.instanceCount = n; ren.setRenderTarget(A); ren.clear(); ren.render(scene, cam); lumps.instanceCount = 0;
      const focal = 0.5 * h * cam.projectionMatrix.elements[5], pass = (m, from, to, dx, dy) => { quad.material = m; m.uniforms.src.value = from.texture; m.uniforms.dir.value.set(dx, dy); m.uniforms.focal.value = focal; ren.setRenderTarget(to); ren.render(flat, cam0); };
      if (!this.noBody) { pass(fill, A, B, 1 / w, 0); pass(fill, B, A, 0, 1 / h); }
      blur.uniforms.wide.value = w < 400 ? 6 : w < 1000 ? 12 : 20;
      for (let p = 0; p < passes; p++) { pass(blur, A, B, 1 / w, 0); pass(blur, B, A, 0, 1 / h); }
      ren.setRenderTarget(was); ren.setClearColor(wc, wa); ren.autoClear = auto; ren.shadowMap.autoUpdate = sh;
    },
  };
}
