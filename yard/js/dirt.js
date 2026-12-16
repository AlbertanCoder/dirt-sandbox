// Dirt Sandbox: dirt physics core. No three.js in here, so the same code runs in the browser and in Node tests.
// Units: metres, seconds, kilograms. "Bank m3" = dirt as it sits undisturbed in the ground; dug dirt swells.
//
// Three states, as in the plan (and the pro operator-training sims):
//   1. ground at rest: a height grid (bank soil + a loose layer on top), slides to its real resting angle
//   2. dirt in motion: clods (falling, bouncing once, then melting back into whatever grid they land on)
//   3. dirt carried: the bucket's load, held according to the bucket's real shape, tilt and acceleration
// Every move is bookkept so total dirt is kept exactly (the volume test checks it every stage).

export const SOIL = {
  swell: 1.25,          // dug dirt takes 25% more room than in the ground (common earth / clay till)
  looseDeg: 34,         // loose dry dirt settles at about 34 degrees (each spot a little either side: settleJit)
  // hold, then let go: dug dirt is clods that lock together, so it does not flow like a liquid. Each spot of loose dirt
  // stands up to a steeper angle of its own (standMin..standMax degrees above where it settles; clods lock in clumps
  // of clump x clump spots, 20 cm, so the angles come in patches) and does not move at all until something makes it
  // steeper than that. Then the part of it above its stopping angle (from where it settles up to stopShare of the way
  // to where it stood) breaks loose and runs: it keeps going down any ground steeper than where it settles (less
  // runDeg), passing on runShare of itself each slide pass (360 a second: a lump runs about 3.6 m/s, bigger lumps carry
  // more), and stops dead on flatter ground, at the foot or on a ledge, or once it is a film thinner than minFilm. The
  // dirt it runs over stays put unless the extra weight takes it past its own standing angle. Where it stops it locks
  // again, never less steep than it now lies. Slopes are judged the same whichever way they face (all 8 neighbours
  // together), so piles come out round and lumpy, between about 34 and 40 degrees (35.8 on average, dev/probe_slide.mjs),
  // and a pile is still within about a second of the last dirt landing. shakeDeg: a spot letting go lowers its
  // neighbours' standing angle by this much (0: tried at 1.5 and 3, it kept slides going for seconds).
  settleJit: 2.5, standMin: 2.5, standMax: 8, stopShare: 0.15, runDeg: 0, runShare: 0.2, minFilm: 5e-4, shakeDeg: 0, clump: 4,
  bankDeg: 60,          // undisturbed clay till cut face: steeper than this and it caves
  heapDeg: 45,          // damp clay heaped in a bucket: the 1:1 heap buckets are rated with (SAE J296)
  holdDeg: 75,          // once loaded, damp clay's stickiness holds a face this steep (a 0.3 m heap stands ~vertical)
  heapHoldDeg: 75,      // the heap above the mouth has no steel under it: fix list 12.2 wants ~50 here, but on its own that throws
                        // ~0.3 m3 off every hard swing (dev/audit_1dec/probe_heap_hold.mjs); lower it once the swing cushions (3.2) land
  bankDensity: 2000,    // kg per bank m3 (clay till ~1.9-2.1 t); loose = 1600 kg/m3
  topsoilDepth: 0.30,   // Edmonton: ~30 cm black topsoil over brown clay till
  cohesionTill: 40e3,   // Pa, stiff Edmonton clay till: a ~0.8 m bite bogs a 20 t machine down
  cohesionTop: 8e3,     // Pa, topsoil
  frictionDeg: 30,
};

const D2R = Math.PI / 180;
// a sand pocket (a lens of clean sand in the till, as Edmonton's glacial till has): no cohesion, so a cut face through
// it runs at once down to its resting angle (faceDeg), and loose sand rests flatter and more evenly than clay clods
// (looseDeg, settleJit) with next to no hold-then-let-go (standMin..standMax degrees over where it settles). Loose dirt
// that is mostly sand (over `share` of it) takes these angles.
export const SAND = { faceDeg: 32, looseDeg: 32, settleJit: 1, standMin: 0.3, standMax: 1.5, share: 0.5 };
const TAN_SAND = Math.fround(Math.tan(SAND.faceDeg * D2R));   // as hold[] keeps it (32-bit), so === finds it
// the bucket pushed down into firm ground (bucketStep, bk.pen): it bears like a footing (no free face for the soil to
// break out to: Nc about 7 for a narrow footing pushed in, against the 2.8 of a cut that breaks out ahead); relax: s for
// the depth pushed in to ease away once the teeth stop going down
// face: m of the bucket's underside (across its width) that bears when its whole leading face is in firm ground
// from, full: the sine of how steeply the teeth go down where it starts to count (about 53 deg) and counts fully (72 deg)
export const PLUNGE = { Nc: 7, relax: 0.25, face: 0.25, from: 0.8, full: 0.95 };
// PRESS (the owner, 12 Dec: "the ground spikes up out of the surface"; his answer 4: pressed ground packs down a little, the
// dirt it moves spreads out low and wide, never higher than a few cm). Dirt the bucket meets but does not scoop (its
// bottom or back leading, or no room left) went to the first cell past the bucket and was piled there in an 18 cm cone,
// every step on the same spot: 24-63 cm spikes beside the teeth in a second. Now firm ground pressed by the steel packs
// down first (pack: m of a cell's depth at most, bank m3 kept in grid.packed and taken off the dug in totals()), and
// what is left is spread over a ring round the bucket (ring m out from its footprint) the way water finds its level: the
// lowest ground (a trench) fills first, though nothing counts as more than sink m below the ring's average (dirt goes into
// a trench beside the bucket, it doesn't all run to one far off), then the ring rises evenly, fall m lower for each
// metre out (a gentle heave, not a berm at the bucket's side); a ring where pushed dirt would then stand more than deep m
// (all it has had since the bucket last cut there: grid.pushH) tries one twice as wide, then 4 times. on false: the old cone
// (?press=0)
// clearT (s): a bucket only spills what it can't hold once its teeth have been out of the ground this long. It cuts
// nothing while it stands in its own hole or rocks on the ground with the machine, and it poured its load out beside
// the hole each time (the mouth facing down, the load resting on the ground under it), then took more in when it went
// back down: a 21-32 cm heap behind a bucket held down for 3 s (node test dev/test_press.mjs)
// Dirt the bucket is scooping but can't take in yet (INTAKE: it fills only so fast) waits in front of its mouth for the
// curl to take it in, as a real bucket pushes a mound of loose dirt ahead of its teeth: spread across the mouth's width
// and a little round its sides (frontSide m), ahead of the footprint, falling frontFall m a metre out from the teeth, up
// to frontDeep m deep
// (it was one cone at the first cell past the teeth: pointed, and 40-60 cm tall on the live game). Only while the teeth
// go along the ground: going down more than downV of their speed, the bucket is pressed in, and the dirt it can't take
// in goes round it low as pressed dirt does
export const PRESS = { on: true, pack: 0.06, ring: 0.9, fall: 0.06, deep: 0.05, sink: 0.2, clearT: 0.15, frontFall: 0.2, frontDeep: 0.1, frontSide: 0.3, downV: 0.5, trace: 0.001, passes: 3 };
// INTAKE (Run 3, 4 Dec; the owner: the bucket "fills too fast"). A real bucket doesn't swallow all it cuts: the soil it cuts
// piles up at the lip and packs back into the bowl, slower the fuller the bowl is, and the rest rides ahead of the teeth
// until the curl scoops it up. The grain model on our own dig path (dev/study, clay) took 3 s of drag to reach 84% of its
// final load, slowing as it filled; the game took every bit it cut and was struck-full 1.1 s into the drag, then dragged
// on full. A share limit alone did nothing (what it pushed ahead was cut again the next step), so it is a RATE: at most
// rate x struck m3 a second packs in while cutting, times min(1, k x (1 - fill / struck)) as the bowl nears full; the rest
// rides ahead of the teeth (pushed out like any cut: the books unchanged). k = 0: no limit (the old way, ?intake=0).
// The curl is different: turning the mouth up through the dirt scoops in what rides ahead (the grain model took the last
// 16% on the curl), so curling faster than curlFrom deg/s lets more in, up to curlGain more times the rate by curlFrom +
// curlSpan (the bucket's angle in the world: the auto dig's drag turns it 13-22 deg/s, its curl 30-55; the stick pulled
// in at full speed alone 28). A ramp, not a switch: at 21x a short 36 deg/s peak of a player's dig let in half a bucket
// in a tenth of a second (checker, Run 3). Auto dig: about 0.85 of struck by the drag's end, the rest on the curl
export const INTAKE = { k: 2, rate: 0.32, curlFrom: 30, curlSpan: 20, curlGain: 6 };
const STILL = 0.01;   // m/s: a bucket slower than this is standing still (cutGrid)
const HOLD_TAN = Math.tan(SOIL.holdDeg * D2R);   // the steepest face dirt over a buried bucket stands at, cell to cell
// the highest real top of a cell's eight neighbours: their height, plus the bucket's hollow under it if it has one
function realTopNear(grid, was, cx, cz) {
  let top = -Infinity;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dz) continue;
    const x = cx + dx, z = cz + dz;
    if (!grid.inside(x, z)) continue;
    const n = grid.idx(x, z); let h = grid.surf(n);
    if (was) { const ax = x - was.x0, az = z - was.z0; if (ax >= 0 && az >= 0 && ax < was.w && az < was.h) { const k = az * was.w + ax, lo = was.lo[k]; if (h > lo + 1e-9) h += was.hi[k] - lo; } }
    if (h > top) top = h;
  }
  return top;
}
// repeatable random numbers (same seed = same dig, so screenshots and tests repeat exactly)
let _seed = 1;
export function setSeed(s) { _seed = s >>> 0 || 1; }
export function rand() { _seed = (_seed + 0x6D2B79F5) >>> 0; let t = _seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const EMPTY = () => ({ x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 });
// a 32-bit hash of two whole numbers and a seed (the loose dirt's angles: same spot, same draw, same angles)
function mix32(a, b, s) {
  let h = Math.imul(a, 0x9E3779B1) ^ Math.imul(b + 1, 0x85EBCA6B) ^ s;
  h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D); h ^= h >>> 15; h = Math.imul(h, 0x846CA68B); h ^= h >>> 16;
  return h >>> 0;
}
const grow = (r, x, z, m = 0) => {
  if (x - m < r.x0) r.x0 = x - m; if (x + m > r.x1) r.x1 = x + m;
  if (z - m < r.z0) r.z0 = z - m; if (z + m > r.z1) r.z1 = z + m;
};

