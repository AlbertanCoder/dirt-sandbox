// Dust off dry ground in the dirt yard (the puffs are the old game's, smoke.js makeDust). Nothing here is timed or placed by hand: a lump that
// lands gives up the energy it lost, and dry dirt makes that much dust. So a wall coming down, a tipped load and a single clod each raise their own share.
import { makeDust } from './smoke.js?b=27ede1ba89';
const CELL = 0.5, FADE = 0.8;   // m; seconds in which dirt that landed too softly for a puff is forgotten
export function groundDust(THREE, scene, ren, cam, { slow = false, hues }) {
  const D = makeDust(THREE, scene, ren, cam, { max: slow ? 90 : 240 }), per = slow ? 100 : 40, cells = new Map(), pale = new THREE.Color(1, 0.97, 0.92);   // (joules to a puff)
  const tint = hues.map((h) => new THREE.Color(h).multiplyScalar(1.25).lerp(pale, 0.06)), col = (k) => [tint[k].r, tint[k].g, tint[k].b], L = { D, puffs: { land: 0, track: 0 }, joules: 0 };
  // a lump of soil k landed here and lost this much energy (J); dusty: how readily that soil dusts, 0 to about 1
  L.land = (x, y, z, k, J, dusty) => {
    if (!(dusty > 0)) return; L.joules += J; const key = Math.round(x / CELL) * 4096 + Math.round(z / CELL), c = cells.get(key) || { J: 0 }; c.J += J * dusty; c.x = x; c.y = y; c.z = z; c.k = k; cells.set(key, c);
    while (c.J > per) { c.J -= per; L.puffs.land++; const a = Math.random() * 6.283, v = 0.5 + 0.7 * Math.random(); D.puff([x + 0.2 * Math.cos(a), y + 0.12, z + 0.2 * Math.sin(a)], { vel: [v * Math.cos(a), 0.45, v * Math.sin(a)], spread: 0.35, size: 0.75, grow: 1.1, life: 4, lift: 0.35, thick: slow ? 0.75 : 0.55, color: col(k) }); }
  };
  // a track running over dry ground lifts it at the end it leaves behind
  L.track = (id, dt, x, y, z, v, k, dusty) => {
    if (!(dusty > 0) || v < 0.15) return; const rate = (slow ? 4 : 9) * Math.min(1.5, v) * Math.min(1.5, dusty); L.puffs.track += rate * dt;
    D.emit(id, dt, rate, [x, y + 0.1, z], { vel: [0, 0.35, 0], spread: 0.4, size: 0.7, grow: 1.1, life: 3.2, lift: 0.3, thick: slow ? 0.65 : 0.5, color: col(k) });
  };
  L.step = (dt) => { const q = Math.exp(-dt / FADE); for (const [key, c] of cells) { c.J *= q; if (c.J < 1) cells.delete(key); } D.step(dt); };
  L.clear = () => { cells.clear(); D.clear(); L.puffs.land = L.puffs.track = 0; L.joules = 0; };
  return L;
}
