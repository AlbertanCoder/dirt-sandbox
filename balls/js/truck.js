// Self-driving articulated rock truck (30 t class), worked by horn signals like on site:
//   waiting  --honk-->  comes around, pulls past and backs up beside the excavator, tail toward the dig (reverse beeper)
//   backing  --honk-->  driver reacts (0.6 s), brakes and stops. No honk = he backs right past you (and into a machine
//                       standing in his way). An empty truck standing out of place: a honk puts it right.
//   loading  --honk-->  drives off with the load, disappears down the haul road, comes back empty and waits.
// With a dump yard (yardMode, demo): loading --honk--> drives to the yard, backs up to the next free spot in a row of
// end-dumps, tips (pulling ahead while it pours), lowers, loops back round to its waiting spot. No free spot = yard full.
// The box carries its own little dirt grid, so loads heap at the resting angle and spill over the rim.
import { DirtGrid, SOIL } from './dirt.js?b=6988b8e61a';

const D2R = Math.PI / 180;
const fwd = (h) => [Math.cos(h), -Math.sin(h)];        // heading (rad, +left about +Y) -> forward (x, z)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// The yard tip (the owner, 5 Dec: "in the beginning it's a heaping pile, then the top heaping part disappears and looks dusty
// when dumped"): a cohesive load rides up with the box holding its heap, and once the box is steep enough it breaks
// loose and slides out the open tail as one mass, its tail end first, leaving as lumps. brk: the box angle it lets go
// at; mu: its sliding friction on the steel once moving; vmax: its fastest slide (m/s). on: false = the old way (the
// dirt runs grain by grain from the first degree of tip). pull: while it slides out the driver eases ahead at this
// speed (m/s), as real end dumps are done, so the load lays down as a long heap behind the truck, not a tower against
// the tail that spreads in under the tyres (the owner, 5 Dec, frame by frame: "pile shape wrong"). The page sets on from ?tipmass=0.
// face: the load's leading face at the tail stands this steep in the world (deg from level): what overhangs it breaks
// off over the lip as chunks, with a broken uneven edge, so the load's end is a rough near-upright break, not a sheet
// lying out past the floor (the owner, 5 Dec: "the bottom coming out has a flat part that looks weird"; and "comes out too
// late": it lets go at 28 deg, not 38)
// Matched to a real hauler end-dumping moist earth (CC0 drone clip, "Articulated hauler dump truck", Wikimedia Commons;
// autopilot/research/run3_step3_truck_tip_study.md): the heap rides up whole, a dribble starts at about 22-25 deg,
// then a thick dark curtain of crumbly earth the width of the tail pours for 12-15 s while the box goes on up; the
// truck stands still and the pile builds up against the tail. So: a slow steady slide (vmax), lumps one or two cells
// across (a curtain of small pieces, not slabs), no pulling ahead (pull 0; it still creeps when the pile dams the tail).
// the truck tip as grains (js/graintip.js; ?grains=0 for the old tip): letGo(truck) takes the load at let-go (true: taken); boxLoad(truck)
// is the loose m3 of it still in the box as grains (loadLoose adds it)
export const TRUCKHOOK = { letGo: null, boxLoad: null };
export const TIPMASS = { on: true, brk: 23 * D2R, mu: Math.tan(21 * D2R), vmax: 0.5, pull: 0, face: 78, rows: [1, 2], piece: 0.18 };
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));   // an angle into -pi..pi
// 3 x 3 turns, row by row (the same senses as three.js: Y turns +x toward -z, Z turns +x toward +y, X turns +y toward +z)
const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const mul3 = (A, B) => { const C = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]; return C; };

export const TRUCK = {
  payload: 29000,        // kg: published payload of the 30 t class hauler this is sized from
  Lf: 1.209,             // front axle to articulation hinge (m); the model's own values replace these (v2 truck)
  Lr: 3.801,             // hinge to the middle of the rear bogie (m)
  pivotY: 1.1,           // hinge height above ground
  tail: -6.325,          // back of the box, in the rear frame (m)
  half: 1.488,           // half the overall width
  maxArtic: 45 * D2R, articRate: 22 * D2R,
  vFwd: 4.0, vHaul: 8.0, vRev: 1.8, vCreep: 1.0,      // m/s: on site, haul road, reversing, creeping in close
  acc: 1.0, accLoaded: 0.55, brake: 2.2, reaction: 0.6,
  // how the speed changes: the push comes on at jerk m/s3, the brakes at jerkBrake (air brakes take a moment), either
  // lets off fast (letGo); near the wanted speed it eases in (ease per s: no jolt at the end of a stop); going up through
  // the gears the push drops to shiftCut for shiftS at each change (the same six gears as the engine, js/engine.js)
  jerk: 1.5, jerkBrake: 5, letGo: 8, ease: 4, shiftS: 0.35, shiftCut: 0.2, gearTops: [1.4, 2.6, 3.9, 5.4, 7.2, 9.6],
  beside: 6.0,           // the truck backs in beside the machine, parallel to its tracks: its centre line this far out on the cab side
                         // (the near side passes 1.5 m outside the counterweight's swing). 6.4 until the real bucket curl range came:
                         // at 6.4 the arm is so far out that the curled bucket hangs low and crosses the near wall 0.11 to 0.15 m
                         // clear; at 6.0 it is more upright: 0.36 m clear reaching out, 0.53 m swinging in (measured, whole outline)
  loadAhead: 1.0,        // where the operator wants the middle of the load area: this far ahead of the swing centre, tail toward the dig
  away: 15,              // s out of sight at the dump between leaving and coming back (a job's fleet sets the trip: js/fleet.js)
  slotGap: 14,           // m between waiting spots along the road when trucks queue (js/fleet.js)
  past: 6,               // with no stop honk the driver backs this far past that spot before he gives up and stops
  heapSlope: 1.0,        // the heap the loading rule builds to: this times the resting slope of loose dirt, rising from the side wall tops
  fullRoom: 0.3,         // loose m3 of room left in the best strip under which the box counts as heaped full
  hinge: [-5.245, 0.52], // box tip hinge in the rear frame (TR_BodyHinge; the model's own value replaces this)
  tipMax: 70 * D2R,      // box fully up (the model's rig range 0..70 deg)
  raiseS: 12, lowerS: 10, // hoist: about 12 s to raise a loaded box, 10 s to lower it (published figures)
  // the hoist's motion: the lever and pump take hoistRamp s to bring it up to speed, and over the last `cushion` of its
  // travel each way it slows (the cylinders' end cushions going up, the box settling onto its frame pads coming down) to
  // cushionMin of full speed; full speed is set so a whole stroke still takes raiseS or lowerS
  hoistRamp: 0.5, cushion: 6 * D2R, cushionMin: 0.3,
  // the frames on their springs (drawn only): pitch of the whole truck per m/s2 of speeding up or braking (nose down
  // braking) about a point pivotShare of the way from the front axle to the bogie; lean per m/s2 of turning, front and
  // rear unit; each at most its max, and the front frame never drops more than dipMax (m) toward a front tyre top (the
  // v6 model has 8 cm over the left tyre level, 6.5 cm loaded: so at most about 4 cm, leaving 2.5), the rear frame and box no
  // more than dipMaxR toward a bogie tyre (16 and 13
  // cm). halfF, halfR: how far out the frame over a tyre's outer edge is from the lean axis, in effect (measured on the v6
  // model, dev/audit_1dec/b23_sway_clearance2.mjs). A spring at hz, damped, so it rocks back once after a hard stop
  sway: { hz: 1.3, damp: 0.4, pitch: 0.22 * D2R, roll: 0.6 * D2R, rollR: 0.35 * D2R, maxPitch: 2 * D2R, maxRoll: 2 * D2R, maxRollR: 1.5 * D2R,
    pivotShare: 0.65, dipMax: 0.045, dipMaxR: 0.08, halfF: 1.35, halfR: 1.75 },
};

const line = (a, b, step = 0.5) => { const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); return Array.from({ length: n + 1 }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); };

// a path of straight runs and constant-radius turns, points every 0.5 m (world x, z). Headings as fwd(): 0 = +x, +left.
class Path {
  constructor(P, h) { this.P = P.slice(); this.h = h; this.p = [P.slice()]; }
  go(d) {
    const u = fwd(this.h), n = Math.max(1, Math.ceil(Math.abs(d) / 0.5)), P0 = this.P;
    for (let k = 1; k <= n; k++) this.p.push([P0[0] + u[0] * d * k / n, P0[1] + u[1] * d * k / n]);
    this.P = this.p[this.p.length - 1].slice(); return this;
  }
  toX(x) { return this.go((x - this.P[0]) / fwd(this.h)[0]); }   // straight on until this x
  toZ(z) { return this.go((z - this.P[1]) / fwd(this.h)[1]); }
  turn(h1, R) {   // turn onto heading h1 (left if it is larger) round a circle of radius R
    const sg = Math.sign(h1 - this.h), n0 = fwd(this.h + sg * Math.PI / 2), C = [this.P[0] + R * n0[0], this.P[1] + R * n0[1]];
    const m = Math.max(2, Math.ceil(R * Math.abs(h1 - this.h) / 0.5));
    for (let k = 1; k <= m; k++) { const nn = fwd(this.h + (h1 - this.h) * k / m + sg * Math.PI / 2); this.p.push([C[0] - R * nn[0], C[1] - R * nn[1]]); }
    this.P = this.p[this.p.length - 1].slice(); this.h = h1; return this;
  }
}
const N_ = Math.PI / 2;   // heading straight to -z (the haul-road side); 0 = +x; -N_ = +z; Math.PI = -x