// ------------------------------------------------------------------ 1. ground grid
export class DirtGrid {
  // soil: optional angles for this grid's loose dirt in place of SOIL's (looseDeg, settleJit, standMin, standMax)
  constructor({ nx, nz, dx, cx = 0, cz = 0, ground = 0, soil = null }) {
    Object.assign(this, { nx, nz, dx, n: nx * nz, A: dx * dx });
    this.x0 = cx - (nx - 1) * dx / 2;
    this.z0 = cz - (nz - 1) * dx / 2;
    const n = this.n;
    this.ground = ground;   // the level of the undug ground round the grid (where the bucket meets firm ground past its edge)
    this.bank = new Float64Array(n).fill(ground);   // top of undisturbed soil
    this.loose = new Float64Array(n);               // loose layer on top (m)
    this.ltop = new Float64Array(n);                // part of the loose layer that is black topsoil (m)
    this.lsand = new Float64Array(n);               // part of the loose layer that is sand (m; see setSand)
    this.orig = new Float64Array(n).fill(ground);   // original ground (for layers and the dug-out count)
    this.wet = new Float32Array(n);                 // 1 = fresh cut face (damp look), dries toward 0
    this.dL = new Float64Array(n); this.dB = new Float64Array(n); this.dT = new Float64Array(n); this.dS = new Float64Array(n);
    this.act = EMPTY();     // cells that may still slide
    this.dirty = EMPTY();   // cells changed since the renderer last looked
    this.soilK = soil ? { ...SOIL, ...soil } : null;
    this.tanL = Math.tan((this.soilK || SOIL).looseDeg * D2R);
    this.tanB = Math.tan(SOIL.bankDeg * D2R);
    // hold[i]: the steepest bank face cell i will stand at (tan of the angle; slide() caves bank only past it).
    // 1e9 = fresh clay till: a cut wall stands until something lowers its hold. Loose dirt still rests at tanL.
    // The cave-in stage (wall clock, depth, water, spoil or a machine at the edge) lowers hold[] per cell, e.g.
    // hold[i] = tan(40 deg) on the slab cells from the face back to the crack when that wall's time is up, or
    // tanL for a sand cell; slide() then brings them down through its proven bank-to-loose exchange, books exact.
    // Raise it back to 1e9 for a fresh cut. Call touch(x, z) on a cell after changing its hold so its tile wakes.
    // Truck boxes need nothing here: rigid = true already never caves.
    this.hold = new Float32Array(n).fill(1e9);
    // loose dirt, hold then let go (see SOIL.standMin): per spot the tan of its standing angle (0 = not drawn yet) and of
    // its stopping angle; lmv: how much of its loose layer (m) is on the move (0 = all locked); dM: this pass's change
    // to lmv; lroll and broll: how many times the spot's and its clump's angles were drawn. slides: where dirt let go
    // since the look last took them (x, z, m3 of loose dirt in the spot, flattened; at most 256 kept)
    this.lstand = new Float32Array(n); this.lset = new Float32Array(n); this.lrunT = new Float32Array(n); this.lmv = new Float64Array(n); this.dM = new Float64Array(n);
    this.clump = (this.soilK || SOIL).clump;   // a grid's own clump size (the yard: bigger, so a load slumps in lobes)
    this.bnx = Math.ceil(nx / this.clump); this.lroll = new Uint16Array(n); this.broll = new Uint16Array(this.bnx * Math.ceil(nz / this.clump));
    this.hn = new Float64Array(8); this.exB2 = new Float64Array(8); this.angSeed = 0x2545F491; this.slides = []; this.tRun = new Uint8Array(((nx + 15) >> 4) * ((nz + 15) >> 4));
    this.nb = [];           // 8 neighbours: [ox, oz, distance]
    for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]])
      this.nb.push([ox, oz, Math.hypot(ox, oz) * dx]);
    this.exL = new Float64Array(8); this.exB = new Float64Array(8);
    this.nbX = Int32Array.from(this.nb, (o) => o[0]); this.nbZ = Int32Array.from(this.nb, (o) => o[1]);   // the same, flat (quicker in the slide pass)
    this.nbD = Float64Array.from(this.nb, (o) => o[2]); this.nbI = Float64Array.from(this.nb, (o) => 1 / o[2]);
    this.moved = 0;         // cells that moved in the last slide call
    this.solid = null;      // optional mask: 1 = steel wall (a truck box), dirt never flows into it
    this.rigid = false;     // true = the 'bank' is steel (a box floor), so it never caves
    this.tiltK = 0;         // a tipped truck box: see setTilt
    this.offX = null;
    // settling work in 16 x 16 cell tiles (slide() checks awake tiles only): 1 = awake; flows written this pass;
    // edge changes from the tile next door. scanned = cells slide() checked in its last call.
    this.ntx = (nx + 15) >> 4; this.ntz = (nz + 15) >> 4;
    this.tAwake = new Uint8Array(this.ntx * this.ntz); this.tHit = new Uint8Array(this.ntx * this.ntz);
    this.tKick = new Float64Array(this.ntx * this.ntz);
    this.scanned = 0; this._actOut = this.act;
    // trench walls (see walls()): tWall[t] = 1 when tile t changed since walls() last looked, 2 when the whole pad is to
    // be looked at again (the first call, a reset: nothing in it changed); the per-cell wall arrays
    // (cutT, crackT, crackW, crack) are made on the first walls() call, so grids with no walls never pay for them.
    // sand: optional 0/1 mask of sand cells; wetSoil: rain, seepage or a ponded toe (both default off: none in the game yet)
    this.tWall = new Uint8Array(this.ntx * this.ntz); this.cutT = null; this.crack = null; this.rimD = null;
    this.sand = null; this.wetSoil = false; this.wallSeed = 7;
    // a sand pocket at depth (setSand): per cell the depth below the original ground where sand starts and ends (m;
    // null = none on this grid)
    this.sandTop = null; this.sandBot = null; this._sandQ = [];
    this.sandOn = false;   // sand has come into this grid (a pocket, or loose sand landed on it): slide() keeps count of lsand
  }
  // A tipped box: the grid lives in the box's own frame (x along the floor, front = high x), so tipping the front up by
  // angle a adds a downhill pull of tan(a) per metre toward the tail. The slide pass adds it to every height it compares,
  // so dirt starts to run once the box is steeper than dirt's resting angle allows, and runs out the open tail.
  setTilt(k, x0) {
    if (Math.abs(k - this.tiltK) < 1e-6) return;
    this.tiltK = k;
    if (!this.offX) this.offX = new Float64Array(this.nx);
    for (let x = 0; x < this.nx; x++) this.offX[x] = (this.wx(x) - x0) * k;
    this.act = this._actOut = { x0: 0, x1: this.nx - 1, z0: 0, z1: this.nz - 1 };   // everything may move now
    this.tAwake.fill(1);
  }
  idx(x, z) { return z * this.nx + x; }
  cellX(wx) { return Math.round((wx - this.x0) / this.dx); }
  cellZ(wz) { return Math.round((wz - this.z0) / this.dx); }
  inside(cx, cz) { return cx >= 0 && cz >= 0 && cx < this.nx && cz < this.nz; }
  surf(i) { return this.bank[i] + this.loose[i]; }
  wx(cx) { return this.x0 + cx * this.dx; }
  wz(cz) { return this.z0 + cz * this.dx; }

  heightAt(x, z) {
    const fx = (x - this.x0) / this.dx, fz = (z - this.z0) / this.dx;
    let ix = Math.floor(fx), iz = Math.floor(fz);
    ix = Math.max(0, Math.min(this.nx - 2, ix)); iz = Math.max(0, Math.min(this.nz - 2, iz));
    const tx = Math.max(0, Math.min(1, fx - ix)), tz = Math.max(0, Math.min(1, fz - iz));
    const i = this.idx(ix, iz), s = (k) => this.bank[k] + this.loose[k];
    return (s(i) * (1 - tx) + s(i + 1) * tx) * (1 - tz) + (s(i + this.nx) * (1 - tx) + s(i + this.nx + 1) * tx) * tz;
  }

  // the top of the firm ground (the bank) at a world point, without the loose dirt over it (js/bite.js: slabs break out of
  // the firm ground, not out of what the bucket has just pushed ahead of itself)
  bankAt(x, z) {
    const fx = (x - this.x0) / this.dx, fz = (z - this.z0) / this.dx;
    let ix = Math.floor(fx), iz = Math.floor(fz);
    ix = Math.max(0, Math.min(this.nx - 2, ix)); iz = Math.max(0, Math.min(this.nz - 2, iz));
    const tx = Math.max(0, Math.min(1, fx - ix)), tz = Math.max(0, Math.min(1, fz - iz)), b = this.bank, i = this.idx(ix, iz);
    return (b[i] * (1 - tx) + b[i + 1] * tx) * (1 - tz) + (b[i + this.nx] * (1 - tx) + b[i + this.nx + 1] * tx) * tz;
  }

  // how far a world point lies outside this grid's area (0 = over it); picks which ground a falling clod lands on
  gap(x, z) {
    const X1 = this.x0 + (this.nx - 1) * this.dx, Z1 = this.z0 + (this.nz - 1) * this.dx;
    return Math.hypot(Math.max(this.x0 - x, 0, x - X1), Math.max(this.z0 - z, 0, z - Z1));
  }

  // put a sand pocket in the ground: top(x, z) and bot(x, z) give the depth (m below the original ground) where sand
  // starts and ends at a world point (bot <= top: none there). Cut faces that reach into it run (walls() looks), and what
  // runs, or is dug, out of it is loose sand (lsand). Call before any digging.
  setSand(top, bot) {
    const n = this.n; this.sandTop = new Float32Array(n).fill(1e9); this.sandBot = new Float32Array(n).fill(1e9);
    let any = false;
    for (let cz = 0; cz < this.nz; cz++) for (let cx = 0; cx < this.nx; cx++) {
      const x = this.wx(cx), z = this.wz(cz), t = top(x, z), b = bot(x, z), i = this.idx(cx, cz);
      if (b > t + 1e-3) { this.sandTop[i] = t; this.sandBot[i] = b; any = true; }
    }
    if (!any) this.sandTop = this.sandBot = null; else this.sandOn = true;
    for (let t = 0; t < this.tWall.length; t++) if (!this.tWall[t]) this.tWall[t] = 2;
  }
  // how much of the bank between heights lo and hi (m) at cell i is sand (m)
  sandIn(i, lo, hi) {
    const st = this.sandTop; if (!st || st[i] > 1e8) return 0;
    const o = this.orig[i], a = Math.max(lo, o - this.sandBot[i]), b = Math.min(hi, o - Math.max(st[i], SOIL.topsoilDepth));   // the topsoil is topsoil (checker: a pocket up to the surface counted it twice)
    return b > a ? b - a : 0;
  }

  touch(cx, cz) { grow(this.act, cx, cz, 1); grow(this.dirty, cx, cz, 1); this.wakeCells(cx - 1, cz - 1, cx + 1, cz + 1); }

  // add loose dirt (loose m3) to one cell
  // A CROWN, NOT A POINT (the owner 12 Dec: "a tall pale pointed cone"; his pick: "spoil slumps into a lumpy mound"). A landing
  // clod stops where the ground under it is flat enough, and at the very top of a heap it is flat: every clod that landed
  // there stayed, and the slides built a sharp cone. Real dumped dirt comes down moving and spreads off the top: a heap's
  // crown is rounded. After the slides, over the box they worked (act): a cell of loose dirt that is the top of its 3 x 3
  // and stands more than CROWN.h over the mean of the ring CROWN.R round it hands half the extra to its eight neighbours
  // (with its topsoil and sand shares: kept exactly). Only tops move, so a heap's sides keep the angle the slides gave them
  // (done instead in depositRoll, rolling clods off a crest, the sides came out at 32 deg, under loose till's 35-40;
  // dev/test_crown.mjs). Not in a truck's box. The game runs it every fourth step; ?crown=0: off. Returns m3 moved.
  crown() {
    const C = DirtGrid.CROWN, a = this.act; if (!C.on || !a || !(a.x1 >= a.x0) || this.solid) return 0;
    const nx = this.nx, r = Math.max(2, Math.round(C.R / this.dx)), L = this.loose, B = this.bank, NX = this.nbX, NZ = this.nbZ, o = this._co || (this._co = {});
    const x0 = Math.max(r, a.x0), x1 = Math.min(nx - 1 - r, a.x1), z0 = Math.max(r, a.z0), z1 = Math.min(this.nz - 1 - r, a.z1);
    let moved = 0;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = z * nx + x, l = L[i]; if (!(l > 0.005) || (this.soilBusy && this.still && this.still[i])) continue;   // (squares the dig's soil owns just now are its own to shape: js/soildig.js)
      const h = B[i] + l; let top = true, ring = 0;
      for (let k = 0; k < 8; k++) { const j = i + NX[k] + NZ[k] * nx; if (B[j] + L[j] > h) { top = false; break; } }
      if (!top) continue;
      for (let k = 0; k < 8; k++) { const j = i + r * (NX[k] + NZ[k] * nx); ring += B[j] + L[j]; }
      const ex = h - ring / 8 - C.h; if (!(ex > 0.002)) continue;
      const take = Math.min(0.5 * ex, l); this.removeTop(i, take, o);
      for (let k = 0; k < 8; k++) this.addLoose(i + NX[k] + NZ[k] * nx, o.loose / 8, o.top / 8, o.sand / 8);
      moved += o.loose;
    }
    return moved;
  }
  addLoose(i, vol, topVol, sandVol = 0) {
    if (DirtGrid.LOCK.land > 0 && this.lstand[i] > DirtGrid.LOCK.land) this.lstand[i] = 0;
    this.loose[i] += vol / this.A;
    this.ltop[i] += topVol / this.A;
    if (sandVol) { this.lsand[i] += sandVol / this.A; this.sandOn = true; }
    this.touch(i % this.nx, (i / this.nx) | 0);
  }

  // drop a clod's worth of loose dirt around a point (spread over its footprint so nothing spikes)
  deposit(x, z, vol, topVol, radius, sandVol = 0) {
    const R = Math.max(radius, 1.6 * this.dx), dx = this.dx;
    let cx0 = Math.max(0, Math.floor((x - R - this.x0) / dx)), cx1 = Math.min(this.nx - 1, Math.ceil((x + R - this.x0) / dx));
    let cz0 = Math.max(0, Math.floor((z - R - this.z0) / dx)), cz1 = Math.min(this.nz - 1, Math.ceil((z + R - this.z0) / dx));
    if (cx0 > cx1 || cz0 > cz1) {   // off the pad: put it on the nearest edge cell so no dirt is lost
      const cx = Math.max(0, Math.min(this.nx - 1, this.cellX(x))), cz = Math.max(0, Math.min(this.nz - 1, this.cellZ(z)));
      this.addLoose(this.idx(cx, cz), vol, topVol, sandVol); return;
    }
    let sw = 0;
    const W = [];
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const d = Math.hypot(this.wx(cx) - x, this.wz(cz) - z) / R;
      if (d < 1 && !(this.solid && this.solid[this.idx(cx, cz)])) { const w = (1 - d) * (1 - d); W.push(this.idx(cx, cz), w); sw += w; }
    }
    if (sw === 0) {   // no open cell near: the nearest one that is not a wall
      let cx = Math.max(0, Math.min(this.nx - 1, this.cellX(x))), cz = Math.max(0, Math.min(this.nz - 1, this.cellZ(z)));
      if (this.solid && this.solid[this.idx(cx, cz)]) {
        let bd = 1e9, bx = cx, bz = cz;
        for (let kz = 0; kz < this.nz; kz++) for (let kx = 0; kx < this.nx; kx++) { const d = (kx - cx) ** 2 + (kz - cz) ** 2; if (d < bd && !this.solid[this.idx(kx, kz)]) { bd = d; bx = kx; bz = kz; } }
        cx = bx; cz = bz;
      }
      this.addLoose(this.idx(cx, cz), vol, topVol, sandVol); return;
    }
    for (let k = 0; k < W.length; k += 2) {
      const i = W[k], f = W[k + 1] / sw;
      if (DirtGrid.LOCK.land > 0 && this.lstand[i] > DirtGrid.LOCK.land) this.lstand[i] = 0;
      this.loose[i] += vol * f / this.A;
      this.ltop[i] += topVol * f / this.A;
      if (sandVol) this.lsand[i] += sandVol * f / this.A;
    }
    if (sandVol) this.sandOn = true;
    grow(this.act, cx0, cz0, 1); grow(this.act, cx1, cz1, 1);
    grow(this.dirty, cx0, cz0, 1); grow(this.dirty, cx1, cz1, 1);
    this.wakeCells(cx0 - 1, cz0 - 1, cx1 + 1, cz1 + 1);
  }

  // landing dirt rolls down the pile until the ground under it is no steeper than the resting angle, then
  // settles there (that's how a pour builds a cone at the right slope however fast it comes)
  // shoved: dirt a bucket is pushing along is on the move, so it runs on down to where loose dirt settles (34 deg), not
  // just to where locked clods could stand (3 Dec: with hold-then-let-go a swing heaped the dirt beside its bucket at
  // 37-42 deg and swung 11 deg in 2 s through 0.4 m of loose dirt, against 19.8 before; test_swing W5)
  depositRoll(x, z, vol, topVol, radius, shoved = false, sandVol = 0) {
    // roll along the true downhill direction (not just the 8 grid directions, which made eight-sided piles)
    const r = Math.max(this.dx, radius), tanL = this.tanL, lim = (this.nx - 1) * this.dx / 2 - r;
    const xmin = this.x0 + r, xmax = this.x0 + (this.nx - 1) * this.dx - r, zmin = this.z0 + r, zmax = this.z0 + (this.nz - 1) * this.dx - r;
    for (let step = 0; step < 300; step++) {
      const gx = (this.heightAt(x + r, z) - this.heightAt(x - r, z)) / (2 * r);
      const gz = (this.heightAt(x, z + r) - this.heightAt(x, z - r)) / (2 * r);
      const g = Math.hypot(gx, gz);
      if (g <= (shoved ? tanL : Math.max(tanL, this.standAt(x, z)))) break;   // it can stand here: it stops (it may set off a slide later)
      const j = (rand() - 0.5) * 0.6;                       // a little sideways wander, like a real clod
      const ux = -gx / g, uz = -gz / g;
      let nx = x + (ux - uz * j) * this.dx, nz = z + (uz + ux * j) * this.dx;
      nx = Math.max(xmin, Math.min(xmax, nx)); nz = Math.max(zmin, Math.min(zmax, nz));
      // a truck box: never onto the steel of a wall (a heap taller than the wall beside it would roll it there); what is
      // heaped over the rim goes over the side as falling dirt (Truck.spill), not across the wall's top
      if (this.solid && this.solid[this.idx(this.cellX(nx), this.cellZ(nz))]) break;
      x = nx; z = nz;
    }
    this.deposit(x, z, vol, topVol, radius, sandVol);
  }

  // dig `amount` metres off the top of one cell: loose first, then bank (which swells as it comes out).
  // Returns loose m3 removed, the topsoil part of it, and the bank-m3 equivalent (for digging force).
  removeTop(i, amount, out) {
    let rem = amount, looseV = 0, topV = 0, bankV = 0, sandV = 0;
    const L = this.loose[i];
    if (L > 0) {
      const take = Math.min(L, rem), f = this.ltop[i] / L, fs = this.lsand[i] / L;
      this.loose[i] = L - take;
      this.ltop[i] = Math.max(0, this.ltop[i] - take * f);
      if (fs > 0) this.lsand[i] = Math.max(0, this.lsand[i] - take * fs);
      looseV += take; topV += take * f; sandV += take * fs; rem -= take;
    }
    if (rem > 0) {
      const b = this.bank[i], nb = b - rem, tb = this.orig[i] - SOIL.topsoilDepth;
      const topPart = b > tb ? b - Math.max(nb, tb) : 0;
      this.bank[i] = nb;
      looseV += rem * SOIL.swell; topV += topPart * SOIL.swell; sandV += this.sandIn(i, nb, b) * SOIL.swell; bankV += rem;
      this.wet[i] = 1;
    }
    out.loose = looseV * this.A; out.top = topV * this.A; out.sand = sandV * this.A; out.bank = bankV * this.A;
    this.touch(i % this.nx, (i / this.nx) | 0);
    return out;
  }

  // slide pass: anything steeper than its resting angle moves downhill (loose at 34 deg; bank caves past its hold[]
  // and comes down as loose, swelling as it goes). Jacobi style: every flow is subtracted from one cell and added
  // to another, so dirt is kept exactly.
  // Only awake 16 x 16 cell tiles are checked (see the constructor): a tile sleeps once the biggest move in it over
  // one pass is under SLEEP; touch()/deposit() (the bucket, a landing clod), a neighbouring tile moving dirt into it,
  // or its neighbour's edge cells changing by SLEEP in all wake it again. act = the box around the awake tiles.
  slide(iters = 1) {
    const { nx, nz, bank, loose, ltop, lsand, orig, wet, dL, dB, dT, dS, nb, exL, exB, hold, rigid, ntx, ntz, tAwake, tHit, tKick, lstand, lset, lrunT, lmv, dM, tRun } = this;
    const solid = this.still || this.solid;   // (still: squares the dig's soil owns just now, js/soildig.js: no dirt slides into or out of them here)
    const SD = this.sandOn;   // sand in this grid: keep count of the loose sand as it moves
    const RELAX = 0.45, RATE = SOIL.runShare, MINFILM = SOIL.minFilm, exB2 = this.exB2, NX = this.nbX, NZ = this.nbZ, ND = this.nbD, ID = this.nbI, dx = this.dx, IG = 1 / (8 * dx), hn = this.hn, EPS = 2e-4, sw = SOIL.swell, topD = SOIL.topsoilDepth, off = this.tiltK ? this.offX : null, SLEEP = 1e-3;
    const CAP = DirtGrid.LOCK.cap;
    this.moved = 0; this.scanned = 0;
    if (this.act !== this._actOut) {   // act was set from outside (a reset to 'all at rest'): start again from it
      tAwake.fill(0); this.forgetWalls(); const r = this.act; this.wakeCells(r.x0, r.z0, r.x1, r.z1);
    }
    for (let it = 0; it < iters; it++) {
      for (let t = 0; t < tHit.length; t++) if (tHit[t]) {   // clear the last pass's flows (kept until now for probes)
        const x0 = (t % ntx) << 4, x1 = Math.min(nx, x0 + 16), z0 = ((t / ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16);
        for (let z = z0; z < z1; z++) { const o = z * nx; dL.fill(0, o + x0, o + x1); dB.fill(0, o + x0, o + x1); dT.fill(0, o + x0, o + x1); dM.fill(0, o + x0, o + x1); if (SD) dS.fill(0, o + x0, o + x1); }
        tHit[t] = 0;
      }
      let any = false, awake = 0;
      for (let t = 0; t < tAwake.length; t++) {
        if (!tAwake[t]) continue;
        awake++; tKick[t] = 0;
        const x0 = (t % ntx) << 4, x1 = Math.min(nx, x0 + 16) - 1, z0 = ((t / ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16) - 1;
        this.scanned += (x1 - x0 + 1) * (z1 - z0 + 1);
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const i = z * nx + x, li = loose[i], bi = bank[i] + (off ? off[x] : 0), hi = bi + li;
          if (solid && solid[i]) continue;
          let sumB = 0, maxB = 0, tMax = 0;
          const hasL = li > 0, hd = hold[i];
          if (lmv[i] > li) lmv[i] = li;   // dug, spilt or cleared from outside: what was on the move went with it
          if (hd > 1e8 && !hasL) continue;   // nothing can move on fresh ground with no loose dirt
          if (hasL) { hn[0] = hn[1] = hn[2] = hn[3] = hn[4] = hn[5] = hn[6] = hn[7] = hi; if (lstand[i] === 0) this._roll(i, 0); }
          for (let k = 0; k < 8; k++) {
            const xx = x + NX[k], zz = z + NZ[k];
            exL[k] = 0; exB[k] = 0;
            if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
            const j = zz * nx + xx, hj = bank[j] + loose[j] + (off ? off[xx] : 0);
            if (solid && solid[j]) continue;
            if (hasL) {
              // a firm face standing above the spot (a trench wall, a step, a bench: fresh bank, hold[] not lowered) is not
              // part of the loose slope: it counts as level, as a steel wall does (counting it made dirt at a wall's foot
              // slide on gentle ground). A face that is caving (sand, a slab let go) still counts
              hn[k] = hold[j] > 1e8 && bank[j] + (off ? off[xx] : 0) > hi ? hi : hj; const dh = hi - hj;
              if (dh > EPS) { exL[k] = dh; const sl = dh * ID[k]; if (sl > tMax) tMax = sl; }
            }
            const eB = bi - hj - hd * ND[k];
            if (eB > EPS && !rigid) { exB[k] = eB; sumB += eB; if (eB > maxB) maxB = eB; }
          }
          // the loose dirt's slope, the same whichever way it faces: the steepest way down across all 8 neighbours (a
          // walled-off or missing neighbour counts as level), or a little under the steepest single drop, so a lone spike
          // or the rim of a hole still counts (only comparing with each neighbour on its own made eight-sided pyramids)
          let slope = 0;
          if (hasL) {
            const gx = (2 * (hn[0] - hn[1]) + hn[4] - hn[6] + hn[5] - hn[7]) * IG, gz = (2 * (hn[2] - hn[3]) + hn[4] - hn[5] + hn[6] - hn[7]) * IG;
            slope = Math.sqrt(gx * gx + gz * gz); if (0.8 * tMax > slope) slope = 0.8 * tMax;
          }
          const tD = lrunT[i];
          // past its standing angle: what is above its stopping angle breaks loose
          // (a lock steeper than LOCK.cap holds only dirt that cannot leave: a film, or a spot with nothing lower beside it)
          if (hasL && slope > (CAP > 0 && lstand[i] > CAP && tMax > 0 && li >= MINFILM ? CAP : lstand[i]) + EPS / dx) {
            const c = Math.min(li, (slope - lset[i]) * dx);
            if (c > lmv[i] + 1e-7) { if (!(lmv[i] > 0)) this._looseGo(i, x, z); lmv[i] = c; tHit[t] = 1; }
          }
          const mv = lmv[i];
          if (mv > 0) {
            // it runs while the ground is steeper than where it stops, passing on RATE of itself each pass (a bigger lump
            // moves more, as real ones do, about 3.6 m/s) to the neighbours below, most to the steepest, never more to one
            // than a ninth of the drop to it (so a hole fed from all 8 sides at once fills to its rim, never above); it stops dead and locks on flatter
            // ground or once it is a film thinner than MINFILM
            if (slope <= tD || li <= 0 || mv < MINFILM) { lmv[i] = 0; if (li > 0) this._roll(i, slope); tHit[t] = 1; }
            else {
              let W = 0;
              for (let k = 0; k < 8; k++) if (exL[k] > 0) { const sl = exL[k] * ID[k], w = sl - tD; exB2[k] = w > 0 ? w : 0.05 * sl; W += exB2[k]; }
              const want = RATE * Math.min(mv, li), f = ltop[i] / li, fs = SD ? lsand[i] / li : 0;
              let amt = 0;
              for (let k = 0; k < 8; k++) if (exL[k] > 0) {
                const a = Math.min(want * exB2[k] / W, exL[k] / 9); if (!(a > 0)) continue;
                const j = (z + NZ[k]) * nx + x + NX[k];
                dL[j] += a; dT[j] += a * f; dM[j] += a; if (fs > 0) dS[j] += a * fs; amt += a; tHit[((z + NZ[k]) >> 4) * ntx + ((x + NX[k]) >> 4)] = 1;
              }
              if (amt > 0) { dL[i] -= amt; dT[i] -= amt * f; dM[i] -= amt; if (fs > 0) dS[i] -= amt * fs; tHit[t] = 1; tRun[t] = 1; any = true; }
              else { lmv[i] = 0; this._roll(i, slope); tHit[t] = 1; }
            }
          }
          if (sumB > 0) {
            if (SD && hd === TAN_SAND && this._sandQ.length < 4096) this._sandQ.push(i);
            const b = RELAX * 0.5 * maxB, tb = orig[i] - topD, b0 = bank[i];
            const topPart = b0 > tb ? b0 - Math.max(b0 - b, tb) : 0, sandPart = SD ? this.sandIn(i, b0 - b, b0) : 0;
            dB[i] -= b; wet[i] = 1; tHit[t] = 1;
            for (let k = 0; k < 8; k++) if (exB[k] > 0) {
              const j = (z + nb[k][1]) * nx + x + nb[k][0], w = exB[k] / sumB;
              dL[j] += b * sw * w; dT[j] += topPart * sw * w; dM[j] += b * sw * w; if (sandPart > 0) dS[j] += sandPart * sw * w; tHit[((z + nb[k][1]) >> 4) * ntx + ((x + nb[k][0]) >> 4)] = 1;
            }
            any = true;
          }
        }
      }
      }
      const nr = EMPTY(), nbx = EMPTY(), ST = DirtGrid.stats; let nT = 0;   // (ST: tests only, audit 10 Dec H1-3: what the redraw box is made of)
      if (any) {
        for (let t = 0; t < tHit.length; t++) {
          if (!tHit[t]) continue;
          const x0 = (t % ntx) << 4, x1 = Math.min(nx, x0 + 16) - 1, z0 = ((t / ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16) - 1;
          let most = 0;
          for (let z = z0; z <= z1; z++) {
            for (let x = x0; x <= x1; x++) {
              const i = z * nx + x;
              if (dL[i] === 0 && dB[i] === 0) continue;
              bank[i] += dB[i];
              let l = loose[i] + dL[i];
              if (l < 0) l = 0;
              loose[i] = l;
              const m = lmv[i] + dM[i]; lmv[i] = m < 0 ? 0 : (m > l ? l : m);
              let tt = ltop[i] + dT[i];
              ltop[i] = tt < 0 ? 0 : (tt > l ? l : tt);
              if (SD) { const ss = lsand[i] + dS[i]; lsand[i] = ss < 0 ? 0 : (ss > l ? l : ss); }
              grow(nr, x, z, 1);
              this.moved++;
              const mv = Math.max(Math.abs(dL[i]), Math.abs(dB[i]));
              if (ST && this.nx >= 400) { ST.chg++; ST.abs += Math.abs(dL[i] + dB[i]); if (mv >= 5e-4) { ST.big++; grow(nbx, x, z, 1); } }
              if (mv > most) most = mv;
              // an edge cell changed: count it against the tile next door, which wakes once that adds up to SLEEP
              const bx = (x & 15) === 0 && x > 0 ? -1 : (x & 15) === 15 && x < nx - 1 ? 1 : 0;
              const bz = (z & 15) === 0 && z > 0 ? -1 : (z & 15) === 15 && z < nz - 1 ? 1 : 0;
              if (bx) tKick[t + bx] += mv;
              if (bz) tKick[t + bz * ntx] += mv;
              if (bx && bz) tKick[t + bx + bz * ntx] += mv;
            }
          }
          // awake tile: stays awake while something in it still moves SLEEP or more; asleep tile: dirt came in, wake it
          // (a tile where dirt that let go is still running stays awake however little it moves)
          tAwake[t] = tAwake[t] ? (most >= SLEEP || tRun[t] ? 2 : 0) : 2; this.tWall[t] = 1; tRun[t] = 0;
        }
        if (ST && this.nx >= 400) { for (let t = 0; t < tHit.length; t++) if (tHit[t]) nT++; ST.calls++; ST.tiles += nT; if (nr.x1 >= nr.x0) ST.area += (nr.x1 - nr.x0 + 1) * (nr.z1 - nr.z0 + 1); if (nbx.x1 >= nbx.x0) ST.areaBig += (nbx.x1 - nbx.x0 + 1) * (nbx.z1 - nbx.z0 + 1); }
        grow(this.dirty, nr.x0, nr.z0); grow(this.dirty, nr.x1, nr.z1);
      }
      const out = EMPTY();
      for (let t = 0; t < tAwake.length; t++) {
        const a = tAwake[t];
        if (a === 1 && !tHit[t]) tAwake[t] = 0;                   // checked, nothing moved: sleep
        else if (a === 2) tAwake[t] = 1;
        if (tKick[t] >= SLEEP) tAwake[t] = 1;
        if (tAwake[t]) { const x0 = (t % ntx) << 4, z0 = ((t / ntx) | 0) << 4; grow(out, x0, z0); grow(out, Math.min(nx - 1, x0 + 15), Math.min(nz - 1, z0 + 15)); }
      }
      this.act = this._actOut = out;
      if (SD && this._sandQ.length) {   // sand that caved this pass: does the sand behind it now stand bare too?
        const Q = this._sandQ; this._sandQ = [];
        for (const i of Q) { const x = i % nx, z = (i / nx) | 0; for (let k = 0; k < 8; k++) { const xx = x + this.nbX[k], zz = z + this.nbZ[k]; if (xx >= 0 && zz >= 0 && xx < nx && zz < nz) this._sandRun(zz * nx + xx, xx, zz); } }
      }
      if (!awake) break;
    }
  }

  // wake every tile overlapping cells x0..x1, z0..z1 (clamped to the grid; an empty box wakes nothing)
  wakeCells(x0, z0, x1, z1) {
    x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(this.nx - 1, x1); z1 = Math.min(this.nz - 1, z1);
    if (x0 > x1 || z0 > z1) return;
    for (let tz = z0 >> 4; tz <= z1 >> 4; tz++) for (let tx = x0 >> 4; tx <= x1 >> 4; tx++) this.tAwake[tz * this.ntx + tx] = this.tWall[tz * this.ntx + tx] = 1;
  }

  // draw a spot's settling and standing angles afresh (the clods there have locked into a new arrangement); the same
  // spot and draw always give the same angles, so runs repeat exactly
  // floor: the tan of how steep the spot lies now (it locked there, so it stands at least that)
  _roll(i, floor) {
    const nx = this.nx, C = this.clump, b = ((((i / nx) | 0) / C) | 0) * this.bnx + (((i % nx) / C) | 0);
    const r = (this.lroll[i] = (this.lroll[i] + 1) & 0xffff);
    const hc = mix32(i, r, this.angSeed), hb = mix32(b, this.broll[b], this.angSeed ^ 0x5bd1e995), hs = mix32(hc, hb, 0x27d4eb2f);
    const u1 = (hc & 0xffff) / 65536, u2 = (hc >>> 16) / 65536, v1 = (hb & 0xffff) / 65536, v2 = (hb >>> 16) / 65536, u3 = (hs >>> 8) / 16777216;
    const v3 = (mix32(hb, 7, 0x165667b1) >>> 8) / 16777216;
    const K = this.sandOn && this.lsand[i] > SAND.share * this.loose[i] ? SAND : (this.soilK || SOIL);   // mostly sand: it rests flatter
    const set = K.looseDeg + (0.75 * v1 + 0.25 * u1 - 0.5) * 2 * K.settleJit;
    const stand = set + K.standMin + (K.standMax - K.standMin) * (0.7 * v2 + 0.3 * u2);
    // where it breaks down to when it lets go: anywhere from its settling angle to partway up to its standing angle (a
    // slide does not finish everywhere at once: some of it hangs up higher, which leaves the face rough)
    this.lset[i] = Math.tan((set + (stand - set) * SOIL.stopShare * (0.6 * v3 + 0.4 * u3)) * D2R);
    this.lstand[i] = Math.max(Math.tan(stand * D2R), floor + 0.005);
    this.lrunT[i] = Math.tan((set - SOIL.runDeg) * D2R);
  }
  // a spot lets go: it shakes its neighbours (their standing angle drops, never below where they settle) and is noted
  // for the look (rolling clods and a puff of dust where a slide starts)
  _looseGo(i, x, z) {
    const { nx, nz, nb, loose, lstand, lset } = this, k0 = Math.tan(SOIL.shakeDeg * D2R) * 0.85, C = this.clump;
    const b = (((z / C) | 0) * this.bnx + ((x / C) | 0)); this.broll[b] = (this.broll[b] + 1) & 0xffff;   // the clump breaks up: fresh angles where it stops
    for (let k = 0; k < 8; k++) {
      const xx = x + nb[k][0], zz = z + nb[k][1];
      if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
      const j = zz * nx + xx;
      if (loose[j] <= 0 || lstand[j] === 0) continue;
      lstand[j] = Math.max(lset[j] + 0.01, lstand[j] - k0);
    }
    this.nGo = (this.nGo || 0) + 1;
    if (this.slides.length < 768 && !(this.sandOn && this.lsand[i] > SAND.share * loose[i])) this.slides.push(this.wx(x), this.wz(z), loose[i] * this.A);
  }
  // the standing angle (tan) of the loose dirt at a point: where landing dirt stops rolling
  standAt(x, z) {
    const cx = Math.max(0, Math.min(this.nx - 1, this.cellX(x))), cz = Math.max(0, Math.min(this.nz - 1, this.cellZ(z))), i = cz * this.nx + cx;
    if (this.lstand[i] === 0) this._roll(i, 0);
    return this.lstand[i];
  }

  dry(dt) { // fresh faces dry out over about a minute (looks only)
    const w = this.wet, k = Math.exp(-dt / 60);
    for (let i = 0; i < w.length; i++) if (w[i] > 0.002) w[i] *= k;
  }

  // dirt bookkeeping, in bank m3
  totals() {
    let dug = 0, raised = 0, loose = 0;
    const { bank, orig, A } = this;
    for (let i = 0; i < this.n; i++) {
      const d = orig[i] - bank[i];
      if (d > 0) dug += d; else raised -= d;
      loose += this.loose[i];
    }
    return { dug: dug * A - (this.packed || 0), raised: raised * A, looseBank: loose * A / SOIL.swell };   // (packed: bank m3 a pressing bucket packed down, PRESS)
  }

  // ---- trench walls: they stand, crack, then cave (fix list B1; refs soil_and_behaviour.md 'vertical cut' and stand-up
  // table; SANITY_CHECKLIST DIRT-1..10). Clay till stands in a vertical cut because of its cohesion, but only for a while:
  //   critical height  Hc = Hl + (Hs - Hl) * exp(-age / tau) - 2 q / gamma
  // age = time since that face was opened; q = average weight on the ground one wall-height back from the crest (spoil
  // at 1600 kg/m3, plus any machine footprint in `loads`). The wall lets go once its height d >= Hc. Warning signs first:
  // about `warn` s before, a crack opens 0.5-0.75 d behind the crest (darker as the time nears) and crumbs ravel off the
  // lip. Then hold[] drops to tan 40 deg on the slab from the face back to the crack and slide() brings it down through
  // its exact bank-to-loose exchange. The crack line keeps its hold: it is the new scarp, a shorter wall with a new clock.
  // TIME SCALE (a game choice): walls age 480 x faster than on a real site, 1 game second = 8 site minutes, 3 game
  // minutes = 1 site day (reference tau: 24 h dry, 2 h wet). Dry till keeps the reference short-term height Hs 5.2 m but
  // its long-term height is raised from the reference 1.1-1.6 m to 2.2 m: the reference stand-up times for 2 m (~2 days)
  // and 3 m (~1 day) are only 2 x apart, so no single clock gives 'a 3-4 m wall goes within minutes' and 'a 2 m wall
  // stands through a long session'. With no load: 6 m and 5.5 m fall as they are dug, 5 m within ~15 s, 4 m in ~1.5 min,
  // 3 m in ~4 min, 2.5 m in ~7 min, 2.2 m and under stand for good. Spoil or a machine at the edge brings them sooner.
  // Scatter (hidden fissures, cobbles): per 2 x 2 m block of ground, seeded (wallSeed), so screenshots repeat: tau x
  // 0.7-1.3, Hs +/- 4 %, warning x 0.6-1.4, crack 0.5-0.75 d back. Sand cells (this.sand) have no cohesion: their hold is
  // the loose angle, so a cut in sand runs at once. wetSoil = true uses the wet till numbers (Hs 2.7, Hl 0.4, tau 2 h).
  // loads: [{ x, z, ux, uz, halfLen, halfWid, kPa }] rectangles on the ground (world m, (ux, uz) = unit vector along the
  // length), e.g. the excavator's tracks at 45 kPa. clods (optional): crumbs off the lip fly as clods; without it they
  // land straight at the toe. Call every 0.5 s of game time. Cheap: only tiles that changed or hold a crest are looked at.
  static WALL = {
    dry: { Hs: 5.2, Hl: 2.2, tau: 180, gamma: 20.5e3, warn: 40, slabDeg: 40 },
    wet: { Hs: 2.7, Hl: 0.4, tau: 15, gamma: 20e3, warn: 12, slabDeg: 25 },
    minGap: 4,       // s: even a wall far past its limit shows the crack this long before it goes
    settle: 30,      // s after a slab lets go, its ground is ordinary standing till again (a fresh cut there stands)
    groove: 0.015,   // m: the crack line sinks this much (dirt pushed onto its two lips, books exact)
    ravel: 0.025,    // m off the lip per crumb
    // a fin or spire of uncut ground (open on two opposite sides, or all round) that is taller than it is wide cannot
    // stand: nothing props it, so it crumbles to loose dirt (the owner, 5 Dec: "how the dirt spikes out of the ground"; the
    // strips a bucket leaves between its cuts stood forever as spikes up to 1 m). drop: how far the ground must fall
    // away on a side to count as open (m); slender: height over width past which it falls; reach: how far out a side
    // is looked at (cells). A wall open on one side only is left to the cave-in clock above.
    fin: { drop: 0.15, slender: 1, reach: 16 },
  };
  static OX = [1, -1, 0, 0]; static OZ = [0, 0, 1, -1];
  // THE TOP OF A FRESH WALL CRUMBLES (RIM, off unless a game switches it on). A bucket does not leave a ruler line
  // between untouched ground and a cut face: the ground along the top of the cut is broken, a strip about a tooth
  // wide, some of it fallen in, some lying loose on the edge ("a ragged darker lip with crumbs on it", both cold
  // film checkers, 9 Dec). When a cell first becomes the top of a wall, a few cm of its firm ground are loosened where
  // it stands (none for `none` of the cells, else d0 to d1 m, mostly shallow), and of the cell behind it (`back` of
  // them, shallower). The loose dirt on the edge cell slides into the hole by the usual rule; behind it, it lies.
  // Dirt is kept exactly (removeTop, addLoose). Each cell once (rimD: how deep it has been loosened).
  // A STALE LOCK. Loose dirt that stops is locked to stand at least as steep as it lies at that moment (_roll's floor),
  // so it does not let go again at once. A spot that stopped while it lay near upright (a film on a tooth of firm
  // ground, the foot of a face) kept that lock, 80 degrees and more, and dirt that landed on it later stood there as a
  // column 20 cm tall in one 5 cm cell for good: "thin dark spikes like grass blades", "a shark fin" (cold checkers, 9 Dec;
  // measured: lstand 7.03 under 22 cm of loose dirt, neighbours 27 cm lower). cap (tan): a lock steeper than this holds
  // only dirt that cannot leave (a film thinner than minFilm, or a spot with nothing lower beside it); with more than a
  // film on it and somewhere lower to go, the spot lets go as if locked at cap. (Capping the lock itself in _roll cured
  // the spikes too, but a film on any crest then let go and stopped again every pass for good: its tile never slept;
  // the code check, 9 Dec.) land (tan, a try, off): dirt arriving on a spot locked steeper than this draws its angles
  // afresh: cured them too, but a tipped heap oozed a litre in its second second (dev/test_slides line 2). 0: off.
  static CROWN = { on: true, R: 0.5, h: 0.04 };   // (crown() above)
  static LOCK = { land: 0, cap: Math.tan(60 * Math.PI / 180) };   // (cap at 60 degrees: 12 spikes up to 24 cm tall after the first bite, then none; at 70 two came back; 9 Dec. ?gdlock=0,0 as before)
  static RIM = { on: false, none: 0.3, d0: 0.012, d1: 0.045, back: 0.6 };
  static h3(a, b, c) {   // repeatable 0-1 hash of three integers
    let t = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c + 1, 2246822519);
    t = Math.imul(t ^ (t >>> 13), 1274126177); t ^= t >>> 16;
    return (t >>> 0) / 4294967296;
  }

  walls(now, loads = [], clods = null) {
    if (this.rigid) return;
    if (!this.cutT) {
      const n = this.n;
      this.cutT = new Float32Array(n).fill(-1); this.crackT = new Float32Array(n).fill(-1);
      this.crackW = new Uint16Array(n); if (!this.crack) this.crack = new Float32Array(n);
      this.tCrest = new Array(this.tWall.length).fill(null); this.slabs = []; for (let t = 0; t < this.tWall.length; t++) if (!this.tWall[t]) this.tWall[t] = 2; this.wallCalls = 0;
    }
    const { hold, tWall, tCrest, nx } = this, W = DirtGrid.WALL, P = this.wetSoil ? W.wet : W.dry;
    this.wallCalls++;
    if (this.sand !== this._sandSeen) {   // sand cells: no cohesion, a cut face runs to the loose angle
      this._sandSeen = this.sand;
      if (this.sand) for (let i = 0; i < this.n; i++) if (this.sand[i] && hold[i] > this.tanL) { hold[i] = this.tanL; this.touch(i % nx, (i / nx) | 0); }
    }
    while (this.slabs.length && now - this.slabs[0].t > W.settle) {   // fallen slabs have settled: standing till again
      const s = this.slabs.shift();
      for (const i of s.cells) if (hold[i] === s.tS) hold[i] = 1e9;
    }
    // look again at tiles that changed: at most 16 a call (round the pad in turn; 20 with the whole-pad look below), so a big dig never makes one slow call
    // Tiles that changed come first; the whole-pad look (2) takes what is left of the 16, 4 at least. In one queue a
    // fresh cut waited behind the whole pad: 900 tiles at 16 a call is the game's first 28 s, and the fins a bucket's
    // side leaves along its cut (uncut cells one wide, a cut cell either side) stood all that time as saw-teeth on the
    // first hole's rim (cold checkers 21 to 24, 9 Dec)
    // (each queue goes round the pad by its own place: on one shared place the whole-pad look carried it past changed
    // tiles the 16 had not reached, and with more than 16 changed at once the same 16 were served call after call)
    const T = tWall.length; let budget = 16;
    for (let pass = 1; pass <= 2; pass++) {
      let t = (pass === 1 ? this._tw : this._tw2) || 0;
      if (pass === 2) budget = Math.max(4, budget);
      for (let k = 0; k < T && budget; k++, t = t + 1 === T ? 0 : t + 1) if (tWall[t] === pass) { tWall[t] = 0; this._crests(t, now); budget--; }
      if (pass === 1) this._tw = t; else this._tw2 = t;
    }
    const lb = this._lb = loads.map((L) => {   // each load's box on the ground, to skip it quickly
      const ax = Math.abs(L.ux) * L.halfLen + Math.abs(L.uz) * L.halfWid, az = Math.abs(L.uz) * L.halfLen + Math.abs(L.ux) * L.halfWid;
      return [L.x - ax, L.x + ax, L.z - az, L.z + az];
    });
    // each crest is checked every other call (once a second at the 0.5 s rate): half the work, timing to within 1 s
    const par = this.wallCalls & 1;
    for (let t = 0; t < tCrest.length; t++) {
      const L = tCrest[t];
      if (L) for (let k = 0; k < L.length; k++) if (((L[k] >> 2) & 1) === par) this._wall(L[k] >> 2, L[k] & 3, now, loads, clods, P, lb);
    }
  }

  // list tile t's crest cells (i * 4 + direction): standing till with a face steeper than 60 deg down one of its four sides,
  // and no standing face just behind it. A new crest takes its clock from the cell in front (a crumbled lip keeps its age).
  _crests(t, now) {
    const { nx, nz, bank, loose, hold, cutT, crackT, solid, orig } = this, OX = DirtGrid.OX, OZ = DirtGrid.OZ, lim = this.tanB * this.dx;
    const x0 = (t % this.ntx) << 4, x1 = Math.min(nx, x0 + 16), z0 = ((t / this.ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16);
    const ST = this.sandTop;
    let list = null;
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
      const i = z * nx + x, b = bank[i];
      // over a sand pocket: once the ground beside it is cut down into the sand (and this cell's face reaches it, steeper
      // than sand stands), the face has nothing holding it: it runs at once. Cut down past the pocket, it is till again.
      if (ST && this._sandRun(i, x, z)) continue;
      let best = lim, dir = -1;
      if (hold[i] > 1e8 && !(solid && solid[i])) for (let k = 0; k < 4; k++) {
        const xx = x + OX[k], zz = z + OZ[k];
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
        const j = zz * nx + xx, dr = b - bank[j] - loose[j];
        if (dr > best) { best = dr; dir = k; }
      }
      if (dir < 0) { cutT[i] = -1; crackT[i] = -1; continue; }
      // a fin or spire (only a cell on a steep face can be one; a wide fin goes from its faces in, pass by pass)
      if (this._fin(i, x, z)) {   // (and like a fallen slab, its ground is standing till again once it has settled)
        hold[i] = this.tanL; this.slabs.push({ t: now, tS: Math.fround(this.tanL), cells: [i] });
        this.touch(x, z); cutT[i] = -1; crackT[i] = -1; continue;
      }
      const xb = x - OX[dir], zb = z - OZ[dir];
      if (xb >= 0 && zb >= 0 && xb < nx && zb < nz) { const jb = zb * nx + xb; if (hold[jb] > 1e8 && bank[jb] - b - loose[i] > lim) continue; }
      if (cutT[i] < 0) { const jf = i + OX[dir] + OZ[dir] * nx; cutT[i] = cutT[jf] >= 0 ? cutT[jf] : now; if (DirtGrid.RIM.on) this._rimLoose(i, x, z, dir); }
      (list || (list = [])).push(i * 4 + dir);
    }
    this.tCrest[t] = list;
  }

  // (RIM above) the top cell of a fresh wall, and the one behind it, lose a little firm ground to loose dirt in place
  _rimLoose(i, x, z, dir) {
    const K = DirtGrid.RIM, H = DirtGrid.h3, sd = this.wallSeed, h = H(i, 0x51ed, sd + 9);
    if (h >= K.none) { const u = (h - K.none) / (1 - K.none); this._rimTake(i, K.d0 + (K.d1 - K.d0) * u * u); }
    const xb = x - DirtGrid.OX[dir], zb = z - DirtGrid.OZ[dir];
    if (xb >= 0 && zb >= 0 && xb < this.nx && zb < this.nz) { const jb = zb * this.nx + xb, hb = H(jb, 0x2f3b, sd + 9); if (hb < K.back) this._rimTake(jb, 0.7 * (K.d0 + (K.d1 - K.d0) * (hb / K.back) ** 2)); }
  }
  _rimTake(i, D) {
    if (!this.rimD) this.rimD = new Float32Array(this.n);
    const more = D - this.rimD[i];
    if (!(more > 0.002) || this.loose[i] > 0.02 || !(this.hold[i] > 1e8) || (this.solid && this.solid[i])) return;
    const out = this._ro || (this._ro = {});
    this.removeTop(i, more, out); this.addLoose(i, out.loose, out.top, out.sand); this.rimD[i] = D;
  }
  // tests only: the same for every wall top there is now (stronger numbers later add only the difference)
  rimAll() {
    if (!this.cutT) return 0;
    let n = 0; const was = this.rimD ? this.rimD.slice() : null;
    for (let t = 0; t < this.tCrest.length; t++) { const L = this.tCrest[t]; if (L) for (const c of L) { const i = c >> 2; this._rimLoose(i, i % this.nx, (i / this.nx) | 0, c & 3); } }
    if (this.rimD) for (let i = 0; i < this.n; i++) if (this.rimD[i] > (was ? was[i] : 0)) n++;
    return n;
  }

  // is cell i (standing till) part of a fin or spire: along x or z through it
  // the ground falls away by fin.drop on BOTH sides within fin.reach cells, and the drop is more than fin.slender times
  // the width between those two falls? A wall (open on one side) or a broad bank between two cuts is not.
  _fin(i, x, z) {
    const { nx, nz, bank, loose } = this, F = DirtGrid.WALL.fin, b = bank[i], R = F.reach;
    for (const [ax, az] of DirtGrid.FIN_AXES) {
      const step = Math.hypot(ax, az) * this.dx; let w = 0, h = Infinity, open = 0;
      for (const sg of [1, -1]) {
        let found = 0, deep = 0;
        for (let k = 1; k <= R; k++) {
          const xx = x + sg * ax * k, zz = z + sg * az * k;
          if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) break;
          const j = zz * nx + xx, d = b - bank[j] - loose[j];
          if (!found && d > F.drop) found = k;
          if (found) deep = Math.max(deep, d);
        }
        if (!found) break;
        open++; w += (found - 0.5) * step; h = Math.min(h, deep);
      }
      if (open === 2 && h > F.slender * w) return true;
    }
    return false;
  }
  // (the two axes only: along a diagonal an outside corner of a cut, open on two sides that meet, would look like a fin;
  // a fin or spire that runs diagonally is still open on both sides along x or z)
  static FIN_AXES = [[1, 0], [0, 1]];

  // over a sand pocket: once the ground beside cell i is cut down into the sand (and its face reaches it, steeper than
  // sand stands), the face has nothing holding it: it runs at once. Cut down past the pocket, it is till again.
  // Returns true when cell i is running sand.
  _sandRun(i, x, z) {
    const { nx, nz, bank, loose, hold, orig, solid } = this, ST = this.sandTop;
    if (ST[i] > 1e8 || (solid && solid[i])) return false;
    const b = bank[i], sTop = orig[i] - ST[i], sBot = orig[i] - this.sandBot[i];
    if (hold[i] === TAN_SAND) { if (b > sBot + 0.02) return true; hold[i] = 1e9; return false; }
    if (hold[i] < TAN_SAND || b <= sBot + 0.02) return false;
    for (let k = 0; k < 8; k++) {
      const xx = x + this.nbX[k], zz = z + this.nbZ[k];
      if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
      const j = zz * nx + xx, toe = bank[j] + loose[j];
      if (toe < sTop - 0.02 && b - toe > TAN_SAND * this.nbD[k]) {
        hold[i] = TAN_SAND; if (this.cutT) { this.cutT[i] = -1; this.crackT[i] = -1; }
        this.touch(x, z); return true;
      }
    }
    return false;
  }

  // one crest cell: how tall is its wall, what presses behind it, how long has it got; crack, crumble or let go
  _wall(i, dir, now, loads, clods, P, lb) {
    const { nx, nz, dx, bank, loose, hold, cutT, crackT, crackW, crack } = this, W = DirtGrid.WALL;
    if (hold[i] < 1e8 || cutT[i] < 0) return;
    const x = i % nx, z = (i / nx) | 0, ox = DirtGrid.OX[dir], oz = DirtGrid.OZ[dir], o = ox + oz * nx;
    const lim = this.tanB * dx;
    if (!this.inside(x + ox, z + oz) || bank[i] - bank[i + o] - loose[i + o] <= lim) return;   // debris has filled the toe
    let j = i + o, xx = x + ox, zz = z + oz;           // walk down the ground until it is flatter than 45 deg: the toe
    for (let k = 0; k < 400 && this.inside(xx + ox, zz + oz) && bank[j] - bank[j + o] > dx; k++) { j += o; xx += ox; zz += oz; }
    // wall height: crest down to the trench floor; loose dirt against the toe props it about half as well as solid ground
    const d = bank[i] - bank[j] - 0.5 * loose[j], m = Math.max(1, Math.round(d / dx)), st = Math.max(1, Math.round(m / 6)), rl = 9.81 * SOIL.bankDensity / SOIL.swell;
    let near = false;                                  // any load whose box touches this crest's strip?
    if (lb.length) {
      const ax = this.wx(x), bxw = this.wx(x - ox * m), az = this.wz(z), bzw = this.wz(z - oz * m);
      const sx0 = Math.min(ax, bxw), sx1 = Math.max(ax, bxw), sz0 = Math.min(az, bzw), sz1 = Math.max(az, bzw);
      for (const B of lb) if (B[0] <= sx1 && B[1] >= sx0 && B[2] <= sz1 && B[3] >= sz0) { near = true; break; }
    }
    let qs = 0, ns = 0;                                // load on the strip one wall-height back from the crest
    for (let s = 0; s <= m; s += st) {
      const xb = x - ox * s, zb = z - oz * s;
      if (xb < 0 || zb < 0 || xb >= nx || zb >= nz) break;
      let q = loose[zb * nx + xb] * rl;
      if (near) {
        const wx = this.wx(xb), wz = this.wz(zb);
        for (const L of loads) { const ex = wx - L.x, ez = wz - L.z; if (Math.abs(ex * L.ux + ez * L.uz) <= L.halfLen && Math.abs(ez * L.ux - ex * L.uz) <= L.halfWid) q += L.kPa * 1e3; }
      }
      qs += q; ns++;
    }
    // this 2 x 2 m block's scatter, four numbers from one seeded hash
    const bs = Math.max(1, Math.round(2 / dx)), bx = (x / bs) | 0, bz = (z / bs) | 0, sd = this.wallSeed, H = DirtGrid.h3;
    const u = (H(bx, bz, sd) * 4294967296) >>> 0, r0 = (u & 255) / 255, r1 = ((u >>> 8) & 255) / 255, r2 = ((u >>> 16) & 255) / 255, r3 = (u >>> 24) / 255;
    const Hs = P.Hs * (0.96 + 0.08 * r1), tau = P.tau * (0.7 + 0.6 * r0), warn = P.warn * (0.6 + 0.8 * r2);
    const de = d + 2 * (ns ? qs / ns : 0) / P.gamma;
    const left = (de >= Hs ? 0 : de <= P.Hl ? Infinity : tau * Math.log((Hs - P.Hl) / (de - P.Hl))) - (now - cutT[i]);
    if (crackT[i] < 0) {                               // no crack yet: open one once the wall is within `warn` s of going
      if (left > warn) return;
      let w = Math.max(2, Math.round((0.5 + 0.25 * r3) * d / dx));
      while (w > 1 && (x - ox * w < 0 || z - oz * w < 0 || x - ox * w >= nx || z - oz * w >= nz)) w--;
      crackT[i] = now; crackW[i] = w;
      const c = i - o * w;
      if (crack[c] === 0) {
        const out = this._wo || (this._wo = {}), back = this.inside(x - ox * (w + 1), z - oz * (w + 1));
        this.removeTop(c, W.groove, out);
        this.addLoose(c + o, back ? out.loose / 2 : out.loose, back ? out.top / 2 : out.top, back ? out.sand / 2 : out.sand);
        if (back) this.addLoose(c - o, out.loose / 2, out.top / 2, out.sand / 2);
      }
    }
    const c = i - o * crackW[i], v = 0.35 + 0.65 * Math.max(0, Math.min(1, 1 - left / warn));
    if (v > crack[c]) { crack[c] = v; grow(this.dirty, c % nx, (c / nx) | 0); }
    if (left > 0 || now - crackT[i] < W.minGap) {      // still standing: now and then a crumb falls off the lip
      const jb = this.inside(x - ox, z - oz) ? i - o : i;
      if (H(i, this.wallCalls, sd + 4) < 0.01 + 0.05 * v * v && bank[i] > bank[jb] - 0.05) {
        const out = this._wo || (this._wo = {});
        this.removeTop(i, W.ravel, out);
        if (!clods || !clods.spawn(this.wx(x) + ox * dx * 0.6, bank[i] + loose[i] + 0.03, this.wz(z) + oz * dx * 0.6, ox * 0.5, 0, oz * 0.5, out.loose, out.top, out.sand))
          this.addLoose(j, out.loose, out.top, out.sand);
      }
      return;
    }
    // time is up: the slab lets go, and with it the whole cracked stretch of this wall in the same 2 x 2 m block
    const tS = Math.fround(Math.tan(P.slabDeg * D2R)), cells = [], px = oz ? 1 : 0, pz = ox ? 1 : 0;
    this._letGo(i, o, cells, tS);
    for (const sg of [1, -1]) for (let s = 1; ; s++) {
      const x3 = x + sg * px * s, z3 = z + sg * pz * s, p = z3 * nx + x3;
      if (!this.inside(x3, z3) || ((x3 / bs) | 0) !== bx || ((z3 / bs) | 0) !== bz || hold[p] < 1e8 || crackT[p] < 0) break;
      if (!this.inside(x3 + ox, z3 + oz) || bank[p] - bank[p + o] - loose[p + o] <= lim) break;
      this._letGo(p, o, cells, tS);
    }
    this.slabs.push({ t: now, tS, cells });
  }
  // the slab from crest p back to its crack: its hold drops and slide() brings it down; the crack line is the new scarp
  _letGo(p, o, cells, tS) {
    const { nx, hold, cutT, crackT, crack } = this, w = this.crackW[p];
    for (let s = 0; s < w; s++) {
      const k = p - o * s;
      if (hold[k] > tS) { hold[k] = tS; cutT[k] = -1; crackT[k] = -1; cells.push(k); }
    }
    const c = p - o * w, xa = p % nx, za = (p / nx) | 0, xc = c % nx, zc = (c / nx) | 0;   // wake the strip once
    crack[c] = 0;
    for (const r of [this.act, this.dirty]) { grow(r, xa, za, 1); grow(r, xc, zc, 1); }
    this.wakeCells(Math.min(xa, xc) - 1, Math.min(za, zc) - 1, Math.max(xa, xc) + 1, Math.max(za, zc) + 1);
  }

  forgetWalls() { this.rimD = null;   // a reset (slide() calls this when act is set from outside): every wall is fresh, no cracks
    if (!this.cutT) return;
    this.hold.fill(1e9); this.cutT.fill(-1); this.crackT.fill(-1); this.crack.fill(0);
    this.tCrest.fill(null); this.slabs.length = 0; this.tWall.fill(2); this._sandSeen = null;
    this.dirty = { x0: 0, x1: this.nx - 1, z0: 0, z1: this.nz - 1 };   // redraw: no crack line may stay drawn on fresh ground
  }
}

