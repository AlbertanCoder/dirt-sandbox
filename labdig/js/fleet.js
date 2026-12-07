// The rock trucks on a job (the owner, 3 Dec, answer 16: a second and third truck taking turns so loading never stops; hired
// 1 to 3 per job, the dump about 8 minutes away and back). Each truck is a js/truck.js Truck; this decides which one the
// machine works with, where the others wait, and when the next may come in. No drawing here (js/main.js draws each).
//   - the horn goes to the truck at the machine (coming, backing, stopping or loading); with none there it calls the
//     nearest truck waiting. While the full one is still pulling out past the machine the call is held: the next truck
//     sets off once it is clear (two trucks never pass on the loading line).
//   - trucks wait on the road in a line, 14 m apart; one coming back takes the spot behind the last one in line.
export const TRIP_S = 8 * 60;   // s: leaving the machine to back at its waiting spot (the dump 8 minutes away and back)
const AT_MACHINE = ['coming', 'backing', 'stopping', 'loading'];
const CLEAR_F = 32;             // m ahead of the machine past which a truck pulling out is clear of the loading line

export class Fleet {
  // trucks: Truck objects (the first is the one a demo or a one-truck job uses); trip: seconds for the round trip
  constructor(trucks, { trip = TRIP_S, driveS = 60 } = {}) {
    this.trucks = trucks; this.held = null; this.n = trucks.length;
    trucks.forEach((t, k) => { t.slot = k; t.pickSlot = (me) => this.slotFor(me); });
    this.setTrip(trip, driveS);
  }
  // the trip out of sight: the round trip less the driving seen on the way out and back (about a minute)
  setTrip(trip, driveS = 60) { for (const t of this.trucks) t.p.away = Math.max(15, trip - driveS); }
  // how many of the trucks work (the job hires 1 to 3; the rest stay out of sight, out of the way)
  use(n) {
    this.n = Math.max(1, Math.min(this.trucks.length, n));
    this.trucks.forEach((t, k) => { t.slot = k; t.reset(); if (k >= this.n) { t.visible = false; t.state = 'unhired'; } });
    this.held = null;
  }
  get active() { return this.trucks.slice(0, this.n); }
  atMachine() { return this.active.find((t) => AT_MACHINE.includes(t.state) || (t.state === 'waiting' && t.pending)) || null; }
  waiting() { return this.active.filter((t) => t.state === 'waiting' && !t.pending).sort((a, b) => a.slot - b.slot); }
  // the truck the machine works with now: at the machine, the one called, the nearest waiting, else the next back
  get focus() {
    const a = this.atMachine(); if (a) return a;
    if (this.held) return this.held;
    const w = this.waiting(); if (w.length) return w[0];
    const back = this.active.filter((t) => t.state === 'returning' || t.state === 'away')
      .sort((p, q) => (p.state === 'returning' ? -1e9 : p.timer) - (q.state === 'returning' ? -1e9 : q.timer));
    return back[0] || this.trucks[0];
  }
  // a truck pulling out still on or near the loading line
  pullingOut() { return this.active.some((t) => t.state === 'leaving' && t.relative(t.F)[0] < CLEAR_F); }
  // the horn: what it means depends on which truck is where (see the top)
  honk() {
    const a = this.atMachine(); if (a) return a.honk();
    const w = this.waiting()[0];
    if (!w) {
      if (this.n > 1) this.focus.say(this.nextBackSays(), 4);
      return false;
    }
    if (this.pullingOut()) { this.held = w; w.say('Next truck: waiting for the full one to pull out, then it comes in', 4); return true; }
    return w.honk();
  }
  nextBackSays() {
    const t = this.active.filter((k) => k.state === 'away').sort((p, q) => p.timer - q.timer)[0];
    return t ? `No truck back yet: the next is ${Math.max(1, Math.ceil((t.timer + 30) / 60))} min away` : 'No truck back yet: one is on its way in';
  }
  // the waiting spot for a truck coming back: behind the last one waiting or on its way back
  slotFor(me) { return this.active.filter((t) => t !== me && (t.state === 'waiting' || t.state === 'returning')).length; }
  // a truck that has left its waiting spot for the machine: the ones in the line behind it move up a spot (the line never
  // creeps out down the road: checker 3 Dec)
  moveUp(from) { for (const t of this.active) if ((t.state === 'waiting' || t.state === 'returning') && t.slot > from) t.moveUp(); }
  // every step, after the trucks have stepped: a held call goes once the full truck is clear
  step() {
    for (const t of this.active) {   // a truck that just set off from its waiting spot frees it
      if (t.state === 'coming' && t.wasState === 'waiting') this.moveUp(t.slot);
      t.wasState = t.state;
    }
    const h = this.held;
    if (h && (h.state !== 'waiting' || this.atMachine())) this.held = null;
    else if (h && !this.pullingOut()) { this.held = null; h.honk(); }
  }
  get loads() { return this.trucks.reduce((a, t) => a + t.loads, 0); }
  get hauled() { return this.trucks.reduce((a, t) => a + t.hauled, 0); }
  reset() { this.use(this.n); }
}
