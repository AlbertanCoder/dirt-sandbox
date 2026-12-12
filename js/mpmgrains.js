// The dig's ground as real soil (?gdmpm=1, Run 5 step 4d-4 "A"): the soil lab's MLS-MPM solver (soil_lab/mpm3d.py,
// js/mpmgpu.js) in place of the bonded grains of js/grainsgpu.js, behind the same calls, so js/graindig.js keeps its
// books (a point's dirt stays in the game's ground grid until the point moves), its drawing and its load.
// The soil holds together by its own law (Drucker-Prager with a cohesion that cracks and wears off with slip), not by
// links between grains; it heaves, cracks and slides as the lab measured (soil_lab/NOTES.md). What it needs from the game:
//  - the block's points (mpmBlock: the bonded block's lattice without the bonds), eight to a grid cell;
//  - the game's bucket: its side-view distance map and outline (js/grains.js ShellBucket), pose, curl and heading;
//  - the ground round the block, solid to the soil: opts.solidAt(x, z), the game's ground round the block and the pit's
//    floor under it, kept at the solver's own cell (the dig's 10 cm height window gave the pit a margin of a cell all
//    round: the block's sides stood free over a gap and bulged into it, 31,579 points 'moved' untouched in 1.5 s)
// The grid is a box round the block in the world's axes, from under the pit's floor to 1.7 m over the ground.
// A point's data: 8 vec4s (box-local position + cohesion left, velocity + its own number, the velocity gradient C
// (rows; w: the stress xy, xz, yz), F (rows; w: the stress xx, yy, zz)); points are sorted into 4 x 4 x 4-cell blocks
// once a frame, so the grid's adds go through each workgroup's own fast memory (js/mpmgpu.js).

export const MPMDIG = {
  R: 0.03, RLite: 0.036,       // the points' radius for the dig's books and drawing; the cell is 3.56 R (8 points a cell). (1.8 and
                                // 2.25 cm at first: 90k and 43k points, 31k of them out at once, more than the game draws: 15-32 fps)
  max: 30000, maxLite: 16000,   // the most points in a block (a whole block: ~19k at 3 cm, ~11k at 3.6 cm; scaled by (R / r)^3 for other sizes)
  cfl: 10, E: 3.5e6, nu: 0.3, rho: 1600, cRes: 0, softSlip: 0.1,   // the lab's soil (v6 on), 10x the lab's step. E: 10x the lab's
  // (real topsoil 3-50 MPa); at the lab's 0.35 MPa the ground squashed 1-3 cm a metre ahead of the teeth, all of it drawn as dug
  settleF: 24, above: 1.2, margin: 0.35, vmax: 12,   // settleF: frames the block settles (damped, no cracks: it sinks ~5 mm onto its floor)
  band: 0.5,   // how near the side plates' outsides (cells) the soil counts as touching them; everywhere else one cell (the lab's,
                // 3.3 cm there). At the game's 10.7 cm cells one cell made the side plates plough a band 10-30 cm past them: half a
                // cell, 40-60% less. (Half a cell all round let the bucket hold less: 0.6 m3 a dump against 0.8)
  moved: 0.04,   // m a point must move to be dug (out of the ground's books, drawn as a piece): the grains' 1.6 cm counted the soil
                 // round a trench that shifted 2-6 cm and still stood as a wall as dug, a lumpy band out to the block's edge
  grip: 0.5,   // how far into the block (cells) the ground round it and under it holds the soil: with none, the block's outer
               // layer lay up to a cell from the nearest solid node and the whole block slid on its floor, 1-3 cm a metre ahead of the teeth
};
// friction angle (deg), cohesion (Pa) and the cohesion a cracked point keeps (Pa) by the game's moisture (the lab's dry,
// damp and wet; mud: soft and weak). Wet keeps 1.5 kPa once dug (the water between its grains: moist soil holds
// 1 to 5 kPa that way): with none, dug wet dirt ran flatter than dry (28 against 32 deg), slumped back into the hole
// and later bites came up 63 to 71 % full against 89 % for the first (dev/probe_bites.mjs, 10 Dec); with it 83 to 89 %,
// and wet earth heaps steeper than dry, as the real tips do (research/run4_real_tips.md). ?gdmpmset=cRes:<Pa> for a test
export const MPM_SOIL = { dry: [32, 0, 0], damp: [38, 6000, 0], wet: [28, 5000, 1500], mud: [22, 2500, 0] };

// the block's points: js/soilblock.js groundBlock's packed lattice, no bonds and no jitter (the soil's law holds it)
export function mpmBlock(gr, box, { R, keep = null }) {
  gr.n = 0; gr.nl = 0; gr.broken = 0;
  const sx = 2 * R, sz = Math.sqrt(3) * R, sy = Math.sqrt(8 / 3) * R; let k = 0;
  for (let ly = 0, y = box.y0 + R; y < box.y1 - R * 0.5; ly++, y += sy) for (let lz = 0, z = box.z0; z < box.z1; lz++, z += sz) for (let x = box.x0 + (lz % 2) * R + (ly % 2) * R; x < box.x1; x += sx) {
    k++; const zz = z + (ly % 2 ? sz / 3 : 0);
    if (keep && !keep(x, y, zz, R)) continue;
    if (gr.add(x, y, zz, R, k) < 0) break;
  }
  const n = gr.n, held = new Uint8Array(gr.max);
  let surface = -1e9; for (let i = 0; i < n; i++) surface = Math.max(surface, gr.y[i] + gr.r[i]);
  gr.held = held; return { held, surface, n };
}

