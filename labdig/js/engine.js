// The two diesels: how hard each engine is working, its speed, its turbo, and the black smoke from the stack.
// The page uses it for the smoke (js/smoke.js) and the engine sound (js/audio.js); dev/test_engine.mjs checks the numbers.
//
// effort: 0..1, the share of the engine's full power being used right now (more than 1 asked = it lugs down).
// boost:  the turbo's air, which follows effort a second or so late (it has to spin up).
// soot:   0..1, how black the exhaust is. A diesel smokes black when it gets more fuel than air: when the load comes on
//         faster than the turbo can follow (a hard bite, a loaded truck pulling away), and a little while it is held near
//         full power. At steady light work it runs clean.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const G = 9.81;

class Diesel {
  constructor(o) {
    Object.assign(this, { idle: 750, rpm: 750, effort: 0.05, fuel: 0.05, revFuel: 0, revUp: 0, riseRpm: 900, idleLag: 0, boost: 0.05, soot: 0, lag: 0, spool: 1.4, fall: 0.5 }, o);
    this.want = this.effort;
  }
  // want: the effort asked for this step; rpmSet: where the governor wants the engine (before it droops under load)
  turn(dt, want, rpmSet, droop) {
    this.want = want;
    const e = clamp(want, 0, 1);
    this.effort += (e - this.effort) * Math.min(1, dt / 0.12);                              // fuel comes on at once
    // revving up (well under the speed the governor is heading for): it opens the fuel to speed up the engine and the
    // pumps on its shaft, whatever the load. With the turbo still at idle that is the black plume a real one gives as it
    // comes off auto-idle when a lever is grabbed, and the louder note climbing with it (the owner, 2 Dec: "when you first
    // start digging there will be lots of black smoke"; he chose "like a real one": smoke, note and machine in step)
    const heading = rpmSet - droop * this.effort - 260 * this.lag - 300 * clamp(want - 1, 0, 0.6);
    this.revFuel = this.revUp * clamp((heading - this.rpm - 40) / 250, 0, 1);
    this.fuel = Math.min(1, this.effort + this.revFuel);                                    // what goes in: sound and smoke
    // the turbo spools up slower near idle (little exhaust to drive it), up to idleLag times slower at idle, normal from
    // 500 rpm over it: so only coming up off idle; idleLag 0 is a plain lag of spool s
    const spool = this.spool * (1 + this.idleLag * clamp((this.idle + 500 - this.rpm) / 500, 0, 1));
    this.boost += (this.fuel - this.boost) * Math.min(1, dt / (this.fuel > this.boost ? spool : this.fall));
    this.lag = Math.max(0, this.effort - this.boost);
    // fuel against air: with no boost the engine only breathes about 45 percent of its full-power air
    const rich = this.fuel / (0.45 + 0.55 * this.boost);
    const s = clamp((rich - 1.25) / 0.75, 0, 1) + clamp((this.effort - 0.85) / 0.15, 0, 1) * 0.3 + clamp(want - 1, 0, 0.5) * 0.6;
    this.soot += (clamp(s, 0, 1) - this.soot) * Math.min(1, dt / 0.15);
    // the note: the governor's speed, pulled down by the load and further while the turbo catches up (lugging)
    const target = rpmSet - droop * this.effort - 260 * this.lag - 300 * clamp(want - 1, 0, 0.6);
    const r = target > this.rpm ? this.riseRpm : 1400;   // rpm a second, up and down
    this.rpm += clamp(target - this.rpm, -r * dt, r * dt);
  }
}