// ------------------------------------------------------------------ 2. clods (dirt in motion)
export class Clods {
  constructor(max = 6000) {
    this.max = max; this.n = 0;
    const F = () => new Float32Array(max);
    this.px = F(); this.py = F(); this.pz = F(); this.vx = F(); this.vy = F(); this.vz = F();
    this.r = F(); this.vol = new Float64Array(max); this.top = new Float64Array(max); this.sand = new Float64Array(max);   // loose m3, of it topsoil, of it sand
    this.bounced = new Uint8Array(max); this.seed = new Uint32Array(max);
    this.tag = new Uint8Array(max);   // drawing only: who threw it (0 anything, 1 a truck's pour, 2 a truck's mass tip, 3 the bucket tipped out)
    this.serial = 0;
    this.landedVol = 0;
    this.onLand = null;   // optional (k, grid, x, z): a clod about to melt in at (x, z) of grid (a bed grid in its own frame); for drawing only
  }
  spawn(x, y, z, vx, vy, vz, vol, topVol, sandVol = 0) {
    if (this.n >= this.max) return false;
    const k = this.n++;
    this.px[k] = x; this.py[k] = y; this.pz[k] = z; this.vx[k] = vx; this.vy[k] = vy; this.vz[k] = vz;
    this.vol[k] = vol; this.top[k] = topVol; this.sand[k] = sandVol; this.r[k] = Math.cbrt(vol * 3 / (4 * Math.PI));
    this.bounced[k] = 0; this.seed[k] = (this.serial++ * 2654435761) >>> 0; this.tag[k] = 0;
    return true;
  }
  kill(k) {
    const l = --this.n;
    if (k === l) return;
    for (const a of [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.r, this.vol, this.top, this.sand, this.bounced, this.seed, this.tag]) a[k] = a[l];
  }
  // ground: one DirtGrid, or a list of them (the pad, the dump yard): each clod lands on the one it is over
  // (or the nearest). beds: list of {grid, toLocal(x,y,z)->[lx,ly,lz]} (truck boxes), checked first.
  step(dt, ground, beds = []) {
    const g = 9.81, drag = 0.02, grids = Array.isArray(ground) ? ground : null;
    let grid = grids ? grids[0] : ground;
    for (let k = this.n - 1; k >= 0; k--) {
      this.vy[k] -= g * dt;
      this.vx[k] *= 1 - drag * dt; this.vz[k] *= 1 - drag * dt;
      this.px[k] += this.vx[k] * dt; this.py[k] += this.vy[k] * dt; this.pz[k] += this.vz[k] * dt;
      const r = this.r[k];
      let landed = false;
      for (const bed of beds) {
        const [lx, ly, lz] = bed.toLocal(this.px[k], this.py[k], this.pz[k]), g = bed.grid;
        const cx = Math.round((lx - g.x0) / g.dx), cz = Math.round((lz - g.z0) / g.dx);
        if (!g.inside(cx, cz) || (g.solid && g.solid[g.idx(cx, cz)])) continue;
        if (ly - 0.5 * r <= g.heightAt(lx, lz)) { if (this.onLand) this.onLand(k, g, lx, lz); g.depositRoll(lx, lz, this.vol[k], this.top[k], 1.4 * r, false, this.sand[k]); this.landedVol += this.vol[k]; this.kill(k); landed = true; }
        break;
      }
      if (landed) continue;
      if (grids) {
        grid = grids[0];
        let best = grid.gap(this.px[k], this.pz[k]);
        for (let j = 1; j < grids.length && best > 0; j++) { const d = grids[j].gap(this.px[k], this.pz[k]); if (d < best) { best = d; grid = grids[j]; } }
      }
      const h = grid.heightAt(this.px[k], this.pz[k]);
      if (this.py[k] - 0.5 * r <= h) {
        const sp = Math.hypot(this.vx[k], this.vy[k], this.vz[k]);
        if (!this.bounced[k] && sp > 3.5) {          // first hard landing: one small bounce and a skid
          this.bounced[k] = 1;
          this.py[k] = h + 0.5 * r;
          this.vy[k] = -this.vy[k] * 0.18;
          this.vx[k] *= 0.45; this.vz[k] *= 0.45;
        } else {                                      // then it melts back into the ground
          // landed outside a grid that keeps it landIn m inside its edges: there, so it makes a whole pile and not half a
          // cone against the edge with a sheer wall where the grid stops (checker 53)
          if (grid.landIn > 0 && grid.gap(this.px[k], this.pz[k]) > 0) {
            const m = grid.landIn, X1 = grid.x0 + (grid.nx - 1) * grid.dx, Z1 = grid.z0 + (grid.nz - 1) * grid.dx;
            this.px[k] = Math.max(grid.x0 + m, Math.min(X1 - m, this.px[k])); this.pz[k] = Math.max(grid.z0 + m, Math.min(Z1 - m, this.pz[k]));
          }
          if (this.onLand) this.onLand(k, grid, this.px[k], this.pz[k]);
          grid.depositRoll(this.px[k], this.pz[k], this.vol[k], this.top[k], 1.4 * r, false, this.sand[k]);
          this.landedVol += this.vol[k];
          this.kill(k);
        }
      }
    }
  }
  looseVol() { let v = 0; for (let k = 0; k < this.n; k++) v += this.vol[k]; return v; }
}

