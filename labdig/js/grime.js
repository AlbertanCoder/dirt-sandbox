// Mud caked on a machine, drawn in its materials' shaders: thick and dark low down where the tyres or tracks throw it,
// thinning to splashes and drips higher up, drier and paler on the high, thin edges. It is fixed to the parts (worked out
// in the model's own frame at rest), so it rides with them: up with a tipping box, round with a turning tyre.
//
//   const mud = cakeMud(THREE, root, parts, opt)
//   root:  the model's top node, standing level on the ground as it was loaded (call before it is first moved or posed)
//   parts: [{ match, amount, upTo, along }, ...], first match wins for each mesh
//     match   RegExp tested on the mesh's name and its parents' names up to root
//     amount  0..1, how much mud at most (1 = caked solid where it is thickest); 0 keeps the part clean (list it first)
//     upTo    [full, none]: metres above the model's lowest point; full mud below the first, none above the second
//             (leave out for mud all over the part: a tyre)
//     along   [axis, full, none]: also only toward one end, in the model's frame (axis 0 = x, 1 = y, 2 = z), metres;
//             with upTo too, the mud at a point is the larger of the two
//     size    m across a typical splash (default 0.35)
//     film    0..1, a thin coat of dust over the whole part besides (a working machine is dusty all over; default 0)
//   opt:   { wet: '#5e5040', dry: '#9a8a72', only: RegExp of material names to cover (default: textured materials only:
//            no glass or lamp lenses) }
//   Each material gets mud once (a second call leaves it as it is); a mesh with several materials is left clean; copies
//   of one mesh drawn many times (an InstancedMesh, e.g. track shoes) each get their own splashes.
//   returns { meshes, amount(k) } with amount(k) scaling every part's mud at once (0 = clean, 1 = as given), or null
//   when nothing matched. Works beside other shader changes on the same material (it wraps them).
export function cakeMud(THREE, root, parts, opt = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), box = new THREE.Box3(), tmp = new THREE.Box3();
  root.traverse((o) => { if (o.isMesh && o.geometry) { o.geometry.computeBoundingBox(); tmp.copy(o.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)); box.union(tmp); } });
  const floor = box.isEmpty() ? 0 : box.min.y;
  const wet = new THREE.Color(opt.wet || '#5e5040'), dry = new THREE.Color(opt.dry || '#9a8a72');
  const scale = { value: 1 }, meshes = [];
  const names = (o) => { const n = []; for (let p = o; p; p = p === root ? null : p.parent) n.push(p.name || ''); return n; };
  const uses = new Map();
  root.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) uses.set(m, (uses.get(m) || 0) + 1); });
  const PM = THREE.Material.prototype;
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;   // a mesh with several materials is left clean
    const part = parts.find((p) => names(o).some((n) => p.match.test(n)));
    if (!part || !(part.amount > 0)) return;              // amount 0: a part kept clean (put it first in the list)
    const m0 = o.material;
    if (opt.only ? !opt.only.test(m0.name || '') : !m0.map) return;
    if (m0.userData.mud) return;                          // mud on it already: once only (a second would clash in its shader)
    // a shader change already on it, and its program key, taken before anything is wrapped: three.js keys a material
    // that has no key of its own by its change's text, so that text goes into ours (else two different changes would
    // share one compiled program)
    const prev = m0.onBeforeCompile !== PM.onBeforeCompile ? m0.onBeforeCompile : null;
    const prevKey = prev || m0.customProgramCacheKey !== PM.customProgramCacheKey ? String(m0.customProgramCacheKey.call(m0)) : '';
    // its own copy when the material is shared with a part left clean or given other amounts; the copy gets the same
    // earlier change (clone() does not carry it)
    let mat = m0;
    if (uses.get(m0) > 1) { mat = m0.clone(); uses.set(m0, uses.get(m0) - 1); uses.set(mat, 1); }
    mat.userData.mud = true;
    const rest = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    // no upTo: mud all over the part, unless it only builds toward one end (along); no along: that rule is off
    // (limits far outside any machine, but close enough together for a phone's medium-precision numbers)
    const up = part.upTo || (part.along ? [-1000, -900] : [900, 1000]), al = part.along || [-1, 0, 1];
    const u = {
      uMudRest: { value: rest }, uMudAmt: { value: part.amount }, uMudK: scale, uMudFilm: { value: part.film || 0 },
      uMudUp: { value: new THREE.Vector2(floor + up[0], floor + up[1]) },
      uMudAlong: { value: new THREE.Vector3(al[1], al[2], al[0]) },
      uMudSize: { value: 1 / (part.size || 0.35) }, uMudWet: { value: wet }, uMudDry: { value: dry },
    };
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev.call(mat, sh, r);
      Object.assign(sh.uniforms, u);
      // vMudSeed: copies of one mesh drawn many times (track shoes) each get their own splashes
      sh.vertexShader = 'uniform mat4 uMudRest;\nvarying vec3 vMudP;\nvarying vec3 vMudSeed;\n' + sh.vertexShader.replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '  vMudP = ( uMudRest * vec4( position, 1.0 ) ).xyz;',
        '  vMudSeed = vec3( 0.0 );',
        '  #ifdef USE_INSTANCING',
        '  vMudSeed = vec3( float( gl_InstanceID ) * 7.31, 0.0, float( gl_InstanceID ) * 3.17 );',
        '  #endif'].join('\n'));
      sh.fragmentShader = MUD_FRAG_HEAD + sh.fragmentShader
        .replace('#include <map_fragment>', [
          '#include <map_fragment>',
          '  float mud = mudCover();',
          '  if ( uMudFilm > 0.0 ) { float fn = mudNoise( ( vMudP + vMudSeed ) * 1.3 ); diffuseColor.rgb = mix( diffuseColor.rgb, uMudDry * ( 0.85 + 0.3 * fn ), uMudFilm * uMudK * ( 0.55 + 0.45 * fn ) ); }',
          '  if ( mud > 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, mudColour( mud ), mud );'].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix( roughnessFactor, 0.97, mud );')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = mix( metalnessFactor, 0.0, mud );');
    };
    mat.customProgramCacheKey = () => prevKey + '|mud';
    mat.needsUpdate = true;
    o.material = mat;
    meshes.push({ mesh: o, u });
  });
  if (!meshes.length) return null;
  return { meshes, floor, amount(k) { scale.value = Math.max(0, Math.min(1, k)); } };
}

