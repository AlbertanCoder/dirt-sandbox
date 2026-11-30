// Self-driving articulated rock truck (30 t class), worked by horn signals like on site:
//   waiting  --honk-->  comes around and backs up toward the excavator (reverse beeper)
//   backing  --honk-->  driver reacts (0.6 s), brakes and stops. No honk = he backs right into you.
//   loading  --honk-->  drives off with the load, disappears down the haul road, comes back empty and waits.
// The box carries its own little dirt grid, so loads heap at the resting angle and spill over the rim.
import { DirtGrid, SOIL } from './dirt.js';

const D2R = Math.PI / 180;
const fwd = (h) => [Math.cos(h), -Math.sin(h)];        // heading (rad, +left about +Y) -> forward (x, z)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const TRUCK = {
  payload: 29000,        // kg: published payload of the 30 t class hauler this is sized from
  Lf: 1.05,              // front axle to articulation hinge (m)
  Lr: 3.96,              // hinge to the middle of the rear bogie (m)
  pivotY: 1.1,           // hinge height above ground
  tail: -6.48,           // back of the box, in the rear frame (m)
  half: 1.48,            // half the overall width
  maxArtic: 45 * D2R, articRate: 22 * D2R,
  vFwd: 4.0, vHaul: 8.0, vRev: 1.8, vCreep: 1.0,      // m/s: on site, haul road, reversing, creeping in close
  acc: 1.0, accLoaded: 0.55, brake: 2.2, reaction: 0.6,
  loadAt: 6.6,           // where the operator wants the middle of the box: 6.6 m from the swing centre
};

const line = (a, b, step = 0.5) => { const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); return Array.from({ length: n + 1 }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); };

