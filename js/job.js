// Jobs: what each job asks for, how the work is judged (stars), what it pays (the job statement), and the company's
// money that carries over from job to job (saved on this device). No drawing here: main.js and menu.js show it.
// the owner's rules (ANSWERS_ROUND3.md): the whole floor within 5 cm of grade, never too deep (4); stars for the work and
// money for the company (10, 23); quality first, then damage, then time, and time only separates two and three stars
// (21); a job statement with the contract price, machine and truck hours, fuel, any strike, profit or loss, and a
// balance that carries over (24); first time under zero the bank lends once, under again the company folds and starts
// over at job 1 with its best stars kept (25).

// Rough Alberta figures (Canadian dollars, late 2026), all in one place so they are easy to change
export const RATES = {
  excavator: 205,     // $ an hour: a 36 t excavator with its operator
  truck: 165,         // $ an hour: a 30 t articulated rock truck with its driver (on hire the whole job)
  fuel: 1.45,         // $ a litre: marked (off-road) diesel
  exFuel: [7, 38],    // litres an hour: excavator idling, plus this much more at full power
  trFuel: [6, 52],    // litres an hour: truck idling, plus this much more at full power
  dump: 95,           // $ a load: tipping fee at a clean-fill site
  gravel: 75,         // $ a cubic metre: gravel placed and packed where the floor was dug too deep
  late: 250,          // $ an hour past the schedule: the builder's charge for the footing crew left waiting
  topsoil: 45,        // $ a cubic metre: screened topsoil bought and delivered to make up what was not kept
  fill: 30,           // $ a cubic metre: clay fill trucked back in for the backfill that was not kept
  sort: 30,           // $ a cubic metre: clay dug back out of the topsoil pile and hauled off
};
export const START_BALANCE = 15000;   // $: what a small outfit starts with
const TOL = 0.05;                     // m: on grade within 5 cm

export const JOBS = [{
  id: 'basement', name: 'Basement for a house',
  brief: 'Dig the basement for a 12 by 9 m house, 2.4 m deep, with a metre of working room all round. The whole floor within 5 cm of grade, and never too deep: dirt cannot go back under a footing.',
  house: [12, 9], room: 1, depth: 2.4,
  price: 9800,        // $: the contract
  site: 1450,         // $: moving the machine in and out, the locate, the site toilet
  hours: 4,           // the schedule: game hours before the builder starts charging
  // buried services crossing the lot (the owner, 3 Dec: just outside the dig; ANSWERS_ROUND3 7 and 9). Each runs the length
  // of the lot `out` m past one long side of the staked floor (side +1 or -1 across it; -1 is the truck's side), its top
  // `depth` m under the ground, marked with paint and ribboned lath in its colour (the Canadian locate colours: yellow
  // gas, blue water). A strike: the job stands `delay` hours while the utility's crew shuts it off and fixes it, the
  // repair is charged (`cost`, rough Alberta figures) and a star comes off
  lines: [
    { id: 'gas', what: 'gas service', side: 1, out: 1.2, depth: 1.0, r: 0.03, color: 0xf2c200, cost: 8500, delay: 2,
      note: 'gas company emergency crew: line shut off, dug out and repaired' },
    { id: 'water', what: 'water service', side: -1, out: 1.2, depth: 2.4, r: 0.05, color: 0x1f6fe0, cost: 4800, delay: 1.5,
      note: 'city crew: water shut off at the curb stop, line repaired' },
  ],
  // where the dug dirt goes (the owner, ANSWERS_ROUND3 15; 3 Dec: a pile area beside the pad): the black topsoil stripped off
  // the floor into its own pile, kept for the yard; enough clay kept in a second pile to backfill the working room round
  // the walls once they are up; the rest trucked away. `keep` = the share of each counted good enough for the work's stars
  piles: { topsoilKeep: 0.75, topsoilClay: 0.15, backfillKeep: 0.75 },   // (90% of the backfill barely fits its staked spot at the dirt's resting slope: checker)
}];
export const jobById = (id) => JOBS.find((j) => j.id === id) || null;

