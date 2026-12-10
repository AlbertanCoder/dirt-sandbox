// Real soil physics on the graphics chip: the soil lab's MLS-MPM solver (soil_lab/mpm3d.py) in WebGPU, for phones.
// The soil is a cloud of material points carried through a background grid each small step (Hu 2018's MLS-MPM):
//  - particles to the grid: each point spreads its mass, momentum and stress over the 27 grid points round it
//    (whole-number adds: WebGPU has no float atomics, so the values are scaled by SCALE into 32-bit integers);
//  - the grid: velocity = momentum / mass, gravity, the steel (the bucket as a distance map: nothing moves into it,
//    it slides along it with friction 0.5) and the box's walls;
//  - the grid back to the particles: new velocity and its gradient, the point moves, its shape (F) stretches, and
//    the soil's law pulls it back: Drucker-Prager in log strain (Klar 2016) with cohesion as a shift of the cone that
//    breaks: pulled apart it cracks (no cohesion left), sheared it fades over SOFT_SLIP of slip. The 3x3 SVD the law
//    needs is a Jacobi eigen-solve of F^T F (5 sweeps).
// Each point: 8 vec4s = position + cohesion, velocity, the velocity gradient C (rows; w: stress xy, xz, yz), F (rows;
// w: stress xx, yy, zz). The stress kept is the Kirchhoff stress after the law, so the next step needs no second SVD.
// Same numbers as the lab (rho 1600, E 3.5e5, nu 0.3, damp: phi 38, 6 kPa) so its checks carry over.

export const SCALE = 1e7;   // fixed point for the grid's integer adds: 1e-7 kg (m/s) a unit
export const SOIL = {
  damp: { phi: 38, coh: 6000 },
  dry: { phi: 32, coh: 0 },
  wet: { phi: 28, coh: 5000 },
};

const WGSL_COMMON = /* wgsl */`
struct Params {
  dims: vec4u,                 // NX, NY, NZ, particles
  dx: f32, invDx: f32, dt: f32, pVol: f32,
  pMass: f32, mu: f32, la: f32, alpha: f32,
  coh0: f32, cRes: f32, softSlip: f32, soften: f32,
  pose: vec4f,                 // bucket frame: x, y, angle (about z), 0
  pvel: vec4f,                 // its velocity: vx, vy, angular, 0
  bucket: vec4f,               // width, back radius, lip distance, steel thickness
  tf: vec4f,                   // T's polar angle, T's u, T's w, box width (z)
  grav: f32, scale: f32, pad0: f32, pad1: f32,
}
@group(0) @binding(0) var<uniform> U: Params;
fn nodeIndex(n: vec3i) -> u32 { return (u32(n.x) * U.dims.y + u32(n.y)) * U.dims.z + u32(n.z); }
`;