const HEAD = /* wgsl */`
struct Params {
  dims: vec4u,        // NX, NY, NZ, points
  org: vec4f,         // the box's corner in the world, cell
  k0: vec4f,          // 1 / cell, small step, point volume, point mass
  k1: vec4f,          // mu, lambda, alpha (the friction cone), cohesion left after a crack
  k2: vec4f,          // slip that wears cohesion, cracks on (1/0), top speed, the frame's time
  bA: vec4f,          // the bucket at the frame's start: pin xyz, curl
  bB: vec4f,          // at its end
  bY: vec4f,          // heading at the start, at the end, half width, bucket on (1/0)
  map: vec4f,         // distance map: x0, y0, square, NX
  map2: vec4f,        // NY, outline points, small steps a frame, how near the steel (cells) a node counts as touching it
  win: vec4f,         // ground window: x0, z0, square, NX
  win2: vec4f,        // NZ, gravity, fixed-point scale, window on (1/0)
}
@group(0) @binding(0) var<uniform> U: Params;
fn nodeIndex(n: vec3i) -> u32 { return (u32(n.x) * U.dims.y + u32(n.y)) * U.dims.z + u32(n.z); }
fn blockCount() -> vec3u { return (U.dims.xyz + vec3u(3u)) / 4u; }
fn blockOf(x: vec3f) -> u32 {
  let c = clamp(vec3i(floor(x * U.k0.x)), vec3i(0), vec3i(U.dims.xyz) - vec3i(1));
  let b = vec3u(c) / 4u; let nb = blockCount();
  return (b.x * nb.y + b.y) * nb.z + b.z;
}
`;

const CLEAR = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> GI: array<i32>;
@group(0) @binding(2) var<storage, read_write> SUB: array<u32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i < U.dims.x * U.dims.y * U.dims.z * 4u) { GI[i] = 0; }
  if (i == 0u) { SUB[0] = SUB[0] + 1u; }   // which small step of the frame this is (the bucket's pose between its two)
}`;

const BCOUNT = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> CNT: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  atomicAdd(&CNT[blockOf(P[p * 8u].xyz)], 1u);
}`;
const BSCAN = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> CNT: array<u32>;
@group(0) @binding(2) var<storage, read_write> START: array<u32>;
@group(0) @binding(3) var<storage, read_write> CUR: array<u32>;
var<workgroup> part: array<u32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) li: u32) {
  let nbv = blockCount(); let nb = nbv.x * nbv.y * nbv.z; let per = (nb + 255u) / 256u;
  var sum = 0u;
  for (var i = li * per; i < min(nb, li * per + per); i++) { sum += CNT[i]; }
  part[li] = sum; workgroupBarrier();
  for (var off = 1u; off < 256u; off *= 2u) {
    var add = 0u; if (li >= off) { add = part[li - off]; }
    workgroupBarrier(); part[li] += add; workgroupBarrier();
  }
  var run = part[li] - sum;
  for (var i = li * per; i < min(nb, li * per + per); i++) { START[i] = run; CUR[i] = run; run += CNT[i]; CNT[i] = 0u; }
  if (li == 255u) { START[nb] = part[255]; }
}`;
const BPLACE = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> P2: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> CUR: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  let q = atomicAdd(&CUR[blockOf(P[p * 8u].xyz)], 1u);
  for (var k = 0u; k < 8u; k++) { P2[q * 8u + k] = P[p * 8u + k]; }
}`;