// Where the job sits on the ground: the floor rectangle (house plus working room) centred at cx, cz, its long side
// along `heading` (radians, 0 = along x), and the grade (the floor's height) from the ground at the four house corners
export function layout(job, grid, cx, cz, heading = 0) {
  const L = job.house[0] + 2 * job.room, W = job.house[1] + 2 * job.room;
  const c = Math.cos(heading), s = Math.sin(heading);
  const at = (u, v) => [cx + u * c - v * s, cz + u * s + v * c];
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => at(a * job.house[0] / 2, b * job.house[1] / 2));
  let g = 0; for (const [x, z] of corners) g += origAt(grid, x, z); g /= 4;
  return { cx, cz, heading, L, W, corners, top: g, grade: g - job.depth, at };
}
function origAt(grid, x, z) {
  const cx = Math.max(0, Math.min(grid.nx - 1, Math.round((x - grid.x0) / grid.dx)));
  const cz = Math.max(0, Math.min(grid.nz - 1, Math.round((z - grid.z0) / grid.dx)));
  return grid.orig[cz * grid.nx + cx];
}

// The buried lines of a job where it sits: each a straight run along the floor's long side, past both ends of the lot
// (ext m beyond the floor), clipped to nothing (the drawing clips to the ground grid). a, b: its ends [x, z]
export function layoutLines(job, site, ext = 8) {
  return (job.lines || []).map((l) => {
    const v = l.side * (site.W / 2 + l.out), u = site.L / 2 + ext;
    return { ...l, a: site.at(-u, v), b: site.at(u, v) };
  });
}
// how far below the ground (original) a line's middle is at the point of it nearest (x, z), and how far (x, z) is from
// it sideways: { d (m, across), y (its middle's height), t (0..1 along) }
export function lineNear(grid, line, x, z) {
  const ax = line.a[0], az = line.a[1], bx = line.b[0] - ax, bz = line.b[1] - az, L2 = bx * bx + bz * bz;
  const t = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / L2)), qx = ax + bx * t, qz = az + bz * t;
  return { d: Math.hypot(x - qx, z - qz), y: origAt(grid, qx, qz) - line.depth - line.r, t, q: [qx, qz] };
}
// The teeth against the lines: a line is struck when a tooth point comes within 3 cm of the pipe (across and down onto
// its top; the bucket digging toward it from above or the side). After a strike that line is fixed and waits until
// every tooth is half a metre clear of it before it can be struck again. check(points) -> the struck line or null
export class LineWatch {
  constructor(grid, lines) { this.grid = grid; this.lines = lines.map((l) => ({ ...l, armed: true })); }
  check(points) {
    for (const l of this.lines) {
      let hit = null, near = false;
      for (const P of points) {
        const n = lineNear(this.grid, l, P[0], P[2]), dy = P[1] - n.y;
        if (n.t > 0 && n.t < 1 && n.d <= l.r + 0.03 && dy <= l.r + 0.03 && dy >= -l.r - 0.5) hit = hit || [n.q[0], n.y, n.q[1]];
        if (n.d < 0.5 + l.r && Math.abs(dy) < 0.5 + l.r) near = true;
      }
      if (!l.armed) { if (!near) l.armed = true; continue; }
      if (hit) { l.armed = false; return { line: l, at: hit }; }
    }
    return null;
  }
}

