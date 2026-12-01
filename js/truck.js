// Self-driving articulated rock truck (30 t class), worked by horn signals like on site:
//   waiting  --honk-->  comes around and backs up toward the excavator (reverse beeper)
//   backing  --honk-->  driver reacts (0.6 s), brakes and stops. No honk = he backs right into you.
//   loading  --honk-->  drives off with the load, disappears down the haul road, comes back empty and waits.
// With a dump yard (yardMode, demo): loading --honk--> drives to the yard, backs up to the next free spot in a row of
// end-dumps, tips (pulling ahead while it pours), lowers, loops back round to its waiting spot. No free spot = yard full.
// The box carries its own little dirt grid, so loads heap at the resting angle and spill over the rim.
import { DirtGrid, SOIL } from './dirt.js?b=505fb6ba4c';

const D2R = Math.PI / 180;
const fwd = (h) => [Math.cos(h), -Math.sin(h)];        // heading (rad, +left about +Y) -> forward (x, z)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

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
  loadAt: 6.6,           // where the operator wants the middle of the box: 6.6 m from the swing centre
  hinge: [-5.245, 0.52], // box tip hinge in the rear frame (TR_BodyHinge; the model's own value replaces this)
  tipMax: 70 * D2R,      // box fully up (the model's rig range 0..70 deg)
  raiseS: 12, lowerS: 10, // hoist: about 12 s to raise a loaded box, 10 s to lower it (published figures)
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
  constructor(ex, opt = {}) {
    this.ex = ex;
    this.p = Object.assign({}, TRUCK, opt.spec || {});
    this.ground = opt.ground || (() => 0);
    this.gamma = 0; this.gammaT = 0; this.v = 0; this.odo = 0;
    this.legs = []; this.leg = 0; this.idx = 0; this.pending = null; this.timer = 0; this.steerT = 0;
    this.hauled = 0; this.loads = 0; this.bumps = 0; this.msg = ''; this.msgT = 0; this.visible = true; this.reversing = false;
    this.tip = 0; this.tipT = 0; this.dumpT = 0; this.topT = 0; this.dumpStart = 0; this.dumped = 0;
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
    const w = this.at(20, 20);
    this.F = w; this.hf = this.H + Math.PI; this.gamma = this.gammaT = 0; this.v = 0;
    this.state = 'waiting'; this.visible = true; this.pending = null; this.legs = [];
    this.tip = this.tipT = 0; this.bed.setTilt(0, this.p.hinge[0]);
    if (this.yard) for (const sp of this.yard.spots) sp.used = false;
    this.spot = null; this.yardLoads = 0; this.yardM3 = 0;
    this.hauled = 0; this.loads = 0; this.bumps = 0; this.timer = 0; this.leg = 0; this.idx = 0; this.steerT = 0;
    this.msg = ''; this.msgT = 0; this.dumped = 0; this.crept = 0; this.creep = 0; this.dammed = 0; this.bump = 0;
    clearBed(this.bed);
    this.y = this.ground(this.F[0], this.F[1]);
  }
  // waiting spot -> along the far side -> right-hand turn onto the loading line, nose pointing away from the machine, then
  // on straight until the whole truck is lined up (12 m: backing an articulated truck bent at the hinge jackknifes)
  // The machine may have tracked since the last reset: the loading line runs past where it is NOW (this.M, ahead and left of
  // the set-up), while the roads and the waiting spot stay put. The run in starts from where the truck really stands.
  legIn() {
    const m = this.relative([this.ex.pos[0], this.ex.pos[2]]), [f0, l0] = this.relative(this.F), R = clamp(f0 - m[0] - 0.5, 6.8, 8);
    this.M = m; this.lineEnd = l0 + R + 12;
    const pts = [...line(this.F, this.at(m[0] + R, l0))];
    for (let k = 1; k <= 24; k++) { const a = -Math.PI / 2 - (Math.PI / 2) * k / 24; pts.push(this.at(m[0] + R + R * Math.cos(a), l0 + R + R * Math.sin(a))); }
    pts.push(...line(this.at(m[0], l0 + R), this.at(m[0], this.lineEnd)).slice(1));
    return { pts, dir: 1, stop: true, speed: () => this.p.vFwd };
  }
  // straight back toward the machine's side from where the rear bogie stands; it keeps going (right into you) until it
  // hears the horn. Called while it stands empty at the machine (honked closer): from the rear bogie straight back at the
  // machine where it is now.
  legBack() {
    const M = this.M || [0, 0], E = [this.ex.pos[0], this.ex.pos[2]];
    let a = this.at(M[0], (this.lineEnd ?? 40) - this.p.Lf - this.p.Lr), b = this.at(M[0], M[1] - 4);
    if (this.state === 'loading') { a = this.rearAxle(); const d = Math.hypot(E[0] - a[0], E[1] - a[1]) || 1; b = [E[0] + (E[0] - a[0]) / d * 4, E[1] + (E[1] - a[1]) / d * 4]; }
    return { pts: line(a, b), dir: -1, stop: false,
      speed: () => (this.boxDistance() < 11 ? this.p.vCreep : this.p.vRev) };
  }
  legOut() {   // out along the loading line it stands on, right onto the haul road
    const R = 8, [f, l0] = this.relative(this.F), pts = [...line(this.at(f, l0), this.at(f, 30))];
    for (let k = 1; k <= 24; k++) { const a = Math.PI - (Math.PI / 2) * k / 24; pts.push(this.at(f + 8 + R * Math.cos(a), 30 + R * Math.sin(a))); }
    pts.push(...line(this.at(f + 8, 38), this.at(125, 38)).slice(1));
    return { pts, dir: 1, stop: false, speed: () => (this.relative(this.F)[0] > 18 ? this.p.vHaul : this.p.vFwd) };
  }
  legReturn() {
    return { pts: line(this.at(125, 20), this.at(20, 20)), dir: 1, stop: true, speed: () => (this.relative(this.F)[0] > 32 ? this.p.vHaul : this.p.vFwd) };
  }
  // ------------------------------------------------------------------ dump yard trips (world coordinates; the excavator faces +x)
  // yard: { spots: [{x, z}] tail lip positions in fill order, R: turn radius, exitZ: road beyond the yard, loopX: road past its far end }
  setYard(y) { this.yard = y; for (const sp of y.spots) sp.used = false; }
  nextSpot() { return this.yard ? this.yard.spots.find((sp) => !sp.used) || null : null; }
  spotsLeft() { return this.yard ? this.yard.spots.filter((sp) => !sp.used).length : 0; }
  tailBehindAxle() { return -this.p.tail - this.p.Lr; }   // the tail lip is this far behind the middle of the rear bogie
  // loaded: out along the loading line, right onto the haul road, past the spot, left so the nose points away from the yard
  legToYard(sp) {
    const R = this.yard.R, [f, l0] = this.relative(this.F);
    const P = new Path(this.at(f, l0), this.H + N_).go(30 - l0).turn(this.H, 8).toX(sp.x - R).turn(N_, R).go(10);   // pull well past so it is dead straight before backing (reversing an articulated truck bent at the hinge jackknifes)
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
    const H = this.hinge(), h = this.hf - this.gamma, c = Math.cos(h), s = Math.sin(h), dx = px - H[0], dz = pz - H[1];
    return [dx * c - dz * s, py - this.y - this.p.pivotY, dx * s + dz * c];
  }
  toWorld(lx, ly, lz) {
    const H = this.hinge(), h = this.hf - this.gamma, c = Math.cos(h), s = Math.sin(h);
    return [H[0] + lx * c + lz * s, this.y + this.p.pivotY + ly, H[1] - lx * s + lz * c];
  }
  // the box tips about its hinge at the back of the frame: box frame = the rear frame with the box down
  boxToRear(bx, by) { const [hx, hy] = this.p.hinge, c = Math.cos(this.tip), s = Math.sin(this.tip), dx = bx - hx, dy = by - hy; return [hx + dx * c - dy * s, hy + dx * s + dy * c]; }
  rearToBox(rx, ry) { const [hx, hy] = this.p.hinge, c = Math.cos(this.tip), s = Math.sin(this.tip), dx = rx - hx, dy = ry - hy; return [hx + dx * c + dy * s, hy - dx * s + dy * c]; }
  toBox(px, py, pz) { const [lx, ly, lz] = this.toLocal(px, py, pz), [bx, by] = this.rearToBox(lx, ly); return [bx, by, lz]; }
  boxToWorld(bx, by, bz) { const [lx, ly] = this.boxToRear(bx, by); return this.toWorld(lx, ly, bz); }
  loadLoose() { let v = 0; const g = this.bed; for (let i = 0; i < g.n; i++) v += g.loose[i]; return v * g.A; }
  loadKg() { return this.loadLoose() * SOIL.bankDensity / SOIL.swell; }
  boxCenterWorld() { return this.boxToWorld(this.bedCenter[0], 0, this.bedCenter[1]); }
  boxDistance() { const c = this.boxCenterWorld(); return Math.hypot(c[0] - this.ex.pos[0], c[2] - this.ex.pos[2]); }
  stopDistance() { const v = Math.abs(this.v); return v * this.p.reaction + v * v / (2 * this.p.brake); }
  // where a good operator drops the next bucket: the strip across the box with the most room left under the heap a load
  // can stand at (the side wall tops, rising at the resting angle of loose dirt toward the middle), front first, and never
  // on the tail chute where the floor sweeps up and the side tops drop: the heap is kept off it so the load stays on.
  // Sets this.room (loose m3 that still fits under that heap in the chosen strip).
  lowSpot() {
    const g = this.bed, sh = this.shape || (this.shape = this.boxShape()), half = 0.5;   // a bucket drops about a metre-wide strip
    let best = null, bs = -1e9;
    for (let x = sh.x1 - half; x >= sh.x0 + half - 1e-6; x -= 0.2) {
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
    return { col, x0: x0 ?? g.wx(0), x1, tan: Math.tan(SOIL.looseDeg * D2R) * 0.85 };   // a little under the resting angle, so it stands
  }

  // heaped full: nowhere left along the box where another bucket fits under the heap without running over the sides (the
  // strip measured is narrower than where a bucket's dirt spreads, so 0.65 m3 of room takes a 0.8 m3 bucket)
  isFull(m3 = 0.65) { this.lowSpot(); return this.room < m3; }

  // ------------------------------------------------------------------ horn
  honk() {
    if (this.pending) return false;
    if (!['waiting', 'backing', 'loading'].includes(this.state)) return false;
    this.pending = { t: this.p.reaction, from: this.state };
    return true;
  }
  say(m, t = 5) { this.msg = m; this.msgT = t; }
  rnd() { let t = (this._rs = (this._rs + 0x6D2B79F5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

  // ------------------------------------------------------------------ dumping (end-dump: box up, dirt runs out the open tail)
  // creepMax: how far the driver may pull ahead with the box up when the pile behind dams the tail (m)
  dump(creepMax = 6) {
    if (Math.abs(this.v) > 0.05 || ['tipping', 'lowering', 'coming', 'backing', 'leaving', 'returning', 'away'].includes(this.state)) return false;
    this.state = 'tipping'; this.tipT = this.p.tipMax; this.dumpT = 0; this.topT = 0; this.dumpStart = this.loadLoose();
    this.crept = 0; this.creepMax = creepMax; this.creep = 0; this.dammed = 0;
    return true;
  }
  hoist(dt) {
    const rate = this.p.tipMax / (this.tipT > this.tip ? this.p.raiseS : this.p.lowerS);
    this.tip += clamp(this.tipT - this.tip, -rate * dt, rate * dt);
    this.bed.setTilt(Math.tan(this.tip), this.p.hinge[0]);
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
  drive(dt, want) {
    const loaded = Math.min(1, this.loadKg() / this.p.payload), acc = this.p.acc + (this.p.accLoaded - this.p.acc) * loaded;
    const speeding = Math.abs(want) > Math.abs(this.v) && Math.sign(want || 1) === Math.sign(this.v || want || 1);
    const a = speeding ? acc : this.p.brake;
    this.v += clamp(want - this.v, -a * dt, a * dt);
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
        else if (from === 'loading' && this.state === 'loading' && this.loadKg() < 1000) {
          // empty box: a honk means "come on back", never a trip (it would count as a load and use up a dump spot)
          if (this.boxDistance() > 7.6) {
            const lg = this.legBack(), r = this.rearAxle(); let bi = 0, bd = 1e9;
            lg.pts.forEach((q, k) => { const d = Math.hypot(q[0] - r[0], q[1] - r[1]); if (d < bd) { bd = d; bi = k; } });
            if (bi >= lg.pts.length - 2) this.say('The truck cannot back up any closer: bring the machine to it', 5);   // already at the end of its backing line
            else { this.legs = [lg]; this.leg = 0; this.idx = bi; this.timer = 0; this.state = 'backing'; this.say('Truck backing up closer', 4); }
          } else this.say('The box is empty: load it first', 4);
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
        else if (this.state === 'backIn') { this.v = 0; this.dump(6); }
        else if (this.state === 'fromYard') { this.state = 'waiting'; this.v = 0; this.gammaT = 0; this.spot = null; }
        else if (this.state === 'leaving') {
          this.state = 'away'; this.timer = 15; this.visible = false; this.v = 0;
          this.hauled += this.loadLoose() / SOIL.swell; this.loads++; clearBed(this.bed);
        } else if (this.state === 'returning') { this.state = 'waiting'; this.v = 0; this.gammaT = 0; }
        else if (this.state === 'backing') { this.state = 'loading'; this.v = 0; }
      }
    } else if (this.state === 'stopping') {
      this.drive(dt, 0);
      if (Math.abs(this.v) < 0.02) {
        this.v = 0; this.state = 'loading';
        const d = this.boxDistance();
        this.say(d > 8.8 ? 'Truck stopped, but it is a long reach' : 'Truck stopped: load it', 4);
      }
    } else if (this.state === 'away') {
      this.timer -= dt;
      if (this.timer <= 0) {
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
    this.y = 0.5 * this.ground(this.F[0], this.F[1]) + 0.5 * this.ground(...this.rearAxle());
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
    this.bed.slide(2);
    // a heap over the rim runs off while the truck stands (being loaded, or at the dump spot) or with the box up; on the move
    // the settled load rides as it is (dirt only ran over the headboard and fell back in, and dribbled along the roads)
    if (clods && (this._sp = (this._sp || 0) + 1) % (this.tip > 0.05 ? 2 : 6) === 0 && (this.tip > 0.05 || Math.abs(this.v) < 0.05)) this.spill(clods);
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
      const e = Math.min(g.loose[i], (s - rim) * 0.5, cap), vol = e * g.A, f = g.loose[i] > 0 ? g.ltop[i] / g.loose[i] : 0;
      // a little scatter in where and how fast each lump leaves, so a spill reads as falling dirt, not rows of beads
      const lx = g.wx(i % g.nx) + ox * 0.18 + (r() - 0.5) * g.dx, lz = g.wz((i / g.nx) | 0) + oz * 0.18 + (r() - 0.5) * g.dx;
      const w = this.boxToWorld(lx, rim + 0.02 + 0.08 * r(), lz), d = this.boxToWorld(lx + ox, rim, lz + oz), o = out * (0.7 + 0.6 * r());
      // the pile behind has grown up to the lip: the dirt dams against it and stays in the box until the truck pulls ahead
      if (this.ground(w[0], w[2]) > w[1] - 0.08) { if (ox === -1) this.dammed++; continue; }
      if (clods.spawn(w[0], w[1], w[2], (d[0] - w[0]) * o + vel[0] * this.v, 0.2 * r() + (tipped ? (d[1] - w[1]) * o : 0), (d[2] - w[2]) * o + vel[1] * this.v, vol, vol * f)) {
        g.loose[i] -= e; g.ltop[i] = Math.max(0, g.ltop[i] - e * f); g.touch(i % g.nx, (i / g.nx) | 0);
      }
    }
  }
}

function clearBed(g) { g.loose.fill(0); g.ltop.fill(0); g.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }; g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 }; }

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