const P2G = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> GI: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read> START: array<u32>;
@group(0) @binding(4) var<storage, read> ACT: array<u32>;
var<workgroup> T: array<atomic<i32>, 2916>;
var<workgroup> rng: vec2u;
fn addAt(i: u32, v: f32) { atomicAdd(&GI[i], i32(round(v * U.win2.z))); }
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) li: u32) {
  let blk = wid.x; let nb = blockCount();
  if (li == 0u) { rng = vec2u(START[blk], START[blk + 1u]); }
  let r = workgroupUniformLoad(&rng);
  if (r.x == r.y) { return; }
  let bz = blk % nb.z; let by = (blk / nb.z) % nb.y; let bx = blk / (nb.y * nb.z);
  let org = vec3i(i32(bx * 4u), i32(by * 4u), i32(bz * 4u)) - vec3i(2);
  for (var i = li; i < 2916u; i += 128u) { atomicStore(&T[i], 0); }
  workgroupBarrier();
  let dx = U.org.w; let k = -U.k0.y * U.k0.z * 4.0 * U.k0.x * U.k0.x; let pm = U.k0.w; let sc = U.win2.z;
  for (var p = r.x + li; p < r.y; p += 128u) {
    let b = p * 8u;
    let vv = P[b + 1u];
    if (ACT[u32(vv.w)] == 0u) { continue; }   // put away (merged into the game's ground)
    let x = P[b].xyz; let v = vv.xyz;
    let c0 = P[b + 2u]; let c1 = P[b + 3u]; let c2 = P[b + 4u];
    let f0 = P[b + 5u]; let f1 = P[b + 6u]; let f2 = P[b + 7u];
    let a0 = vec3f(k * f0.w, k * c0.w, k * c1.w) + pm * c0.xyz;
    let a1 = vec3f(k * c0.w, k * f1.w, k * c2.w) + pm * c1.xyz;
    let a2 = vec3f(k * c1.w, k * c2.w, k * f2.w) + pm * c2.xyz;
    let gx = x * U.k0.x;
    let base = clamp(vec3i(floor(gx - 0.5)), vec3i(0), vec3i(U.dims.xyz) - vec3i(3));
    let fx = gx - vec3f(base);
    var W = array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
    let mv = pm * v; let tb = base - org;
    let inTile = all(tb >= vec3i(0)) && all(tb <= vec3i(6));
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        for (var kk = 0; kk < 3; kk++) {
          let off = vec3i(i, j, kk);
          let dpos = (vec3f(off) - fx) * dx;
          let wt = W[i].x * W[j].y * W[kk].z;
          let mom = wt * (mv + vec3f(dot(a0, dpos), dot(a1, dpos), dot(a2, dpos)));
          if (inTile) {
            let t = tb + off; let ti = u32((t.x * 9 + t.y) * 9 + t.z) * 4u;
            atomicAdd(&T[ti], i32(round(mom.x * sc))); atomicAdd(&T[ti + 1u], i32(round(mom.y * sc)));
            atomicAdd(&T[ti + 2u], i32(round(mom.z * sc))); atomicAdd(&T[ti + 3u], i32(round(wt * pm * sc)));
          } else {
            let n = nodeIndex(base + off) * 4u;
            addAt(n, mom.x); addAt(n + 1u, mom.y); addAt(n + 2u, mom.z); addAt(n + 3u, wt * pm);
          }
        }
      }
    }
  }
  workgroupBarrier();
  for (var i = li; i < 729u; i += 128u) {
    let m = atomicLoad(&T[i * 4u + 3u]);
    if (m == 0) { continue; }
    let g = org + vec3i(i32(i / 81u), i32((i / 9u) % 9u), i32(i % 9u));
    if (any(g < vec3i(0)) || any(g >= vec3i(U.dims.xyz))) { continue; }
    let n = nodeIndex(g) * 4u;
    atomicAdd(&GI[n], atomicLoad(&T[i * 4u])); atomicAdd(&GI[n + 1u], atomicLoad(&T[i * 4u + 1u]));
    atomicAdd(&GI[n + 2u], atomicLoad(&T[i * 4u + 2u])); atomicAdd(&GI[n + 3u], m);
  }
}`;

// the grid: gravity, the game's bucket (its side-view distance map across its width, the side plates inside its
// outline), the ground window (solid, rough) and the box's walls
const GRID = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> GI: array<i32>;
@group(0) @binding(2) var<storage, read_write> GV: array<vec4f>;
@group(0) @binding(3) var<storage, read> ST: array<f32>;      // the map (distance, out x, out y a square), then the outline
@group(0) @binding(4) var<storage, read> GH: array<f32>;      // the ground window's heights
@group(0) @binding(5) var<storage, read> SUB: array<u32>;
fn mapAt(bx: f32, by: f32) -> vec3f {
  let fa = (bx - U.map.x) / U.map.z; let fb = (by - U.map.y) / U.map.z; let NX = u32(U.map.w); let NY = u32(U.map2.x);
  if (fa < 0.0 || fb < 0.0 || fa >= f32(NX - 1u) || fb >= f32(NY - 1u)) { return vec3f(1e9, 0.0, 1.0); }
  let a0 = u32(fa); let b0 = u32(fb); let ta = fa - f32(a0); let tb = fb - f32(b0); let o = b0 * NX + a0;
  let d = (ST[3u * o] * (1.0 - ta) + ST[3u * (o + 1u)] * ta) * (1.0 - tb) + (ST[3u * (o + NX)] * (1.0 - ta) + ST[3u * (o + NX + 1u)] * ta) * tb;
  var oc = o; if (ta >= 0.5) { oc += 1u; } if (tb >= 0.5) { oc += NX; }
  return vec3f(d, ST[3u * oc + 1u], ST[3u * oc + 2u]);
}
fn inOutline(x: f32, y: f32) -> bool {
  let m = u32(U.map2.y); let o = 3u * u32(U.map.w) * u32(U.map2.x); var ins = false; var j = m - 1u;
  for (var k = 0u; k < m; k++) {
    let xi = ST[o + 2u * k]; let yi = ST[o + 2u * k + 1u]; let xj = ST[o + 2u * j]; let yj = ST[o + 2u * j + 1u];
    if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { ins = !ins; }
    j = k;
  }
  return ins;
}
// the bucket's frame (js/grainsgpu.js): about the pin, turned by the heading, then by the curl in the side view
fn toLocal(w: vec3f, pin: vec3f, ang: f32, yaw: f32) -> vec3f {
  let cy = cos(yaw); let sy = sin(yaw); let r = w - pin;
  let q = vec3f(r.x * cy - r.z * sy, r.y, r.x * sy + r.z * cy);
  let c = cos(ang); let s = sin(ang);
  return vec3f(q.x * c + q.y * s, -q.x * s + q.y * c, q.z);
}
fn toWorld(l: vec3f, pin: vec3f, ang: f32, yaw: f32) -> vec3f {
  let c = cos(ang); let s = sin(ang);
  let q = vec3f(l.x * c - l.y * s, l.x * s + l.y * c, l.z);
  let cy = cos(yaw); let sy = sin(yaw);
  return pin + vec3f(q.x * cy + q.z * sy, q.y, -q.x * sy + q.z * cy);
}
fn dirWorld(d: vec3f, ang: f32, yaw: f32) -> vec3f {
  let c = cos(ang); let s = sin(ang);
  let q = vec3f(d.x * c - d.y * s, d.x * s + d.y * c, d.z);
  let cy = cos(yaw); let sy = sin(yaw);
  return vec3f(q.x * cy + q.z * sy, q.y, -q.x * sy + q.z * cy);
}
fn groundH(x: f32, z: f32) -> f32 {
  let nx = i32(U.win.w); let nz = i32(U.win2.x);
  let fx = clamp((x - U.win.x) / U.win.z, 0.0, f32(nx - 1) - 0.001); let fz = clamp((z - U.win.y) / U.win.z, 0.0, f32(nz - 1) - 0.001);
  let i = i32(floor(fx)); let j = i32(floor(fz)); let tx = fx - f32(i); let tz = fz - f32(j);
  let k = u32(j * nx + i);
  return mix(mix(GH[k], GH[k + 1u], tx), mix(GH[k + u32(nx)], GH[k + u32(nx) + 1u], tx), tz);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x; let NX = U.dims.x; let NY = U.dims.y; let NZ = U.dims.z;
  if (n >= NX * NY * NZ) { return; }
  let sc = U.win2.z;
  let m = f32(GI[n * 4u + 3u]) / sc;
  if (m <= 0.0) { GV[n] = vec4f(0.0); return; }
  var v = vec3f(f32(GI[n * 4u]), f32(GI[n * 4u + 1u]), f32(GI[n * 4u + 2u])) / sc / m;
  v.y -= U.k0.y * U.win2.y;
  let iz = n % NZ; let iy = (n / NZ) % NY; let ix = n / (NY * NZ);
  let dx = U.org.w;
  let w = U.org.xyz + vec3f(f32(ix), f32(iy), f32(iz)) * dx;
  if (U.bY.w > 0.5) {
    let f = f32(SUB[0]) / U.map2.z;
    let pin = mix(U.bA.xyz, U.bB.xyz, f); let ang = mix(U.bA.w, U.bB.w, f); let yaw = mix(U.bY.x, U.bY.y, f);
    let l = toLocal(w, pin, ang, yaw);
    if (abs(l.z) < U.bY.z + 2.0 * dx) {
      let mp = mapAt(l.x, l.y);
      var d = mp.x; var nl = vec3f(mp.y, mp.z, 0.0);
      let az = abs(l.z) - U.bY.z; let sz = select(-1.0, 1.0, l.z > 0.0);
      if (az > 0.0) {   // past the side plates: the shell's edge
        if (d < 0.0) { d = az; nl = vec3f(0.0, 0.0, sz); }
        else { let dd = length(vec2f(d, az)); nl = (nl * d + vec3f(0.0, 0.0, sz * az)) / max(dd, 1e-6); d = dd; }
      }
      if (inOutline(l.x, l.y) && abs(az) < d) { d = abs(az); nl = vec3f(0.0, 0.0, sz * select(-1.0, 1.0, az > 0.0)); }
      if (d < select(1.0, U.map2.w, az > 0.0) * dx) {   // in the steel or within a cell of it (outside the side plates, band cells): nothing moves into it; it slides along with friction 0.5
        let nrm = normalize(dirWorld(nl, ang, yaw) + vec3f(0.0, 1e-6, 0.0));
        let vs = (toWorld(l, U.bB.xyz, U.bB.w, U.bY.y) - toWorld(l, U.bA.xyz, U.bA.w, U.bY.x)) / U.k2.w;
        var rel = v - vs; let vn = dot(rel, nrm);
        if (vn < 0.0) { let vt = rel - vn * nrm; rel = vt * max(0.0, 1.0 - 0.5 * (-vn) / (length(vt) + 1e-9)); }
        v = vs + rel;
      }
    }
  }
  if (U.win2.w > 0.5 && w.y < groundH(w.x, w.z)) { v = vec3f(0.0); }   // the ground round the block (and the pit's floor) holds
  if (iy < 3u && v.y < 0.0) { v = vec3f(0.0); }
  if (ix < 3u && v.x < 0.0) { v.x = 0.0; }
  if (iz < 3u && v.z < 0.0) { v.z = 0.0; }
  if (ix > NX - 3u && v.x > 0.0) { v.x = 0.0; }
  if (iy > NY - 3u && v.y > 0.0) { v.y = 0.0; }
  if (iz > NZ - 3u && v.z > 0.0) { v.z = 0.0; }
  if (U.k2.y < 0.5) { v *= 0.97; }   // settling (before cracks count): damped, so the block comes to rest on its floor at once
  let sp = length(v); if (sp > U.k2.z) { v *= U.k2.z / sp; }
  GV[n] = vec4f(v, m);
}`;