// The floor today, cell by cell inside the rectangle. Surface = bank + loose (caved bank and spilled dirt sit on the
// floor too); "too deep" reads the bank alone (a cut below grade cannot be fixed by dirt lying on it).
export function measureFloor(grid, site) {
  const c = Math.cos(site.heading), s = Math.sin(site.heading), hl = site.L / 2, hw = site.W / 2, g = site.grade;
  const r = Math.hypot(hl, hw);
  const cx0 = Math.max(0, Math.floor((site.cx - r - grid.x0) / grid.dx)), cx1 = Math.min(grid.nx - 1, Math.ceil((site.cx + r - grid.x0) / grid.dx));
  const cz0 = Math.max(0, Math.floor((site.cz - r - grid.z0) / grid.dx)), cz1 = Math.min(grid.nz - 1, Math.ceil((site.cz + r - grid.z0) / grid.dx));
  const m = { cells: 0, onGrade: 0, high: 0, deep: 0, dirty: 0, toDig: 0, overDig: 0, worstDeep: 0, outside: 0, topDug: 0, clayDug: 0 };
  const TD = site.topsoilDepth ?? 0.30;   // (js/dirt.js SOIL.topsoilDepth)
  for (let iz = cz0; iz <= cz1; iz++) for (let ix = cx0; ix <= cx1; ix++) {
    const x = grid.x0 + ix * grid.dx - site.cx, z = grid.z0 + iz * grid.dx - site.cz;
    const u = x * c + z * s, v = -x * s + z * c;
    if (Math.abs(u) > hl || Math.abs(v) > hw) continue;
    const i = iz * grid.nx + ix, bank = grid.bank[i], surf = bank + grid.loose[i];
    m.cells++;
    // what has come out of this cell so far, topsoil then clay (the piles are only charged for dirt that was dug: audit 10 Dec, H6-2)
    if (grid.orig) { const out = Math.max(0, grid.orig[i] - bank); m.topDug += Math.min(TD, out) * grid.A; m.clayDug += Math.max(0, out - TD) * grid.A; }
    if (bank < g - TOL) { m.deep++; m.overDig += (g - bank) * grid.A; m.worstDeep = Math.max(m.worstDeep, g - bank); }
    else if (surf > g + TOL) { m.high++; m.toDig += (surf - g) * grid.A; }
    else { m.onGrade++; if (grid.loose[i] > 0.03) m.dirty++; }
  }
  // the house must fit the grid: cells of the rectangle off the grid can never be dug
  m.outside = Math.max(0, Math.round(site.L * site.W / grid.A) - m.cells);
  m.share = m.cells ? m.onGrade / (m.cells + m.outside) : 0;
  return m;
}

// What the piles should hold (bank m3, as it lay in the ground): all the topsoil off the floor, and the working room's
// depth of clay round the house to backfill it. soil = { swell, topsoilDepth } (js/dirt.js SOIL)
export function pileNeeds(job, site, soil) {
  return { topsoil: site.L * site.W * soil.topsoilDepth, backfill: (site.L * site.W - job.house[0] * job.house[1]) * job.depth };
}
// What the piles do hold, from the pile ground's tally of each staked spot ({ loose, topsoil } in loose m3, the dirt
// there since the job started), in bank m3: topsoil kept (only what is in the topsoil spot counts), clay mixed into it,
// clay kept for backfill (topsoil in the backfill pile is no use and does not count), and whether each is good enough
export function pileCheck(job, site, soil, tally) {
  const need = pileNeeds(job, site, soil), k = job.piles, sw = soil.swell, T = tally.topsoil || { loose: 0, topsoil: 0 }, B = tally.backfill || { loose: 0, topsoil: 0 };
  const top = T.topsoil / sw, clayInTop = Math.max(0, T.loose - T.topsoil) / sw, fill = Math.max(0, B.loose - B.topsoil) / sw;
  const clayShare = T.loose > 1e-6 ? clayInTop / (top + clayInTop) : 0;
  return { need, top, clayInTop, clayShare, fill,
    topOk: top >= k.topsoilKeep * need.topsoil && clayShare <= k.topsoilClay, fillOk: fill >= k.backfillKeep * need.backfill };
}

