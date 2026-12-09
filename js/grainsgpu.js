// The grain physics on the graphics chip (WebGPU compute: phones on iOS 26 and newer, most computers), so a bucket can
// hold about ten thousand 5 cm grains instead of fifteen hundred 9 cm ones (PLAN_GRAINS step 2: "finer grains").
// The same rules as js/grains.js (weight, friction, moisture's pull, clods that crack when pulled or crushed, mud's
// thickness and grip, stack scaling, the at-rest hold, the overlap pre-pass, the game's bucket as a distance map),
// re-shaped to run every grain at once:
//  - neighbours: a hashed grid of cells holding up to 8 grains each, filled every small step, and from it each grain's
//    list of the (up to 16) grains near enough to touch this step, so the passes look at those alone;
//  - contacts and links: each grain works out its own push from every touching neighbour and link (both sides of a pair
//    see the same positions, so they agree), the pushes averaged (Macklin 2014's constraint averaging) and applied;
//  - all state in four buffers (phones allow only 8 storage buffers to a shader).
// The core version (js/grains.js) builds the load (loadBucket) and stays the fallback; this one takes it over.
import { MOIST, TUNE, STACK_HEIGHT, PLATE_GRIP } from './grains.js?b=cfd07b6965';

const WG = 64, K = 8, L = 12, NB = 16, PMAX = 12, G = 9.81;
// The finer grains need more friction than the core version's 9 cm ones for the same heap. Round grains can't lock
// together the way real, angular grains of dirt do; with 9 cm ones the coarse heap made up for it, with 5 cm ones a dry
// heap slid to 21 deg. Friction x1.6 (an effective friction for angular grains) and 6 small steps a frame bring a
// dry dump's heap to 29 deg (real dry loose soil: 30-35), measured by dev/check_grains_gpu.mjs. (Settling the grains one
// after another in alternating groups of cells, as the core does, was tried: it lowered every contact's grip and the
// heap ran flat, so the pushes stay all at once, averaged.)
// sep: the contacts averaged on their own, apart from moisture's pull and the clod links (see solve)
export const GPU_TUNE = { mu: 1.6, relax: 1.5, iters: 8, sub: 0, sleepK: 1, ease: 'avpl', sep: 1 };
// the at-rest limit is for a grain this size here (the chip's tuned size, 5.6 cm grains): it grows with the grain (SLEEP_R0)
const GPU_SLEEP_R0 = 0.028;

export async function gpuDevice() {
  try {
    if (!navigator.gpu) return null;
    const a = await navigator.gpu.requestAdapter(); if (!a) return null;
    return await a.requestDevice();
  } catch (e) { return null; }
}

