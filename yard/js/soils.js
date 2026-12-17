// The soils of the small dirt yard, one line of real behaviour each (ground.js moves them, ballgpu.js rubs and sticks their lumps, groundlook.js draws them).
// Weights and swell are about what the earthmoving handbooks give for dug material; slopes, grip and cling are set so the lumps do what the real clips do.
//   swell   how much more room it takes once dug          loose   kg in a loose cubic metre
//   rest    the slope it comes to rest at, degrees (from, to: no two spots alike)
//   str     what holds it together, for dry, damp and wet ground: [cohesion c of a fresh cut, kPa, friction angle phi, degrees, the same two once it is old, how fast it fades, s].
//           How high a face stands is worked out from these (walls.js). No c: it runs at once. Site time runs fast here: a minute is about a day
//   weight  kN in a cubic metre of firm ground           fill    how well it holds once packed (PACKED times this)
//   warn    seconds of cracking and crumbling before a wedge goes (at most; the further past its limit, the sooner)
//   dry, wet  what is different when the ground is dry or wet (the rest of the line is damp ground)
//   slab    how long a piece comes off, in wall heights   crumb   how often a fresh edge crumbles
//   cut     what it takes to cut it, Pa                   fail    how steeply it breaks ahead of the teeth (rise over run: least, and how much more)
//   pack    how much of its loose height traffic can squeeze out    give    how deep steel dents the firm ground, m    sink  how deep tracks sink in, m      squeeze  it comes up beside the track instead of packing down
//   hard    how much harder to dig traffic makes it (times)
//   mu, grip  rubbing between lumps, and how badly they roll        steel  rubbing on steel
//   sets    steps of hardly moving before it locks in place (90 unless it says)
//   dust    how readily it dusts when it lands or is driven on (none unless it says: damp and wet dirt raise none, snow flies as powder until it is wet)
//   marks   how well firm ground keeps the marks of steel, 0 to 1: [the teeth's grooves, a smooth rubbed face] (none: it crumbles at once)
//   cling, stick  how hard a lump holds to the next one, and to steel, in its own weights
//   dries   how long its skin takes to dry, s (two thirds of the way; none: it never does)
//   rocks   how many are buried in it: [to the cubic metre, how big they get, m across] (none unless it says). The least is 15 cm, and most are small
//   glue    what it takes to pull two lumps of one clod apart, in a lump's own weights (0: it never comes in clods)
//   bite    how it breaks ahead of the teeth: [how far they go between one piece letting go and the next, m, how far the top lifts first, m, how flat the pieces are] (none: it runs, a little at every step)
//   clods   how firm ground comes apart: about how many lumps to a clod, and how much of it is fines
export const SOILS = [
  { name: 'topsoil', rocks: [0.15, 0.3], dries: 75, swell: 1.3, loose: 1300, rest: [35, 42], weight: 19, fill: 1, str: [[5, 32, 3, 32, 60], [5, 30, 3, 30, 45], [2, 26, 1.2, 26, 15]], warn: 8, slab: 1.0, crumb: 0.3, cut: 4.5e4, fail: [1.7, 1.5], pack: 0.2, give: 0.04, sink: 0.012, hard: 2.5, mu: 0.7, grip: 0.28, steel: 0.4, bite: [0.13, 0.05, 1.4], clods: [20, 0.25], marks: [0.75, 0.6], glue: 32, cling: 1.2, stick: 0.6,
    dry: { dust: 1, marks: [0.4, 0.25], glue: 18, loose: 1200, rest: [33, 38], cling: 0.3, stick: 0, crumb: 0.5, grip: 0.24 }, wet: { marks: [0.6, 0.9], glue: 12, loose: 1500, rest: [26, 33], cling: 2.2, stick: 2.5, mu: 0.5, grip: 0.1, cut: 3.6e4, sink: 0.05, squeeze: true } },
  { name: 'clay', rocks: [0.6, 0.6], dries: 100, swell: 1.3, loose: 1500, rest: [36, 43], weight: 19, fill: 1, str: [[30, 22, 6, 25, 70], [25, 20, 5, 25, 47], [2, 18, 2, 18, 20]], warn: 12, slab: 1.5, crumb: 0.06, cut: 1.05e5, fail: [2.4, 1.2], pack: 0.18, give: 0.03, sink: 0.006, hard: 2.2, mu: 0.75, grip: 0.3, steel: 0.4, bite: [0.17, 0.062, 2.4], clods: [34, 0.1], marks: [1, 0.9], glue: 28, cling: 1.6, stick: 2.4,
    dry: { dust: 0.7, marks: [0.7, 0.35], glue: 55, loose: 1400, rest: [35, 40], cling: 0.8, stick: 0.1, cut: 1.4e5, crumb: 0.12 }, wet: { marks: [0.9, 1], glue: 15, loose: 1700, rest: [26, 33], cling: 2.2, stick: 4, mu: 0.45, grip: 0.1, cut: 7e4, sink: 0.05, squeeze: true } },
  { name: 'gravel', rocks: [1.6, 0.6], dries: 50, swell: 1.12, loose: 1650, rest: [31, 35], weight: 19, fill: 0.1, str: [[0, 35, 0, 35, 1], [0, 35, 0, 35, 1], [0, 35, 0, 35, 1]], warn: 0, slab: 0, crumb: 0, cut: 5e4, fail: [0.9, 0.5], pack: 0.08, give: 0.015, sink: 0.01, hard: 0.6, mu: 0.65, grip: 0.3, steel: 0.35, clods: [1, 1], glue: 0, cling: 0, stick: 0, dry: { dust: 0.35, loose: 1600 }, wet: { loose: 1800 } },
  { name: 'wet dirt', rocks: [0.25, 0.4], swell: 1.2, loose: 1850, rest: [18, 24], weight: 19, fill: 0.3, str: [[5, 18, 1.8, 18, 10], [5, 18, 1.8, 18, 10], [5, 18, 1.8, 18, 10]], warn: 2, slab: 1.1, crumb: 0.2, cut: 3.5e4, fail: [1.2, 0.8], pack: 0.1, give: 0.08, sink: 0.11, squeeze: true, hard: 0, mu: 0.35, grip: 0.06, steel: 0.5, bite: [0.1, 0.03, 1.2], clods: [16, 0.25], marks: [0.3, 0.8], glue: 6, cling: 3, stick: 5 },
  // (sand: nothing holds it dry; damp, the water between the grains does, for a little while)
  { name: 'sand', rocks: [0.1, 0.3], dries: 50, swell: 1.12, loose: 1500, rest: [33, 38], weight: 19, fill: 0.15, str: [[0, 33, 0, 33, 1], [2, 33, 1, 33, 20], [1, 30, 0.6, 30, 10]], warn: 2, slab: 0.8, crumb: 0.5, cut: 2.4e4, fail: [1.0, 0.6], pack: 0.08, give: 0.03, sink: 0.018, hard: 0.6, mu: 0.6, grip: 0.3, steel: 0.35, clods: [10, 0.4], glue: 4, cling: 0.6, stick: 0.1,
    dry: { dust: 1, glue: 0, loose: 1450, rest: [30, 35], cling: 0, stick: 0, grip: 0.26, crumb: 0 }, wet: { glue: 3, loose: 1800, rest: [26, 32], cling: 0.8, stick: 0.8, mu: 0.5, grip: 0.18, sink: 0.03, squeeze: true } },
  // (snow: a quarter of the weight; tracks and steel squash it to about half instead of pushing it aside)
  { name: 'snow', swell: 1.08, loose: 350, rest: [38, 45], weight: 3.7, fill: 0.2, str: [[1.8, 30, 0.4, 30, 10], [2.6, 30, 1, 30, 235], [2.4, 28, 0.65, 28, 125]], warn: 6, slab: 1.2, crumb: 0.15, cut: 1.1e4, fail: [2.0, 1.0], pack: 0.5, give: 0.25, sink: 0.25, hard: 3, mu: 0.75, grip: 0.3, steel: 0.2, bite: [0.15, 0.04, 1.8], clods: [28, 0.15], marks: [0.5, 0.8], glue: 20, cling: 0.5, sets: 20, stick: 0.5, dust: 2.5,
    dry: { dust: 12, glue: 15, loose: 220, rest: [34, 40], cling: 0.3, stick: 0, crumb: 0.4, sink: 0.35 }, wet: { dust: 0, glue: 25, loose: 550, cling: 1.6, stick: 2, sink: 0.15, cut: 1.5e4 } },
];
export const WET = ['dry', 'damp', 'wet'];
// the soils as they are in dry (0), damp (1) or wet (2) ground
export const soilsIn = (w) => SOILS.map((s) => ({ ...s, ...(w === 0 ? s.dry : w === 2 ? s.wet : null) }));
// firm ground packed to 95%, dry, damp and wet: c and phi. Under 95% it holds less, over it more; each soil by its own share of it (fill)
export const PACKED = [[15, 32], [10, 30], [4, 28]];
const row = (r, w, q) => (w < 1 ? r[0][q] + (r[1][q] - r[0][q]) * Math.max(0, (w - 0.24) / 0.76) : r[1][q] + (r[2][q] - r[1][q]) * Math.min(1, w - 1));   // (dry weather's ground is 0.24 damp further down: that is dry here)
export const packedAt = (k, w, C) => [row(PACKED, w, 0) * SOILS[k].fill * Math.max(0.3, Math.min(1.6, 1 + 0.12 * (C - 95))), row(PACKED, w, 1)];
// ground nobody has packed, so many seconds after it was cut: [c, phi]
export const strengthAt = (k, w, age) => { const r = SOILS[k].str, f = Math.exp(-Math.max(0, age) / row(r, w, 4)), c = row(r, w, 2), p = row(r, w, 3); return [c + (row(r, w, 0) - c) * f, p + (row(r, w, 1) - p) * f]; };
// DAMPNESS is a number, 0 dry, 1 damp, 2 wet, and every square and lump has its own (ground.js). What it does to a soil goes in five steps: dry, half dry, damp, soggy, wet.
// The steps in between are halfway (damp dirt raises no dust, however little damp; only snow flies anyway)
export const STEPS = 5;
const half = (p, q, up) => { const m = (a, b) => (typeof a === 'number' && typeof b === 'number' ? (a + b) / 2 : a ?? b), r = { ...p }; for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) r[k] = Array.isArray(p[k]) && Array.isArray(q[k]) && k !== 'str' ? p[k].map((v, i) => m(v, q[k][i])) : m(p[k], q[k]);
  for (const k of ['cling', 'stick', 'glue']) r[k] = ((p[k] || 0) + (q[k] || 0)) / 2; r.dust = p.name === 'snow' ? ((p.dust || 0) + (q.dust || 0)) / 2 : 0; r.squeeze = up ? q.squeeze : p.squeeze; return r; };
export const soilsAt = () => { const e = [0, 1, 2].map(soilsIn), mid = (a, b, up) => e[a].map((s, k) => half(s, e[b][k], up)); return [e[0], mid(0, 1, false), e[1], mid(1, 2, true), e[2]]; };
// the ground under each weather: how damp its skin is, and how damp it is further down (it gets there within a few centimetres). Wet: it rains, nothing dries
export const SKY = [[0, 0.24], [0.3, 1], [2, 2]];
// what a yard is made of, from the top down: [kind, how thick, m]
export const YARDS = {
  dirt: { name: 'Topsoil on clay', layers: [[0, 0.3], [1, 99]] },
  clay: { name: 'Clay', layers: [[1, 99]] },
  gravel: { name: 'Gravel', layers: [[2, 99]] },
  wet: { name: 'Wet dirt', layers: [[3, 99]] },
  sand: { name: 'Sand', layers: [[4, 99]] },
  snow: { name: 'Snow', layers: [[5, 0.7], [0, 0.3], [1, 99]] },
};
