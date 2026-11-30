// Scripted operator for the excavator: aims the teeth with the inverse solver and works the levers through the same
// flow-limited hydraulics a player gets, so its cycle times are honest.
const wrap = (a) => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };

export class AutoOperator {
  constructor(ex, grid, bucket, opt = {}) {
    Object.assign(this, { ex, grid, bucket });
    this.dig = opt.dig || { heading: 0, r0: 6.7, r1: 4.6, bite: 0.38 };
    this.dump = opt.dump || { heading: 90, r: 5.8, height: 3.3 };
    this.carryCurl = opt.carryCurl ?? 95;   // how far the bucket is curled while carrying (holds best against the swing)
    this.on = true; this.pass = 0; this.seg = -1; this.segT = 0; this.t = 0; this.phase = 'start';
    this.lv = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    this.log = []; this.biteAt = null; this.lastCycle = null; this.target = null;
  }
  groundAt(r, heading) {
    const ex = this.ex, a = (ex.heading + heading) * Math.PI / 180;
    return this.grid.heightAt(ex.pos[0] + Math.cos(a) * r, ex.pos[2] - Math.sin(a) * r);
  }
  aim(swing, r, tipY, curl) {
    const ex = this.ex, s = ex.ik(r, tipY - ex.pos[1] - ex.rig.house[1], curl), R = ex.rig.ranges;
    const c = (v, k) => Math.max(R[k][0], Math.min(R[k][1], v));
    return { swing, boom: c(s.boom, 'boom'), stick: c(s.stick, 'stick'), bucket: c(s.bucket, 'bucket') };
  }
  segments() {
    const D = this.dig, P = this.dump, me = this;
    return [
      { name: 'swing to the cut, bucket open', tol: 4, go: () => me.aim(D.heading, D.r0, me.groundAt(D.r0, D.heading) + 0.7, -15) },
      { name: 'bite in', tol: 1.5, cap: 0.4, go: () => { me.g0 = me.groundAt(D.r0, D.heading); me.biteStart(); return me.aim(D.heading, D.r0 - 0.15, me.g0 - D.bite, -5); } },
      { name: 'pull the arm in', tol: 1.5, cap: 0.3, go: () => me.aim(D.heading, D.r1, me.g0 - D.bite - 0.05, 40) },
      { name: 'curl and break out', tol: 3, cap: 0.6, go: () => me.aim(D.heading, D.r1 - 0.25, Math.max(me.groundAt(D.r1, D.heading), me.g0) + 0.45, me.carryCurl) },
      { name: 'lift and swing to the pile', tol: 4, go: () => { me.loadAtLift = me.bucket.fill; return me.aim(P.heading, P.r, me.groundAt(P.r, P.heading) + P.height, me.carryCurl); } },
      { name: 'dump', tol: 3, min: 0.7, empty: true, go: () => { me.loadAtDump = me.bucket.fill; return me.aim(P.heading, P.r + 0.3, me.groundAt(P.r, P.heading) + P.height + 0.4, -60); } },
    ];
  }
  biteStart() {
    if (this.biteAt !== null) this.lastCycle = this.t - this.biteAt;
    this.biteAt = this.t;
  }
  step(dt) {
    if (!this.on) return this.lv;
    this.t += dt; this.segT += dt;
    const S = this.segments();
    if (this.seg < 0) { this.seg = 0; this.segT = 0; this.target = S[0].go(); this.phase = S[0].name; }
    const ex = this.ex, T = this.target, q = ex.q, cur = S[this.seg];
    // levers: full lever when far, easing off near the target (like an operator feathering the sticks)
    const lv = this.lv;
    let worst = 0;
    for (const j of ['boom', 'stick', 'bucket']) {
      const e = T[j] - q[j];
      worst = Math.max(worst, Math.abs(e));
      const cap = cur.cap || 1;   // digging: the operator feathers the levers so the bucket fills instead of skating
      lv[j] = Math.abs(e) < 0.3 ? 0 : Math.max(-cap, Math.min(cap, e / 8));
    }
    const es = wrap(T.swing - q.swing);
    worst = Math.max(worst, Math.abs(es));
    const want = Math.sign(es) * Math.sqrt(2 * ex.swingAcc * 0.85 * Math.abs(es));
    lv.swing = Math.abs(es) < 0.4 && Math.abs(ex.swingRate) < 2 ? 0 : Math.max(-1, Math.min(1, want / ex.swingMax));
    lv.left = lv.right = 0;
    const settled = worst < cur.tol && Math.abs(ex.swingRate) < 6;
    const emptied = !cur.empty || this.bucket.fill < 0.02;
    if ((settled && emptied && this.segT >= (cur.min || 0)) || this.segT > 15) {
      if (cur.name === 'dump') this.log.push({ pass: this.pass + 1, loadAtLift: this.loadAtLift, loadAtDump: this.loadAtDump, t: this.t, cycle: this.lastCycle });
      this.seg++;
      if (this.seg >= S.length) { this.seg = 0; this.pass++; }
      this.segT = 0;
      this.target = S[this.seg].go();
      this.phase = S[this.seg].name;
    }
    return lv;
  }
}
