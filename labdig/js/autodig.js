// Bucket mover (hydraulics stand-in for stage 1) and the automatic dig cycle used by the page and the tests.
const D2R = Math.PI / 180;

export class BucketRig {
  constructor(bucket) {
    this.bk = bucket;
    this.T = bucket.P.slice();      // target pin position
    this.Tcurl = bucket.curl;       // target curl (deg)
    this.vmax = 1.3;                // m/s pin speed (a 20 t excavator's bucket moves ~1-2 m/s)
    this.curlRate = 75;             // deg/s
    this.Fmax = 140e3;              // N: bucket breakout force class of a 20 t excavator
    this.slow = 1;
    this.amax = 2.5;                // m/s2: hydraulics ramp up/down over ~0.5 s
    this.curlAcc = 220;             // deg/s2
    this.v = [0, 0, 0]; this.vc = 0;
  }
  step(dt) {
    const bk = this.bk;
    // digging resistance slows the bucket like a loaded hydraulic pump (stalls near full force)
    this.slow = Math.max(0.06, Math.min(1, 1 - bk.forceSmooth / this.Fmax));
    // pin: speeds up and brakes at a hydraulic-like rate instead of jumping to full speed
    const d = [this.T[0] - bk.P[0], this.T[1] - bk.P[1], this.T[2] - bk.P[2]], L = Math.hypot(...d);
    const want = Math.min(this.vmax * this.slow, Math.sqrt(2 * this.amax * L) * 0.9);
    const dv = [0, 0, 0];
    for (let i = 0; i < 3; i++) dv[i] = (L > 1e-6 ? d[i] / L * want : 0) - this.v[i];
    const dvl = Math.hypot(...dv), mdv = this.amax * dt;
    for (let i = 0; i < 3; i++) this.v[i] += dvl > mdv ? dv[i] / dvl * mdv : dv[i];
    for (let i = 0; i < 3; i++) bk.P[i] += this.v[i] * dt;
    if (L < 0.004 && Math.hypot(...this.v) < 0.05) { for (let i = 0; i < 3; i++) { bk.P[i] = this.T[i]; this.v[i] = 0; } }
    // curl: same idea
    const dc = this.Tcurl - bk.curl;
    const wantC = Math.sign(dc) * Math.min(this.curlRate * this.slow, Math.sqrt(2 * this.curlAcc * Math.abs(dc)) * 0.9);
    const mca = this.curlAcc * dt;
    this.vc += Math.max(-mca, Math.min(mca, wantC - this.vc));
    bk.curl += this.vc * dt;
    if (Math.abs(dc) < 0.3 && Math.abs(this.vc) < 3) { bk.curl = this.Tcurl; this.vc = 0; }
  }
  near(tol = 0.03, ctol = 2) {
    const bk = this.bk;
    return Math.hypot(this.T[0] - bk.P[0], this.T[1] - bk.P[1], this.T[2] - bk.P[2]) < tol && Math.abs(this.Tcurl - bk.curl) < ctol;
  }
}

// pin position that puts the tooth tips at `tip` for a given curl (yaw kept)
export function pinForTip(bk, tip, curl) {
  const a = -(curl + 90) * D2R, ca = Math.cos(a), sa = Math.sin(a), cy = Math.cos(bk.yaw), sy = Math.sin(bk.yaw);
  const [lx, ly] = bk.lipLocal;
  const x1 = lx * ca - ly * sa, y1 = lx * sa + ly * ca;
  return [tip[0] - x1 * cy, tip[1] - y1, tip[2] + x1 * sy];
}

// A scripted operator: dig a strip, curl, lift, carry to the pile, dump, come back, a little deeper each pass.
export class AutoDig {
  constructor(rig, grid, opt = {}) {
    this.rig = rig; this.grid = grid;
    this.dig = opt.dig || { x: 2.4, z: -1.2, len: 1.7, bite: 0.32 };
    this.dump = opt.dump || { x: -2.6, z: 2.2, y: 2.7 };
    this.pass = 0; this.seg = -1; this.t = 0; this.segT = 0; this.log = [];
    this.on = true;
    this.phase = 'start';
    this.loadAtLift = 0;
  }
  surf(x, z) { return this.grid.heightAt(x, z); }
  // each segment: [name, setup()->void, done()->bool, min seconds]
  segments() {
    const r = this.rig, bk = r.bk, D = this.dig, P = this.dump, self = this;
    const xs = D.x - (this.pass % 3) * 0.0, z = D.z + ((this.pass % 2) ? 0.0 : 0.0);
    return [
      ['open over the cut', () => { const h = self.surf(xs, z); r.Tcurl = -20; r.T = pinForTip(bk, [xs, h + 0.5, z], -20); }, () => r.near(0.05, 3), 0],
      ['bite in', () => { const h = self.surf(xs, z); r.Tcurl = -10; r.T = pinForTip(bk, [xs - 0.15, h - D.bite, z], -10); }, () => r.near(0.04, 3), 0],
      // end the drag curled to 50 deg: at 40 the bucket only holds ~0.71 m3, so cut dirt past that was pushed ahead (as operator.js)
      ['drag toward the machine', () => { const h = self.surf(xs, z); self.hStart = h; r.Tcurl = 50; r.T = pinForTip(bk, [xs - D.len, h - D.bite - 0.05, z], 50); }, () => r.near(0.05, 3), 0],
      ['curl and break out', () => { const h = self.surf(xs - D.len, z); r.Tcurl = 92; r.T = pinForTip(bk, [xs - D.len - 0.25, Math.max(h, self.hStart) + 0.55, z], 92); }, () => r.near(0.06, 3), 0],
      ['lift', () => { r.T = [bk.P[0], P.y, bk.P[2]]; }, () => r.near(0.06, 3), 0],
      ['carry to the pile', () => { self.loadAtLift = bk.fill; r.T = [P.x, P.y, P.z]; }, () => r.near(0.06, 3), 0],
      ['dump', () => { self.loadAtDump = bk.fill; r.Tcurl = -75; }, () => r.near(0.06, 3) && bk.fill < 1e-4, 0.6],
      ['back', () => { r.Tcurl = -20; }, () => r.near(0.06, 3), 0],
    ];
  }
  step(dt) {
    if (!this.on) return;
    this.t += dt; this.segT += dt;
    const S = this.segments();
    if (this.seg < 0) { this.seg = 0; this.segT = 0; S[0][1](); this.phase = S[0][0]; }
    const cur = S[this.seg];
    const timeout = this.segT > 12;
    if ((cur[2]() && this.segT >= cur[3]) || timeout) {
      if (cur[0] === 'dump') this.log.push({ pass: this.pass + 1, loadAtLift: this.loadAtLift, loadAtDump: this.loadAtDump, t: this.t });
      this.seg++;
      if (this.seg >= S.length) { this.seg = 0; this.pass++; }
      this.segT = 0;
      const S2 = this.segments();
      S2[this.seg][1]();
      this.phase = S2[this.seg][0];
    }
  }
}
