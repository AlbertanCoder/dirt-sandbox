// Scripted operator for the excavator: aims the teeth with the inverse solver and works the levers through the same
// flow-limited hydraulics a player gets, so its cycle times are honest.
import { bucketLowPoint } from './footing.js?b=099bf739db';
const wrap = (a) => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };
const TEETH = [1.528, 0.04];   // bucket pin -> tooth tips with the bucket's own axes, when the rig does not say (rig.lip: what Excavator.ik aims with)

// the front going light: past this share of the push that lifts the machine (js/footing.js f.liftShare), or up on its
// bucket, the boom eases up at least this much while digging
const LIGHT = { share: 0.85, boom: 0.35,
  // biting in: the bucket within 'near' m of firm ground (or in it), the boom goes down no faster than 'feather' (the
  // valve needs that much travel to slow from the full 0.4: the push builds within 5 cm of meeting it); the push
  // up past 'bite' of what lifts the machine and the teeth are in (hard ground met). Driven down at the full 0.4 the
  // push went from 2 to 54 kN in 4 steps and the valve took 0.2 s to swing back: it planted 6 times in 22 scoops in the
  // page (checker 2, 2 Dec)
  near: 0.45, feather: 0.12, bite: 0.3 };
// holding the floor line: boom lever per metre the teeth are off it, and the most it uses (pulling in; lifting while curling)
const GRADE = { gain: 4, lever: 0.4, lift: 0.6 };
export class AutoOperator {
  constructor(ex, grid, bucket, opt = {}) {
    Object.assign(this, { ex, grid, bucket });
    this.dig = opt.dig || { heading: 0, r0: 6.7, r1: 4.6, bite: 0.41 };
    // a face a few buckets wide: lanes side by side (degrees of swing off the dig heading, ~a bucket width apart at the bite)
    // (fullCurl: the dig as soil (the try-it link) reads the bucket filling as it pulls, bucket.scoopHeld; an operator curls
    // once it is full. Pulled on to the end of the stroke, it ploughed ~0.9 m3 up to 1 m over the teeth and dropped a third
    // of it as it curled out: "exploding in the bucket", the owner 11 Dec. The share of capacity that counts as full)
    this.fullCurl = opt.fullCurl || 0; this.pulledFull = 0;
    this.lanes = opt.lanes || [0, 9, -9]; this.lane = 0; this.digH = this.dig.heading; this.bite = this.dig.bite; this.bites = [];
    this.dump = opt.dump || { heading: 90, r: 5.8, height: 3.3 };
    // how far the bucket is curled while carrying: its mouth rolled back 8 degrees past level (holds best against the
    // swing). Worked out from this bucket's own mouth line, so a differently shaped bucket is carried the same way
    // (the first buckets, whose mouth lay 3 degrees off the pin-to-teeth line, came out at 95)
    this.carryCurl = opt.carryCurl ?? 98.1 + Math.atan2(bucket.E2[1] - bucket.E1[1], bucket.E2[0] - bucket.E1[0]) * 180 / Math.PI;
    // the bite: how much further the bucket is opened for it than the first buckets were (deg, minus = more open). Those
    // had teeth 12 degrees under the pin-to-teeth line and bit at curl -5, teeth first. The real scoop's teeth run 51
    // degrees under (bucket.prof.toothDeg), so at -5 it goes in heel first for the first 0.7 s: it wants about -39 here.
    // NOT switched on: the extra bucket travel through the slow dig steps costs 3 s a cycle (19 -> 22.5 s, measured).
    // To do with the next bucket shape: open for the bite only, and let the pull start before the curl catches up.
    this.toothTurn = opt.toothTurn ?? 0;
    this.tuckTilt = opt.tuckTilt ?? 15;   // carrying with the arm tucked in: see tucked()
    this.boxAim = Object.assign({ over: 1.7, out: 1.25 }, opt.boxAim);   // tipping into a truck: teeth end this high over the side wall, this far past the
    // middle (measured: the pour then lands centred across the box; 1.15 for the first buckets, 1.25 for the scoop with the
    // truck 6.0 m out: 0.11 m3 off the near side and 0.17 off the far side a load, against 0.72 and 0.05 at 1.15)
    this.on = true; this.pass = 0; this.seg = -1; this.segT = 0; this.t = 0; this.phase = 'start';
    this.lv = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    this.log = []; this.biteAt = null; this.lastCycle = null; this.target = null;
    this.truck = opt.truck || null; this.onHonk = null; this.dest = 'pile'; this.destPose = null;
    // (the owner 10 Dec: the first bucket went on the side pile while the truck drove in, "I don't know what that's about"; his
    // pick: wait for the truck. It digs at once; a bucket full before the truck is loading is held up over the
    // cut, 40 s at most (it digs ahead, audit 10 Dec). opt.waitTruck false, ?opwait=0: the old way)
    this.waitTruck = opt.waitTruck ?? true; this.waitT = 0; this.holdT = 0;
    this.called = false; this.stopHonked = false; this.goHonked = false; this.truckWas = null;
    this.placeN = 0; this.bumps0 = this.truck ? this.truck.bumps : 0;
    if (this.truck) this.truck.canReach = this.canReach = (W) => this.reaches(W);   // the truck's driver knows how far this arm reaches
    this.heaped = bucket.maxCapacity().heaped; this.kgPerBucket = this.heaped * 1600 * 0.95;   // what one good bucket of loose dirt weighs (this bucket's own shape)
  }
  honk() { if (this.onHonk) this.onHonk(); else if (this.truck) this.truck.honk(); }
  // world point -> swing angle and reach from this machine
  polar(W) {
    const ex = this.ex, h = ex.heading * Math.PI / 180, dx = W[0] - ex.pos[0], dz = W[2] - ex.pos[2];
    const f = dx * Math.cos(h) - dz * Math.sin(h), l = -dx * Math.sin(h) - dz * Math.cos(h);
    return { swing: Math.atan2(l, f) * 180 / Math.PI, r: Math.hypot(f, l) };
  }
  // Loading a truck, the way an operator does it: carry the curled bucket until its pin hangs over the strip, hold the boom
  // and stick still and just open the bucket. The two tooth targets for that (reach, height): carried curled, and tipped
  // with the teeth ending `over` metres above the side wall top (W: the strip, in the world, at the wall top).
  overBox(W, over = this.boxAim.over) {
    const q = this.polar(W), A = (c) => -(c + 90) * Math.PI / 180, a1 = A(-60), a0 = A(this.carryCurl);
    const TT = this.ex.rig.lip || TEETH, lip = (a) => [TT[0] * Math.cos(a) - TT[1] * Math.sin(a), TT[0] * Math.sin(a) + TT[1] * Math.cos(a)];   // pin -> teeth
    const t = lip(a1), c = lip(a0), tip = [q.r + this.boxAim.out, W[1] + over];   // the teeth end this far past the strip's middle
    return { swing: q.swing, r: q.r, carry: [tip[0] - t[0] + c[0], tip[1] - t[1] + c[1]], tip };
  }
  // can the arm hold the bucket over this spot (world, on the box at its wall top): the pose inside the boom's and stick's
  // travel (the bucket's own travel only sets how far it curls and opens)
  reaches(W) {
    const ex = this.ex, R = ex.rig.ranges, d = this.overBox(W), s = ex.ik(d.tip[0], d.tip[1] - ex.pos[1] - ex.rig.house[1], -60, undefined, d.swing);
    return s.reach && s.boom >= R.boom[0] && s.boom <= R.boom[1] && s.stick >= R.stick[0] && s.stick <= R.stick[1];
  }
  // a truck on its way in to be loaded: called and coming (comingOnly), or backing in and stopping too
  truckNear(comingOnly = false) {
    const T = this.truck; if (!T || T.visible === false || T.loadKg() + this.kgPerBucket > T.p.payload * 1.02) return false;
    if (T.state === 'coming' || (T.state === 'waiting' && this.called)) return true;
    return !comingOnly && (T.state === 'backing' || T.state === 'stopping');
  }
  // where this bucket goes: the truck if it's sitting ready and has room the arm can reach, else the spoil pile
  chooseDest() {
    const T = this.truck, P = this.dump, kgPerBucket = this.kgPerBucket, ok = this.canReach;
    if (T && !this.skipTruck && T.state === 'loading' && T.loadKg() + kgPerBucket <= T.p.payload * 1.02) {
      const W = T.lowSpot(ok);
      if (W && T.room >= T.p.fullRoom) { this.dest = 'truck'; this.destPose = this.overBox(W); return; }
    }
    if (this.waitTruck && !this.skipTruck && this.holdT < 40 && this.truckNear()) {
      const D = this.dig, y = Math.max(this.groundAt(D.r1, this.digH), this.g0 ?? -1e9) + 1.6;
      this.dest = 'wait'; this.destPose = { swing: this.digH, r: D.r1 - 0.4, carry: [D.r1 - 0.4, y], tip: [D.r1 - 0.1, y + 0.4] }; return;
    }
    this.dest = 'pile';
    const y = this.groundAt(P.r, P.heading) + P.height;
    this.destPose = { swing: P.heading, r: P.r, carry: [P.r, y], tip: [P.r + 0.3, y + 0.4] };
  }
  // horn signals, the way an operator works a truck
  signals() {
    const T = this.truck; if (!T) return;
    if (T.state === 'waiting' && this.truckWas !== 'waiting') { this.called = false; this.goHonked = false; }
    if (T.state !== this.truckWas && (T.state === 'coming' || T.state === 'backing')) { this.stopHonked = false; this.goHonked = false; }   // a new back-in: new stop and send signals
    this.truckWas = T.state;
    if (T.state === 'waiting' && !this.called) { this.called = true; this.placeN = 0; this.bumps0 = T.bumps; this.honk(); }
    // stop it where the load area comes level with where he wants it, allowing for the driver's reaction and braking
    if (T.state === 'backing' && !this.stopHonked && T.v < -0.3 && T.spotGap() <= T.stopDistance()) { this.stopHonked = true; this.honk(); }
    if (T.state === 'loading' && !this.goHonked && this.bucket.fill < 0.02 && T.loadKg() >= 1000 && (T.loadKg() + this.kgPerBucket > T.p.payload * 1.02 || T.isFull(undefined, this.canReach)) && this.phase !== 'dump') { this.goHonked = true; this.honk(); }
    // an empty truck standing where the arm cannot work its whole box (stopped short, backed past, the machine moved): honk
    // it into place, as an operator would. Twice at most for one call-in, and never after it has backed into the machine
    // (the machine is standing in its way: honking it in again would only hit it again)
    if (T.state === 'loading' && !T.pending && T.loadKg() < 1000 && !T.inPlace() && T.bumps === this.bumps0 && this.placeN < 2 && this.t - (this.placeT ?? -99) > 4) { this.placeT = this.t; this.placeN++; this.honk(); }
  }
  groundAt(r, heading) {
    const ex = this.ex, a = (ex.heading + heading) * Math.PI / 180;
    return this.grid.heightAt(ex.pos[0] + Math.cos(a) * r, ex.pos[2] - Math.sin(a) * r);
  }
  aim(swing, r, tipY, curl) {
    const ex = this.ex, s = ex.ik(r, tipY - ex.pos[1] - ex.rig.house[1], curl), R = ex.rig.ranges;
    const c = (v, k) => Math.max(R[k][0], Math.min(R[k][1], v));
    const q = s.near || s;   // out of reach or travel: the nearest pose the arm can take (audit 23.2), not each joint clamped
    return { swing, boom: c(q.boom, 'boom'), stick: c(q.stick, 'stick'), bucket: c(q.bucket, 'bucket') };
  }
  segments() {
    const D = this.dig, P = this.dump, me = this;
    return [
      { name: 'swing to the cut, bucket open', tol: 4, clear: -15 + me.toothTurn, go: () => { me.pickLane(); return me.aim(me.digH, D.r0, me.groundAt(D.r0, me.digH) + 0.7, -15 + me.toothTurn); } },
      { name: 'bite in', tol: 1.5, cap: 0.4, go: () => { me.g0 = me.floor(me.digH); me.biteStart(); return me.aim(me.digH, D.r0 - 0.15, me.g0 - me.bite, -5 + me.toothTurn); } },
      { name: 'pull the arm in', tol: 1.5, cap: 0.3, grade: true, go: () => { me.dragY = me.g0 - me.bite - 0.05; return me.aim(me.digH, D.r1, me.dragY, D.pullCurl ?? 50); } },
      { name: 'curl and break out', tol: 3, cap: 0.6, guard: true, go: () => me.aim(me.digH, D.r1 - 0.25, Math.max(me.groundAt(D.r1, me.digH), me.g0) + 0.45, me.carryCurl) },
      { name: me.dest === 'wait' ? 'lift and wait for the truck' : `lift and swing to the ${me.dest}`, tol: me.dest === 'truck' ? 0.6 : 4, still: me.dest === 'truck', lift: true, go: () => { me.loadAtLift = me.bucket.fill; me.chooseDest(); const d = me.destPose; return me.tucked(me.aim(d.swing, d.carry[0], d.carry[1], me.carryCurl)); } },
      // the arm goes out only once the bucket is lined up (a bucket carried at arm's length rolls forward and spills)
      { name: `reach out over the ${me.dest}`, tol: 1.5, still: me.dest === 'truck', go: () => { const d = me.destPose; return me.aim(d.swing, d.carry[0], d.carry[1], me.carryCurl); } },
      { name: 'dump', tol: 3, min: 0.7, empty: true, go: () => { me.loadAtDump = me.bucket.fill; const d = me.destPose; return (me.tipPose = me.aim(d.swing, d.tip[0], d.tip[1], -60)); } },
    ];
  }
  // Carrying a full bucket: the same boom height as the pose it is going to, but with the arm tucked in far enough that the
  // bucket, curled as far as its cylinder goes, still sits with its mouth rolled back (carryCurl). A bucket whose cylinder
  // can hold it level at arm's length (the first models) needs no tuck and gets the pose back unchanged.
  // Only part-way in (tuckTilt: the mouth may sit this many degrees forward of level on the swing, far short of where dirt
  // leaves): tucked right in, the bucket hung at wall height beside the truck and crossed its near wall with centimetres
  // to spare as the arm went out; part-way, it arrives already above the wall and has a short reach left.
  tucked(T) {
    const R = this.ex.rig.ranges, curl = this.carryCurl - 8.1 - this.tuckTilt;
    if (Math.min(R.stick[1], Math.max(T.stick, curl + 90 - R.bucket[1] + T.boom)) <= T.stick + 0.5) return T;
    // and the boom 4 degrees higher than it will tip at: tucked, the bucket's lowest corner was only 0.16 m over the side wall
    // for the strips by the tail (measured); this makes it about half a metre, and the reach-out brings the boom back down
    const boom = Math.min(this.boomTop(), T.boom + 4), stick = Math.min(R.stick[1], Math.max(T.stick, curl + 90 - R.bucket[1] + boom));
    return { swing: T.swing, boom, stick, bucket: Math.max(R.bucket[0], Math.min(R.bucket[1], boom - stick + this.carryCurl + 90)) };
  }
  boomTop() { return this.ex.rig.ranges.boom[1] - 0.5; }
  // a loaded bucket down inside the truck's box, below its walls (the player left it there and switched auto dig on)
  lowInBox() {
    const Tk = this.truck; if (!Tk || !Tk.visible) return false;
    return this.overWalls() < -0.1 && this.bucketPts().some((W) => Tk.hits(W[0], W[2], 0));
  }
  // how far the bucket's lowest steel is above the truck's walls where it is (m): the lowest corner of the bucket's own
  // outline as it is turned now; against the side wall top, or the headboard top within a metre of the box's front
  overWalls() {
    const Tk = this.truck, bk = this.bucket, b = Tk.bedSpec, L = bk.lipWorld(bk.basis()), P = bk.P;
    const a = -(bk.curl + 90) * Math.PI / 180, sa = Math.sin(a), ca = Math.cos(a), front = Tk.bed.wx(Tk.bed.nx - 1);
    let low = Infinity; for (const c of bk.env) low = Math.min(low, c[0] * sa + c[1] * ca);
    low += P[1];
    const byHead = Tk.toBox(L[0], L[1], L[2])[0] > front - 1 || Tk.toBox(P[0], P[1], P[2])[0] > front - 1;
    // the wall top at the rim nearest the teeth and nearest the pin (the higher): a truck leaning on its tyres has walls
    // that are not level (the rim: the box's point nearest them on its outline, so never the wall-top line carried on past it)
    const top = byHead ? Math.max(b.wallTop, b.headTop ?? 0) : b.wallTop, G = Tk.bed, sh = Tk.shape || (Tk.shape = Tk.boxShape());
    const rim = (W) => {
      const q = Tk.toBox(W[0], W[1], W[2]), x = Math.min(G.wx(G.nx - 1), Math.max(G.wx(0), q[0]));
      let c = sh.col[G.cellX(x)]; if (!c) for (const d of sh.col) if (d && (!c || d.hw > c.hw)) c = d;   // (a cross row all steel: the widest)
      const z = c ? c.zm + Math.min(c.hw, Math.max(-c.hw, q[2] - c.zm)) : q[2];
      return Tk.boxToWorld(x, top, z)[1];
    };
    return low - Math.max(rim(L), rim(P));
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
  // the bucket seen from above: its teeth, its pin and the middle of its body
  bucketPts() { const bk = this.bucket, L = bk.lipWorld(bk.basis()), P = bk.P; return [L, P, [(L[0] + P[0]) / 2, (L[1] + P[1]) / 2, (L[2] + P[2]) / 2]]; }
  // is any of it over the truck (or within 0.9 m of its sides)?
  overTruck() { const Tk = this.truck; return !!Tk && Tk.visible && this.bucketPts().some((W) => Tk.hits(W[0], W[2], 0.9)); }
  // swinging a full bucket to the truck: stay out beside the truck until the bucket is up over its side walls, then come in
  // over the top (an operator lifts as he swings, and waits the last moment if the boom is not up yet)
  holdShort(T) {
    const Tk = this.truck, bk = this.bucket, ex = this.ex;
    if (!Tk || !Tk.visible) return T;
    if (this.overWalls() >= 0.2) return T;
    const s0 = ex.q.swing, d = wrap(T.swing - s0), sg = Math.sign(d), pts = this.bucketPts().map((W) => this.polar(W));
    for (let a = 0; a <= Math.abs(d); a += 2) {
      for (const q of pts) {
        const th = (ex.heading + q.swing + sg * a) * Math.PI / 180;
        if (Tk.hits(ex.pos[0] + Math.cos(th) * q.r, ex.pos[2] - Math.sin(th) * q.r, 0.9)) return Object.assign({}, T, { swing: s0 + sg * Math.max(0, a - 2) });
      }
    }
    return T;
  }
  // switched back on after the player had the levers: carry on from what the machine is doing, not from the top
  // (a loaded bucket goes to the truck or pile; teeth in the ground curl and break out; else swing to the cut)
  resume() {
    const bk = this.bucket, L = bk.lipWorld(bk.basis());
    let s = 0;
    if (bk.fill > 0.15) s = 4;
    else if (L[1] < this.grid.heightAt(L[0], L[2]) - 0.02) { s = 3; this.g0 = Math.min(this.g0 ?? L[1], L[1]); }
    this.dragY = undefined;   // the floor line of a pull from before the player took over is not this one (checker)
    this.on = true; this.seg = s; this.segT = 0; this.rose = this.rising = false;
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
  // how high the bucket's lowest point is over the firm ground under it (m; minus: in it). Opened to bite, its heel
  // meets the ground before the teeth do (10 to 23 cm before, in the page); the loose dirt on top gives way
  teethOverFirm() {
    const g = this.grid, L = bucketLowPoint(this.ex);
    if (!g || !g.bank || !L) return Infinity;
    // across its width: the side corners meet a lane's uncut wall first (the push came from them, the middle 9 to 14 cm up)
    const ex = this.ex, a = (ex.q.swing + ex.heading) * Math.PI / 180, lx = Math.sin(a), lz = Math.cos(a), hs = this.bucket.halfSide || 0.6;
    let top = -Infinity;
    for (let k = -2; k <= 2; k++) {
      const x = L[0] + lx * hs * k / 2, z = L[2] + lz * hs * k / 2, ix = Math.round((x - g.x0) / g.dx), iz = Math.round((z - g.z0) / g.dx);
      if (ix >= 0 && iz >= 0 && ix < g.nx && iz < g.nz) top = Math.max(top, g.bank[g.idx(ix, iz)]);
    }
    return L[1] - top;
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
    // (leaving a truck: boom and stick stay where they tipped, the open bucket rides out level over the box, until it is clear of the truck)
    if (cur.clear && Math.abs(wrap(T.swing - q.swing)) > 10) T = this.dest === 'truck' && this.tipPose && this.overTruck() ? Object.assign({}, this.tipPose, { swing: T.swing }) : this.clearHold(T.swing, cur.clear);
    if (cur.still) {
      const T0 = T; T = this.holdShort(T);
      // held beside the truck with the boom already where it was asked and the bucket still not over the wall: lift some more
      if (T !== T0 && T0 === this.target && Math.abs(T0.boom - q.boom) < 1 && Math.abs(ex.swingRate) < 0.5 && T0.boom < this.boomTop()) { this.target = Object.assign({}, T0, { boom: Math.min(this.boomTop(), T0.boom + 20 * dt) }); T = Object.assign({}, T, { boom: this.target.boom }); }
    }
    // first straight up and out of a truck's box (never sideways through its wall), then the swing
    // (once per step: it rises until the bucket is 0.3 m over the walls or the boom is right up, then carries on as usual)
    if (cur.lift && !this.rose) {
      if (!this.rising && this.lowInBox()) this.rising = true;
      if (this.rising) { if (this.overWalls() >= 0.3 || q.boom >= this.boomTop() - 0.5) { this.rising = false; this.rose = true; } else T = { swing: q.swing, boom: this.boomTop(), stick: q.stick, bucket: T.bucket }; }
    }

    // the floor line (pulling the arm in, curling out): how far the bucket's lowest point is above it; curling out with
    // the boom held up at the line (its pose wanted it lower), the boom counts as there: the curl's end pose and the line
    // balanced at a dead lever and the curl sat 15 s (checker's engine test)
    const lo = (cur.grade || cur.guard) && this.dragY !== undefined ? bucketLowPoint(ex) : null;
    const gErr = lo ? lo[1] - this.dragY : (cur.grade || cur.guard) && this.dragY !== undefined ? this.bucket.lipWorld(this.bucket.basis())[1] - this.dragY : null;
    const held = cur.guard && gErr !== null && gErr < 0.03 && T.boom < q.boom;
    // levers: full lever when far, easing off near the target (like an operator feathering the sticks)
    const lv = this.lv;
    let worst = 0;
    for (const j of ['boom', 'stick', 'bucket']) {
      const e = T[j] - q[j];
      if (!((cur.grade || held) && j === 'boom')) worst = Math.max(worst, Math.abs(e));   // pulling in, the boom follows the floor line (below)
      const cap = cur.cap || 1;   // digging: the operator feathers the levers so the bucket fills instead of skating
      lv[j] = Math.abs(e) < 0.3 ? 0 : Math.max(-cap, Math.min(cap, e / 8));
    }
    const es = wrap(T.swing - q.swing);
    worst = Math.max(worst, Math.abs(es));
    const want = Math.sign(es) * Math.sqrt(2 * ex.swingAcc * 0.85 * Math.abs(es));
    lv.swing = Math.abs(es) < 0.4 && Math.abs(ex.swingRate) < 2 ? 0 : Math.max(-1, Math.min(1, want / ex.swingMax));
    lv.left = lv.right = 0;
    // over a truck: hold dead still before dumping, and really lined up with the spot (not merely waiting beside the truck)
    const lined = !cur.still || Math.abs(wrap(this.target.swing - q.swing)) < Math.max(cur.tol, 1.5);
    // the front going light (js/footing.js plantCheck: the dirt pushes up on the bucket near what lifts the machine), or
    // already up on its bucket: a good operator eases the boom up and lets the arm dig (it reared the machine 5 to 7 deg
    // on 7 of 8 scoops: checker, 2 Dec; the owner: by hand it lifts like a real one, the operator eases off). Biting in, the
    // teeth are then in as far as this ground lets them: on to pulling the arm in
    // the floor line: pulling the arm in, the boom holds the teeth on it as the arm comes in (moved to its own end pose
    // the boom got there long before the arm and the teeth swung 50 cm under the line in an arc: play-test, 3 Dec); curling
    // and breaking out, the boom lifts whenever the teeth would dip under it (they went 30 cm under)
    if (gErr !== null) {   // (the bucket's lowest point: curled, its belly hangs under the teeth)
      if (cur.grade) lv.boom = Math.max(-GRADE.lever, Math.min(GRADE.lever, -gErr * GRADE.gain));
      else if (held) lv.boom = gErr < 0 ? Math.min(GRADE.lift, -gErr * GRADE.gain * 1.5) : 0;
    }
    const fo = ex.foot, biting = cur.name === 'bite in', share = (fo && fo.liftShare) || 0;
    const light = !!cur.cap && !!fo && (!!fo.plant || share > LIGHT.share);
    if (biting && lv.boom < -LIGHT.feather && this.teethOverFirm() < LIGHT.near) lv.boom = -LIGHT.feather;
    if (light) lv.boom = Math.max(lv.boom, LIGHT.boom);
    const bitten = biting && !!fo && (light || share > LIGHT.bite);
    if (bitten) lv.boom = Math.max(lv.boom, 0);
    const settled = (worst < cur.tol || bitten) && Math.abs(ex.swingRate) < (cur.still ? 1.5 : 6) && lined;
    // (a dump as grains (js/graindump.js) empties the load at once, but the grains take a moment to slide out: wait for
    // them, up to 4 s (wet ones that cling), or they ride back to the dig; 6 Dec)
    const emptied = !cur.empty || (this.bucket.fill < 0.02 && (!(this.bucket.dumpHeld > 0.05) || this.segT > 4));
    if (this.segT > 15 && !lined) {
      // could not get this bucket over the truck (held beside it for 15 s): it goes on the spoil pile, never beside the truck
      this.skipTruck = true; this.rose = this.rising = false; this.seg = S.findIndex((x) => x.lift); this.segT = 0;
      this.target = S[this.seg].go(); this.phase = this.segments()[this.seg].name;
      return lv;
    }
    // (waiting for the truck: over the cut with the bucket open until it backs in; full and held up until it is loading)
    if (this.waitTruck && !this.skipTruck) {
      // (no standing at the cut with the bucket open while the truck drives in: the game opened on ~10 s of a still picture.
      // It digs ahead and holds the full bucket up over the cut until the truck is in, as an operator does. Audit 10 Dec, H5-1)
      if (this.dest === 'wait') {
        this.holdT += dt;
        if (!this.truckNear() || this.holdT >= 40) { this.target = S[this.seg].go(); this.phase = this.segments()[this.seg].name; this.segT = 0; }
        return lv;
      }
    }
    // (the bucket full part-way through the pull: curl now; the share of the stroke left is how much shallower the next
    // bite in this lane goes, so the bucket fills at the end of the stroke as it should)
    const B = this.bucket, full = this.fullCurl > 0 && cur.name === 'pull the arm in' && this.segT > 0.4 && B.fill + (B.scoopHeld || 0) >= this.fullCurl * Math.max(B.cap, B.struck || 0);
    if (this.fullCurl > 0 && cur.name === 'pull the arm in') this.pullLoad = B.fill + (B.scoopHeld || 0);   // (what this bite gathered, read through the pull: the bite's measure below)
    if (full) { const D = this.dig, Lp = bucketLowPoint(this.ex), r = Lp ? Math.hypot(Lp[0] - this.ex.pos[0], Lp[2] - this.ex.pos[2]) : D.r1, gone = (D.r0 - r) / Math.max(0.1, D.r0 - D.r1); this.pulledFull = Math.max(0, Math.min(1, 1 - gone)); }
    if (full || (settled && emptied && this.segT >= (cur.min || 0)) || this.segT > 15) {
      if (cur.name === 'dump') {
        this.log.push({ pass: this.pass + 1, loadAtLift: this.loadAtLift, loadAtDump: this.loadAtDump, t: this.t, cycle: this.lastCycle, dest: this.dest, lane: this.lane, bite: this.bite, full: this.pulledFull });
        // thin bucket: bite deeper in this lane next time; overfull (loose dirt fell in): shallower (each lane learns its own)
        // (the dig as soil: its load counts only once the bucket has curled, and the load at lift read 0 from the 6th pass on,
        // so every bite went to the deepest and ploughed the most dirt past the bucket late in a dig, the owner's "exploding"
        // 11 Dec. There: filled before the end of the stroke, shallower by the share left; short of full at the end, deeper;
        // a quarter at most a pass)
        const want = this.heaped * 0.97, k = this.fullCurl > 0 ? (this.pulledFull > 0 ? 1 - 0.6 * this.pulledFull : Math.min(1.25, this.fullCurl * (this.bucket.struck || this.heaped) / Math.max(0.2, this.pullLoad || 0))) : want / Math.max(0.4, this.loadAtLift);
        this.pulledFull = 0; this.pullLoad = 0;
        this.bite = this.bites[this.lane] = Math.max(this.dig.biteMin ?? 0.25, Math.min(this.dig.biteMax ?? 0.65, this.bite * (this.fullCurl > 0 ? Math.max(0.75, k) : k)));
        this.skipTruck = false; this.waitT = this.holdT = 0;
      }
      this.rose = this.rising = false;
      this.seg++;
      if (this.seg >= S.length) { this.seg = 0; this.pass++; }
      this.segT = 0;
      this.target = S[this.seg].go();
      this.phase = this.segments()[this.seg].name;   // named after go(), which may pick truck or pile
    }
    return lv;
  }
}