// ------------------------------------------------------------------ 3. bucket
// Bucket profile in its own frame (from blender/build_machines.py, the measured 20 t class general-duty bucket):
// x forward toward the teeth, y "up" through the shell, z across the width. Pin at the origin.
function chaikin(pts, n) {
  for (let it = 0; it < n; it++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}
function offsetLine(pts, d) {
  return pts.map(([x, z], i) => {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)];
    const tx = b[0] - a[0], tz = b[1] - a[1], L = Math.hypot(tx, tz) || 1;
    return [x - tz / L * d, z + tx / L * d];
  });
}
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));   // counter-clockwise
}
function ccw(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a < 0 ? poly.slice().reverse() : poly;
}
function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}
function insidePoly(poly, x, y) {   // convex, counter-clockwise
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    if ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]) < 0) return false;
  }
  return true;
}

// bi: the machines session's game data bucket_interior (inside and outside lines, tooth tip, widths); none = the v1 shape
export function bucketProfile(bi = null) {
  if (bi && bi.inside_profile) {
    const inner = bi.inside_profile.map((p) => p.slice());
    const outer = bi.outside_profile ? bi.outside_profile.map((p) => p.slice()) : offsetLine(inner, 0.05);
    // the teeth: a wedge from the cutting edge out to the tips. Newer data says where the cutting edge is and which way
    // the teeth run (along the bucket's bottom plate); older data: the v1 wedge along the bucket's x
    const tip = (bi.tooth_tip || [1.528, 0.04]).slice(0, 2), ce = bi.cutting_edge_lip;
    let teeth = [[1.2, -0.02], tip, [1.2, 0.12]];
    if (ce) { const l = Math.hypot(tip[0] - ce[0], tip[1] - ce[1]) || 1, nx = -(tip[1] - ce[1]) / l * 0.07, ny = (tip[0] - ce[0]) / l * 0.07; teeth = [[ce[0] - nx, ce[1] - ny], tip, [ce[0] + nx, ce[1] + ny]]; }
    // toothDeg: which way the teeth run in the bucket's own frame (cutting edge to tips), when the data says where the edge is
    return { outer, inner, teeth, toothDeg: ce ? Math.atan2(tip[1] - ce[1], tip[0] - ce[0]) * 180 / Math.PI : undefined, width: 2 * bi.half_width, sideWidth: bi.width_over_side_cutters || 2 * bi.half_width + 0.14 };
  }
  const KB = 1.528 / 1.47;
  const outer = chaikin([[-0.1, 0.22], [-0.06, 0.66], [0.15, 0.97], [0.55, 1.03], [0.95, 0.72], [1.22, 0.08]], 3).map(([x, z]) => [x * KB, z * KB]);
  const inner = offsetLine(outer, -0.05);
  const teeth = [[1.2, -0.02], [1.528, 0.04], [1.2, 0.12]];
  return { outer, inner, teeth, width: 1.2, sideWidth: 1.26 };
}