export class Truck {
  static WAITS = 'The truck cannot move: your bucket is in its way.';
  constructor(ex, opt = {}) {
    this.ex = ex;
    this.p = Object.assign({}, TRUCK, opt.spec || {});
    this.ground = opt.ground || (() => 0);
    this.gamma = 0; this.gammaT = 0; this.v = 0; this.odo = 0; this.pitch = 0; this.rollF = 0; this.rollR = 0;
    this.legs = []; this.leg = 0; this.idx = 0; this.pending = null; this.timer = 0; this.steerT = 0;
    this.hauled = 0; this.loads = 0; this.bumps = 0; this.msg = ''; this.msgT = 0; this.visible = true; this.reversing = false;
    this.tip = 0; this.tipT = 0; this.hoistV = 0; this.dumpT = 0; this.topT = 0; this.dumpStart = 0; this.dumped = 0;
    this._rs = 12345;   // the truck's own repeatable random numbers (spill scatter), separate from the dirt's
    this.yardMode = false; this.yard = null; this.spot = null; this.yardLoads = 0; this.yardM3 = 0;
    this.setBed(opt.bed || defaultBed());
    this.reset();
  }
  // all positions relative to the excavator: f = metres ahead of it, l = metres to its left (the cab side, where it loads)
  at(f, l) {
    const E = this.E, h = this.H, u = fwd(h), n = fwd(h + Math.PI / 2);
    return [E[0] + u[0] * f + n[0] * l, E[1] + u[1] * f + n[1] * l];
  }
  reset() {
    this.E = [this.ex.pos[0], this.ex.pos[2]]; this.H = this.ex.heading * D2R;
    const w = this.waitAt();
    this.F = w; this.hf = this.H + Math.PI; this.gamma = this.gammaT = 0; this.v = 0;
    this.state = 'waiting'; this.visible = true; this.pending = null; this.legs = [];
    this.tip = this.tipT = 0; this.hoistV = 0; this.bed.setTilt(0, this.p.hinge[0]);
    if (this.yard) for (const sp of this.yard.spots) sp.used = false;
    this.spot = null; this.yardLoads = 0; this.yardM3 = 0;
    this.hauled = 0; this.loads = 0; this.bumps = 0; this.timer = 0; this.leg = 0; this.idx = 0; this.steerT = 0;
    this.msg = ''; this.msgT = 0; this.dumped = 0; this.crept = 0; this.creep = 0; this.dammed = 0; this.bump = 0;
    clearBed(this.bed);
    this.sit();
    this.ride = null;   // the frames start level on their springs
    this.acc = 0; this.vSet = 0; this.shiftT = 0; this.gear = 0;
  }
  // The truck loads BESIDE the machine, on its cab side, parallel to its tracks, tail toward the dig and cab toward the
  // machine's rear (so no bucket ever swings over the cab): from the waiting spot it swings across onto the loading line,
  // drives nose-first right past the machine, on until the whole truck is straight (backing an articulated truck bent at
  // the hinge jackknifes), then backs up alongside until it hears the horn.
  // The machine may have tracked since the last reset: the loading line runs beside where it is NOW (this.M, ahead and left
  // of the set-up), while the roads and the waiting spot stay put. The run in starts from where the truck really stands.
  legIn() {
    const p = this.p, m = this.relative([this.ex.pos[0], this.ex.pos[2]]), [, l0] = this.relative(this.F), R = 8;
    const L = m[1] + p.beside, D = l0 - L, sg = Math.sign(D) || 1, back = this.H + Math.PI;
    const th = Math.min(75 * D2R, Math.acos(clamp(1 - Math.abs(D) / (2 * R), -1, 1)));   // across in an S: one turn each way
    const P = new Path(this.F.slice(), back);
    if (Math.abs(D) > 0.3) P.turn(back + sg * th, R).go(Math.max(0, (Math.abs(D) - 2 * R * (1 - Math.cos(th))) / Math.sin(th))).turn(back, R);   // already on the line (called in again): straight on
    const fS = this.relative(P.P)[0], stopF = this.spotRear(m) - p.Lf - p.Lr;        // where the front axle stands when loading
    const pullF = Math.min(stopF - 10, fS - 12);                                     // pull this far past before backing
    P.go(fS - pullF);
    this.M = m; this.lineL = L; this.pullF = pullF;
    return { pts: P.p, dir: 1, stop: true, speed: () => this.p.vFwd };
  }
  // the rear bogie's place along the machine's set-up heading when the load area sits where the operator wants it
  spotRear(m = this.M || [0, 0]) { return m[0] + this.p.loadAhead + this.loadMid() + this.p.Lr; }
  loadMid() { const sh = this.shape || (this.shape = this.boxShape()); return (sh.x0 + sh.x1) / 2; }   // middle of the load area, rear frame
  // how far the truck still has to back before its load area is where the operator wants it (m, measured along the truck);
  // negative: it has backed past that spot
  spotGap() {
    const u = fwd(this.hf - this.gamma), c = this.toWorld(this.loadMid(), 0, 0);
    return this.p.loadAhead + (c[0] - this.ex.pos[0]) * u[0] + (c[2] - this.ex.pos[2]) * u[1];
  }
  // share of the load area's strips the operator's arm reaches from where the machine stands now (the operator tells the
  // truck how far he reaches: canReach; nobody has: 1)
  reachShare() {
    if (!this.canReach) return 1;
    const g = this.bed, sh = this.shape || (this.shape = this.boxShape()); let n = 0, k = 0;
    for (let x = sh.x1 - 0.5; x >= sh.x0 + 0.5 - 1e-6; x -= 0.2) { n++; if (this.canReach(this.boxToWorld(x, this.bedSpec.wallTop, sh.col[Math.round((x - g.x0) / g.dx)]?.zm ?? 0))) k++; }
    return n ? k / n : 1;
  }
  // is the truck standing where it can be loaded: the whole load area in the arm's reach (no operator known: within 1.5 m of the spot)
  inPlace() { return this.canReach ? this.reachShare() >= 1 : Math.abs(this.spotGap()) <= 1.5; }
  // what a honk does to an empty truck standing at the machine: 'ok' = in place, nothing; 'back' = stopped short on its
  // line and straight: back up some more; 'again' = anything else (backed past, the machine moved, knocked crooked): pull
  // ahead and back in again beside the machine
  placeMove() {
    if (this.inPlace()) return 'ok';
    const c = this.toWorld(this.loadMid(), 0, 0), m = this.relative([this.ex.pos[0], this.ex.pos[2]]), side = this.relative([c[0], c[2]])[1] - m[1] - this.p.beside;
    const a = this.hf - this.gamma - this.H - Math.PI, skew = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    return this.spotGap() > 0.5 && Math.abs(side) < 1 && skew < 10 * D2R ? 'back' : 'again';
  }
  placeSays() { const k = this.placeMove(); return k === 'ok' ? 'Truck stopped: load it' : k === 'back' ? 'Truck stopped short: honk and it backs up some more' : `${this.spotGap() < -0.5 ? 'Truck stopped past you' : 'The truck is out of reach'}: honk and it comes in again`; }
  // straight back from where the rear bogie stands (a) for d metres. The driver keeps coming until he hears the horn; with
  // no horn he backs right past the machine and gives up at the end of this line.
  legBack(a, d) {
    let u = fwd(this.hf - this.gamma);   // given a start: straight back the way the truck stands
    if (!a) { const L = this.p.Lf + this.p.Lr; a = this.at(this.pullF + L, this.lineL); d = this.spotRear() + this.p.past - this.pullF - L; u = fwd(this.H + Math.PI); }   // the planned back-in: along the loading line
    const b = [a[0] - u[0] * d, a[1] - u[1] * d];
    return { pts: line(a, b), dir: -1, stop: true, speed: () => (this.spotGap() < 6 ? this.p.vCreep : this.p.vRev) };
  }
  // loaded, nose toward the machine's rear: swing away from the machine and round onto the haul road out (38 m out on the
  // cab side). Returns the Path so the yard trip can carry on from it.
  pathOut() {
    const R = 8, h = this.hf, [, l0] = this.relative(this.F), a = 0.75 * Math.PI;
    // right until it points back past the machine's front and away, a straight run, then right again onto the road
    const run = Math.max(0, (38 - l0 - 2 * R) / Math.sin(a));   // the two turns together carry it 2R sideways
    const P = new Path(this.F.slice(), h).go(2).turn(h - a, R).go(run).turn(h - Math.PI, R);
    P.h = Math.atan2(Math.sin(P.h), Math.cos(P.h));   // the heading counts turns (-180 or +180 for the same way): the next turn is to a fixed heading
    return P;
  }
  legOut() {
    const P = this.pathOut(); P.go(Math.max(1, 125 - this.relative(P.P)[0]));
    return { pts: P.p, dir: 1, stop: false, speed: () => (this.relative(this.F)[0] > 18 ? this.p.vHaul : this.p.vFwd) };
  }
  // where it waits to be called in: on the road 20 m out, more trucks in a line behind (slot 0, 1, 2: js/fleet.js)
  waitAt() { return this.at(20 + this.p.slotGap * (this.slot || 0), 20); }
  // in a fleet's line: up one waiting spot along the road (the truck ahead was called in), nose first as it stands
  moveUp() {
    this.slot = Math.max(0, (this.slot || 0) - 1);
    if (this.state === 'returning' || this.state === 'waiting') { this.legs = [{ pts: line(this.F.slice(), this.waitAt()), dir: 1, stop: true, speed: () => this.p.vFwd }]; this.leg = 0; this.idx = 0; this.state = 'returning'; }
  }
  legReturn() {
    return { pts: line(this.at(125, 20), this.waitAt()), dir: 1, stop: true, speed: () => (this.relative(this.F)[0] > 32 ? this.p.vHaul : this.p.vFwd) };
  }
  // ------------------------------------------------------------------ dump yard trips (world coordinates; the excavator faces +x)
  // yard: { spots: [{x, z}] tail lip positions in fill order, R: turn radius, exitZ: road beyond the yard, loopX: road past its far end }
  setYard(y) { this.yard = y; for (const sp of y.spots) sp.used = false; }
  nextSpot() { return this.yard ? this.yard.spots.find((sp) => !sp.used) || null : null; }
  spotsLeft() { return this.yard ? this.yard.spots.filter((sp) => !sp.used).length : 0; }
  tailBehindAxle() { return -this.p.tail - this.p.Lr; }   // the tail lip is this far behind the middle of the rear bogie
  // loaded: round onto the haul road, along it past the spot, left so the nose points away from the yard
  legToYard(sp) {
    const R = this.yard.R, P = this.pathOut();
    if (P.P[0] < sp.x - R - 0.5) P.toX(sp.x - R);
    P.turn(N_, R).go(10);   // pull well past so it is dead straight before backing (reversing an articulated truck bent at the hinge jackknifes)
    this.yardStop = P.P;
    return { pts: P.p, dir: 1, stop: true, speed: () => this.p.vFwd };
  }
  // then straight back into the spot (the rear bogie follows the line), slowing for the last few metres
  legBackIn(sp) {
    const L = this.p.Lf + this.p.Lr, a = [sp.x, this.yardStop[1] + L], b = [sp.x, sp.z - this.tailBehindAxle()];
    return { pts: line(a, b), dir: -1, stop: true, speed: () => { const r = this.rearAxle(); return Math.hypot(r[0] - b[0], r[1] - b[1]) < 4 ? this.p.vCreep : this.p.vRev; } };
  }
  // empty: out of the yard, round its far end and back along the near road to the waiting spot
  legFromYard() {
    const Y = this.yard, R = Y.R, W = this.at(20, 20);
    const P = new Path(this.F, N_).toZ(Y.exitZ + R).turn(0, R).toX(Y.loopX - R).turn(-N_, R).toZ(W[1] - R).turn(-Math.PI, R).toX(W[0]);
    return { pts: P.p, dir: 1, stop: true, speed: () => this.p.vFwd };
  }
  // what is in the way, for the excavator side: the truck's two units on the ground as rectangles (O: where its frame starts,
  // h: its heading, x0..x1 along it, hw: half width): the front unit (engine and cab, the hood reaching 2.76 m ahead of the front
  // axle, back to the hinge) and the rear unit with the box (hinge back to the tail). hits(x, z, r): does a circle of
  // radius r at (x, z) touch either (a track corner, the counterweight, the bucket)? Never while it is off down the road.
  footprint() {
    return [{ O: this.F, h: this.hf, x0: -this.p.Lf - 0.2, x1: 2.8, hw: this.p.half },{ O: this.hinge(), h: this.hf - this.gamma, x0: this.p.tail, x1: -0.3, hw: this.p.half }];
  }
  hits(x, z, r = 0) {
    if (!this.visible) return false;
    for (const b of this.footprint()) {
      const c = Math.cos(b.h), s = Math.sin(b.h), dx = x - b.O[0], dz = z - b.O[1], lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.hypot(lx - clamp(lx, b.x0, b.x1), lz - clamp(lz, -b.hw, b.hw)) <= r) return true;
    }
    return false;
  }
  relative(P) {   // world (x, z) -> (ahead, left) of the excavator's set-up
    const u = fwd(this.H), n = fwd(this.H + Math.PI / 2), d = [P[0] - this.E[0], P[1] - this.E[1]];
    return [d[0] * u[0] + d[1] * u[1], d[0] * n[0] + d[1] * n[1]];
  }

  // ------------------------------------------------------------------ the box and its dirt
  setBed(b) {
    this.bedSpec = b;
    const g = new DirtGrid({ nx: b.nx, nz: b.nz, dx: b.dx, cx: b.cx, cz: b.cz });
    g.rigid = true; g.solid = new Uint8Array(g.n);
    let sx = 0, sz = 0, sn = 0;
    for (let cz = 0; cz < g.nz; cz++) for (let cx = 0; cx < g.nx; cx++) {
      const i = g.idx(cx, cz), f = b.floor(g.wx(cx), g.wz(cz));
      if (f === null) { g.solid[i] = 1; g.bank[i] = b.wallTopAt ? b.wallTopAt(g.wx(cx)) : b.wallTop; } else { g.bank[i] = f; sx += g.wx(cx); sz += g.wz(cz); sn++; }
      g.orig[i] = g.bank[i];
    }
    // rim: side and front walls hold dirt up to the wall top; the open tail only up to its lip
    this.rim = [];
    for (let cz = 0; cz < g.nz; cz++) for (let cx = 0; cx < g.nx; cx++) {
      const i = g.idx(cx, cz); if (g.solid[i]) continue;
      let rim = Infinity, out = null;
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = cx + ox, z = cz + oz;
        if (g.inside(x, z) && !g.solid[g.idx(x, z)]) continue;
        // open tail: only its lip; front: the raised headboard; sides: the wall top (it drops toward the tail chute)
        const r = ox === -1 && !g.inside(x, z) ? g.bank[i] + 0.04 : ox === 1 ? (b.headTop ?? b.wallTop + 0.35) : b.wallTopAt ? b.wallTopAt(g.wx(cx)) : b.wallTop;
        if (r < rim) { rim = r; out = [ox, oz]; }
      }
      if (out) this.rim.push([i, rim, out[0], out[1]]);
    }
    this.bed = g; this.shape = null;
    this.bedCenter = [sx / sn, sz / sn];
    this.p.tail = b.tail ?? this.p.tail;
  }
  hinge(st = this) { const u = fwd(st.hf); return [st.F[0] - u[0] * this.p.Lf, st.F[1] - u[1] * this.p.Lf]; }
  rearAxle(st = this) { const H = this.hinge(st), u = fwd(st.hf - st.gamma); return [H[0] - u[0] * this.p.Lr, H[1] - u[1] * this.p.Lr]; }
  toLocal(px, py, pz) {   // world -> rear frame (hinge at the origin, x forward along the rear frame)
    if (this.pitch || this.rollF || this.rollR) { const { M, T } = this.frame(), dx = px - T[0], dy = py - T[1], dz = pz - T[2]; return [M[0] * dx + M[3] * dy + M[6] * dz, M[1] * dx + M[4] * dy + M[7] * dz, M[2] * dx + M[5] * dy + M[8] * dz]; }
    const H = this.hinge(), h = this.hf - this.gamma, c = Math.cos(h), s = Math.sin(h), dx = px - H[0], dz = pz - H[1];
    return [dx * c - dz * s, py - this.y - this.p.pivotY, dx * s + dz * c];
  }
  toWorld(lx, ly, lz) {
    if (this.pitch || this.rollF || this.rollR) { const { M, T } = this.frame(); return [T[0] + M[0] * lx + M[1] * ly + M[2] * lz, T[1] + M[3] * lx + M[4] * ly + M[5] * lz, T[2] + M[6] * lx + M[7] * ly + M[8] * lz]; }
    const H = this.hinge(), h = this.hf - this.gamma, c = Math.cos(h), s = Math.sin(h);
    return [H[0] + lx * c + lz * s, this.y + this.p.pivotY + ly, H[1] - lx * s + lz * c];
  }
  // the rear frame in the world when the truck leans: world = T + M * local (M row by row). The front unit stands on its
  // front axle at (F, y), turned by its heading, pitched nose-up by `pitch` and rolled by `rollF` (+ = its right side, +z,
  // down); the rear frame hangs on the hinge, folded by gamma and rolled `rollR - rollF` more about its own length (the
  // hitch lets the two units twist, not pitch, against each other). Kept for the pose it was worked out for.
  frame() {
    const f = this._fr || (this._fr = { k: new Float64Array(8).fill(NaN), M: new Float64Array(9), T: new Float64Array(3) }), k = f.k;
    if (k[0] === this.F[0] && k[1] === this.F[1] && k[2] === this.y && k[3] === this.hf && k[4] === this.gamma && k[5] === this.pitch && k[6] === this.rollF && k[7] === this.rollR) return f;
    k[0] = this.F[0]; k[1] = this.F[1]; k[2] = this.y; k[3] = this.hf; k[4] = this.gamma; k[5] = this.pitch; k[6] = this.rollF; k[7] = this.rollR;
    const R0 = mul3(mul3(rotY(this.hf), rotZ(this.pitch)), rotX(this.rollF)), M = mul3(R0, mul3(rotY(-this.gamma), rotX(this.rollR - this.rollF)));
    const hx = -this.p.Lf, hy = this.p.pivotY;
    f.T[0] = this.F[0] + R0[0] * hx + R0[1] * hy; f.T[1] = this.y + R0[3] * hx + R0[4] * hy; f.T[2] = this.F[1] + R0[6] * hx + R0[7] * hy;
    f.M.set(M);
    return f;
  }
  // the wheels: front ones in the front unit's frame (x from the front axle), rear ones in the rear frame (from the hinge);
  // z + = the right side. From the model when measured (spec.wheels), else the v2 layout
  wheelList() {
    if (this._wl && this._wlp === this.p) return this._wl;
    let W = this.p.wheels;
    if (!W) { const t = 1.0, b = 0.85, r = this.p.Lr; W = [[0, -t, 0], [0, t, 0], [-r - b, -t, 1], [-r + b, -t, 1], [-r - b, t, 1], [-r + b, t, 1]].map(([x, z, rear]) => ({ x, z, rear: !!rear, r: 0.8 })); }
    this._wl = W; this._wlp = this.p; return W;
  }
  // rest the truck on the ground under its tyres: each tyre is a circle on the ground along its path (so it rides over a
  // trench narrower than its tread and drops into a rut or hole as wide as it), sampled across its width; the front unit
  // stands on the middle of its two tyres, each side of the rear on the middle of its two (the bogie beams rock). From
  // those: the height at the front axle, the pitch from the front axle to the bogie, and each unit's roll
  sit() {
    const W = this.wheelList(), u = fwd(this.hf), ur = fwd(this.hf - this.gamma), H = this.hinge();
    const S = [0, 0, 0, 0], Z = [0, 0, 0, 0], N = [0, 0, 0, 0];   // front left, front right, rear left, rear right
    for (const w of W) {
      const U = w.rear ? ur : u, O = w.rear ? H : this.F, r = w.r || 0.8;
      const px = O[0] + w.x * U[0] - w.z * U[1], pz = O[1] + w.x * U[1] + w.z * U[0];
      let best = -1e9;
      for (let d = -0.5; d <= 0.5001; d += 0.125) for (const c of [-0.25, 0, 0.25]) {
        const g = this.ground(px + d * U[0] - c * U[1], pz + d * U[1] + c * U[0]) - (r - Math.sqrt(Math.max(0, r * r - d * d)));
        if (g > best) best = g;
      }
      const j = (w.rear ? 2 : 0) + (w.z > 0 ? 1 : 0); S[j] += best; Z[j] += w.z; N[j]++;
    }
    for (let j = 0; j < 4; j++) if (N[j]) { S[j] /= N[j]; Z[j] /= N[j]; }
    const yF = (S[0] + S[1]) / 2, yR = (S[2] + S[3]) / 2, L = this.p.Lf + this.p.Lr * Math.cos(this.gamma);
    const asin = (v) => Math.asin(clamp(v, -0.3, 0.3));
    this.y = yF;
    this.pitch = asin((yF - yR) / L);
    this.rollF = Z[1] > Z[0] ? asin((S[0] - S[1]) / (Z[1] - Z[0])) : 0;
    this.rollR = Z[3] > Z[2] ? asin((S[2] - S[3]) / (Z[3] - Z[2])) : 0;
  }
  // the box tips about its hinge at the back of the frame: box frame = the rear frame with the box down
  boxToRear(bx, by) { const [hx, hy] = this.p.hinge, c = Math.cos(this.tip), s = Math.sin(this.tip), dx = bx - hx, dy = by - hy; return [hx + dx * c - dy * s, hy + dx * s + dy * c]; }
  rearToBox(rx, ry) { const [hx, hy] = this.p.hinge, c = Math.cos(this.tip), s = Math.sin(this.tip), dx = rx - hx, dy = ry - hy; return [hx + dx * c + dy * s, hy - dx * s + dy * c]; }
  toBox(px, py, pz) { const [lx, ly, lz] = this.toLocal(px, py, pz), [bx, by] = this.rearToBox(lx, ly); return [bx, by, lz]; }
  boxToWorld(bx, by, bz) { const [lx, ly] = this.boxToRear(bx, by); return this.toWorld(lx, ly, bz); }
  loadLoose() { let v = 0; const g = this.bed; for (let i = 0; i < g.n; i++) v += g.loose[i]; return v * g.A + (TRUCKHOOK.boxLoad ? TRUCKHOOK.boxLoad(this) : 0); }
  loadKg() { return this.loadLoose() * SOIL.bankDensity / SOIL.swell; }
  // the box's dirt as the bucket works it (bucketStep's extra grids): only with the box down (tipped, the load is on its way out)
  // (M: the box's turn in the world when the truck leans on its tyres, so the bucket is seen turned as the box sees it)
  bucketGrids() { return this.visible && this.tip < 0.01 ? [{ grid: this.bed, toLocal: (x, y, z) => this.toBox(x, y, z), yaw: this.hf - this.gamma, M: this.pitch || this.rollF || this.rollR ? this.frame().M : null }] : null; }
  boxCenterWorld() { return this.boxToWorld(this.bedCenter[0], 0, this.bedCenter[1]); }
  boxDistance() { const c = this.boxCenterWorld(); return Math.hypot(c[0] - this.ex.pos[0], c[2] - this.ex.pos[2]); }
  // the driver's reaction, the brakes coming on (half the build-up time at full speed), full braking, the eased last bit
  // how far it goes if told to stop now: the driver's reaction (still speeding up if it was: a honk while it pulls away),
  // easing off the push, the brakes coming on, braking, and easing into the stop
  stopDistance() {
    const v = Math.abs(this.v), p = this.p, a = Math.max(0, this.acc * (Math.sign(this.v) || 0));
    const tr = p.reaction, v1 = v + a * tr, tl = a / p.letGo, v2 = v1 + a * tl / 2;
    return v * tr + a * tr * tr / 2 + (v1 + v2) / 2 * tl + v2 * (p.brake / p.jerkBrake) / 2 + v2 * v2 / (2 * p.brake) + 0.5 * p.brake / (p.ease * p.ease);
  }
  // where a good operator drops the next bucket: the strip across the box with the most room left under the heap a load
  // can stand at (the side wall tops, rising at the resting angle of loose dirt toward the middle), front first, and never
  // on the tail chute where the floor sweeps up and the side tops drop: the heap is kept off it so the load stays on.
  // ok(W): can the arm get there (the operator's own test); strips it cannot reach are never offered.
  // Sets this.room (loose m3 that still fits under that heap in the chosen strip). Returns the spot in the world, or null
  // when no strip can be reached at all.
  lowSpot(ok) {
    const g = this.bed, sh = this.shape || (this.shape = this.boxShape()), half = 0.5;   // a bucket drops about a metre-wide strip
    let best = null, bs = -1e9;
    this.room = 0;
    for (let x = sh.x1 - half; x >= sh.x0 + half - 1e-6; x -= 0.2) {
      if (ok && !ok(this.boxToWorld(x, this.bedSpec.wallTop, sh.col[Math.round((x - g.x0) / g.dx)]?.zm ?? 0))) continue;
      let room = 0;
      for (let cx = Math.max(0, Math.round((x - half - g.x0) / g.dx)); cx <= Math.min(g.nx - 1, Math.round((x + half - g.x0) / g.dx)); cx++) {
        const c = sh.col[cx]; if (!c) continue;
        for (let cz = 0; cz < g.nz; cz++) {
          const i = g.idx(cx, cz); if (g.solid[i]) continue;
          room += Math.max(0, c.top + Math.max(0, c.hw - Math.abs(g.wz(cz) - c.zm)) * sh.tan - g.bank[i] - g.loose[i]);
        }
      }
      room *= g.A;
      const s = room * (1 + 0.15 * (x - sh.x0) / Math.max(0.1, sh.x1 - sh.x0));   // a little keener on the front
      if (s > bs) { bs = s; best = x; this.room = room; }
    }
    this.lowX = best;
    if (best === null) return null;
    return this.boxToWorld(best, this.bedSpec.wallTop, sh.col[Math.round((best - g.x0) / g.dx)]?.zm ?? 0);
  }
  // the box's shape for loading: per cross column its inside half width, middle and side wall top; where the load may go
  // (x0: just in front of where the floor starts sweeping up into the tail chute, x1: the headboard)
  boxShape() {
    const g = this.bed, b = this.bedSpec, col = [];
    let fmin = Infinity;
    for (let i = 0; i < g.n; i++) if (!g.solid[i]) fmin = Math.min(fmin, g.bank[i]);
    let x0 = null, x1 = -Infinity;
    for (let cx = 0; cx < g.nx; cx++) {
      let z0 = Infinity, z1 = -Infinity, f = Infinity;
      for (let cz = 0; cz < g.nz; cz++) { const i = g.idx(cx, cz); if (g.solid[i]) continue; z0 = Math.min(z0, g.wz(cz)); z1 = Math.max(z1, g.wz(cz)); f = Math.min(f, g.bank[i]); }
      if (z1 < z0) continue;
      const x = g.wx(cx);
      col[cx] = { hw: (z1 - z0) / 2 + g.dx / 2, zm: (z0 + z1) / 2, top: b.wallTopAt ? b.wallTopAt(x) : b.wallTop };
      if (x0 === null && f <= fmin + 0.05) x0 = x;
      x1 = x;
    }
    return { col, x0: x0 ?? g.wx(0), x1, tan: Math.tan(SOIL.looseDeg * D2R) * this.p.heapSlope };
  }

  // heaped full: nowhere left along the box (that the arm can reach, when ok is given) where another bucket fits under the
  // heap without most of it running over the sides (the strip measured is narrower than where a bucket's dirt spreads, so
  // well under a bucket of room still takes most of a bucket)
  isFull(m3 = this.p.fullRoom, ok) { this.lowSpot(ok); return this.room < m3; }

  // ------------------------------------------------------------------ horn
  honk() {
    if (this.pending) return false;
    if (!['waiting', 'backing', 'loading'].includes(this.state)) return false;
    this.pending = { t: this.p.reaction, from: this.state };
    return true;
  }
  say(m, t = 5) { this.msg = m; this.msgT = t; }
  // The excavator's bucket, arm or boom is where this step's move would put the truck (js/collide.js stepTruck found steel
  // on steel): the move is taken back (was: front axle x and z, heading, fold, height, distance driven, as before the step).
  // Backing in or coming round, the driver cannot see it: BANG, and he stops there, as when he backs into the machine.
  // Any other time he sees it and waits: no load counted, no dump spot used, the same state; he carries on when it is clear.
  held(was) {
    this.F[0] = was[0]; this.F[1] = was[1]; this.hf = was[2]; this.gamma = was[3]; this.y = was[4]; this.odo = was[5]; this.v = 0; this.reversing = false;
    if (was.length > 8) { this.pitch = was[6]; this.rollF = was[7]; this.rollR = was[8]; this.tiltBed(); }   // (the box's dirt as the lean put back)
    if (['coming', 'backing', 'stopping'].includes(this.state)) {
      this.say(`BANG: the truck ${this.state === 'coming' ? 'drove' : 'backed'} into your bucket. Lift it clear and honk.`, 6);
      this.state = 'loading'; this.bumps++; this.pending = null; this.bump = 1;
    } else if (this.state !== 'loading' && this.state !== 'parked' && !(this.msgT > 0 && this.msg === Truck.WAITS)) this.say(Truck.WAITS, 3);   // at once, over whatever it was saying
  }
  rnd() { let t = (this._rs = (this._rs + 0x6D2B79F5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

  // ------------------------------------------------------------------ dumping (end-dump: box up, dirt runs out the open tail)
  // creepMax: how far the driver may pull ahead with the box up when the pile behind dams the tail (m)
  dump(creepMax = 6) {
    if (Math.abs(this.v) > 0.05 || ['tipping', 'lowering', 'coming', 'backing', 'leaving', 'returning', 'away'].includes(this.state)) return false;
    this.state = 'tipping'; this.tipT = this.p.tipMax; this.dumpT = 0; this.topT = 0; this.dumpStart = this.loadLoose();
    this.crept = 0; this.creepMax = creepMax; this.creep = 0; this.dammed = 0;
    // s (the part of a cell slid since the last whole-cell step) and n (cells moved) carry on from the last dump: the
    // drawing reads both, and starting them at 0 made the load jump and its clods re-pattern as the box started up
    const o = this.mass;
    this.mass = { on: false, v: 0, s: o ? o.s : 0, n: o ? o.n : 0 };
    return true;
  }
  // the box's dirt slides with the box: tipped, and the truck's lean along it (to 0.001 rad: a jiggle wakes the whole box)
  lean() { return this.pitch || this.rollF || this.rollR ? Math.round(Math.asin(clamp(this.frame().M[3], -1, 1)) * 1000) / 1000 : 0; }
  // (tipping with TIPMASS on: the load holds together in the box, so the box's own dirt sees only the truck's lean;
  // massSlide() moves it out)
  // (and while the box comes back down after a mass tip: what is left stays in as carry-back, not run out grain by grain)
  massing() { return TIPMASS.on && !!this.mass && (this.state === 'tipping' || (this.state === 'lowering' && this.mass.on)); }
  tiltBed() {
    const lean = this.lean();
    this.bed.setTilt(Math.tan((this.massing() ? 0 : this.tip) + lean), this.p.hinge[0]);
  }
  // the load breaks loose once the box passes TIPMASS.brk and slides toward the tail as one body (gravity along the
  // floor less its friction); every grid cell it travels, the whole load moves one cell tailward and the column at the
  // lip leaves as lumps. The pile behind up to the lip dams it (the truck then creeps ahead, as before).
  massSlide(dt, clods) {
    const m = this.mass, g = this.bed, th = this.tip + this.lean();
    this.dammed = 0;
    if (!m.on && th >= TIPMASS.brk) { m.on = true; m.grains = !!(TRUCKHOOK.letGo && TRUCKHOOK.letGo(this)); }
    if (!m.on || !clods) return;
    // as grains: they slide out on their own; the driver creeps 3 m ahead once the box is past 45 deg (as in the lab)
    if (m.grains) { this.dammed = 0; this.creep = this.state === 'tipping' && this.tip > 45 * D2R && this.crept < 3 ? 0.6 : 0; return; }
    const lip = this.lipCells(), zm = g.nz >> 1, im = g.idx(lip[zm], zm), w = this.boxToWorld(g.wx(lip[zm]) - 0.1, g.bank[im] + 0.02, g.wz(zm));
    // the pile behind reaching the lip does not stop it (what comes out rolls down the pile's face and spreads it, as in
    // the real clip); only a pile well up over the lip dams it, and then the truck creeps ahead to free it
    if (this.ground(w[0], w[2]) > w[1] + 0.25) { this.dammed = 1; m.v = 0; if (this.state === 'tipping' && this.crept < this.creepMax) this.creep = 0.5; return; }
    m.v = clamp(m.v + 9.81 * (Math.sin(th) - TIPMASS.mu * Math.cos(th)) * dt, 0, TIPMASS.vmax);
    if (TIPMASS.pull > 0) this.creep = m.v > 0.2 && this.loadLoose() > 0.03 * this.dumpStart && this.crept < this.creepMax ? TIPMASS.pull : 0;
    // at full raise with dirt still in: drive ahead a few metres so the rest slides out (gravel haulers' guide; HSE: only
    // a few metres, never to shake a stuck load loose)
    else if (this.topT > 0.5 && this.loadLoose() > 0.03 * this.dumpStart && this.crept < 3) this.creep = Math.max(this.creep, 0.6);
    m.s += m.v * dt;
    // (held, not zeroed, when it can't step: the drawing slides by m.s, so a reset would jump the load back a cell)
    while (m.s >= g.dx) { if (!this.shiftOut(clods)) { m.s = 0.999 * g.dx; break; } m.s -= g.dx; }
  }
  // per row of the box grid, the cell at the open tail (the first inside the box from the tail end; the grid's tail
  // columns may be all wall); a row whose first cell is well forward of the tail has no way out there (-1)
  lipCells() {
    const g = this.bed;
    if (g._lip) return g._lip;
    const lip = new Int32Array(g.nz).fill(-1);
    for (let z = 0; z < g.nz; z++) for (let x = 0; x < g.nx; x++) if (!g.solid[g.idx(x, z)]) { lip[z] = x; break; }
    const m = Math.min(...Array.from(lip).filter((x) => x >= 0));
    for (let z = 0; z < g.nz; z++) if (lip[z] > m + 4) lip[z] = -1;
    if (lip[g.nz >> 1] < 0) lip[g.nz >> 1] = m;
    return (g._lip = lip);
  }
  // move the box's loose dirt one cell toward the tail; the column at the lip leaves as lumps TIPMASS.rows cells across
  shiftOut(clods) {
    const g = this.bed, nx = g.nx, nz = g.nz, L = g.loose, T = g.ltop, S = g.lsand, sol = g.solid, r = () => this.rnd(), lip = this.lipCells();
    if (clods.n + 8 * nz > clods.max) return false;   // no room for the lumps this step: wait
    const u = fwd(this.hf), a = this.boxToWorld(0, 0, 0), b = this.boxToWorld(-1, 0, 0), v = this.mass.v;
    const faceK = Math.tan(Math.max(6 * D2R, TIPMASS.face * D2R - this.tip - this.lean()));
    this.mass.n++;   // cells the load has moved since it let go
    let x0 = 0;
    const R0 = TIPMASS.rows[0], RN = TIPMASS.rows[1] - R0 + 1;
    let acc = 0, accT = 0, accS = 0, accY = 0, accZ = 0, rows = 0, want = R0 + ((r() * RN) | 0);
    // a lump is the lip's column: it leaves as a stack of small pieces up its whole height, one every TIPMASS.piece
    // metres (the real curtain: crumbs and small clods the full height of the load, not one block from its middle)
    const flush = () => {
      if (acc > 0) {
        const lzc = accZ / rows, yb = accY / rows, hc = Math.min(acc / rows, 1.2), np = Math.max(1, Math.round(hc / TIPMASS.piece));
        for (let q = 0; q < np; q++) {
          const lz = lzc + (r() - 0.5) * g.dx, ly = yb + (q + 0.25 + 0.5 * r()) * hc / np, p = this.boxToWorld(x0 / rows - 0.12, ly, lz), o = v * (0.85 + 0.3 * r());
          clods.spawn(p[0], p[1], p[2], (b[0] - a[0]) * o + u[0] * this.v + (r() - 0.5) * 0.15, (b[1] - a[1]) * o + 0.1 * r(),
            (b[2] - a[2]) * o + u[1] * this.v + (r() - 0.5) * 0.15, acc * g.A / np, accT * g.A / np, accS * g.A / np);
        }
      }
      acc = accT = accS = accY = accZ = 0; x0 = 0; rows = 0; want = R0 + ((r() * RN) | 0);
    };
    for (let z = 0; z < nz; z++) {
      if (lip[z] < 0) { flush(); continue; }
      const i0 = z * nx + lip[z];
      // the leading face: cells near the lip hold no more than TIPMASS.face allows; the rest breaks off with the lip's
      // own dirt, in the same lump
      let fe = 0, fT = 0, fS = 0;
      for (let k = 1; lip[z] + k < nx; k++) {
        // the face's rise per metre back along the floor for TIPMASS.face in the world; each bit of dirt keeps its own
        // roughness (hashed on where it sat in the box at the start, so the break does not flicker as it moves)
        const n0 = this.mass.n + lip[z] + k, hz = Math.imul(n0 * 73856093 ^ z * 19349663, 0x27d4eb2d) >>> 0;
        const i = i0 + k, cap = 0.05 + k * g.dx * faceK + 0.18 * ((hz >>> 8) / 16777216), e = L[i] - cap;
        if (cap > 3) break;
        if (sol[i] || !(e > 0.02)) continue;
        const f = T[i] / L[i], fs = S[i] / L[i];
        fe += e; fT += e * f; fS += e * fs; L[i] -= e; T[i] -= e * f; S[i] -= e * fs;
      }
      if (L[i0] + fe > 0) {
        const h = L[i0] + fe;
        acc += h; accT += T[i0] + fT; accS += S[i0] + fS; accY += g.bank[i0]; accZ += g.wz(z); x0 += g.wx(lip[z]); rows++;
        L[i0] = 0; T[i0] = 0; S[i0] = 0;
        if (rows >= want) flush();
      } else flush();   // a gap in the lip: the lump ends there
      let open = true;   // the cell behind is empty and may take the next one's dirt
      for (let x = lip[z]; x < nx - 1; x++) {
        const i = z * nx + x, j = i + 1;
        if (sol[j]) { open = false; continue; }
        if (open) { L[i] = L[j]; T[i] = T[j]; S[i] = S[j]; L[j] = 0; T[j] = 0; S[j] = 0; }
        else open = L[j] <= 0;
      }
    }
    flush();
    g.lmv.fill(0); g.touch(0, 0); g.touch(nx - 1, nz - 1); g.wakeCells(0, 0, nx - 1, nz - 1);
    return true;
  }
  hoist(dt) {
    const p = this.p, to = this.tipT - this.tip, left = Math.abs(to), dir = Math.sign(to);
    const ramp = p.hoistRamp ?? 0.5, c = p.cushion ?? 6 * D2R, k = p.cushionMin ?? 0.3;
    // full speed: a whole stroke = half the ramp + the run + the cushion's extra (c ln(1/k) at full speed's worth)
    const V = (p.tipMax + c * Math.log(1 / k)) / Math.max(0.5, (dir < 0 ? p.lowerS : p.raiseS) - ramp / 2);
    const want = dir * V * Math.max(k, Math.min(1, left / c));
    this.hoistV = (this.hoistV || 0) + clamp(want - (this.hoistV || 0), -V / ramp * dt, V / ramp * dt);
    const step = this.hoistV * dt;
    if (dir === 0 || step * dir >= left) { this.tip = this.tipT; this.hoistV = 0; }   // there: it stops on its stop
    else this.tip = clamp(this.tip + step, 0, p.tipMax);   // turned round right at a stop, it still never passes it
    this.tiltBed();
    if (this.state === 'tipping') {
      this.dumpT += dt;
      if (this.tip >= this.p.tipMax - 1e-4) this.topT += dt;
      // hold it up until it has run out (a little sticky clay always stays: carry-back), at least a few seconds at the top
      const left = this.loadLoose();
      // the pile behind is up to the tail lip and the box still has dirt: pull ahead slowly so it can keep running out
      this.creep = this.tip > 40 * D2R && this.dammed > 0 && left > 0.03 * this.dumpStart && this.crept < this.creepMax ? 0.5 : 0;
      this.crept += Math.max(0, this.v) * dt;
      if (this.topT > 3 && (left < 0.02 * this.dumpStart + 0.05 || this.topT > 25)) {
        this.tipT = 0; this.state = 'lowering'; this.dumped = this.dumpStart - left;
      }
    } else if (this.state === 'lowering' && this.tip <= 1e-6) {
      this.tip = 0; this.state = 'dumped'; this.timer = 1.0;
      this.dumped = this.dumpStart - this.loadLoose();   // dirt keeps running out while the box comes down: that counts too
      if (this.spot) this.yardLoads++;
      this.say(`Truck dumped ${(this.dumped * SOIL.bankDensity / SOIL.swell / 1000).toFixed(1)} t`, 4);
    }
  }

  // ------------------------------------------------------------------ the frames on their springs (drawn only)
  // The physics pose stays on the tyres (sit()); this is how the frames move on their suspension, for the drawing: the
  // front unit pitches about the hinge on its front axle's springs (nose down when braking, up when pulling away) and
  // leans out in turns; the rear unit leans a little on its bogie, more with a load up high. A spring and damper at about
  // 1.3 Hz, lightly damped, so the truck rocks back once after a hard stop. Radians, the same senses as pitch and rollF
  // (nose up +, top toward the right +). A jump (reset, back from the haul road) gives no kick.
  sway(dt) {
    if (!(dt > 0)) return;
    const hr = this.hf - this.gamma;
    const r = this.ride || (this.ride = { pitch: 0, pv: 0, roll: 0, rv: 0, rollR: 0, rrv: 0, v0: this.v, h0: this.hf, hr0: hr });
    let ax = (this.v - r.v0) / dt, yaw = wrapA(this.hf - r.h0) / dt, yawR = wrapA(hr - r.hr0) / dt;
    r.v0 = this.v; r.h0 = this.hf; r.hr0 = hr;
    if (!this.visible || Math.abs(yaw) > 3 || Math.abs(yawR) > 3) { ax = 0; yaw = 0; yawR = 0; }
    const S = this.p.sway || TRUCK.sway, ld = Math.min(1, this.loadKg() / this.p.payload);
    // a load in the box puts more weight forward when braking. Not capped: a sudden stop (backing into the machine) is one
    // big step that kicks the nose up at once; the angle itself is capped below
    const tp = S.pitch * (1 + 0.25 * ld) * ax;
    const tr = clamp(S.roll * this.v * yaw, -S.maxRoll, S.maxRoll);   // sideways pull = speed x how fast it turns; leans outward
    const trr = clamp(S.rollR * (0.6 + 0.8 * ld) * this.v * yawR, -S.maxRollR, S.maxRollR);
    const w = 2 * Math.PI * S.hz, k = w * w, c = 2 * S.damp * w;
    r.pv += (k * (tp - r.pitch) - c * r.pv) * dt; r.pitch += r.pv * dt;
    r.rv += (k * (tr - r.roll) - c * r.rv) * dt; r.roll += r.rv * dt;
    r.rrv += (k * (trr - r.rollR) - c * r.rrv) * dt; r.rollR += r.rrv * dt;
    // the springs bottom out: no further, and the swing stops there
    if (Math.abs(r.pitch) > S.maxPitch) { r.pitch = clamp(r.pitch, -S.maxPitch, S.maxPitch); r.pv = 0; }
    if (Math.abs(r.roll) > S.maxRoll) { r.roll = clamp(r.roll, -S.maxRoll, S.maxRoll); r.rv = 0; }
    if (Math.abs(r.rollR) > S.maxRollR) { r.rollR = clamp(r.rollR, -S.maxRollR, S.maxRollR); r.rrv = 0; }
    // and the frames come no closer to the tyres than their bump stops: the front, nose down plus the lean toward that
    // side; the rear, nose up (the back end comes down) plus its own lean
    const G = this.swayGeom(), drop = Math.max(0, -r.pitch) * G.ahead + Math.abs(r.roll) * G.halfF;
    if (drop > S.dipMax) {
      const f = S.dipMax / drop;
      if (r.pitch < 0) { r.pitch *= f; if (r.pv < 0) r.pv = 0; }
      r.roll *= f; if (r.rv * r.roll > 0) r.rv = 0;
    }
    const dropR = Math.max(0, r.pitch) * G.behind + Math.abs(r.rollR) * G.halfR;
    if (dropR > S.dipMaxR) {
      const f = S.dipMaxR / dropR;
      if (r.pitch > 0) { r.pitch *= f; if (r.pv > 0) r.pv = 0; }
      r.rollR *= f; if (r.rrv * r.rollR > 0) r.rrv = 0;
    }
  }
  // the front axle's distance ahead of the pitch point, the last axle's behind it, and how far out the frames are over the tyres
  swayGeom() {
    if (this._sg && this._sgp === this.p) return this._sg;
    const S = this.p.sway || TRUCK.sway, W = this.wheelList(), rr = W.filter((w) => w.rear);
    const run = this.p.Lf + this.p.Lr, k = S.pivotShare ?? 0.65;   // front axle to the bogie middle, straight truck
    const spread = rr.length ? Math.max(...rr.map((w) => Math.abs(w.x + this.p.Lr))) : 0.85;   // each bogie axle from its middle
    this._sgp = this.p; return (this._sg = { ahead: run * k, behind: run * (1 - k) + spread, halfF: S.halfF ?? 1.35, halfR: S.halfR ?? 1.75 });
  }

  // ------------------------------------------------------------------ driving
  kin(dt, gammaT, v, st = this) {   // articulated steering, no sideways slip at either axle
    const p = this.p, dg = clamp(gammaT - st.gamma, -p.articRate * dt, p.articRate * dt);
    const g0 = st.gamma;
    st.gamma = clamp(st.gamma + dg, -p.maxArtic, p.maxArtic);
    const hd = (v * Math.sin(st.gamma) + p.Lr * (st.gamma - g0) / dt) / (p.Lf * Math.cos(st.gamma) + p.Lr);
    st.hf += hd * dt;
    const u = fwd(st.hf); st.F[0] += u[0] * v * dt; st.F[1] += u[1] * v * dt;
  }
  lead(st = this) { return this.legs[this.leg].dir > 0 ? st.F : this.rearAxle(st); }
  follow(dt) {
    const leg = this.legs[this.leg], P = leg.pts, dir = leg.dir, me = this.lead();
    let best = this.idx, bd = 1e9;
    for (let k = this.idx; k < Math.min(P.length, this.idx + 40); k++) { const d = Math.hypot(P[k][0] - me[0], P[k][1] - me[1]); if (d < bd) { bd = d; best = k; } }
    this.idx = best;
    const look = Math.max(3, Math.abs(this.v) * 1.6);
    let k = best, acc = 0;
    while (k < P.length - 1 && acc < look) { acc += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]); k++; }
    let T = P[k];
    if (acc < look && P.length > 1) {   // near the end: aim on past it along the last stretch, so it stays on the line to the stop
      const a = P[P.length - 2], b = P[P.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, e = look - acc;
      T = [b[0] + (b[0] - a[0]) / l * e, b[1] + (b[1] - a[1]) / l * e];
    }
    // steering: try each articulation angle for a second ahead, keep the one that ends closest to the look-ahead point.
    // Reversing an articulated truck is unstable, so backing up looks two seconds ahead and also wants the rear frame
    // lined up with the path and the hinge near straight (else it reaches the spot jackknifed, or circles)
    this.steerT -= dt;
    if (this.steerT <= 0) {
      this.steerT = 0.1;
      let bg = this.gammaT, bc = 1e9;
      const ka = Math.max(1, k), tx = P[ka][0] - P[ka - 1][0], tz = P[ka][1] - P[ka - 1][1], tl = Math.hypot(tx, tz) || 1;
      for (let a = -45; a <= 45; a += 5) {
        const st = { F: this.F.slice(), hf: this.hf, gamma: this.gamma }, g = a * D2R, vs = dir * Math.max(1, Math.abs(this.v));
        for (let n = 0; n < (dir < 0 ? 20 : 10); n++) this.kin(0.1, g, vs, st);
        const L = this.lead(st);
        let c = Math.hypot(L[0] - T[0], L[1] - T[1]) + 0.02 * Math.abs(g - this.gammaT);
        if (dir < 0) { const u = fwd(st.hf - st.gamma); c += 1.5 * (1 + (u[0] * tx + u[1] * tz) / tl) + 0.3 * Math.abs(st.gamma); }
        if (c < bc) { bc = c; bg = g; }
      }
      this.gammaT = bg;
    }
    const end = P[P.length - 1];
    let remain = Math.hypot(end[0] - me[0], end[1] - me[1]);
    if (leg.stop && best >= P.length - 14 && P.length > 1) {   // last few metres: how far is left ALONG the line (passing the end counts as there)
      const a = P[P.length - 2], l = Math.hypot(end[0] - a[0], end[1] - a[1]) || 1;
      remain = Math.max(0, ((end[0] - me[0]) * (end[0] - a[0]) + (end[1] - me[1]) * (end[1] - a[1])) / l);
    }
    let want = leg.speed();
    if (leg.stop) want = Math.min(want, Math.sqrt(2 * this.p.brake * 0.7 * Math.max(0, remain - 0.2)));
    this.drive(dt, dir * want);
    if (leg.stop) return remain < 0.4 && Math.abs(this.v) < 0.1;
    return best >= P.length - 2;
  }
  // Speed toward the wanted speed like a driver and an automatic gearbox: the push or the brakes come on over a moment
  // (no lurch), ease off as the wanted speed comes near (no jolt at the end of a stop), and going up through the gears the
  // push drops for a moment at each change (the truck nods, the engine note drops). this.acc is the acceleration now.
  drive(dt, want) {
    const p = this.p, loaded = Math.min(1, this.loadKg() / p.payload), push = p.acc + (p.accLoaded - p.acc) * loaded;
    if (this.v !== this.vSet) this.acc = 0;   // set from outside (stopped dead, a crash, a new trip): start from rest
    const dir = Math.sign(this.v) || Math.sign(want) || 1, dv = want - this.v;
    const pushing = dv * dir > 0;
    let aT = pushing ? dir * Math.min(Math.abs(dv) * p.ease, push) : -dir * Math.min(Math.abs(dv) * p.ease, p.brake);
    if (this.shiftT > 0) { this.shiftT -= dt; if (pushing && dir > 0) aT *= p.shiftCut; }
    const harder = Math.sign(aT) === Math.sign(this.acc || aT) && Math.abs(aT) > Math.abs(this.acc);
    const J = harder ? (pushing ? p.jerk : p.jerkBrake) : p.letGo;
    this.acc += clamp(aT - this.acc, -J * dt, J * dt);
    const v0 = this.v;
    this.v += this.acc * dt;
    // through zero: on only if that is the way it wants to go, else it has stopped
    if (v0 * this.v < 0 && Math.sign(want) !== Math.sign(this.v)) { this.v = 0; this.acc = 0; }
    if (want === 0 && Math.abs(this.v) < 0.01 && Math.abs(this.acc) < 0.1) { this.v = 0; this.acc = 0; }
    // up a gear: the push drops for a moment. Down a gear only once it has slowed well below (no hunting between two)
    const G = p.gearTops;
    while (this.gear < G.length && this.v >= G[this.gear] * 0.97) { if (this.v > v0 && v0 >= 0) this.shiftT = p.shiftS; this.gear++; }
    while (this.gear > 0 && Math.abs(this.v) < G[this.gear - 1] * 0.85) this.gear--;
    this.vSet = this.v;
  }
  step(dt, clods) {
    if (this.msgT > 0) this.msgT -= dt;
    // the driver reacts a moment after the horn
    if (this.pending) {
      this.pending.t -= dt;
      if (this.pending.t <= 0) {
        const from = this.pending.from; this.pending = null;
        if (from === 'waiting' && this.state === 'waiting') {
          if (this.yardMode && !this.nextSpot()) { this.state = 'yardFull'; this.say('Dump yard full: nowhere left to dump', 8); }
          else { this.legs = [this.legIn(), this.legBack()]; this.leg = 0; this.idx = 0; this.state = 'coming'; }
        }
        else if (from === 'backing' && this.state === 'backing') this.state = 'stopping';
        else if (from === 'loading' && this.state === 'loading' && this.loadKg() < (this.p.minLoad ?? 1000)) {
          // empty box: a honk means "get into place", never a trip (it would count as a load and use up a dump spot).
          // In place already: nothing to do. Stopped short on its line: it backs up some more (honk again to stop it).
          // Anything else (backed past, or the machine has moved): it pulls ahead and backs in again beside the machine.
          const move = this.placeMove(), gap = this.spotGap(), r = this.rearAxle();
          if (move === 'ok') this.say('The box is empty: load it first', 4);
          else if (move === 'back') { this.legs = [this.legBack(r, gap + this.p.past)]; this.leg = 0; this.idx = 0; this.timer = 0; this.state = 'backing'; this.say('Truck backing up some more', 4); }
          else { this.legs = [this.legIn(), this.legBack()]; this.leg = 0; this.idx = 0; this.timer = 0; this.state = 'coming'; this.say('Truck pulling ahead to back in again', 4); }
        }
        else if (from === 'loading' && this.state === 'loading') {
          const sp = this.yardMode ? this.nextSpot() : null;
          if (sp) { sp.used = true; this.spot = sp; this.legs = [this.legToYard(sp), this.legBackIn(sp)]; this.leg = 0; this.idx = 0; this.state = 'toYard'; this.say(`Truck heading to the dump yard with ${(this.loadKg() / 1000).toFixed(1)} t`, 4); }
          else { this.spot = null; this.legs = [this.legOut()]; this.leg = 0; this.idx = 0; this.state = 'leaving'; this.say(`Truck heading out with ${(this.loadKg() / 1000).toFixed(1)} t`, 4); }
        }
      }
    }
    const moving = ['coming', 'backing', 'leaving', 'returning', 'toYard', 'backIn', 'fromYard'].includes(this.state);
    if (moving) {
      if (this.timer > 0) {   // stopped between legs: the driver straightens the hinge before he sets off again (3 deg)
        this.timer -= dt; this.drive(dt, 0);
        if (Math.abs(this.v) < 0.05) { this.gammaT = 0; if (Math.abs(this.gamma) > 3 * D2R) this.timer = Math.max(this.timer, dt); }
      }
      else if (this.follow(dt)) {
        if (this.leg < this.legs.length - 1) { this.leg++; this.idx = 0; this.timer = 0.8; if (this.state === 'coming') this.state = 'backing'; if (this.state === 'toYard') this.state = 'backIn'; }
        // arrived (under 0.1 m/s): the brakes take the last of it gently (drive toward 0 below), no jolt
        else if (this.state === 'backIn') { this.dump(6); }
        else if (this.state === 'fromYard') { this.state = 'waiting'; this.gammaT = 0; this.spot = null; }
        else if (this.state === 'leaving') {
          this.state = 'away'; this.timer = this.p.away; this.visible = false; this.v = 0;
          this.hauled += this.loadLoose() / SOIL.swell; this.loads++; clearBed(this.bed);
        } else if (this.state === 'returning') { this.state = 'waiting'; this.gammaT = 0; }
        else if (this.state === 'backing') { this.state = 'loading'; this.v = 0; this.say('The truck backed right past you. Honk and it comes in again.', 6); }   // nobody honked: end of its line
      }
    } else if (this.state === 'stopping') {
      this.drive(dt, 0);
      if (Math.abs(this.v) < 0.02) {
        this.v = 0; this.state = 'loading';
        this.say(this.placeSays(), 4);
      }
    } else if (this.state === 'away') {
      this.timer -= dt;
      if (this.timer <= 0) {
        if (this.pickSlot) this.slot = this.pickSlot(this);   // in a fleet: the spot behind the last truck waiting
        this.visible = true; this.F = this.at(125, 20); this.hf = this.H + Math.PI; this.gamma = this.gammaT = 0;
        this.legs = [this.legReturn()]; this.leg = 0; this.idx = 0; this.state = 'returning';
      }
    } else if (this.state === 'dumped' && this.spot) {   // box down at the yard: a moment, then head back
      this.drive(dt, 0); this.timer -= dt;
      if (this.timer <= 0) { this.legs = [this.legFromYard()]; this.leg = 0; this.idx = 0; this.state = 'fromYard'; }
    } else this.drive(dt, this.state === 'tipping' ? this.creep : 0);
    this.kin(dt, this.gammaT, this.v);
    this.odo += this.v * dt;
    this.reversing = this.v < -0.05;
    this.sit();   // on its tyres: into a rut or a hole as wide as a tyre, over a narrow trench
    this.sway(dt);   // and the frames on their springs (drawn only)
    // backing into the excavator
    if (this.reversing) {
      for (const s of [-1, 1]) {
        const c = this.toWorld(this.p.tail, 0, s * this.p.half);
        if (Math.hypot(c[0] - this.ex.pos[0], c[2] - this.ex.pos[2]) < 2.95) {
          this.v = 0; this.state = 'loading'; this.bumps++; this.pending = null; this.bump = 1;
          this.say('BANG: the truck backed into your machine. Honk sooner to stop it.', 6);
          break;
        }
      }
    }
    // the box: hoist, dirt settles (and runs to the tail when tipped), anything heaped over the rim falls off
    this.hoist(dt);
    if (this.massing()) this.massSlide(dt, clods);
    this.bed.slide(2);
    // a heap over the rim runs off while the truck stands (being loaded, or at the dump spot) or with the box up; on the move
    // the settled load rides as it is (dirt only ran over the headboard and fell back in, and dribbled along the roads)
    // (tipping with TIPMASS on: massSlide() takes it out the tail; nothing pours over the rim on its own)
    if (clods && !this.massing() && (this._sp = (this._sp || 0) + 1) % (this.tip > 0.05 ? 2 : 6) === 0 && (this.tip > 0.05 || Math.abs(this.v) < 0.05)) this.spill(clods);
    // "dumped in the yard" is what really reached it: all that left the box at the spot, before, while and after tipping
    // (less anything that fell back in)
    const L = this.loadLoose(), d = (this._yl ?? L) - L; this._yl = L;
    if (this.spot && ['backIn', 'tipping', 'lowering', 'dumped'].includes(this.state)) this.yardM3 += d;
  }
  spill(clods) {
    const g = this.bed, vel = fwd(this.hf), sl = Math.sin(this.tip);
    this.dammed = 0;
    // tipped: dirt leaving the tail is already sliding down the floor; the most one cell can pour per spill is capped
    // (a pour, not a dump of the whole cell at once)
    const out = 0.6 + 2.5 * sl, tipped = this.tip > 0.05, cap = tipped ? 0.1 : Infinity, r = () => this.rnd();
    for (const [i, rim, ox, oz] of this.rim) {
      // box up: dirt heaped past the side walls' top edge near the tail is really sticking out BEHIND the box (the floor is
      // near upright), so it goes out the open tail, not over the sides
      if (this.tip > 0.1 && ox !== -1) continue;
      const s = g.bank[i] + g.loose[i];
      if (s <= rim + 0.03 || g.loose[i] <= 0) continue;
      const e = Math.min(g.loose[i], (s - rim) * 0.5, cap), vol = e * g.A, f = g.loose[i] > 0 ? g.ltop[i] / g.loose[i] : 0, fs = g.loose[i] > 0 ? Math.min(1, g.lsand[i] / g.loose[i]) : 0;
      // a little scatter in where and how fast each lump leaves, so a spill reads as falling dirt, not rows of beads
      const lx = g.wx(i % g.nx) + ox * 0.18 + (r() - 0.5) * g.dx, lz = g.wz((i / g.nx) | 0) + oz * 0.18 + (r() - 0.5) * g.dx;
      const w = this.boxToWorld(lx, rim + 0.02 + 0.08 * r(), lz), d = this.boxToWorld(lx + ox, rim, lz + oz), o = out * (0.7 + 0.6 * r());
      // the pile behind has grown up to the lip: the dirt dams against it and stays in the box until the truck pulls ahead
      if (this.ground(w[0], w[2]) > w[1] - 0.08) { if (ox === -1) this.dammed++; continue; }
      if (clods.spawn(w[0], w[1], w[2], (d[0] - w[0]) * o + vel[0] * this.v, 0.2 * r() + (tipped ? (d[1] - w[1]) * o : 0), (d[2] - w[2]) * o + vel[1] * this.v, vol, vol * f, vol * fs)) {
        g.loose[i] -= e; g.ltop[i] = Math.max(0, g.ltop[i] - e * f); if (fs > 0) g.lsand[i] = Math.max(0, g.lsand[i] - e * fs); g.touch(i % g.nx, (i / g.nx) | 0);
      }
    }
  }
}

function clearBed(g) { g.loose.fill(0); g.ltop.fill(0); g.lsand.fill(0); g.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }; g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 }; }

