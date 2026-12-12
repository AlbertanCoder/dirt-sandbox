// The look of dug dirt up close, built into a dirt surface's lighting (drawing only: the dirt grids and their books are
// untouched).
//   - Photo-scanned soil (CC0, assets/soil): black crumbly topsoil, grey-brown clay till, a gritty haul road. Each is laid
//     at its real size, blended by what the dirt is and how loose it is, by height (crumbs of one poke up through the
//     other instead of fading into each other), twice over at different turns so it never repeats, and from the side on
//     steep cut walls so it doesn't smear. The photos give only light and dark and a little colour: the soil's true
//     colour comes from the mesh, so it can be set to real soil brightness.
//   - Clods on loose clay till, about 10 cm across, with dark gaps between them; each clod a little lighter or darker.
//   - A slow patchwork of drier and darker dirt over metres, so it doesn't go flat brown far off.
// Bumps fade where they would be smaller than a pixel or two, so nothing crawls in the distance.
//
// dirtSurface(THREE, material, opt): patches a MeshStandardMaterial (the ground, the box load, the bucket load).
//   The mesh needs a vec3 attribute aDirt per point: x = how loose (0 undug or cut, 1 loose dirt), y = topsoil share of
//   that loose dirt (0 clay till, 1 topsoil), z = how much of the undug ground there is its own surface layer (1: the
//   topsoil, or the packed road in the yard; 0: cut down into the till).
//   opt.at: the attribute giving where each point sits for the pattern, in a frame that moves with the dirt (default
//   'position', the mesh's own frame; the bucket's load gives its points in the bucket's frame).
//   opt.clod, opt.crumb: clod and crumb sizes in metres (0.12, 0.035).
//   opt.soil: the photo soils from loadSoils() (leave out for the clods only).
//   opt.road: the undug surface is packed haul road, not topsoil (the yard).
//   opt.near, opt.nearW: for ground round dirt grids (the field round the pad and the yard): the look is drawn only
//     near up to two rectangles near = [[x0, x1, z0, z1, road], ...] (road 1: its undug ground is packed road), in full
//     up to nearW[0] metres past their edges, fading out over the next nearW[1]; there it also takes the place of the
//     material's own grain picture, so the grain doesn't change at a grid's edge.
//   opt.inst: an InstancedMesh: the pattern follows each copy's place in the world (lumps lying on the dirt).
//     opt.inst 'local': the pattern rides on each copy instead (clods that fly, roll or ride in the bucket: a world
//     pattern would slide across them as they move), offset per copy by its colour so copies don't all match.
//   opt.cull (instanced only): a copy shrinks away once it is smaller than this share of its distance (about a pixel:
//     0.0016), so far lumps cost nothing to colour in. Not in the shadow pass, whose camera is the sun.
//   opt.wall: [bump, dark, own] for a height map's steep cut faces (a hole's wall): bumps that change with height
//     (metres), the darker shade of a fresh cut (0..1), and how far its colour goes to opt.wallColor (0..1).
//   opt.ao: the mesh has a float attribute aAO per point (0..1, how much sky it sees past the dirt round it), which
//     dims the sky's soft light there.
//   Returns the uniforms ({ uDlOn: 0..1, uSoilOn: 0..1 }) so it can be turned down or off.
// how high the painted clods on loose till stand (bumps in the lighting only): 0.4 since the real 3D lumps came
// (js/lumps.js); at full height their bump slopes broke into pixel bands under the low sun. ?bigh= for tests
const BIG_H = +(typeof location !== 'undefined' && new URLSearchParams(location.search).get('bigh') || 0.4);
// the tracks' tread marks (opt.tread: the mesh has a vec3 attribute aTread, the way the shoes ran (x, z) and how deep they
// pressed, 0..1): grooves this deep in the lighting (m) and this much darker. ?treadk=depth,dark for tests
const TREAD_LOOK = (typeof location !== 'undefined' && new URLSearchParams(location.search).get('treadk') || '0.012,0.1').split(',').map(Number);
export function dirtSurface(THREE, mat, opt = {}) {
  const at = opt.at || 'position', soil = opt.soil || null, vnorm = at === 'position', near = opt.near || null;
  const u = {
    uDlOn: { value: 1 },
    uDlClod: { value: 1 / (opt.clod || 0.12) },
    uDlCrumb: { value: 1 / (opt.crumb || 0.035) },
    uDlBigH: { value: BIG_H },
    uSoilOn: { value: soil ? soil.on : 0 },
    uDlBase: { value: opt.road ? 1 : 0 },
    uDlRough: { value: opt.rough || 1 },   // (the crumbs' bumps and shading, times this: the dig's soft clumps, js/main.js)
    uDlFill: { value: opt.fill || 0 },   // (light the dirt round a clump throws into its creases, as a share of the dirt's own colour)
  };
  if (opt.cull) u.uDlCull = { value: opt.cull };
  if (opt.tread) u.uDlTread = { value: new THREE.Vector2(TREAD_LOOK[0], TREAD_LOOK[1]) };   // (the grooves' depth in the lighting, m, and how much darker they are)
  // (opt.wall, [bump, dark, own] and opt.wallColor: a height map's steep faces. Everything on them is drawn straight down the face, column
  // by column: the colour, the shade, the lighting's slopes, so a cut wall read as a curtain, evenly fluted and
  // streaked, and pale. On a steep face: bumps that change with height (bump, metres) and the damp darker shade of a
  // fresh cut (dark, 0..1). Lighting it by its true faces was tried: the wall of a trench that runs askew to the grid
  // is a staircase of cells, and showed as light and dark slabs. The bumps bend the point normals, which on such a
  // wall point up, not out of it, so they light far stronger than their height: the sizes were picked by eye and by
  // cold checkers, not by measure)
  // (and its own colour, opt.wall[2] of the way to opt.wallColor: the points' colours run down the face in columns,
  // the surface's at the top into the subsoil's at the foot, both paler than dug dirt)
  if (opt.wall) { u.uDlWall = { value: new THREE.Vector3(opt.wall[0], opt.wall[1], opt.wallColor ? opt.wall[2] || 0 : 0) }; u.uDlWallC = { value: opt.wallColor || new THREE.Color(1, 1, 1) }; u.uDlWallT = { value: opt.wallColorDeep || opt.wallColor || new THREE.Color(1, 1, 1) }; }   // (wallColor: the surface layer's wall, wallColorDeep: the layer's under it; mixed by the point's layer share)
  const instAt = opt.inst === 'local'
    ? '\n#ifdef USE_INSTANCING\n  vDlP = position * vec3( length( instanceMatrix[0].xyz ), length( instanceMatrix[1].xyz ), length( instanceMatrix[2].xyz ) );' +
      '\n#ifdef USE_INSTANCING_COLOR\n  vDlP += fract( instanceColor * 37.13 ) * 4.0;\n#endif\n#endif'
    : '\n#ifdef USE_INSTANCING\n  vDlP = ( instanceMatrix * vec4( position, 1.0 ) ).xyz;\n  vDlN = normalize( mat3( instanceMatrix ) * normal );\n#endif';
  const cullAt = '\n#ifdef USE_INSTANCING\n  { float dlR = length( instanceMatrix[0].xyz ); vec3 dlC = ( modelMatrix * vec4( instanceMatrix[3].xyz, 1.0 ) ).xyz;' +
    '\n    transformed *= smoothstep( 0.7, 1.3, dlR / ( uDlCull * distance( cameraPosition, dlC ) + 1e-6 ) ); }\n#endif';
  if (near) {
    const far = [1e6, 1e6 + 1, 1e6, 1e6 + 1, 0], r0 = near[0], r1 = near[1] || far;
    u.uDlNear = { value: new THREE.Vector4(...r0.slice(0, 4)) }; u.uDlNear2 = { value: new THREE.Vector4(...r1.slice(0, 4)) };
    u.uDlNearRoad = { value: new THREE.Vector2(r0[4] ? 1 : 0, r1[4] ? 1 : 0) }; u.uDlNearW = { value: new THREE.Vector2(...(opt.nearW || [2, 4])) };
  }
  if (soil) {
    u.uSoilTop = { value: soil.top }; u.uSoilTill = { value: soil.till }; u.uSoilRoad = { value: soil.road };
    u.uSoilTile = { value: new THREE.Vector3(...SOIL_TILE) }; u.uSoilAmp = { value: new THREE.Vector3(...SOIL_AMP) };
    soil.users.push(u);
  }
  const prev = mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ? mat.onBeforeCompile : null;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    Object.assign(sh.uniforms, u);
    const defs = (soil ? '#define DL_SOIL\n' : '') + (soil && soil.lite ? '#define DL_LITE\n' : '') + (vnorm ? '#define DL_VNORM\n' : '') + (near ? '#define DL_NEAR\n' : '') + (opt.wall ? '#define DL_WALL\n' : '');
    sh.vertexShader = defs + (at === 'position' ? '' : `attribute vec3 ${at};\n`) + 'attribute vec3 aDirt;\nvarying vec3 vDlP;\nvarying vec3 vDl;\n' +
      (vnorm ? 'varying vec3 vDlN;\n' : '') + (opt.ao ? 'attribute float aAO;\nvarying float vDlAO;\n' : '') + (opt.tread ? 'attribute vec3 aTread;\nvarying vec3 vDlTr;\n' : '') + (opt.cull ? 'uniform float uDlCull;\n' : '') + (opt.fill ? 'varying vec4 vDlSunAt;\n' : '') +
      (opt.fill ? sh.vertexShader.replace('#include <shadowmap_vertex>', '#include <shadowmap_vertex>\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n  vDlSunAt = directionalShadowMatrix[ 0 ] * ( worldPosition + vec4( 0.0, ' + (opt.fillUp || 0.45).toFixed(3) + ', 0.0, 0.0 ) );\n#endif') : sh.vertexShader).replace('#include <begin_vertex>', `#include <begin_vertex>\n  vDlP = ${at};\n  vDl = aDirt;` + (vnorm ? '\n  vDlN = normal;' : '') + (opt.ao ? '\n  vDlAO = aAO;' : '') + (opt.tread ? '\n  vDlTr = aTread;' : '') +
        (opt.inst ? instAt : '') + (opt.cull ? cullAt : ''));
    sh.fragmentShader = defs + (opt.ao ? 'varying float vDlAO;\n' : '') + (opt.tread ? 'varying vec3 vDlTr;\nuniform vec2 uDlTread;\n' : '') + (opt.fill ? 'varying vec4 vDlSunAt;\n' : '') + DL_HEAD + sh.fragmentShader
      // the sky's soft light only reaches as much of each point as the dirt round it lets through (the sun has its shadows)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>' + (opt.ao ? '\n  reflectedLight.indirectDiffuse *= vDlAO;\n  reflectedLight.indirectSpecular *= vDlAO;' : '') + (opt.fill ? '\n  float dlSun = 1.0;\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n  dlSun = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDlSunAt );\n#endif\n  reflectedLight.indirectDiffuse += uDlFill * mix( ' + (opt.fillShade ?? 0.45).toFixed(3) + ', 1.0, dlSun ) * diffuseColor.rgb;' : ''))
      .replace('#include <map_fragment>', '#include <map_fragment>\n  float dlH = 0.0, dlNF = 1.0, dlBase = uDlBase;\n' +
        // near a dirt grid the photo soil takes the grain picture's place (divided back out; it averages about 0.9, the photos about 1)
        '#ifdef DL_NEAR\n  vec2 dlN2 = dlNear(); dlNF = dlN2.x; dlBase = dlN2.y;\n#ifdef USE_MAP\n  diffuseColor.rgb *= mix( vec3( 1.0 ), 1.0 / max( sampledDiffuseColor.rgb, vec3( 0.2 ) ), dlNF * uSoilOn );\n#endif\n#endif\n' +
        '  diffuseColor.rgb *= dirtLook( dlH, dlNF, dlBase );' + (opt.tread ? '\n  if ( vDlTr.z > 0.01 && uDlOn > 0.0 ) {   // the tread: each 19 cm shoe with three grouser bars pressed across the way it ran\n    vec2 dlTd = normalize( vDlTr.xy + vec2( 1e-5 ) ), dlTq = vec2( - dlTd.y, dlTd.x ); float dlTs = dot( vDlP.xz, dlTd ) / 0.19 * 3.0, dlTf = fract( dlTs ), dlTa = dot( vDlP.xz, dlTq );\n    float dlTpx = length( abs( dFdx( vDlP ) ) + abs( dFdy( vDlP ) ) ), dlTk = vDlTr.z * ( 1.0 - smoothstep( 0.02, 0.05, dlTpx ) );\n    float dlTb = fract( sin( floor( dlTs ) * 12.9898 + floor( dlTa / 0.12 ) * 78.233 ) * 43758.5453 ), dlTc = fract( sin( floor( dlTs ) * 39.346 ) * 11.135 );\n    float dlTw = 0.30 + 0.12 * dlTc, dlTg = smoothstep( 0.0, 0.16, dlTf ) * ( 1.0 - smoothstep( dlTw, dlTw + 0.18, dlTf ) ) * ( 0.45 + 0.55 * dlTb );   // the groove a bar leaves\n    float dlTe = 1.0 - smoothstep( 0.9, 1.0, fract( dlTs / 3.0 ) );   // and the line where two shoes meet\n    dlH -= uDlTread.x * dlTk * ( dlTg + 0.5 * ( 1.0 - dlTe ) ); diffuseColor.rgb *= 1.0 - uDlTread.y * dlTk * dlTg;\n  }' : ''))
      .replace('#include <color_fragment>', '#include <color_fragment>' + (opt.wall ? '\n#if defined( DL_WALL ) && defined( USE_COLOR )\n  { float dlSt = dlSteep( dFdx( vDlP ), dFdy( vDlP ) ) * uDlWall.z * uDlOn * dlNF * ( 1.0 - smoothstep( 0.8, 1.0, vDl.x ) );   // (firm ground only: a loose heap of topsoil or clay keeps its own colour, loose dirt at a wall foot or crumbs on it do not count. The layer under the topsoil only from half way down a face that reaches it: the layer share runs evenly from a face top to its foot, the real layer does not)\n    if ( dlSt > 0.0 ) diffuseColor.rgb *= mix( vec3( 1.0 ), mix( uDlWallC, uDlWallT, smoothstep( 0.5, 1.0, 1.0 - clamp( vDl.z, 0.0, 1.0 ) ) ) / max( vColor.rgb, vec3( 0.02 ) ), dlSt ); }\n#endif' : ''))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  if ( uDlOn > 0.0 ) normal = dlPerturb( - vViewPosition, normal, vec2( dFdx( dlH ), dFdy( dlH ) ), faceDirection );');
  };
  const key = mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => (key ? key() : '') + '|dirt|' + at + (soil ? (soil.lite ? '|soil-lite' : '|soil') : '') + (near ? '|near' : '') + (opt.ao ? '|ao' : '') + (opt.inst ? '|inst-' + opt.inst : '') + (opt.cull ? '|cull' : '') + (opt.fill ? '|fill' : '') + (opt.wall ? '|wall' : '') + (opt.tread ? '|tread' : '');
  mat.needsUpdate = true;
  return u;
}

