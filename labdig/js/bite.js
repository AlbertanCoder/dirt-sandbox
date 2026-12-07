// The bite (drawing only: the dirt grids and their books are untouched). The grid takes the firm ground the bucket cuts
// straight into its load, so a drag just slices the ground away and the bowl fills as if by magic (the owner, 4 Dec, 7-8). A
// real one (autopilot/research/item2_scoop.md) heaves the ground up ahead of and over the mouth and breaks it into slabs
// that tumble over into the bowl. So for every few litres of firm ground that goes into the bucket, a broken slab (6 to
// 20 cm long) comes up out of the uncut face just ahead of the mouth, rides on it a moment, rolls over into the bowl and
// lies on the drawn load (opt.surf). It stays there, the bowl's top a jumble of the broken soil that came in, until the
// dirt coming in after it rises over it, or the bucket dumps (the owner, 4 Dec, on slabs that sank away on a timer into a
// smooth rising top: "like pouring water into a cup"). It follows the top down if it drops, never up.
// makeBite(THREE, opt): opt.geos (slab shapes), opt.mat, opt.max (slabs at once, default 120), opt.vol (m3 of firm ground
//   per slab, default 0.005), opt.height(x, z) (the drawn ground), opt.colour(x, y, z, out, mix) (a slab's colour; mix:
//   the load's topsoil and sand shares, { top, sand }, which the slab joins), opt.geosTop (optional: the same shapes
//   marked as topsoil, worn when the load is mostly topsoil), opt.surf(t, y, out) (the drawn load: js/loadlook.js surfAt;
//   null from it, or no surf, and the slabs shrink away as they land).
//   Returns { meshes, live, cut(bucket, time) after each bucketStep (bucket.biteCut: m3 of firm ground cut that step),
//   draw(bucket, time) each frame, count(), clear(), pose(slab, bucket, time) (where a slab is: the tests) }.
export function makeBite(THREE, opt) {
  const MAX = opt.max || 120, VOL = opt.vol || 0.005, NS = opt.geos.length, surf = opt.surf || null;
  const GEOS = opt.geosTop ? opt.geos.concat(opt.geosTop) : opt.geos;
  const meshes = GEOS.map((geo) => {
    const m = new THREE.InstancedMesh(geo, opt.mat, MAX);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
    return m;
  });
  const live = [];
  let carry = 0, seed = 0x2f6b1, prevFill = 0, prevSand = 0, prevLip = null, prevT = null, approach = 0, dPrevT = null, dPrevLip = null;   // approach: how fast the teeth come on (m/s, the mouth leading; eased)
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
  const C = new THREE.Color(), M = new THREE.Matrix4(), MB = new THREE.Matrix4(), ML = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), A = new THREE.Vector3();
  const sv = [0, 0, 0], m2 = [0, 0], mix = { top: 0, sand: 0 };
  // a point on the bucket's mouth line in its own frame: t along it (0 the back top edge, 1 the lip), s out of it
  // (minus: inside the bowl)
  const mouth = (bk, t, s, out) => {
    const E1 = bk.E1, E2 = bk.E2, n = bk.nOut;
    out[0] = E1[0] + (E2[0] - E1[0]) * t + n[0] * s; out[1] = E1[1] + (E2[1] - E1[1]) * t + n[1] * s;
    return out;
  };
  // 'ahead': the way the mouth faces, level (world x, z; 0 when it faces straight up or down), and the same in the
  // bucket's frame. The ground the mouth meets is the uncut ground ahead (under it the bucket has cut the ground away)
  const ahead = (bk, B, out) => {
    const nx = bk.nOut[0] * B.ex[0] + bk.nOut[1] * B.ey[0], nz = bk.nOut[0] * B.ex[2] + bk.nOut[1] * B.ey[2], nl = Math.hypot(nx, nz);
    const hx = nl > 0.2 ? nx / nl : 0, hz = nl > 0.2 ? nz / nl : 0;
    out.x = hx; out.z = hz;
    out.l = [hx * B.ex[0] + hz * B.ex[2], hx * B.ey[0] + hz * B.ey[2], hx * B.ez[0] + hz * B.ez[2]];
    return out;
  };
  const AH = {};
  const gnd = (w, ah) => Math.max(opt.height(w[0], w[2]), opt.height(w[0] + 0.25 * ah.x, w[2] + 0.25 * ah.z));
  // where a slab lies on the load now: on the drawn dirt under its middle, set a little into it; on bare steel (no dirt
  // there yet), clear of the plates whichever way it lies (its longest half-length is 1.15 of its size at most), the
  // steel read along its length and the highest taken: by the lip the floor rises steeply (a slab lying on one spot met
  // it with a corner)
  const RA = { s: 0, dirt: false, top: 0, floor: 0, none: false, hv: 0 };
  const restAt = (c) => {
    if (!surf) { RA.s = -0.25; RA.dirt = false; RA.top = RA.floor = -9; RA.none = true; return RA; }
    let top = -Infinity, floor = -Infinity, dirt = false, hv = 0;
    for (let k = -1; k <= 1; k++) {
      sv[2] = 0;
      const d = surf(Math.max(0, Math.min(1, c.te + k * c.dt)), c.ze, sv);
      if (d === null) { RA.s = -0.25; RA.dirt = false; RA.top = RA.floor = -9; RA.none = true; RA.hv = 0; return RA; }
      floor = Math.max(floor, sv[1]); if (k === 0) { dirt = d; top = sv[0]; hv = sv[2] || 0; }
    }
    RA.s = Math.max(top + 0.55 * c.r, floor + 1.18 * c.r); RA.dirt = dirt; RA.top = top; RA.floor = floor; RA.none = false; RA.hv = hv;
    return RA;
  };
  function cut(bk, time) {
    const v = bk.biteCut || 0, fill = bk.fill || 0, top = bk.fillTop || 0, sand = bk.fillSand || 0;
    const dIn = fill - prevFill, dSand = sand - prevSand, B = bk.basis(), lip = bk.lipWorld(B), pl = prevLip;
    prevFill = fill; prevSand = sand; prevLip = lip;
    // only ground that goes into the bucket breaks into slabs that roll in, and only with the mouth leading the way the
    // teeth go (a sideways swing, the back of the bucket or the bucket upside down push the ground aside; checker 64)
    const no = bk.vecToWorld(bk.nOut[0], bk.nOut[1], B), lead = pl ? (lip[0] - pl[0]) * no[0] + (lip[1] - pl[1]) * no[1] + (lip[2] - pl[2]) * no[2] : 0;
    // (leading as the physics' scoop counts it: a quarter of the way it moves or more, dirt.js bucketStep. Since Run 3 dirt
    // packs in at a rate, so some still comes in while a bucket upside down drags across with its mouth barely leading)
    const mv = pl ? Math.hypot(lip[0] - pl[0], lip[1] - pl[1], lip[2] - pl[2]) : 0;
    { const dtc = prevT == null ? 0 : time - prevT; prevT = time; const fl = Math.hypot(no[0], no[2]), lv = pl && fl > 0.2 ? ((lip[0] - pl[0]) * no[0] + (lip[2] - pl[2]) * no[2]) / fl : 0; if (dtc > 1e-4 && dtc < 0.2) approach += (Math.max(0, lv) / dtc - approach) * Math.min(1, dtc / 0.1); }   // (across the ground, the way the mouth faces: the way the slab lies from it)
    // and none with the mouth facing the ground (more than 30 deg past sideways): slabs roll IN, by gravity
    const vin = lead > 0.25 * mv && mv > 0 && no[1] > -0.5 ? Math.min(v, Math.max(0, dIn)) : 0;
    if (!(vin > 0)) return;
    carry += vin;
    if (carry < VOL) return;
    const ah = ahead(bk, B, AH);
    // where the mouth comes up out of the ground ahead of it, looking back from the lip: there the broken ground shows.
    // Only where it really crosses the surface: the lip already out of the ground (the heel still cutting as it breaks
    // out) or the whole mouth under it (buried) break nothing that shows (checker: chunks hung off raised teeth 2 m up)
    let tc = -1;
    for (let k = 1; k <= 24; k++) {
      const t = 1 - k / 24, w = bk.toWorld(...mouth(bk, t, 0, m2), 0, B);
      if (w[1] > gnd(w, ah)) { tc = t; break; }
    }
    { const w = bk.toWorld(...mouth(bk, 1, 0, m2), 0, B); if (w[1] > gnd(w, ah)) tc = -1; }
    if (!(tc > 0.05)) { carry = 0; return; }
    // what it joins: the load's mix (its colour and pattern match the load it sinks into); sand runs in and does not break
    // into slabs (as the load's own lumps, js/loadlook.js)
    mix.top = fill > 0 ? Math.min(1, top / fill) : 0; mix.sand = fill > 0 ? Math.min(1, sand / fill) : 0;
    const sandIn = dIn > 1e-9 ? Math.max(0, Math.min(1, dSand / dIn)) : 0, keep = 1 - smooth((Math.max(sandIn, mix.sand) - 0.25) / 0.35);
    const half = bk.W / 2 - 0.03;   // inside the side plates
    while (carry >= VOL) {
      carry -= VOL;
      if (live.length >= MAX) {   // all out: the longest lying one sinks away (a slot frees in a moment), none new now
        let old = null; for (const c of live) if (c.sLand != null && !c.sinkAt && !c.gone && (!old || c.t0 < old.t0)) old = c;
        if (old) old.sinkAt = time;
        carry = 0; break;
      }
      if (rnd() > keep) continue;
      const r = 0.03 + 0.07 * Math.pow(rnd(), 1.6);   // half its length: slabs 6 to 20 cm long, most of them small
      const zMax = Math.max(0.05, half - r - 0.04), z = (rnd() * 2 - 1) * zMax;
      // it breaks off the face just lip-side of where the mouth comes out of the ground: from there, out ahead (level)
      // to where the uncut face is, its middle at most 0.3 of its size over the ground there
      const ta = Math.min(0.9, tc + 0.02 + 0.1 * rnd()), s0 = 0.02 + 0.4 * r;
      mouth(bk, ta, s0, m2);
      // (then 4 cm further in, so the bucket moving on does not leave it out over the cut)
      let d0 = -1;
      for (let k = 0; k <= 8; k++) {
        const d = 0.04 * k, w = bk.toWorld(m2[0] + ah.l[0] * d, m2[1] + ah.l[1] * d, z + ah.l[2] * d, B), h = opt.height(w[0], w[2]);
        // (since Run 3 under up to 7 cm of the loose dirt there, down toward the firm ground, opt.firm: what the bucket can't
        // take in is pushed out just ahead as loose dirt and cut again the next step, so the top there drops under a slab
        // just born; test_bite. Not all the way down: spoil lies deep, and few slabs came up through it)
        if (w[1] <= (opt.firm ? Math.max(Math.min(h, opt.firm(w[0], w[2])), h - 0.07) : h - 0.04) + 0.3 * r) {
          const w2 = bk.toWorld(m2[0] + ah.l[0] * (d + 0.04), m2[1] + ah.l[1] * (d + 0.04), z + ah.l[2] * (d + 0.04), B), h2 = opt.height(w2[0], w2[2]);
          if (w[1] >= h - 0.25 && w2[1] <= h2 + 0.3 * r && w2[1] >= h2 - 0.25) d0 = d + 0.04;
          break;
        }
      }
      if (d0 < 0) continue;
      // the heave: up onto the face's edge over the mouth, just clear of the ground there
      let sA = s0;
      for (let k = 0; k < 5; k++) {   // (at most 10 cm up: 30 cm threw it out ahead and it came back through the air; checker, 5 Dec)
        const q = bk.toWorld(...mouth(bk, ta - 0.04, sA, m2), z, B);
        if (q[1] >= gnd(q, ah) + 0.35 * r) break;
        sA += 0.02;
      }
      // where it lands: in the part of the bowl you can see (back from where the mouth leaves the ground)
      let te = Math.max(0.1, Math.min(0.9, tc - 0.05 - 0.4 * rnd()));
      const ze = Math.max(-zMax, Math.min(zMax, z * 0.85));
      // ...on dirt deep enough to bed it: the bowl fills from the lip (since Run 3 at a real pace), so its back can still be
      // bare steel mid-drag, where a slab lay on the plate over the drawn top (test_bite, 8.6 cm). Moved toward the lip to
      // the first spot with 1.2 of its size of dirt (or the deepest one on the way)
      if (surf) {
        let best = te, bestD = -9;
        for (let tt = te; tt <= Math.max(te, Math.min(0.9, tc - 0.05)) + 1e-9; tt += 0.04) {
          sv[2] = 0; surf(tt, ze, sv); const dd = sv[0] - sv[1];
          if (dd > bestD) { bestD = dd; best = tt; }
          if (dd >= 1.2 * r) break;
        }
        te = best;
      }
      const ws = bk.toWorld(...mouth(bk, ta, s0, m2), z, B);
      opt.colour(ws[0], ws[1], ws[2], C, mix); C.multiplyScalar(0.8 + 0.3 * rnd());
      const ax = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], al = Math.hypot(...ax) || 1;
      const c = { t0: time, ta, s0, sA, z, te, ze, r, dt: 1.15 * r / bk.mouthLen, d0: ah.l.map((a) => a * d0), p1: null, gone: 0, fmax: fill,
        TA: 0.25 + 0.3 * rnd(), TR: 0.7 + rnd(), TS: 0.4,
        shape: (GEOS.length > NS && mix.top > 0.5 ? NS : 0) + Math.min(NS - 1, Math.floor(rnd() * NS)), ax: ax.map((a) => a / al),
        spin: (rnd() < 0.5 ? -1 : 1) * (4 + 8 * rnd()), c: [C.r, C.g, C.b], q0: [rnd(), rnd(), rnd()] };
      // PUSHED IN, NOT PULLED (the owner, 5 Dec: "sucked up into the bucket like a vacuum, or a magnet inside it"): it broke out
      // of the ground up to 36 cm ahead of the teeth and closed that gap in a quarter second, faster than the bucket came
      // on: over the ground it slid back into the bucket at 1.3 m/s (test_bite). Now it closes the gap (steadily) no
      // faster than the teeth come on to it, so over the ground it stays where it broke out until they reach it
      { const w = bk.toWorld(m2[0] + c.d0[0], m2[1] + c.d0[1], z + c.d0[2], B); c.hBorn = opt.height(w[0], w[2]); }
      c.dd = Math.hypot(...c.d0); c.prog = 0; c.TAmin = c.TA; c.TA = 99;   // (phase 0 ends once the gap is closed: draw() moves prog by the teeth's own approach)
      // tipping in takes longer the further it has to go (it was up to 4 m/s: now about 1)
      const R = restAt(c), pa = mouth(bk, ta - 0.04, sA, [0, 0]), pe = mouth(bk, te, R.s, [0, 0]);
      c.TB = tipTime(Math.hypot(pa[0] - pe[0], pa[1] - pe[1], z - ze));
      if (R.none) c.TR = 0;
      live.push(c);
    }
  }
  // where a slab is at this time, in the bucket's frame: x, y, z; t and s on the mouth line; its size; its phase (0 riding
  // up the face in front of the mouth, 1 rolling in, 2 lying on the load, 3 sinking into it or going with the dump); its
  // turn (radians)
  const pa = [0, 0];
  function tipTime(dist) { return 0.45 + 0.25 * rnd() + 0.9 * dist; }
  function pose(c, bk, time, out = {}) {
    const tau = time - c.t0, R = restAt(c);
    let x, y, z, sc = c.r, ph;
    if (tau < c.TA) {
      const u = smooth(Math.min(1, tau / (c.TAmin || c.TA)));
      mouth(bk, c.ta - 0.04 * u, c.s0 + (c.sA - c.s0) * u, m2);
      // the gap closed as far as the teeth have come on to it (draw: prog), steadily (eased, it closed half again as fast
      // in the middle). (Held fixed in the world instead and eased onto the face: worse, 0.8 m/s, and into the steel)
      const ul = c.prog ?? Math.min(1, tau / c.TA);
      x = m2[0] + c.d0[0] * (1 - ul); y = m2[1] + c.d0[1] * (1 - ul); z = c.z + c.d0[2] * (1 - ul); ph = 0;
      sc = c.r * (0.6 + 0.4 * smooth(tau / 0.15));   // coming up out of the face
    } else if (tau < c.TA + c.TB) {
      const u = (tau - c.TA) / c.TB, e = smooth(u);
      const p1 = c.p1 || [...mouth(bk, c.ta - 0.04, c.sA, pa), c.z];
      mouth(bk, c.te, R.s, m2);
      const arc = 0.05 * Math.sin(Math.PI * u);
      x = p1[0] + (m2[0] - p1[0]) * e + bk.nOut[0] * arc; y = p1[1] + (m2[1] - p1[1]) * e + bk.nOut[1] * arc; z = p1[2] + (c.ze - p1[2]) * e; ph = 1;
    } else {
      // lying where it landed (down with the top if it drops), until buried or crowded out; with no load drawn (no
      // opt.surf) it shrinks away as before
      let s = R.none || c.sLand == null ? R.s : Math.min(c.sLand, R.s); ph = 2;
      if (!R.none && c.sNow != null) s = Math.min(s, c.sNow);   // down with the top, never back up (draw keeps sNow)
      const t3 = c.sinkAt ? time - c.sinkAt : R.none && tau >= c.TA + c.TB + c.TR ? tau - c.TA - c.TB - c.TR : -1;
      if (t3 >= 0) {
        // sinking into the load where it is deep enough to swallow it, else crumbling away where it lies
        const k = smooth(t3 / c.TS), deep = R.dirt && R.top > R.floor + 1.6 * c.r;
        sc = c.r * (1 - (deep ? 0.6 : 1) * k);
        if (deep) s = Math.max(s - 1.45 * c.r * k, R.floor + 1.18 * sc);   // from where it lies (buried: under the top now)
        ph = 3;
      }
      mouth(bk, c.te, s, m2); x = m2[0]; y = m2[1]; z = c.ze;
    }
    if (c.gone) { sc *= 1 - smooth((time - c.gone) / (c.goneT || 0.25)); ph = 3; }   // the dump takes it: gone in a quarter second
    const E1 = bk.E1, mx = bk.E2[0] - E1[0], my = bk.E2[1] - E1[1];
    out.x = x; out.y = y; out.z = z; out.sc = sc; out.ph = ph;
    out.s = (x - E1[0]) * bk.nOut[0] + (y - E1[1]) * bk.nOut[1]; out.t = ((x - E1[0]) * mx + (y - E1[1]) * my) / (mx * mx + my * my);
    out.ang = c.q0[0] * 6.283 + c.spin * (0.15 * Math.min(tau, c.TA) + Math.max(0, Math.min(tau - c.TA, c.TB)));
    return out;
  }
  const po = {};
  function draw(bk, time) {
    const n = new Array(meshes.length).fill(0);
    if (live.length) {
      const B = bk.basis(), Pn = bk.P, ah = ahead(bk, B, AH);
      // how far the teeth came on since the last frame, across the ground the way the mouth faces: the slabs out ahead
      // close their gap by that much, no more (at least 1/1.1 of it a second: never left out there)
      const lipD = bk.lipWorld(B), noD = bk.vecToWorld(bk.nOut[0], bk.nOut[1], B), flD = Math.hypot(noD[0], noD[2]);
      const dtd = dPrevT == null ? 0 : Math.max(0, Math.min(0.1, time - dPrevT));
      const came = dPrevLip && flD > 0.2 ? Math.max(0, ((lipD[0] - dPrevLip[0]) * noD[0] + (lipD[2] - dPrevLip[2]) * noD[2]) / flD) : 0;
      dPrevT = time; dPrevLip = lipD;
      for (const c of live) {
        if (c.prog == null || c.prog >= 1 && c.TA < 99) continue;
        if (c.prog < 1) c.prog = Math.min(1, c.prog + Math.max(came, c.dd * dtd / 1.1) / Math.max(c.dd, 1e-3));
        const tau = time - c.t0;
        if (c.prog >= 1 && tau >= c.TAmin && c.TA >= 99) c.TA = tau;   // closed, and up the face: on to tipping in
      }
      // the bucket's frame (profile x, y and across, at the pin): the slabs turn with it as it curls
      MB.set(B.ex[0], B.ey[0], B.ez[0], Pn[0], B.ex[1], B.ey[1], B.ez[1], Pn[1], B.ex[2], B.ey[2], B.ez[2], Pn[2], 0, 0, 0, 1);
      for (let k = live.length - 1; k >= 0; k--) {
        const c = live[k], tau = time - c.t0;
        c.fmax = Math.max(c.fmax, bk.fill);
        // the bucket emptying (a dump): its slabs go with it
        if (!c.gone && c.fmax > 0.05 && bk.fill < 0.7 * c.fmax) c.gone = time;
        if (time < c.t0 || (c.gone && time - c.gone >= (c.goneT || 0.25)) || (c.sinkAt && time - c.sinkAt >= c.TS) || (!surf && tau >= c.TA + c.TB + c.TR + c.TS)) { live.splice(k, 1); continue; }
        if (tau >= c.TA + c.TB && !c.gone) {
          const R = restAt(c);
          if (R.none) { if (tau >= c.TA + c.TB + c.TR + c.TS) live.splice(k, 1); continue; }
          if (c.sLand == null) c.sLand = c.sNow = R.s;   // landed: it keeps this height
          else if (R.hv > 0.5 && !c.sinkAt) { c.sNow = R.s; c.sLand = Math.max(c.sLand, R.s); }   // on the heave: it rides it up and down (the heave
          // moves at most 2 cm a 60th of a second); the heave never buries it (checker, round 3: slabs under the heave). One
          // already buried (the top rose over it: the load slides now, js/heapflow.js) stays under: it is not lifted back out
          // the dirt under it going out (js/loadlook.js draws the load cut back by gravity, the face sweeping through it at
          // a metre or more a second): it breaks up with that dirt where it lies, gone in an eighth of a second, rather
          // than ride the face down into the bowl (11 cm a 60th of a second)
          else if (R.s < c.sNow - 0.015 && bk.fill < c.fmax - 0.002) { c.gone = time; c.goneT = 0.12; }
          else {
            c.sNow = Math.min(c.sNow, R.s);   // (down with the top if it drops; never back up)
            if (!c.sinkAt && R.top > c.sNow + 0.3 * c.r) c.sinkAt = time;   // the dirt has come up over it: buried
            // the dirt under it has gone thin (the heap by the lip settling): held up only by the steel, it crumbles away
            else if (!c.sinkAt && R.floor + 1.18 * c.r > R.top + 0.55 * c.r + 0.02) c.sinkAt = time;
          }
        }
      }
      for (const c of live) {
        pose(c, bk, time, po);
        if (po.ph === 0) {
          // riding the face: if the bucket lifts away from the ground under it (it curls out, or lifts), it rolls in now
          // rather than hang in the air with the bucket (checker 64)
          const w = bk.toWorld(po.x, po.y, po.z, B);
          if (w[1] - gnd(w, ah) > 0.45 * c.r + 0.03) {
            c.p1 = [po.x, po.y, po.z]; c.TA = time - c.t0;
            mouth(bk, c.te, restAt(c).s, m2);
            c.TB = tipTime(Math.hypot(po.x - m2[0], po.y - m2[1], po.z - c.ze));   // (the same slow tip-in: it was the old fast one; checker, 5 Dec)
          }
        }
        const k = c.shape, j = n[k]++, m = meshes[k];
        Q.setFromAxisAngle(A.set(c.ax[0], c.ax[1], c.ax[2]), po.ang);
        ML.compose(P.set(po.x, po.y, po.z), Q, S.set(po.sc * (0.85 + 0.3 * c.q0[1]), po.sc * (0.8 + 0.25 * c.q0[2]), po.sc));
        M.multiplyMatrices(MB, ML);
        M.toArray(m.instanceMatrix.array, 16 * j);
        m.instanceColor.array[3 * j] = c.c[0]; m.instanceColor.array[3 * j + 1] = c.c[1]; m.instanceColor.array[3 * j + 2] = c.c[2];
      }
    }
    meshes.forEach((m, k) => { if (m.count || n[k]) { m.count = n[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } });
  }
  const clear = () => { live.length = 0; carry = 0; prevLip = null; prevT = null; approach = 0; dPrevT = null; dPrevLip = null; };
  return { meshes, live, cut, draw, pose, clear, count: () => live.length, ahead: 0.25 };
}