// The two staked spots on the pile ground (its rectangle [x0, z0, x1, z1]): topsoil the west part, a gap, backfill the
// larger east part (it holds more than twice as much)
export function pileSpots(area) {
  const [x0, z0, x1, z1] = area, w = x1 - x0;
  return { topsoil: [x0, z0, x0 + 0.42 * w, z1], backfill: [x0 + 0.48 * w, z0, x1, z1] };
}

// The running job: time, fuel and the bad moments, added up as it plays
export class JobRun {
  constructor(job, site, trucks = 1) { Object.assign(this, { job, site, trucks, t: 0, exL: 0, trL: 0, strikes: [], tipovers: 0, bumps: 0, loads0: null }); }
  tick(dt, exEffort, trEffort, truckOn) {
    if (!(dt > 0)) return;
    this.t += dt;
    this.exL += (RATES.exFuel[0] + RATES.exFuel[1] * exEffort) * dt / 3600;
    const n = +truckOn;   // how many trucks are running (true = one); trEffort = their efforts added up
    if (n) this.trL += (RATES.trFuel[0] * n + RATES.trFuel[1] * trEffort) * dt / 3600;
  }
  // a buried line struck: the repair on the statement, a star off, and the hours the job stood while it was fixed (the
  // machine and truck are on hire through them, and they count toward the schedule)
  strike(line) {
    this.strikes.push({ what: line.what, note: `${line.note}; the job stood ${line.delay} h`, cost: line.cost });
    this.t += line.delay * 3600;
  }
}

const money = (x) => Math.round(x);
// The job statement: what it paid, what it cost, profit or loss (positive = money in)
export function statement(run, floor, loads, piles = null) {
  const job = run.job, h = run.t / 3600;
  const done = Math.min(1, floor.share / 0.95);   // the builder pays for the floor that is done (95% on grade = all)
  const rows = [];
  rows.push({ what: 'Contract price', note: `basement, ${job.house[0]} by ${job.house[1]} m, ${job.depth} m deep`, amount: job.price });
  if (done < 1) rows.push({ what: 'Held back: floor not finished', note: `${Math.round(floor.share * 100)}% of the floor on grade`, amount: -money(job.price * (1 - done)) });
  rows.push({ what: 'Excavator and operator', note: `${h.toFixed(2)} h at $${RATES.excavator}`, amount: -money(h * RATES.excavator) });
  const nt = run.trucks || 1;   // every truck hired is on hire the whole job
  rows.push({ what: nt > 1 ? `${nt} rock trucks and drivers` : 'Rock truck and driver', note: `${nt > 1 ? `${nt} × ` : ''}${h.toFixed(2)} h at $${RATES.truck}`, amount: -money(nt * h * RATES.truck) });
  rows.push({ what: 'Fuel', note: `${Math.round(run.exL + run.trL)} L at $${RATES.fuel.toFixed(2)}`, amount: -money((run.exL + run.trL) * RATES.fuel) });
  rows.push({ what: 'Dump fees', note: `${loads} load${loads === 1 ? '' : 's'} at $${RATES.dump}`, amount: -money(loads * RATES.dump) });
  rows.push({ what: 'Site costs', note: 'machine moved in and out, the locate, the site toilet', amount: -job.site });
  if (floor.overDig > 0.05) rows.push({ what: 'Gravel under the footings', note: `${floor.overDig.toFixed(1)} m³ dug too deep`, amount: -money(floor.overDig * RATES.gravel) });
  if (piles) {   // the piles (pileCheck): topsoil not kept is bought back, clay in its pile sorted out, backfill short trucked in
    // (only dirt that was dug can be lost: a job finished early was charged for the whole plan's topsoil and backfill. Audit 10 Dec, H6-2)
    const topOut = floor.topDug ?? piles.need.topsoil, clayOut = floor.clayDug ?? piles.need.backfill;
    const lost = Math.max(0, Math.min(piles.need.topsoil, topOut) - piles.top), short = Math.max(0, Math.min(piles.need.backfill, clayOut) - piles.fill);
    if (lost > 0.5) rows.push({ what: 'Topsoil bought back', note: `${lost.toFixed(0)} of ${piles.need.topsoil.toFixed(0)} m³ not in the topsoil pile`, amount: -money(lost * RATES.topsoil) });
    if (piles.clayInTop > 0.5) rows.push({ what: 'Clay sorted out of the topsoil', note: `${piles.clayInTop.toFixed(0)} m³, ${Math.round(piles.clayShare * 100)}% of that pile`, amount: -money(piles.clayInTop * RATES.sort) });
    if (short > 0.5) rows.push({ what: 'Backfill trucked back in', note: `${short.toFixed(0)} of ${piles.need.backfill.toFixed(0)} m³ not kept`, amount: -money(short * RATES.fill) });
  }
  for (const s of run.strikes) rows.push({ what: `Repair: ${s.what}`, note: s.note || '', amount: -money(s.cost) });
  if (h > job.hours) rows.push({ what: 'Late: the footing crew waited', note: `${(h - job.hours).toFixed(1)} h past the ${job.hours} h schedule`, amount: -money((h - job.hours) * RATES.late) });
  const profit = rows.reduce((a, r) => a + r.amount, 0);
  return { rows, profit, hours: h };
}