// default box (if the model's box can't be measured): the v2 box from the machines session's game data, box_interior
// cross sections in the rear frame (hinge at the origin). Each station: x, floor height, flat floor half width, height of
// the fold where the 45 deg lower side meets the upright side, inside half width, side wall top. The floor sweeps up and
// fans out into the open tail chute from x -4.79; the side tops drop to the tail lip. About 13.2 m3 level full on the 10 cm grid.
const BOX_V2 = [[-1.261, 0.48, 0.565, 1.26, 1.345, 1.766], [-4.791, 0.48, 0.565, 1.26, 1.345, 1.766], [-5.931, 0.9428, 1.0225, 1.2652, 1.345, 1.766],
  [-6.121, 1.0199, 1.0987, 1.2661, 1.345, 1.4822], [-6.311, 1.097, 1.175, 1.097, 1.175, 1.097]];
export function defaultBed(S = BOX_V2, headTop = 2.225) {
  const at = (x) => {   // the station values at x, straight-line between stations
    let k = 0; while (k < S.length - 2 && x < S[k + 1][0]) k++;
    const a = S[k], b = S[k + 1], t = clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
    return a.map((v, j) => v + (b[j] - v) * t);
  };
  const dx = 0.1, x0 = S[S.length - 1][0], x1 = S[0][0], hw = Math.max(...S.map((s) => s[4]));
  const nx = Math.round((x1 - x0) / dx) + 1, nz = Math.round(2 * (hw + 0.1) / dx) + 1;
  return { dx, nx, nz, cx: (x0 + x1) / 2, cz: 0, wallTop: S[0][5], tail: x0, headTop, wallTopAt: (x) => at(x)[5],
    floor: (x, z) => {
      if (x < x0 - 1e-6 || x > x1 + 1e-6) return null;
      const [, fy, fw, foldY, w] = at(x), d = Math.abs(z);
      return d > w ? null : d <= fw ? fy : fy + (d - fw) * (foldY - fy) / Math.max(1e-6, w - fw);
    } };
}