const STACK_H = STACK_HEIGHT.toFixed(2), PLATE_MU = PLATE_GRIP.toFixed(2);
const WGSL = /* wgsl */`
struct P {
  a: vec4f,     // n, hash mask, outline points, regions base for the "in" positions (0 or n)
  b: vec4f,     // h, g, cell, margin
  c: vec4f,     // mu, muK, coh, cohGap
  d: vec4f,     // linkK, linkBreak, plastic, crush
  e: vec4f,     // stick, stickGap, visc, adhere
  f: vec4f,     // sleep, still, scale, groundY (with a ground window: the slope past which the ground is a wall, 0: none)
  g: vec4f,     // groundMu, half width, vmax, bucket on
  bpos: vec4f,  // pin xyz, ang
  bprev: vec4f, // pin xyz at the step's start, ang then
  map: vec4f,   // x0, y0, D, NX
  map2: vec4f,  // NY, out base (where "out" positions go), last pass (1/0), relax
  x: vec4f,     // flat steel plates (the truck's box): how many, this small step's start and end as a share of the frame, their grip (x1 normally)
  y: vec4f,     // 1: the contacts averaged on their own (moisture's pull and the clod links apart); ground window rows (0: flat ground); its start in F; grains leaving this frame
  z: vec4f,     // the ground window: x0, z0, cell, columns (the game's ground under a truck tip, js/graintip.js)
  w: vec4f,     // the game's tip (0: off): once landed the most speed sideways and up; the most sideways in the air; share of sideways speed kept a small step on the bare ground; how much heavier a still grain counts
  v: vec4f,     // the bucket's heading (its turn about the vertical through its pin; the game's bucket swings): now, at the step's start; dug ground (js/soilblock.js): the share of the stretch a link across a natural clod's edge takes to crack (0: all alike), mud's creep cap (x touching; 0: none)
};
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> V: array<vec4f>;        // posA | posB | prev | vel | velB | tmp
@group(0) @binding(2) var<storage, read_write> I: array<i32>;          // flags | links | cell items | near lists
@group(0) @binding(3) var<storage, read_write> F: array<f32>;          // ws | link rest | map (sd, gx, gy) | outline xy | plates
@group(0) @binding(4) var<storage, read_write> C: array<atomic<u32>>;  // cell counts

fn N() -> u32 { return u32(p.a.x); }
fn PREV() -> u32 { return 2u * N(); }
fn VEL() -> u32 { return 3u * N(); }
fn VELB() -> u32 { return 4u * N(); }
fn TMP() -> u32 { return 5u * N(); }
fn LINKS() -> u32 { return N(); }                 // in I
fn CELLS() -> u32 { return N() + N() * ${L}u; }   // in I
fn NBR() -> u32 { return CELLS() + (u32(p.a.y) + 1u) * ${K}u; }   // in I: each grain's near grains, -1 after the last
fn REST() -> u32 { return N(); }                  // in F
fn MAPB() -> u32 { return N() + N() * ${L}u; }    // in F
fn OUTL() -> u32 { return MAPB() + 3u * u32(p.map.w) * u32(p.map2.x); }
fn PANB() -> u32 { return OUTL() + 2u * u32(p.a.z); }   // plates: the frame's start pose (c u v n), its end pose, hu hv th -

// dug ground's shear test (js/soilblock.js shear): after the leaving grains' list, F holds the shear limit (0: off), each
// link slot's offset when bonded (3 a slot), each grain's turn (a quaternion w x y z) and its bond count
fn SB() -> u32 { return u32(p.y.z) + max(1u, u32(p.z.w) * u32(p.y.y)) + N(); }
fn RVB() -> u32 { return SB() + 4u; }
// FIRM GROUND AHEAD OF THE DIG (js/graindig.js holdAt). Ground fails in a wedge that reaches about as far ahead of the
// cutting edge as the edge is deep; beyond it the ground does not know the bucket is there. A block of bonded grains
// did: pushed at one end it slid and stretched as a sheet, and a carpet of crumbs ran out 2 to 3 bucket widths ahead
// of the bucket while the bucket moved a quarter of one (the cold checker, 8 Dec: real dirt stays within half a bucket
// width of the lip). So a grain still in the ground (32: set when the block is made, cleared for good the first time
// the line has passed it) past a line across the pull is held like the rim. The line: F[SB + 1..3] = a point x, z on
// it and the way the ground beyond lies (an angle + 100; 0: no line).
fn firm(i: u32) -> bool {
  let fl = I[i];
  if ((fl & 16) != 0) { return true; }
  if ((fl & 32) == 0) { return false; }
  let a = F[SB() + 3u]; if (a == 0.0) { return false; }
  let x = V[PREV() + i].xz;
  return dot(x - vec2f(F[SB() + 1u], F[SB() + 2u]), vec2f(cos(a - 100.0), sin(a - 100.0))) > 0.0;
}
fn QB() -> u32 { return RVB() + 3u * N() * ${L}u; }
fn CB() -> u32 { return QB() + 4u * N(); }
fn rotOf(g: u32) -> mat3x3f {
  let o = QB() + 4u * g; let w = F[o]; let x = F[o + 1u]; let y = F[o + 2u]; let z = F[o + 3u];
  return mat3x3f(vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
                 vec3f(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
                 vec3f(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y)));
}
fn cellOf(q: vec3f) -> vec3i { return vec3i(floor(q / p.b.z)); }
fn hashOf(c: vec3i) -> u32 {
  let h = (bitcast<u32>(c.x) * 73856093u) ^ (bitcast<u32>(c.y) * 19349663u) ^ (bitcast<u32>(c.z) * 83492791u);
  return h & u32(p.a.y);
}

@compute @workgroup_size(${WG}) fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  var q = V[i]; let o = V[PREV() + i];
  V[PREV() + i] = vec4f(q.xyz, o.w);
  // held (16): the undug ground's rim, standing for the ground beyond (js/soilblock.js): it does not move, and counts
  // as far heavier than any grain pushing on it
  if (firm(i)) { V[VEL() + i] = vec4f(0.0); F[i] = 1e-6; I[i] = I[i] & ~15; return; }
  if ((I[i] & 32) != 0 && F[SB() + 3u] != 0.0) { I[i] = I[i] & ~32; }   // (the line has passed it: free from here on)
  var v = V[VEL() + i]; v.y -= p.b.y * p.b.x;
  q = vec4f(q.xyz + v.xyz * p.b.x, q.w);
  V[i] = q; V[VEL() + i] = v;
  F[i] = o.w * exp(p.f.z * min(${STACK_H}, q.y - groundH(q.x, q.z)));   // a stack holds: lower grains count heavier (up to a heap's height)
  // (the game's tip: a grain lying still counts heavier again, so dirt landing on the pile settles into it rather than
  // knocking the grains it lands on up out of it: "they pop out of the pile like popcorn", the owner 6 Dec)
  if (p.w.w > 0.0 && (I[i] >> 8) > 0) { F[i] = F[i] / p.w.w; }   // (F is a share of the push: smaller is heavier; checker, 6 Dec)
  I[i] = I[i] & ~15;                                 // touch, steel, held-from-below and on-the-ground cleared (the at-rest count kept)
}
@compute @workgroup_size(${WG}) fn clearCells(@builtin(global_invocation_id) id: vec3u) {
  if (id.x > u32(p.a.y)) { return; }
  atomicStore(&C[id.x], 0u);
}
@compute @workgroup_size(${WG}) fn bin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let h = hashOf(cellOf(V[i].xyz));
  let s = atomicAdd(&C[h], 1u);
  if (s < ${K}u) { I[CELLS() + h * ${K}u + s] = i32(i); }
}
// each grain's near grains: within touching reach plus the margin (moisture's reach, or a tenth), found once a step
@compute @workgroup_size(${WG}) fn gather(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let qi = V[i]; var k = 0u; let c0 = cellOf(qi.xyz);
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var d = -1; d <= 1; d++) {
    let h = hashOf(c0 + vec3i(a, b, d)); let m = min(atomicLoad(&C[h]), ${K}u);
    for (var s = 0u; s < m; s++) {
      let j = u32(I[CELLS() + h * ${K}u + s]); if (j == i || k >= ${NB}u) { continue; }
      let qj = V[j]; let rr = (qi.w + qj.w) * (1.0 + p.b.w);
      let dv = qi.xyz - qj.xyz; if (dot(dv, dv) < rr * rr) { I[NBR() + i * ${NB}u + k] = i32(j); k++; }
    }
  }}}
  if (k < ${NB}u) { I[NBR() + i * ${NB}u + k] = -1; }
}
// overlaps the grains had at the step's start eased out without speed (both the start and the end move)
@compute @workgroup_size(${WG}) fn unOverlap(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let oi = V[PREV() + i]; let ri = V[i].w; let wi = F[i];
  var corr = vec3f(0.0); var cnt = 0.0;
  for (var s = 0u; s < ${NB}u; s++) {
      let jj = I[NBR() + i * ${NB}u + s]; if (jj < 0) { break; } let j = u32(jj);
      let dv = oi.xyz - V[PREV() + j].xyz; let dist = max(length(dv), 1e-6); let pen = ri + V[j].w - dist;
      if (pen > 0.0) { corr += dv / dist * pen * wi / (wi + F[j]); cnt += 1.0; }
  }
  V[TMP() + i] = vec4f(corr / max(1.0, cnt), 0.0);
}
@compute @workgroup_size(${WG}) fn applyUnOverlap(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  if (firm(i)) { return; }
  var c = V[TMP() + i].xyz;
  // the game's ground window: where it has risen under a grain (dirt merged into it), lifted with the grain's last
  // place too, so it gains no speed (pushed out in the solve it was flung up off the heap at metres a second)
  if (p.y.y > 0.5) { let o = V[PREV() + i].xyz + c; c += groundOut(o, V[i].w).xyz; }   // (a wall: out sideways, groundOut)
  V[i] = vec4f(V[i].xyz + c, V[i].w); V[PREV() + i] = vec4f(V[PREV() + i].xyz + c, V[PREV() + i].w);
}

fn inOutline(x: f32, y: f32) -> bool {
  let m = u32(p.a.z); let o = OUTL(); var ins = false; var j = m - 1u;
  for (var k = 0u; k < m; k++) {
    let xi = F[o + 2u * k]; let yi = F[o + 2u * k + 1u]; let xj = F[o + 2u * j]; let yj = F[o + 2u * j + 1u];
    if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { ins = !ins; }
    j = k;
  }
  return ins;
}
fn mapAt(bx: f32, by: f32) -> vec3f {   // the bucket's distance map: distance from the steel, and the way out of it
  let fa = (bx - p.map.x) / p.map.z; let fb = (by - p.map.y) / p.map.z; let NX = u32(p.map.w); let NY = u32(p.map2.x);
  if (fa < 0.0 || fb < 0.0 || fa >= f32(NX - 1u) || fb >= f32(NY - 1u)) { return vec3f(1e9, 0.0, 1.0); }
  let a0 = u32(fa); let b0 = u32(fb); let ta = fa - f32(a0); let tb = fb - f32(b0); let o = b0 * NX + a0; let B = MAPB();
  let d = (F[B + 3u * o] * (1.0 - ta) + F[B + 3u * (o + 1u)] * ta) * (1.0 - tb) + (F[B + 3u * (o + NX)] * (1.0 - ta) + F[B + 3u * (o + NX + 1u)] * ta) * tb;
  var oc = o; if (ta >= 0.5) { oc += 1u; } if (tb >= 0.5) { oc += NX; }
  return vec3f(d, F[B + 3u * oc + 1u], F[B + 3u * oc + 2u]);
}

// one pass: every grain's push from its touching neighbours (apart, friction, moisture's pull) and its clod links,
// averaged; then the ground and the bucket's steel
// the ground's height: flat at y 0, or (a truck tip in the game) the game's ground from a height window, bilinear,
// held to its edge outside it
fn groundH(x: f32, z: f32) -> f32 {
  if (p.y.y < 0.5) { return p.f.w; }
  let nx = i32(p.z.w); let nz = i32(p.y.y); let hb = u32(p.y.z);
  let fx = clamp((x - p.z.x) / p.z.z, 0.0, f32(nx - 1) - 0.001); let fz = clamp((z - p.z.y) / p.z.z, 0.0, f32(nz - 1) - 0.001);
  let i = i32(floor(fx)); let j = i32(floor(fz)); let tx = fx - f32(i); let tz = fz - f32(j);
  let k = hb + u32(j * nx + i);
  return mix(mix(F[k], F[k + 1u], tx), mix(F[k + u32(nx)], F[k + u32(nx) + 1u], tx), tz);
}
// what the ground pushes a grain out by (xyz; w 1: by a wall). Flat or sloping ground: straight up, as ever. A steep
// bank in the height window (the side of the dig's pit, js/graindig.js: p.f.w, the slope past which it is one) is a
// WALL: out along its face's own normal, hardly up at all. Pushed straight up there, a grain squeezed sideways past the
// pit's rim onto the window's one-cell ramp (0.76 m of height in 0.1 m) went up 7 times as fast as it came in: dry
// earth thrown 0.25 m up in a twentieth of a second at the trench's side and its near end, 5 to 28 grains a dig (8 Dec)
fn groundOut(x: vec3f, r: f32) -> vec4f {
  let gp = groundH(x.x, x.z) + r - x.y;
  if (gp <= 0.0) { return vec4f(0.0); }
  if (p.y.y > 0.5 && p.f.w > 0.0) {
    let e = 0.25 * p.z.z;   // (a quarter cell either side: at half a cell, flat ground within 2.4 cm of the ramp's top or foot read as wall and a grain lying there lost its footing; the code checker, 8 Dec)
    let gx = (groundH(x.x + e, x.z) - groundH(x.x - e, x.z)) / (2.0 * e); let gz = (groundH(x.x, x.z + e) - groundH(x.x, x.z - e)) / (2.0 * e);
    let g2 = gx * gx + gz * gz;
    if (g2 > p.f.w * p.f.w) { let k = gp / (1.0 + g2); return vec4f(-gx * k, k, -gz * k, 1.0); }
  }
  return vec4f(0.0, gp, 0.0, 0.0);
}
// grains leaving (merged into the game's ground, js/graintip.js): each moved far off to a spot of its own a metre
// from the next, still, its links cut (the grains it was linked to break theirs on the stretch), so it touches
// nothing again. Their numbers are in F after the ground window.
@compute @workgroup_size(${WG}) fn park(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(p.y.w)) { return; }
  let pb = u32(p.y.z) + max(1u, u32(p.z.w) * u32(p.y.y));
  let i = u32(F[pb + id.x]); if (i >= N()) { return; }
  let r = V[i].w; let far = vec3f(10000.0 + f32(i % 256u), 1000.0 + r, 10000.0 + f32(i / 256u));
  V[i] = vec4f(far, r); V[N() + i] = vec4f(far, r); V[PREV() + i] = vec4f(far, V[PREV() + i].w); V[VEL() + i] = vec4f(0.0);
  for (var l = 0u; l < ${L}u; l++) { I[LINKS() + i * ${L}u + l] = -1; }
}
@compute @workgroup_size(${WG}) fn solve(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let IN = u32(p.a.w); let OUT = u32(p.map2.y); let last = p.map2.z > 0.5;
  if (firm(i)) { V[OUT + i] = V[IN + i]; return; }
  let pi = V[IN + i]; let oi = V[PREV() + i].xyz; let ri = pi.w; let wsi = F[i]; let wi = V[PREV() + i].w;
  let mu = p.c.x; let muK = p.c.y; let coh = p.c.z; let gap = p.c.w;
  var corr = vec3f(0.0); var cnt = 0.0; var corrB = vec3f(0.0); var cntB = 0.0; var flags = I[i];
  for (var s = 0u; s < ${NB}u; s++) {
      let jj = I[NBR() + i * ${NB}u + s]; if (jj < 0) { break; } let j = u32(jj);
      let pj = V[IN + j]; let dv = pi.xyz - pj.xyz; let dist = max(length(dv), 1e-6); let rr = ri + pj.w;
      let ai = wsi / (wsi + F[j]); let nrm = dv / dist;
      if (dist < rr) {
        let pen = rr - dist; flags = flags | select(1, 5, nrm.y > 0.3);   // (4: a grain under it holds it up)
        var dc = nrm * pen * ai;
        var sl = (pi.xyz - oi) - (pj.xyz - V[PREV() + j].xyz); sl -= dot(sl, nrm) * nrm;
        let st = length(sl);
        if (st > 1e-9) { var f = 1.0; if (st >= mu * pen) { f = min(1.0, muK * pen / st); } dc -= sl * f * ai; }
        corr += dc; cnt += 1.0;
      } else if (coh > 0.0 && dist < rr * (1.0 + gap)) {
        corrB -= nrm * (dist - rr) * coh * ai; cntB += 1.0;
      }
  }
  // the clod's links: hold together; crack when pulled too far or crushed; wet clay sets in its new length
  for (var k = 0u; k < ${L}u; k++) {
    let li = LINKS() + i * ${L}u + k; let raw = I[li]; if (raw < 0) { continue; }
    let j = raw & 0x3FFFFFFF;   // (bit 30: the link crosses a natural clod's edge, js/soilblock.js)
    let pj = V[IN + u32(j)]; let dv = pi.xyz - pj.xyz; let dist = max(length(dv), 1e-6); let rest = F[REST() + i * ${L}u + k];
    let strain = (dist - rest) / rest;
    var brk = p.d.y; if ((raw & 0x40000000) != 0 && p.v.z > 0.0) { brk = p.d.y * p.v.z; }
    // (dug ground: the steel cuts a bond. A link whose middle is in the bucket's shell or teeth, or across a side plate,
    // breaks: without this, a chain of linked grains under the lifted bucket stretched link by link (the averaged pulls
    // are soft) and hung from the load in a column to the ground. In the bucket's own unswung frame: the game's bucket
    // swings, js/graindig.js)
    if (p.v.z > 0.0 && p.g.w > 0.5) {
      var mid = (pi.xyz + pj.xyz) * 0.5; var zi = pi.z; var zj = pj.z;
      if (p.v.x != 0.0) {
        let yc = cos(p.v.x); let ys = sin(p.v.x); let rm = mid - p.bpos.xyz;
        mid = p.bpos.xyz + vec3f(rm.x * yc - rm.z * ys, rm.y, rm.x * ys + rm.z * yc);
        zi = p.bpos.z + (pi.x - p.bpos.x) * ys + (pi.z - p.bpos.z) * yc; zj = p.bpos.z + (pj.x - p.bpos.x) * ys + (pj.z - p.bpos.z) * yc;
      }
      let dz = abs(mid.z - p.bpos.z);
      if (dz <= p.g.y + 0.03) {
        let bc = cos(p.bpos.w); let bs = sin(p.bpos.w); let mx = mid.x - p.bpos.x; let my = mid.y - p.bpos.y;
        let bx = mx * bc + my * bs; let by = -mx * bs + my * bc;
        if (mapAt(bx, by).x < 0.0 || ((abs(zi - p.bpos.z) > p.g.y) != (abs(zj - p.bpos.z) > p.g.y) && inOutline(bx, by))) { I[li] = -1; continue; }
      }
    }
    if (strain > brk || strain < -p.d.w * p.d.y) { I[li] = -1; continue; }
    if (last && p.v.z > 0.0) {   // dug ground sheared out of shape (its offset fits neither end's turn): cracked
      let shr = F[SB()];
      if (shr > 0.0 && F[CB() + i] >= 3.0 && F[CB() + u32(j)] >= 3.0) {
        let o = RVB() + 3u * (i * ${L}u + k); let r = vec3f(F[o], F[o + 1u], F[o + 2u]); let e = -dv;
        let dmin = min(length(e - rotOf(i) * r), length(e - rotOf(u32(j)) * r));
        if (dmin > shr * length(r)) { I[li] = -1; continue; }
      }
    }
    if (last && p.d.z > 0.0) { var nr = rest + (dist - rest) * p.d.z; if (p.v.w > 0.0) { nr = min(nr, p.v.w * (ri + pj.w)); } F[REST() + i * ${L}u + k] = nr; }   // (dug mud creeps only so far, then tears)
    if (dist > rest) { let wj = V[PREV() + u32(j)].w; corrB -= dv / dist * (dist - rest) * p.d.x * wi / (wi + wj); cntB += 1.0; }
  }
  // (averaged together, a grain held by links and moisture's pull had its contacts' friction shared out among them
  // too: the more it was held, the less it gripped, and damp ran flatter than dry)
  var q = pi.xyz + select((corr + corrB) / max(1.0, cnt + cntB), corr / max(1.0, cnt) + corrB / max(1.0, cntB), p.y.x > 0.5) * p.map2.w;
  // the ground: flat, gripping
  let go = groundOut(q, ri); let gp = go.y;
  if (gp > 0.0 && go.w > 0.5) { q += go.xyz; flags = flags | 1; }   // (a steep bank: a wall, it holds nothing up)
  else if (gp > 0.0) {
    q.y += gp; flags = flags | 13;   // (8: on the ground itself)
    let sx = q.x - oi.x; let sz = q.z - oi.z; let st = sqrt(sx * sx + sz * sz);
    if (st > 1e-9) { var f = 1.0; if (st >= p.g.x * gp) { f = min(1.0, p.g.x * 0.8 * gp / st); } q.x -= sx * f; q.z -= sz * f; }
  }
  // the bucket: its back (the distance map) and its two side plates (cut to its outline), with friction against the
  // steel's own move and (wet) a film of mud that holds up to its strength
  // (the game's bucket also swings: the grain is taken into the bucket's own unswung frame, turned about the vertical
  // through its pin, and back after; the lab's bucket never swings, heading 0, so nothing changes there)
  // (only grains within reach of the pin: the turn there and back costs float rounding, kept off grains far away; the
  // step-start position goes into the step-start frame, its heading and pin then, so the steel's swing drags a grain
  // riding in it: checker, 6 Dec)
  let bpin = p.bpos.xyz; let bcy = cos(p.v.x); let bsy = sin(p.v.x); var oib = oi;
  let bturn = p.g.w > 0.5 && p.v.x != 0.0 && length((q - bpin).xz) < 4.0;
  if (bturn) {
    let rq = q - bpin; q = bpin + vec3f(rq.x * bcy - rq.z * bsy, rq.y, rq.x * bsy + rq.z * bcy);
    let pp = p.bprev.xyz; let pcy = cos(p.v.y); let psy = sin(p.v.y);
    let ro = oi - pp; oib = pp + vec3f(ro.x * pcy - ro.z * psy, ro.y, ro.x * psy + ro.z * pcy);
  }
  if (p.g.w > 0.5 && abs(q.z - p.bpos.z) < p.g.y + ri + 0.15) {
    let c = cos(p.bpos.w); let s = sin(p.bpos.w); let cp = cos(p.bprev.w); let sp = sin(p.bprev.w);
    let dx = q.x - p.bpos.x; let dy = q.y - p.bpos.y; let bx = dx * c + dy * s; let by = -dx * s + dy * c;
    let wmove = vec3f(p.bpos.x + bx * c - by * s - (p.bprev.x + bx * cp - by * sp), p.bpos.y + bx * s + by * c - (p.bprev.y + bx * sp + by * cp), p.bpos.z - p.bprev.z);
    let smu = 0.55 + p.e.x; let sgap = p.e.y;
    if (abs(q.z - p.bpos.z) <= p.g.y + ri) {
      let m = mapAt(bx, by);
      if (m.x < ri * (1.0 + sgap) + 1e-4) {
        let n = vec3f(m.y * c - m.z * s, m.y * s + m.z * c, 0.0); flags = flags | 2;
        if (m.x < ri) {
          let pen = ri - m.x; q += n * pen;
          var sl = (q - oib) - wmove; sl -= dot(sl, n) * n; let st = length(sl);
          if (st > 1e-9) { var f = 1.0; if (st >= smu * pen) { f = min(1.0, 0.8 * smu * pen / st); } q -= sl * f; }
        } else if (p.e.x > 0.0) {
          let away = dot((q - oib) - wmove, n); if (away > 0.0) { q -= n * min(away, p.e.w * p.e.x); }
        }
      }
    }
    for (var side = 0; side < 2; side++) {
      var nz = 1.0; var hgt = q.z - (p.bpos.z - p.g.y);
      if (side == 1) { nz = -1.0; hgt = (p.bpos.z + p.g.y) - q.z; }
      if (hgt < -0.12 || hgt > ri * (1.0 + sgap) + 1e-4) { continue; }
      if (!inOutline(bx, by)) { continue; }
      flags = flags | 2;
      if (hgt < ri) {
        let pen = ri - hgt; q.z += nz * pen;
        let sx = (q.x - oib.x) - wmove.x; let sy = (q.y - oib.y) - wmove.y; let st = sqrt(sx * sx + sy * sy);
        if (st > 1e-9) { var f = 1.0; if (st >= smu * pen) { f = min(1.0, 0.8 * smu * pen / st); } q.x -= sx * f; q.y -= sy * f; }
      } else if (p.e.x > 0.0) {
        let away = (q.z - oib.z) * nz; if (away > 0.0) { q.z -= nz * min(away, p.e.w * p.e.x); }
      }
    }
  }
  if (bturn) {   // back to the world: turned the other way
    let rb = q - bpin; q = bpin + vec3f(rb.x * bcy + rb.z * bsy, rb.y, -rb.x * bsy + rb.z * bcy);
  }
  // flat steel plates (the truck's box), each where it is this small step, moving from where it was at its start
  let np = u32(p.x.x); let psmu = (${PLATE_MU} + p.e.x) * p.x.w; let psgap = p.e.y;
  for (var k = 0u; k < np; k++) {
    let o = PANB() + k * 28u;
    let c0 = vec3f(F[o], F[o + 1u], F[o + 2u]); let u0 = vec3f(F[o + 3u], F[o + 4u], F[o + 5u]);
    let v0 = vec3f(F[o + 6u], F[o + 7u], F[o + 8u]); let n0 = vec3f(F[o + 9u], F[o + 10u], F[o + 11u]);
    let c1 = vec3f(F[o + 12u], F[o + 13u], F[o + 14u]); let u1 = vec3f(F[o + 15u], F[o + 16u], F[o + 17u]);
    let v1 = vec3f(F[o + 18u], F[o + 19u], F[o + 20u]); let n1 = vec3f(F[o + 21u], F[o + 22u], F[o + 23u]);
    // a plate has two faces: the grain meets the one on the side it came from (pushed out the far face, a grain
    // falling past the outside of a wall was pulled through the steel in one step and flung off at up to 12 m/s)
    let cS = mix(c0, c1, p.x.y); var sg = 1.0; if (dot(oi - cS, mix(n0, n1, p.x.y)) < 0.0) { sg = -1.0; }
    let c = mix(c0, c1, p.x.z); let u = mix(u0, u1, p.x.z); let v = mix(v0, v1, p.x.z); let n = sg * normalize(mix(n0, n1, p.x.z));
    let rel = q - c; let hgt = dot(rel, n);
    if (hgt < -F[o + 26u] || hgt > ri * (1.0 + psgap) + 1e-4) { continue; }
    let a = dot(rel, u); if (abs(a) > F[o + 24u]) { continue; }
    let b = dot(rel, v); if (abs(b) > F[o + 25u]) { continue; }
    flags = flags | 2;
    let wmove = (c + a * u + b * v + hgt * n) - (mix(c0, c1, p.x.y) + a * mix(u0, u1, p.x.y) + b * mix(v0, v1, p.x.y) + hgt * sg * mix(n0, n1, p.x.y));
    if (hgt < ri) {
      let pen = ri - hgt; q += n * pen;
      var sl = (q - oi) - wmove; sl -= dot(sl, n) * n; let st = length(sl);
      if (st > 1e-9) { var f = 1.0; if (st >= psmu * pen) { f = min(1.0, 0.8 * psmu * pen / st); } q -= sl * f; }
    } else if (p.e.x > 0.0) {
      let away = dot((q - oi) - wmove, n); if (away > 0.0) { q -= n * min(away, p.e.w * p.e.x); }
    }
  }
  V[OUT + i] = vec4f(q, ri);
  I[i] = flags;
}
// speeds from the move; the at-rest hold (slow, resting on something, not on steel, for a while)
@compute @workgroup_size(${WG}) fn finish(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  if (firm(i)) { V[i] = vec4f(V[PREV() + i].xyz, V[i].w); V[VEL() + i] = vec4f(0.0); return; }   // (PREV's w is the inverse mass, not the radius)
  let q = V[i]; let o = V[PREV() + i];
  var v = (q.xyz - o.xyz) / p.b.x; let sp = length(v);
  if (sp > p.g.z) { v *= p.g.z / sp; }
  var fl = I[i]; var slow = fl >> 8;
  // landed (on the ground or the heap, off the steel): damp dirt hitting dirt dies there, it does not ricochet. Without
  // this a grain knocked by the stream skated metres out across the yard like sauce (the owner, 6 Dec: "an ant hill",
  // "dirt doesn't splash out that far"). Grains running down the heap's face go slower than this, so the heap still flows.
  if (p.w.x > 0.0 && (fl & 4) != 0 && (fl & 2) == 0) {
    let hs = length(v.xz); if (hs > p.w.x) { v = vec3f(v.x * p.w.x / hs, v.y, v.z * p.w.x / hs); }
    v.y = min(v.y, min(p.w.x, 0.3));   // (held up: at most 0.3 m/s upward, a nudge, never a hop)
    if ((fl & 8) != 0) { v = vec3f(v.x * p.w.z, v.y, v.z * p.w.z); }   // on the bare ground: it stops dead there
  }
  // in the air, no faster sideways than a load slides out of a tipping box (faster ones were kicks from the solver
  // pushing overlapping grains apart, flung across the yard), and never fast upward: grains on the heap under the tail
  // were squeezed between the tail (swinging down as the box tips) and the heap and shot up 1.7 m, to fly out of the
  // box metres across the yard (6 Dec)
  if (p.w.x > 0.0) { v.y = min(v.y, p.w.x); }
  if (p.w.y > 0.0) { let hs = length(v.xz); if (hs > p.w.y) { v = vec3f(v.x * p.w.y / hs, v.y, v.z * p.w.y / hs); } }
  // (the at-rest limit is per metre of radius: see SLEEP_R0. Only held up from below: that limit is above the speed
  // gravity gives in one small step, so a grain whose support was dug or merged away would hang asleep in the air)
  if (sp < p.f.x * q.w && (fl & 4) != 0 && (fl & 2) == 0) { slow = min(slow + 1, 255); } else { slow = 0; }
  I[i] = (fl & 255) | (slow << 8);
  if (f32(slow) >= p.f.y) { V[i] = vec4f(o.xyz, q.w); V[VEL() + i] = vec4f(0.0); return; }
  V[VEL() + i] = vec4f(v * 0.999, 0.0);
}
// each grain's turn: the best-fit rotation of its bonded neighbours' offsets now against when bonded (shape matching,
// rotation extraction after Mueller et al. 2016, warm started), so a clod tumbling whole keeps its bonds (as grains.js fitRot)
@compute @workgroup_size(${WG}) fn fitRot(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let sb = SB(); if (F[sb] <= 0.0) { return; }
  let IN = u32(p.a.w); let pi = V[IN + i].xyz;
  var A0 = vec3f(0.0); var A1 = vec3f(0.0); var A2 = vec3f(0.0); var cnt = 0.0;
  for (var k = 0u; k < ${L}u; k++) {
    let raw = I[LINKS() + i * ${L}u + k]; if (raw < 0) { continue; }
    let e = V[IN + u32(raw & 0x3FFFFFFF)].xyz - pi; let o = RVB() + 3u * (i * ${L}u + k);
    A0 += e * F[o]; A1 += e * F[o + 1u]; A2 += e * F[o + 2u]; cnt += 1.0;
  }
  F[CB() + i] = cnt;
  if (cnt < 3.0) { return; }
  let qo = QB() + 4u * i; var q = vec4f(F[qo], F[qo + 1u], F[qo + 2u], F[qo + 3u]);
  for (var it = 0; it < 4; it++) {
    let w = q.x; let x = q.y; let y = q.z; let z = q.w;
    let c0 = vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y));
    let c1 = vec3f(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x));
    let c2 = vec3f(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y));
    let om = (cross(c0, A0) + cross(c1, A1) + cross(c2, A2)) / (abs(dot(c0, A0) + dot(c1, A1) + dot(c2, A2)) + 1e-9);
    let an = length(om); if (an < 1e-7) { break; }
    let h = sin(an * 0.5) / an; let tw = cos(an * 0.5); let t = om * h;
    q = normalize(vec4f(tw * w - t.x * x - t.y * y - t.z * z, tw * x + t.x * w + t.y * z - t.z * y, tw * y - t.x * z + t.y * w + t.z * x, tw * z + t.x * y - t.y * x + t.z * w));
  }
  F[qo] = q.x; F[qo + 1u] = q.y; F[qo + 2u] = q.z; F[qo + 3u] = q.w;
}
// mud's thickness: touching grains move more alike
@compute @workgroup_size(${WG}) fn thicken(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  let qi = V[i]; let vi = V[VEL() + i].xyz; var dv = vec3f(0.0);
  for (var s = 0u; s < ${NB}u; s++) {
      let jj = I[NBR() + i * ${NB}u + s]; if (jj < 0) { break; } let j = u32(jj);
      let qj = V[j]; if (length(qi.xyz - qj.xyz) > (qi.w + qj.w) * 1.05) { continue; }
      dv += (V[VEL() + j].xyz - vi) * p.e.z * 0.5;
  }
  V[VELB() + i] = vec4f(vi + dv, 0.0);
}
@compute @workgroup_size(${WG}) fn thickened(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= N()) { return; }
  V[VEL() + i] = V[VELB() + i];
}
`;

