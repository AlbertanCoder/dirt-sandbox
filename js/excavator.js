// Excavator: joints, bucket linkage, hydraulic cylinders, pump flow sharing, swing and tracks. No three.js here.
// Angles in degrees. glTF axes: x forward, y up, z to the machine's right. Conventions (rig_vN.json from the machine
// session): swing +deg turns left (about +Y); boom +deg raises; stick +deg swings in; bucket +deg curls.
const D2R = Math.PI / 180;
const rot = (x, y, deg) => { const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R); return [x * c - y * s, x * s + y * c]; };

// Pin positions straight out of the model file (each relative to the body it hangs on)
export function rigFromGltf(json, rigJson = null) {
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
  };
}

export class Excavator {
  constructor(rig) {
    this.rig = rig;
    this.q = { swing: 0, boom: 20, stick: 95, bucket: 95 };
    this.pos = [0, 0, 0]; this.heading = 0;          // tracks: where the machine sits, which way it faces (deg, +left)
    this.swingRate = 0;
    this.trackV = [0, 0];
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
    this.trackMax = 1.58;    // m/s (published 5.7 km/h)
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
    return Math.max(12, Math.min(45, this.slewTorque / I / D2R));   // never above 45 (swing valve); the floor only guards odd input
  }
  // stand still: valves shut, swing and tracks stopped (Start over)
  stopMotion() {
    for (const k in this.spool) this.spool[k] = 0;
    this.swingRate = 0; this.trackV[0] = 0; this.trackV[1] = 0; this.flowUse = 0; this.oil = 0; this.ask = 0;
    this.swingAcc = this.slewAcc();
  }

  // one physics step. levers in -1..1: boom (+up), stick (+in), bucket (+curl), swing (+left), left/right tracks (+fwd).
  // slow: 0..1 from digging resistance (stalls the digging functions when the bite is too hard)
  step(dt, lv, slow = 1) {
    const sp = this.spool;
    for (const k in sp) { const r = dt / this.spoolTime[k]; sp[k] += Math.max(-r, Math.min(r, Math.max(-1, Math.min(1, lv[k] || 0)) - sp[k])); }
    let demand = 0;   // L/min the valves ask for
    for (const k in this.weight) {
      const u = k in sp ? sp[k] : lv[k] || 0;
      demand += Math.abs(u) * (this.cyl[k] ? this.cyl[k].oil[u > 0 ? 0 : 1] : this.weight[k] * this.pumpLpm);
    }
    const share = demand > this.pumpLpm ? this.pumpLpm / demand : 1;
    this.ask = demand / this.pumpLpm; this.flowUse = Math.min(1, this.ask); this.oil = Math.min(demand, this.pumpLpm);
    for (const j of ['boom', 'stick', 'bucket']) {
      const u = sp[j] * share;
      if (Math.abs(u) < 1e-3) continue;
      const c = this.cyl[j], end = c.Lend[u > 0 ? 0 : 1], left = Math.abs(end - this.cylLen(j, this.q[j]));
      const k = Math.abs(u) * slow * Math.max(0.15, Math.min(1, left / this.cushion));   // end cushion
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
    const a = slowing ? (plug ? this.swingBrake + (this.swingPlug - this.swingBrake) * opp : this.swingBrake) : ls * sr < 0 ? 0 : this.swingAcc;
    this.swingRate += Math.max(-a * dt, Math.min(a * dt, want - sr));
    if (sr * this.swingRate < 0 && plug) this.swingRate = 0;   // plugged to a stop: speeds up the other way next step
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
    const L = [1.528, 0.04], pin = this.houseToWorld(P[0], P[1], z);   // tooth tips in the bucket frame (as Bucket.lipLocal)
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
  ik(tipX, tipY, curl, lip = [1.528, 0.04], swing = this.q.swing) {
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
    const Dc = Math.max(Math.abs(L1 - L2) + 0.01, Math.min(L1 + L2 - 0.01, D));
    const reach = D <= L1 + L2 - 0.01;
    dx *= Dc / D; dy *= Dc / D; D = Dc;
    const phi = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)))) / D2R;
    const boomDir = Math.atan2(dy, dx) / D2R + phi;
    const boom = boomDir - d1;
    const Sx = B[0] + L1 * Math.cos(boomDir * D2R), Sy = B[1] + L1 * Math.sin(boomDir * D2R);
    const stickDir = Math.atan2(B[1] + dy - Sy, B[0] + dx - Sx) / D2R;
    const stick = boom - (stickDir - d2);
    const bucket = boom - stick - a;
    const R = r.ranges;
    const inRange = boom >= R.boom[0] && boom <= R.boom[1] && stick >= R.stick[0] && stick <= R.stick[1] && bucket >= R.bucket[0] && bucket <= R.bucket[1];
    return { boom, stick, bucket, reach, inRange };
  }
}
