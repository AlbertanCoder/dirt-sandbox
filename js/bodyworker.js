// Builds the dug dirt's surface off the game's own thread (js/bodynets.js does the numbers; js/dirtbody.js sends the
// points and draws what comes back). The points' and colours' arrays go back with the answer, to be filled again.
import { bodyBuilder } from './bodynets.js?b=181bbd9fa1';

let build = null;
self.onmessage = (ev) => {
  const m = ev.data;
  if (!build) build = bodyBuilder(m.opt || {});
  const o = build(m.P, m.n, m.r, m.C, m.clip || null);
  const pos = o.pos.slice(0, 3 * o.nv), nor = o.nor.slice(0, 3 * o.nv), col = o.col.slice(0, 3 * o.nv), idx = o.idx.slice(0, o.ni), loose = o.loose.slice(0, m.n);
  const back = [pos.buffer, nor.buffer, col.buffer, idx.buffer, loose.buffer, m.P.buffer]; if (m.C) back.push(m.C.buffer);
  self.postMessage({ id: m.id, pos, nor, col, idx, nv: o.nv, ni: o.ni, loose, nl: o.nl, ms: o.ms, D: o.D, cells: o.cells, P: m.P, C: m.C }, back);
};