export class Bucket {
  constructor(profile = bucketProfile()) {
    this.prof = profile;
    this.W = profile.width; this.halfSide = profile.sideWidth / 2;
    this.env = ccw(hull(profile.outer.concat(profile.teeth)));          // everything solid or hollow: the cutting shape
    this.cav = ccw(profile.inner.slice());                                // the hollow that holds dirt (closed by the mouth)
    this.E1 = profile.inner[0]; this.E2 = profile.inner[profile.inner.length - 1];   // mouth edges: back top, lip
    const mx = this.E2[0] - this.E1[0], my = this.E2[1] - this.E1[1], ml = Math.hypot(mx, my);
    this.mouthLen = ml;
    let nxm = my / ml, nym = -mx / ml;                                    // perpendicular to the mouth...
    const c = this.cav.reduce((s, p) => [s[0] + p[0] / this.cav.length, s[1] + p[1] / this.cav.length], [0, 0]);
    if ((c[0] - this.E1[0]) * nxm + (c[1] - this.E1[1]) * nym > 0) { nxm = -nxm; nym = -nym; }   // ...pointing out of it
    this.nOut = [nxm, nym];
    this.lipLocal = profile.teeth[1].slice();                             // tooth tips
    this.cavityArea = polyArea(this.cav);
    this.struck = this.cavityArea * this.W;                               // level-full capacity (loose m3)

    // sample points for the load: inside the hollow, or heaped above the mouth (with distance above the mouth)
    const S = 0.025, pts = [];
    for (let y = -0.9; y <= 1.2; y += S) for (let x = -0.3; x <= 1.6; x += S) {
      if (insidePoly(this.cav, x, y)) { pts.push(x, y, 0); continue; }
      const rx = x - this.E1[0], ry = y - this.E1[1];
      const along = (rx * mx + ry * my) / ml, out = rx * nxm + ry * nym;
      if (out > 0 && out < 0.9 && along > 0 && along < ml) pts.push(x, y, out);
    }
    this.samp = new Float32Array(pts);
    this.sampA = S * S;
    this.ns = pts.length / 3;
    this.sw = new Float32Array(this.ns); this.su = new Float32Array(this.ns);
    this.NB = 400; this.hist = new Float64Array(this.NB); this.cum = new Float64Array(this.NB + 1);

    // state
    this.P = [0, 1.5, 0]; this.yaw = 0; this.curl = 0;     // pin position, heading, curl (deg: 0 teeth down, 90 mouth up, -90 mouth down)
    this.fill = 0; this.fillTop = 0; this.fillSand = 0;      // loose m3 carried, and how much of it is topsoil, how much sand
    this.cap = 0; this.level = -9;
    this.force = 0; this.forceSmooth = 0;
    this.gEff = [0, -9.81, 0];
    this.vPrev = null; this.aSmooth = [0, 0, 0]; this.Pprev = null;
    this.spillCarry = 0;
    this.sideLost = 0; this.sideDown = 1;                    // heap pushed over a side plate by a hard swing (see _hold)
    this.heapRatio = null;
  }

  // local profile (x, y, z) -> world
  basis() {
    const a = -(this.curl + 90) * D2R, ca = Math.cos(a), sa = Math.sin(a), cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    // local x axis, local y axis, local z axis in world (rotate about z by a, then about world y by yaw)
    const ex = [ca * cy, sa, -ca * sy], ey = [-sa * cy, ca, sa * sy], ez = [sy, 0, cy];
    return { ex, ey, ez, ca, sa, cy, sy };
  }
  toWorld(lx, ly, lz, B = this.basis()) {
    const P = this.P;
    return [P[0] + lx * B.ex[0] + ly * B.ey[0] + lz * B.ez[0], P[1] + lx * B.ex[1] + ly * B.ey[1] + lz * B.ez[1], P[2] + lx * B.ex[2] + ly * B.ey[2] + lz * B.ez[2]];
  }
  vecToWorld(lx, ly, B = this.basis()) { return [lx * B.ex[0] + ly * B.ey[0], lx * B.ex[1] + ly * B.ey[1], lx * B.ex[2] + ly * B.ey[2]]; }

  // where a vertical line at (X, Z) passes through the cutting shape: [bottom, top] world heights, or null
  column(X, Z, B) {
    const dxw = X - this.P[0], dzw = Z - this.P[2];
    const lz = dxw * B.sy + dzw * B.cy;
    if (Math.abs(lz) > this.halfSide) return null;
    const x1 = dxw * B.cy - dzw * B.sy;
    // profile point at world height P.y + t:  local = R(-a) * (x1, t)
    const p0x = x1 * B.ca, p0y = -x1 * B.sa, dx = B.sa, dy = B.ca;
    let t0 = -1e9, t1 = 1e9;
    const E = this.env;
    for (let i = 0; i < E.length; i++) {
      const p = E[i], q = E[(i + 1) % E.length];
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const num = ex * (p0y - p[1]) - ey * (p0x - p[0]);   // >= 0 inside
      const den = ex * dy - ey * dx;
      if (Math.abs(den) < 1e-12) { if (num < 0) return null; continue; }
      const t = -num / den;
      if (den > 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
      if (t0 > t1) return null;
    }
    return [this.P[1] + t0, this.P[1] + t1];
  }

  // how much the bucket holds right now, given its tilt and how it's accelerating (dirt sloshes when swung hard).
  // Two limits: while loading, dirt heaps at 45 deg (cap, also drawn); once in, damp clay is sticky enough to hold a
  // steeper face (holdDeg) as long as steel is under it (capHold). Dirt with only the open mouth below it falls out.
  // how far the mouth faces up against true gravity (-1 straight down, 1 straight up): the bucket's own turn only.
  // (edges.mouthUp leans with the bucket's acceleration: a hard swing read a carried load as tipped for a frame)
  mouthUpWorld() {
    const B = this.basis(), wx = B.ex[1], wy = B.ey[1], wl = Math.hypot(wx, wy) || 1;
    return (this.nOut[0] * wx + this.nOut[1] * wy) / wl;
  }
  updateHold() {
    this.capHold = this._hold(Math.tan(SOIL.holdDeg * D2R), false) * (this.riding > 0 && this.soilK ? 1 + (this.soilK - 1) * Math.max(0, Math.min(1, (this.mouthUpWorld() - 0.3) / 0.4)) : 1);   // (soilK: a load dug as real soil, packed tighter than the loose dirt this is worked out for: js/soildig.js lodge)
    return this._hold(Math.tan(SOIL.heapDeg * D2R), true);
  }
  _hold(tanH, keep) {
    const B = this.basis(), g = this.gEff, gl = Math.hypot(g[0], g[1], g[2]) || 1;
    const up = [-g[0] / gl, -g[1] / gl, -g[2] / gl];
    let wx = up[0] * B.ex[0] + up[1] * B.ex[1] + up[2] * B.ex[2], wy = up[0] * B.ey[0] + up[1] * B.ey[1] + up[2] * B.ey[2];
    // swinging hard pushes the load across the bucket: "up" leans sideways out of the profile plane by `tilt`
    const side = up[0] * B.ez[0] + up[1] * B.ez[1] + up[2] * B.ez[2];
    const wl = Math.hypot(wx, wy) || 1, tilt = Math.atan2(Math.abs(side), wl); wx /= wl; wy /= wl;   // "up" inside the profile plane
    const ux = wy, uy = -wx;                                           // across, inside the profile plane
    const u1 = this.E1[0] * ux + this.E1[1] * uy, w1 = this.E1[0] * wx + this.E1[1] * wy;
    const u2 = this.E2[0] * ux + this.E2[1] * uy, w2 = this.E2[0] * wx + this.E2[1] * wy;
    const mouthUp = this.nOut[0] * wx + this.nOut[1] * wy;
    const uLo = Math.min(u1, u2), uHi = Math.max(u1, u2), du = (u2 - u1) || 1e-9;
    let tanP = tanH;   // faces of the heap above the mouth: no steel under them, so no sticky hold (fix list 12.2)
    if (!keep) {   // stickiness only helps while the mouth faces up; tipped further, the load slides out on the steel
      const t0 = Math.tan(SOIL.heapDeg * D2R), k = Math.max(0, Math.min(1, (mouthUp - 0.1) / 0.4));
      tanH = t0 + (tanH - t0) * k;
      tanP = t0 + (Math.tan(SOIL.heapHoldDeg * D2R) - t0) * k;
    }
    if (keep) { this.wAxis = [wx, wy]; this.uAxis = [ux, uy]; this.edges = { u1, w1, u2, w2, uLo, uHi, mouthUp, tanH }; }
    const { samp, ns, sw, su, hist, NB } = this;
    hist.fill(0);
    const W0 = -1.8, BIN = 0.009;
    this.hW0 = W0; this.hBin = BIN;
    const a = this.sampA, W = this.W;
    // the heap's two side faces (over the side plates) lean with the sideways tilt: the downhill face can only stand at
    // (heap angle - tilt), the uphill one at (heap angle + tilt). kD, kU: metres of width each face gives up per metre of heap.
    const aH = Math.atan(tanP), k0 = 2 / tanP;
    const kD = tilt === 0 ? 1 / tanP : aH - tilt > 0.01 ? 1 / Math.tan(aH - tilt) : 1e9;
    const kU = tilt === 0 ? 1 / tanP : aH + tilt < Math.PI / 2 - 1e-6 ? 1 / Math.tan(aH + tilt) : 0;
    let sideLost = 0;
    for (let k = 0; k < ns; k++) {
      const x = samp[3 * k], y = samp[3 * k + 1], out = samp[3 * k + 2];
      const u = x * ux + y * uy, w = x * wx + y * wy;
      if (keep) { su[k] = u; sw[k] = w; }
      const tS = out === 0 ? tanH : tanP, H = Math.min(w1 + tS * Math.abs(u - u1), w2 + tS * Math.abs(u - u2));
      if (w > H) continue;
      let wt;
      if (out === 0) {
        // straight below this bit of dirt: steel, or the open mouth? (open mouth = nothing holds it up)
        if (u > uLo && u < uHi && w1 + (w2 - w1) * (u - u1) / du < w) continue;
        wt = a * W;
      } else {
        if (mouthUp < 0.05 || u < uLo || u > uHi) continue;
        const still = Math.max(0, W - out * k0);   // what this slice holds with no sideways push
        wt = Math.max(0, W - out * (kD + kU));
        if (wt < still) sideLost += a * (still - wt);
        wt *= a;
        if (wt <= 0) continue;
      }
      let b = Math.floor((w - W0) / BIN); if (b < 0) b = 0; if (b >= NB) b = NB - 1;
      hist[b] += wt;
    }
    const cum = this.cum; cum[0] = 0;
    for (let b = 0; b < NB; b++) cum[b + 1] = cum[b] + hist[b];
    const cap = cum[NB];
    if (!keep) { this.sideLost = sideLost; this.sideDown = side > 0 ? -1 : 1; return cap; }   // for spill(): how much went over a side plate, and which
    this.cap = cap;
    // fill level for the current load
    if (this.fill <= 0) this.level = -9;
    else if (this.fill >= this.cap) this.level = 9;
    else {
      let lo = 0, hi = NB;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < this.fill) lo = m; else hi = m; }
      const f = hist[lo] > 0 ? (this.fill - cum[lo]) / hist[lo] : 0;
      this.level = W0 + (lo + Math.max(0, Math.min(1, f))) * BIN;
    }
    return this.cap;
  }

  // most it can carry at any tilt, still air (heaped capacity) and the curl angle that gives it
  maxCapacity() {
    const g = this.gEff, save = this.curl;
    this.gEff = [0, -9.81, 0];
    let best = 0, bestCurl = 90;
    for (let c = 40; c <= 150; c += 1) { this.curl = c; const v = this.updateHold(); if (v > best) { best = v; bestCurl = c; } }
    this.curl = save; this.gEff = g; this.updateHold();
    return { heaped: best, curl: bestCurl, struck: this.struck };
  }

  lipWorld(B) { return this.toWorld(this.lipLocal[0], this.lipLocal[1], 0, B); }
}

