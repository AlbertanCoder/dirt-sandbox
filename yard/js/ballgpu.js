// Tens of thousands of balls on the graphics chip (lab/marbles.html). Every ball is a hard sphere: where two touch, a stiff
// spring and a damper push them apart, and a second spring along the touch holds them by friction until it slips. Each
// step of 1/60 s is done in 64 small ones, so nothing moves more than about a millimetre between two looks at the steel.
// The bucket's plates, the pit and the yard are shapes the balls are checked against one by one; what the balls push on the
// steel is added up as it happens. Places are kept from the pit's middle (f32 is finer near 0).
const CAP = 12, BS = 10, SCALE = 512, NF = 64;

// grid: how many squares each way before they repeat (powers of two): a wide field needs more of them
// nap: a ball that has come to rest sleeps (p.w = 1: it stays put and costs next to nothing) until steel or a moving ball touches it;
// p.w = 3 is an empty place. belly: the machine's underside is solid too (a box between the tracks)
export const ROCKS = 128, FIRST = 60001;   // (how many rocks can be out at once: each is one stiff body its lumps ride on, B.rk; a clod's number from FIRST on says which)
const touches = (soil) => (soil ? 22 : 16);   // (how many others a ball can touch at once; lumps that cling sit closer)
// soil: what each kind of lump is like, [{ mass: its weight against kg, mu, grip, cling: how hard two of them hold together, stick: how hard one holds to steel (both in
// N), steel: its rubbing on steel, glue: what it takes to pull two lumps of one clod apart (N) }]. A lump's kind is in its v.w (kind, 0 to 31, + 32 if just born + 64 x its clod's number, 0 for none). Damp dirt holds by the water and clay between the lumps: a pull that ends a hair past touching (REACH)
const WGSL = (nv, mh, mp, shut, [NX, NY, NZ], nap, belly, fence, per, world, land, soil, K = touches(soil), WT = soil ? 'wt' : 'U.m', TU = soil ? 'turn' : 'U.inert', SF = soil ? 'sf * ' : '', NC = NX * NY * NZ, LB = NC * (1 + CAP)) => /* wgsl */`
struct Ball { p: vec4f, v: vec4f, w: vec4f, q: vec4f };
struct Params { n: u32, ns: u32, nh: u32, nt: u32,  r: f32, dt: f32, k: f32, kt: f32,  c: f32, ct: f32, m: f32, inert: f32,  g: vec4f,
  hx: f32, hz: f32, y0: f32, tall: f32,  cell: f32, trb: f32, spin: f32, drag: f32,  muB: f32, muS: f32, muP: f32, bound: f32,  cen: vec3f, grip: f32, zs: vec4f, trk: vec4f, teeth: array<vec4f, 8>, org: vec4f, feel: array<vec4f, ${NF}>, v: array<vec4f, ${nv}>, ps: array<vec4f, 3>, pr: array<vec4f, 3>, hs: array<vec4f, ${2 * mh}>, pl: array<vec4f, ${mp}> };   // ps, pr: the truck's three parts (front, rear, box): a ball round each, and which solids are its own; hs: each solid's ball, then (first side, how many) or, a wheel, (its radius, half width, , 1); pl: the sides
struct Cmd { P: vec4f, ex: vec4f, ey: vec4f, ez: vec4f, V: vec4f, W: vec4f, com: vec4f, acc: vec4f, I: vec4f, foot: vec4f, mp: vec4f, mv: vec4f, belt: vec4f, part: array<vec4f, 18> };   // where the arm puts the bucket, seen from the machine; its middle of mass (and mass), how hard that is being thrown about, how hard it is to tip; the boom's foot pin; mp: where the machine stands (x, z, the cos and sin of its heading), mv: how fast (x, z, turning), belt: its tracks' speed, left and right; part: where the truck's three parts are: place, x, y, z axes, speed, turning
struct Rock { p: vec4f, v: vec4f, w: vec4f, q: vec4f, i: vec4f };   // a rock: its middle (and weight), how fast it goes (and how long it has been still, s: over 50, asleep), how it turns, its turn, i: (how stiffly it meets steel, against dirt; how hard it is to turn)
struct Rig { s: vec4f, d: vec4f, P: vec4f, ex: vec4f, ey: vec4f, ez: vec4f, V: vec4f, W: vec4f, tF: vec4f, tM: vec4f, gF: vec4f, mo: vec4f, mx: vec4f, my: vec4f, mz: vec4f, mW: vec4f${soil ? `, rk: array<Rock, ${ROCKS}>` : ''} };   // the machine on its tracks: height, nose up, right side down, and how fast; the bucket in the world; the push on it so far this step; where the machine is (mo: and how fast it rises), its axes, its turning. s.w, d.w: how far the arm has given at the boom's foot (rad, + up) and how fast
@group(0) @binding(0) var<uniform> U: Params;
@group(0) @binding(1) var<uniform> Q: Cmd;
@group(0) @binding(10) var<storage, read_write> B: Rig;
@group(0) @binding(2) var<storage, read> A: array<Ball>;
@group(0) @binding(3) var<storage, read_write> O: array<Ball>;
@group(0) @binding(4) var<storage, read_write> L: array<vec4f>;      // who each ball may touch, two lines each: the friction spring and the other's number (-1 none); the rolling spring
@group(0) @binding(5) var<storage, read> L0: array<vec4f>;           // the same from before the last look round
@group(0) @binding(6) var<storage, read_write> H: array<vec4f>;      // friction springs against the pit and the steel
@group(0) @binding(7) var<storage, read_write> G: array<atomic<u32>>; // the squares: how many, then who
@group(0) @binding(8) var<storage, read_write> sum: array<atomic<i32>>; // push on the bucket x y z, its turning x y z about the pin, full squares, full lists, push on the tracks x y z, its turning about the machine's middle
@group(0) @binding(9) var<storage, read_write> out: array<vec4f>;

// per: the bed repeats every so many metres (to settle a patch that fits against itself), so the nearest copy of the other ball counts
fn apart(a: vec3f, b: vec3f) -> vec3f { ${per ? `var d = a - b; d.x -= ${per.toFixed(4)} * round(d.x / ${per.toFixed(4)}); d.z -= ${per.toFixed(4)} * round(d.z / ${per.toFixed(4)}); return d;` : 'return a - b;'} }
fn roll(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn cellOf(p: vec3f) -> vec3i { return vec3i(floor(p / U.cell)); }
fn at(c: vec3i) -> u32 { return (u32(c.x & ${NX - 1}) * ${NY}u + u32(c.y & ${NY - 1})) * ${NZ}u + u32(c.z & ${NZ - 1}); }

${land ? `// the ground is a grid of heights (they sit after the friction springs in H): its height here, and how steeply it climbs along x and z
fn gy(i: i32, j: i32) -> f32 { let c = u32(clamp(j, 0, ${land.nz - 1})) * ${land.nx}u + u32(clamp(i, 0, ${land.nx - 1})); return H[${land.base}u + c / 4u][c & 3u]; }
fn ground(x: vec2f) -> vec3f { let q = (x - vec2f(${land.x0.toFixed(4)}, ${land.z0.toFixed(4)})) / ${land.dx.toFixed(4)}; let f = floor(q); let t = q - f; let i = vec2i(f); let a = gy(i.x, i.y); let b = gy(i.x + 1, i.y); let c = gy(i.x, i.y + 1); let d = gy(i.x + 1, i.y + 1);
  return vec3f(mix(mix(a, b, t.x), mix(c, d, t.x), t.y), mix(b - a, d - c, t.y) / ${land.dx.toFixed(4)}, mix(c - a, d - b, t.x) / ${land.dx.toFixed(4)}); }