const G2P = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> P: array<vec4f>;
@group(0) @binding(2) var<storage, read> GV: array<vec4f>;
@group(0) @binding(3) var<storage, read> ACT: array<u32>;
fn rot(a: ptr<function, array<vec3f, 3>>, v: ptr<function, array<vec3f, 3>>, p: i32, q: i32) {
  let apq = (*a)[p][q];
  if (abs(apq) < 1e-20) { return; }
  let th = ((*a)[q][q] - (*a)[p][p]) / (2.0 * apq);
  let t = select(-1.0, 1.0, th >= 0.0) / (abs(th) + sqrt(th * th + 1.0));
  let c = 1.0 / sqrt(t * t + 1.0); let s = t * c;
  for (var k = 0; k < 3; k++) { let akp = (*a)[k][p]; let akq = (*a)[k][q]; (*a)[k][p] = c * akp - s * akq; (*a)[k][q] = s * akp + c * akq; }
  for (var k = 0; k < 3; k++) { let apk = (*a)[p][k]; let aqk = (*a)[q][k]; (*a)[p][k] = c * apk - s * aqk; (*a)[q][k] = s * apk + c * aqk; }
  for (var k = 0; k < 3; k++) { let vkp = (*v)[k][p]; let vkq = (*v)[k][q]; (*v)[k][p] = c * vkp - s * vkq; (*v)[k][q] = s * vkp + c * vkq; }
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  let b = p * 8u;
  let vw = P[b + 1u].w;
  if (ACT[u32(vw)] == 0u) { return; }
  var x = P[b].xyz; var coh = P[b].w;
  if (ACT[u32(vw)] == 2u && U.k2.y > 0.5) { coh = min(coh, U.k1.w); }   // (let go by the game, cut(): cracked through, the cohesion a cracked point keeps)
  let gx = x * U.k0.x;
  let base = clamp(vec3i(floor(gx - 0.5)), vec3i(0), vec3i(U.dims.xyz) - vec3i(3));
  let fx = gx - vec3f(base);
  var W = array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
  var nv = vec3f(0.0); var r0 = vec3f(0.0); var r1 = vec3f(0.0); var r2 = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    for (var j = 0; j < 3; j++) {
      for (var kk = 0; kk < 3; kk++) {
        let off = vec3i(i, j, kk);
        let dpos = vec3f(off) - fx;
        let wt = W[i].x * W[j].y * W[kk].z;
        let g = GV[nodeIndex(base + off)].xyz;
        nv += wt * g;
        let q = 4.0 * U.k0.x * wt;
        r0 += q * g.x * dpos; r1 += q * g.y * dpos; r2 += q * g.z * dpos;
      }
    }
  }
  let dt = U.k0.y; let dx = U.org.w;
  x += dt * nv;
  x = clamp(x, vec3f(dx), vec3f(U.dims.xyz) * dx - vec3f(2.0 * dx));
  let f0 = P[b + 5u].xyz; let f1 = P[b + 6u].xyz; let f2 = P[b + 7u].xyz;
  let m0 = vec3f(1.0, 0.0, 0.0) + dt * r0; let m1 = vec3f(0.0, 1.0, 0.0) + dt * r1; let m2 = vec3f(0.0, 0.0, 1.0) + dt * r2;
  let F0 = m0.x * f0 + m0.y * f1 + m0.z * f2;
  let F1 = m1.x * f0 + m1.y * f1 + m1.z * f2;
  let F2 = m2.x * f0 + m2.y * f1 + m2.z * f2;
  var a = array<vec3f, 3>(
    vec3f(F0.x * F0.x + F1.x * F1.x + F2.x * F2.x, F0.x * F0.y + F1.x * F1.y + F2.x * F2.y, F0.x * F0.z + F1.x * F1.z + F2.x * F2.z),
    vec3f(0.0), vec3f(0.0));
  a[1] = vec3f(a[0].y, F0.y * F0.y + F1.y * F1.y + F2.y * F2.y, F0.y * F0.z + F1.y * F1.z + F2.y * F2.z);
  a[2] = vec3f(a[0].z, a[1].z, F0.z * F0.z + F1.z * F1.z + F2.z * F2.z);
  var V = array<vec3f, 3>(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
  for (var sw = 0; sw < 5; sw++) { rot(&a, &V, 0, 1); rot(&a, &V, 0, 2); rot(&a, &V, 1, 2); }
  var vc = array<vec3f, 3>(vec3f(V[0].x, V[1].x, V[2].x), vec3f(V[0].y, V[1].y, V[2].y), vec3f(V[0].z, V[1].z, V[2].z));
  var sig = vec3f(sqrt(max(a[0].x, 1e-12)), sqrt(max(a[1].y, 1e-12)), sqrt(max(a[2].z, 1e-12)));
  var uc = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0; i < 3; i++) { let fv = vec3f(dot(F0, vc[i]), dot(F1, vc[i]), dot(F2, vc[i])); uc[i] = fv / max(length(fv), 1e-12); }
  var e = log(max(sig, vec3f(1e-4)));
  var cn = coh;
  let mu = U.k1.x; let la = U.k1.y;
  let kk3 = 3.0 * la + 2.0 * mu;
  var shift = cn / kk3;
  e -= vec3f(shift);
  let tr = e.x + e.y + e.z; let eh = e - vec3f(tr / 3.0);
  let ehn = length(eh) + 1e-12;
  let dg = ehn + kk3 / (2.0 * mu) * tr * U.k1.z;
  if (tr >= 0.0) {
    e = vec3f(0.0);
    if (U.k2.y > 0.5) { cn = min(cn, U.k1.w); shift = cn / kk3; }
  } else if (dg > 0.0) {
    e = e - dg * eh / ehn;
    if (U.k2.y > 0.5 && cn > U.k1.w) { cn = U.k1.w + (cn - U.k1.w) * exp(-dg / U.k2.x); }
  }
  e += vec3f(shift);
  let sn = exp(e);
  let tr2 = e.x + e.y + e.z;
  let ts = 2.0 * mu * e + vec3f(la * tr2);
  var Fr = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var T = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0; i < 3; i++) {
    let ui = vec3f(uc[0][i], uc[1][i], uc[2][i]);
    Fr[i] = ui.x * sn.x * vc[0] + ui.y * sn.y * vc[1] + ui.z * sn.z * vc[2];
    T[i] = ui.x * ts.x * uc[0] + ui.y * ts.y * uc[1] + ui.z * ts.z * uc[2];
  }
  P[b] = vec4f(x, cn);
  P[b + 1u] = vec4f(nv, vw);
  P[b + 2u] = vec4f(r0, T[0].y); P[b + 3u] = vec4f(r1, T[0].z); P[b + 4u] = vec4f(r2, T[1].z);
  P[b + 5u] = vec4f(Fr[0], T[0].x); P[b + 6u] = vec4f(Fr[1], T[1].y); P[b + 7u] = vec4f(Fr[2], T[2].z);
}`;

// each point's world position (and radius) by its own number, for the page
const EMIT = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> OUT: array<vec4f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  OUT[u32(P[p * 8u + 1u].w)] = vec4f(U.org.xyz + P[p * 8u].xyz, P[p * 8u].w);   // (w: its cohesion now, Pa: broken())
}`;