const WGSL_CLEAR = WGSL_COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> GI: array<i32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {   // the grid to zero (in the same pass as the steps: no pass breaks)
  let i = id.x; if (i < U.dims.x * U.dims.y * U.dims.z * 4u) { GI[i] = 0; }
}`;

// ---- sorting the points into blocks of 4 x 4 x 4 cells, once a frame (a counting sort: count, add up, place)
const WGSL_BLOCKS = /* wgsl */`
fn blockCount() -> vec3u { return (U.dims.xyz + vec3u(3u)) / 4u; }
fn blockOf(x: vec3f) -> u32 {
  let c = clamp(vec3i(floor(x * U.invDx)), vec3i(0), vec3i(U.dims.xyz) - vec3i(1));
  let b = vec3u(c) / 4u; let nb = blockCount();
  return (b.x * nb.y + b.y) * nb.z + b.z;
}`;
const WGSL_BCOUNT = WGSL_COMMON + WGSL_BLOCKS + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> CNT: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  atomicAdd(&CNT[blockOf(P[p * 8u].xyz)], 1u);
}`;
const WGSL_BSCAN = WGSL_COMMON + WGSL_BLOCKS + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> CNT: array<u32>;
@group(0) @binding(2) var<storage, read_write> START: array<u32>;   // nb + 1: where each block's points begin
@group(0) @binding(3) var<storage, read_write> CUR: array<u32>;
var<workgroup> part: array<u32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) li: u32) {   // one workgroup: each thread adds up a run of blocks, then the runs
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
const WGSL_BPLACE = WGSL_COMMON + WGSL_BLOCKS + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> P2: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> CUR: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  let q = atomicAdd(&CUR[blockOf(P[p * 8u].xyz)], 1u);
  for (var k = 0u; k < 8u; k++) { P2[q * 8u + k] = P[p * 8u + k]; }
}`;
// ---- particles to the grid by blocks: a workgroup takes one block's points and adds into a 9 x 9 x 9 tile of grid
// points in its own fast memory (the block, 2 cells round it for the stencil and for points that moved since the sort),
// then adds the tile into the grid once. A point whose stencil leaves the tile adds straight into the grid.
const WGSL_P2G_TILE = WGSL_COMMON + WGSL_BLOCKS + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> GI: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read> START: array<u32>;
var<workgroup> T: array<atomic<i32>, 2916>;   // 729 grid points x (momentum xyz, mass)
var<workgroup> rng: vec2u;
fn addAt(i: u32, v: f32) { atomicAdd(&GI[i], i32(round(v * U.scale))); }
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
  let k = -U.dt * U.pVol * 4.0 * U.invDx * U.invDx;
  for (var p = r.x + li; p < r.y; p += 128u) {
    let b = p * 8u;
    let x = P[b].xyz; let v = P[b + 1u].xyz;
    let c0 = P[b + 2u]; let c1 = P[b + 3u]; let c2 = P[b + 4u];
    let f0 = P[b + 5u]; let f1 = P[b + 6u]; let f2 = P[b + 7u];
    let a0 = vec3f(k * f0.w, k * c0.w, k * c1.w) + U.pMass * c0.xyz;
    let a1 = vec3f(k * c0.w, k * f1.w, k * c2.w) + U.pMass * c1.xyz;
    let a2 = vec3f(k * c1.w, k * c2.w, k * f2.w) + U.pMass * c2.xyz;
    let gx = x * U.invDx;
    let base = clamp(vec3i(floor(gx - 0.5)), vec3i(0), vec3i(U.dims.xyz) - vec3i(3));
    let fx = gx - vec3f(base);
    var W = array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
    let mv = U.pMass * v;
    let tb = base - org;
    let inTile = all(tb >= vec3i(0)) && all(tb <= vec3i(6));
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        for (var kk = 0; kk < 3; kk++) {
          let off = vec3i(i, j, kk);
          let dpos = (vec3f(off) - fx) * U.dx;
          let wt = W[i].x * W[j].y * W[kk].z;
          let mom = wt * (mv + vec3f(dot(a0, dpos), dot(a1, dpos), dot(a2, dpos)));
          if (inTile) {
            let t = tb + off; let ti = u32((t.x * 9 + t.y) * 9 + t.z) * 4u;
            atomicAdd(&T[ti], i32(round(mom.x * U.scale))); atomicAdd(&T[ti + 1u], i32(round(mom.y * U.scale)));
            atomicAdd(&T[ti + 2u], i32(round(mom.z * U.scale))); atomicAdd(&T[ti + 3u], i32(round(wt * U.pMass * U.scale)));
          } else {
            let n = nodeIndex(base + off) * 4u;
            addAt(n, mom.x); addAt(n + 1u, mom.y); addAt(n + 2u, mom.z); addAt(n + 3u, wt * U.pMass);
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

const WGSL_P2G = WGSL_COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> GI: array<atomic<i32>>;
fn addAt(i: u32, v: f32) { atomicAdd(&GI[i], i32(round(v * U.scale))); }
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.x; if (p >= U.dims.w) { return; }
  let b = p * 8u;
  let x = P[b].xyz; let v = P[b + 1u].xyz;
  let c0 = P[b + 2u]; let c1 = P[b + 3u]; let c2 = P[b + 4u];
  let f0 = P[b + 5u]; let f1 = P[b + 6u]; let f2 = P[b + 7u];
  let k = -U.dt * U.pVol * 4.0 * U.invDx * U.invDx;
  // affine = k tau + m C (rows); tau: diagonal in F's w, the rest in C's w
  let a0 = vec3f(k * f0.w, k * c0.w, k * c1.w) + U.pMass * c0.xyz;
  let a1 = vec3f(k * c0.w, k * f1.w, k * c2.w) + U.pMass * c1.xyz;
  let a2 = vec3f(k * c1.w, k * c2.w, k * f2.w) + U.pMass * c2.xyz;
  let gx = x * U.invDx;
  let base = clamp(vec3i(floor(gx - 0.5)), vec3i(0), vec3i(U.dims.xyz) - vec3i(3));
  let fx = gx - vec3f(base);
  var W = array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
  let mv = U.pMass * v;
  for (var i = 0; i < 3; i++) {
    for (var j = 0; j < 3; j++) {
      for (var kk = 0; kk < 3; kk++) {
        let off = vec3i(i, j, kk);
        let dpos = (vec3f(off) - fx) * U.dx;
        let wt = W[i].x * W[j].y * W[kk].z;
        let mom = wt * (mv + vec3f(dot(a0, dpos), dot(a1, dpos), dot(a2, dpos)));
        let n = nodeIndex(base + off) * 4u;
        addAt(n, mom.x); addAt(n + 1u, mom.y); addAt(n + 2u, mom.z); addAt(n + 3u, wt * U.pMass);
      }
    }
  }
}`;