// Stars (1 to 3): the floor first (most of the score), then damage, and time only between two and three
export function starsFor(run, floor, piles = null) {
  let s = floor.share >= 0.95 && floor.overDig <= 0.25 && floor.dirty <= 0.05 * floor.cells ? 2 : floor.share >= 0.8 ? 1 : 0;
  if (s === 2 && piles && !(piles.topOk && piles.fillOk)) s = 1;   // the work is the floor and the piles: topsoil kept clean, backfill kept
  s = Math.max(0, s - run.strikes.length - run.tipovers);   // each strike or tip-over takes a star
  if (s === 2 && run.t / 3600 <= run.job.hours) s = 3;
  return s;
}

// The company: its money, its one bank loan, and each job's best stars. store = { load(), save(obj) } (the browser's
// local storage in the game, a plain object in the tests)
export class Company {
  constructor(store) { this.store = store; this.d = Object.assign(Company.fresh(), (store && store.load()) || {}); }
  static fresh() { return { balance: START_BALANCE, loan: 0, hadLoan: false, folds: 0, best: {}, done: {} }; }
  save() { if (this.store) this.store.save(this.d); }
  get balance() { return this.d.balance; }
  get loan() { return this.d.loan; }
  open(id) { const i = JOBS.findIndex((j) => j.id === id); return i <= 0 || (this.d.done[JOBS[i - 1].id] || 0) > 0; }
  // book a finished job: profit in, half of any profit to the loan, then the bank (once) or the company folds
  settle(id, st, stars) {
    const d = this.d, before = d.balance;
    let repaid = 0, event = 'ok';
    d.balance += st.profit;
    if (d.loan > 0 && st.profit > 0) { repaid = Math.min(d.loan, Math.round(st.profit / 2)); d.loan -= repaid; d.balance -= repaid; }
    d.best[id] = Math.max(d.best[id] || 0, stars);
    if (stars > 0) d.done[id] = (d.done[id] || 0) + 1;
    if (d.balance < 0 && !d.hadLoan) {
      const lent = -d.balance + 5000;   // the bank tops you back up to $5,000
      d.loan += lent; d.balance = 5000; d.hadLoan = true; event = 'loan';
      this.save(); return { before, after: d.balance, repaid, lent, event };
    }
    if (d.balance < 0) {   // under again: money and equipment gone, back to job 1, best stars kept
      const best = d.best, folds = d.folds + 1;
      this.d = Object.assign(Company.fresh(), { best, folds });
      this.save(); return { before, after: this.d.balance, repaid, event: 'folded' };
    }
    this.save(); return { before, after: d.balance, repaid, event };
  }
}