// the mud's look, in the fragment shader: vMudP = this point in the model's frame at rest
const MUD_FRAG_HEAD = `
uniform float uMudAmt; uniform float uMudK; uniform float uMudFilm; uniform vec2 uMudUp; uniform vec3 uMudAlong; uniform float uMudSize;
uniform vec3 uMudWet; uniform vec3 uMudDry;
varying vec3 vMudP; varying vec3 vMudSeed;
float mudHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float mudNoise( vec3 x ) {
  vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( mudHash( i ), mudHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( mudHash( i + vec3( 0, 1, 0 ) ), mudHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( mudHash( i + vec3( 0, 0, 1 ) ), mudHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( mudHash( i + vec3( 0, 1, 1 ) ), mudHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float mudThick; float mudGrit; // how thick the mud is here, and its fine grit, for its colour
float mudCover() {
  // where it builds up: low down (a ragged line), or toward one end. Nowhere near either (the ragged line moves it at
  // most a quarter metre): no mud, and none of the noise below is worked out (most of a machine's pixels)
  float a = uMudAlong.z < 0.5 ? vMudP.x : ( uMudAlong.z < 1.5 ? vMudP.y : vMudP.z );
  float t = uMudAlong.z < -0.5 ? 2.0 : ( a - uMudAlong.x ) / ( uMudAlong.y - uMudAlong.x );
  float most = max( 1.0 - smoothstep( uMudUp.x, uMudUp.y, vMudP.y - 0.25 ), 1.0 - smoothstep( 0.0, 1.0, t - 0.25 ) );
  mudThick = 0.0; mudGrit = 0.5;
  if ( uMudAmt * uMudK * most <= 0.0 ) return 0.0;
  vec3 p = ( vMudP + vMudSeed ) * uMudSize;
  // splashes: lumpy at two sizes, plus runs that hang down (stretched up and down)
  mudGrit = mudNoise( p * 7.1 + 23.0 );
  float n = 0.55 * mudNoise( p ) + 0.3 * mudNoise( p * 2.7 + 11.0 ) + 0.15 * mudGrit;
  float run = mudNoise( vec3( p.x * 3.0, p.y * 0.6, p.z * 3.0 ) + 5.0 );
  float rag = ( n - 0.5 ) * 0.5;
  float low = 1.0 - smoothstep( uMudUp.x, uMudUp.y, vMudP.y + rag );
  float end = uMudAlong.z < -0.5 ? 0.0 : 1.0 - smoothstep( 0.0, 1.0, t + rag );
  float want = uMudAmt * uMudK * max( low, end );
  // the more mud wanted here, the more of the surface the splashes cover; runs carry it a little higher
  float cover = max( n, mix( n, run, 0.45 ) );
  float m = smoothstep( 1.0 - want - 0.06, 1.0 - want + 0.06, cover );
  mudThick = clamp( ( cover - ( 1.0 - want ) ) * 3.0, 0.0, 1.0 );
  return m * 0.95;
}
vec3 mudColour( float m ) {
  // thick and damp where it is deep, drier and paler on the thin edges; a little speckle of grit
  return mix( uMudDry, uMudWet, 0.75 * mudThick * mudThick ) * ( 0.88 + 0.24 * mudGrit );
}
`;
