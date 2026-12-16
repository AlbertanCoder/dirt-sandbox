// The soils of the small dirt yard, one line of real behaviour each (ground.js moves them, ballgpu.js rubs and sticks their lumps, groundlook.js draws them).
// Weights and swell are about what the earthmoving handbooks give for dug material; slopes, grip and cling are set so the lumps do what the real clips do.
//   swell   how much more room it takes once dug          loose   kg in a loose cubic metre
//   rest    the slope it comes to rest at, degrees (from, to: no two spots alike)
//   stand   how tall a straight wall of it stands, m (0: none, it runs)      wait  seconds a wall that is too tall holds before it lets go
//   slab    how long a piece comes off, in wall heights   crumb   how often a fresh edge crumbles
//   cut     what it takes to cut it, Pa                   fail    how steeply it breaks ahead of the teeth (rise over run: least, and how much more)
//   pack    how much of its loose height traffic can squeeze out    give    how deep steel dents the firm ground, m    sink  how deep tracks sink in, m
//   hard    how much harder to dig traffic makes it (times)
//   mu, grip  rubbing between lumps, and how badly they roll        steel  rubbing on steel
//   cling, stick  how hard a lump holds to the next one, and to steel, in its own weights
export const SOILS = [
  { name: 'topsoil', swell: 1.3, loose: 1300, rest: [35, 42], stand: 1.25, wait: [1.5, 5], slab: 1.0, crumb: 0.3, cut: 4.5e4, fail: [1.7, 1.5], pack: 0.2, give: 0.04, sink: 0.012, hard: 2.5, mu: 0.7, grip: 0.16, steel: 0.4, cling: 1.2, stick: 0.2 },
  { name: 'clay', swell: 1.3, loose: 1500, rest: [36, 43], stand: 1.7, wait: [3, 9], slab: 1.5, crumb: 0.06, cut: 1.05e5, fail: [2.4, 1.2], pack: 0.18, give: 0.03, sink: 0.006, hard: 2.2, mu: 0.7, grip: 0.2, steel: 0.4, cling: 4, stick: 0.8 },
  { name: 'gravel', swell: 1.12, loose: 1650, rest: [31, 35], stand: 0, wait: [0, 0], slab: 0, crumb: 0, cut: 5e4, fail: [0.9, 0.5], pack: 0.08, give: 0.015, sink: 0.01, hard: 0.6, mu: 0.65, grip: 0.11, steel: 0.35, cling: 0, stick: 0 },
  { name: 'wet dirt', swell: 1.2, loose: 1850, rest: [18, 24], stand: 0.6, wait: [0.6, 2], slab: 1.1, crumb: 0.2, cut: 3.5e4, fail: [1.2, 0.8], pack: 0.1, give: 0.08, sink: 0.11, hard: 0, mu: 0.35, grip: 0.06, steel: 0.5, cling: 3, stick: 5 },
];
// what a yard is made of, from the top down: [kind, how thick, m]
export const YARDS = {
  dirt: { name: 'Topsoil on clay', layers: [[0, 0.3], [1, 99]] },
  clay: { name: 'Clay', layers: [[1, 99]] },
  gravel: { name: 'Gravel', layers: [[2, 99]] },
  wet: { name: 'Wet dirt', layers: [[3, 99]] },
};
