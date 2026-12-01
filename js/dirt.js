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
  looseDeg: 34,         // loose dry dirt rests at about 34 degrees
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
// repeatable random numbers (same seed = same dig, so screenshots and tests repeat exactly)
let _seed = 1;
export function setSeed(s) { _seed = s >>> 0 || 1; }
export function rand() { _seed = (_seed + 0x6D2B79F5) >>> 0; let t = _seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const EMPTY = () => ({ x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 });
const grow = (r, x, z, m = 0) => {
  if (x - m < r.x0) r.x0 = x - m; if (x + m > r.x1) r.x1 = x + m;
  if (z - m < r.z0) r.z0 = z - m; if (z + m > r.z1) r.z1 = z + m;
};

// ------------------------------------------------------------------ 1. ground grid
export class DirtGrid {
  constructor({ nx, nz, dx, cx = 0, cz = 0, ground = 0 }) {
    Object.assign(this, { nx, nz, dx, n: nx * nz, A: dx * dx });
    this.x0 = cx - (nx - 1) * dx / 2;
    this.z0 = cz - (nz - 1) * dx / 2;
    const n = this.n;
    this.bank = new Float64Array(n).fill(ground);   // top of undisturbed soil
    this.loose = new Float64Array(n);               // loose layer on top (m)
    this.ltop = new Float64Array(n);                // part of the loose layer that is black topsoil (m)
    this.orig = new Float64Array(n).fill(ground);   // original ground (for layers and the dug-out count)
    this.wet = new Float32Array(n);                 // 1 = fresh cut face (damp look), dries toward 0
    this.dL = new Float64Array(n); this.dB = new Float64Array(n); this.dT = new Float64Array(n);
    this.act = EMPTY();     // cells that may still slide
    this.dirty = EMPTY();   // cells changed since the renderer last looked
    this.tanL = Math.tan(SOIL.looseDeg * D2R);
    this.tanB = Math.tan(SOIL.bankDeg * D2R);
    // hold[i]: the steepest bank face cell i will stand at (tan of the angle; slide() caves bank only past it).
    // 1e9 = fresh clay till: a cut wall stands until something lowers its hold. Loose dirt still rests at tanL.
    // The cave-in stage (wall clock, depth, water, spoil or a machine at the edge) lowers hold[] per cell, e.g.
    // hold[i] = tan(40 deg) on the slab cells from the face back to the crack when that wall's time is up, or
    // tanL for a sand cell; slide() then brings them down through its proven bank-to-loose exchange, books exact.
    // Raise it back to 1e9 for a fresh cut. Call touch(x, z) on a cell after changing its hold so its tile wakes.
    // Truck boxes need nothing here: rigid = true already never caves.
    this.hold = new Float32Array(n).fill(1e9);
    this.nb = [];           // 8 neighbours: [ox, oz, distance]
    for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]])
      this.nb.push([ox, oz, Math.hypot(ox, oz) * dx]);
    this.exL = new Float64Array(8); this.exB = new Float64Array(8);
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
    // trench walls (see walls()): tWall[t] = 1 when tile t changed since walls() last looked; the per-cell wall arrays
    // (cutT, crackT, crackW, crack) are made on the first walls() call, so grids with no walls never pay for them.
    // sand: optional 0/1 mask of sand cells; wetSoil: rain, seepage or a ponded toe (both default off: none in the game yet)
    this.tWall = new Uint8Array(this.ntx * this.ntz); this.cutT = null; this.crack = null;
    this.sand = null; this.wetSoil = false; this.wallSeed = 7;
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

  // how far a world point lies outside this grid's area (0 = over it); picks which ground a falling clod lands on
  gap(x, z) {
    const X1 = this.x0 + (this.nx - 1) * this.dx, Z1 = this.z0 + (this.nz - 1) * this.dx;
    return Math.hypot(Math.max(this.x0 - x, 0, x - X1), Math.max(this.z0 - z, 0, z - Z1));
  }

  touch(cx, cz) { grow(this.act, cx, cz, 1); grow(this.dirty, cx, cz, 1); this.wakeCells(cx - 1, cz - 1, cx + 1, cz + 1); }

  // add loose dirt (loose m3) to one cell
  addLoose(i, vol, topVol) {
    this.loose[i] += vol / this.A;
    this.ltop[i] += topVol / this.A;
    this.touch(i % this.nx, (i / this.nx) | 0);
  }

  // drop a clod's worth of loose dirt around a point (spread over its footprint so nothing spikes)
  deposit(x, z, vol, topVol, radius) {
    const R = Math.max(radius, 1.6 * this.dx), dx = this.dx;
    let cx0 = Math.max(0, Math.floor((x - R - this.x0) / dx)), cx1 = Math.min(this.nx - 1, Math.ceil((x + R - this.x0) / dx));
    let cz0 = Math.max(0, Math.floor((z - R - this.z0) / dx)), cz1 = Math.min(this.nz - 1, Math.ceil((z + R - this.z0) / dx));
    if (cx0 > cx1 || cz0 > cz1) {   // off the pad: put it on the nearest edge cell so no dirt is lost
      const cx = Math.max(0, Math.min(this.nx - 1, this.cellX(x))), cz = Math.max(0, Math.min(this.nz - 1, this.cellZ(z)));
      this.addLoose(this.idx(cx, cz), vol, topVol); return;
    }
    let sw = 0;
    const W = [];
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const d = Math.hypot(this.wx(cx) - x, this.wz(cz) - z) / R;
      if (d < 1 && !(this.solid && this.solid[this.idx(cx, cz)])) { const w = (1 - d) * (1 - d); W.push(this.idx(cx, cz), w); sw += w; }
    }
    if (sw === 0) { this.addLoose(this.idx(Math.max(0, Math.min(this.nx - 1, this.cellX(x))), Math.max(0, Math.min(this.nz - 1, this.cellZ(z)))), vol, topVol); return; }
    for (let k = 0; k < W.length; k += 2) {
      const i = W[k], f = W[k + 1] / sw;
      this.loose[i] += vol * f / this.A;
      this.ltop[i] += topVol * f / this.A;
    }
    grow(this.act, cx0, cz0, 1); grow(this.act, cx1, cz1, 1);
    grow(this.dirty, cx0, cz0, 1); grow(this.dirty, cx1, cz1, 1);
    this.wakeCells(cx0 - 1, cz0 - 1, cx1 + 1, cz1 + 1);
  }

  // landing dirt rolls down the pile until the ground under it is no steeper than the resting angle, then
  // settles there (that's how a pour builds a cone at the right slope however fast it comes)
  depositRoll(x, z, vol, topVol, radius) {
    // roll along the true downhill direction (not just the 8 grid directions, which made eight-sided piles)
    const r = Math.max(this.dx, radius), tanL = this.tanL, lim = (this.nx - 1) * this.dx / 2 - r;
    const xmin = this.x0 + r, xmax = this.x0 + (this.nx - 1) * this.dx - r, zmin = this.z0 + r, zmax = this.z0 + (this.nz - 1) * this.dx - r;
    for (let step = 0; step < 300; step++) {
      const gx = (this.heightAt(x + r, z) - this.heightAt(x - r, z)) / (2 * r);
      const gz = (this.heightAt(x, z + r) - this.heightAt(x, z - r)) / (2 * r);
      const g = Math.hypot(gx, gz);
      if (g <= tanL) break;
      const j = (rand() - 0.5) * 0.6;                       // a little sideways wander, like a real clod
      const ux = -gx / g, uz = -gz / g;
      x += (ux - uz * j) * this.dx; z += (uz + ux * j) * this.dx;
      x = Math.max(xmin, Math.min(xmax, x)); z = Math.max(zmin, Math.min(zmax, z));
    }
    this.deposit(x, z, vol, topVol, radius);
  }

  // dig `amount` metres off the top of one cell: loose first, then bank (which swells as it comes out).
  // Returns loose m3 removed, the topsoil part of it, and the bank-m3 equivalent (for digging force).
  removeTop(i, amount, out) {
    let rem = amount, looseV = 0, topV = 0, bankV = 0;
    const L = this.loose[i];
    if (L > 0) {
      const take = Math.min(L, rem), f = this.ltop[i] / L;
      this.loose[i] = L - take;
      this.ltop[i] = Math.max(0, this.ltop[i] - take * f);
      looseV += take; topV += take * f; rem -= take;
    }
    if (rem > 0) {
      const b = this.bank[i], nb = b - rem, tb = this.orig[i] - SOIL.topsoilDepth;
      const topPart = b > tb ? b - Math.max(nb, tb) : 0;
      this.bank[i] = nb;
      looseV += rem * SOIL.swell; topV += topPart * SOIL.swell; bankV += rem;
      this.wet[i] = 1;
    }
    out.loose = looseV * this.A; out.top = topV * this.A; out.bank = bankV * this.A;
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
    const { nx, nz, bank, loose, ltop, orig, wet, dL, dB, dT, nb, exL, exB, tanL, hold, solid, rigid, ntx, ntz, tAwake, tHit, tKick } = this;
    const RELAX = 0.45, EPS = 2e-4, sw = SOIL.swell, topD = SOIL.topsoilDepth, off = this.tiltK ? this.offX : null, SLEEP = 1e-3;
    this.moved = 0; this.scanned = 0;
    if (this.act !== this._actOut) {   // act was set from outside (a reset to 'all at rest'): start again from it
      tAwake.fill(0); this.forgetWalls(); const r = this.act; this.wakeCells(r.x0, r.z0, r.x1, r.z1);
    }
    for (let it = 0; it < iters; it++) {
      for (let t = 0; t < tHit.length; t++) if (tHit[t]) {   // clear the last pass's flows (kept until now for probes)
        const x0 = (t % ntx) << 4, x1 = Math.min(nx, x0 + 16), z0 = ((t / ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16);
        for (let z = z0; z < z1; z++) { const o = z * nx; dL.fill(0, o + x0, o + x1); dB.fill(0, o + x0, o + x1); dT.fill(0, o + x0, o + x1); }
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
          let sumL = 0, maxL = 0, sumB = 0, maxB = 0;
          for (let k = 0; k < 8; k++) {
            const xx = x + nb[k][0], zz = z + nb[k][1];
            exL[k] = 0; exB[k] = 0;
            if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
            const j = zz * nx + xx, hj = bank[j] + loose[j] + (off ? off[xx] : 0);
            if (solid && solid[j]) continue;
            const eL = hi - hj - tanL * nb[k][2];
            if (eL > EPS && li > 0) { exL[k] = eL; sumL += eL; if (eL > maxL) maxL = eL; }
            const eB = bi - hj - hold[i] * nb[k][2];
            if (eB > EPS && !rigid) { exB[k] = eB; sumB += eB; if (eB > maxB) maxB = eB; }
          }
          if (sumL > 0) {
            const amt = Math.min(li, RELAX * 0.5 * maxL), f = li > 0 ? ltop[i] / li : 0;
            dL[i] -= amt; dT[i] -= amt * f; tHit[t] = 1;
            for (let k = 0; k < 8; k++) if (exL[k] > 0) {
              const j = (z + nb[k][1]) * nx + x + nb[k][0], a = amt * exL[k] / sumL;
              dL[j] += a; dT[j] += a * f; tHit[((z + nb[k][1]) >> 4) * ntx + ((x + nb[k][0]) >> 4)] = 1;
            }
            any = true;
          }
          if (sumB > 0) {
            const b = RELAX * 0.5 * maxB, tb = orig[i] - topD, b0 = bank[i];
            const topPart = b0 > tb ? b0 - Math.max(b0 - b, tb) : 0;
            dB[i] -= b; wet[i] = 1; tHit[t] = 1;
            for (let k = 0; k < 8; k++) if (exB[k] > 0) {
              const j = (z + nb[k][1]) * nx + x + nb[k][0], w = exB[k] / sumB;
              dL[j] += b * sw * w; dT[j] += topPart * sw * w; tHit[((z + nb[k][1]) >> 4) * ntx + ((x + nb[k][0]) >> 4)] = 1;
            }
            any = true;
          }
        }
      }
      }
      const nr = EMPTY();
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
              let tt = ltop[i] + dT[i];
              ltop[i] = tt < 0 ? 0 : (tt > l ? l : tt);
              grow(nr, x, z, 1);
              this.moved++;
              const mv = Math.max(Math.abs(dL[i]), Math.abs(dB[i]));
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
          tAwake[t] = tAwake[t] ? (most >= SLEEP ? 2 : 0) : 2; this.tWall[t] = 1;
        }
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
      if (!awake) break;
    }
  }

  // wake every tile overlapping cells x0..x1, z0..z1 (clamped to the grid; an empty box wakes nothing)
  wakeCells(x0, z0, x1, z1) {
    x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(this.nx - 1, x1); z1 = Math.min(this.nz - 1, z1);
    if (x0 > x1 || z0 > z1) return;
    for (let tz = z0 >> 4; tz <= z1 >> 4; tz++) for (let tx = x0 >> 4; tx <= x1 >> 4; tx++) this.tAwake[tz * this.ntx + tx] = this.tWall[tz * this.ntx + tx] = 1;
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
    return { dug: dug * A, raised: raised * A, looseBank: loose * A / SOIL.swell };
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
  };
  static OX = [1, -1, 0, 0]; static OZ = [0, 0, 1, -1];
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
      this.tCrest = new Array(this.tWall.length).fill(null); this.slabs = []; this.tWall.fill(1); this.wallCalls = 0;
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
    // look again at tiles that changed: at most 16 a call (round the pad in turn), so a big dig never makes one slow call
    const T = tWall.length; let budget = 16, t = this._tw || 0;
    for (let k = 0; k < T && budget; k++, t = t + 1 === T ? 0 : t + 1) if (tWall[t]) { tWall[t] = 0; this._crests(t, now); budget--; }
    this._tw = t;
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
    const { nx, nz, bank, loose, hold, cutT, crackT, solid } = this, OX = DirtGrid.OX, OZ = DirtGrid.OZ, lim = this.tanB * this.dx;
    const x0 = (t % this.ntx) << 4, x1 = Math.min(nx, x0 + 16), z0 = ((t / this.ntx) | 0) << 4, z1 = Math.min(nz, z0 + 16);
    let list = null;
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
      const i = z * nx + x, b = bank[i];
      let best = lim, dir = -1;
      if (hold[i] > 1e8 && !(solid && solid[i])) for (let k = 0; k < 4; k++) {
        const xx = x + OX[k], zz = z + OZ[k];
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
        const j = zz * nx + xx, dr = b - bank[j] - loose[j];
        if (dr > best) { best = dr; dir = k; }
      }
      if (dir < 0) { cutT[i] = -1; crackT[i] = -1; continue; }
      const xb = x - OX[dir], zb = z - OZ[dir];
      if (xb >= 0 && zb >= 0 && xb < nx && zb < nz) { const jb = zb * nx + xb; if (hold[jb] > 1e8 && bank[jb] - b - loose[i] > lim) continue; }
      if (cutT[i] < 0) { const jf = i + OX[dir] + OZ[dir] * nx; cutT[i] = cutT[jf] >= 0 ? cutT[jf] : now; }
      (list || (list = [])).push(i * 4 + dir);
    }
    this.tCrest[t] = list;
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
        this.addLoose(c + o, back ? out.loose / 2 : out.loose, back ? out.top / 2 : out.top);
        if (back) this.addLoose(c - o, out.loose / 2, out.top / 2);
      }
    }
    const c = i - o * crackW[i], v = 0.35 + 0.65 * Math.max(0, Math.min(1, 1 - left / warn));
    if (v > crack[c]) { crack[c] = v; grow(this.dirty, c % nx, (c / nx) | 0); }
    if (left > 0 || now - crackT[i] < W.minGap) {      // still standing: now and then a crumb falls off the lip
      const jb = this.inside(x - ox, z - oz) ? i - o : i;
      if (H(i, this.wallCalls, sd + 4) < 0.01 + 0.05 * v * v && bank[i] > bank[jb] - 0.05) {
        const out = this._wo || (this._wo = {});
        this.removeTop(i, W.ravel, out);
        if (!clods || !clods.spawn(this.wx(x) + ox * dx * 0.6, bank[i] + loose[i] + 0.03, this.wz(z) + oz * dx * 0.6, ox * 0.5, 0, oz * 0.5, out.loose, out.top))
          this.addLoose(j, out.loose, out.top);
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

  forgetWalls() {   // a reset (slide() calls this when act is set from outside): every wall is fresh, no cracks
    if (!this.cutT) return;
    this.hold.fill(1e9); this.cutT.fill(-1); this.crackT.fill(-1); this.crack.fill(0);
    this.tCrest.fill(null); this.slabs.length = 0; this.tWall.fill(1); this._sandSeen = null;
    this.dirty = { x0: 0, x1: this.nx - 1, z0: 0, z1: this.nz - 1 };   // redraw: no crack line may stay drawn on fresh ground
  }
}

// ------------------------------------------------------------------ 2. clods (dirt in motion)
export class Clods {
  constructor(max = 6000) {
    this.max = max; this.n = 0;
    const F = () => new Float32Array(max);
    this.px = F(); this.py = F(); this.pz = F(); this.vx = F(); this.vy = F(); this.vz = F();
    this.r = F(); this.vol = new Float64Array(max); this.top = new Float64Array(max);
    this.bounced = new Uint8Array(max); this.seed = new Uint32Array(max);
    this.serial = 0;
    this.landedVol = 0;
  }
  spawn(x, y, z, vx, vy, vz, vol, topVol) {
    if (this.n >= this.max) return false;
    const k = this.n++;
    this.px[k] = x; this.py[k] = y; this.pz[k] = z; this.vx[k] = vx; this.vy[k] = vy; this.vz[k] = vz;
    this.vol[k] = vol; this.top[k] = topVol; this.r[k] = Math.cbrt(vol * 3 / (4 * Math.PI));
    this.bounced[k] = 0; this.seed[k] = (this.serial++ * 2654435761) >>> 0;
    return true;
  }
  kill(k) {
    const l = --this.n;
    if (k === l) return;
    for (const a of [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.r, this.vol, this.top, this.bounced, this.seed]) a[k] = a[l];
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
        if (ly - 0.5 * r <= g.heightAt(lx, lz)) { g.depositRoll(lx, lz, this.vol[k], this.top[k], 1.4 * r); this.landedVol += this.vol[k]; this.kill(k); landed = true; }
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
          grid.depositRoll(this.px[k], this.pz[k], this.vol[k], this.top[k], 1.4 * r);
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
    return { outer, inner, teeth: [[1.2, -0.02], (bi.tooth_tip || [1.528, 0.04]).slice(), [1.2, 0.12]], width: 2 * bi.half_width, sideWidth: bi.width_over_side_cutters || 2 * bi.half_width + 0.14 };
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
    this.lipLocal = [1.528, 0.04];                                        // tooth tips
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
    this.fill = 0; this.fillTop = 0;                         // loose m3 carried, and how much of it is topsoil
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
  updateHold() {
    this.capHold = this._hold(Math.tan(SOIL.holdDeg * D2R), false);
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
const _o = { loose: 0, top: 0, bank: 0 };
export function bucketStep(bk, grid, clods, dt, prev) {
  const B = bk.basis();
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
  bk.Pprev = P.slice();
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

  // footprint of the cutting shape on the grid
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9;
  for (const p of bk.env) for (const s of [-bk.halfSide, bk.halfSide]) {
    const w = bk.toWorld(p[0], p[1], s, B);
    minX = Math.min(minX, w[0]); maxX = Math.max(maxX, w[0]); minZ = Math.min(minZ, w[2]); maxZ = Math.max(maxZ, w[2]); minY = Math.min(minY, w[1]);
  }
  const cx0 = Math.max(0, Math.floor((minX - grid.x0) / grid.dx)), cx1 = Math.min(grid.nx - 1, Math.ceil((maxX - grid.x0) / grid.dx));
  const cz0 = Math.max(0, Math.floor((minZ - grid.z0) / grid.dx)), cz1 = Math.min(grid.nz - 1, Math.ceil((maxZ - grid.z0) / grid.dx));
  let bankCut = 0, looseCut = 0, pushed = 0, contact = false, buried = 0;
  if (cx0 <= cx1 && cz0 <= cz1) {
    const hits = [];
    let overlapAny = false;
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const i = grid.idx(cx, cz), h = grid.surf(i);
      if (h < minY) continue;
      const col = bk.column(grid.wx(cx), grid.wz(cz), B);
      if (!col) continue;
      const amt = Math.min(h, col[1]) - col[0];
      if (amt > buried) buried = amt;
      if (amt > 1e-6) { hits.push(i, amt); overlapAny = true; }
    }
    contact = overlapAny;
    if (overlapAny) {
      // push direction: horizontal lip motion, else straight out from the bucket
      let hx = vl[0], hz = vl[2], hl = Math.hypot(hx, hz);
      const mask = new Set();
      for (let k = 0; k < hits.length; k += 2) mask.add(hits[k]);
      for (let k = 0; k < hits.length; k += 2) {
        const i = hits[k], amt = hits[k + 1];
        grid.removeTop(i, amt, _o);
        bankCut += _o.bank; looseCut += _o.loose - _o.bank * SOIL.swell;
        // in the ground the surrounding soil holds the load in, so a tilted bucket still fills its whole hollow
        let room = Math.max(0, (scoop ? Math.max(bk.cap, bk.struck) : bk.cap) - bk.fill);
        let toBucket = scoop ? Math.min(room, _o.loose) : 0;
        if (toBucket > 0) {
          const f = _o.top / _o.loose;
          bk.fill += toBucket; bk.fillTop += toBucket * f;
        }
        const rest = _o.loose - toBucket;
        if (rest > 1e-12) {
          const f = _o.top / _o.loose;
          // walk out of the footprint along the push direction and drop it there
          let cx = i % grid.nx, cz = (i / grid.nx) | 0;
          let dxp, dzp;
          if (hl > 1e-3) { dxp = hx / hl; dzp = hz / hl; }
          else { const c = bk.toWorld(0.6, 0.5, 0, B); dxp = grid.wx(cx) - c[0]; dzp = grid.wz(cz) - c[2]; const l = Math.hypot(dxp, dzp) || 1; dxp /= l; dzp /= l; }
          let fx = cx, fz = cz, j = i;
          for (let s = 1; s < 60; s++) {
            const nxc = Math.round(cx + dxp * s), nzc = Math.round(cz + dzp * s);
            if (!grid.inside(nxc, nzc)) break;
            fx = nxc; fz = nzc; j = grid.idx(fx, fz);
            if (!mask.has(j)) break;
          }
          // spread it like a small dozer berm (never all into one cell, which made spikes)
          grid.depositRoll(grid.wx(fx) + dxp * 0.05, grid.wz(fz) + dzp * 0.05, rest, rest * f, 0.18);
          pushed += rest;
        }
      }
    }
  }

  // digging resistance, soil wedge maths (the "fundamental earthmoving equation" the pro sims use, simplified):
  // F = width x (soil weight x depth^2 x N_gamma + cohesion x depth x N_c), depth = how deep the bucket is buried.
  // Clay till's cohesion is what makes a deep bite stall; loose dirt only pushes back by its weight.
  const W = bk.W, gB = SOIL.bankDensity * 9.81, gLo = gB / SOIL.swell;
  const cut = bankCut + Math.max(0, looseCut) / SOIL.swell;
  let F = 0;
  if (contact && cut > 0) {
    // depth of the teeth below the ground they are about to cut (the ground under the bucket is already cut away)
    let ax = lip[0], az = lip[2];
    if (sp > 1e-3) { ax += vl[0] / sp * 0.15; az += vl[2] / sp * 0.15; }
    buried = Math.max(0, grid.heightAt(ax, az) - lip[1]);
    const bankShare = bankCut / cut, d = Math.min(1.5, buried);
    const gam = gLo + (gB - gLo) * bankShare, coh = SOIL.cohesionTill * bankShare;
    F = W * (gam * d * d * 1.6 + coh * d * 2.8);
    if (!scoop) F *= 1.3;   // shoving with the back of the bucket is harder than cutting with the teeth
  }
  bk.force = F;
  bk.forceSmooth += (F - bk.forceSmooth) * (1 - Math.exp(-dt / 0.15));

  // spill whatever the bucket can't hold (limited by how fast dirt can pour out of the mouth)
  bk.updateHold();
  const QMAX = 0.75 * bk.W;   // loose m3 per second out of the mouth (0.9 through a 1.2 m mouth)
  bk.contact = contact;
  if (!contact && bk.fill > bk.capHold + 1e-9) {
    // dirt doesn't leave all at once: the more it's over, the faster it slides off (damp clay hangs on a moment)
    const over = bk.fill - bk.capHold, rate = Math.min(QMAX, over * 4 + (bk.edges.mouthUp < -0.3 ? QMAX : 0));
    const out = Math.min(over, rate * dt);
    spill(bk, clods, out, B, vl);
  }
  return bk.forceSmooth;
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
    const r = 0.045 + rand() * 0.06;
    let v = (4 / 3) * Math.PI * r * r * r;
    if (v > bk.spillCarry) v = bk.spillCarry;
    if (bk.fill <= 0) break;
    v = Math.min(v, bk.fill);
    const f = bk.fill > 0 ? bk.fillTop / bk.fill : 0;
    // where it leaves: along the mouth when tipped right over, else over the lower edge
    let lx, ly;
    if (pour) { const t = rand(); lx = bk.E1[0] + (bk.E2[0] - bk.E1[0]) * t; ly = bk.E1[1] + (bk.E2[1] - bk.E1[1]) * t; }
    else { const E = e.w1 < e.w2 ? bk.E1 : bk.E2; lx = E[0]; ly = E[1]; }
    const lz = (rand() - 0.5) * (bk.W - 2 * r);
    const off = 0.06;
    const p = bk.toWorld(lx + bk.nOut[0] * off, ly + bk.nOut[1] * off, lz, B);
    const no = bk.vecToWorld(bk.nOut[0], bk.nOut[1], B);
    const jit = () => (rand() - 0.5) * 0.25;
    if (sideShare > 0 && rand() < sideShare) {   // off the top of the heap, over the downhill side plate, flung sideways
      const t = rand(), s = bk.sideDown, h = 0.08 + rand() * 0.2, ez = B.ez;
      const q = bk.toWorld(bk.E1[0] + (bk.E2[0] - bk.E1[0]) * t + bk.nOut[0] * h, bk.E1[1] + (bk.E2[1] - bk.E1[1]) * t + bk.nOut[1] * h, s * (bk.halfSide + r), B);
      if (!clods.spawn(q[0], q[1], q[2], vp[0] + ez[0] * s * 0.6 + jit(), vp[1] + jit(), vp[2] + ez[2] * s * 0.6 + jit(), v, v * f)) break;
    } else if (!clods.spawn(p[0], p[1], p[2], vp[0] + no[0] * 0.4 + jit(), vp[1] + no[1] * 0.4 + jit(), vp[2] + no[2] * 0.4 + jit(), v, v * f)) break;
    bk.fill -= v; bk.fillTop = Math.max(0, bk.fillTop - v * f);
    bk.spillCarry -= v;
  }
  if (bk.fill < 1e-12) { bk.fill = 0; bk.fillTop = 0; }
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