// One fixed physics step for the bucket against a grid: cut, scoop or push, hold, spill. Returns force (N).
const _o = { loose: 0, top: 0, sand: 0, bank: 0 };
// extra: more dirt grids the bucket works in, each in its own frame (a truck's box): { grid, toLocal(x, y, z) -> that grid's
// frame, yaw: the frame's heading in rad, M: the frame's whole turn when it leans (see boxView), else null }. A rigid grid's bank is steel (the box floor) and
// its solid cells are walls: the bucket moves only the loose dirt there, and dirt it pushes stops against the walls.
export function bucketStep(bk, grid, clods, dt, prev, extra = null) {
  const B = bk.basis();
  bk.cutStep = (bk.cutStep || 0) + 1;   // (the hollows a buried bucket holds last one step: see hollows())
  // velocity / acceleration of the pin (smoothed) for sloshing
  const P = bk.P;
  if (bk.Pprev) {
    const v = [(P[0] - bk.Pprev[0]) / dt, (P[1] - bk.Pprev[1]) / dt, (P[2] - bk.Pprev[2]) / dt];
    if (bk.vPrev) {
      const k = 1 - Math.exp(-dt / 0.12);
      for (let i = 0; i < 3; i++) bk.aSmooth[i] += ((v[i] - bk.vPrev[i]) / dt - bk.aSmooth[i]) * k;
    }
    bk.vPrev = v;
  }
  const placed = !bk.Pprev;
  bk.Pprev = P.slice();
  // how fast it curls in (deg/s, smoothed over 0.1 s; INTAKE: a curl scoops in what rides ahead of the teeth). A bucket put
  // down somewhere new (no last position) starts from still: its last curl elsewhere is no curl
  if (placed) { bk.curlPrev = null; bk.curlRate = 0; }
  if (bk.curlPrev != null && dt > 0) {
    let d = bk.curl - bk.curlPrev; if (d > 180) d -= 360; if (d < -180) d += 360;
    bk.curlRate = (bk.curlRate || 0) + (d / dt - (bk.curlRate || 0)) * (1 - Math.exp(-dt / 0.1));
  }
  bk.curlPrev = bk.curl;
  bk.gEff = [-bk.aSmooth[0], -9.81 - bk.aSmooth[1], -bk.aSmooth[2]];

  // lip velocity decides scoop (mouth leading) or push (back leading)
  const lip = bk.lipWorld(B);
  let vl = [0, 0, 0];
  if (prev) vl = [(lip[0] - prev[0]) / dt, (lip[1] - prev[1]) / dt, (lip[2] - prev[2]) / dt];
  const sp = Math.hypot(vl[0], vl[1], vl[2]);
  const nOut = bk.vecToWorld(bk.nOut[0], bk.nOut[1], B);
  const lead = sp > 1e-3 ? (vl[0] * nOut[0] + vl[1] * nOut[1] + vl[2] * nOut[2]) / sp : 0;
  const scoop = lead > 0.25;

  bk.updateHold();
  bk.intakeLeft = intakeBudget(bk, dt);   // INTAKE: what may pack in this step (shared by every grid it cuts)

  const cut0 = cutGrid(bk, bk, B, grid, vl, scoop);
  // past the grid's edge (3 Dec, Equipment Physics' find): firm ground the bucket bears on but never cuts
  const off = offGridBank(bk, B, grid);
  let contact = cut0.contact || off.over > 0;
  // (the dig as grains, js/graindig.js: inside its block the steel cuts grains on the chip, not the grid. What the bucket
  // feels there comes from the grains: bk.grainBank, the firm ground they are breaking out of just now (bank m3 a second),
  // and bk.grainDepth, how deep the broken dirt lies against the teeth (m, over the ground still standing))
  const bankCut = cut0.bankCut + off.cut, looseCut = cut0.looseCut, gRate = bk.grainBank || 0, gDepth = bk.grainDepth || 0, gOwn = cut0.own || 0, bankAll = bankCut + gRate * dt + gOwn;
  // (in a block the grid's ground is gone as soon as its grains move, so "touching" there is: under the ground as it lay
  // (bk.grainIn, m) with grains breaking out or lying against the teeth)
  // (gOwn: steel standing in block ground whose grains have not moved yet. The chip's answer comes a few frames late,
  // 0.7 s late for the first block of a game; a slammed boom had its teeth at the block's floor, 0.65 m down, before
  // anything pushed back. The grid still holds that ground, so it says so at once: a full face)
  const gFeel = (contact || (bk.grainIn || 0) > 0) && (gRate > 0 || gDepth > 0 || gOwn > 0);
  bk.biteCut = cut0.bankCut;   // m3 of firm ground cut on the grid this step (drawing only: js/bite.js)
  // THE PLUNGE (2 Dec): how far the teeth have been pushed DOWN into firm ground (bk.pen, m). Driven straight down the
  // ground "ahead" of the teeth is the bottom of the bucket's own cut, so the depth below reads nothing and a bucket
  // shoved down into firm till went 2.5 m in at 3 to 4 m/s before anything pushed back. Now that push grows with how far
  // it has gone down into the bank; it eases away when they stop going down (PLUNGE.relax s). down: how steeply they go
  // down, 0 at PLUNGE.from (as steep as an ordinary angled bite, which has open ground ahead for the dirt to break out to:
  // the cut model's), 1 at PLUNGE.full and steeper (straight down: nowhere to break out to)
  const down = sp > 1e-3 ? Math.max(0, Math.min(1, (-vl[1] / sp - PLUNGE.from) / (PLUNGE.full - PLUNGE.from))) : 0;
  if ((contact || gFeel) && bankAll > 0 && down > 0) bk.pen = (bk.pen || 0) - down * vl[1] * dt;
  else bk.pen = (bk.pen || 0) * Math.exp(-dt / PLUNGE.relax);
  let buried = 0;

  // digging resistance, soil wedge maths (the "fundamental earthmoving equation" the pro sims use, simplified):
  // F = width x (soil weight x depth^2 x N_gamma + cohesion x depth x N_c), depth = how deep the bucket is buried.
  // Clay till's cohesion is what makes a deep bite stall; loose dirt only pushes back by its weight.
  const W = bk.W, gB = SOIL.bankDensity * 9.81, gLo = gB / SOIL.swell;
  const cut = bankCut + Math.max(0, looseCut) / SOIL.swell;
  let F = 0;
  if ((contact && cut > 0) || gFeel) {
    // depth of the teeth below the ground they are about to cut (the ground under the bucket is already cut away)
    let ax = lip[0], az = lip[2];
    if (sp > 1e-3) { ax += vl[0] / sp * 0.15; az += vl[2] / sp * 0.15; }
    const stand = Math.max(0, grid.heightAt(ax, az) - lip[1]); buried = stand + gDepth;
    const d = Math.min(1.5, buried);
    // the firm face being broken (m2 for each metre the teeth go): on the grid, the standing ground's depth across the
    // bucket, by its share of firm ground; in a block of grains, the firm ground the grains are breaking out of as the
    // teeth go (ground already broken has no hold left: only its weight pushes back)
    const face = (cut > 0 ? W * Math.min(1.5, stand) * bankCut / cut : 0) + Math.min(bk.grainFace || 0, gRate / Math.max(0.25, sp));   // (gOwn counts for the plunge below only: as a full face here too, an ordinary pull pushed back twice as hard, 104 kN at its peak for the live scoop's 40)
    const bankShare = Math.min(1, face / (W * Math.max(d, 1e-3)));
    const gam = gLo + (gB - gLo) * bankShare;
    F = W * gam * d * d * 1.6 + SOIL.cohesionTill * face * 2.8;
    { const fd = bk.feelDbg || (bk.feelDbg = [0, 0, 0, 0]); fd[0] = stand; fd[1] = gDepth; fd[2] = face; fd[3] = sp; }   // (for dev/measure_dig_force.mjs)
    if (!scoop) F *= 1.3;   // shoving with the back of the bucket is harder than cutting with the teeth
    // pushed down into it: the ground has no free face ahead to break out to, so it bears (PLUNGE)
    // pushed down into it: the ground has no free face ahead to break out to, so it bears (PLUNGE). What bears is the
    // firm ground under the bucket's leading face: the bank it cuts per metre it goes down, against a full face (loose
    // dirt pouring into the hole over a buried bucket must not water that down)
    const pe = Math.min(1.5, bk.pen || 0);
    if (down > 0 && pe > 0) {
      // (in a block of grains: a full face as soon as its grains break out under the bucket. Their volume comes through
      // over 0.4 s, and a slammed boom was 0.6 m in by then)
      const fb = (gRate > 0 || gOwn > 0) && (bk.grainIn || 0) > 0 ? 1 : Math.min(1, bankAll / Math.max(1e-6, -vl[1] * dt) / (W * PLUNGE.face));
      F = Math.max(F, W * (gB * pe * pe * 1.6 + SOIL.cohesionTill * fb * pe * PLUNGE.Nc) * down * (scoop ? 1 : 1.3));
    }
  }
  // the other grids (a truck's box): the bucket seen from that grid's frame; only loose dirt there, so it pushes back by its weight
  if (extra) for (const e of extra) {
    const view = boxView(bk, B, e), r = cutGrid(bk, view, view.basis(), e.grid, view.vL(vl), scoop);
    if (!r.contact) continue;
    contact = true;
    if (r.looseCut > 0) { const d = Math.min(1.5, r.buried); F += W * gLo * d * d * 1.6 * (scoop ? 1 : 1.3); }
  }
  bk.force = F;
  bk.forceSmooth += (F - bk.forceSmooth) * (1 - Math.exp(-dt / 0.15));

  // spill whatever the bucket can't hold (limited by how fast dirt can pour out of the mouth)
  bk.updateHold();
  const QMAX = 0.75 * bk.W;   // loose m3 per second out of the mouth (0.9 through a 1.2 m mouth)
  bk.contact = contact;
  const teethIn = PRESS.on && lip[1] < grid.heightAt(lip[0], lip[2]) - 0.02;   // (teeth in the ground: in its hole)
  bk.offT = contact || teethIn ? 0 : (bk.offT || 0) + dt;
  const clear = !PRESS.on || bk.offT >= PRESS.clearT;   // (PRESS.clearT: off the ground, not just rocking on it)
  if (!contact && clear && bk.fill > bk.capHold + 1e-9 && BUCKETHOOK.letGo && bk.edges.mouthUp < 0 && bk.mouthUpWorld() < 0 && BUCKETHOOK.letGo(bk)) {
    // the mouth turned down past level with more in it than it holds: the whole load is grains now (js/graindump.js)
  } else if (!contact && clear && bk.fill > bk.capHold + 1e-9) {
    // dirt doesn't leave all at once: the more it's over, the faster it slides off (damp clay hangs on a moment)
    // tipped right over it lets go as one body: up to 1.25 QMAX (the real load goes in about 0.7 s once it slumps;
    // ours ran out over 1.25 s; the owner, 4 Dec, the dump)
    const tip = bk.edges.mouthUp < -0.3, over = bk.fill - bk.capHold, rate = Math.min(tip ? 1.25 * QMAX : QMAX, over * 4 + (tip ? 1.25 * QMAX : 0));
    const out = Math.min(Math.max(0, over - bk.spillCarry), rate * dt);   // (less what is already on its way: a big chunk gathering)
    spill(bk, clods, out, B, vl);
  }
  // crumbs off the side plates: a load heaped above them sheds a few while the bucket curls and swings (see shed)
  if (!contact) shed(bk, clods, B, dt); else { bk.curlWas = bk.curl; bk.aLWas = null; bk.liftT = 0; bk.lipCarry = 0; }
  return bk.forceSmooth;
}

