// The grain lab's physics on its own core (the owner on his iPhone, 5 Dec: "bit choppy"): the page draws, this works
// out the grains, so the drawing never waits on the physics. It runs the same js/grains.js as the page does
// (loadBucket is fully repeatable, so both start from the very same load); each "tick" it steps and sends back
// where every grain is.
import { Grains, Bucket, loadBucket, CARRY } from './grains.js?b=a151909502';

const CURL = 1.4, CURL_MAX = 2.1;
let g = null, bk = null, dumping = false, tDump = 0, gen = 0;
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'reset') {
    g = new Grains(m.max); bk = new Bucket(); bk.pos = [0, 2.4, 0]; loadBucket(g, bk, m.R, 7, m.moist);
    dumping = false; tDump = 0; gen = m.gen;
  } else if (m.type === 'dump') { dumping = true; tDump = 0; }
  else if (m.type === 'tick' && g) {
    const t0 = performance.now();
    for (let s = 0; s < m.steps; s++) {
      if (dumping) { tDump += 1 / 60; bk.ang = Math.min(CURL_MAX, CARRY + tDump * CURL); }
      bk.place(); g.step(1 / 60);
    }
    const n = g.n, buf = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { buf[3 * i] = g.x[i]; buf[3 * i + 1] = g.y[i]; buf[3 * i + 2] = g.z[i]; }
    postMessage({ gen, n, buf, ang: bk.ang, ms: performance.now() - t0 }, [buf.buffer]);
  }
};