// The excavator: about 110 kW turning two pumps (2 x 207 L/min, relief 34 MPa). The work is each function's oil times
// the pressure behind it, as a share of relief pressure:
//   arm and bucket: 0.2 moving through the air, up to 1 as the dirt pushes back (dig force against the 125 kN breakout);
//   boom up: about 0.22 holding up its own steel, 0.37 with a full bucket (front end about 4.5 t, 4 m out, two 125 mm
//     cylinders: about 12 MPa); boom down: next to nothing, unless it is pushing the bucket into the cut;
//   swing: up to 0.8 while it speeds up (the swing motor's relief), little at a steady swing, none braking; while it speeds
//     up the pump only gives the oil the motor's speed takes (swing cut-off: the rest is not pumped over the relief), so a
//     swing from rest costs little at first and most about half way up to speed;
//   tracks: 0.35 straight, 0.7 in a spin turn (the tracks scraped sideways).
// The pumps at full flow and relief would take about twice the engine's power; a power limiter holds them to it, so a
// hard bite with the levers open is full power (and asks for more: the engine lugs down).
export class ExEngine extends Diesel {
  // revUp: off auto-idle its governor opens the fuel full until it is nearly up to speed (the truck's effort is already its
  // driver's foot: none); riseRpm: off auto-idle it takes about 1.6 s to be back at working speed; idleLag: its turbo
  // spools slower from idle, so that rev-up is a thick black plume of a second and a half (the owner, 3 Dec: "bigger and
  // longer" than a 0.6 s puff)
  // quiet 5: it starts (and starts over) settled at auto-idle, so it puffs when a lever first moves, not on its own
  // (checker, batch 35: a black puff at every page load and Start over, nothing touched)
  constructor() { super({ idle: 1000, rpm: 1000, workRpm: 1900, autoIdleAfter: 4, quiet: 5, spool: 1.1, revUp: 1, riseRpm: 560, idleLag: 1.5 }); this.press = 0; this.sw0 = 0; this.dig = 0; this.relief = false; this.reliefT = 0; this.reliefOff = 9; this.reliefPeak = 0; this.squeal = 0; }
  // force: digging force on the bucket (N), loadKg: dirt in the bucket
  step(dt, ex, force = 0, loadKg = 0) {
    if (!(dt > 0)) return;
    const sp = ex.spool || {}, tracks = Math.abs(ex.trackV[0]) + Math.abs(ex.trackV[1]), Q = ex.pumpLpm || 414;
    const busy = ex.ask > 0.02 || tracks > 0.02 || Math.abs(ex.swingRate || 0) > 1;
    this.quiet = busy ? 0 : this.quiet + dt;
    const dig = this.dig = clamp(force / (ex.Fmax || 125e3), 0, 1.2), fs = clamp(ex.rpmShare || 1, 0.3, 1);
    // (fs: the pumps turn with the engine, as js/excavator.js scales the oil; the work here is scaled the same, so the
    // pressure share reads true at idle too: checker, batch 35)
    const share = (ex.ask > 1 ? 1 / ex.ask : 1) * fs;
    const oil = (k) => { const u = sp[k] || 0, c = ex.cyl && ex.cyl[k]; return Math.abs(u) * share * (c ? c.oil[u > 0 ? 0 : 1] : (ex.weight[k] || 0) * Q); };
    const load = clamp(loadKg / 1500, 0, 1);
    const pBoom = (sp.boom || 0) > 0 ? 0.22 + 0.15 * load : 0.05 + 0.6 * dig;
    const pDig = 0.2 + 0.8 * dig;
    const sw = ex.swingRate || 0, acc = (sw - this.sw0) / dt; this.sw0 = sw;
    let pSwing = acc * sw > 0 ? 0.2 + 0.6 * clamp(Math.abs(acc) / Math.max(5, ex.swingAcc || 40), 0, 1) : sw * acc < 0 ? 0 : 0.15;
    // the travel motors: each track's oil (its lever) at the pressure its motor works at right now (ex.foot.press: a climb,
    // a push into dirt or a spin turn on firm ground takes it toward relief, a stall right to it). Without that (no ground
    // under it yet): a straight run about a third of relief, a spin turn about seven tenths.
    // The oil is what the lever asks for (ex.trackCmd), not how fast the track turns: a track stalled against a bank or a
    // truck still takes its lever's oil, over the relief valve at full pressure, so the engine lugs (checker, batch 32)
    const press = ex.foot && ex.foot.press, pT0 = ex.trackV[0] * ex.trackV[1] < -0.01 ? 0.7 : 0.35, tq = 0.5 * Q / (ex.trackMax || 1.58);
    let trackWork = 0;
    for (let s = 0; s < 2; s++) {
      const asked = ex.trackCmd && Number.isFinite(ex.trackCmd[s]) ? Math.min(Math.abs(ex.trackCmd[s]), ex.trackMax || 1.58) * fs : 0;
      // the share of the asked-for oil the motor cannot take (its track turns slower than the lever asks) goes over the
      // relief valve, and that only happens at relief pressure: a track that stands still with its lever held is at relief
      // whatever the footing reads (its pressure flickers between 0 and 1 in a stall)
      const over = asked > 0.05 && Number.isFinite(ex.trackV[s]) ? clamp(1 - Math.abs(ex.trackV[s]) / asked, 0, 1) : 0;
      const pt = Math.max(over, press && Number.isFinite(press[s]) ? clamp(press[s], 0, 1) : pT0);
      trackWork += Math.max(Math.abs(ex.trackV[s]), asked) * tq * (pt + 0.06);
    }
    // load-sensing pumps: the oil for the boom, arm and bucket all goes out at the pressure the hardest-working of them
    // needs (plus about 2 MPa across the valves), the lighter ones throttled down to it; the swing and the tracks run on
    // their own pressure. So curling while the arm drags the bucket through clay costs the arm's oil at the bucket's pressure.
    const front = oil('boom') + oil('stick') + oil('bucket'), m = 0.06;
    let pFront = Math.max(oil('boom') > 1 ? pBoom : 0, oil('stick') + oil('bucket') > 1 ? pDig : 0);
    let swingOil = Math.min(oil('swing'), (ex.weight.swing || 0.45) * Q * Math.abs(sw) / (ex.swingMax || 66));   // what the motor's speed takes
    // at relief (3 Dec): the front pushing the machine up works toward relief as the dirt's push up nears what lifts it
    // (ex.foot.liftShare), a planted bucket bearing the machine near it, and held at the tilt limit (plantHeld: the arm
    // can't take it further) the lever's oil all goes over the relief valve. The swing stalled by the dirt (swingHeld):
    // its motor at relief, the swing cut-off letting only about a quarter of its oil over the valve. A dig stall: pDig
    // already reaches relief from the dig force.
    // (a swing held back by the planted bucket is the swing's stall, not the arm's: footing.js plantSwing)
    const f = ex.foot || {}, plantHeld = !!f.plantHeld, swingHeld = !!ex.swingHeld || !!f.plantSwing;
    if (front > 1) pFront = Math.max(pFront, f.plantHeld ? 1 : f.plant ? 0.9 : clamp(f.liftShare || 0, 0, 1));
    if (swingHeld && oil('swing') > 1) { pSwing = 1; swingOil = Math.max(swingOil, 0.25 * oil('swing')); }
    const digStall = ex.ask > 0.05 && dig >= 0.94;
    this.relief = (plantHeld && front > 1) || (swingHeld && oil('swing') > 1) || digStall;
    // the relief valve's squeal (the owner, 3 Dec: "short, then fades"): it comes in over about 0.15 s, holds a second, then
    // fades out over half a second while the limit is still held; it starts again only after the limit has been let go
    // for 0.4 s (a stall's pressure flickers). A swing stall alone squeals softer: the automatic operator holds one for
    // about 0.7 s a cycle
    // one stall is timed from when it began, through its flickers (a stall's pressure chatters on and off, and a dig
    // force hovers on the line): only a full second let go makes the next one a new stall; and a stall that turns into
    // a harder one (the swing stalled, then the arm held at the plant) starts the louder squeal fresh (checker, batch 36)
    const peak = (plantHeld && front > 1) || digStall ? 1 : 0.6;
    if (this.relief) {
      if (this.reliefOff > 1 || peak > this.reliefPeak + 0.1) { this.reliefT = 0; this.reliefPeak = peak; }
      this.reliefOff = 0;
    } else this.reliefOff += dt;
    if (this.reliefOff <= 1) this.reliefT += dt;
    const sq = this.relief ? peak * clamp(1 - (this.reliefT - 1) / 0.5, 0, 1) : 0;
    this.squeal += (sq - this.squeal) * (1 - Math.exp(-dt / (sq > this.squeal ? 0.05 : 0.1)));
    if (!(this.squeal > 1e-4)) this.squeal = 0;
    const work = front * (pFront + m) + swingOil * (pSwing + m) + trackWork;   // L/min x share of relief
    this.press = work / Math.max(1, ex.oil || 0);                                           // the pumps' mean pressure share (whine)
    const want = 0.06 + 2.0 * work / Q;                                                     // 0.06: fan, alternator, pumps on standby
    // auto idle: four seconds with nothing moving and the engine drops to idle; a lever brings it straight back up
    const set = this.quiet > this.autoIdleAfter ? this.idle : this.workRpm;
    this.turn(dt, want, set, 150);
  }
}

