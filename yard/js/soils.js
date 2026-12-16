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
//   pack    how much of its loose height traffic can squeeze out    give    how deep steel dents the firm ground, m    sink  how deep tracks sink in, m
//   hard    how much harder to dig traffic makes it (times)
//   mu, grip  rubbing between lumps, and how badly they roll        steel  rubbing on steel
//   cling, stick  how hard a lump holds to the next one, and to steel, in its own weights
export const SOILS = [
  { name: 'topsoil', swell: 1.3, loose: 1300, rest: [35, 42], hold: [[3.4, 0.8, 40], [3.4, 0.9, 25], [3.0, 0.5, 8]], warn: 8, slab: 1.0, crumb: 0.3, cut: 4.5e4, fail: [1.7, 1.5], pack: 0.2, give: 0.04, sink: 0.012, hard: 2.5, mu: 0.7, grip: 0.16, steel: 0.4, cling: 1.2, stick: 0.2,
    dry: { loose: 1200, rest: [33, 38], cling: 0.3, stick: 0, crumb: 0.5, grip: 0.14 }, wet: { loose: 1500, rest: [26, 33], cling: 2.2, stick: 2.5, mu: 0.5, grip: 0.1, cut: 3.6e4, sink: 0.05 } },
  { name: 'clay', swell: 1.3, loose: 1500, rest: [36, 43], hold: [[4.5, 1.3, 120], [4.0, 1.2, 60], [3.2, 0.8, 15]], warn: 12, slab: 1.5, crumb: 0.06, cut: 1.05e5, fail: [2.4, 1.2], pack: 0.18, give: 0.03, sink: 0.006, hard: 2.2, mu: 0.7, grip: 0.2, steel: 0.4, cling: 4, stick: 0.8,
    dry: { loose: 1400, rest: [35, 40], cling: 1.5, stick: 0.1, cut: 1.4e5, crumb: 0.12 }, wet: { loose: 1700, rest: [26, 33], cling: 4, stick: 4, mu: 0.45, grip: 0.1, cut: 7e4, sink: 0.05 } },
  { name: 'gravel', swell: 1.12, loose: 1650, rest: [31, 35], hold: [null, null, null], warn: 0, slab: 0, crumb: 0, cut: 5e4, fail: [0.9, 0.5], pack: 0.08, give: 0.015, sink: 0.01, hard: 0.6, mu: 0.65, grip: 0.11, steel: 0.35, cling: 0, stick: 0, dry: { loose: 1600 }, wet: { loose: 1800 } },
  { name: 'wet dirt', swell: 1.2, loose: 1850, rest: [18, 24], hold: [[1.5, 0.35, 2, 10], [1.5, 0.35, 2, 10], [1.5, 0.35, 2, 10]], warn: 2, slab: 1.1, crumb: 0.2, cut: 3.5e4, fail: [1.2, 0.8], pack: 0.1, give: 0.08, sink: 0.11, hard: 0, mu: 0.35, grip: 0.06, steel: 0.5, cling: 3, stick: 5 },
];
export const WET = ['dry', 'damp', 'wet'];
// the soils as they are in dry (0), damp (1) or wet (2) ground, with each one's wall law worked out: limit(age) = hl + (hs - hl) exp(-age / tau)
export const soilsIn = (w) => SOILS.map((s) => { const q = { ...s, ...(w === 0 ? s.dry : w === 2 ? s.wet : null) }, h = s.hold[w]; return h ? { ...q, hs: h[0], hl: h[1], tau: h[3] || h[2] / Math.log((h[0] - h[1]) / (2.4 - h[1])) } : { ...q, hs: 0, hl: 0, tau: 1 }; });
// what a yard is made of, from the top down: [kind, how thick, m]
export const YARDS = {
  dirt: { name: 'Topsoil on clay', layers: [[0, 0.3], [1, 99]] },
  clay: { name: 'Clay', layers: [[1, 99]] },
  gravel: { name: 'Gravel', layers: [[2, 99]] },
  wet: { name: 'Wet dirt', layers: [[3, 99]] },
};