// how many metres each photo covers (topsoil 1.4 m, as measured by its maker; till and road judged by their crumbs and
// pebbles against the 0.92 m bucket), and how deep its bumps are in metres
const SOIL_TILE = [1.4, 1.5, 1.0], SOIL_AMP = [0.008, 0.01, 0.006];

// the three photo soils. They load in the background: until all three are in, the surfaces draw without them (uSoilOn
// stays 0), then they switch on together. soils.ready is a promise for the page's own "ready".
// lite (phones): each photo is looked at once per plane, not twice at two turns (half the lookups; repeats show a little more)
export function loadSoils(THREE, base = 'assets/soil/', anisotropy = 8, lite = false) {
  const L = new THREE.TextureLoader(), users = [], s = { on: 0, users, lite };
  const one = (name) => new Promise((res, rej) => {
    const t = L.load(base + 'soil_' + name + '.webp', () => res(t), undefined, rej);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = anisotropy; t.colorSpace = THREE.NoColorSpace;   // plain numbers, not colours
    s[name] = t;
  });
  s.ready = Promise.all(['top', 'till', 'road'].map(one)).then(() => { s.on = 1; for (const u of users) u.uSoilOn.value = 1; return s; },
    (e) => { console.warn('soil pictures did not load; the dirt draws without them', e); return s; });
  return s;
}