// The rock truck: about 265 kW, 23.5 t empty, up to 29 t on. The force it needs is mass x (its acceleration + rolling
// resistance + the slope it climbs). Effort here is the driver's THROTTLE: on site he pulls a full load away with his
// foot down, and the game's loaded pull-away (0.55 m/s2, about what a real loaded hauler does) is set as full throttle,
// 46 kN at the wheels in its low working gear; higher up it is held to the engine's power. (A real hauler's first gear
// could pull about four times that at stall; the driver does not use it on site.) So a loaded truck pulling away or
// climbing is at full throttle; an empty one pulling away at about two thirds. Tipping the box: the hoist pump runs off
// the engine, so it revs up and works part-loaded while the box goes up.
export class TruckEngine extends Diesel {
  constructor() {
    // idleLag 1.2: its turbo spools slower from idle, so a loaded pull-away smokes black for two to three seconds as it
    // pulls up through first gear, a plume that streams off as it gets going, not a one-second ball left where it started
    // (3 Dec: "the truck's black puff floats off as a round ball"); an empty one stays clean
    super({ idle: 700, rpm: 700, kW: 265, F0: 46e3, empty: 23500, gear: 0, spool: 2.4, idleLag: 1.2 });
    this.gearWas = 0;
    this.v0 = 0; this.y0 = null; this.odo0 = 0; this.grade = 0; this.F = 0; this.a = 0;
  }
  step(dt, truck) {
    if (!(dt > 0)) return;
    if (!truck.visible) { this.effort = this.want = 0.05; this.boost = 0.05; this.soot = 0; this.lag = 0; this.rpm = this.idle; this.y0 = null; this.v0 = 0; return; }
    const m = this.empty + truck.loadKg(), v = truck.v, s = Math.abs(v);
    this.a += ((v - this.v0) / dt - this.a) * Math.min(1, dt / 0.1); this.v0 = v;
    // the climb: rise per metre travelled, whichever way it is going (smoothed over the last few metres)
    if (this.y0 === null) { this.y0 = truck.y; this.odo0 = truck.odo; }
    const ds = Math.abs(truck.odo - this.odo0);
    if (ds > 0.05) { this.grade += (clamp((truck.y - this.y0) / ds, -0.3, 0.3) - this.grade) * 0.3; this.y0 = truck.y; this.odo0 = truck.odo; }
    const dir = Math.sign(v) || 0;
    // pulling (speeding up, holding speed, climbing): engine force; slowing: the retarder and brakes, engine at idle
    const pull = dir ? m * (this.a * dir + G * (0.03 + this.grade)) : 0;
    this.F = Math.max(0, pull);
    const Fmax = Math.min(this.F0, this.kW * 1000 / Math.max(0.5, s));
    const want = 0.05 + 0.95 * this.F / Fmax;
    // automatic gearbox, six forward gears (each 2000 rpm at its top speed) and reverse; in first gear and reverse the
    // torque converter slips at low speed, so the engine runs up toward its stall speed with the throttle
    const top = [1.4, 2.6, 3.9, 5.4, 7.2, 9.6];
    if (dir < 0) this.gear = 0;
    else { while (this.gear < 5 && s > top[this.gear] * 0.97) this.gear++; while (this.gear > 0 && s < top[this.gear] * 0.45) this.gear--; }
    // an upshift under load: the gearbox eases the engine off for a moment and the turbo's boost sags; as the throttle
    // comes back it runs rich for a moment, a puff at each shift as a real hauler gives working up through its gears
    if (this.gear > this.gearWas && want > 0.6) this.boost *= 0.4;
    this.gearWas = this.gear;
    const geared = 2000 * s / (dir < 0 ? 3.5 : top[this.gear]);
    const conv = this.idle + 900 * clamp(want, 0, 1);
    let set = s < 0.05 ? this.idle + 250 * clamp(want - 0.05, 0, 1) : this.gear === 0 ? Math.max(conv, geared) : Math.max(this.idle, geared), w = want;
    // hoisting the box: the pump runs off the engine, revved up while the box rises (eased in and out with the hoist);
    // held at the top or coming down (it lowers under its own weight) the engine falls back to idle
    const T = truck.p, hv = truck.hoistV || 0, up = hv > 0 ? clamp(hv * T.raiseS / T.tipMax, 0, 1) : 0;
    if (up > 0 && s < 0.05) { w = Math.max(w, (0.3 + 0.25 * clamp(truck.loadKg() / 29000, 0, 1)) * up); set = Math.max(set, this.idle + (1600 - this.idle) * up); }
    this.turn(dt, w, set, 60);
  }
}