` : ''}@compute @workgroup_size(256) fn clear(@builtin(global_invocation_id) id: vec3u) { atomicStore(&G[id.x], 0u);${nap ? ` if (id.x == 0u) { atomicStore(&G[${LB}u], 0u); }` : ''} }
// (nap: after the squares comes the list of balls that need any work until the next look round: how many, three numbers for the chip, then who)
@compute @workgroup_size(1) fn count() { atomicStore(&G[${LB + 1}u], (atomicLoad(&G[${LB}u]) + 63u) / 64u); atomicStore(&G[${LB + 2}u], 1u); atomicStore(&G[${LB + 3}u], 1u); }
@compute @workgroup_size(64) fn insert(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= U.n${nap ? ' || A[i].p.w > 2.5' : ''}) { return; } let c = at(cellOf(A[i].p.xyz)); let s = atomicAdd(&G[c], ${nap ? 'select(1u, 65537u, A[i].p.w < 0.5)' : '1u'}) & 0xffffu;
  if (s < ${CAP}u) { atomicStore(&G[${NC}u + c * ${CAP}u + s], i); } else { atomicAdd(&sum[6], 1); }
}
@compute @workgroup_size(64) fn look(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= U.n${nap ? ' || A[i].p.w > 2.5' : ''}) { return; } let p = A[i].p.xyz; let v = A[i].v.xyz; let c = cellOf(p); var k = 0u; let b = i * ${2 * K}u;${soil ? ' let me = u32(A[i].v.w + 0.5);' : ''}${nap ? `
  O[i] = A[i]; if (A[i].p.w > 0.5 && A[i].w.w <= 0.0) { var near = ${soil ? `(me >> 6u) >= ${FIRST}u && B.rk[(me >> 6u) - ${FIRST}u].v.w < 50.0` : 'false'};   // asleep: nothing to do unless something awake or some steel is close by
    for (var x = -1; x < 2; x++) { for (var y = -1; y < 2; y++) { for (var z = -1; z < 2; z++) { near = near || atomicLoad(&G[at(c + vec3i(x, y, z))]) > 0xffffu; } } } if (!near && !struck(p, 0.03)) { return; } }
  atomicStore(&G[${LB + 4}u + atomicAdd(&G[${LB}u], 1u)], i);` : ''}
  for (var x = -1; x < 2; x++) { for (var y = -1; y < 2; y++) { for (var z = -1; z < 2; z++) {
    let h = at(c + vec3i(x, y, z)); let n = min(atomicLoad(&G[h]) & 0xffffu, ${CAP}u);
    for (var s = 0u; s < n; s++) { let j = atomicLoad(&G[${NC}u + h * ${CAP}u + s]); if (j == i) { continue; }
      let d = length(apart(A[j].p.xyz, p)); ${soil ? 'let you = u32(A[j].v.w + 0.5); let one = (me >> 6u) != 0u && (me >> 6u) == (you >> 6u); if (one && (me >> 6u) >= ' + FIRST + 'u) { continue; } var' : 'let'} far = 2.0 * U.r * 1.03 + length(A[j].v.xyz - v) * U.trb * 1.2;${soil ? ' if (one) { far = max(far, 2.6 * U.r); }' : ''} if (d > far) { continue; }
      if (k >= ${K}u) { atomicAdd(&sum[7], 1); continue; }
      var e = vec4f(0.0, 0.0, 0.0, f32(j)); var e2 = vec4f(0.0); for (var o = 0u; o < ${K}u; o++) { let w = L0[b + 2u * o]; if (w.w < 0.0) { break; } if (w.w == e.w) { e = w; e2 = L0[b + 2u * o + 1u]; break; } }${soil ? `
      // a clod: lumps born together in one are glued at the distance they were born at (e2.w). A bond one side has broken is broken for both.
      // Both sides must also remember the same stretch: one that slept while the other moved would push back too little, and the clod would drive itself through the air
      if (one && (me & you & 32u) != 0u && d < 2.35 * U.r) { e2 = vec4f(0.0, 0.0, 0.0, d); }
      else if (e2.w > 0.0) { var both = false; if (one) { let B2 = j * ${2 * K}u; for (var o = 0u; o < ${K}u; o++) { let w = L0[B2 + 2u * o]; if (w.w < 0.0) { break; } if (w.w == f32(i)) { let w2 = L0[B2 + 2u * o + 1u]; both = w2.w > 0.0; if (both) { e = vec4f(0.5 * (e.xyz - w.xyz), e.w); e2 = vec4f(0.5 * (e2.xyz - w2.xyz), e2.w); } break; } } } if (!both) { e2 = vec4f(0.0); } }` : ''}
      L[b + 2u * k] = e; L[b + 2u * k + 1u] = e2; k++; } } } }
  if (k < ${K}u) { L[b + 2u * k] = vec4f(0.0, 0.0, 0.0, -1.0); }
}

// distance from a place to a convex outline (its corners run anticlockwise), and which way is out
fn poly(a: u32, n: u32, p: vec2f) -> vec3f {
  var sIn = -1e9; var nIn = vec2f(0.0); var best = 1e9; var to = vec2f(0.0);
  for (var i = 0u; i < n; i++) { let q = U.v[a + i].xy; let e = U.v[a + select(i + 1u, 0u, i + 1u == n)].xy - q; let w = p - q; let l = length(e); let o = vec2f(e.y, -e.x) / l; let s = dot(w, o);
    if (s > sIn) { sIn = s; nIn = o; } let t = w - e * clamp(dot(w, e) / (l * l), 0.0, 1.0); let d = dot(t, t); if (d < best) { best = d; to = t; } }
  if (sIn <= 0.0) { return vec3f(nIn, sIn); } let d = sqrt(best); return vec3f(to / max(d, 1e-9), d);
}
fn plate(a: u32, n: u32, z0: f32, z1: f32, p: vec3f) -> vec4f {
  let m = 0.5 * (z0 + z1); let dz = abs(p.z - m) - 0.5 * (z1 - z0); let sz = select(-1.0, 1.0, p.z > m); if (dz > U.r) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let f = poly(a, n, p.xy); if (f.z <= 0.0 && dz <= 0.0) { if (f.z > dz) { return vec4f(f.xy, 0.0, f.z); } return vec4f(0.0, 0.0, sz, dz); }
  if (f.z <= 0.0) { return vec4f(0.0, 0.0, sz, dz); } if (dz <= 0.0) { return vec4f(f.xy, 0.0, f.z); } let w = vec3f(f.xy * f.z, sz * dz); let d = length(w); return vec4f(w / d, d);
}

// the truck: each of its solids has flat sides (n out, d along it) or is a wheel. How far a place is off one, and which way is out
fn solid(i: u32, q: vec3f) -> vec4f {
  let far = vec4f(0.0, 0.0, 0.0, 9.0); let c = U.hs[2u * i]; let h = U.hs[2u * i + 1u]; let rel = q - c.xyz; let m = c.w + U.r; if (dot(rel, rel) > m * m) { return far; }
  if (h.w > 0.5) { let l = length(rel.xy); let dr = l - h.x; let dz = abs(rel.z) - h.y; let a = vec3f(rel.xy / max(l, 1e-6), 0.0); let b = vec3f(0.0, 0.0, select(-1.0, 1.0, rel.z > 0.0));
    if (dr <= 0.0 && dz <= 0.0) { if (dr > dz) { return vec4f(a, dr); } return vec4f(b, dz); } if (dr <= 0.0) { return vec4f(b, dz); } if (dz <= 0.0) { return vec4f(a, dr); } let w = a * dr + b * dz; let d = length(w); return vec4f(w / d, d); }
  let s0 = u32(h.x); let s1 = s0 + u32(h.y); var d1 = -1e9; var n1 = vec3f(0.0); for (var k = s0; k < s1; k++) { let P = U.pl[k]; let d = dot(P.xyz, q) - P.w; if (d > d1) { d1 = d; n1 = P.xyz; } }
  if (d1 > U.r) { return far; } if (d1 <= 0.0) { return vec4f(n1, d1); }
  // (past an edge the nearest place is on the edge, past a corner the corner: the side it is furthest off, then the next)
  var x = q - d1 * n1; var d2 = 1e-5; var n2 = vec3f(0.0); var D2 = 0.0; for (var k = s0; k < s1; k++) { let P = U.pl[k]; let d = dot(P.xyz, x) - P.w; if (d > d2) { d2 = d; n2 = P.xyz; D2 = P.w; } } if (d2 <= 1e-5) { return vec4f(n1, d1); }
  let cc = dot(n1, n2); let e2 = dot(n2, q) - D2; let de = max(1e-4, 1.0 - cc * cc); let a = max(0.0, (d1 - cc * e2) / de); let b = max(0.0, (e2 - cc * d1) / de); x = q - a * n1 - b * n2;
  var d3 = 1e-5; var n3 = vec3f(0.0); for (var k = s0; k < s1; k++) { let P = U.pl[k]; let d = dot(P.xyz, x) - P.w; if (d > d3) { d3 = d; n3 = P.xyz; } } if (d3 > 1e-5) { x -= d3 * n3; }
  let w = q - x; let d = length(w); if (d < 1e-6) { return vec4f(n1, d1); } return vec4f(w / d, d);
}

${soil ? `const SOIL = array<vec4f, ${soil.length}>(${soil.map((q) => `vec4f(${[q.mu, q.grip, q.cling, q.mass].map((v) => v.toFixed(4)).join(', ')})`).join(', ')});   // rubbing, grip, cling (N), weight
const STEEL = array<vec2f, ${soil.length}>(${soil.map((q) => `vec2f(${q.steel.toFixed(4)}, ${q.stick.toFixed(4)})`).join(', ')});   // rubbing on steel, how hard it sticks to it (N)
const REACH = 0.05;
const GLUE = array<f32, ${soil.length}>(${soil.map((q) => (q.glue || 0).toFixed(4)).join(', ')});   // what holds a clod together, N` : ''}
var<private> Fo: vec3f; var<private> To: vec3f; var<private> Fn: f32;
// one touch: n out of the other thing, deep how far in, rel this ball's skin against it; e the friction spring so far. Gives back the spring
${soil ? 'var<private> sf: f32 = 1.0;   // (light lumps, like snow, meet softly: a contact as stiff as a stone\'s would fling them about for ever)\n' : ''}fn touch(n: vec3f, deep: f32, rel: vec3f, e: vec3f, mu: f32, k: f32, c: f32, kt: f32, ct: f32) -> vec3f {
  let vn = dot(rel, n); let fn0 = max(0.0, k * deep * (1.0 - U.zs.z * smoothstep(0.02, 0.25, vn)) - c * vn);   // (zs.z: dirt crushes, so a pinched lump let go has next to no spring left in it and can't shoot off)
  let vt = rel - vn * n; var x = e - dot(e, n) * n + vt * U.dt; var ft = -kt * x - ct * vt; let l = length(ft); let most = mu * fn0;
  if (l > most) { ft *= most / max(l, 1e-9); x = -(ft + ct * vt) / kt; }
  Fn = fn0; Fo += fn0 * n + ft; To += cross(-U.r * n, ft); return x;
}
// grip: two uneven lumps that touch can't roll on each other until the turning force passes most (their flats and corners
// hold). w how fast they turn against each other, e the rolling spring so far. Gives back the spring
fn hold(w: vec3f, e: vec3f, most: f32) -> vec3f {
  let kr = ${SF}0.5 * U.kt * U.r * U.r; let cr = ${SF}0.5 * U.ct * U.r * U.r; var x = e + w * U.dt; var t = -kr * x - cr * w; let l = length(t); if (l > most) { t *= most / max(l, 1e-12); x = -(t + cr * w) / kr; } To += t; return x;
}
${nap ? `// does any steel touch a ball here (or come within gap of it): the bucket, the tracks and belly, the truck
fn struck(p: vec3f, gap: f32) -> bool {
  let hit = U.r + gap; let rel = p - B.P.xyz; let q = vec3f(dot(rel, B.ex.xyz), dot(rel, B.ey.xyz), dot(rel, B.ez.xyz));
  if (length(q - U.cen) < U.bound) { let zi = U.zs.x; let zo = U.zs.y; for (var s = 0u; s < U.ns; s++) { if (plate(s * 4u, 4u, -zo, zo, q).w < hit) { return true; } }
    let side = select(vec2f(-zo, -zi), vec2f(zi, zo), q.z > 0.0); if (plate(U.ns * 4u, U.nh, side.x, side.y, q).w < hit) { return true; } for (var s = 0u; s < 4u; s++) { if (plate(U.ns * 4u + U.nh, U.nt, U.teeth[s].x, U.teeth[s].y, q).w < hit) { return true; } } }
  let mr = p - B.mo.xyz; if (U.trk.y > 0.5 && dot(mr, mr) < 9.0) { let m = vec3f(dot(mr, B.mx.xyz), dot(mr, B.my.xyz), dot(mr, B.mz.xyz)); if (m.y < 1.0 + U.r && under(m).w < hit) { return true; } }
  if (U.pr[0].y > 0.5) { for (var j = 0u; j < 3u; j++) { let rl = p - Q.part[6u * j].xyz; let q3 = vec3f(dot(rl, Q.part[6u * j + 1u].xyz), dot(rl, Q.part[6u * j + 2u].xyz), dot(rl, Q.part[6u * j + 3u].xyz)); let c = q3 - U.ps[j].xyz; let m = U.ps[j].w + U.r; if (dot(c, c) > m * m) { continue; } for (var i2 = u32(U.pr[j].x); i2 < u32(U.pr[j].y); i2++) { if (solid(i2, q3).w < hit) { return true; } } } }
  return false;
}` : ''}
// the tracks (and the belly between them), seen from the machine: how far a place is off them, and which way is out
fn under(m: vec3f) -> vec4f { let sd = select(vec2f(-U.trk.w, -U.trk.z), vec2f(U.trk.z, U.trk.w), m.z > 0.0); let t = plate(u32(U.trk.x), u32(U.trk.y), sd.x, sd.y, m);${belly ? ` let b = plate(u32(U.trk.x + U.trk.y), 4u, ${(-belly.z).toFixed(3)}, ${belly.z.toFixed(3)}, m); if (b.w < t.w) { return b; }` : ''} return t; }
@compute @workgroup_size(64) fn go(@builtin(global_invocation_id) id: vec3u) {
  ${nap ? `if (id.x >= atomicLoad(&G[${LB}u])) { return; } let i = atomicLoad(&G[${LB + 4}u + id.x]);` : 'let i = id.x; if (i >= U.n) { return; }'} var a = A[i];${nap ? `
  if (a.p.w > 2.5) { O[i] = a; return; } var load = false;${world ? ` let zm = a.p.xz - Q.mp.xy; let zb = a.p.xz - B.P.xz; let zone = dot(zm, zm) < ${(world.near ** 2).toFixed(2)} || dot(zb, zb) < ${(world.bucket ** 2).toFixed(2)};` : ''}
  ${soil ? `let rock = (u32(a.v.w + 0.5) >> 6u) >= ${FIRST}u; let ro = select(0u, (u32(a.v.w + 0.5) >> 6u) - ${FIRST}u, rock); var arm0 = vec3f(0.0); let slept = rock && B.rk[ro].v.w > 50.0;   // (a rock's lump: where the rock has it. a.q holds its place in the rock)
  if (rock) { arm0 = roll(B.rk[ro].q, a.q.xyz / a.q.w); a.p = vec4f(B.rk[ro].p.xyz + arm0, select(0.0, 1.0, slept)); a.v = vec4f(B.rk[ro].v.xyz + cross(B.rk[ro].w.xyz, arm0), a.v.w); a.w = vec4f(B.rk[ro].w.xyz, a.w.w); }` : ''}
  if (a.p.w > 0.5) { var up = Q.P.w > 0.5 && struck(a.p.xyz, 0.006);
    if (!up) { for (var s = 0u; s < ${K}u; s++) { let e = L[2u * (i * ${K}u + s)]; if (e.w < 0.0) { break; } let b = A[u32(e.w)]; if (b.p.w > 0.5) { continue; } let l = length(apart(a.p.xyz, b.p.xyz)); if (${soil ? '(l < 2.02 * U.r || L[2u * (i * ' + K + 'u + s) + 1u].w > 0.0)' : 'l < 2.02 * U.r'} && (dot(b.v.xyz, b.v.xyz) > ${(nap.wake ** 2).toFixed(6)} || (2.0 * U.r - l) * U.k > ${nap.push.toFixed(1)} * U.m * 9.81)) { up = true; break; } } }
    ${world ? 'up = up && zone; // (past the loaded ground nothing may wake: there is nothing beyond it to lean on)\n    ' : ''}if (!up) { a.w.w = max(0.0, a.w.w - 0.125); O[i] = a; return; } a.p.w = 0.0; a.w.w = 0.0; }` : ''} ${soil ? 'let mine = u32(a.v.w + 0.5); let kind = mine & 31u; let clod = mine >> 6u; var ties = 0u; var outer = false; let me = SOIL[kind]; let wt = U.m * me.w; let turn = U.inert * me.w; var deep = 0.0; var inSteel = 0.0;' : ''} ${soil ? '' : `if (a.v.w > 0.0) { var b = a; b.v.w = a.v.w - U.dt; if (b.v.w <= 0.0) { b.v.w = 0.0; b.p.x -= 50.0; } O[i] = b; return; }`}   // (a ball waiting its turn to be poured, kept 50 m off)
  let p = a.p.xyz; let v = a.v.xyz; let w = a.w.xyz; let R = U.r; Fo = vec3f(0.0); To = vec3f(0.0);
  for (var s = 0u; s < ${K}u; s++) { let o = 2u * (i * ${K}u + s); let e = L[o]; if (e.w < 0.0) { break; } let b = A[u32(e.w)]; let d = apart(p, b.p.xyz); let l = length(d);
${soil ? `    let yours = u32(b.v.w + 0.5); let you = SOIL[yours & 31u]; let l0 = L[o + 1u].w;
    if (l0 > 0.0) { if (clod > 0u && (yours >> 6u) == clod && l > 1e-6) {   // glued: a spring that pulls as well as pushes, and can't slip or roll, until it is pulled, sheared, bent or crushed past what holds it
        let s2 = 0.5 * clamp(min(me.w, you.w) / 0.7, 0.05, 1.0); let c2 = 0.15 * s2; let n = d / l; let rel = v - b.v.xyz - R * cross(w + b.w.xyz, n); let vn = dot(rel, n); let vt = rel - vn * n; let x = e.xyz - dot(e.xyz, n) * n + vt * U.dt; let tw = w - b.w.xyz; let kr = 0.5 * U.kt * R * R; let x2 = L[o + 1u].xyz + tw * U.dt;
        let strain = s2 * (max(U.k * (l - l0), 0.35 * U.k * (l0 - l)) + 0.6 * U.kt * length(x) + 0.6 * kr / R * length(x2));
        if (strain < min(GLUE[kind], GLUE[yours & 31u])) { let ft = -s2 * U.kt * x - c2 * U.ct * vt; Fo += (s2 * U.k * (l0 - l) - c2 * U.c * vn) * n + ft; To += cross(-R * n, ft) - s2 * kr * x2 - c2 * 0.5 * U.ct * R * R * tw;   // (a lump in the middle of a clod has a dozen of these: with more damping than this the small steps overshoot and the clod shakes itself to bits)
          L[o] = vec4f(x, e.w); L[o + 1u] = vec4f(x2, l0); ties++; continue; } }
      L[o] = vec4f(0.0, 0.0, 0.0, e.w); L[o + 1u] = vec4f(0.0); continue; }
    sf = clamp(min(me.w, you.w) / 0.7, 0.0, 1.0); let cling = min(me.z, you.z) * clamp(1.0 - (l - 2.0 * R) / (REACH * R), 0.0, 1.0); if (cling > 0.0 && l > 1e-6) { Fo -= cling * d / l; } deep = max(deep, 2.0 * R - l);\n` : ''}    if (l < 2.0 * R && l > 1e-6) { let n = d / l;${soil ? ' outer = true;' : ''}${nap ? ` load = load || (2.0 * R - l) * U.k > ${nap.push.toFixed(1)} * U.m * 9.81;` : ''} L[o] = vec4f(touch(n, 2.0 * R - l, v - b.v.xyz - R * cross(w + b.w.xyz, n), e.xyz, ${soil ? '0.5 * (me.x + you.x)' : 'U.muB'}, ${SF}U.k, ${SF}U.c, ${SF}U.kt, ${SF}U.ct), e.w);
      if (U.grip > 0.0) { L[o + 1u] = vec4f(hold(w - b.w.xyz, L[o + 1u].xyz, ${soil ? '0.5 * (me.y + you.y)' : 'U.grip'} * R * Fn), 0.0); } }
    else if (any(e.xyz != vec3f(0.0)) || any(L[o + 1u] != vec4f(0.0))) { L[o] = vec4f(0.0, 0.0, 0.0, e.w); L[o + 1u] = vec4f(0.0); } }
  // the pit and the yard: 0 the ground under it, 1 and 2 the walls
  var n: array<vec4f, ${BS}>; var brake = 0.0; let h = i * ${BS}u; let qx = abs(p.x) - U.hx; let qz = abs(p.z) - U.hz; let sx = vec3f(-sign(p.x), 0.0, 0.0); let sz = vec3f(0.0, 0.0, -sign(p.z));
  // (the near side of the pit is a sheet of glass, and in front of it the ground is as low as the pit's floor, as it is drawn)
  let back = -U.hz - p.z; let gz = p.z - U.hz - 0.01; let gd = abs(gz) - 0.01; let gs = vec3f(0.0, 0.0, sign(gz));
  if (U.tall > 0.5) { ${land ? `let gr = ground(p.xz); let gu = normalize(vec3f(-gr.y, 1.0, -gr.z)); n[0] = vec4f(gu, min(R - (p.y - gr.x) * gu.y, 0.6 * R));   // (and a cut wall beside it: where the ground one radius away stands higher than its middle)
    if (p.y > gr.x) { for (var s = -1.0; s < 2.0; s += 2.0) { let a = ground(p.xz + vec2f(s * R, 0.0)).x; if (a > p.y) { n[1] = vec4f(-s, 0.0, 0.0, min(R * (a - p.y) / (a - gr.x), 0.6 * R)); } let b = ground(p.xz + vec2f(0.0, s * R)).x; if (b > p.y) { n[2] = vec4f(0.0, 0.0, -s, min(R * (b - p.y) / (b - gr.x), 0.6 * R)); } } } }` : 'n[0] = vec4f(0.0, 1.0, 0.0, R - (p.y - U.y0));'}${land ? '' : fence ? `   // (a fence so high round the field: a ball bumps it from either side, and goes over the top)
    ${world ? 'let wp = p.xz + U.org.xz; let qx = abs(wp.x) - U.hx; let qz = abs(wp.y) - U.hz; let sx = vec3f(-sign(wp.x), 0.0, 0.0); let sz = vec3f(0.0, 0.0, -sign(wp.y));' : ''} if (p.y < ${fence.toFixed(2)}) { if (qz < 0.0) { n[1] = select(vec4f(sx, R + qx), vec4f(-sx, R + 0.12 - qx), qx > 0.06); } if (qx < 0.0) { n[2] = select(vec4f(sz, R + qz), vec4f(-sz, R + 0.12 - qz), qz > 0.06); } } }` : per ? ' }' : ' n[1] = vec4f(sx, R + qx); n[2] = vec4f(sz, R + qz); }'}
${shut ? `  else if (qx < 0.0 && qz < 0.0) { n[0] = vec4f(0.0, 1.0, 0.0, R - (p.y - U.y0));
    if (p.y < 0.0) { n[1] = vec4f(sx, R + qx); n[2] = vec4f(sz, R + qz); }
    else { let dx = length(vec2f(qx, p.y)); n[1] = vec4f((sx * -qx + vec3f(0.0, p.y, 0.0)) / max(dx, 1e-6), R - dx); let dz = length(vec2f(qz, p.y)); n[2] = vec4f((sz * -qz + vec3f(0.0, p.y, 0.0)) / max(dz, 1e-6), R - dz); } }
  else if (p.y < 0.0 && max(qx, qz) < -p.y) { if (qx > qz) { n[1] = vec4f(sx, R + qx); } else { n[2] = vec4f(sz, R + qz); } }
  else { n[0] = vec4f(0.0, 1.0, 0.0, R - p.y); }` : `  else if (qx < 0.0 && back < 0.0) { n[0] = vec4f(0.0, 1.0, 0.0, R - (p.y - U.y0));
    if (p.y < 0.0) { n[1] = vec4f(sx, R + qx); if (gz > -U.hz) { n[2] = vec4f(gs, R - gd); } else { n[2] = vec4f(0.0, 0.0, 1.0, R + back); } }
    else { let dx = length(vec2f(qx, p.y)); n[1] = vec4f((sx * -qx + vec3f(0.0, p.y, 0.0)) / max(dx, 1e-6), R - dx);
      if (gz > -U.hz) { let e = max(gd, 0.0); let dz = length(vec2f(e, p.y)); n[2] = vec4f((gs * e + vec3f(0.0, p.y, 0.0)) / max(dz, 1e-6), R - dz); } else { let dz = length(vec2f(back, p.y)); n[2] = vec4f((vec3f(0.0, 0.0, -back) + vec3f(0.0, p.y, 0.0)) / max(dz, 1e-6), R - dz); } } }
  else if (p.y < 0.0 && max(qx, back) < -p.y) { if (qx > back) { n[1] = vec4f(sx, R + qx); } else { n[2] = vec4f(0.0, 0.0, 1.0, R + back); } }
  else { n[0] = vec4f(0.0, 1.0, 0.0, R - p.y); }`}
${soil ? '  sf = clamp(me.w / 0.7, 0.0, 1.0); if (rock) { sf = min(3.0, B.rk[ro].i.x); }\n' : ''}  for (var s = 0u; s < 3u; s++) { if (n[s].w > 0.0) { H[h + s] = vec4f(touch(n[s].xyz, n[s].w, v - R * cross(w, n[s].xyz), H[h + s].xyz, U.muP, ${SF}2.0 * U.k, ${SF}U.c * 2.0, ${SF}2.0 * U.kt, ${SF}2.0 * U.ct), 1.0); } else if (H[h + s].w != 0.0) { H[h + s] = vec4f(0.0); } }
  // the steel: 3 the curved shell, 4 a side plate, 5 a tooth (the deepest plate of each kind)
  ${soil ? 'if (rock) { sf = B.rk[ro].i.x; }' : ''}
  let rel = p - B.P.xyz; let q = vec3f(dot(rel, B.ex.xyz), dot(rel, B.ey.xyz), dot(rel, B.ez.xyz)); n[3] = vec4f(0.0); n[4] = vec4f(0.0); n[5] = vec4f(0.0);
  if (length(q - U.cen) < U.bound) { var d3 = 1.0; var d4 = 1.0; var d5 = 1.0; let zi = U.zs.x; let zo = U.zs.y;
    for (var s = 0u; s < U.ns; s++) { let t = plate(s * 4u, 4u, -zo, zo, q); if (t.w < d3) { d3 = t.w; n[3] = vec4f(t.xyz, R - t.w); } }
    let side = select(vec2f(-zo, -zi), vec2f(zi, zo), q.z > 0.0); let f = plate(U.ns * 4u, U.nh, side.x, side.y, q); if (f.w < d4) { n[4] = vec4f(f.xyz, R - f.w); }
    for (var s = 0u; s < 4u; s++) { let t = plate(U.ns * 4u + U.nh, U.nt, U.teeth[s].x, U.teeth[s].y, q); if (t.w < d5) { d5 = t.w; n[5] = vec4f(t.xyz, R - t.w); } } }
  // the tracks: 6, the one on this side
  n[6] = vec4f(0.0); let mr = p - B.mo.xyz; if (U.trk.y > 0.5 && dot(mr, mr) < 9.0) { let m = vec3f(dot(mr, B.mx.xyz), dot(mr, B.my.xyz), dot(mr, B.mz.xyz)); if (m.y < 1.0 + R) { let t = under(m); n[6] = vec4f(t.xyz, R - t.w); } }
  if (n[6].w > 0.0) { let o = n[6].xyz; let u = o.x * B.mx.xyz + o.y * B.my.xyz + o.z * B.mz.xyz; let arm = mr - u * (R - n[6].w); let vs = vec3f(B.mx.w, B.mo.w, B.mz.w) + cross(B.mW.xyz, arm) + select(Q.belt.x, Q.belt.y, dot(mr, B.mz.xyz) > 0.0) * (o.y * B.mx.xyz - o.x * B.my.xyz); let f0 = Fo;   // (the belt runs round: along the top forward, down the front)
    H[h + 6u] = vec4f(touch(u, n[6].w, v - R * cross(w, u) - vs, H[h + 6u].xyz, U.muP, ${SF}2.0 * U.k, ${SF}U.c * 2.0, ${SF}2.0 * U.kt, ${SF}2.0 * U.ct), 1.0); let f = f0 - Fo; let t = cross(arm, f);
    for (var a = 0u; a < 3u; a++) { atomicAdd(&sum[8u + a], i32(round(f[a] * ${SCALE}.0))); atomicAdd(&sum[11u + a], i32(round(t[a] * ${SCALE}.0))); } }
  else if (H[h + 6u].w != 0.0) { H[h + 6u] = vec4f(0.0); }
  for (var s = 3u; s < 6u; s++) { if (n[s].w > ${soil ? '-REACH * R && dot(n[s].xyz, n[s].xyz) > 0.5' : '0.0'}) { let o = n[s].xyz; let u = o.x * B.ex.xyz + o.y * B.ey.xyz + o.z * B.ez.xyz; let arm = rel - u * (R - n[s].w); let vs = B.V.xyz + cross(B.W.xyz, arm); let f0 = Fo;
      H[h + s] = vec4f(touch(u, n[s].w, v - R * cross(w, u) - vs, H[h + s].xyz, ${soil ? 'STEEL[kind].x' : 'U.muS'}, ${SF}2.0 * U.k, ${SF}U.c * 2.0, ${SF}2.0 * U.kt, ${SF}2.0 * U.ct), 1.0); brake += ${soil ? 'me.y' : 'U.grip'} * R * Fn;${soil ? ' Fo -= STEEL[kind].y * (1.0 - Q.belt.z) * clamp(1.0 + n[s].w / (REACH * R), 0.0, 1.0) * u; inSteel = max(inSteel, n[s].w);' : ''}
      let f = f0 - Fo; let t = cross(arm, f); atomicAdd(&sum[0], i32(round(f.x * ${SCALE}.0))); atomicAdd(&sum[1], i32(round(f.y * ${SCALE}.0))); atomicAdd(&sum[2], i32(round(f.z * ${SCALE}.0))); atomicAdd(&sum[3], i32(round(t.x * ${SCALE}.0))); atomicAdd(&sum[4], i32(round(t.y * ${SCALE}.0))); atomicAdd(&sum[5], i32(round(t.z * ${SCALE}.0))); }
    else if (H[h + s].w != 0.0) { H[h + s] = vec4f(0.0); } }
  // the truck: the three solids of it this ball is deepest in, each its own friction spring (7 to 9, remembered by the solid's number)
  if (U.pr[0].y > 0.5) { var tn: array<vec4f, 3>; var ti = vec3f(0.0); var tj: array<u32, 3>; tn[0] = vec4f(0.0); tn[1] = vec4f(0.0); tn[2] = vec4f(0.0);
    for (var j = 0u; j < 3u; j++) { let rl = p - Q.part[6u * j].xyz; let q3 = vec3f(dot(rl, Q.part[6u * j + 1u].xyz), dot(rl, Q.part[6u * j + 2u].xyz), dot(rl, Q.part[6u * j + 3u].xyz)); let c = q3 - U.ps[j].xyz; let m = U.ps[j].w + R; if (dot(c, c) > m * m) { continue; }
      for (var i2 = u32(U.pr[j].x); i2 < u32(U.pr[j].y); i2++) { let t = solid(i2, q3); let deep = R - t.w; if (deep <= 0.0) { continue; } var to = 3u; var low = deep;
        for (var k = 0u; k < 3u; k++) { if (tn[k].w > 0.0 && tj[k] == j && dot(tn[k].xyz, t.xyz) > 0.97) { to = select(3u, k, deep > tn[k].w); low = -1.0; break; } }   // (two solids one behind the other, the same way out: one touch)
        if (low >= 0.0) { for (var k = 0u; k < 3u; k++) { if (tn[k].w < low) { low = tn[k].w; to = k; } } }
        if (to < 3u) { tn[to] = vec4f(t.xyz, deep); ti[to] = f32(i2 + 1u); tj[to] = j; } } }
    var was: array<vec4f, 3>; for (var k = 0u; k < 3u; k++) { was[k] = H[h + 7u + k]; }
    for (var k = 0u; k < 3u; k++) { if (tn[k].w <= 0.0) { if (was[k].w != 0.0) { H[h + 7u + k] = vec4f(0.0); } continue; } var e = vec3f(0.0); for (var o = 0u; o < 3u; o++) { if (was[o].w == ti[k]) { e = was[o].xyz; } }
      let b = 6u * tj[k]; let o = tn[k].xyz; let u = o.x * Q.part[b + 1u].xyz + o.y * Q.part[b + 2u].xyz + o.z * Q.part[b + 3u].xyz; let arm = p - Q.part[b].xyz - u * (R - tn[k].w); let vs = Q.part[b + 4u].xyz + cross(Q.part[b + 5u].xyz, arm);
      H[h + 7u + k] = vec4f(touch(u, tn[k].w, v - R * cross(w, u) - vs, e, U.muS, ${SF}2.0 * U.k, ${SF}U.c * 2.0, ${SF}2.0 * U.kt, ${SF}2.0 * U.ct), ti[k]); } }
  ${soil ? `if (rock) { let t = cross(arm0, Fo) + To; let o = 16u + 8u * ro; for (var k = 0u; k < 3u; k++) { atomicAdd(&sum[o + k], i32(round(Fo[k] * ${SCALE}.0))); atomicAdd(&sum[o + 3u + k], i32(round(t[k] * ${4 * SCALE}.0))); } if (slept || n[3].w > 0.0 || n[4].w > 0.0 || n[5].w > 0.0 || n[6].w > 0.0) { atomicAdd(&sum[o + 6u], 1); } if (n[0].w > 0.0) { atomicAdd(&sum[o + 7u], 1); } O[i] = Ball(vec4f(p, 0.0), a.v, vec4f(w, 10.0), a.q); return; }   // (it only says what pushes it: rig moves the whole rock)` : ''}
  // (ground is not glass: a ball rolling on it slows, 0.1 of its weight)
  var wn = w + To / ${TU} * U.dt; if (brake > 0.0) { let d = wn - B.W.xyz; let l = length(d); wn = B.W.xyz + d * max(0.0, l - brake / ${TU} * U.dt) / max(l, 1e-9); }   // (grip against the steel)
  let wl = length(wn); let rr = select(0.0, max(0.1, 2.5 * ${soil ? 'me.y' : 'U.grip'}) * ${SF}2.0 * U.k * n[0].w * R / ${TU} * U.dt, n[0].w > 0.0);
  ${soil ? 'var' : 'let'} v1 = (v + (Fo / ${WT} + U.g.xyz) * U.dt) * U.drag${soil ? ' * mix(0.997, 1.0, clamp(me.w / 0.7, 0.0, 1.0))' : ''}${world ? ' * select(0.97, 1.0, zone || all(Fo == vec3f(0.0)))' : ''};${soil ? ' if (any(Fo != vec3f(0.0))) { let pb = p - B.P.xyz; let vb = select(vec3f(0.0), B.V.xyz + cross(B.W.xyz, pb), dot(pb, pb) < 4.8); let was = length(v - vb); let now = length(v1 - vb); let top = max(select(3.0, 1.5, deep > 0.2 * R || inSteel > 0.1 * R), was + select(0.0, 20.0 * U.dt, ties > 0u)); if (now > top) { v1 = vb + (v1 - vb) * (top / now); } }   // (clods hardly bounce: touching can slow one, or bring it along, never fling it. One that came loose where another was landing, or got caught on the thin rim of a side plate, is eased out. All seen from the bucket near the bucket, or it could not carry them; a clod is always touching itself, so its lumps may still speed up as fast as a fall does)\n ' : ''} ${soil ? 'var' : 'let'} w1 = wn * (max(0.0, wl - rr) / max(wl, 1e-9)) * U.spin;${soil ? ' if (ties > 0u && (outer || n[0].w > 0.0) && dot(v1, v1) < 0.09) { v1 *= 0.985; w1 *= 0.985; }   // (clods lying against something and hardly moving bite into each other and stop)\n ' : ''} let r = a.q; let dq = 0.5 * U.dt * vec4f(w1 * r.w + cross(w1, r.xyz), -dot(w1, r.xyz));
${soil ? '  let tag = f32(select(kind, (mine & 31u) | (clod << 6u), ties > 0u));   // (with nothing left to hold it, it is no longer part of a clod)\n' : ''}${nap ? `  // at rest for a while, nothing pressing hard and no steel near: asleep
${soil ? '  let calm = select(1.0, 4.0, ties > 0u && (outer || n[0].w > 0.0));   // (a piece lying against others may tremble a little more and still count as at rest)\n' : ''}  var still = a.w.w + U.dt; if (${world ? '(zone || dot(v1, v1) > 0.09) && (' : '('}dot(v1, v1) > ${(nap.rest ** 2).toFixed(6)}${soil ? ' * calm' : ''} || dot(w1, w1) * R * R > ${(nap.rest ** 2).toFixed(6)}${soil ? ' * calm' : ''} || load || n[3].w > 0.0 || n[4].w > 0.0 || n[5].w > 0.0 || n[6].w > 0.0 || length(q - U.cen) < U.bound)) { still = 0.0; }
  if (still > ${nap.after.toFixed(3)}) { O[i] = Ball(vec4f(p, 1.0), vec4f(0.0${soil ? ', 0.0, 0.0, tag' : ''}), vec4f(0.0, 0.0, 0.0, 10.0), r); return; }   // (w.w: it stays on the list a little longer, until both copies of it and of its touches agree)
  O[i] = Ball(vec4f(p + v1 * U.dt, 0.0), vec4f(v1, ${soil ? 'tag' : '0.0'}), vec4f(w1, still), normalize(r + dq));` : '  O[i] = Ball(vec4f(p + v1 * U.dt, 0.0), vec4f(v1, 0.0), vec4f(w1, 0.0), normalize(r + dq));'}
}

// The machine itself, before each small step: 21.7 t standing on its two tracks, which push up but can't pull down, so a
// track comes off the ground when the bucket is pushed down hard enough. On it act the balls' push on the bucket, the
// ground's push on the steel where it bears on the pit floor or the yard, and the arm's own weight being sped up or stopped
fn yawed(v: vec3f) -> vec3f { return vec3f(v.x * Q.mp.z + v.z * Q.mp.w, v.y, v.z * Q.mp.z - v.x * Q.mp.w); }   // (turned to the machine's heading)
fn spin2(p: f32, q: f32, v: vec3f) -> vec3f { let cr = cos(q); let sr = sin(q); let cp = cos(p); let sp = sin(p); let y1 = v.y * cr - v.z * sr; return yawed(vec3f(v.x * cp - y1 * sp, v.x * sp + y1 * cp, v.y * sr + v.z * cr)); }
fn bend(t: f32, e: vec3f, v: vec3f) -> vec3f { return v * cos(t) + cross(e, v) * sin(t) + e * dot(e, v) * (1.0 - cos(t)); }
${soil ? `// the rocks, before each small step: each one moved by all that pushed its lumps in the last. Asleep once it has hardly moved for a third of a second and no steel is on it
fn rocks() { for (var r = 0u; r < min(${ROCKS}u, u32(Q.belt.w)); r++) { let o = 16u + 8u * r; var f = vec3f(0.0); var t = vec3f(0.0); for (var k = 0u; k < 3u; k++) { f[k] = f32(atomicExchange(&sum[o + k], 0)) / ${SCALE}.0; t[k] = f32(atomicExchange(&sum[o + 3u + k], 0)) / ${4 * SCALE}.0; } let woke = atomicExchange(&sum[o + 6u], 0); let lies = atomicExchange(&sum[o + 7u], 0);
    let m = B.rk[r].p.w; if (m <= 0.0) { continue; } var still = B.rk[r].v.w; if (still > 50.0) { if (woke == 0) { continue; } still = 0.0; } var v = (B.rk[r].v.xyz + (f / m + U.g.xyz) * U.dt) * 0.9999; let s = length(v); if (s > 7.0) { v *= 7.0 / s; } var w = (B.rk[r].w.xyz + t / B.rk[r].i.y * U.dt) * select(0.9999, 0.997, lies > 0); let l = length(w); if (l > 15.0) { w *= 15.0 / l; }
    if (woke > 0 || s > 0.05 || l > 0.2) { still = 0.0; } else { still += U.dt; } if (still > 0.33) { B.rk[r].v = vec4f(0.0, 0.0, 0.0, 99.0); B.rk[r].w = vec4f(0.0); continue; } let q = B.rk[r].q; B.rk[r].v = vec4f(v, still); B.rk[r].w = vec4f(w, 0.0); B.rk[r].p = vec4f(B.rk[r].p.xyz + v * U.dt, m); B.rk[r].q = normalize(q + 0.5 * U.dt * vec4f(w * q.w + cross(w, q.xyz), -dot(w, q.xyz))); } }` : ''}
@compute @workgroup_size(1) fn rig() { ${soil ? 'rocks();' : ''}
  var F = vec3f(0.0); var M = vec3f(0.0); for (var i = 0u; i < 3u; i++) { F[i] = f32(atomicExchange(&sum[i], 0)) / ${SCALE}.0; M[i] = f32(atomicExchange(&sum[3u + i], 0)) / ${SCALE}.0; }
  var tF = vec3f(0.0); var tM = vec3f(0.0); for (var i = 0u; i < 3u; i++) { tF[i] = f32(atomicExchange(&sum[8u + i], 0)) / ${SCALE}.0; tM[i] = f32(atomicExchange(&sum[11u + i], 0)) / ${SCALE}.0; }
  // (firm subsoil gives way at about 60 kN under one corner or tooth: dropped teeth dig in, they don't ring like on concrete)
  var G = vec3f(0.0); let nf = u32(U.org.w);
  for (var i = 0u; i < nf; i++) { let f = U.feel[i].xyz; let arm = f.x * B.ex.xyz + f.y * B.ey.xyz + f.z * B.ez.xyz; let q = B.P.xyz + arm; let qx = abs(q.x) - U.hx; let back = ${shut ? 'abs(q.z) - U.hz' : '-U.hz - q.z'}; let inside = qx < 0.0 && back < 0.0;
    ${land ? 'let deep = ground(q.xz).x - q.y;' : 'if (!inside && max(qx, back) < -q.y) { continue; } let deep = select(0.0, U.y0, inside) - q.y;'} if (deep <= 0.0 || deep > 0.3) { continue; }
    let v = B.V.xyz + cross(B.W.xyz, arm); let up = clamp(U.zs.w * deep - 0.012 * U.zs.w * v.y, 0.0, YIELDS); let vt = vec3f(v.x, 0.0, v.z); let l = length(vt); let f1 = vec3f(0.0, up, 0.0) - vt * min(0.4 * up / max(l, 1e-6), 5e4); G += f1; M += cross(arm, f1); }
  F += G;${land ? ' F += Q.part[0].xyz; M += cross(Q.part[1].x * B.ex.xyz + Q.part[1].y * B.ey.xyz, Q.part[0].xyz);   // (what it takes to cut the ground, at the teeth)\n ' : ''} let F0 = F; let M0 = M;
  // the arm gives: oil and steel are a stiff, damped spring at the boom's foot (about 1.5 degrees at the most it can push), and the
  // machine only feels what comes through it
  var th = B.s.w; var vth = B.d.w; if (Q.foot.w > 0.0) { let e = B.ez.xyz; let ra = B.P.xyz - (B.mo.xyz + Q.foot.x * B.mx.xyz + Q.foot.y * B.my.xyz + Q.foot.z * B.mz.xyz); let Ia = 1.1e5; let ath = (dot(M + cross(ra, F), e) - Q.foot.w * th - 0.8 * sqrt(Q.foot.w * Ia) * vth) / Ia; vth += ath * U.dt; th = clamp(th + vth * U.dt, -0.12, 0.12);
    let rc = 0.5 * ra; let fi = -4140.0 * ath * cross(e, rc); F += fi; M += cross(rc - ra, fi) - e * ath * max(0.0, Ia - 4140.0 * dot(rc, rc)); }
  var y = B.s.x; var p = B.s.y; var q = B.s.z; var vy = B.d.x; var wp = B.d.y; var wr = B.d.z; let m = Q.com.w;
  if (U.org.y < 0.5) { let c = spin2(p, q, Q.com.xyz); let ax = yawed(vec3f(cos(p), sin(p), 0.0)); let az = yawed(vec3f(0.0, 0.0, 1.0)); let w0 = wr * ax + wp * az; var up = 0.0; let g0 = vec3f(Q.mp.x + c.x, 0.0, Q.mp.y + c.z); var t = M + cross(B.P.xyz - g0, F) + tM + cross(B.mo.xyz - g0, tF);
    let xs = array<f32, 10>(1.707, 1.322, 1.04, 0.622, 0.205, -0.224, -0.646, -1.059, -1.354, -1.731); let k = 1.4e6; let sag = m * 9.81 / (20.0 * k); let vo = vy - cross(w0, c).y;
    for (var i = 0u; i < 20u; i++) { let a = spin2(p, q, vec3f(xs[i % 10u], 0.0, select(-1.195, 1.195, i > 9u))); let deep = sag - y - a.y${land ? ' + ground(Q.mp.xy + a.xz).x' : ''}; if (deep <= 0.0) { continue; } let f = max(0.0, k * deep - 4e4 * (vo + cross(w0, a).y)); up += f; t += cross(vec3f(a.x - c.x, 0.0, a.z - c.z), vec3f(0.0, f, 0.0)); }
    let j = -m * spin2(p, q, Q.acc.xyz); t += cross(vec3f(0.0, y + c.y, 0.0), j); let h2 = m * (y + c.y) * (y + c.y);
    vy += (up + F.y + tF.y + j.y - m * 9.81) / m * U.dt; wp += dot(t, az) / (Q.I.y + h2) * U.dt; wr += dot(t, ax) / (Q.I.x + h2) * U.dt; let w1 = wr * ax + wp * az; y += (vy - cross(w1, c).y) * U.dt; p = clamp(p + wp * U.dt, -0.45, 0.45); q = clamp(q + wr * U.dt, -0.45, 0.45); }
  let ax = yawed(vec3f(cos(p), sin(p), 0.0)); let w = wr * ax + wp * yawed(vec3f(0.0, 0.0, 1.0)); let wd = w + vec3f(0.0, Q.mv.z, 0.0); let go0 = vec3f(Q.mv.x, 0.0, Q.mv.y); let o = vec3f(Q.mp.x, y, Q.mp.y); let es = Q.ez.xyz; let a = spin2(p, q, Q.foot.xyz + bend(th, es, Q.P.xyz - Q.foot.xyz)); let e = spin2(p, q, es);
  B.s = vec4f(y, p, q, th); B.d = vec4f(vy, wp, wr, vth); B.P = vec4f(o + a, 0.0); B.ex = vec4f(spin2(p, q, bend(th, es, Q.ex.xyz)), 0.0); B.ey = vec4f(spin2(p, q, bend(th, es, Q.ey.xyz)), 0.0); B.ez = vec4f(spin2(p, q, Q.ez.xyz), 0.0);
  let vo = vy - cross(w, spin2(p, q, Q.com.xyz)).y; B.V = vec4f(spin2(p, q, bend(th, es, Q.V.xyz)) + vec3f(0.0, vo, 0.0) + go0 + cross(wd, a) + vth * cross(e, a - spin2(p, q, Q.foot.xyz)), 0.0); B.W = vec4f(spin2(p, q, Q.W.xyz) + wd + vth * e, 0.0);
  B.mo = vec4f(o, vo); B.mx = vec4f(spin2(p, q, vec3f(1.0, 0.0, 0.0)), Q.mv.x); B.my = vec4f(spin2(p, q, vec3f(0.0, 1.0, 0.0)), 0.0); B.mz = vec4f(spin2(p, q, vec3f(0.0, 0.0, 1.0)), Q.mv.y); B.mW = vec4f(wd, 0.0);
  if (Q.acc.w > 0.5) { B.tF = vec4f(0.0); B.tM = vec4f(0.0); B.gF = vec4f(0.0); } B.tF += vec4f(F0, 0.0); B.tM += vec4f(M0, dot(M0, B.ez.xyz)); B.gF += vec4f(G, 0.0);
}
${nap ? '@compute @workgroup_size(64) fn rouse(@builtin(global_invocation_id) id: vec3u) { let i = id.x; if (i >= U.n) { return; } var b = A[i]; if (b.p.w < 1.5) { b.p.w = 0.0; b.w.w = 0.0; } O[i] = b; }' : ''}
${world ? `// the big yard: places are filled and emptied as the machine goes (out holds how many, then two lines each: the place, its number; its turn, or nothing to empty it)
@compute @workgroup_size(64) fn edit(@builtin(global_invocation_id) id: vec3u) { if (id.x >= u32(out[0].x)) { return; } let p = out[1u + 2u * id.x]; let q = out[2u + 2u * id.x]; let i = u32(p.w);
  let far = length(q);${soil ? ' let clod = round(far) - 1.0;' : ''} if (far > 0.3 && far < 0.8) { ${soil ? `let mr = u32(O[i].v.w + 0.5) >> 6u; if (far > 0.5 && O[i].p.w < 2.5 && mr >= ${FIRST}u) { B.rk[mr - ${FIRST}u].v.w = 0.0; }` : ''} if (O[i].p.w < 2.5) { if (far < 0.5) { O[i].p.w = 1.0; O[i].v = vec4f(0.0, 0.0, 0.0, O[i].v.w); O[i].w = vec4f(0.0, 0.0, 0.0, 10.0); } else { O[i].p.w = 0.0; O[i].w.w = 0.0; } } return; }   // (only woken, 0.6, or put to sleep, 0.4: it keeps its place, its turn and its glue)
  if (far < 0.3) { O[i] = Ball(vec4f(0.0, -500.0, 0.0, 3.0), vec4f(0.0), vec4f(0.0), vec4f(0.0, 0.0, 0.0, 1.0)); } else { O[i] = Ball(vec4f(p.xyz, ${land ? 'select(1.0, 0.0, fract(p.w) > 0.25)' : '1.0'}), vec4f(0.0${soil ? ', 0.0, 0.0, max(0.0, round((fract(p.w) - 0.5) * 64.0)) + select(0.0, 32.0 + 64.0 * clod, clod > 0.5)' : ''}), vec4f(0.0), q / far); }   // (soil: a lump's kind rides in its number, 0.5 and a 64th each; its clod's in how long its turn is)
  L[i * ${2 * K}u] = vec4f(0.0, 0.0, 0.0, -1.0); for (var s = 0u; s < ${BS}u; s++) { H[i * ${BS}u + s] = vec4f(0.0); } }
@compute @workgroup_size(64) fn shift(@builtin(global_invocation_id) id: vec3u) { let i = id.x; if (i >= U.n) { return; } var b = A[i]; if (b.p.w < 2.5) { b.p.x += out[0].x; b.p.z += out[0].z; } O[i] = b; if (i == 0u) { let d = vec4f(out[0].x, 0.0, out[0].z, 0.0); B.P += d; B.mo += d; } }
@compute @workgroup_size(64) fn some(@builtin(global_invocation_id) id: vec3u) { if (id.x >= atomicLoad(&G[${LB}u])) { return; } let i = atomicLoad(&G[${LB + 4}u + id.x]); var b = A[i]; ${soil ? `let mr = u32(b.v.w + 0.5) >> 6u; if (mr >= ${FIRST}u) { b.q = B.rk[mr - ${FIRST}u].q; b.p = vec4f(b.p.xyz, select(0.0, 1.0, B.rk[mr - ${FIRST}u].v.w > 50.0)); }` : ''} out[2u * id.x] = vec4f(b.p.xyz, select(length(b.v.xyz), -b.p.w, b.p.w > 0.5)); out[2u * id.x + 1u] = vec4f(b.q.xyz * select(1.0, -1.0, b.q.w < 0.0), ${soil ? 'select(f32(i), -1.0 - f32(i), b.v.w > 63.5)' : 'f32(i)'}); }   // (a number below 0: still in a clod)` : ''}
@compute @workgroup_size(64) fn pack(@builtin(global_invocation_id) id: vec3u) { let i = id.x; if (i >= U.n) { return; } out[2u * i] = vec4f(A[i].p.xyz, ${nap ? 'select(length(A[i].v.xyz), -A[i].p.w, A[i].p.w > 0.5)' : 'length(A[i].v.xyz)'}); out[2u * i + 1u] = A[i].q; }
`;

// shape: { shell: [quad...], hull: [...], tooth: [...], teethZ: [[z0, z1]...], zi, zo, cen, bound }   pit: { hx, hz, y0 }
export async function ballGpu({ cap, R, kg, shape, pit, HZ = 60, SUB = 64, every = 8, stiff = 1, mu = [0.45, 0.4, 0.52], bounce = 0.5, roll = 0.3, low = false, feelers = [], org = [0, 0, 0], bolted = false, grip = 0, crush = 0, tracks = null, give = 0, floor = 4e6, yields = 4e5, shut = false, parts = null, grid = [64, 32, 32], nap = null, fence = 0, per = 0, world = null, land = null, soil = null, stand = null }) { const K = touches(soil), feet = (c) => stand ? c.replace(/array<f32, 10>\(1\.7[^)]*\)/, `array<f32, 10>(${Array.from({ length: 10 }, (_, i) => (stand.x1 + (stand.x0 - stand.x1) * i / 9).toFixed(3)).join(', ')})`).replace('select(-1.195, 1.195,', `select(-${stand.z.toFixed(3)}, ${stand.z.toFixed(3)},`) : c;   // (stand: the ten places along each track that bear on the ground)

  const NC = grid[0] * grid[1] * grid[2];
  const ad = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: low ? 'low-power' : 'high-performance' }); if (!ad || ad.limits.maxStorageBuffersPerShaderStage < 9) return null;
  const dev = await ad.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 9 } }), errs = []; dev.onuncapturederror = (e) => { errs.push(e.error.message); console.error(e.error.message); };
  const ccw = (q) => { let a = 0; q.forEach((p, i) => { const b = q[(i + 1) % q.length]; a += p[0] * b[1] - b[0] * p[1]; }); return a > 0 ? q : q.slice().reverse(); };
  const verts = [...shape.shell.flatMap(ccw), ...ccw(shape.hull), ...ccw(shape.tooth), ...(tracks ? ccw(tracks.hull) : []), ...(tracks && tracks.belly ? ccw(tracks.belly.box) : [])], NV = verts.length, S = GPUBufferUsage, buf = (size, usage) => dev.createBuffer({ size, usage });
  const STO = S.STORAGE | S.COPY_DST | S.COPY_SRC, st = [0, 1].map(() => buf(cap * 64, STO)), li = [0, 1].map(() => buf(cap * K * 32, STO)), hi = buf(cap * BS * 16 + (land ? Math.ceil(land.nx * land.nz / 4) * 16 : 0), STO), gr = buf(NC * 4 * (1 + CAP) + 16 + (nap ? cap * 4 : 0), STO), ind = buf(16, S.INDIRECT | S.COPY_DST), su = buf(64 + (soil ? 32 * ROCKS : 0), STO), ou = buf(cap * 32, STO), ri = buf(256 + (soil ? 80 * ROCKS : 0), STO);
  const save = { st: buf(cap * 64, STO), li: buf(cap * K * 32, STO), hi: buf(cap * BS * 16, STO), ri: buf(256, STO) }, VO = 76 + 4 * NF, hulls = parts ? parts.flatMap((q) => q.solids) : [], sides = hulls.flatMap((q) => q.sides || []), MH = Math.max(1, hulls.length), MP = Math.max(1, sides.length), PU = VO * 4 + 16 * (NV + 6 + 2 * MH + MP), up = buf(PU, S.UNIFORM | S.COPY_DST), po = buf(512 * SUB, S.UNIFORM | S.COPY_DST);
  const V = GPUShaderStage.COMPUTE, lay = dev.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, buffer: { type: 'uniform' } }, { binding: 1, visibility: V, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 496 } }, ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((b) => ({ binding: b, visibility: V, buffer: { type: b === 2 || b === 5 ? 'read-only-storage' : 'storage' } }))] });
  const mod = dev.createShaderModule({ code: feet(WGSL(NV, MH, MP, shut, grid, nap, tracks && tracks.belly, fence, per, world, land && { ...land, base: cap * BS }, soil).replace("YIELDS", yields.toFixed(1))) }), inf = await mod.getCompilationInfo(); { const e = inf.messages.filter((m) => m.type === 'error'); if (e.length) throw new Error('balls: ' + e.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join(' | ')); }
  const layout = dev.createPipelineLayout({ bindGroupLayouts: [lay] }), pipe = {}; for (const e of ['clear', 'insert', 'look', 'go', 'rig', 'pack', ...(nap ? ['count', 'rouse'] : []), ...(world ? ['edit', 'shift', 'some'] : [])]) pipe[e] = await dev.createComputePipelineAsync({ layout, compute: { module: mod, entryPoint: e } });
  const bind = (a, l) => dev.createBindGroup({ layout: lay, entries: [up, { b: po, size: 496 }, st[a], st[1 - a], li[l], li[1 - l], hi, gr, su, ou, ri].map((b, i) => ({ binding: i, resource: b.b ? { buffer: b.b, size: b.size } : { buffer: b } })) }), bg = [[bind(0, 0), bind(0, 1)], [bind(1, 0), bind(1, 1)]];
  let n = 0, a = 0, l = 0, g = [0, -9.81, 0], tall = 0, drag = 1, loose = false, saved = null; const dt = 1 / HZ / SUB, dt0 = 1 / 60 / 64, k = stiff * kg * (0.2 / dt0) ** 2, beta = -Math.log(bounce) / Math.hypot(Math.PI, Math.log(bounce)), c = 2 * beta * Math.sqrt(kg / 2 * k);
  const params = () => { const b = new ArrayBuffer(PU), f = new Float32Array(b), u = new Uint32Array(b); u.set([n, shape.shell.length, shape.hull.length, shape.tooth.length]); f.set([R, dt, k, k * 0.5, c, c * 0.5, kg, 0.4 * kg * R * R, ...g, 0, pit.hx, pit.hz, pit.y0, tall, 2 * R + 0.02, dt * every, Math.exp(-roll * dt), drag, loose ? 0.3 : mu[0], mu[1], loose ? 0.3 : mu[2], shape.bound + R, ...shape.cen, loose ? 0 : grip, shape.zi, shape.zo, loose ? 0 : crush, floor, tracks ? NV - tracks.hull.length - (tracks.belly ? 4 : 0) : 0, tracks ? tracks.hull.length : 0, tracks ? tracks.z0 : 0, tracks ? tracks.z1 : 0], 4);
    shape.teethZ.forEach((z, i) => f.set(z, 40 + 4 * i)); verts.forEach((p, i) => f.set(p, VO + 4 * i)); f.set([org[0], bolted ? 1 : 0, org[2], Math.min(NF, feelers.length)], 72); feelers.slice(0, NF).forEach((p, i) => f.set(p, 76 + 4 * i));
    if (parts) { let i = 0, k = 0; const at = VO + 4 * NV; parts.forEach((q, j) => { f.set(q.ball, at + 4 * j); f.set([i, i + q.solids.length], at + 12 + 4 * j); for (const h of q.solids) { f.set(h.ball, at + 24 + 8 * i); f.set(h.wheel ? [h.wheel[0], h.wheel[1], 0, 1] : [k, h.sides.length, 0, 0], at + 28 + 8 * i); for (const p of h.sides || []) f.set(p, at + 24 + 8 * MH + 4 * k++); i++; } }); } dev.queue.writeBuffer(up, 0, b); };
  const zero = new Int32Array(8), pb = new Float32Array(128 * SUB), pool = [], ring = Array.from({ length: 8 }, () => new Float32Array(8 * cap)); let rk = 0, some = 0;   // (what a step gives back is good for the next 7 steps)
  // where the bucket is at each small step, a share s of the way from pose A to pose B: [place, x, y, z axes, speed, turning]
  let cv = null, acc = [0, 0, 0];
  const poses = (A, B) => { const T = 1 / HZ, v1 = A.com.map((x, i) => (B.com[i] - x) / T); acc = acc.map((x, i) => x + (Math.max(-6, Math.min(6, cv ? (v1[i] - cv[i]) / T : 0)) - x) * 0.5); cv = v1; const V = [0, 1, 2].map((i) => (B.P[i] - A.P[i]) / T), wa = (B.a - A.a) / T, wy = (B.yaw - A.yaw) / T, M0 = A.at || { x: org[0], z: org[2], h: 0 }, M1 = B.at || M0, vx = (M1.x - M0.x) / T, vz = (M1.z - M0.z) / T, wh = (M1.h - M0.h) / T;
    for (let s = 0; s < SUB; s++) { const t = s / SUB, an = A.a + (B.a - A.a) * t, y = A.yaw + (B.yaw - A.yaw) * t, ca = Math.cos(an), sa = Math.sin(an), cy = Math.cos(y), sy = Math.sin(y); pb.set([A.P[0] + V[0] * T * t, A.P[1] + V[1] * T * t, A.P[2] + V[2] * T * t, s % 4 ? 0 : 1, ca * cy, sa, -ca * sy, 0, -sa * cy, ca, sa * sy, 0, sy, 0, cy, 0, ...V, 0, wa * sy, wy, wa * cy, 0, ...A.com.map((x, i) => x + (B.com[i] - x) * t), B.kg, ...acc, s ? 0 : 1, ...B.I, 0, 0, ...A.foot.map((x, i) => x + (B.foot[i] - x) * t), give], 128 * s);
      if (B.roll !== undefined) { const r = A.roll + (B.roll - A.roll) * t, cr = Math.cos(r), sr = Math.sin(r), wr = (B.roll - A.roll) / T, o = 128 * s; for (let i = 0; i < 3; i++) { const e = pb[o + 8 + i], z = pb[o + 12 + i]; pb[o + 8 + i] = e * cr + z * sr; pb[o + 12 + i] = z * cr - e * sr; pb[o + 20 + i] += wr * pb[o + 4 + i]; } }   // (a dozer's blade also tilts: right side down is +)
      const h = M0.h + wh * T * t; pb.set([M0.x + vx * T * t, M0.z + vz * T * t, Math.cos(h), Math.sin(h), vx, vz, wh, 0, ...(B.belt || [0, 0]), B.shake || 0, B.rocks || 0], 128 * s + 40); if (land && B.cut) pb.set([...B.cut, 0, B.tip[0], B.tip[1], 0, 0], 128 * s + 52); if (parts && B.truck) for (let j = 0; j < 3; j++) pb.set(mid(A.truck[j], B.truck[j], t, T), 128 * s + 52 + 24 * j); } dev.queue.writeBuffer(po, 0, pb); };
  // a truck part a share t of the way from pose a to pose b ({ P, R: x, y, z axes end to end }), and how fast it goes and turns
  const mid = (a, b, t, T) => { const X = a.R, Y = b.R, D = (i, j) => X[i] * Y[j] + X[i + 3] * Y[j + 3] + X[i + 6] * Y[j + 6], w = [(D(1, 2) - D(2, 1)) / 2, (D(2, 0) - D(0, 2)) / 2, (D(0, 1) - D(1, 0)) / 2].map((v) => v), l = Math.hypot(...w), k = l > 1e-9 ? Math.asin(Math.min(1, l)) / l : 1, W = w.map((v) => v * k), an = Math.hypot(...W) * t, u = an > 1e-9 ? W.map((v) => v * t / an) : [0, 0, 1], c = Math.cos(an), s = Math.sin(an), o = [0, 1, 2].map((i) => a.P[i] + (b.P[i] - a.P[i]) * t); o.push(0);
    for (let i = 0; i < 9; i += 3) { const v = [X[i], X[i + 1], X[i + 2]], d = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) * (1 - c); o.push(v[0] * c + (u[1] * v[2] - u[2] * v[1]) * s + u[0] * d, v[1] * c + (u[2] * v[0] - u[0] * v[2]) * s + u[1] * d, v[2] * c + (u[0] * v[1] - u[1] * v[0]) * s + u[2] * d, 0); } for (let i = 0; i < 3; i++) o.push((b.P[i] - a.P[i]) / T); o.push(0, ...W.map((v) => v / T), 0); return o; };
  const E = {
    errs, k, cap, name: ad.info ? `${ad.info.vendor} ${ad.info.architecture}` : '', get n() { return n; },
    // the balls where they are to start (places from the pit's middle); tallWalls: the pit's walls go on up while it is filled
    set(pts, tallWalls = false, fresh = true) { n = pts.length; a = l = 0; tall = tallWalls ? 1 : 0; const f = new Float32Array(16 * n); pts.forEach((p, i) => { f.set(p.slice(0, 3), 16 * i); f[16 * i + 15] = 1; if (p[3] > 0) { f[16 * i] += 50; f[16 * i + 7] = p[3]; } }); dev.queue.writeBuffer(st[0], 0, f); const e = dev.createCommandEncoder(); e.clearBuffer(hi, 0, cap * BS * 16); if (fresh) e.clearBuffer(ri); e.clearBuffer(su); cv = null; acc = [0, 0, 0]; dev.queue.submit([e.finish()]); const no = new Float32Array(8 * K * n).fill(-1); for (const b of li) dev.queue.writeBuffer(b, 0, no); params(); },
    tune(o) { if (o.g) g = o.g; if ('tall' in o) tall = o.tall ? 1 : 0; if ('drag' in o) drag = o.drag; if ('loose' in o) loose = o.loose; params(); },
    keep() { const e = dev.createCommandEncoder(); e.copyBufferToBuffer(st[a], 0, save.st, 0, cap * 64); e.copyBufferToBuffer(li[l], 0, save.li, 0, cap * K * 32); e.copyBufferToBuffer(hi, 0, save.hi, 0, cap * BS * 16); e.copyBufferToBuffer(ri, 0, save.ri, 0, 256); dev.queue.submit([e.finish()]); saved = { n }; },
    back() { if (!saved) return false; n = saved.n; a = l = 0; g = [0, -9.81, 0]; tall = 0; drag = 1; loose = false; const e = dev.createCommandEncoder(); for (const i of [0, 1]) { e.copyBufferToBuffer(save.st, 0, st[i], 0, cap * 64); e.copyBufferToBuffer(save.li, 0, li[i], 0, cap * K * 32); } e.copyBufferToBuffer(save.hi, 0, hi, 0, cap * BS * 16); e.copyBufferToBuffer(save.ri, 0, ri, 0, 256); e.clearBuffer(su); cv = null; acc = [0, 0, 0]; dev.queue.submit([e.finish()]); params(); return true; },
    // the big yard: every place empty; then fill or empty some ([x, y, z, number, turn x4], a turn of nothing empties); then move where 0 is
    empty(M = [0, 0, 0, 0]) { n = cap; a = l = 0; tall = 1; const f = new Float32Array(16 * n); for (let i = 0; i < n; i++) { f[16 * i + 1] = -500; f[16 * i + 3] = 3; f[16 * i + 15] = 1; } const no = new Float32Array(8 * K * n).fill(-1); for (const i of [0, 1]) { dev.queue.writeBuffer(st[i], 0, f); dev.queue.writeBuffer(li[i], 0, no); } const e = dev.createCommandEncoder(); e.clearBuffer(hi, 0, cap * BS * 16); e.clearBuffer(ri); e.clearBuffer(su); cv = null; acc = [0, 0, 0]; dev.queue.submit([e.finish()]); dev.queue.writeBuffer(ri, 0, new Float32Array(M)); params(); },
    edit(rows, k) { const most = cap - 1 >> 1; for (let s = 0; s < k; s += most) { const m = Math.min(most, k - s); dev.queue.writeBuffer(ou, 0, new Float32Array([m, 0, 0, 0])); dev.queue.writeBuffer(ou, 16, rows, 8 * s, 8 * m); const e = dev.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipe.edit); for (const i of [0, 1]) { p.setBindGroup(0, bg[i][i], [0]); p.dispatchWorkgroups(Math.ceil(m / 64)); } p.end(); dev.queue.submit([e.finish()]); } },
    shift(dx, dz, org2) { org = org2; params(); dev.queue.writeBuffer(ou, 0, new Float32Array([dx, 0, dz, 0])); const e = dev.createCommandEncoder(), p = e.beginComputePass(); p.setBindGroup(0, bg[a][l], [0]); p.setPipeline(pipe.shift); p.dispatchWorkgroups(Math.ceil(n / 64)); p.end(); dev.queue.submit([e.finish()]); a = 1 - a; },
    // a rock set free: r its place among the rocks, p its middle, q its turn, m its weight, I how hard it is to turn, k how stiffly it meets steel (its lumps come with edit: their turn is their place in it, and 1)
    rock(r, { p, q, m, I, k }) { dev.queue.writeBuffer(ri, 256 + 80 * r, new Float32Array([...p, m, 0, 0, 0, 0, 0, 0, 0, 0, ...q, k, I, 0, 0])); },
    // the ground's heights, row after row (land)
    land(h) { dev.queue.writeBuffer(hi, cap * BS * 16, h); },
    // wake every ball (for the checks)
    rouse() { const e = dev.createCommandEncoder(), p = e.beginComputePass(); p.setBindGroup(0, bg[a][l], [0]); p.setPipeline(pipe.rouse); p.dispatchWorkgroups(Math.ceil(n / 64)); p.end(); dev.queue.submit([e.finish()]); a = 1 - a; },
    // one step of 1/60 s, the bucket going from pose A to pose B (as the machine sees it; com, kg, I: the machine's middle of mass, weight and how hard it is to tip). Gives { f: places and speed, then turn, of every ball; F: push [x, y, z N, turn N m]; floor: the pit floor's share of it; M: the machine's height, nose up, right side down (m, rad); full }
    step(A, B, quiet = false) {
      poses(A, B); dev.queue.writeBuffer(su, 24, zero, 0, 2); const e = dev.createCommandEncoder(), wg = Math.ceil(n / 64); let p = e.beginComputePass();
      for (let s = 0; s < SUB; s++) {
        if (s % every === 0) { l = 1 - l; p.setBindGroup(0, bg[a][l], [512 * s]); p.setPipeline(pipe.clear); p.dispatchWorkgroups(NC / 256); p.setPipeline(pipe.insert); p.dispatchWorkgroups(wg); p.setPipeline(pipe.look); p.dispatchWorkgroups(wg); if (nap) { p.setPipeline(pipe.count); p.dispatchWorkgroups(1); p.end(); e.copyBufferToBuffer(gr, NC * 4 * (1 + CAP) + 4, ind, 0, 12); p = e.beginComputePass(); } }
        p.setBindGroup(0, bg[a][l], [512 * s]); p.setPipeline(pipe.rig); p.dispatchWorkgroups(1); p.setPipeline(pipe.go); if (nap) p.dispatchWorkgroupsIndirect(ind, 0); else p.dispatchWorkgroups(wg); a = 1 - a;
      }
      if (quiet) { p.end(); dev.queue.submit([e.finish()]); return null; }
      if (world) {   // (only the balls on the list come back)
        p.setBindGroup(0, bg[a][l], [0]); p.setPipeline(pipe.some); p.dispatchWorkgroupsIndirect(ind, 0); p.end(); const most = Math.min(cap, 2 * some + 8192), rb = pool.pop() || buf(cap * 32 + 320, S.MAP_READ | S.COPY_DST); e.copyBufferToBuffer(su, 0, rb, 0, 56); e.copyBufferToBuffer(gr, NC * 4 * (1 + CAP), rb, 56, 4); e.copyBufferToBuffer(ri, 0, rb, 64, 256); e.copyBufferToBuffer(ou, 0, rb, 320, most * 32); dev.queue.submit([e.finish()]);
        return rb.mapAsync(GPUMapMode.READ, 0, 320 + most * 32).then(() => { const d = rb.getMappedRange(0, 320 + most * 32), i = new Int32Array(d, 0, 16), j = new Float32Array(d, 64, 44); some = i[14]; const m = Math.min(most, some), r = { n: m, short: some - m, F: [j[32] / SUB, j[33] / SUB, j[34] / SUB, j[39] / SUB], floor: [j[40] / SUB, j[41] / SUB, j[42] / SUB], M: [j[0], j[1], j[2], j[3]], full: [i[6], i[7]], d: new Float32Array(d, 320, 8 * m).slice() }; rb.unmap(); pool.push(rb); return r; });
      }
      p.setBindGroup(0, bg[a][l], [0]); p.setPipeline(pipe.pack); p.dispatchWorkgroups(wg); p.end(); const rb = pool.pop() || buf(cap * 32 + 320, S.MAP_READ | S.COPY_DST); e.copyBufferToBuffer(su, 0, rb, 0, 64); e.copyBufferToBuffer(ri, 0, rb, 64, 256); e.copyBufferToBuffer(ou, 0, rb, 320, n * 32); dev.queue.submit([e.finish()]); const m = n;
      return rb.mapAsync(GPUMapMode.READ, 0, 320 + m * 32).then(() => { const d = rb.getMappedRange(0, 320 + m * 32), i = new Int32Array(d, 0, 8), f = ring[rk++ & 7]; const j = new Float32Array(d, 64, 44); f.set(new Float32Array(d, 320, 8 * m)); const r = { n: m, F: [j[32] / SUB, j[33] / SUB, j[34] / SUB, j[39] / SUB], floor: [j[40] / SUB, j[41] / SUB, j[42] / SUB], M: [j[0], j[1], j[2], j[3]], vM: [j[4], j[5], j[6]], full: [i[6], i[7]], f }; rb.unmap(); pool.push(rb); return r; });
    },
    done: () => dev.queue.onSubmittedWorkDone(), end: () => dev.destroy(),
  };
  return E;
}