const DL_HEAD = `
uniform float uDlOn; uniform float uDlBigH; uniform float uDlClod; uniform float uDlCrumb; uniform float uSoilOn; uniform float uDlBase; uniform float uDlRough; uniform float uDlFill;
#ifdef DL_WALL
uniform vec3 uDlWall; uniform vec3 uDlWallC; uniform vec3 uDlWallT;
// how steep the face under this pixel is: 0 up to about 45 degrees, 1 from about 70 (from the face itself, not the point normals)
float dlSteep( vec3 dpx, vec3 dpy ) { vec3 c = cross( dpx, dpy ); float l = length( c ); return l > 0.0 ? 1.0 - smoothstep( 0.35, 0.7, abs( c.y ) / l ) : 0.0; }
#endif
varying vec3 vDlP; varying vec3 vDl;
#ifdef DL_NEAR
uniform vec4 uDlNear; uniform vec4 uDlNear2; uniform vec2 uDlNearW; uniform vec2 uDlNearRoad;
// 1 on a dirt grid's rectangle and up to uDlNearW.x metres past its edge, fading to 0 over the next uDlNearW.y metres
float dlNearR( vec4 r ) {
  vec2 d = max( vec2( r.x - vDlP.x, r.z - vDlP.z ), vec2( vDlP.x - r.y, vDlP.z - r.w ) );
  return 1.0 - smoothstep( uDlNearW.x, uDlNearW.x + uDlNearW.y, length( max( d, 0.0 ) ) );
}
// x: how strongly the look is drawn here (the nearer of two grids: the pad, the yard), y: how much of it is packed road
vec2 dlNear() {
  float a = dlNearR( uDlNear ), b = dlNearR( uDlNear2 );
  return vec2( max( a, b ), ( a * uDlNearRoad.x + b * uDlNearRoad.y ) / max( a + b, 1e-4 ) );
}
#endif
#ifdef DL_VNORM
varying vec3 vDlN;
#endif
vec3 dlHash( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) ); p += dot( p, p.yxz + 33.33 ); return fract( ( p.xxy + p.yxx ) * p.zyx ); }
// clods: the distance to the nearest clod's middle (F1), to the next (F2), and a number for the nearest clod
vec3 dlCells( vec3 x ) {
  vec3 i = floor( x ), f = x - i;
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for ( int a = -1; a <= 1; a++ ) for ( int b = -1; b <= 1; b++ ) for ( int c = -1; c <= 1; c++ ) {
    vec3 o = vec3( float( a ), float( b ), float( c ) ), h = dlHash( i + o );
    vec3 r = o + 0.1 + 0.8 * h - f;
    float d = dot( r, r );
    if ( d < d1 ) { d2 = d1; d1 = d; id = h.z; } else if ( d < d2 ) { d2 = d; }
  }
  return vec3( sqrt( d1 ), sqrt( d2 ), id );
}
// a smooth random push, so the clods are not even tiles
vec3 dlWarpN( vec3 p ) {
  vec3 i = floor( p ), f = p - i; f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( dlHash( i ), dlHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( dlHash( i + vec3( 0, 1, 0 ) ), dlHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( dlHash( i + vec3( 0, 0, 1 ) ), dlHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( dlHash( i + vec3( 0, 1, 1 ) ), dlHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
// one layer of clods (p in clod sizes): lumps of their own height, low soft hollows between them. share = how many of
// the cells are lumps (the rest is fine stuff lying low between them); blocky = how flat-topped and blocky they are.
// x = height 0..1, y = the lump's own shade number
vec2 dlLayer( vec3 p, float share, float blocky ) {
  p += 0.85 * ( dlWarpN( p * 0.4 ) - 0.5 );
  vec3 c = dlCells( p );
  if ( fract( c.z * 3.71 ) > share ) return vec2( 0.12 * ( 1.0 - smoothstep( 0.0, 0.9, c.x ) ), c.z );
  float dome = mix( 1.0 - smoothstep( 0.05, 0.85, c.x ), 1.0 - smoothstep( 0.25, 0.92, c.x ), blocky );
  float gap = smoothstep( 0.0, 0.5, c.y - c.x );
  return vec2( dome * gap * ( 0.35 + 0.65 * fract( c.z * 7.31 ) ), c.z );
}
#ifdef DL_SOIL
uniform sampler2D uSoilTop; uniform sampler2D uSoilTill; uniform sampler2D uSoilRoad;
uniform vec3 uSoilTile; uniform vec3 uSoilAmp;
vec2 dlRot( vec2 v ) { return vec2( 0.7986 * v.x - 0.6018 * v.y, 0.6018 * v.x + 0.7986 * v.y ); }   // 37 degrees
// one photo soil on one plane (q in metres; its slopes per pixel given, so the right sharpness is picked even inside the
// branches): two looks at the photo, the second turned and shifted, mixed by a slow noise m and by their own heights
vec4 dlTex( sampler2D t, vec2 q, vec2 qx, vec2 qy, float tile, float m ) {
  vec4 a = vec4( 0.0 ), b = vec4( 0.0 );
  if ( m < 0.99 ) a = textureGrad( t, q / tile, qx / tile, qy / tile );
  if ( m < 0.01 ) return a;
  float tb = 0.83 * tile;
  b = textureGrad( t, dlRot( q ) / tb + vec2( 0.37, 0.61 ), dlRot( qx ) / tb, dlRot( qy ) / tb );
  if ( m > 0.99 ) return b;
  float ha = a.a + 2.0 * ( 1.0 - m ), hb = b.a + 2.0 * m, mx = max( ha, hb ) - 0.3;
  float ka = max( ha - mx, 0.0 ), kb = max( hb - mx, 0.0 );
  return ( a * ka + b * kb ) / ( ka + kb );
}
// the soils mixed on one plane by their shares w (topsoil, till, road): x,y,z = the photo's light and dark (about 1 on
// average), w = the bump height in metres
vec4 dlSoilAt( vec2 q, vec2 qx, vec2 qy, vec3 w, float m ) {
  vec4 s0 = vec4( 0.5 ), s1 = vec4( 0.5 ), s2 = vec4( 0.5 );
  if ( w.x > 0.01 ) s0 = dlTex( uSoilTop, q, qx, qy, uSoilTile.x, m );
  if ( w.y > 0.01 ) s1 = dlTex( uSoilTill, q, qx, qy, uSoilTile.y, m );
  if ( w.z > 0.01 ) s2 = dlTex( uSoilRoad, q, qx, qy, uSoilTile.z, m );
  vec3 a = vec3( s0.a, s1.a, s2.a ) * 0.6 + w * 1.6;   // the higher crumbs of either soil win where they meet
  float mx = max( a.x, max( a.y, a.z ) ) - 0.3;
  vec3 k = max( a - mx, 0.0 ) * step( 0.01, w );
  float ks = max( 1e-4, k.x + k.y + k.z );
  vec3 col = ( s0.rgb * k.x + s1.rgb * k.y + s2.rgb * k.z ) / ks * 2.0;
  float h = ( ( s0.a - 0.5 ) * uSoilAmp.x * k.x + ( s1.a - 0.5 ) * uSoilAmp.y * k.y + ( s2.a - 0.5 ) * uSoilAmp.z * k.z ) / ks;
  return vec4( col, h );
}
// the soils on this point: from above, and from the side on steep faces (each plane by how much the surface faces it)
vec4 dlSoil( vec3 p, vec3 px, vec3 py, vec3 n, vec3 w ) {
  vec3 b = pow( abs( n ), vec3( 6.0 ) ); b /= ( b.x + b.y + b.z );
  b = max( b - 0.03, 0.0 ); b /= max( 1e-4, b.x + b.y + b.z );
#ifdef DL_LITE
  float m = 0.0;
#else
  float m = smoothstep( 0.32, 0.68, dlWarpN( p * 0.38 + 5.3 ).x );
#endif
  vec4 r = vec4( 0.0 );
  if ( b.y > 0.0 ) r += b.y * dlSoilAt( p.xz, px.xz, py.xz, w, m );
  if ( b.x > 0.0 ) r += b.x * dlSoilAt( p.zy, px.zy, py.zy, w, 0.0 );
  if ( b.z > 0.0 ) r += b.z * dlSoilAt( p.xy, px.xy, py.xy, w, 0.0 );
  return r;
}
#endif
// the surface's shade at this point (photo soil, hollows darker, clods a little different from each other) and, in h,
// its bump height in metres
vec3 dirtLook( out float h, float nearF, float base ) {
  h = 0.0;
  vec3 dpx = dFdx( vDlP ), dpy = dFdy( vDlP );
  if ( uDlOn <= 0.0 || nearF <= 0.0 ) return vec3( 1.0 );
  float px = length( abs( dpx ) + abs( dpy ) ) * 0.7;   // metres per pixel here
  float loose = clamp( vDl.x, 0.0, 1.0 ), topS = clamp( vDl.y, 0.0, 1.0 ), wBig = loose * ( 1.0 - topS );
  vec3 tint = vec3( 1.0 );
  float soilOn = 0.0;
#ifdef DL_SOIL
  soilOn = uSoilOn;
  if ( uSoilOn > 0.0 ) {
#ifdef DL_VNORM
    vec3 n = normalize( vDlN );
#ifdef DL_WALL
    // (a height map's wall: its point normals point up, so the photo was laid on it from above and ran down the face
    // in stretched streaks, "like a stretched picture". The face itself says which side to lay it from)
    { vec3 fc = cross( dpx, dpy ); float fl = length( fc ), fs = dlSteep( dpx, dpy ); if ( fl > 0.0 && fs > 0.0 ) n = normalize( mix( abs( n ), abs( fc ) / fl, fs ) ); }
#endif
#else
    vec3 n = normalize( cross( dpx, dpy ) );
#endif
    float gS = clamp( vDl.z, 0.0, 1.0 );
    float wTop = loose * topS + ( 1.0 - loose ) * gS * ( 1.0 - base ), wRoad = ( 1.0 - loose ) * gS * base;
    vec4 s = dlSoil( vDlP, dpx, dpy, n, vec3( wTop, max( 0.0, 1.0 - wTop - wRoad ), wRoad ) );
    tint = mix( vec3( 1.0 ), s.rgb, uSoilOn );
    h += s.w * uSoilOn * uDlRough * smoothstep( 0.0007, 0.0018, px );   // no photo bumps where a photo pixel is bigger than a screen pixel (they go blocky)
  }
#endif
  // the slow patchwork: drier, paler patches and darker damper ones a few metres across, and a wider swell of it
  float pw = dlWarpN( vec3( vDlP.xz * 0.21, 1.7 ) ).x * 0.65 + dlWarpN( vec3( vDlP.xz * 0.055, 9.1 ) ).x * 0.35;
  tint *= 0.9 + 0.2 * pw;
  // crumbs everywhere (fewer where the photo soil already gives them): packed and flat on the undug ground, rough on loose dirt
  float S = 1.0 / uDlCrumb, fade = 1.0 - smoothstep( 0.07 * S, 0.22 * S, px ), mixC = min( 1.0, mix( 0.45, 0.85, loose ) * mix( 1.0, 0.45, soilOn ) * uDlRough );
  float shade = mix( 1.0, 0.885, mixC );
  if ( fade > 0.0 ) {
    vec2 l = dlLayer( vDlP * uDlCrumb * vec3( 1.0, 1.2, 1.0 ), 0.75, 0.0 );
    h += fade * l.x * mix( 0.12, 0.4, loose ) * S * mix( 1.0, 0.5 * loose, soilOn ) * uDlRough;
    shade = mix( shade, mix( 1.0, ( 0.78 + 0.3 * l.x ) * ( 0.9 + 0.2 * l.y ), mixC ), fade );
  }
  // and on loose clay till, clods about the size of a fist to a brick
  if ( wBig > 0.02 ) {
    float SB = 1.0 / uDlClod, fB = 1.0 - smoothstep( 0.07 * SB, 0.22 * SB, px ), sB = 0.86;
    if ( fB > 0.0 ) {
      vec2 l = dlLayer( vDlP * uDlClod * vec3( 1.0, 1.3, 1.0 ) + 31.7, 0.4, 0.55 );   // clay till: some blocky clods sitting in crumbly dirt
      h += wBig * fB * l.x * 0.42 * SB * uDlBigH;
      sB = mix( sB, ( 0.74 + 0.36 * l.x ) * ( 0.86 + 0.28 * l.y ), fB );
    }
    shade *= mix( 1.0, sB, wBig );
  }
#ifdef DL_WALL
  { float st = dlSteep( dpx, dpy );
    if ( st > 0.0 ) {
      vec3 wn = dlWarpN( vDlP * 13.0 + 7.7 ); float wf = 1.0 - smoothstep( 0.006, 0.02, px );   // (no bumps finer than the pixels: far away they sparkle)
      if ( wf > 0.0 ) h += uDlWall.x * st * wf * ( 0.15 * ( dlWarpN( vDlP * 4.3 + 1.9 ).x - 0.5 ) + ( wn.x - 0.5 ) + 0.6 * ( dlWarpN( vDlP * 37.0 + 3.1 ).x - 0.5 ) );
      tint *= 1.0 - uDlWall.y * st * ( 0.8 + 0.4 * wn.y );
    } }
#endif
  h *= uDlOn * nearF;
  return mix( vec3( 1.0 ), shade * tint, uDlOn * nearF );
}
// bumps in the lighting from a height that changes from pixel to pixel (true slopes: dH over the pixel's own size)
vec3 dlPerturb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir ) {
  vec3 sx = dFdx( surf_pos ), sy = dFdy( surf_pos );
  vec3 R1 = cross( sy, surf_norm ), R2 = cross( surf_norm, sx );
  float det = dot( sx, R1 ) * faceDir;
  vec3 grad = sign( det ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
  return normalize( abs( det ) * surf_norm - grad );
}
`;