export class Truck {
  constructor(ex, opt = {}) {
    this.ex = ex;
    this.p = Object.assign({}, TRUCK, opt.spec || {});
    this.ground = opt.ground || (() => 0);
    this.gamma = 0; this.gammaT = 0; this.v = 0; this.odo = 0;
    this.legs = []; this.leg = 0; this.idx = 0; this.pending = null; this.timer = 0; this.steerT = 0;
    this.hauled = 0; this.loads = 0; this.bumps = 0; this.msg = ''; this.msgT = 0; this.visible = true; this.reversing = false;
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
    clearBed(this.bed);
    this.y = this.ground(this.F[0], this.F[1]);
  }
  // waiting spot -> along the far side -> right-hand turn onto the loading line, nose pointing away from the machine
  legIn() {
    const R = 8, pts = [...line(this.at(20, 20), this.at(8, 20))];
    for (let k = 1; k <= 24; k++) { const a = -Math.PI / 2 - (Math.PI / 2) * k / 24; pts.push(this.at(8 + R * Math.cos(a), 28 + R * Math.sin(a))); }
    pts.push(...line(this.at(0, 28), this.at(0, 32)).slice(1));
    return { pts, dir: 1, stop: true, speed: () => this.p.vFwd };
  }
  // straight back toward the machine's side; it keeps going (right into you) until it hears the horn
  legBack() {
    return { pts: line(this.at(0, 30), this.at(0, -4)), dir: -1, stop: false,
      speed: () => (this.boxDistance() < 11 ? this.p.vCreep : this.p.vRev) };
  }
  legOut() {
    const R = 8, l0 = this.relative(this.F)[1], pts = [...line(this.at(0, l0), this.at(0, 30))];
    for (let k = 1; k <= 24; k++) { const a = Math.PI - (Math.PI / 2) * k / 24; pts.push(this.at(8 + R * Math.cos(a), 30 + R * Math.sin(a))); }
    pts.push(...line(this.at(8, 38), this.at(125, 38)).slice(1));
    return { pts, dir: 1, stop: false, speed: () => (this.relative(this.F)[0] > 18 ? this.p.vHaul : this.p.vFwd) };
  }
  legReturn() {
    return { pts: line(this.at(125, 20), this.at(20, 20)), dir: 1, stop: true, speed: () => (this.relative(this.F)[0] > 32 ? this.p.vHaul : this.p.vFwd) };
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
      if (f === null) { g.solid[i] = 1; g.bank[i] = b.wallTop; } else { g.bank[i] = f; sx += g.wx(cx); sz += g.wz(cz); sn++; }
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
        // open tail: only its lip; front: the raised headboard; sides: the wall top
        const r = ox === -1 && !g.inside(x, z) ? g.bank[i] + 0.04 : ox === 1 ? b.wallTop + 0.35 : b.wallTop;
        if (r < rim) { rim = r; out = [ox, oz]; }
      }
      if (out) this.rim.push([i, rim, out[0], out[1]]);
    }
    this.bed = g;
    this.bedCenter = [sx / sn, sz / sn];
    this.p.tail = Math.min(this.p.tail, b.tail ?? this.p.tail);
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
  loadLoose() { let v = 0; const g = this.bed; for (let i = 0; i < g.n; i++) v += g.loose[i]; return v * g.A; }
  loadKg() { return this.loadLoose() * SOIL.bankDensity / SOIL.swell; }
  boxCenterWorld() { return this.toWorld(this.bedCenter[0], 0, this.bedCenter[1]); }
  boxDistance() { const c = this.boxCenterWorld(); return Math.hypot(c[0] - this.ex.pos[0], c[2] - this.ex.pos[2]); }
  stopDistance() { const v = Math.abs(this.v); return v * this.p.reaction + v * v / (2 * this.p.brake); }
  // where a good operator drops the next bucket: front of the box first, then the middle; never near the open tail
  lowSpot() {
    const g = this.bed, zc = Math.floor(g.nz / 2);
    let best = null, bh = 1e9;
    for (const f of [0.8, 0.64, 0.5, 0.36]) {          // fraction of the box length from the tail
      const cx = Math.round(f * (g.nx - 1));
      let sum = 0, n = 0;                               // average height over the patch the next bucket will cover
      for (let x = cx - 4; x <= cx + 4; x++) for (let z = zc - 6; z <= zc + 6; z++) {
        if (!g.inside(x, z)) continue; const i = g.idx(x, z); if (g.solid[i]) continue;
        sum += g.bank[i] + g.loose[i]; n++;
      }
      const s = sum / n - f * 0.1;
      if (s < bh) { bh = s; best = [g.wx(cx), g.wz(zc)]; this.lowH = sum / n; }
    }
    return this.toWorld(best[0], this.bedSpec.wallTop, best[1]);
  }

  // heaped full: even the lowest part of the box is piled well above the walls, so another bucket would just spill
  isFull() { const W = this.lowSpot(); return this.lowH > this.bedSpec.wallTop + 0.45; }

  // ------------------------------------------------------------------ horn
  honk() {
    if (this.pending) return false;
    if (!['waiting', 'backing', 'loading'].includes(this.state)) return false;
    this.pending = { t: this.p.reaction, from: this.state };
    return true;
  }
  say(m, t = 5) { this.msg = m; this.msgT = t; }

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
    const T = P[k];
    // steering: try each articulation angle for a second ahead, keep the one that ends closest to the look-ahead point
    this.steerT -= dt;
    if (this.steerT <= 0) {
      this.steerT = 0.1;
      let bg = this.gammaT, bc = 1e9;
      for (let a = -45; a <= 45; a += 5) {
        const st = { F: this.F.slice(), hf: this.hf, gamma: this.gamma }, g = a * D2R, vs = dir * Math.max(1, Math.abs(this.v));
        for (let n = 0; n < 10; n++) this.kin(0.1, g, vs, st);
        const L = this.lead(st), c = Math.hypot(L[0] - T[0], L[1] - T[1]) + 0.02 * Math.abs(g - this.gammaT);
        if (c < bc) { bc = c; bg = g; }
      }
      this.gammaT = bg;
    }
    const end = P[P.length - 1], remain = Math.hypot(end[0] - me[0], end[1] - me[1]);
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
        if (from === 'waiting' && this.state === 'waiting') { this.legs = [this.legIn(), this.legBack()]; this.leg = 0; this.idx = 0; this.state = 'coming'; }
        else if (from === 'backing' && this.state === 'backing') this.state = 'stopping';
        else if (from === 'loading' && this.state === 'loading') { this.legs = [this.legOut()]; this.leg = 0; this.idx = 0; this.state = 'leaving'; this.say(`Truck heading out with ${(this.loadKg() / 1000).toFixed(1)} t`, 4); }
      }
    }
    const moving = ['coming', 'backing', 'leaving', 'returning'].includes(this.state);
    if (moving) {
      if (this.timer > 0) { this.timer -= dt; this.drive(dt, 0); }
      else if (this.follow(dt)) {
        if (this.leg < this.legs.length - 1) { this.leg++; this.idx = 0; this.timer = 0.8; if (this.state === 'coming') this.state = 'backing'; }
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
    } else this.drive(dt, 0);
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
    // the box: dirt settles, and anything heaped over the rim falls off
    this.bed.slide(2);
    if (clods && (this._sp = (this._sp || 0) + 1) % 6 === 0) this.spill(clods);
  }
  spill(clods) {
    const g = this.bed, vel = fwd(this.hf);
    for (const [i, rim, ox, oz] of this.rim) {
      const s = g.bank[i] + g.loose[i];
      if (s <= rim + 0.03 || g.loose[i] <= 0) continue;
      const e = Math.min(g.loose[i], (s - rim) * 0.5), vol = e * g.A, f = g.loose[i] > 0 ? g.ltop[i] / g.loose[i] : 0;
      const lx = g.wx(i % g.nx) + ox * 0.18, lz = g.wz((i / g.nx) | 0) + oz * 0.18;
      const w = this.toWorld(lx, rim + 0.05, lz), d = this.toWorld(lx + ox, rim, lz + oz);
      if (clods.spawn(w[0], w[1], w[2], (d[0] - w[0]) * 0.6 + vel[0] * this.v, 0.2, (d[2] - w[2]) * 0.6 + vel[1] * this.v, vol, vol * f)) {
        g.loose[i] -= e; g.ltop[i] = Math.max(0, g.ltop[i] - e * f); g.touch(i % g.nx, (i / g.nx) | 0);
      }
    }
  }
}

function clearBed(g) { g.loose.fill(0); g.ltop.fill(0); g.act = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }; g.dirty = { x0: 0, x1: g.nx - 1, z0: 0, z1: g.nz - 1 }; }

// default box (tests, or if the model's box can't be measured): rear-frame coordinates, hinge at the origin.
// About 14 m3 level full, like a 30 t hauler's struck capacity; 28 t = 17.5 m3 of loose dirt heaped.
export function defaultBed() {
  const dx = 0.1, x0 = -6.45, x1 = -1.1, hw = 1.22, nx = Math.round((x1 - x0) / dx) + 1, nz = Math.round(2 * (hw + 0.1) / dx) + 1;
  return { dx, nx, nz, cx: (x0 + x1) / 2, cz: 0, wallTop: 1.75, tail: -6.48,
    floor: (x, z) => (Math.abs(z) > hw ? null : 0.62 + (x < -5.3 ? (-5.3 - x) / 1.15 * 0.5 : 0)) };
}