const WGSL_STEEL = /* wgsl */`
fn steel(p: vec3f) -> f32 {   // signed distance to the bucket's steel (the lab's floored bucket: curved back, flat floor)
  let c = cos(U.pose.z); let s = sin(U.pose.z);
  let qx = p.x - U.pose.x; let qy = p.y - U.pose.y;
  let u = c * qx + s * qy; let w = -s * qx + c * qy; let z = p.z - U.tf.w * 0.5;
  let BW = U.bucket.x; let BR = U.bucket.y; let LP = U.bucket.z; let BT = U.bucket.w;
  let TF = U.tf.x; let TU = U.tf.y; let TW = U.tf.z;
  let r = sqrt(u * u + w * w); let psi = atan2(w, u);
  var dsh = abs(r - BR);
  if (psi > TF) { dsh = min(length(vec2f(u + BR, w)), length(vec2f(u - TU, w - TW))); }
  if (LP > BR + 1e-6) {
    let su = LP - TU; let sw = -TW;
    let h = clamp(((u - TU) * su + (w - TW) * sw) / (su * su + sw * sw), 0.0, 1.0);
    dsh = min(dsh, length(vec2f(u - TU - h * su, w - TW - h * sw)));
  }
  dsh = max(dsh - BT * 0.5, abs(z) - BW * 0.5);
  var ins = max(w, u * cos(TF) + w * sin(TF) - BR);
  if (psi < TF || psi > 0.0) { ins = max(ins, r - BR); }
  let dside = max(abs(abs(z) - BW * 0.5) - BT * 0.5, ins);
  return min(dsh, dside);
}
fn steelVel(p: vec3f) -> vec3f {
  let rx = p.x - U.pose.x; let ry = p.y - U.pose.y; let om = U.pvel.z;
  return vec3f(U.pvel.x - om * ry, U.pvel.y + om * rx, 0.0);
}`;

const WGSL_GRID = WGSL_COMMON + WGSL_STEEL + /* wgsl */`
@group(0) @binding(1) var<storage, read> GI: array<i32>;
@group(0) @binding(2) var<storage, read_write> GV: array<vec4f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x; let NX = U.dims.x; let NY = U.dims.y; let NZ = U.dims.z;
  if (n >= NX * NY * NZ) { return; }
  let m = f32(GI[n * 4u + 3u]) / U.scale;
  if (m <= 0.0) { GV[n] = vec4f(0.0); return; }
  var v = vec3f(f32(GI[n * 4u]), f32(GI[n * 4u + 1u]), f32(GI[n * 4u + 2u])) / U.scale / m;
  v.y -= U.dt * U.grav;
  let iz = n % NZ; let iy = (n / NZ) % NY; let ix = n / (NY * NZ);
  let pos = vec3f(f32(ix), f32(iy), f32(iz)) * U.dx;
  let d = steel(pos);
  if (d < U.dx) {   // in the steel or within a cell of it: nothing moves into it; it slides along with friction 0.5
    let e = 1e-3;
    let gr = vec3f(steel(pos + vec3f(e, 0.0, 0.0)) - d, steel(pos + vec3f(0.0, e, 0.0)) - d, steel(pos + vec3f(0.0, 0.0, e)) - d);
    let nrm = gr / (length(gr) + 1e-9);
    let vs = steelVel(pos);
    var rel = v - vs; let vn = dot(rel, nrm);
    if (vn < 0.0) { let vt = rel - vn * nrm; rel = vt * max(0.0, 1.0 - 0.5 * (-vn) / (length(vt) + 1e-9)); }
    v = vs + rel;
  }
  if (iy < 3u && v.y < 0.0) { v = vec3f(0.0); }   // the floor holds (rough)
  if (ix < 3u && v.x < 0.0) { v.x = 0.0; }
  if (iz < 3u && v.z < 0.0) { v.z = 0.0; }
  if (ix > NX - 3u && v.x > 0.0) { v.x = 0.0; }
  if (iy > NY - 3u && v.y > 0.0) { v.y = 0.0; }
  if (iz > NZ - 3u && v.z > 0.0) { v.z = 0.0; }
  GV[n] = vec4f(v, m);
}`;