// CRUMBS (3 Dec). A load heaped above the side plates doesn't ride perfectly still: as the bucket curls up out of the
// ground and swings, crumbs roll off the heap over the side plates and fall. Real dirt taken from the load (it lands
// where it falls and is counted, like spill()): at most about 12 litres a second, only from a load past 75% of
// level-full, more the higher the heap and the faster the bucket curls or the harder it jolts (a steady swing is no jolt);
// a scoop curled up and swung loses a few litres.
// Its own repeatable random numbers (a hash of the step count), so the rest of the dig's random draws don't shift.
// the bucket's dump as grains (js/graindump.js, wired in main.js): letGo(bucket) takes the whole load when the bucket
// tips it out (true: taken; the bucket's load is then empty). Unset (no graphics chip): the load spills as clods
export const BUCKETHOOK = { letGo: null, cut: null };
export const SHED = { rate: 0.012, heap: 0.75, full: 0.3, curl: 60, jerk: 80, r0: 0.02, r1: 0.025, pw: 1, stream: 0, spots: 1, out0: 0.15, out1: 0.25, burst: 0, burstN: 20, lip: 0, lipT: 0.4 };   // (r0, r1, pw: a crumb's radius, r0 to r0 + r1 m; pw over 1: mostly small ones, a few big. stream over 0: they leave in streams this wide, as a share of the mouth's length, from `spots` places on each side, the first the busiest, each holding a third to half a second; 0: from anywhere along the flank)
function shed(bk, clods, B, dt) {
  const was = bk.curlWas === undefined ? bk.curl : bk.curlWas; bk.curlWas = bk.curl;
  // what the load feels: the pin's acceleration in the bucket's own frame. A steady swing's pull outward is steady there
  // (the load just leans on its side plate: _hold's sideLost has that); a jolt is that changing
  const a = bk.aSmooth, aL = [a[0] * B.ex[0] + a[1] * B.ex[1] + a[2] * B.ex[2], a[0] * B.ey[0] + a[1] * B.ey[1] + a[2] * B.ey[2], a[0] * B.ez[0] + a[1] * B.ez[1] + a[2] * B.ez[2]];
  const aw = bk.aLWas || aL; bk.aLWas = aL;
  // tipping toward the dump (the mouth turned away from straight up): the pour over the lip is spill()'s, not crumbs over
  // the sides (checker: 5.8 litres a dump went over the side plates as the bucket opened)
  if (!(bk.fill > 0)) { if (SHED.burst > 0) { bk.shedCarry = 0; bk.shedOpen = false; } return; }   // (an empty bucket starts its next load with nothing saved up for a clump)
  if (bk.edges.mouthUp < 0.4) { if (bk.liftT !== undefined) bk.liftT += dt; return; }   /* (the lip's first second runs from leaving the ground, open or curled: the code checker, 9 Dec) */
  // (SHED.lip over 0, m3: OFF THE LIP AS IT COMES OUT OF THE GROUND. The dirt lying on the cutting edge and between
  // the teeth falls off in the first second after the bucket leaves the ground, most at once and then less
  // (SHED.lipT, s): fine crumbs from all along the lip, falling with the bucket's own speed. Taken from the load
  // and counted like the side crumbs. The lift was "clean, sterile: nothing rains off the teeth or lip", where the
  // real bucket "rains fines as it comes out": cold checkers 121 to 132, 9 Dec. Its own repeatable random numbers)
  if (SHED.lip > 0 && bk.liftT !== undefined && bk.liftT < 5 * SHED.lipT) {
    bk.lipCarry = (bk.lipCarry || 0) + (SHED.lip / SHED.lipT) * Math.exp(-bk.liftT / SHED.lipT) * dt; bk.liftT += dt;
    let lk = 0;
    const lr = () => { let h = Math.imul(bk.cutStep ^ 0x2545f491, 0x9e3779b1) + Math.imul(++lk, 0x85ebca6b); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
    const f0 = bk.fillTop / bk.fill, f = f0 > 0 ? Math.min(1, f0) : 0, fs0 = (bk.fillSand || 0) / bk.fill, fs = fs0 > 0 ? Math.min(1, fs0) : 0, vp = bk.vPrev || [0, 0, 0];
    for (let g = 0; g < 8; g++) {
      const r = 0.006 + 0.014 * lr() * lr(), v = (4 / 3) * Math.PI * r * r * r;
      if (v > bk.lipCarry || v >= bk.fill) break;
      const q = bk.toWorld(bk.lipLocal[0], bk.lipLocal[1], (2 * lr() - 1) * 0.92 * bk.halfSide, B);
      if (!clods.spawn(q[0], q[1], q[2], vp[0] + (lr() - 0.5) * 0.3, vp[1] + (lr() - 0.5) * 0.2, vp[2] + (lr() - 0.5) * 0.3, v, v * f, v * fs)) { bk.lipCarry = 0; break; }
      bk.fill -= v; bk.fillTop = Math.max(0, bk.fillTop - v * f); bk.fillSand = Math.max(0, (bk.fillSand || 0) - v * fs); bk.lipCarry -= v;
      bk.shedTotal = (bk.shedTotal || 0) + v;
    }
  }
  const heap = (bk.fill - SHED.heap * bk.struck) / bk.struck;
  if (!(heap > 0)) return;
  // curling IN only (opening it is the dump); the curl can wrap a whole turn as the mouth passes straight up on a tilted
  // machine (checker: +86 to -265 deg in one step), so the change is taken the short way round
  const dc = ((bk.curl - was) % 360 + 540) % 360 - 180;
  const shake = Math.min(1, Math.max(0, dc) / dt / SHED.curl + Math.hypot(aL[0] - aw[0], aL[1] - aw[1], aL[2] - aw[2]) / dt / SHED.jerk);
  if (!(shake > 0.05)) return;
  bk.shedCarry = (bk.shedCarry || 0) + SHED.rate * Math.min(1, heap / SHED.full) * shake * dt;
  // (SHED.burst over 0, m3: the heap's flank sloughs off in clumps. What is due is saved up until there is about that
  // much, half to one and a half times it by the clump's own number, then let go at once; and saved up again. The
  // same litres as the steady dribble, which read as "a tap: one fixed spot pouring single file for over a second",
  // where real damp soil "sloughs off in an uneven clump or two and stops": both cold checkers, 9 Dec)
  if (SHED.burst > 0 && !bk.shedOpen) { if (bk.shedCarry < SHED.burst * (0.5 + (Math.imul((bk.shedN | 0) + 1, 0x9E3779B1) >>> 0) / 4294967296)) return; bk.shedOpen = true; }
  let k = 0;
  const rr = () => { let h = Math.imul(bk.cutStep ^ 0x5bd1e995, 0x27d4eb2d) + Math.imul(++k, 0x165667b1); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
  const f0 = bk.fillTop / bk.fill, f = f0 > 0 ? Math.min(1, f0) : 0;   // the topsoil share (a bad number: none, never a broken crumb)
  const fs0 = (bk.fillSand || 0) / bk.fill, fs = fs0 > 0 ? Math.min(1, fs0) : 0;   // and the sand share
  const vp = bk.vPrev || [0, 0, 0], ez = B.ez, jit = () => (rr() - 0.5) * 0.2;
  // (a stream's place along the mouth: the heap's rim has low places and dirt runs off there. Each side has its own,
  // SHED.spots of them: the first takes over half the crumbs and holds 32 steps, the next ones fewer and shorter, so the
  // fall is a ragged curtain in bursts, not one string of beads)
  const spot = (sd, j) => { let g = Math.imul(Math.floor(bk.cutStep / (32 - 9 * j)) + (sd > 0 ? 7919 : 0) + 104729 * j ^ 0x3c6ef372, 0x9e3779b1); g = Math.imul(g ^ (g >>> 15), 0x85ebca6b); g ^= g >>> 13; return 0.25 + 0.6 * ((g >>> 0) / 4294967296); };
  const which = () => { if (!(SHED.spots > 1)) return 0; const w = rr(); return w < 0.55 ? 0 : w < 0.85 || SHED.spots < 3 ? 1 : 2; };
  for (let guard = 0, gN = SHED.burst > 0 ? SHED.burstN : 20; guard < gN; guard++) {   // (SHED.burstN: a clump lets go this many crumbs a step, so it is a short shower, not one knot)
    const r = SHED.r0 + SHED.r1 * Math.pow(rr(), SHED.pw);
    let v = (4 / 3) * Math.PI * r * r * r;
    if (!(v > 1e-9)) break;   // (a bad size setting: nothing, never a NaN in the load)
    if (v > bk.shedCarry) { if (bk.shedOpen) { bk.shedOpen = false; bk.shedN = (bk.shedN | 0) + 1; } break; }   // not a whole crumb's worth yet: keep it for the next steps (and a clump is all out)
    v = Math.min(v, bk.fill);
    // off the heap's flank (along the mouth, a little above it), just outside a side plate, nudged outward
    const s = rr() < 0.5 ? -1 : 1, u = rr(), sw = Math.min(0.7, SHED.stream), t = sw > 0 ? Math.min(0.9 - sw / 2, Math.max(0.2 + sw / 2, spot(s, which()))) + (u - 0.5) * sw : 0.25 + 0.6 * u,   /* (the stream's middle is kept clear of the mouth's ends, so a wide one does not pile up at 0.2 or 0.9) */ h = 0.02 + 0.12 * rr(), out = SHED.out0 + SHED.out1 * rr();   // (out: how fast it leaves sideways, m/s; SHED.out0 to out0 + out1)
    const q = bk.toWorld(bk.E1[0] + (bk.E2[0] - bk.E1[0]) * t + bk.nOut[0] * h, bk.E1[1] + (bk.E2[1] - bk.E1[1]) * t + bk.nOut[1] * h, s * (bk.halfSide + r), B);
    if (!clods.spawn(q[0], q[1], q[2], vp[0] + ez[0] * s * out + jit(), vp[1] + jit(), vp[2] + ez[2] * s * out + jit(), v, v * f, v * fs)) { bk.shedCarry = 0; break; }
    bk.fill -= v; bk.fillTop = Math.max(0, bk.fillTop - v * f); bk.fillSand = Math.max(0, (bk.fillSand || 0) - v * fs); bk.shedCarry -= v;
    bk.shedTotal = (bk.shedTotal || 0) + v;   // tests only: loose m3 shed so far
    if (bk.fill < 1e-12) { bk.fill = 0; bk.fillTop = 0; bk.fillSand = 0; break; }
  }
}

// the bucket as seen from another grid's frame e (bucketStep's extra): its pin in that frame, turned as that frame sees it.
// e.M (the frame's turn in the world, row by row) when it leans: then the bucket's own axes as that frame sees them, which
// may tilt it sideways too, so its columns are found the general way (columnAny). vL(v): a world direction in that frame
export function boxView(bk, B, e) {
  const view = Object.create(bk);
  view.P = e.toLocal(bk.P[0], bk.P[1], bk.P[2]);
  if (e.M) {
    const M = e.M, tx = (v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
    const VB = { ex: tx(B.ex), ey: tx(B.ey), ez: tx(B.ez) };
    view.basis = () => VB; view.column = columnAny; view.vL = tx;
  } else {
    view.yaw = bk.yaw - e.yaw;
    const c = Math.cos(e.yaw), s = Math.sin(e.yaw);
    view.vL = (v) => [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
  }
  return view;
}
// Bucket.column for a bucket turned any way at all (axes B.ex, B.ey, B.ez, any turn): where a vertical line at (X, Z) passes
// through the cutting shape, [bottom, top] heights, or null. `this`: the bucket (its P, env, halfSide). With no side tilt
// it is the same sums as Bucket.column
function columnAny(X, Z, B) {
  const dx = X - this.P[0], dz = Z - this.P[2], ex = B.ex, ey = B.ey, ez = B.ez;
  const ax = dx * ex[0] + dz * ex[2], ay = dx * ey[0] + dz * ey[2], az = dx * ez[0] + dz * ez[2];   // the line's local point at height P.y
  const bx = ex[1], by = ey[1], bz = ez[1];                                                          // its local change per metre up
  let t0 = -1e9, t1 = 1e9;
  if (Math.abs(bz) < 1e-12) { if (Math.abs(az) > this.halfSide) return null; }                       // across: between the side plates
  else { let a = (-this.halfSide - az) / bz, b = (this.halfSide - az) / bz; if (a > b) { const t = a; a = b; b = t; } t0 = a; t1 = b; }
  const E = this.env;
  for (let i = 0; i < E.length; i++) {
    const p = E[i], q = E[(i + 1) % E.length], ux = q[0] - p[0], uy = q[1] - p[1];
    const num = ux * (ay - p[1]) - uy * (ax - p[0]);   // >= 0 inside
    const den = ux * by - uy * bx;
    if (Math.abs(den) < 1e-12) { if (num < 0) return null; continue; }
    const t = -num / den;
    if (den > 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
    if (t0 > t1) return null;
  }
  return [this.P[1] + t0, this.P[1] + t1];
}
// A bucket under the dirt: a height field has no room for a hollow, so the first step under it cuts the bucket's whole
// column and the dirt over it comes down by as much. The hollow the bucket holds is kept here, cell by cell, for the next
// step ([bottom, top] of the bucket's own space in the column; the height field is that much short of the dirt's real
// top there): a bucket standing still in the dirt then cuts nothing more, and a moving one only what it newly sweeps.
// (Without it a still, buried bucket cut its whole volume again every step and shoved it round itself: dirt spikes.)
// hollows(bk, grid, x0, z0, w, h): { was: last step's hollows (null if there was no step just before, or the bucket was
// moved there rather than driven), now: this step's, all none, over the bucket's footprint cells x0.., z0.. }
const NO_HOLLOWS = new WeakMap();
function hollows(bk, grid, x0, z0, w, h) {
  let all = NO_HOLLOWS.get(bk); if (!all) { all = new WeakMap(); NO_HOLLOWS.set(bk, all); }
  let st = all.get(grid);
  if (!st) { st = { step: -9, P: [0, 0, 0], cur: null, A: { lo: new Float64Array(0), hi: new Float64Array(0) }, B: { lo: new Float64Array(0), hi: new Float64Array(0) } }; all.set(grid, st); }
  const P = bk.P, moved = Math.hypot(P[0] - st.P[0], P[1] - st.P[1], P[2] - st.P[2]);
  const was = st.step === bk.cutStep - 1 && moved < 0.25 ? st.cur : null, now = st.cur === st.A ? st.B : st.A, n = w * h;
  if (now.lo.length < n) { now.lo = new Float64Array(n * 2); now.hi = new Float64Array(n * 2); }
  now.x0 = x0; now.z0 = z0; now.w = w; now.h = h; now.lo.fill(NaN, 0, n);
  st.cur = now; st.step = bk.cutStep; st.P[0] = P[0]; st.P[1] = P[1]; st.P[2] = P[2];
  return { was, now };
}
// how much may pack into the bucket this step while it cuts (INTAKE), m3: the rate, slowing as the bowl nears struck
// (none past it), more on a curl
function intakeBudget(bk, dt) {
  if (!(INTAKE.k > 0) || !(bk.struck > 0)) return Infinity;
  const c = Math.max(0, Math.min(1, ((bk.curlRate || 0) - INTAKE.curlFrom) / INTAKE.curlSpan));
  const s = Math.max(0, Math.min(1, INTAKE.k * (1 - bk.fill / bk.struck)));
  return dt * bk.struck * INTAKE.rate * (s + c * INTAKE.curlGain);
}
// cut the bucket's shape out of one grid: what it takes goes into the bucket (scooping, if there is room) or is pushed out of
// its way. bk holds the load; geo is the bucket as seen in this grid's frame (bk itself on the ground grid) and B its basis.
function cutGrid(bk, geo, B, grid, vl, scoop) {
  const res = { bankCut: 0, looseCut: 0, contact: false, buried: 0, own: 0 };   // (own: firm ground of a block of grains the steel stands in, m3)
  // footprint of the cutting shape on the grid
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9;
  for (const p of geo.env) for (const s of [-geo.halfSide, geo.halfSide]) {
    const w = geo.toWorld(p[0], p[1], s, B);
    minX = Math.min(minX, w[0]); maxX = Math.max(maxX, w[0]); minZ = Math.min(minZ, w[2]); maxZ = Math.max(maxZ, w[2]); minY = Math.min(minY, w[1]);
  }
  const cx0 = Math.max(0, Math.floor((minX - grid.x0) / grid.dx)), cx1 = Math.min(grid.nx - 1, Math.ceil((maxX - grid.x0) / grid.dx));
  const cz0 = Math.max(0, Math.floor((minZ - grid.z0) / grid.dx)), cz1 = Math.min(grid.nz - 1, Math.ceil((maxZ - grid.z0) / grid.dx));
  if (cx0 > cx1 || cz0 > cz1) return res;
  const solid = grid.solid, steelFloor = grid.rigid, hits = [], touch = [];
  // (own: cells whose ground is a block of grains just now, js/graindig.js: the grains are cut by the steel itself, on
  // the chip; the bucket still feels the ground there. Under the block's floor the cut goes on as ever)
  const own = grid.own || null, ownFloor = grid.ownFloor || 0;
  // a bucket standing still where it stood the step before (teeth and pin both under STILL m/s, and its hollows from that
  // step kept: one put down somewhere new cuts its first step as ever) takes nothing new: whatever is inside it now is dirt that
  // slid in round it, and cutting that pushed it out beside the bucket, where it slid straight back in (2 Dec: a still
  // bucket half in the ground churned 4 m3 a second; it was always so, the plunge just left buckets there more often)
  const pv = bk.vPrev, still = Math.hypot(vl[0], vl[1], vl[2]) < STILL && (!pv || Math.hypot(pv[0], pv[1], pv[2]) < STILL);
  const H = hollows(bk, grid, cx0, cz0, cx1 - cx0 + 1, cz1 - cz0 + 1), was = H.was, now = H.now;
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    const i = grid.idx(cx, cz);
    if (solid && solid[i]) continue;              // a wall: steel, the bucket never cuts it
    let h = grid.surf(i), hLo = NaN, hHi = NaN;
    if (was) { const ax = cx - was.x0, az = cz - was.z0; if (ax >= 0 && az >= 0 && ax < was.w && az < was.h) { const k = az * was.w + ax; hLo = was.lo[k]; hHi = was.hi[k]; } }
    if (h > hLo + 1e-9) h += hHi - hLo; else hLo = NaN;   // the dirt's real top over the bucket's hollow (gone if it caved in)
    // ...and gone if that dirt would stand over all its neighbours' real tops steeper than clay holds (2 Dec: the dirt a
    // plunge heaped over the bucket's edge stayed "over its back" in one cell after the cells round it had lost theirs,
    // a lone column 30 cm high inside the bucket). Only a void caves, so no dirt is lost or made
    if (hLo === hLo && h - realTopNear(grid, was, cx, cz) > grid.dx * HOLD_TAN) { h = grid.surf(i); hLo = NaN; }
    if (h < minY) continue;
    const col = geo.column(grid.wx(cx), grid.wz(cz), B);
    if (!col) continue;
    if (col[0] < h + 0.02) touch.push(i);         // the bucket sits in this cell's dirt: no place to drop what it pushes
    // a steel floor is never cut: only the loose dirt above it
    const lo = steelFloor ? Math.max(col[0], grid.bank[i]) : col[0], hi = Math.min(h, col[1]);
    let amt = hi - lo;
    if (amt <= 1e-6) continue;
    if (amt > res.buried) res.buried = amt;       // how deep the bucket is in it (the digging force), hollow or not
    res.contact = true;
    if (hLo === hLo) amt -= Math.max(0, Math.min(hi, hHi) - Math.max(lo, hLo));   // its own hollow from the step before: no dirt in it
    if (steelFloor) amt = Math.min(grid.loose[i], amt);
    if (h > col[1] + 1e-9) { const k = (cz - cz0) * now.w + cx - cx0; now.lo[k] = lo; now.hi[k] = col[1]; }   // dirt over its top: a hollow
    if (grid.soilBusy) continue;                  // (the dig is real soil just now, js/soildig.js: it does all the cutting and pushing)
    if (amt > 1e-6 && !(still && was)) {
      if (own && own[i] && col[0] > ownFloor) res.own += Math.max(0, Math.min(hi, grid.bank[i]) - lo) * grid.dx * grid.dx;   // (its grains have not moved yet: steel in standing ground)
      else hits.push(i, amt);
    }
  }
  if (!hits.length) return res;
  // push direction: horizontal lip motion, else straight out from the bucket
  let hx = vl[0], hz = vl[2], hl = Math.hypot(hx, hz);
  // the cells it cuts AND every cell its body sits in: what it pushes walks out past them all (only the cut ones before 2 Dec:
  // dirt landed in a cell the bucket stood in but had nothing to cut that step, inside the bucket, and was cut again, over
  // and over, standing 30 to 50 cm over the cut round it)
  const mask = new Set(touch);
  for (let k = 0; k < hits.length; k += 2) mask.add(hits[k]);
  const press = PRESS.on && !steelFloor && !solid;   // (the ground's grids: a truck's box keeps the old way)
  const vsp = Math.hypot(vl[0], vl[1], vl[2]), along = !(vsp > 1e-3 && -vl[1] / vsp > PRESS.downV);   // (PRESS.downV)
  let pVol = 0, pTop = 0, pSand = 0, fVol = 0, fTop = 0, fSand = 0;   // pressed / waiting at the mouth this step (loose m3, its topsoil and sand parts), spread once after the loop
  for (let k = 0; k < hits.length; k += 2) {
    const i = hits[k], amt = hits[k + 1];
    grid.removeTop(i, amt, _o);
    res.bankCut += _o.bank; res.looseCut += _o.loose - _o.bank * SOIL.swell;
    // in the ground the surrounding soil holds the load in, so a tilted bucket still fills its whole hollow
    let room = Math.max(0, (scoop ? Math.max(bk.cap, bk.struck) : bk.cap) - bk.fill - (bk.scoopHeld || 0));   // (scoopHeld: dirt on its way in as grains, js/grainscoop.js)
    let toBucket = scoop ? Math.min(room, _o.loose, bk.intakeLeft) : 0;
    bk.intakeLeft -= toBucket;
    if (toBucket > 0) {
      const f = _o.top / _o.loose, fs = _o.sand / _o.loose;
      // (the bucket's own ground: the cut becomes grains at its mouth, js/grainscoop.js; what it does not take goes in at once)
      const tk = geo === bk && BUCKETHOOK.cut ? Math.min(toBucket, BUCKETHOOK.cut(bk, toBucket, toBucket * f, toBucket * fs) || 0) : 0, tb = toBucket - tk;
      if (tb > 0) { bk.fill += tb; bk.fillTop += tb * f; if (fs > 0) bk.fillSand = (bk.fillSand || 0) + tb * fs; }
    }
    let rest = _o.loose - toBucket;
    if (press && rest > 1e-12) {
      const f = _o.top / _o.loose, fs = _o.sand / _o.loose;
      if (scoop) { if (along) { fVol += rest; fTop += rest * f; fSand += rest * fs; } else { pVol += rest; pTop += rest * f; pSand += rest * fs; } continue; }   // (waiting at the mouth; pressed in, round it)
      // pressed, not scooped: the firm ground under the steel packs down first (up to PRESS.pack deep a cell)
      if (_o.bank > 0) {
        if (!grid.packD) grid.packD = new Float32Array(grid.n);
        const room = Math.max(0, PRESS.pack - grid.packD[i]) * grid.A, p = Math.min(room, _o.bank, rest / SOIL.swell);
        if (p > 0) { grid.packD[i] += p / grid.A; grid.packed = (grid.packed || 0) + p; if (fs > 0) grid.packedSand = (grid.packedSand || 0) + p * SOIL.swell * fs; res.packed = (res.packed || 0) + p; rest -= p * SOIL.swell; }   // (packedSand: its sand, loose m3, for the sand books)
      }
      if (rest > 1e-12) { pVol += rest; pTop += rest * f; pSand += rest * fs; }
      continue;
    }
    if (rest > 1e-12) {
      const f = _o.top / _o.loose, fs = _o.sand / _o.loose;
      // walk out of the footprint along the push direction and drop it there
      let cx = i % grid.nx, cz = (i / grid.nx) | 0;
      let dxp, dzp;
      if (hl > 1e-3) { dxp = hx / hl; dzp = hz / hl; }
      else { const c = geo.toWorld(0.6, 0.5, 0, B); dxp = grid.wx(cx) - c[0]; dzp = grid.wz(cz) - c[2]; const l = Math.hypot(dxp, dzp) || 1; dxp /= l; dzp /= l; }
      let fx = cx, fz = cz, j = i, open = false;
      for (let s = 1; s < 60; s++) {
        const nxc = Math.round(cx + dxp * s), nzc = Math.round(cz + dzp * s);
        if (!grid.inside(nxc, nzc)) break;
        const n = grid.idx(nxc, nzc);
        if (solid && solid[n]) break;             // up against a wall
        fx = nxc; fz = nzc; j = n;
        if (!mask.has(j)) { open = true; break; }
      }
      // pinned between the bucket and a wall: it squeezes out round the bucket, to the nearest cell the bucket is not in
      if (!open && solid) { const n = openNear(grid, mask, fx, fz, 10); if (n >= 0) { fx = n % grid.nx; fz = (n / grid.nx) | 0; } }
      // spread it like a small dozer berm (never all into one cell, which made spikes)
      grid.depositRoll(grid.wx(fx) + dxp * 0.05, grid.wz(fz) + dzp * 0.05, rest, rest * f, 0.18, true, rest * fs);
    }
  }
  if (pVol > 1e-12 || fVol > 1e-12) {
    let dxp = hx, dzp = hz; const hl2 = Math.hypot(dxp, dzp);
    if (hl2 > 1e-3) { dxp /= hl2; dzp /= hl2; } else { dxp = 0; dzp = 0; }
    res.pushed = pVol + fVol;
    if (fVol > 1e-12 && !(hl2 > 1e-3)) { pVol += fVol; pTop += fTop; pSand += fSand; fVol = 0; }   // (no way ahead: round it)
    if (pVol > 1e-12) spreadPushed(grid, mask, cx0, cz0, cx1, cz1, pVol, pTop, pSand, 0, 0);
    if (fVol > 1e-12) spreadPushed(grid, mask, cx0, cz0, cx1, cz1, fVol, fTop, fSand, dxp, dzp);
  }
  return res;
}
// what a bucket pushes without scooping, spread over a ring round its footprint (cells x0..x1, z0..z1): filled level,
// the lowest first, the level falling PRESS.fall a metre out from the footprint (a heave round a pressed bucket is much
// the same all round). A ring that would heave over PRESS.deep goes twice as wide. With a direction (dx, dz: the teeth's
// way) it is dirt waiting at the mouth: only the cells ahead of the footprint's middle and within its width take it,
// at PRESS.frontFall a metre and up to PRESS.frontDeep
function spreadPushed(grid, mask, x0, z0, x1, z1, vol, top, sand, dx, dz) {
  const solid = grid.solid, A = grid.A, front = dx !== 0 || dz !== 0;
  const fall = front ? PRESS.frontFall : PRESS.fall, deep = front ? PRESS.frontDeep : PRESS.deep;
  const cxm = (x0 + x1) / 2, czm = (z0 + z1) / 2, half = front ? (Math.abs(-dz) * (x1 - x0) + Math.abs(dx) * (z1 - z0)) / 2 + PRESS.frontSide / grid.dx : 0;
  if (!grid.pushH) grid.pushH = new Float32Array(grid.n);
  const hv = grid.pushH; for (const i of mask) hv[i] = 0;   // (cut again: what was heaved there is gone)
  // (cheaper, 12 Dec, same result: on the phone the slowest frames were 4-8 ms slower with this on. Scratch arrays kept
  // between calls, squared distances, and no sub-millimetre dustings: a trace of dirt on a cell 3 m out widened the
  // ground's redraw, the slides' box and the crown's box to the whole ring. Those traces go to the cells that get dirt)
  // (the ring is scanned once, out to the widest pass, each cell filed by the first pass that reaches it: 95% of calls
  // reached the widest. The cut's cells by a stamp, not the Set: same cells, a third of the time)
  const NP = PRESS.passes, Rm = PRESS.ring * (1 << (NP - 1)), rcm = Math.ceil(Rm / grid.dx), R2 = [0, 1, 2].map((p) => (PRESS.ring * (1 << Math.min(p, NP - 1)) / grid.dx) ** 2);
  const ax0 = Math.max(0, x0 - rcm), ax1 = Math.min(grid.nx - 1, x1 + rcm), az0 = Math.max(0, z0 - rcm), az1 = Math.min(grid.nz - 1, z1 + rcm);
  const need = (ax1 - ax0 + 1) * (az1 - az0 + 1);
  if (SP.C.length < need) { SP.C = new Int32Array(need); SP.D = new Float64Array(need); SP.S = new Float64Array(need); SP.R = new Float64Array(need); SP.T = new Int32Array(need); SP.E = new Float64Array(need); SP.add = new Float64Array(need); }
  if (!grid._spStamp || grid._spStamp.length !== grid.n) grid._spStamp = new Uint32Array(grid.n);
  const st = grid._spStamp, gen = ++SP.gen; for (const i of mask) st[i] = gen;
  const C = SP.C, D = SP.D, S = SP.S, SR = SP.R, TC = SP.T, TE = SP.E, cnt = [0, 0, 0];
  let m = 0;
  for (let cz = az0; cz <= az1; cz++) {
    const ez = Math.max(z0 - cz, 0, cz - z1), ez2 = ez * ez; if (ez2 > R2[2]) continue;
    for (let cx = ax0; cx <= ax1; cx++) {
      const ex = Math.max(x0 - cx, 0, cx - x1), e2 = ex * ex + ez2; if (e2 > R2[2]) continue;
      const i = grid.idx(cx, cz); if (st[i] === gen || (solid && solid[i])) continue;
      if (front && ((cx - cxm) * dx + (cz - czm) * dz <= 0 || Math.abs((cx - cxm) * -dz + (cz - czm) * dx) > half)) continue;
      TC[m] = i; TE[m] = e2; m++; cnt[e2 <= R2[0] ? 0 : e2 <= R2[1] ? 1 : 2]++;
    }
  }
  { const at = [0, cnt[0], cnt[0] + cnt[1]];
    for (let q = 0; q < m; q++) { const e2 = TE[q], t = e2 <= R2[0] ? 0 : e2 <= R2[1] ? 1 : 2, k = at[t]++, i = TC[q]; C[k] = i; D[k] = fall * Math.sqrt(e2) * grid.dx; SR[k] = grid.surf(i); } }
  let n = 0, lev = 0;
  for (let pass = 0; pass < NP; pass++) {
    n += cnt[pass];
    if (!n) continue;
    let mean = 0; for (let k = 0; k < n; k++) mean += SR[k]; mean /= n;
    for (let k = 0; k < n; k++) S[k] = SR[k] < mean - PRESS.sink ? mean - PRESS.sink : SR[k];   // (filled as if no deeper than sink)
    // the level that holds vol: f(L) = A * sum(max(0, L - fall d - surf)), found by halving
    let lo = Infinity, hi = -Infinity; for (let k = 0; k < n; k++) { const b = S[k] + D[k]; if (b < lo) lo = b; if (b > hi) hi = b; }
    hi += vol / (A * n) + 0.01;
    // (16 halvings, then the exact level from the cells under it: f is straight between the cells' own levels, and the
    // bracket is then under 0.1 mm wide. Was 40 halvings: the most of this function's time, 12 Dec)
    for (let it = 0; it < 16; it++) { const mid = (lo + hi) / 2; let f = 0; for (let k = 0; k < n; k++) { const a = mid - D[k] - S[k]; if (a > 0) f += a; } if (f * A < vol) lo = mid; else hi = mid; }
    { let f = 0, m = 0; for (let k = 0; k < n; k++) { const a = lo - D[k] - S[k]; if (a >= 0) { f += a; m++; } } lev = m ? Math.min(hi, Math.max(lo, lo + (vol / A - f) / m)) : hi; }
    let most = 0; for (let k = 0; k < n; k++) { const a = lev - D[k] - S[k]; if (a > 0 && a + hv[C[k]] > most) most = a + hv[C[k]]; }
    if (most <= deep || pass === NP - 1) break;
  }
  if (!n) return;
  let tot = 0, totAll = 0; const add = SP.add;
  for (let k = 0; k < n; k++) { const a = lev - D[k] - S[k]; add[k] = a > 0 ? a * A : 0; totAll += add[k]; if (a >= PRESS.trace) tot += add[k]; }
  if (!(totAll > 0)) return;
  // a small push is nearly all traces (in the automatic dig 95% of these calls reached the widest ring, 5000 cells, each
  // given a fraction of a mm): it goes to the fewest cells with the biggest shares that hold at least half of it, the
  // nearest and lowest, so the redraw and the slides stay round the bucket
  let cut = PRESS.trace * A;
  if (!(tot > 0.5 * totAll)) {
    let mx = 0; for (let k = 0; k < n; k++) if (add[k] > mx) mx = add[k];
    cut = mx / 2; tot = 0;
    for (let it = 0; it < 30; it++) { let t = 0; for (let k = 0; k < n; k++) if (add[k] >= cut) t += add[k]; tot = t; if (t >= 0.5 * totAll) break; cut /= 2; }
  }
  if (!(tot > 0)) return;
  const k2 = vol / tot;   // (shared out exactly)
  for (let k = 0; k < n; k++) if (add[k] > 0 && add[k] >= cut) { const v = add[k] * k2; grid.addLoose(C[k], v, top * v / vol, sand * v / vol); hv[C[k]] += v / A; }
}
const SP = { C: new Int32Array(0), D: new Float64Array(0), S: new Float64Array(0), R: new Float64Array(0), T: new Int32Array(0), E: new Float64Array(0), add: new Float64Array(0), gen: 0 };   // (spreadPushed's scratch)
// Past the grid's edge there is no dirt in the books, only the undisturbed ground the site sits in, at the edge's height.
// A bucket reaching over the edge found nothing there to bear on: pushed down near the edge it went in 0.6 to 2.7 m
// (19.5 cm anywhere else), its back hanging out over nothing. Now that ground is firm bank for the bucket's push alone:
// nothing is cut or moved (the books never see it), and only what the bucket newly pushes into counts each step, as with
// a real cut (bk.offPrev: the overlap the step before), so it bears going in and lets go coming out.
// Returns { cut: m3 of bank newly pushed into this step, over: m3 of the bucket inside it now }.
const OFF_SLACK = 0.0015;
function offGridBank(bk, B, grid) {
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9;
  for (const p of bk.env) for (const s of [-bk.halfSide, bk.halfSide]) {
    const w = bk.toWorld(p[0], p[1], s, B);
    minX = Math.min(minX, w[0]); maxX = Math.max(maxX, w[0]); minZ = Math.min(minZ, w[2]); maxZ = Math.max(maxZ, w[2]); minY = Math.min(minY, w[1]);
  }
  const dx = grid.dx, cx0 = Math.floor((minX - grid.x0) / dx), cx1 = Math.ceil((maxX - grid.x0) / dx);
  const cz0 = Math.floor((minZ - grid.z0) / dx), cz1 = Math.ceil((maxZ - grid.z0) / dx);
  let over = 0;
  if (cx0 < 0 || cz0 < 0 || cx1 >= grid.nx || cz1 >= grid.nz) {
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      if (grid.inside(cx, cz)) continue;
      const x = grid.wx(cx), z = grid.wz(cz), h = grid.ground;   // the ground drawn past the edge stays at ground level, whatever is piled or dug at the edge (checker 38: a pile's height there made a floor in the air)
      if (h < minY) continue;
      const col = bk.column(x, z, B);
      if (!col) continue;
      const amt = Math.min(h, col[1]) - col[0];
      if (amt > 1e-6) over += amt * grid.A;
    }
  }
  // slack of OFF_SLACK m3: the 5 cm sampling makes the overlap wobble by up to about 1 litre from step to step as the bucket
  // moves sideways; without it every upward wobble counted as a fresh push (checker 38: 0-47 kN flicker on a steady drag)
  const prev = bk.offPrev || 0, cut = Math.max(0, over - prev);
  bk.offPrev = Math.min(Math.max(prev, over), over + OFF_SLACK);
  return { cut, over };
}
// the nearest cell within R cells of (cx, cz) that is neither wall nor under the bucket (-1: none)
function openNear(grid, mask, cx, cz, R) {
  let best = -1, bd = 1e9;
  for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
    const x = cx + dx, z = cz + dz;
    if (!grid.inside(x, z)) continue;
    const k = grid.idx(x, z), d = dx * dx + dz * dz;
    if (d < bd && !grid.solid[k] && !mask.has(k)) { bd = d; best = k; }
  }
  return best;
}

function spill(bk, clods, vol, B, vl) {
  if (vol <= 0) return;
  bk.spillCarry += vol;
  const e = bk.edges;
  const pour = e.mouthUp < -0.3;
  // pin velocity for the clods' starting speed
  const vp = bk.vPrev || [0, 0, 0];
  // share of this spill that a hard swing pushed off the heap over the downhill side plate (0 when swinging gently)
  const over = bk.fill - bk.capHold, sideShare = !pour && bk.sideLost > 1e-6 && over > 1e-9 ? Math.min(1, bk.sideLost / over) : 0;
  let guard = 0;
  while (bk.spillCarry > 0 && guard++ < 400) {
    // tipped out over the truck the load comes away as it broke in the bowl: (until 5 Dec) about one piece in 24 a big chunk (25 to
    // 45 cm) among pieces of 7 to 20 cm (the owner, 4 Dec: the dump 6 or 7; the real one drops a few big chunks in its
    // fines). Each piece waits until enough has come over the lip for it (the pour is only so fast a step: no leftover
    // crumbs at the end of each step)
    // (5 Dec, the owner's plan after the truck tip: the dump falls as the real clay does, a full-width wall of broken plates
    // and crumbs, 4 to 30 cm: pieces 4 to 15 cm, about one in 40 a chunk of 20 to 30 cm; was 7 to 20 and one in 24 of 25
    // to 45, a stream of slabs)
    if (!(bk.nextR > 0)) bk.nextR = pour ? (rand() < 1 / 40 ? 0.1 + 0.05 * rand() : 0.02 + 0.055 * rand()) : 0.045 + rand() * 0.06;
    const r = bk.nextR;
    let v = (4 / 3) * Math.PI * r * r * r;
    if (v > bk.spillCarry) {
      if (bk.fill > bk.spillCarry + 1e-6) break;   // gathering: it leaves whole a step or two later (any spill: no crumbs)
      v = bk.spillCarry;
    }
    if (bk.fill <= 0) break;
    v = Math.min(v, bk.fill);
    const f = bk.fill > 0 ? bk.fillTop / bk.fill : 0, fs = bk.fill > 0 ? Math.min(1, (bk.fillSand || 0) / bk.fill) : 0;
    // where it leaves: along the mouth when tipped right over, else over the lower edge
    let lx, ly;
    if (pour) { const t = rand(); lx = bk.E1[0] + (bk.E2[0] - bk.E1[0]) * t; ly = bk.E1[1] + (bk.E2[1] - bk.E1[1]) * t; }
    else { const E = e.w1 < e.w2 ? bk.E1 : bk.E2; lx = E[0]; ly = E[1]; }
    const lz = (rand() - 0.5) * (bk.W - 2 * r);
    const off = 0.06;
    const p = bk.toWorld(lx + bk.nOut[0] * off, ly + bk.nOut[1] * off, lz, B);
    const no = bk.vecToWorld(bk.nOut[0], bk.nOut[1], B);
    const jit = () => (rand() - 0.5) * (pour ? 0.12 : 0.25);   // (tipped out it leaves as one wall, not a spray)
    if (sideShare > 0 && rand() < sideShare) {   // off the top of the heap, over the downhill side plate, flung sideways
      const t = rand(), s = bk.sideDown, h = 0.08 + rand() * 0.2, ez = B.ez;
      const q = bk.toWorld(bk.E1[0] + (bk.E2[0] - bk.E1[0]) * t + bk.nOut[0] * h, bk.E1[1] + (bk.E2[1] - bk.E1[1]) * t + bk.nOut[1] * h, s * (bk.halfSide + r), B);
      if (!clods.spawn(q[0], q[1], q[2], vp[0] + ez[0] * s * 0.6 + jit(), vp[1] + jit(), vp[2] + ez[2] * s * 0.6 + jit(), v, v * f, v * fs)) break;
    } else if (!clods.spawn(p[0], p[1], p[2], vp[0] + no[0] * 0.4 + jit(), vp[1] + no[1] * 0.4 + jit(), vp[2] + no[2] * 0.4 + jit(), v, v * f, v * fs)) break;
    else if (pour) clods.tag[clods.n - 1] = 3;   // drawing: the bucket tipped out (solid pieces, slow tumble; js/main.js)
    bk.fill -= v; bk.fillTop = Math.max(0, bk.fillTop - v * f); if (fs > 0) bk.fillSand = Math.max(0, bk.fillSand - v * fs);
    bk.spillCarry -= v; bk.nextR = 0;
  }
  if (bk.fill < 1e-12) { bk.fill = 0; bk.fillTop = 0; bk.fillSand = 0; }
  if (bk.spillCarry < 0) bk.spillCarry = 0;
}

// ------------------------------------------------------------------ measuring
// Slope of a pile's sides: median slope of the loose cells between 25% and 75% of the pile's height.
export function measurePile(grid, x, z, R) {
  const cx0 = Math.max(1, grid.cellX(x - R)), cx1 = Math.min(grid.nx - 2, grid.cellX(x + R));
  const cz0 = Math.max(1, grid.cellZ(z - R)), cz1 = Math.min(grid.nz - 2, grid.cellZ(z + R));
  let top = -1e9, base = 1e9;
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    const i = grid.idx(cx, cz), s = grid.surf(i);
    if (grid.loose[i] > 0.01) top = Math.max(top, s);
    base = Math.min(base, grid.orig[i]);
  }
  if (top <= base + 0.1) return null;
  const lo = base + 0.25 * (top - base), hi = base + 0.75 * (top - base), sl = [];
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    const i = grid.idx(cx, cz), s = grid.surf(i);
    if (grid.loose[i] < 0.02 || s < lo || s > hi) continue;
    const gx = (grid.surf(i + 1) - grid.surf(i - 1)) / (2 * grid.dx), gz = (grid.surf(i + grid.nx) - grid.surf(i - grid.nx)) / (2 * grid.dx);
    sl.push(Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI);
  }
  if (sl.length < 10) return null;
  sl.sort((a, b) => a - b);
  return { deg: sl[sl.length >> 1], height: top - base, cells: sl.length };
}
