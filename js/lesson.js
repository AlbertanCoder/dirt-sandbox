// The hands-on first dig: a short lesson on the real machine. Each step ticks off when the player actually does it,
// with the player's own controls pictured (keyboard, controller or phone, and the lever pattern they use).
// js/menu.js starts it (How to play -> Try it) and calls update() every frame while it runs.

// what each step asks for, per device; L / R = which stick, and the lit direction on the little picture
function words(dev, iso) {
  const k = dev === 'keys', p = dev === 'pad', st = (side, dir) => (p ? `${side} stick ${dir}` : `${side} on-screen stick ${dir}`);
  const armIn = k ? (iso ? 'S' : 'K') : st(iso ? 'left' : 'right', 'back (down)');
  const boomDown = k ? (iso ? 'I' : 'W') : st(iso ? 'right' : 'left', 'forward (up)');
  const boomUp = k ? (iso ? 'K' : 'S') : st(iso ? 'right' : 'left', 'back (down)');
  const horn = k ? 'H' : p ? 'the A button' : 'the red HONK button';
  const arm = iso ? 'L' : 'R', boom = iso ? 'R' : 'L';
  return [
    { say: 'Swing the cab left and right', how: k ? 'Hold A, then D.' : `${st('left', 'side to side')}.`, lit: [['L', 'left'], ['L', 'right']] },
    { say: 'Lower the boom until the teeth touch the dirt', how: `${k ? 'Hold ' : ''}${boomDown}.`, lit: [[boom, 'up']] },
    { say: 'Dig: pull the arm in with the teeth in the dirt', how: `${k ? 'Hold ' : ''}${armIn}. If it stalls, lift the boom a touch.`, lit: [[arm, 'down']] },
    { say: 'Curl the bucket shut and lift it clear', how: `Curl: ${k ? 'J' : p ? 'right stick left' : 'right on-screen stick left'}. Then boom up: ${boomUp}.`, lit: [['R', 'left'], [boom, 'down']] },
    { say: 'Swing to the side and dump the bucket', how: `Swing: ${k ? 'A or D' : st('left', 'sideways')}. Bucket out: ${k ? 'L' : p ? 'right stick right' : 'right on-screen stick right'}.`, lit: [['L', 'right'], ['R', 'right']] },
    { say: 'Call the truck in with the horn', how: `Honk once: ${horn}. It comes round and backs up to you.`, lit: [] },
    { say: 'Stop the truck where you want it', how: `While it backs up, honk again (${horn}) to stop it. Wait too long and it backs right past you: honk and it comes in again.`, lit: [] },
    { say: 'Load a bucket into the truck', how: 'Fill the bucket, swing over the box and dump it in.', lit: [['L', 'left'], ['R', 'right']] },
    { say: 'Send the loaded truck away', how: `Honk (${horn}) and it drives off to dump. It comes back by itself.`, lit: [] },
  ];
}

export class Lesson {
  constructor(api, el) { this.a = api; this.el = el; this.on = false; }
  start(dev) {
    this.on = true; this.step = 0; this.doneT = 0; this.dev = dev; this.idle = 0; this.mem = {};
    this.el.style.display = ''; this.draw();
  }
  stop() { this.on = false; this.el.style.display = 'none'; }
  // has the player done the current step? (all read straight off the machine and the truck)
  done(i) {
    const a = this.a, ex = a.ex, b = a.bucket, t = a.truck, m = this.mem;
    const lip = b.lipWorld(b.basis()), gap = lip[1] - a.grid.heightAt(lip[0], lip[2]);
    if (i === 0) { const s = ex.q.swing; if (m.s0 === undefined) m.s0 = s; m.lo = Math.min(m.lo ?? s, s); m.hi = Math.max(m.hi ?? s, s); return m.s0 - m.lo > 15 && m.hi - m.s0 > 15; }
    if (i === 1) return gap < 0.1;
    if (i === 2) return b.fill > 0.3 * b.cap;
    if (i === 3) return b.fill > 0.3 * b.cap && gap > 0.8;
    if (i === 4) { if (b.fill > 0.2 * b.cap) m.had = true; return m.had && b.fill < 0.05 * b.cap; }
    if (i === 5) return t && !['waiting', 'yardFull'].includes(t.state);
    if (i === 6) return t && ['stopping', 'loading'].includes(t.state);
    if (i === 7) return t && t.loadKg() > 1000;
    if (i === 8) return t && ['leaving', 'away', 'returning', 'toYard', 'fromYard'].includes(t.state);
    return false;
  }
  // call every frame while the lesson runs; returns true once the last step is done
  update(dt, dev, iso) {
    if (!this.on) return false;
    if (dev !== this.dev || iso !== this.iso) { this.dev = dev; this.iso = iso; this.draw(); }
    const W = words(this.dev, this.iso);
    if (this.doneT > 0) {   // a tick shows for a moment, then the next step
      this.doneT -= dt;
      if (this.doneT <= 0) { this.step++; this.mem = {}; this.idle = 0; if (this.step >= W.length) return true; this.draw(); }
      return false;
    }
    if (this.done(this.step)) { this.doneT = 1.0; this.draw(true); }
    return false;
  }
  draw(ticked = false) {
    const W = words(this.dev, this.iso !== false), s = W[Math.min(this.step, W.length - 1)];
    const lit = new Set(s.lit.map(([side, dir]) => `${side}${dir}`));
    const cell = (side, dir, ch) => `<i class="${lit.has(side + dir) ? 'lit' : ''}">${ch}</i>`;
    const mini = (side, name) => `<div class="mini"><div>${cell(side, 'none', '')}${cell(side, 'up', '▲')}${cell(side, 'none', '')}${cell(side, 'left', '◀')}<i class="mid">●</i>${cell(side, 'right', '▶')}${cell(side, 'none', '')}${cell(side, 'down', '▼')}${cell(side, 'none', '')}</div><span>${name}</span></div>`;
    const names = this.dev === 'keys' ? ['W A S D', 'I J K L'] : ['left stick', 'right stick'];
    const dots = W.map((_, i) => `<b class="${i < this.step || (i === this.step && ticked) ? 'done' : i === this.step ? 'now' : ''}"></b>`).join('');
    this.el.innerHTML = `<div class="ltext"><div class="lstep">First dig: step ${Math.min(this.step + 1, W.length)} of ${W.length} <span class="dots">${dots}</span></div>
      <div class="lsay">${ticked ? '✓ ' : ''}${s.say}</div><div class="lhow">${s.how.charAt(0).toUpperCase() + s.how.slice(1)}</div></div>
      <div class="lpic">${mini('L', names[0])}${mini('R', names[1])}</div><button id="lSkip">Skip</button>`;
    this.el.classList.toggle('ticked', ticked);
  }
}