const WGSL_G2P = WGSL_COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> P: array<vec4f>;
@group(0) @binding(2) var<storage, read> GV: array<vec4f>;

// Jacobi rotation of the symmetric a (rows) in the (p, q) plane, kept in v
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
  var x = P[b].xyz; var coh = P[b].w;
  let gx = x * U.invDx;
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
        let q = 4.0 * U.invDx * wt;
        r0 += q * g.x * dpos; r1 += q * g.y * dpos; r2 += q * g.z * dpos;
      }
    }
  }
  x += U.dt * nv;
  x = clamp(x, vec3f(U.dx), vec3f(U.dims.xyz) * U.dx - vec3f(2.0 * U.dx));
  // F <- (I + dt C) F, as rows
  let f0 = P[b + 5u].xyz; let f1 = P[b + 6u].xyz; let f2 = P[b + 7u].xyz;
  let m0 = vec3f(1.0, 0.0, 0.0) + U.dt * r0; let m1 = vec3f(0.0, 1.0, 0.0) + U.dt * r1; let m2 = vec3f(0.0, 0.0, 1.0) + U.dt * r2;
  let F0 = m0.x * f0 + m0.y * f1 + m0.z * f2;
  let F1 = m1.x * f0 + m1.y * f1 + m1.z * f2;
  let F2 = m2.x * f0 + m2.y * f1 + m2.z * f2;
  // SVD: A = F^T F (symmetric) -> V, its eigenvalues; sigma = sqrt; U's columns = F v / sigma
  var a = array<vec3f, 3>(
    vec3f(F0.x * F0.x + F1.x * F1.x + F2.x * F2.x, F0.x * F0.y + F1.x * F1.y + F2.x * F2.y, F0.x * F0.z + F1.x * F1.z + F2.x * F2.z),
    vec3f(0.0), vec3f(0.0));
  a[1] = vec3f(a[0].y, F0.y * F0.y + F1.y * F1.y + F2.y * F2.y, F0.y * F0.z + F1.y * F1.z + F2.y * F2.z);
  a[2] = vec3f(a[0].z, a[1].z, F0.z * F0.z + F1.z * F1.z + F2.z * F2.z);
  var V = array<vec3f, 3>(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));   // rows
  for (var sw = 0; sw < 5; sw++) { rot(&a, &V, 0, 1); rot(&a, &V, 0, 2); rot(&a, &V, 1, 2); }
  var vc = array<vec3f, 3>(vec3f(V[0].x, V[1].x, V[2].x), vec3f(V[0].y, V[1].y, V[2].y), vec3f(V[0].z, V[1].z, V[2].z));   // columns
  var sig = vec3f(sqrt(max(a[0].x, 1e-12)), sqrt(max(a[1].y, 1e-12)), sqrt(max(a[2].z, 1e-12)));
  var uc = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0; i < 3; i++) { let fv = vec3f(dot(F0, vc[i]), dot(F1, vc[i]), dot(F2, vc[i])); uc[i] = fv / max(length(fv), 1e-12); }
  // the soil's law: Drucker-Prager in log strain, cohesion as a shift of the cone, cracks and slip take it away
  var e = log(max(sig, vec3f(1e-4)));
  var cn = coh;
  let kk3 = 3.0 * U.la + 2.0 * U.mu;
  var shift = cn / kk3;
  e -= vec3f(shift);
  let tr = e.x + e.y + e.z; let eh = e - vec3f(tr / 3.0);
  let ehn = length(eh) + 1e-12;
  let dg = ehn + kk3 / (2.0 * U.mu) * tr * U.alpha;
  if (tr >= 0.0) {
    e = vec3f(0.0);
    if (U.soften > 0.5) { cn = min(cn, U.cRes); shift = cn / kk3; }
  } else if (dg > 0.0) {
    e = e - dg * eh / ehn;
    if (U.soften > 0.5 && cn > U.cRes) { cn = U.cRes + (cn - U.cRes) * exp(-dg / U.softSlip); }
  }
  e += vec3f(shift);
  let sn = exp(e);
  // F = U diag(sn) V^T (rows), Kirchhoff stress tau = U diag(2 mu e + la tr e) U^T
  let tr2 = e.x + e.y + e.z;
  let ts = 2.0 * U.mu * e + vec3f(U.la * tr2);
  var Fr = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var T = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0; i < 3; i++) {
    let ui = vec3f(uc[0][i], uc[1][i], uc[2][i]);   // row i of U
    Fr[i] = ui.x * sn.x * vc[0] + ui.y * sn.y * vc[1] + ui.z * sn.z * vc[2];
    T[i] = ui.x * ts.x * uc[0] + ui.y * ts.y * uc[1] + ui.z * ts.z * uc[2];
  }
  P[b] = vec4f(x, cn);
  P[b + 1u] = vec4f(nv, P[b + 1u].w);
  P[b + 2u] = vec4f(r0, T[0].y); P[b + 3u] = vec4f(r1, T[0].z); P[b + 4u] = vec4f(r2, T[1].z);
  P[b + 5u] = vec4f(Fr[0], T[0].x); P[b + 6u] = vec4f(Fr[1], T[1].y); P[b + 7u] = vec4f(Fr[2], T[2].z);
}`;

// the lab's v6 dig path (keys relative to the ground's top): time, x, y, bucket angle
export function digKeys(S) {
  return [[0.0, 0.60, S + 0.85, -1.5], [0.3, 0.60, S + 0.85, -1.5], [0.9, 0.65, S + 0.37, -1.37], [2.7, 1.55, S + 0.37, -1.30],
    [3.7, 1.80, S + 0.35, -0.15], [4.5, 1.90, S + 0.95, 0.45], [6.1, 3.15, S + 0.95, 0.45], [7.3, 3.15, S + 1.07, -2.2],
    [8.3, 2.45, S + 1.12, -0.6], [10.0, 2.45, S + 1.12, -0.6]];
}
export function pathAt(K, t) {
  for (let i = 0; i + 1 < K.length; i++) {
    const a = K[i], b = K[i + 1];
    if (t <= b[0]) { let f = (t - a[0]) / (b[0] - a[0]); f = f * f * (3 - 2 * f); return [1, 2, 3].map(k => a[k] + (b[k] - a[k]) * f); }
  }
  return K[K.length - 1].slice(1);
}

export class MpmSoil {
  // opts: { dx, LX, LY, LZ, bed, ppc, mat, E, cfl, seed }
  constructor(device, opts = {}) {
    this.device = device;
    const o = this.o = Object.assign({ dx: 0.08, LX: 4.0, LY: 2.0, LZ: 2.0, bed: 0.55, ppc: 2, mat: 'damp', E: 3.5e5, nu: 0.3, rho: 1600,
      cfl: 1.0, cRes: 0, softSlip: 0.1, settle: 0.4, BW: 0.8, BR: 0.45, LP: 0.6, BT: 0.06 }, opts);
    const dx = o.dx;
    this.NX = Math.round(o.LX / dx); this.NY = Math.floor(o.LY / dx); this.NZ = Math.floor(o.LZ / dx);
    this.SURF = (2 + Math.floor(o.bed / dx)) * dx;
    // the step: the lab's 1.2e-4 s at 3.33 cm cells for E 3.5e5, scaled with the cell and the speed of sound (cfl x it)
    this.dt = 1.2e-4 * (dx / (4.0 / 120)) * Math.sqrt(3.5e5 / o.E) * o.cfl;
    const pv = (dx / o.ppc) ** 3;
    this.pVol = pv; this.pMass = o.rho * pv;
    this.mu = o.E / (2 * (1 + o.nu)); this.la = o.E * o.nu / ((1 + o.nu) * (1 - 2 * o.nu));
    const s = SOIL[o.mat] || SOIL.damp, sphi = Math.sin(s.phi * Math.PI / 180);
    this.alpha = Math.sqrt(2 / 3) * 2 * sphi / (3 - sphi); this.coh0 = s.coh;
    this.TF = -Math.acos(Math.min(1, o.BR / o.LP)); this.TU = o.BR * Math.cos(this.TF); this.TW = o.BR * Math.sin(this.TF);
    this.keys = digKeys(this.SURF); this.t = 0;
  }
  seedParticles() {   // the lab's lattice: ppc a cell edge with a jitter, the bed from 2 cells up, its cohesion 0.75-1.25 of the soil's
    const o = this.o, dx = o.dx, ppc = o.ppc;
    const nx = (this.NX - 4) * ppc, ny = Math.floor(o.bed / dx) * ppc, nz = (this.NZ - 4) * ppc;
    const n = nx * ny * nz, d = new Float32Array(n * 32);
    let rs = o.seed || 12345; const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs / 4294967296; };
    let p = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
      const b = p * 32;
      d[b] = (2 + (i + rnd()) / ppc) * dx; d[b + 1] = (2 + (j + rnd()) / ppc) * dx; d[b + 2] = (2 + (k + rnd()) / ppc) * dx;
      d[b + 3] = this.coh0 * (0.75 + 0.5 * rnd());
      d[b + 20] = 1; d[b + 25] = 1; d[b + 30] = 1;   // F = I (rows at vec4 5, 6, 7)
      d[b + 7] = p;   // the point's own number (the velocity's w), kept through the block sort
      p++;
    }
    if (o.order === 'shuffle') {   // neighbours far apart in the list, so a batch of threads rarely adds into one grid spot at once
      const t = new Float32Array(32);
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); t.set(d.subarray(i * 32, i * 32 + 32)); d.copyWithin(i * 32, j * 32, j * 32 + 32); d.set(t, j * 32); }
    }
    this.n = n; return d;
  }
  async init() {
    const dev = this.device, o = this.o;
    const data = this.seedParticles();
    const nodes = this.NX * this.NY * this.NZ;
    this.P = dev.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    dev.queue.writeBuffer(this.P, 0, data);
    this.GI = dev.createBuffer({ size: nodes * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.nb = Math.ceil(this.NX / 4) * Math.ceil(this.NY / 4) * Math.ceil(this.NZ / 4);
    this.P2 = dev.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.CNT = dev.createBuffer({ size: this.nb * 4, usage: GPUBufferUsage.STORAGE });
    this.START = dev.createBuffer({ size: (this.nb + 1) * 4, usage: GPUBufferUsage.STORAGE });
    this.CUR = dev.createBuffer({ size: this.nb * 4, usage: GPUBufferUsage.STORAGE });
    this.GV = dev.createBuffer({ size: nodes * 16, usage: GPUBufferUsage.STORAGE });
    this.UB = dev.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const mk = async (code, label) => {
      const m = dev.createShaderModule({ code, label });
      const info = await m.getCompilationInfo();
      const errs = info.messages.filter(x => x.type === 'error');
      if (errs.length) throw new Error(label + ': ' + errs.map(e => `${e.lineNum}:${e.linePos} ${e.message}`).join('; '));
      return dev.createComputePipeline({ layout: 'auto', compute: { module: m, entryPoint: 'main' }, label });
    };
    this.pClear = await mk(WGSL_CLEAR, 'clear'); this.pP2G = await mk(WGSL_P2G, 'p2g'); this.pGrid = await mk(WGSL_GRID, 'grid'); this.pG2P = await mk(WGSL_G2P, 'g2p');
    const bg = (pl, bufs) => dev.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: bufs.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
    this.pBCount = await mk(WGSL_BCOUNT, 'bcount'); this.pBScan = await mk(WGSL_BSCAN, 'bscan'); this.pBPlace = await mk(WGSL_BPLACE, 'bplace');
    this.pP2GT = await mk(WGSL_P2G_TILE, 'p2g-tile');
    this.bBCount = bg(this.pBCount, [this.UB, this.P, this.CNT]); this.bBScan = bg(this.pBScan, [this.UB, this.CNT, this.START, this.CUR]);
    this.bBPlace = bg(this.pBPlace, [this.UB, this.P, this.P2, this.CUR]); this.bP2GT = bg(this.pP2GT, [this.UB, this.P, this.GI, this.START]);
    this.bClear = bg(this.pClear, [this.UB, this.GI]); this.bP2G = bg(this.pP2G, [this.UB, this.P, this.GI]);
    this.bGrid = bg(this.pGrid, [this.UB, this.GI, this.GV]);
    this.bG2P = bg(this.pG2P, [this.UB, this.P, this.GV]);
    this.nodes = nodes;
    this.sub = Math.max(1, Math.round((1 / 30) / this.dt));
    return this;
  }
  writeParams(pose, pvel) {
    const o = this.o, ab = new ArrayBuffer(144), u = new Uint32Array(ab), f = new Float32Array(ab);
    u[0] = this.NX; u[1] = this.NY; u[2] = this.NZ; u[3] = this.n;
    f.set([o.dx, 1 / o.dx, this.dt, this.pVol, this.pMass, this.mu, this.la, this.alpha,
      this.coh0, o.cRes, o.softSlip, this.t >= o.settle ? 1 : 0], 4);
    f.set([pose[0], pose[1], pose[2], 0, pvel[0], pvel[1], pvel[2], 0, o.BW, o.BR, o.LP, o.BT, this.TF, this.TU, this.TW, o.LZ], 16);
    f.set([9.81, SCALE, 0, 0], 32);
    this.device.queue.writeBuffer(this.UB, 0, ab);
  }
  // one 1/30 s frame: the pose held for the frame with its velocity (as the lab does), `sub` small steps
  frame(encoder) {
    const a = pathAt(this.keys, this.t), b = pathAt(this.keys, this.t + 1 / 30);
    this.pose = a; this.writeParams(a, [(b[0] - a[0]) * 30, (b[1] - a[1]) * 30, (b[2] - a[2]) * 30]);
    const wgP = Math.ceil(this.n / 64), wgN = Math.ceil(this.nodes / 64), wgC = Math.ceil(this.nodes * 4 / 64);
    const tiled = this.o.tiled !== 0;
    if (tiled) {   // sort the points into blocks (the list order changes; the drawing reads the same buffer)
      const sp = encoder.beginComputePass();
      sp.setPipeline(this.pBCount); sp.setBindGroup(0, this.bBCount); sp.dispatchWorkgroups(wgP);
      sp.setPipeline(this.pBScan); sp.setBindGroup(0, this.bBScan); sp.dispatchWorkgroups(1);
      sp.setPipeline(this.pBPlace); sp.setBindGroup(0, this.bBPlace); sp.dispatchWorkgroups(wgP);
      sp.end();
      encoder.copyBufferToBuffer(this.P2, 0, this.P, 0, this.n * 128);
    }
    const pass = encoder.beginComputePass();   // every small step in one pass (each dispatch sees the last one's writes)
    for (let s = 0; s < this.sub; s++) {
      pass.setPipeline(this.pClear); pass.setBindGroup(0, this.bClear); pass.dispatchWorkgroups(wgC);
      const sk = this.o.skip | 0;   // timing only: 1 skips particles-to-grid, 2 the grid, 4 grid-to-particles
      if (!(sk & 1)) {
        if (tiled) { pass.setPipeline(this.pP2GT); pass.setBindGroup(0, this.bP2GT); pass.dispatchWorkgroups(this.nb); }
        else { pass.setPipeline(this.pP2G); pass.setBindGroup(0, this.bP2G); pass.dispatchWorkgroups(wgP); }
      }
      if (!(sk & 2)) { pass.setPipeline(this.pGrid); pass.setBindGroup(0, this.bGrid); pass.dispatchWorkgroups(wgN); }
      if (!(sk & 4)) { pass.setPipeline(this.pG2P); pass.setBindGroup(0, this.bG2P); pass.dispatchWorkgroups(wgP); }
    }
    pass.end();
    this.t += 1 / 30;
  }
  async readPositions() {   // positions and cohesion (vec4 a point), for checks
    const dev = this.device, size = this.n * 16;
    const st = dev.createBuffer({ size: this.n * 128, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = dev.createCommandEncoder(); enc.copyBufferToBuffer(this.P, 0, st, 0, this.n * 128); dev.queue.submit([enc.finish()]);
    await st.mapAsync(GPUMapMode.READ); const all = new Float32Array(st.getMappedRange().slice(0)); st.unmap(); st.destroy();
    const out = new Float32Array(this.n * 4), vel = new Float32Array(this.n * 3);   // in the points' own order
    for (let q = 0; q < this.n; q++) {
      const p = all[q * 32 + 7] | 0;
      for (let c = 0; c < 4; c++) out[p * 4 + c] = all[q * 32 + c];
      for (let c = 0; c < 3; c++) vel[p * 3 + c] = all[q * 32 + 4 + c];
    }
    return { pos: out, vel, size };
  }
}
