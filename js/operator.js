// Scripted operator for the excavator: aims the teeth with the inverse solver and works the levers through the same
// flow-limited hydraulics a player gets, so its cycle times are honest.
const wrap = (a) => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };

export class AutoOperator {
  constructor(ex, grid, bucket, opt = {}) {
    Object.assign(this, { ex, grid, bucket });
    this.dig = opt.dig || { heading: 0, r0: 6.7, r1: 4.6, bite: 0.41 };
    // a face a few buckets wide: lanes side by side (degrees of swing off the dig heading, ~a bucket width apart at the bite)
    this.lanes = opt.lanes || [0, 9, -9]; this.lane = 0; this.digH = this.dig.heading; this.bite = this.dig.bite; this.bites = [];
    this.dump = opt.dump || { heading: 90, r: 5.8, height: 3.3 };
    this.carryCurl = opt.carryCurl ?? 95;   // how far the bucket is curled while carrying (holds best against the swing)
    this.on = true; this.pass = 0; this.seg = -1; this.segT = 0; this.t = 0; this.phase = 'start';
    this.lv = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    this.log = []; this.biteAt = null; this.lastCycle = null; this.target = null;
    this.truck = opt.truck || null; this.onHonk = null; this.dest = 'pile'; this.destPose = null;
    this.called = false; this.stopHonked = false; this.goHonked = false; this.truckWas = null;
    this.heaped = bucket.maxCapacity().heaped; this.kgPerBucket = this.heaped * 1600 * 0.95;   // what one good bucket of loose dirt weighs (this bucket's own shape)
  }
  honk() { if (this.onHonk) this.onHonk(); else if (this.truck) this.truck.honk(); }
  // world point -> swing angle and reach from this machine
  polar(W) {
    const ex = this.ex, h = ex.heading * Math.PI / 180, dx = W[0] - ex.pos[0], dz = W[2] - ex.pos[2];
    const f = dx * Math.cos(h) - dz * Math.sin(h), l = -dx * Math.sin(h) - dz * Math.cos(h);
    return { swing: Math.atan2(l, f) * 180 / Math.PI, r: Math.hypot(f, l) };
  }
  // where this bucket goes: the truck if it's sitting ready and has room, else the spoil pile
  chooseDest() {
    const T = this.truck, P = this.dump, kgPerBucket = this.kgPerBucket;
    if (T && T.state === 'loading' && T.loadKg() + kgPerBucket <= T.p.payload * 1.02 && !T.isFull()) {
      const W = T.lowSpot(), q = this.polar(W);
      if (q.r < 9.2) { this.dest = 'truck'; this.destPose = { swing: q.swing, r: q.r, tipY: W[1] + 1.45 }; return; }
    }
    this.dest = 'pile';
    this.destPose = { swing: P.heading, r: P.r, tipY: this.groundAt(P.r, P.heading) + P.height };
  }
  // horn signals, the way an operator works a truck
  signals() {
    const T = this.truck; if (!T) return;
    if (T.state === 'waiting' && this.truckWas !== 'waiting') { this.called = false; this.stopHonked = false; this.goHonked = false; }
    this.truckWas = T.state;
    if (T.state === 'waiting' && !this.called) { this.called = true; this.honk(); }
    if (T.state === 'backing' && !this.stopHonked && T.v < -0.3 && T.boxDistance() - T.stopDistance() <= T.p.loadAt) { this.stopHonked = true; this.honk(); }
    if (T.state === 'loading' && !this.goHonked && this.bucket.fill < 0.02 && (T.loadKg() + this.kgPerBucket > T.p.payload * 1.02 || T.isFull()) && this.phase !== 'dump') { this.goHonked = true; this.honk(); }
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
      { name: 'swing to the cut, bucket open', tol: 4, clear: -15, go: () => { me.pickLane(); return me.aim(me.digH, D.r0, me.groundAt(D.r0, me.digH) + 0.7, -15); } },
      { name: 'bite in', tol: 1.5, cap: 0.4, go: () => { me.g0 = me.floor(me.digH); me.biteStart(); return me.aim(me.digH, D.r0 - 0.15, me.g0 - me.bite, -5); } },
      { name: 'pull the arm in', tol: 1.5, cap: 0.3, go: () => me.aim(me.digH, D.r1, me.g0 - me.bite - 0.05, 50) },
      { name: 'curl and break out', tol: 3, cap: 0.6, go: () => me.aim(me.digH, D.r1 - 0.25, Math.max(me.groundAt(D.r1, me.digH), me.g0) + 0.45, me.carryCurl) },
      { name: `lift and swing to the ${me.dest}`, tol: me.dest === 'truck' ? 0.6 : 4, still: me.dest === 'truck', go: () => { me.loadAtLift = me.bucket.fill; me.chooseDest(); const d = me.destPose; return me.aim(d.swing, d.r, d.tipY, me.carryCurl); } },
      { name: 'dump', tol: 3, min: 0.7, empty: true, go: () => { me.loadAtDump = me.bucket.fill; const d = me.destPose; return me.aim(d.swing, d.r + (me.dest === 'truck' ? 0.8 : 0.3), d.tipY + 0.4, -60); } },   // dirt leaves from the mouth, ~0.8 m inside the teeth
    ];
  }
  // the pose that keeps the teeth where they are (reach) but never lower than: where they are now, 0.5 m over the ground
  // along the rest of the swing, 0.5 m over the truck box walls while over the box
  clearHold(swing, curl) {
    const ex = this.ex, bk = this.bucket, L = bk.lipWorld(bk.basis()), q = this.polar(L), s0 = ex.q.swing;
    let y = L[1];
    for (let k = 0; k <= 6; k++) y = Math.max(y, this.groundAt(q.r, s0 + wrap(swing - s0) * k / 6) + 0.5);
    const Tk = this.truck;
    if (Tk && Tk.visible) {
      const G = Tk.bed, b = Tk.bedSpec, top = Math.max(b.wallTop, b.headTop ?? b.wallTop) + 0.5;
      for (const W of [L, bk.P]) {
        const B = Tk.toBox(...W), m = 0.8;
        if (B[0] > G.wx(0) - m && B[0] < G.wx(G.nx - 1) + m && B[2] > G.wz(0) - m && B[2] < G.wz(G.nz - 1) + m) y = Math.max(y, Tk.boxToWorld(B[0], top, B[2])[1]);
      }
    }
    return this.aim(swing, q.r, y, curl);
  }
  // switched back on after the player had the levers: carry on from what the machine is doing, not from the top
  // (a loaded bucket goes to the truck or pile; teeth in the ground curl and break out; else swing to the cut)
  resume() {
    const bk = this.bucket, L = bk.lipWorld(bk.basis());
    let s = 0;
    if (bk.fill > 0.15) s = 4;
    else if (L[1] < this.grid.heightAt(L[0], L[2]) - 0.02) { s = 3; this.g0 = Math.min(this.g0 ?? L[1], L[1]); }
    this.on = true; this.seg = s; this.segT = 0;
    this.target = this.segments()[s].go(); this.phase = this.segments()[s].name;
  }
  // the lane floor: the ground along the drag line, averaged (the bite is taken below this, so a lane cut before still gives
  // a full-depth bite rather than skimming its own old floor)
  floor(h) {
    const D = this.dig; let s = 0;
    for (let k = 0; k <= 6; k++) s += this.groundAt(D.r1 + (D.r0 - D.r1) * k / 6, h);
    return s / 7;
  }
  // next lane: the one with the most dirt left (highest floor), taking them in turn when level, so the face comes down flat
  pickLane() {
    const n = this.lanes.length, f = this.lanes.map((a) => this.floor(this.dig.heading + a)), top = Math.max(...f);
    for (let k = 1; k <= n; k++) { const i = (this.lane + k) % n; if (f[i] >= top - 0.1) { this.lane = i; break; } }
    this.digH = this.dig.heading + this.lanes[this.lane]; this.bite = this.bites[this.lane] ?? this.bite;
  }
  biteStart() {
    if (this.biteAt !== null) this.lastCycle = this.t - this.biteAt;
    this.biteAt = this.t;
  }
  step(dt) {
    if (!this.on) return this.lv;
    this.t += dt; this.segT += dt;
    this.signals();
    const S = this.segments();
    if (this.seg < 0) { this.seg = 0; this.segT = 0; this.target = S[0].go(); this.phase = S[0].name; }
    const ex = this.ex, q = ex.q, cur = S[this.seg];
    let T = this.target;
    // swinging back to the cut: hold the bucket up clear of the truck box and the ground, lower only once lined up
    if (cur.clear && Math.abs(wrap(T.swing - q.swing)) > 10) T = this.clearHold(T.swing, cur.clear);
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
    const settled = worst < cur.tol && Math.abs(ex.swingRate) < (cur.still ? 1.5 : 6);   // over a truck: hold dead still before dumping
    const emptied = !cur.empty || this.bucket.fill < 0.02;
    if ((settled && emptied && this.segT >= (cur.min || 0)) || this.segT > 15) {
      if (cur.name === 'dump') {
        this.log.push({ pass: this.pass + 1, loadAtLift: this.loadAtLift, loadAtDump: this.loadAtDump, t: this.t, cycle: this.lastCycle, dest: this.dest, lane: this.lane });
        // thin bucket: bite deeper in this lane next time; overfull (loose dirt fell in): shallower (each lane learns its own)
        const want = this.heaped * 0.97;
        this.bite = this.bites[this.lane] = Math.max(0.25, Math.min(0.65, this.bite * want / Math.max(0.4, this.loadAtLift)));
      }
      this.seg++;
      if (this.seg >= S.length) { this.seg = 0; this.pass++; }
      this.segT = 0;
      this.target = S[this.seg].go();
      this.phase = this.segments()[this.seg].name;   // named after go(), which may pick truck or pile
    }
    return lv;
  }
}
