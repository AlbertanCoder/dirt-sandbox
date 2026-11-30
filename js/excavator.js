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
    // full-stroke times of a typical 20 t excavator (seconds): [toward +deg, toward -deg]
    this.strokeTime = { boom: [3.1, 2.6], stick: [3.4, 2.8], bucket: [2.7, 2.0] };
    this.swingMax = 66;      // deg/s (about 11 rpm)
    this.swingAcc = 22;      // deg/s^2: a 6 t upper structure plus load takes ~2.5 s to reach full swing speed
    this.trackMax = 1.5;     // m/s (5.5 km/h)
    this.gauge = 2.39;       // track centre to centre (published 2390)
    this.pump = 2.0;         // two pumps: about two functions at full speed before they start sharing
    this.weight = { boom: 1, stick: 1, bucket: 0.8, swing: 0.7, left: 1, right: 1 };
    this.flowUse = 0;
    this.Fmax = 125e3;       // N: published bucket breakout force of the 20 t machine this is sized from
    // cylinder stroke and rod speed in each direction, from the real pin geometry
    this.cyl = {};
    for (const j of ['boom', 'stick', 'bucket']) {
      const [lo, hi] = this.rig.ranges[j];
      let Lmin = 1e9, Lmax = -1e9;
      for (let a = lo; a <= hi; a += 0.5) { const L = this.cylLen(j, a); Lmin = Math.min(Lmin, L); Lmax = Math.max(Lmax, L); }
      const stroke = Lmax - Lmin;
      this.cyl[j] = { Lmin, Lmax, stroke, v: [stroke / this.strokeTime[j][0], stroke / this.strokeTime[j][1]] };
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
  jointRate(j, dir) {
    const a = this.q[j], dL = Math.abs(this.cylLen(j, a + 0.25) - this.cylLen(j, a - 0.25)) / 0.5;
    return this.cyl[j].v[dir > 0 ? 0 : 1] / Math.max(dL, 1e-4);
  }

  // one physics step. levers in -1..1: boom (+up), stick (+in), bucket (+curl), swing (+left), left/right tracks (+fwd).
  // slow: 0..1 from digging resistance (stalls the digging functions when the bite is too hard)
  step(dt, lv, slow = 1) {
    let demand = 0;
    for (const k in this.weight) demand += Math.abs(lv[k] || 0) * this.weight[k];
    const share = demand > this.pump ? this.pump / demand : 1;
    this.flowUse = Math.min(1, demand / this.pump);
    for (const j of ['boom', 'stick', 'bucket']) {
      const u = (lv[j] || 0) * share;
      if (Math.abs(u) < 1e-3) continue;
      const rate = this.jointRate(j, u) * Math.abs(u) * slow;
      const [lo, hi] = this.rig.ranges[j];
      this.q[j] = Math.max(lo, Math.min(hi, this.q[j] + Math.sign(u) * rate * dt));
    }
    // swing: a hydraulic motor that speeds up and brakes at a limited rate
    const want = (lv.swing || 0) * share * this.swingMax, da = this.swingAcc * dt;
    this.swingRate += Math.max(-da, Math.min(da, want - this.swingRate));
    this.q.swing += this.swingRate * dt;
    if (this.q.swing > 180) this.q.swing -= 360; if (this.q.swing < -180) this.q.swing += 360;
    // tracks (skid steer)
    for (let s = 0; s < 2; s++) {
      const w = (s ? lv.right : lv.left) || 0, tv = w * share * this.trackMax, ta = 1.2 * dt;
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
    const a = (this.heading + swing) * D2R, c = Math.cos(a), s = Math.sin(a);
    return [this.pos[0] + x * c + z * s, this.pos[1] + this.rig.house[1] + y, this.pos[2] - x * s + z * c];
  }
  // what the dirt code needs: bucket pin in the world, its heading, and its curl (0 teeth down, 90 mouth up)
  bucketPose() {
    const { P, z } = this.pinsHouse();
    const a = this.q.boom - this.q.stick - this.q.bucket;
    return { P: this.houseToWorld(P[0], P[1], z), yaw: (this.heading + this.q.swing) * D2R, curl: -a - 90 };
  }

  // inverse: joint angles that put the tooth tips at (x, y) in the house frame with a given curl
  ik(tipX, tipY, curl, lip = [1.528, 0.04]) {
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
