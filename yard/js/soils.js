// The soils of the small dirt yard, one line of real behaviour each (ground.js moves them, ballgpu.js rubs and sticks their lumps, groundlook.js draws them).
// Weights and swell are about what the earthmoving handbooks give for dug material; slopes, grip and cling are set so the lumps do what the real clips do.
//   swell   how much more room it takes once dug          loose   kg in a loose cubic metre
//   rest    the slope it comes to rest at, degrees (from, to: no two spots alike)
//   hold    walls, for dry, damp and wet ground: [how tall a fresh cut stands, m, how tall an old one stands, m, seconds until a 2.4 m wall goes (and how fast it ages, s, when even a fresh 2.4 m cut won't stand)]; null: it runs at once.
//           A wall's limit sinks from the first to the second as it ages (the same law as the big yard's walls, dirt.js WALL). Site time runs fast here: about 2 days of it in 2 minutes
//   warn    seconds of cracking and crumbling before a slab goes (at most)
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
  { name: 'topsoil', rocks: [0.15, 0.3], dries: 75, swell: 1.3, loose: 1300, rest: [35, 42], hold: [[3.4, 0.8, 40], [3.4, 0.9, 25], [3.0, 0.5, 8]], warn: 8, slab: 1.0, crumb: 0.3, cut: 4.5e4, fail: [1.7, 1.5], pack: 0.2, give: 0.04, sink: 0.012, hard: 2.5, mu: 0.7, grip: 0.28, steel: 0.4, bite: [0.13, 0.05, 1.4], clods: [20, 0.25], marks: [0.75, 0.6], glue: 32, cling: 1.2, stick: 0.6,
    dry: { dust: 1, marks: [0.4, 0.25], glue: 18, loose: 1200, rest: [33, 38], cling: 0.3, stick: 0, crumb: 0.5, grip: 0.24 }, wet: { marks: [0.6, 0.9], glue: 12, loose: 1500, rest: [26, 33], cling: 2.2, stick: 2.5, mu: 0.5, grip: 0.1, cut: 3.6e4, sink: 0.05, squeeze: true } },
  { name: 'clay', rocks: [0.6, 0.6], dries: 100, swell: 1.3, loose: 1500, rest: [36, 43], hold: [[4.5, 1.3, 120], [4.0, 1.2, 60], [3.2, 0.8, 15]], warn: 12, slab: 1.5, crumb: 0.06, cut: 1.05e5, fail: [2.4, 1.2], pack: 0.18, give: 0.03, sink: 0.006, hard: 2.2, mu: 0.75, grip: 0.3, steel: 0.4, bite: [0.17, 0.062, 2.4], clods: [34, 0.1], marks: [1, 0.9], glue: 28, cling: 1.6, stick: 2.4,
    dry: { dust: 0.7, marks: [0.7, 0.35], glue: 55, loose: 1400, rest: [35, 40], cling: 0.8, stick: 0.1, cut: 1.4e5, crumb: 0.12 }, wet: { marks: [0.9, 1], glue: 15, loose: 1700, rest: [26, 33], cling: 2.2, stick: 4, mu: 0.45, grip: 0.1, cut: 7e4, sink: 0.05, squeeze: true } },
  { name: 'gravel', rocks: [1.6, 0.6], dries: 50, swell: 1.12, loose: 1650, rest: [31, 35], hold: [null, null, null], warn: 0, slab: 0, crumb: 0, cut: 5e4, fail: [0.9, 0.5], pack: 0.08, give: 0.015, sink: 0.01, hard: 0.6, mu: 0.65, grip: 0.3, steel: 0.35, clods: [1, 1], glue: 0, cling: 0, stick: 0, dry: { dust: 0.35, loose: 1600 }, wet: { loose: 1800 } },
  { name: 'wet dirt', rocks: [0.25, 0.4], swell: 1.2, loose: 1850, rest: [18, 24], hold: [[1.5, 0.35, 2, 10], [1.5, 0.35, 2, 10], [1.5, 0.35, 2, 10]], warn: 2, slab: 1.1, crumb: 0.2, cut: 3.5e4, fail: [1.2, 0.8], pack: 0.1, give: 0.08, sink: 0.11, squeeze: true, hard: 0, mu: 0.35, grip: 0.06, steel: 0.5, bite: [0.1, 0.03, 1.2], clods: [16, 0.25], marks: [0.3, 0.8], glue: 6, cling: 3, stick: 5 },
  // (sand: nothing holds it dry; damp, the water between the grains does, for a little while)
  { name: 'sand', rocks: [0.1, 0.3], dries: 50, swell: 1.12, loose: 1500, rest: [33, 38], hold: [null, [3.0, 0.3, 10], [2.7, 0.2, 3]], warn: 2, slab: 0.8, crumb: 0.5, cut: 2.4e4, fail: [1.0, 0.6], pack: 0.08, give: 0.03, sink: 0.018, hard: 0.6, mu: 0.6, grip: 0.3, steel: 0.35, clods: [10, 0.4], glue: 4, cling: 0.6, stick: 0.1,
    dry: { dust: 1, glue: 0, loose: 1450, rest: [30, 35], cling: 0, stick: 0, grip: 0.26, crumb: 0 }, wet: { glue: 3, loose: 1800, rest: [26, 32], cling: 0.8, stick: 0.8, mu: 0.5, grip: 0.18, sink: 0.03, squeeze: true } },
  // (snow: a quarter of the weight; tracks and steel squash it to about half instead of pushing it aside)
  { name: 'snow', swell: 1.08, loose: 350, rest: [38, 45], hold: [[2.2, 0.5, 2, 10], [3.2, 1.2, 120], [3.0, 0.8, 40]], warn: 6, slab: 1.2, crumb: 0.15, cut: 1.1e4, fail: [2.0, 1.0], pack: 0.5, give: 0.25, sink: 0.25, hard: 3, mu: 0.75, grip: 0.3, steel: 0.2, bite: [0.15, 0.04, 1.8], clods: [28, 0.15], marks: [0.5, 0.8], glue: 20, cling: 0.5, sets: 20, stick: 0.5, dust: 2.5,
    dry: { dust: 12, glue: 15, loose: 220, rest: [34, 40], cling: 0.3, stick: 0, crumb: 0.4, sink: 0.35 }, wet: { dust: 0, glue: 25, loose: 550, cling: 1.6, stick: 2, sink: 0.15, cut: 1.5e4 } },
];
export const WET = ['dry', 'damp', 'wet'];
// the soils as they are in dry (0), damp (1) or wet (2) ground, with each one's wall law worked out: limit(age) = hl + (hs - hl) exp(-age / tau)
export const soilsIn = (w) => SOILS.map((s) => { const q = { ...s, ...(w === 0 ? s.dry : w === 2 ? s.wet : null) }, h = s.hold[w]; return h ? { ...q, hd: h, hs: h[0], hl: h[1], tau: h[3] || h[2] / Math.log((h[0] - h[1]) / (2.4 - h[1])) } : { ...q, hd: null, hs: 0, hl: 0, tau: 1 }; });
// DAMPNESS is a number, 0 dry, 1 damp, 2 wet, and every square and lump has its own (ground.js). What it does to a soil goes in five steps: dry, half dry, damp, soggy, wet.
// The steps in between are halfway (damp dirt raises no dust, however little damp; only snow flies anyway)
export const STEPS = 5;
const half = (p, q, up) => { const m = (a, b) => (typeof a === 'number' && typeof b === 'number' ? (a + b) / 2 : a ?? b), g = (a, b) => Math.sqrt(a * b), r = { ...p }; for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) r[k] = Array.isArray(p[k]) && Array.isArray(q[k]) && k !== 'hold' ? p[k].map((v, i) => m(v, q[k][i])) : m(p[k], q[k]);
  for (const k of ['cling', 'stick', 'glue']) r[k] = ((p[k] || 0) + (q[k] || 0)) / 2; r.tau = !p.hd ? q.tau : !q.hd ? p.tau : g(p.tau, q.tau); if (p.hd && q.hd) { r.hd[2] = g(p.hd[2], q.hd[2]); if (p.hd[3] && q.hd[3]) r.hd[3] = g(p.hd[3], q.hd[3]); } r.dust = p.name === 'snow' ? ((p.dust || 0) + (q.dust || 0)) / 2 : 0; r.squeeze = up ? q.squeeze : p.squeeze; return r; };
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