// The solver's eight programs, once a device (made afresh for each block, every new block stalled the picture as the
// chip built them: the checker 10 Dec, as js/grainsgpu.js found for its own). mpmProgramsReady builds them in the
// background while the game loads (js/main.js, ?gdmpm=1), so the first block does not wait either.
const MPM_PIPES = new WeakMap(), MPM_CODE = () => Object.entries({ CLEAR, BCOUNT, BSCAN, BPLACE, P2G, GRID, G2P, EMIT });
export function mpmPrograms(dev) {
  let P = MPM_PIPES.get(dev);
  if (!P) { P = {}; for (const [k, code] of MPM_CODE()) { const label = 'mpm-' + k.toLowerCase(); P[k] = dev.createComputePipeline({ layout: 'auto', compute: { module: dev.createShaderModule({ code, label }), entryPoint: 'main' }, label }); } MPM_PIPES.set(dev, P); }
  return P;
}
export async function mpmProgramsReady(dev) {
  if (MPM_PIPES.get(dev)) return MPM_PIPES.get(dev);
  if (!dev.createComputePipelineAsync) return mpmPrograms(dev);
  const list = MPM_CODE(), made = await Promise.all(list.map(([k, code]) => { const label = 'mpm-' + k.toLowerCase(); return dev.createComputePipelineAsync({ layout: 'auto', compute: { module: dev.createShaderModule({ code, label }), entryPoint: 'main' }, label }); }));
  if (MPM_PIPES.get(dev)) return MPM_PIPES.get(dev);
  const P = {}; list.forEach(([k], i) => { P[k] = made[i]; }); MPM_PIPES.set(dev, P); return P;
}
export class MpmGrains {
  // the same calls as js/grainsgpu.js GpuGrains: (device, the block's points (js/grains.js Grains), the bucket
  // (ShellBucket), the ground window)
  constructor(dev, cpu, bk, win = null, opts = {}) {
    const o = this.o = { ...MPMDIG, ...opts }; this.cResSet = 'cRes' in opts;
    this.dev = dev; this.n = cpu.n; this.bk = bk; this.win = win; this.moist = opts.moist || cpu.moist || 'damp';
    this.vmax = o.vmax; this.land = 0; this.landAir = 0; this.landKeep = 1; this.wall = 0; this.restHeavy = 0;
    const n = this.n; let rmax = 0; for (let i = 0; i < n; i++) rmax = Math.max(rmax, cpu.r[i]);
    this.rmax = rmax;
    const R = rmax || 0.018, vp = 4 * Math.SQRT2 * R * R * R, dx = this.dx = 2 * Math.cbrt(vp);   // eight points a cell
    // the box: round the points, a margin each side, from 3 cells under the lowest to `above` over the highest
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, cpu.x[i]); x1 = Math.max(x1, cpu.x[i]); y0 = Math.min(y0, cpu.y[i]); y1 = Math.max(y1, cpu.y[i]); z0 = Math.min(z0, cpu.z[i]); z1 = Math.max(z1, cpu.z[i]); }
    const M = o.margin + 3 * dx;
    this.O = [x0 - M, y0 - 3 * dx, z0 - M];
    this.NX = Math.ceil((x1 - x0 + 2 * M) / dx) + 1; this.NY = Math.ceil((y1 - y0 + 3 * dx + o.above) / dx) + 1; this.NZ = Math.ceil((z1 - z0 + 2 * M) / dx) + 1;
    this.nodes = this.NX * this.NY * this.NZ;
    // the step: the lab's 1.2e-4 s at 3.33 cm cells for E 3.5e5, with the cell and the speed of sound, x cfl
    const dtMax = 1.2e-4 * (dx / (4 / 120)) * Math.sqrt(3.5e5 / o.E) * o.cfl;
    this.sub = Math.max(1, Math.ceil((1 / 60) / dtMax)); this.dt = (1 / 60) / this.sub;
    this.pVol = vp; this.pMass = o.rho * vp;
    this.mu = o.E / (2 * (1 + o.nu)); this.la = o.E * o.nu / ((1 + o.nu) * (1 - 2 * o.nu));
    this.soil(this.moist);
    // the points: box-local, each its cohesion (0.75 to 1.25 of the soil's: cracks find weak places), its number, and
    // the weight of the soil over it already carried (F squeezed upright by it): no settling to count as "moved"
    const tc = [performance.now()];   // (tests: where the set-up's time goes, ms: points, buffers, bind groups; audit 10 Dec, H1-2)
    const d = new Float32Array(n * 32);
    // (tops: the highest point over each 2R square, in a flat array over the points' own squares; a Map before, the same
    // numbers, a few ms of the frame the teeth go in: audit 10 Dec, H1-2)
    const B = 2 * R; let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let i = 0; i < n; i++) { const a = Math.floor(cpu.x[i] / B), b = Math.floor(cpu.z[i] / B); if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
    const TA = n && a1 >= a0 && a1 - a0 < 1e4 ? a1 - a0 + 1 : 0, TB = n && b1 >= b0 && b1 - b0 < 1e4 ? b1 - b0 + 1 : 0;
    let tops = null, key = null;
    if (TA && TB && TA * TB <= 4e6) { const T = new Float64Array(TA * TB).fill(NaN); key = (x, z) => (Math.floor(x / B) - a0) * TB + Math.floor(z / B) - b0; tops = { get: (k) => T[k], set: (k, y) => { T[k] = y; } }; }
    else { tops = new Map(); key = (x, z) => Math.floor(x / B) * 65536 + Math.floor(z / B); }   // (odd points: as before)
    for (let i = 0; i < n; i++) { const k = key(cpu.x[i], cpu.z[i]); if (!(tops.get(k) > cpu.y[i])) tops.set(k, cpu.y[i]); }
    const kk = this.la + 2 * this.mu;
    for (let i = 0; i < n; i++) {
      const b = i * 32, h = Math.max(0, (tops.get(key(cpu.x[i], cpu.z[i])) ?? cpu.y[i]) - cpu.y[i]);
      const e = -o.rho * 9.81 * h / kk, hs = ((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296);
      d[b] = cpu.x[i] - this.O[0]; d[b + 1] = cpu.y[i] - this.O[1]; d[b + 2] = cpu.z[i] - this.O[2];
      d[b + 3] = this.coh0 * (0.75 + 0.5 * hs);
      d[b + 7] = i;
      d[b + 20] = 1; d[b + 23] = this.la * e;
      d[b + 25] = Math.exp(e); d[b + 27] = kk * e;
      d[b + 30] = 1; d[b + 31] = this.la * e;
    }
    tc.push(performance.now());
    const S = GPUBufferUsage.STORAGE, CD = GPUBufferUsage.COPY_DST, CS = GPUBufferUsage.COPY_SRC;
    const buf = (size, usage) => dev.createBuffer({ size: Math.max(16, Math.ceil(size / 16) * 16), usage });
    this.P = buf(n * 128, S | CD | CS); dev.queue.writeBuffer(this.P, 0, d);
    this.P2 = buf(n * 128, S | CS);
    this.GI = buf(this.nodes * 16, S | CD); this.GV = buf(this.nodes * 16, S);
    this.nb = Math.ceil(this.NX / 4) * Math.ceil(this.NY / 4) * Math.ceil(this.NZ / 4);
    this.CNT = buf(this.nb * 4, S); this.START = buf((this.nb + 1) * 4, S); this.CUR = buf(this.nb * 4, S);
    this.act = new Uint32Array(n).fill(1); this.ACT = buf(n * 4, S | CD); dev.queue.writeBuffer(this.ACT, 0, this.act); this.actDirty = false;
    // the steel: the bucket's map, then its outline (the teeth's point too), as js/grainsgpu.js
    const map = bk && bk.map, outline = bk && bk.prof ? bk.prof.outer.concat(bk.prof.teeth.slice(1, 2)) : [[0, 0]];
    this.map = map ? { x0: map.x0, y0: map.y0, D: map.D, NX: map.NX, NY: map.NY } : { x0: 0, y0: 0, D: 1, NX: 1, NY: 1 };
    const st = new Float32Array(3 * this.map.NX * this.map.NY + 2 * outline.length);
    if (map) for (let k = 0; k < map.NX * map.NY; k++) { st[3 * k] = map.sd[k]; st[3 * k + 1] = map.gx[k]; st[3 * k + 2] = map.gy[k]; }
    outline.forEach(([x, y], k) => { st[3 * this.map.NX * this.map.NY + 2 * k] = x; st[3 * this.map.NX * this.map.NY + 2 * k + 1] = y; });
    this.nOut = outline.length; this.ST = buf(st.byteLength, S | CD); dev.queue.writeBuffer(this.ST, 0, st);
    this.solidAt = opts.solidAt || null; this.gh = new Float32Array(this.NX * this.NZ);
    this.GH = buf(Math.max(win ? win.NX * win.NZ : 1, this.NX * this.NZ) * 4, S | CD);
    if (this.solidAt) this.solid(0, this.NZ - 1); else if (win) dev.queue.writeBuffer(this.GH, 0, win.h);
    this.SUB = buf(16, S | CD); this.UB = dev.createBuffer({ size: 192, usage: GPUBufferUsage.UNIFORM | CD });
    this.OUT = buf(n * 16, S | CS); this.read = dev.createBuffer({ size: Math.max(16, n * 16), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this.pos = new Float32Array(4 * n); for (let i = 0; i < n; i++) this.pos.set([cpu.x[i], cpu.y[i], cpu.z[i], this.coh0 * (0.75 + 0.5 * ((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296))], 4 * i);
    const bg = (pl, bufs) => dev.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: [this.UB, ...bufs].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
    tc.push(performance.now());
    const P = mpmPrograms(dev);
    this.pipe = P;
    this.groups = {
      CLEAR: bg(P.CLEAR, [this.GI, this.SUB]), BCOUNT: bg(P.BCOUNT, [this.P, this.CNT]), BSCAN: bg(P.BSCAN, [this.CNT, this.START, this.CUR]),
      BPLACE: bg(P.BPLACE, [this.P, this.P2, this.CUR]), P2G: bg(P.P2G, [this.P, this.GI, this.START, this.ACT]),
      GRID: bg(P.GRID, [this.GI, this.GV, this.ST, this.GH, this.SUB]), G2P: bg(P.G2P, [this.P, this.GV, this.ACT]), EMIT: bg(P.EMIT, [this.P, this.OUT]),
    };
    this.angPrev = bk ? bk.ang : 0; this.posPrev = bk ? bk.pos.slice() : [0, 0, 0]; this.yawPrev = bk ? bk.yaw || 0 : 0;
    tc.push(performance.now()); this.setupMs = tc.slice(1).map((t, k) => Math.round(t - tc[k]));
    this.frames = 0; this.parkQ = []; this.pending = false; this.fresh = false; this.inflight = 0; this.busy = false; this.ms = 0;
  }
  soil(m) {   // the soil's friction and cohesion by the game's moisture
    const [phi0, coh, cr] = MPM_SOIL[m] || MPM_SOIL.damp, o = this.o || {}, phi = o.phi || phi0, sp = Math.sin(phi * Math.PI / 180);   // (o.phi, o.cohK: tests)
    this.alpha = Math.sqrt(2 / 3) * 2 * sp / (3 - sp); this.coh0 = coh * (o.cohK ?? 1); this.cRes = this.cResSet ? o.cRes : cr ?? o.cRes;
  }
  setMoisture(m) { this.moist = m; this.soil(m); }   // (the cohesion each point has left stays its own)
  destroy() { for (const b of [this.P, this.P2, this.GI, this.GV, this.CNT, this.START, this.CUR, this.ACT, this.ST, this.GH, this.SUB, this.UB, this.OUT, this.read]) try { if (b) b.destroy(); } catch (e) { /* gone */ } }
  step() {
    const dev = this.dev, n = this.n, bk = this.bk, o = this.o;
    const wr = (d) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
    const a0 = this.angPrev, a1 = bk ? a0 + wr(bk.ang - a0) : 0, p0 = this.posPrev, p1 = bk ? bk.pos : [0, 0, 0], y0 = this.yawPrev || 0, y1 = bk ? y0 + wr((bk.yaw || 0) - y0) : 0;
    if (this.parkQ.length) { for (const i of this.parkQ) if (i >= 0 && i < n) this.act[i] = 0; this.parkQ.length = 0; this.actDirty = true; }
    if (this.actDirty) { dev.queue.writeBuffer(this.ACT, 0, this.act); this.actDirty = false; }
    const ab = new ArrayBuffer(192), u = new Uint32Array(ab), f = new Float32Array(ab), w = this.win;
    u[0] = this.NX; u[1] = this.NY; u[2] = this.NZ; u[3] = n;
    f.set([this.O[0], this.O[1], this.O[2], this.dx, 1 / this.dx, this.dt, this.pVol, this.pMass, this.mu, this.la, this.alpha, this.cRes,
      o.softSlip, this.frames >= o.settleF ? 1 : 0, this.vmax || o.vmax, 1 / 60,
      p0[0], p0[1], p0[2], a0, p1[0], p1[1], p1[2], a1, y0, y1, bk ? bk.W / 2 : 0, bk && bk.map ? 1 : 0,
      this.map.x0, this.map.y0, this.map.D, this.map.NX, this.map.NY, this.nOut, this.sub, o.band,
      ...(this.solidAt ? [this.O[0], this.O[2], this.dx, this.NX, this.NZ] : [w ? w.x0 : 0, w ? w.z0 : 0, w ? w.D : 1, w ? w.NX : 1, w ? w.NZ : 1]), 9.81, 1e7, w || this.solidAt ? 1 : 0], 4);
    dev.queue.writeBuffer(this.UB, 0, ab);
    dev.queue.writeBuffer(this.SUB, 0, new Uint32Array([0, 0, 0, 0]));
    this.angPrev = a1; this.posPrev = p1.slice(); this.yawPrev = y1;
    const P = this.pipe, G = this.groups, wgP = Math.ceil(n / 64), wgN = Math.ceil(this.nodes / 64), wgC = Math.ceil(this.nodes * 4 / 64);
    const enc = dev.createCommandEncoder();
    const sp = enc.beginComputePass();   // the points sorted into blocks
    sp.setPipeline(P.BCOUNT); sp.setBindGroup(0, G.BCOUNT); sp.dispatchWorkgroups(wgP);
    sp.setPipeline(P.BSCAN); sp.setBindGroup(0, G.BSCAN); sp.dispatchWorkgroups(1);
    sp.setPipeline(P.BPLACE); sp.setBindGroup(0, G.BPLACE); sp.dispatchWorkgroups(wgP);
    sp.end();
    enc.copyBufferToBuffer(this.P2, 0, this.P, 0, n * 128);
    const ps = enc.beginComputePass();
    for (let s = 0; s < this.sub; s++) {
      ps.setPipeline(P.CLEAR); ps.setBindGroup(0, G.CLEAR); ps.dispatchWorkgroups(wgC);
      ps.setPipeline(P.P2G); ps.setBindGroup(0, G.P2G); ps.dispatchWorkgroups(this.nb);
      ps.setPipeline(P.GRID); ps.setBindGroup(0, G.GRID); ps.dispatchWorkgroups(wgN);
      ps.setPipeline(P.G2P); ps.setBindGroup(0, G.G2P); ps.dispatchWorkgroups(wgP);
    }
    ps.setPipeline(P.EMIT); ps.setBindGroup(0, G.EMIT); ps.dispatchWorkgroups(wgP);
    ps.end();
    if (!this.pending) enc.copyBufferToBuffer(this.OUT, 0, this.read, 0, n * 16);
    dev.queue.submit([enc.finish()]);
    this.frames++;
    const t0 = performance.now(), timed = !this.inflight; this.inflight++; this.busy = true;
    dev.queue.onSubmittedWorkDone().then(() => { this.inflight--; this.busy = this.inflight > 0; if (timed) this.ms = this.ms ? this.ms * 0.8 + (performance.now() - t0) * 0.2 : performance.now() - t0; });
    if (!this.pending) {
      this.pending = true;
      this.read.mapAsync(GPUMapMode.READ).then(() => { this.pos.set(new Float32Array(this.read.getMappedRange())); this.read.unmap(); this.pending = false; this.fresh = true; }).catch(() => { this.pending = false; });
    }
  }
  holdLine() {}   // (the bonded block's pin on its far ground: the soil's own strength holds it here)
  ground(win, j0 = 0, j1 = win.NZ - 1) {
    this.win = win;
    if (!this.solidAt) { this.dev.queue.writeBuffer(this.GH, 4 * j0 * win.NX, win.h, j0 * win.NX, (j1 - j0 + 1) * win.NX); return; }
    const z0 = win.z0 + (j0 - 1) * win.D, z1 = win.z0 + (j1 + 1) * win.D;   // (the rows of the window that changed, a square either side)
    this.solid(Math.max(0, Math.floor((z0 - this.O[2]) / this.dx)), Math.min(this.NZ - 1, Math.ceil((z1 - this.O[2]) / this.dx)));
  }
  solid(k0, k1) {   // the solid ground's height under each of the solver's columns, rows k0 to k1 (z)
    if (k1 < k0) return;
    const NX = this.NX, h = this.gh;
    for (let k = k0; k <= k1; k++) for (let i = 0; i < NX; i++) h[k * NX + i] = this.solidAt(this.O[0] + i * this.dx, this.O[2] + k * this.dx, this.o.grip * this.dx);
    this.dev.queue.writeBuffer(this.GH, 4 * k0 * NX, h, k0 * NX, (k1 - k0 + 1) * NX);
  }
  park(i) { this.parkQ.push(i); }
  // the game lets a point go (js/graindig.js: dirt over what the bucket holds, dirt up off the ground outside it, a pillar
  // the dig left standing): cracked through on the chip, ACT 2. It was a no-op here ("no links to cut"): the soil's
  // strength is each point's own, and nothing took it away, so a heaped bucket's top stood up as a pointed column of
  // dirt 0.6-0.9 m over the rest until it broke off: "the dirt spikes up when you're curling the bucket in", the owner 11 Dec.
  // ?gdmpmcut=0: as before
  cut(i) { if (this.noCut || !(i >= 0 && i < this.n) || this.act[i] !== 1) return; this.act[i] = 2; this.actDirty = true; this.cuts = (this.cuts || 0) + 1; }
  async settle() { await this.dev.queue.onSubmittedWorkDone(); while (this.pending) await new Promise((r) => setTimeout(r, 1)); }
  async readNow() {
    await this.settle();
    const enc = this.dev.createCommandEncoder(); enc.copyBufferToBuffer(this.OUT, 0, this.read, 0, this.n * 16); this.dev.queue.submit([enc.finish()]);
    this.pending = true; await this.read.mapAsync(GPUMapMode.READ); this.pos.set(new Float32Array(this.read.getMappedRange())); this.read.unmap(); this.pending = false; this.fresh = true;
  }
  // how much of its strength point i has lost (0 whole, 1 cracked through), by its cohesion now against what it started
  // with (seeded above: coh0 x 0.75 to 1.25)
  broken(i) { const c0 = this.coh0 * (0.75 + 0.5 * ((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296)); return c0 > 0 ? 1 - Math.max(0, this.pos[4 * i + 3]) / c0 : 1; }
  into(g) { const P = this.pos; for (let i = 0; i < this.n; i++) { g.x[i] = P[4 * i]; g.y[i] = P[4 * i + 1]; g.z[i] = P[4 * i + 2]; } this.fresh = false; }
}
