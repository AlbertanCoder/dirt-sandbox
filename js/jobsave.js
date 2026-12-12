// A job in progress, kept on this device so a reload does not lose it (audit 10 Dec, H6-1: a job runs about 4 real hours
// and a phone reloads a page in the background; nothing of a running job was written down). The browser's database
// (IndexedDB) takes typed arrays as they are; the 5 MB text storage the settings use is too small for the ground.
// What is kept: the job, its trucks and clock, fuel and strikes, the loads gone, the piles' starting tally, and every
// ground cell that is not as it started (the pad and the pile ground), as an index list and its four layers.
const DB = 'dirtsandbox', STORE = 'save', KEY = 'job';
const open = () => new Promise((res, rej) => {
  if (!window.indexedDB) { rej(new Error('no IndexedDB')); return; }
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => { const t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE)); t.oncomplete = () => { db.close(); res(q && q.result); }; t.onerror = t.onabort = () => { db.close(); rej(t.error); }; });
};
export const jobStore = {
  put: (snap) => tx('readwrite', (s) => s.put(snap, KEY)).catch(() => null),
  get: () => tx('readonly', (s) => s.get(KEY)).catch(() => null),
  clear: () => tx('readwrite', (s) => s.delete(KEY)).catch(() => null),
};

// the cells of a ground that have changed: where the undisturbed soil is not at its original height, or loose dirt lies
export function packGround(g) {
  let n = 0; const N = g.bank.length;
  for (let i = 0; i < N; i++) if (g.bank[i] !== g.orig[i] || g.loose[i] > 0) n++;
  const idx = new Uint32Array(n), bank = new Float64Array(n), loose = new Float64Array(n), ltop = new Float64Array(n), lsand = new Float64Array(n);
  for (let i = 0, k = 0; i < N; i++) if (g.bank[i] !== g.orig[i] || g.loose[i] > 0) { idx[k] = i; bank[k] = g.bank[i]; loose[k] = g.loose[i]; ltop[k] = g.ltop[i]; lsand[k] = g.lsand ? g.lsand[i] : 0; k++; }
  return { N, idx, bank, loose, ltop, lsand, packed: g.packed || 0, packedSand: g.packedSand || 0 };   // (packed: bank m3 a pressing bucket packed down, js/dirt.js PRESS)
}
// back onto a fresh ground of the same size (false: not the same ground, left alone)
export function unpackGround(g, p) {
  if (!p || p.N !== g.bank.length) return false;
  for (let k = 0; k < p.idx.length; k++) { const i = p.idx[k]; g.bank[i] = p.bank[k]; g.loose[i] = p.loose[k]; g.ltop[i] = p.ltop[k]; if (g.lsand) g.lsand[i] = p.lsand[k]; }
  if (p.packed) g.packed = p.packed; if (p.packedSand) g.packedSand = p.packedSand;
  return true;
}
