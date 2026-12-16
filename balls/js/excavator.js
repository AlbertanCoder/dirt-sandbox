// Excavator: joints, bucket linkage, hydraulic cylinders, pump flow sharing, swing and tracks. No three.js here.
// Angles in degrees. glTF axes: x forward, y up, z to the machine's right. Conventions (rig_vN.json from the machine
// session): swing +deg turns left (about +Y); boom +deg raises; stick +deg swings in; bucket +deg curls.
const D2R = Math.PI / 180;
const rot = (x, y, deg) => { const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R); return [x * c - y * s, x * s + y * c]; };
// a 3 x 3 linear solve (Cramer); null when it has no single answer
function solve3(A, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(A); if (!(Math.abs(d) > 1e-14)) return null;
  return [0, 1, 2].map((k) => det(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / d);
}

// Pin positions straight out of the model file (each relative to the body it hangs on)
export function rigFromGltf(json, rigJson = null, data = null) {
  const N = json.nodes;
  const node = (re) => {
    const n = N.find((m) => (typeof re === 'string' ? m.name === re : re.test(m.name)));
    if (!n) throw new Error(`model is missing ${re}`);
    return n.translation || [0, 0, 0];
  };
  const lk = (rigJson && rigJson.excavator && rigJson.excavator.bucket_linkage) || {};
  // default ranges reproduce the published working range of the 20 t machine this is sized from (dig depth 6.73 m, reach 9.77 m at ground)
  const ranges = { boom: [-47, 58], stick: [15, 155], bucket: [0, 160] };
  if (rigJson && rigJson.excavator) for (const p of rigJson.excavator.pivots) {
    const k = { EX_BoomPivot: 'boom', EX_StickPivot: 'stick', EX_BucketPivot: 'bucket' }[p.name];
    if (k) ranges[k] = p.deg_range;
  }
  return {
    house: node('EX_HousePivot'), boom: node('EX_BoomPivot'), stick: node('EX_StickPivot'), bucket: node('EX_BucketPivot'),
    boomCylA: node(/^EX_boomcyl.*pinA$/), boomCylB: node(/^EX_boomcyl.*pinB$/),
    stickCylA: node(/^EX_stickcyl.*pinA$/), stickCylB: node(/^EX_stickcyl.*pinB$/),
    bucketCylA: node(/^EX_bucketcyl.*pinA$/),
    guidePin: node(/^EX_guide_link.*_pin$/), powerPin: node(/^EX_power_link.*_pin$/),
    guideM: lk.guide_m || 0.628, powerM: lk.power_m || 0.617,
    ranges,
    // the tooth tips in the bucket's own frame (EX_BucketPivot, x along the bucket, y up): what the levers aim. From the
    // machines session's game data (bucket_interior.tooth_tip) when given, or a rig file that carries it
    lip: ((data && data.bucket_interior && data.bucket_interior.tooth_tip) || (rigJson && rigJson.excavator && rigJson.excavator.tooth_tip) || [1.528, 0.04]).slice(0, 2),
  };
}

export class Excavator {
  constructor(rig) {
    this.rig = rig;
    this.q = { swing: 0, boom: 20, stick: 95, bucket: 95 };
    this.pos = [0, 0, 0]; this.heading = 0;          // tracks: where the machine sits, which way it faces (deg, +left)
    this.swingRate = 0;
    this.trackV = [0, 0];
    this.trackCmd = [0, 0];   // the speed each track's lever asks for (after pump sharing): its motor's oil, moving or stalled
    this.knock = 0;          // m/s: how fast steel was closing on the truck when a lever was last stopped by it (js/collide.js sets it, the page reads and clears it)
    // full-stroke times of a typical 20 t excavator (seconds): [toward +deg, toward -deg]. Boom up 4.45 s: both pumps
    // (2 x 207 L/min) filling two 125 mm boom cylinders over the model's 1.246 m stroke; boom down is quicker (gravity)
    this.strokeTime = { boom: [4.45, 2.6], stick: [3.4, 2.8], bucket: [2.7, 2.0] };
    this.swingMax = 66;      // deg/s (about 11 rpm)
    // swing speed-up: the swing motor's torque over what it has to turn (see slewAcc), so a full bucket held far out speeds
    // up less than half as fast as an empty one tucked in. 83 kN m: published slew torque of the 20 t machine this is sized from
    this.slewTorque = 83e3;  // N m
    this.loadKg = () => 0;   // kg of dirt in the bucket: the game points this at its bucket
    this.swingAcc = this.slewAcc();   // deg/s^2 right now: 45 tucked in and empty, about 20 with 1.4 t and the pin 7.3 m out
    this.swingBrake = 55;    // deg/s^2 with the lever let go (swing brake valve): stops a full-speed swing in about 40 deg
    this.swingPlug = 90;     // deg/s^2 with the lever pushed the other way: about 24 deg
    // the dirt the bucket must be shoved through to swing (N m against +swing, -swing: js/footing.js swingDirt, set each
    // step); swingHeld: the motor pushing at its most and the dirt holding it (relief, for the engine); swingLoad 0..1 how
    // much of the motor's torque the dirt takes
    this.swingSoil = [0, 0]; this.swingHeld = false; this.swingLoad = 0;
    // two travel speeds (the owner, 2 Dec): the travel motors' two settings, slow and strong or fast. want: the operator's
    // choice (T, a phone button); gear: what the motors are in now (in fast they shift themselves to slow under load:
    // js/footing.js TRAVEL); trackMax: the top track speed right now, m/s, eased between the two as the motors shift
    this.travel = { want: 'fast', gear: 'fast', slow: 0.92, fast: 1.58, hard: 0, easy: 0, shifts: 0 };   // published 3.3 and 5.7 km/h
    this.trackMax = this.travel.fast;
    // spin turn: two 3.7 m tracks scraped sideways on firm ground take about 55 kN each; with about 96 kW at the tracks
    // the turning part of the track speed tops out near 0.85 m/s (a full circle in about 9 s, not 5)
    this.turnMax = 0.85;     // m/s
    this.gauge = 2.39;       // track centre to centre (published 2390)
    // pump oil: two pumps of 207 L/min. Each function asks for the oil it really needs at full lever (cylinders: bore x rod
    // speed, worked out below); when the levers together ask for more than 414 L/min, everything slows in proportion.
    this.pumpLpm = 414;
    this.bore = { boom: [0.125, 0.090, 2], stick: [0.135, 0.100, 1], bucket: [0.120, 0.085, 1] };   // bore, rod (m), how many
    this.pump = 1.0;         // whole pump flow; weights below are each function's full-lever oil as a share of it
    this.weight = { boom: 1, stick: 1, bucket: 0.5, swing: 0.45, left: 0.5, right: 0.5 };   // swing motor ~186 L/min, one pump per track
    this.flowUse = 0; this.oil = 0;   // share of the pumps in use (0..1), and L/min going to the machine right now
    this.ask = 0;            // what the levers ask for as a share of the pumps (over 1: everything shares)
    // cushioned starts and stops: each valve spool follows its lever at a limited rate (seconds from shut to wide open),
    // and each cylinder eases off over the last 50 mm of its stroke (end cushion) instead of slamming into the stop
    this.spool = { boom: 0, stick: 0, bucket: 0, swing: 0 };
    this.spoolTime = { boom: 0.5, stick: 0.4, bucket: 0.25, swing: 0.3 };
    // closing (a lever let go, or eased back) is quicker, as the spool's centring springs are on a real one: shut in
    // 'close' s from however far open it is, at half that rate over the last 'soft' of it (a soft finish, no jerk). the owner,
    // 2 Dec (answer 13): it stops like a real one; at the 0.5 s it shut in, the boom ran on 5 deg after letting go
    this.spoolClose = { close: 0.12, soft: 0.15 };
    this.cushion = 0.05;     // m of stroke
    // how hard each joint may slow into its stop (deg/s^2): about 0.5 g at the bucket pin (boom ~7 m to it, arm 2.9 m)
    this.stopAcc = { boom: 40, stick: 60, bucket: 300 };
    this.Fmax = 125e3;      // N: published bucket breakout force of the 20 t machine this is sized from
    // cylinder stroke and rod speed in each direction, from the real pin geometry
    this.cyl = {};
    for (const j of ['boom', 'stick', 'bucket']) {
      const [lo, hi] = this.rig.ranges[j];
      let Lmin = 1e9, Lmax = -1e9;
      for (let a = lo; a <= hi; a += 0.5) { const L = this.cylLen(j, a); Lmin = Math.min(Lmin, L); Lmax = Math.max(Lmax, L); }
      const stroke = Lmax - Lmin;
      this.cyl[j] = { Lmin, Lmax, stroke, v: [stroke / this.strokeTime[j][0], stroke / this.strokeTime[j][1]] };
      // oil (L/min) at full lever toward +deg / -deg: pushing the rod out fills the full bore, pulling it in only the ring
      const [bore, rod, n] = this.bore[j], full = n * Math.PI * bore * bore / 4, ring = full - n * Math.PI * rod * rod / 4;
      const m = (lo + hi) / 2, out = this.cylLen(j, m + 1) > this.cylLen(j, m);   // does +deg push the rod out?
      this.cyl[j].oil = [this.cyl[j].v[0] * (out ? full : ring) * 60000, this.cyl[j].v[1] * (out ? ring : full) * 60000];
      this.weight[j] = this.cyl[j].oil[0] / this.pumpLpm;
      this.cyl[j].Lend = [this.cylLen(j, hi), this.cylLen(j, lo)];   // cylinder length at the +deg / -deg stop
      // where the linkage leverage runs out near a stop (arm fully out, bucket fully curled) the joint would whip round at
      // several times its normal speed; hold it to 1.5 x its mid-range speed, like the real end cushions and valves do
      this.cyl[j].wMax = [1.5 * this.jointRate(j, 1, m), 1.5 * this.jointRate(j, -1, m)];
    }
  }

  // bucket linkage: link pin where the guide link (on the stick) meets the power link (on the bucket)
  linkPin(kappa) {
    const r = this.rig, [bx, by] = r.bucket, [ex, ey] = rot(r.powerPin[0], r.powerPin[1], -kappa);
    const px = bx + ex, py = by + ey, gx = r.guidePin[0], gy = r.guidePin[1];
    const dx = px - gx, dy = py - gy, d = Math.hypot(dx, dy) || 1e-9;
    const a = (r.guideM * r.guideM - r.powerM * r.powerM + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r.guideM * r.guideM - a * a));
    const mx = gx + a * dx / d, my = gy + a * dy / d;
    const c1 = [mx - h * dy / d, my + h * dx / d], c2 = [mx + h * dy / d, my - h * dx / d];
    return c1[1] > c2[1] ? c1 : c2;        // the upper one
  }
  cylLen(j, a) {
    const r = this.rig;
    if (j === 'boom') { const [x, y] = rot(r.boomCylB[0], r.boomCylB[1], a); return Math.hypot(r.boom[0] + x - r.boomCylA[0], r.boom[1] + y - r.boomCylA[1]); }
    if (j === 'stick') { const [x, y] = rot(r.stickCylB[0], r.stickCylB[1], -a); return Math.hypot(r.stick[0] + x - r.stickCylA[0], r.stick[1] + y - r.stickCylA[1]); }
    const p = this.linkPin(a); return Math.hypot(p[0] - r.bucketCylA[0], p[1] - r.bucketCylA[1]);
  }
  // how fast a joint turns at full lever right now (deg/s), from rod speed and the cylinder's leverage
  jointRate(j, dir, a = this.q[j]) {
    const dL =Math.abs(this.cylLen(j, a + 0.25) - this.cylLen(j, a - 0.25)) / 0.5;
    return this.cyl[j].v[dir > 0 ? 0 : 1] / Math.max(dL, 1e-4);
  }
  // how hard the swing motor can speed the house up right now (deg/s^2): its torque over the inertia about the swing centre
  // of the upper structure (9550 kg with counterweight and cab, turning radius about 1.6 m), the boom with its cylinders
  // (1980 kg), the arm with its cylinder, the bucket cylinder and links (1300 kg) and the bucket and its dirt (860 kg +
  // load, about 0.6 m past the bucket pin), each at its distance out right now (mass split: physics_data_v2.json)
  slewAcc() {
    const r = this.rig, q = this.q, b = q.boom * D2R, k = (q.boom - q.stick) * D2R, z2 = r.boom[2] * r.boom[2];
    const sx = r.boom[0] + r.stick[0] * Math.cos(b) - r.stick[1] * Math.sin(b);   // boom tip (arm pivot), m out
    const px = sx + r.bucket[0] * Math.cos(k) - r.bucket[1] * Math.sin(k);         // bucket pin
    const rb = (r.boom[0] + sx) / 2, ra = (sx + px) / 2, rk = px + 0.6, load = Math.max(0, this.loadKg() || 0);
    const I = 9550 * 1.6 * 1.6 + 1980 * (rb * rb + z2 + r.stick[0] * r.stick[0] / 12) + 1300 * (ra * ra + z2 + r.bucket[0] * r.bucket[0] / 12)
      + (860 + load) * (rk * rk + z2);
    this.slewI = I;   // kg m2 (the dirt's torque on the swing slows it by its share of this)
    return Math.max(12, Math.min(45, this.slewTorque / I / D2R));   // never above 45 (swing valve); the floor only guards odd input
  }
  // stand still: valves shut, swing and tracks stopped (Start over)
  stopMotion() {
    for (const k in this.spool) this.spool[k] = 0;
    this.swingRate = 0; this.trackV[0] = 0; this.trackV[1] = 0; this.flowUse = 0; this.oil = 0; this.ask = 0; this.swingSoil = [0, 0]; this.swingHeld = false; this.swingLoad = 0;
    this.swingAcc = this.slewAcc();
    const T = this.travel; T.gear = T.want; T.hard = 0; T.easy = 0; this.trackMax = T[T.gear];   // the motors in the chosen speed
  }
  // the operator picks the travel speed: 'slow' or 'fast' (no argument: the other one). Slow is at once; fast too, unless
  // the motors are working hard right then: then when the work eases (js/footing.js TRAVEL)
  setTravel(want) { const T = this.travel; T.want = want === 'slow' || want === 'fast' ? want : T.want === 'fast' ? 'slow' : 'fast'; if (T.want === 'slow') T.gear = 'slow'; T.easy = T.want === 'fast' ? Infinity : 0; return T.want; }

  // one physics step. levers in -1..1: boom (+up), stick (+in), bucket (+curl), swing (+left), left/right tracks (+fwd).
  // slow: 0..1 from digging resistance (stalls the digging functions when the bite is too hard)
  step(dt, lv, slow = 1) {
    const sp = this.spool;
    const SC = this.spoolClose, cf = this.closeFrom || (this.closeFrom = {});
    for (const k in sp) {
      const t = Math.max(-1, Math.min(1, lv[k] || 0)), v = sp[k];
      if (SC && v !== 0 && (t * v <= 0 || Math.abs(t) < Math.abs(v))) {   // (spoolClose null: closes at the opening rate, as before 2 Dec)
        // closing: over SC.close s whatever it is open (cf: how far open it was as this close began; from half lever it shut
        // in half the time and stopped the part with a jolt, checker 2 Dec; a lever coming back over a few steps, a key or a
        // thumb stick, must not start it slowly), its last SC.soft of that at half rate (a soft finish)
        const to = t * v > 0 ? t : 0, left = Math.abs(to - v);
        if (!(cf[k] > 0)) cf[k] = Math.abs(v);
        const span = cf[k], r = dt * span / SC.close * (left < SC.soft * span ? 0.5 : 1);
        sp[k] = left <= r ? to : v + Math.sign(to - v) * r;
        if (sp[k] === to) cf[k] = 0;
      } else { cf[k] = 0; const r = dt / this.spoolTime[k]; sp[k] += Math.max(-r, Math.min(r, t - v)); }
    }
    let demand = 0;   // L/min the valves ask for
    for (const k in this.weight) {
      const u = k in sp ? sp[k] : lv[k] || 0;
      demand += Math.abs(u) * (this.cyl[k] ? this.cyl[k].oil[u > 0 ? 0 : 1] : this.weight[k] * this.pumpLpm);
    }
    // the pumps turn with the engine (rpmShare: its speed over its working speed, from js/main.js): every function's oil,
    // and so its speed, goes with the engine's speed, as on a real one (its economy mode is slower for that). So at
    // auto-idle a lever grabbed starts the machine at about half speed and it speeds up as the engine revs; lugged down
    // under a hard load it goes a little slower. (Unset in the tests' own worlds: 1)
    const fs = Math.max(0.3, Math.min(1, this.rpmShare || 1));
    const share = (demand > this.pumpLpm ? this.pumpLpm / demand : 1) * fs;
    this.ask = demand / this.pumpLpm; this.flowUse = Math.min(1, this.ask); this.oil = Math.min(demand, this.pumpLpm) * fs;
    for (const j of ['boom', 'stick', 'bucket']) {
      const u = sp[j] * share;
      if (Math.abs(u) < 1e-3) continue;
      const c = this.cyl[j], end = c.Lend[u > 0 ? 0 : 1], left = Math.abs(end - this.cylLen(j, this.q[j]));
      // the bucket planted (js/footing.js plantCheck: the machine rests on it): the boom lifts or lets down the machine,
      // not the dirt, so the dig's slowing is not its (it held the boom to 3 deg/s: the machine took seconds to come down).
      // Up, the weight lets it down unslowed; down, it lifts that weight (pl.lim, the push it took), slowed as a dig of that
      // force is (unslowed it reared the front 7 deg on after the lever was let go, and kicked as it planted: checker 2)
      const pl = j === 'boom' && this.foot && this.foot.plant;
      const sl = pl ? (u > 0 ? 1 : Math.max(0.06, Math.min(1, 1 - (pl.lim || 0) / this.Fmax))) : typeof slow === 'number' ? slow : slow[j][u > 0 ? 0 : 1];   // (an object: each joint its own, [the + way, the - way]: js/armfeel.js)
      const k = Math.abs(u) * sl * Math.max(0.15, Math.min(1, left / this.cushion));   // end cushion
      // speed (deg/s) at angle a: lever, leverage and cushions, and never faster than it can ease to a stop before the end
      const [lo, hi] = this.rig.ranges[j], s = Math.sign(u), A = this.stopAcc[j];
      const w = (a) => Math.min(Math.min(c.wMax[u > 0 ? 0 : 1], this.jointRate(j, u, a)) * k, Math.sqrt(2 * A * Math.max(0, s > 0 ? hi - a : a - lo)) + 2);
      const mid = this.q[j] + s * w(this.q[j]) * dt / 2;   // leverage at mid-step: the rod speed holds over the step
      this.q[j] = Math.max(lo, Math.min(hi, this.q[j] + s * w(Math.max(lo, Math.min(hi, mid))) * dt));
    }
    // swing: a hydraulic motor that speeds up, brakes (lever let go) and plugs (lever the other way) at limited rates
    this.swingAcc = this.slewAcc();   // speed-up limit for this reach and load
    const want = sp.swing * share * this.swingMax, sr = this.swingRate, ls = lv.swing || 0;
    // lever (or valve) already the other way: plug, harder the further it is pushed (a touch the other way brakes like letting go)
    const opp = Math.min(1, Math.max(ls * sr < 0 ? Math.abs(ls) : 0, want * sr < 0 ? Math.abs(sp.swing) : 0)), plug = opp > 0;
    // brake/plug rates only when the change slows the swing; a speed-up is the motor's swingAcc, and none at all while the
    // lever is already the other way (the spool still coming back across must not keep pushing the old way)
    const slowing = (want - sr) * sr < 0;
    // the dirt the bucket is in (swingSoil, against the way it turns or the motor would start it): the motor speeds it up
    // only by what it has over the dirt, and keeps its speed only while it has more; what the dirt has over the motor slows
    // it, and on a braked swing all of it helps the brake. More dirt than motor and it stalls there at relief, as a real one
    // does with its bucket in the bank or down in its trench (it swung at full speed through firm ground: checkers, 2 Dec)
    const so = this.swingSoil, d0 = sr !== 0 ? Math.sign(sr) : Math.sign(want), I = this.slewI || 1e9;
    const tq = !so ? 0 : d0 > 0 ? so[0] : d0 < 0 ? so[1] : 0, kD = 1 / I / D2R;   // N m; deg/s^2 per N m
    const free = ls * sr < 0;   // the lever already the other way while the spool comes back across: no push either way
    const a = slowing ? (plug ? this.swingBrake + (this.swingPlug - this.swingBrake) * opp : this.swingBrake) : free ? 0
      : Math.min(this.swingAcc, Math.max(0, this.slewTorque - tq) * kD);
    this.swingRate += Math.max(-a * dt, Math.min(a * dt, want - sr));
    if (sr * this.swingRate < 0 && plug) this.swingRate = 0;   // plugged to a stop: speeds up the other way next step
    const drag = (slowing || free ? tq : Math.max(0, tq - this.slewTorque)) * kD;
    if (drag > 0 && this.swingRate !== 0) this.swingRate = Math.sign(this.swingRate) * Math.max(0, Math.abs(this.swingRate) - drag * dt);
    const pushing = ls * d0 > 0.05;
    this.swingLoad = pushing ? Math.min(1, tq / this.slewTorque) : 0;
    this.swingHeld = pushing && tq >= this.slewTorque && Math.abs(this.swingRate) < 2;
    this.q.swing += this.swingRate * dt;
    if (this.q.swing > 180) this.q.swing -= 360; if (this.q.swing < -180) this.q.swing += 360;
    // tracks (skid steer); the turning part is held to what the engine can scrape round
    const tl = (lv.left || 0) * share * this.trackMax, tr = (lv.right || 0) * share * this.trackMax;
    const turn = Math.max(-this.turnMax, Math.min(this.turnMax, (tl - tr) / 2)), go = (tl + tr) / 2;
    // the same from the levers alone (before pump sharing): the travel brakes bite hard only when a lever comes back or
    // reverses; when other functions take oil the tracks just ease down to the slower speed
    const ul = (lv.left || 0) * this.trackMax, ur = (lv.right || 0) * this.trackMax;
    const uTurn = Math.max(-this.turnMax, Math.min(this.turnMax, (ul - ur) / 2)), uGo = (ul + ur) / 2;
    for (let s = 0; s < 2; s++) {
      const tv = s ? go - turn : go + turn, vs = this.trackV[s], tu = s ? uGo - uTurn : uGo + uTurn;
      const ta = (tu * vs < 0 || Math.abs(tu) < Math.abs(vs) ? 4.0 : 1.2) * dt;   // travel brakes hard as the lever comes back
      this.trackCmd[s] = tv;
      this.trackV[s] += Math.max(-ta, Math.min(ta, tv - this.trackV[s]));
    }
    const v = (this.trackV[0] + this.trackV[1]) / 2, w = (this.trackV[0] - this.trackV[1]) / this.gauge;   // left faster = turn right
    this.heading -= w * dt / D2R;
    const h = this.heading * D2R;
    this.pos[0] += Math.cos(h) * v * dt; this.pos[2] -= Math.sin(h) * v * dt;
  }

  // house-frame (x forward, y up from the house pivot) positions of the stick and bucket pins
  pinsHouse(q = this.q) {
    const r = this.rig, b = r.boom;
    const [sx, sy] = rot(r.stick[0], r.stick[1], q.boom);
    const S = [b[0] + sx, b[1] + sy];
    const [kx, ky] = rot(r.bucket[0], r.bucket[1], q.boom - q.stick);
    return { S, P: [S[0] + kx, S[1] + ky], z: b[2] + r.stick[2] + r.bucket[2] };
  }
  houseToWorld(x, y, z, swing = this.q.swing) {
    if (this.pitch || this.roll) return this.tiltToWorld(x, y, z, swing, 1);
    const a = (this.heading + swing) * D2R, c = Math.cos(a), s = Math.sin(a);
    return [this.pos[0] + x * c + z * s, this.pos[1] + this.rig.house[1] + y, this.pos[2] - x * s + z * c];
  }
  // house frame -> world on a tilted machine (pitch + nose up, roll + right side down, set by js/footing.js); point 0 =
  // a direction only. Same turn as the model root: heading * pitch * roll (three.js Euler 'YZX')
  tiltToWorld(x, y, z, swing, point) {
    const sw = swing * D2R, cs = Math.cos(sw), ss = Math.sin(sw);
    const bx = x * cs + z * ss, by = y + (point ? this.rig.house[1] : 0), bz = -x * ss + z * cs;   // body frame
    const p = (this.pitch || 0) * D2R, r = (this.roll || 0) * D2R, h = this.heading * D2R;
    const y1 = by * Math.cos(r) - bz * Math.sin(r), z1 = by * Math.sin(r) + bz * Math.cos(r);
    const x2 = bx * Math.cos(p) - y1 * Math.sin(p), y2 = bx * Math.sin(p) + y1 * Math.cos(p);
    const X = x2 * Math.cos(h) + z1 * Math.sin(h), Z = -x2 * Math.sin(h) + z1 * Math.cos(h);
    return point ? [this.pos[0] + X, this.pos[1] + y2, this.pos[2] + Z] : [X, y2, Z];
  }
  // what the dirt code needs: bucket pin in the world, its heading, and its curl (0 teeth down, 90 mouth up)
  bucketPose() {
    const { P, z } = this.pinsHouse();
    const a = this.q.boom - this.q.stick - this.q.bucket;
    if (!(this.pitch || this.roll)) return { P: this.houseToWorld(P[0], P[1], z), yaw: (this.heading + this.q.swing) * D2R, curl: -a - 90 };
    // tilted machine: the dirt code's bucket turns only about upright axes (yaw, then curl), so take the yaw from the
    // bucket's tilted side axis and the curl from its tilted tooth line, and move the pin so the tooth tips land exactly
    // where the tilted machine puts them (the bucket body can't lean sideways: within about 0.25 m at 10 deg of roll)
    const ca = Math.cos(a * D2R), sa = Math.sin(a * D2R), sw = this.q.swing;
    const ex = this.tiltToWorld(ca, sa, 0, sw, 0), ey = this.tiltToWorld(-sa, ca, 0, sw, 0), ez = this.tiltToWorld(0, 0, 1, sw, 0);
    const yaw = Math.atan2(ez[0], ez[2]), cy = Math.cos(yaw), sy = Math.sin(yaw);
    const A = Math.atan2(ex[1], ex[0] * cy - ex[2] * sy), cA = Math.cos(A), sA = Math.sin(A);
    const L = this.rig.lip || [1.528, 0.04], pin = this.houseToWorld(P[0], P[1], z);   // tooth tips in the bucket frame (as Bucket.lipLocal)
    const Pw = [0, 1, 2].map((i) => pin[i] + L[0] * (ex[i] - [cA * cy, sA, -cA * sy][i]) + L[1] * (ey[i] - [-sA * cy, cA, sA * sy][i]));
    return { P: Pw, yaw, curl: -A / D2R - 90, pin };
  }

  // level house frame (what houseToWorld means on flat ground: x out along heading + swing, y up from where a level
  // machine's house pivot sits) -> the tilted machine's house frame at that swing: tiltToWorld run backwards. point 0 = a direction
  levelToHouse(x, y, z, swing, point) {
    const sw = swing * D2R, cs = Math.cos(sw), ss = Math.sin(sw), hy = point ? this.rig.house[1] : 0;
    const Lx = x * cs + z * ss, Ly = y + hy, Lz = -x * ss + z * cs;
    const p = (this.pitch || 0) * D2R, r = (this.roll || 0) * D2R;
    const bx = Lx * Math.cos(p) + Ly * Math.sin(p), y1 = -Lx * Math.sin(p) + Ly * Math.cos(p);   // undo the pitch
    const by = y1 * Math.cos(r) + Lz * Math.sin(r), bz = -y1 * Math.sin(r) + Lz * Math.cos(r);   // then the roll
    return [bx * cs - bz * ss, by - hy, bx * ss + bz * cs];
  }

  // inverse: joint angles that put the tooth tips at (x, y) in the house frame with a given curl. On a tilted machine the
  // target is read in the LEVEL frame at `swing` (default: where the house points now), so callers that read the ground in
  // the world keep working: it is moved into the tilted house frame first, and the curl turned by the same tilt
  ik(tipX, tipY, curl, lip = this.rig.lip || [1.528, 0.04], swing = this.q.swing) {
    if (this.pitch || this.roll) {
      const rg = this.rig, T = this.levelToHouse(tipX, tipY, rg.boom[2] + rg.stick[2] + rg.bucket[2], swing, 1);
      const A = -(curl + 90) * D2R, d = this.levelToHouse(Math.cos(A), Math.sin(A), 0, swing, 0);
      let turn = Math.atan2(d[1], d[0]) - A;                            // how far the tilt turns the tooth line (small)
      turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));          // keep the curl on the same turn: never 95 -> -265
      tipX = T[0]; tipY = T[1]; curl -= turn / D2R;
    }
    const r = this.rig, a = -(curl + 90);
    const [lx, ly] = rot(lip[0], lip[1], a);
    const T = [tipX - lx, tipY - ly], B = [r.boom[0], r.boom[1]];
    const L1 = Math.hypot(r.stick[0], r.stick[1]), d1 = Math.atan2(r.stick[1], r.stick[0]) / D2R;
    const L2 = Math.hypot(r.bucket[0], r.bucket[1]), d2 = Math.atan2(r.bucket[1], r.bucket[0]) / D2R;
    let dx = T[0] - B[0], dy = T[1] - B[1], D = Math.hypot(dx, dy);
    // the bucket pin right on the boom foot: no direction to aim (it gave NaN, which would freeze the machine: audit 23.2)
    if (!(D > 1e-6)) { const q = this.q; return { boom: q.boom, stick: q.stick, bucket: q.bucket, reach: false, inRange: false, near: { boom: q.boom, stick: q.stick, bucket: q.bucket } }; }
    const Dc = Math.max(Math.abs(L1 - L2) + 0.01, Math.min(L1 + L2 - 0.01, D));
    const reach = D <= L1 + L2 - 0.01;
    dx *= Dc / D; dy *= Dc / D; D = Dc;
    const phi = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)))) / D2R;
    const boomDir = Math.atan2(dy, dx) / D2R + phi;
    const boom = boomDir - d1;
    const Sx = B[0] + L1 * Math.cos(boomDir * D2R), Sy = B[1] + L1 * Math.sin(boomDir * D2R);
    const stickDir = Math.atan2(B[1] + dy - Sy, B[0] + dx - Sx) / D2R;
    const stick = boom - (stickDir - d2);
    // each angle wrapped to within 180 deg of the middle of its own travel before the range check: the stick came out as
    // -183 for +177, and clamped to its range that sent the arm fully OUT for a target just inside the machine (the teeth
    // 4.9 m off: audit 23.2). Not plain -180..180: the bucket asked to curl to 187 (past its 136 stop, the carry pose over
    // the truck in the page) became -173 and clamped to fully OPEN: the operator reached out with the bucket open and never
    // dumped (Dirt Physics' yardstick, 3 Dec)
    const R = r.ranges, wrap = (v, L) => v - 360 * Math.round((v - 0.5 * (L[0] + L[1])) / 360);
    const boomW = wrap(boom, R.boom), stickW = wrap(stick, R.stick), bucket = wrap(boom - stick - a, R.bucket);
    const inRange = boomW >= R.boom[0] && boomW <= R.boom[1] && stickW >= R.stick[0] && stickW <= R.stick[1] && bucket >= R.bucket[0] && bucket <= R.bucket[1];
    const out = { boom: boomW, stick: stickW, bucket, reach, inRange };
    // out of reach or out of the joints' travel: near is the pose inside the travel that brings the teeth nearest the
    // target (10 cm counts as much as 10 deg of curl), so the arm stretches toward it instead of each joint clamped on
    // its own (they missed by 1.5-2.5 m). A few damped Gauss-Newton steps on the joint angles, kept inside the travel.
    // Only when the boom or stick cannot get there: with just the bucket past its stop the pin is exactly where asked and
    // the bucket curls as far as it goes (the search moved the pin to win curl back: loads landed off the strip, the heap
    // grew against the wall and the arm could not clear it: test_engine, 3 Dec). Worked out only when read (the truck asks
    // ik about 25 times a frame and never reads it: checker, 3 Dec)
    const armIn = boomW >= R.boom[0] && boomW <= R.boom[1] && stickW >= R.stick[0] && stickW <= R.stick[1];
    if (!armIn || !reach) {
      let nr = null;
      Object.defineProperty(out, 'near', { enumerable: true, get: () => nr || (nr = this.ikNear([tipX, tipY], a, lip, R, [boomW, stickW, bucket], d1, d2, L1, L2, B)) });
    }
    return out;
  }
  // (ik's search: the teeth and curl for a pose, in the same level frame; tgt the teeth, a the wanted tooth line angle)
  ikNear(tgt, a, lip, R, start, d1, d2, L1, L2, B) {
    const lim = [R.boom, R.stick, R.bucket], cl = (q) => q.map((v, k) => Math.max(lim[k][0], Math.min(lim[k][1], v)));
    const res = (q) => {
      const bd = (q[0] + d1) * D2R, sd = (q[0] - q[1] + d2) * D2R, aa = q[0] - q[1] - q[2];
      const [lx, ly] = rot(lip[0], lip[1], aa);
      const x = B[0] + L1 * Math.cos(bd) + L2 * Math.cos(sd) + lx, y = B[1] + L1 * Math.sin(bd) + L2 * Math.sin(sd) + ly;
      return [x - tgt[0], y - tgt[1], 0.01 * (aa - a)];
    };
    const cost = (q) => { const e = res(q); return e[0] * e[0] + e[1] * e[1] + e[2] * e[2]; };
    let best = null, bestC = Infinity;
    for (const q0 of [cl(start), lim.map((L) => 0.5 * (L[0] + L[1]))]) {
      let q = q0.slice(), c = cost(q), lam = 1e-3;
      for (let it = 0; it < 40; it++) {
        const e = res(q), J = [0, 1, 2].map((k) => { const h = q.slice(); h[k] += 0.01; const e2 = res(h); return e2.map((v, i) => (v - e[i]) / 0.01); });
        // (J[k][i]: d residual i / d joint k) normal equations (J^T J + lam I) dq = -J^T e, 3 x 3
        const A = [0, 1, 2].map((r) => [0, 1, 2].map((k) => J[r][0] * J[k][0] + J[r][1] * J[k][1] + J[r][2] * J[k][2] + (r === k ? lam : 0)));
        const g = [0, 1, 2].map((r) => -(J[r][0] * e[0] + J[r][1] * e[1] + J[r][2] * e[2]));
        const dq = solve3(A, g); if (!dq) break;
        const qn = cl(q.map((v, k) => v + dq[k])), cn = cost(qn);
        if (cn < c) { const done = c - cn < 1e-10; q = qn; c = cn; lam = Math.max(1e-6, lam * 0.3); if (done) break; } else { lam *= 10; if (lam > 1e6) break; }
      }
      if (c < bestC) { bestC = c; best = q; }
    }
    if (!best) best = cl(start);   // a target so far off every cost is Infinity (it threw): each joint clamped, as before
    return { boom: best[0], stick: best[1], bucket: best[2] };
  }
}