const PIPES = new WeakMap();   // device -> its compiled programs
// the programs for a device, built the first time (the game calls it once the chip is there, so no tip or dump waits)
export function gpuPrograms(dev) {
  let P = PIPES.get(dev);
  if (!P) {
    const mod = dev.createShaderModule({ code: WGSL });
    const layout = dev.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      ...[1, 2, 3, 4].map((b) => ({ binding: b, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } })),
    ] });
    const pl = dev.createPipelineLayout({ bindGroupLayouts: [layout] }), pipe = {};
    for (const e of ['integrate', 'clearCells', 'bin', 'gather', 'unOverlap', 'applyUnOverlap', 'solve', 'finish', 'thicken', 'thickened', 'park', 'fitRot'])
      pipe[e] = dev.createComputePipeline({ layout: pl, compute: { module: mod, entryPoint: e } });
    P = { layout, pipe }; PIPES.set(dev, P);
  }
  return P;
}
// the same, built in the background (the game calls this while it loads): made the plain way the chip put the work off
// until the first bucket dump and the picture stood still for 0.3 to 0.6 s there, once, on a browser's first run.
export async function gpuProgramsReady(dev) {
  let P = PIPES.get(dev); if (P) return P;
  if (!dev.createComputePipelineAsync) return gpuPrograms(dev);
  const mod = dev.createShaderModule({ code: WGSL });
  const layout = dev.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
    ...[1, 2, 3, 4].map((b) => ({ binding: b, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } })),
  ] });
  const pl = dev.createPipelineLayout({ bindGroupLayouts: [layout] }), pipe = {}, names = ['integrate', 'clearCells', 'bin', 'gather', 'unOverlap', 'applyUnOverlap', 'solve', 'finish', 'thicken', 'thickened', 'park', 'fitRot'];
  const made = await Promise.all(names.map((e) => dev.createComputePipelineAsync({ layout: pl, compute: { module: mod, entryPoint: e } })));
  if (PIPES.get(dev)) return PIPES.get(dev);
  names.forEach((e, i) => { pipe[e] = made[i]; }); P = { layout, pipe }; PIPES.set(dev, P); return P;
}
const CUT = new Int32Array(L).fill(-1);
export class GpuGrains {
  // dev: a GPUDevice; cpu: a js/grains.js Grains already loaded (loadBucket) with its clods; bk: its bucket (or null)
  // win (optional): the ground as a height window { x0, z0, D, NX, NZ, h } in place of the flat ground at y 0
  constructor(dev, cpu, bk, win = null) {
    this.dev = dev; this.n = cpu.n; this.bk = bk; this.moist = cpu.moist || 'damp'; this.kx = cpu.kx || null;   // (kx: the undug ground's own numbers, js/soilblock.js BANK)
    const n = this.n; let rmax = 0; for (let i = 0; i < n; i++) rmax = Math.max(rmax, cpu.r[i]);
    this.rmax = rmax;
    let hs = 1; while (hs < 2 * n) hs <<= 1; this.hs = hs;
    const map = bk && bk.map, NX = map ? map.NX : 1, NY = map ? map.NY : 1;
    const outline = bk && bk.prof ? bk.prof.outer.concat(bk.prof.teeth.slice(1, 2)) : [[0, 0]];
    this.plates = bk && bk.steelPlates ? bk.steelPlates().slice(0, PMAX) : bk && !map && bk.panels ? bk.panels().slice(0, PMAX) : [];   // the truck's box (the lab's bucket has its own map; the game's bucket dump: its map and a truck box's plates, steelPlates)
    this.nOut = outline.length;
    // V: posA | posB | prev | vel | velB | tmp
    const Vd = new Float32Array(6 * n * 4);
    for (let i = 0; i < n; i++) {
      Vd.set([cpu.x[i], cpu.y[i], cpu.z[i], cpu.r[i]], 4 * i);
      Vd.set([cpu.x[i], cpu.y[i], cpu.z[i], cpu.r[i]], 4 * (n + i));
      Vd.set([cpu.x[i], cpu.y[i], cpu.z[i], cpu.w[i]], 4 * (2 * n + i));
      Vd.set([cpu.vx[i], cpu.vy[i], cpu.vz[i], 0], 4 * (3 * n + i));
    }
    // I: flags | links (L a grain, -1 none) | cell items
    const Id = new Int32Array(n + n * L + hs * K + n * NB).fill(-1); for (let i = 0; i < n; i++) Id[i] = (cpu.held && cpu.held[i] ? 16 : 0) | (cpu.bank && cpu.bank[i] ? 32 : 0);   // (16: held, the undug ground's rim)
    const shear = cpu.kx && cpu.kx.shear && cpu.lrx ? cpu.kx.shear : 0; this.shear = shear;   // (dug ground: bonds also break by shear)
    const Fd = new Float32Array(n + n * L + 3 * NX * NY + 2 * outline.length + 28 * PMAX + (win ? win.NX * win.NZ : 1) + n + 4 + (shear ? 3 * n * L + 5 * n : 0));
    this.panB = n + n * L + 3 * NX * NY + 2 * outline.length; this.hB = this.panB + 28 * PMAX; this.win = win;
    this.parkB = this.hB + (win ? win.NX * win.NZ : 1); this.parkQ = []; this.parkN = 0;
    const SB = this.parkB + n, RV = SB + 4, QB = RV + 3 * n * L; Fd[SB] = shear; this.sbB = SB;   // (as SB(), RVB(), QB() in the shader)
    if (shear) for (let i = 0; i < n; i++) Fd[QB + 4 * i] = 1;   // (no turn yet)
    if (win) Fd.set(win.h, this.hB);
    const used = new Int32Array(n);
    for (let l = 0; l < cpu.nl; l++) {
      if (!cpu.lon[l]) continue;
      const a = cpu.la[l], b = cpu.lb[l], r = cpu.lrest[l], wk = cpu.lweak && cpu.lweak[l] ? 0x40000000 : 0;
      if (used[a] >= L || used[b] >= L) continue;
      if (shear) { const ra = RV + 3 * (a * L + used[a]), rb = RV + 3 * (b * L + used[b]); Fd[ra] = cpu.lrx[l]; Fd[ra + 1] = cpu.lry[l]; Fd[ra + 2] = cpu.lrz[l]; Fd[rb] = -cpu.lrx[l]; Fd[rb + 1] = -cpu.lry[l]; Fd[rb + 2] = -cpu.lrz[l]; }
      Id[n + a * L + used[a]] = b | wk; Fd[n + a * L + used[a]] = r; used[a]++;
      Id[n + b * L + used[b]] = a | wk; Fd[n + b * L + used[b]] = r; used[b]++;
    }
    const MB = n + n * L;
    if (map) for (let k = 0; k < NX * NY; k++) { Fd[MB + 3 * k] = map.sd[k]; Fd[MB + 3 * k + 1] = map.gx[k]; Fd[MB + 3 * k + 2] = map.gy[k]; }
    const OB = MB + 3 * NX * NY; outline.forEach(([x, y], k) => { Fd[OB + 2 * k] = x; Fd[OB + 2 * k + 1] = y; });
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const mk = (data, usage) => { const b = dev.createBuffer({ size: Math.max(16, data.byteLength), usage }); dev.queue.writeBuffer(b, 0, data); return b; };
    this.V = mk(Vd, S); this.I = mk(Id, S); this.F = mk(Fd, S); this.C = mk(new Uint32Array(hs + 1), S);
    this.read = dev.createBuffer({ size: n * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.pos = new Float32Array(n * 4); this.pending = false; this.fresh = false;
    // the programs: built once per device and shared (a bucket dump starts a new set of grains every ~20 s: building
    // them each time stalled the game ~40 ms a dump)
    const P = gpuPrograms(dev);
    this.layout = P.layout; this.pipe = P.pipe;
    // small steps: a falling grain (7 m/s at the end of the 2 m drop) may move only about two thirds of its radius in
    // one; more and it sinks into the heap and the heap splashes flat (5 cm grains, the core version: 2 steps 18 deg,
    // 4 steps 31; the chip: 4 steps 23 deg, 6 steps 29)
    let rmean = 0; for (let i = 0; i < n; i++) rmean += cpu.r[i] / n;
    this.sub = GPU_TUNE.sub || Math.max(2, Math.ceil(7 / 60 / (0.7 * rmean))); this.iters = GPU_TUNE.iters & ~1;
    // the extra friction is for grains finer than the core version's 9 cm (where its own numbers give real heaps):
    // all of it at 5.6 cm (whose heaps came out too flat without it), none at 9 cm and up (the truck's 12 cm grains)
    this.muK = GPU_TUNE.muAll ? GPU_TUNE.mu : 1 + (GPU_TUNE.mu - 1) * Math.min(1, Math.max(0, (0.045 - rmean) / (0.045 - 0.028)));   // (even: the last pass lands in posA)
    this.ubuf = null; this.groups = [];   // one uniform block (and bind group) per dispatch, all in one buffer
    this.map = { x0: map ? map.x0 : 0, y0: map ? map.y0 : 0, D: map ? map.D : 1, NX, NY };
    this.angPrev = bk ? bk.ang : 0; this.posPrev = bk ? bk.pos.slice() : [0, 0, 0]; this.yawPrev = bk ? bk.yaw || 0 : 0;
  }
  setMoisture(m) { this.moist = m; }
  destroy() { for (const b of [this.V, this.I, this.F, this.C, this.read, this.ubuf]) try { if (b) b.destroy(); } catch (e) { /* gone */ } }
  uniform(s, it, bpos, bprev) {
    const k = { ...MOIST[this.moist], ...(this.kx || {}) }, n = this.n, h = 1 / 60 / this.sub, margin = Math.max(0.1, k.cohGap);
    // the core version's numbers are per small step at 2 a frame; with more small steps the clod links, mud's
    // thickness and wet clay's setting would act more often each second, so each is eased to the same effect a second
    // (not eased, wet hung from the bucket in long ropes), and mud's grip on steel (a force: a distance that goes as the
    // step squared) shrinks with the step. Moisture's pull is left as it is: averaged with the contacts it is already
    // softer than the core's (eased as well, damp heaped at 32 deg instead of 37). ?ease= picks: c pull, l links,
    // v thickness, p clay setting, a grip.
    const per = 2 / this.sub, ease = (x) => 1 - Math.pow(1 - Math.min(0.999, x), per);
    const E = GPU_TUNE.ease;
    if (E.includes('c')) k.coh = ease(k.coh); if (E.includes('l')) k.linkK = ease(k.linkK); if (E.includes('v')) k.visc = ease(k.visc); if (E.includes('p')) k.plastic = ease(k.plastic);
    const adhere = TUNE.adhere * (E.includes('a') ? per * per : 1);
    const IN = it < 0 ? 0 : (it % 2 === 0 ? 0 : n), OUT = it < 0 ? 0 : (it % 2 === 0 ? n : 0);
    return [
      n, this.hs - 1, this.nOut, IN,
      h, G, 2 * this.rmax * (1 + margin), margin,
      k.mu * this.muK, k.muK * this.muK, k.coh, k.cohGap,
      k.linkK, k.linkBreak, k.plastic, TUNE.crush,
      k.stick, k.stickGap, k.visc, adhere,
      TUNE.sleep * GPU_TUNE.sleepK * (k.rest ?? 1) * TUNE.restK / GPU_SLEEP_R0, TUNE.still, TUNE.scale, this.win && this.wall ? this.wall : 0,   // (wall: with a ground window, the slope past which the ground is a wall, groundOut; flat ground's height otherwise, 0)
      0.9, this.bk ? this.bk.W / 2 : 0, this.vmax || 12, this.bk && this.bk.map ? 1 : 0,   // (vmax: no grain faster than this, m/s; the game's dig sets its own, js/graindig.js)
      ...bpos, ...bprev,
      this.map.x0, this.map.y0, this.map.D, this.map.NX,
      this.map.NY, OUT, it === this.iters - 1 ? 1 : 0, GPU_TUNE.relax,
      this.plates.length, s / this.sub, (s + 1) / this.sub, GPU_TUNE.pmu ?? 1,
      GPU_TUNE.sep ? 1 : 0, this.win ? this.win.NZ : 0, this.hB, this.parkN,
      ...(this.win ? [this.win.x0, this.win.z0, this.win.D, this.win.NX] : [0, 0, 1, 1]),
      ...(this.land ? [this.land, this.landAir || 0, this.landKeep ?? 1, this.restHeavy || 0] : [0, 0, 1, 0]),
      ...(this.yawS || [0, 0]), k.weak || 0, k.creep || 0,
    ];
  }
  ensure(count) {   // uniform blocks 256 bytes apart (the alignment every device allows)
    if (this.groups.length >= count) return;
    if (this.ubuf) this.ubuf.destroy();
    this.ubuf = this.dev.createBuffer({ size: count * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.groups = [];
    for (let k = 0; k < count; k++) this.groups.push(this.dev.createBindGroup({ layout: this.layout, entries: [{ binding: 0, resource: { buffer: this.ubuf, offset: 256 * k, size: 256 } }, { binding: 1, resource: { buffer: this.V } }, { binding: 2, resource: { buffer: this.I } }, { binding: 3, resource: { buffer: this.F } }, { binding: 4, resource: { buffer: this.C } }] }));
  }
  // one frame (1/60 s) of physics; the bucket's pose at the frame's end (its start is the last call's)
  step() {
    const dev = this.dev, n = this.n, bk = this.bk, wg = Math.ceil(n / WG), wc = Math.ceil((this.hs + 1) / WG);
    // (the angles unwrapped: a heading or curl that wrapped a whole turn in a frame swept the steel through every grain; checker, 6 Dec)
    const wr = (d) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
    const a0 = this.angPrev, a1 = bk ? a0 + wr(bk.ang - a0) : 0, p0 = this.posPrev, p1 = bk ? bk.pos : [0, 0, 0], list = [], y0 = this.yawPrev || 0, y1 = bk ? y0 + wr((bk.yaw || 0) - y0) : 0;
    this.parkN = this.parkQ.length;
    if (this.parkN) { dev.queue.writeBuffer(this.F, 4 * this.parkB, new Float32Array(this.parkQ)); this.parkQ.length = 0; list.push(['park', Math.ceil(this.parkN / WG), this.uniform(0, -1, [0, 0, 0, 0], [0, 0, 0, 0])]); }
    for (let s = 0; s < this.sub; s++) {
      const f0 = s / this.sub, f1 = (s + 1) / this.sub, lerp = (a, b, t) => a + (b - a) * t;
      const bprev = [lerp(p0[0], p1[0], f0), lerp(p0[1], p1[1], f0), lerp(p0[2], p1[2], f0), lerp(a0, a1, f0)];
      const bpos = [lerp(p0[0], p1[0], f1), lerp(p0[1], p1[1], f1), lerp(p0[2], p1[2], f1), lerp(a0, a1, f1)];
      this.yawS = [lerp(y0, y1, f1), lerp(y0, y1, f0)];
      const add = (e, it, count) => list.push([e, count, this.uniform(s, it, bpos, bprev)]);
      add('integrate', -1, wg); add('clearCells', -1, wc); add('bin', -1, wg); add('gather', -1, wg);
      add('unOverlap', -1, wg); add('applyUnOverlap', -1, wg);
      for (let it = 0; it < this.iters; it++) { if (this.shear && it === this.iters - 1) add('fitRot', it, wg); add('solve', it, wg); }   // (dug ground: each grain's turn, before the last pass's shear test)   // (an even count: the result is back in posA)
      add('finish', -1, wg);
      if (MOIST[this.moist].visc > 0) { add('thicken', -1, wg); add('thickened', -1, wg); }
    }
    this.angPrev = a1; this.posPrev = p1.slice(); this.yawPrev = y1;
    if (this.plates.length) {   // the plates' poses at the frame's start (kept last frame) and now
      const P = new Float32Array(28 * this.plates.length);
      this.plates.forEach((pl, k) => { const a = pl.p || pl; P.set([...a.c, ...a.u, ...a.v, ...a.n, ...pl.c, ...pl.u, ...pl.v, ...pl.n, pl.hu, pl.hv, pl.th, 0], 28 * k); pl.keep(); });
      dev.queue.writeBuffer(this.F, 4 * this.panB, P);
    }
    this.ensure(list.length);
    const U = new Float32Array(list.length * 64); list.forEach((x, k) => U.set(x[2], 64 * k));
    dev.queue.writeBuffer(this.ubuf, 0, U);
    const enc = dev.createCommandEncoder(), ps = enc.beginComputePass();
    list.forEach(([e, count], k) => { ps.setPipeline(this.pipe[e]); ps.setBindGroup(0, this.groups[k]); ps.dispatchWorkgroups(count); });
    ps.end();
    if (!this.pending) enc.copyBufferToBuffer(this.V, 0, this.read, 0, n * 16);
    dev.queue.submit([enc.finish()]);
    // the chip's own time for the frame, and busy until it is done (the page waits rather than pile frames up)
    // (timed only when nothing else was waiting on the chip: the tests hand it many frames at once)
    const t0 = performance.now(), timed = !this.inflight; this.inflight = (this.inflight || 0) + 1; this.busy = true;
    dev.queue.onSubmittedWorkDone().then(() => { this.inflight--; this.busy = this.inflight > 0; if (timed) this.ms = this.ms ? this.ms * 0.8 + (performance.now() - t0) * 0.2 : performance.now() - t0; });
    if (!this.pending) {
      this.pending = true;
      this.read.mapAsync(GPUMapMode.READ).then(() => { this.pos.set(new Float32Array(this.read.getMappedRange())); this.read.unmap(); this.pending = false; this.fresh = true; }).catch(() => { this.pending = false; });
    }
  }
  // the dig's firm ground (the shader's firm()): grains still in the ground past the line through x, z, on the side
  // the angle points to, are held. No line: holdLine()
  holdLine(x, z, ang) { this.dev.queue.writeBuffer(this.F, 4 * (this.sbB + 1), new Float32Array(x === undefined ? [0, 0, 0] : [x, z, ang + 100])); }
  // a new ground window (same place and size: the dirt merged into it has raised it), rows j0..j1
  ground(win, j0 = 0, j1 = win.NZ - 1) { this.win = win; this.dev.queue.writeBuffer(this.F, 4 * (this.hB + j0 * win.NX), win.h, j0 * win.NX, (j1 - j0 + 1) * win.NX); }
  // grain i leaves (merged into the game's ground) at the start of the next frame: see the park pass
  park(i) { this.parkQ.push(i); }
  // grain i's own bonds are let go (the game's dig: dirt hanging off the lifted bucket falls as loose dirt, js/graindig.js)
  cut(i) { this.dev.queue.writeBuffer(this.I, 4 * (this.n + i * L), CUT); }
  // wait until the last positions are read back (tests)
  async settle() { await this.dev.queue.onSubmittedWorkDone(); while (this.pending) await new Promise((r) => setTimeout(r, 1)); }
  // read the positions as they are now (tests: the running read-back is taken when the last one is done, so after many
  // frames at once it was up to 0.25 s old, and a picture showed the load where it had been, under the lifted bucket)
  async readNow() {
    await this.settle();
    const enc = this.dev.createCommandEncoder(); enc.copyBufferToBuffer(this.V, 0, this.read, 0, this.n * 16); this.dev.queue.submit([enc.finish()]);
    this.pending = true; await this.read.mapAsync(GPUMapMode.READ); this.pos.set(new Float32Array(this.read.getMappedRange())); this.read.unmap(); this.pending = false; this.fresh = true;
  }
  // copy the read-back positions into a js/grains.js Grains (for drawing and measuring)
  into(g) { const P = this.pos; for (let i = 0; i < this.n; i++) { g.x[i] = P[4 * i]; g.y[i] = P[4 * i + 1]; g.z[i] = P[4 * i + 2]; } this.fresh = false; }
}
