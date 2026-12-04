// Phone / tablet controls: two joysticks in the bottom corners (same ISO / SAE pattern as the keyboard) and two
// spring-loaded track levers in the middle (push forward = that track drives forward), like a real cab.
const LABELS = {
  ISO: { L: ['arm out', 'arm in', 'swing left', 'swing right'], R: ['boom down', 'boom up', 'curl', 'dump'] },
  SAE: { L: ['boom down', 'boom up', 'swing left', 'swing right'], R: ['arm out', 'arm in', 'curl', 'dump'] },
};

const DEAD = 0.12;
function stick(id, side) {
  const el = document.createElement('div'); el.className = 'stick'; el.id = id;
  el.innerHTML = '<div class="knob"></div>' + ['up', 'down', 'left', 'right'].map((d) => `<span class="lab ${d}"></span>`).join('');
  const knob = el.firstChild, v = { x: 0, y: 0 };
  let pid = null, cx = 0, cy = 0, R = 1, ox = 0, oy = 0;      // (cx, cy) = where the thumb landed: the stick floats, so a landing thumb is always zero
  const set = (e) => {
    let dx = (e.clientX - cx) / R, dy = (e.clientY - cy) / R;
    const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
    // dead zone: a resting or trembling thumb (under 12 percent of the travel) does nothing; the rest is stretched so it still reaches 1
    const k = l < DEAD ? 0 : (Math.min(l, 1) - DEAD) / (1 - DEAD) / Math.min(l, 1);
    v.x = dx * k; v.y = -dy * k;
    // the knob is drawn under the thumb, kept inside the ring
    let kx = ox + dx * R, ky = oy + dy * R; const kl = Math.hypot(kx, ky), kr = R + 6; if (kl > kr) { kx *= kr / kl; ky *= kr / kl; }
    knob.style.transform = `translate(${kx}px, ${ky}px)`;
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); if (pid !== null) return; pid = e.pointerId; el.setPointerCapture(pid);
    const r = el.getBoundingClientRect(); R = r.width / 2 - 18;
    cx = e.clientX; cy = e.clientY; ox = cx - (r.left + r.width / 2); oy = cy - (r.top + r.height / 2);
    const ol = Math.hypot(ox, oy); if (ol > R) { ox *= R / ol; oy *= R / ol; }
    set(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) set(e); });
  const end = (e) => { if (e.pointerId !== pid) return; pid = null; v.x = v.y = 0; knob.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
  return { el, v, side };
}

function lever(id, name) {
  const el = document.createElement('div'); el.className = 'lever'; el.id = id;
  el.innerHTML = `<div class="knob"></div><span class="lab up">fwd</span><span class="lab down">back</span><span class="name">${name}</span>`;
  const knob = el.firstChild, v = { y: 0 };
  let pid = null, cy = 0, R = 1;
  const set = (e) => { const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / R)); v.y = -dy; knob.style.transform = `translateY(${dy * R}px)`; };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); pid = e.pointerId; el.setPointerCapture(pid);
    const r = el.getBoundingClientRect(); cy = r.top + r.height / 2; R = r.height / 2 - 22; set(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) set(e); });
  const end = (e) => { if (e.pointerId !== pid) return; pid = null; v.y = 0; knob.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return { el, v };
}

export class TouchUI {
  constructor(controls) {
    this.controls = controls;
    document.body.classList.add('touch', 'hudmin');
    const root = document.createElement('div'); root.id = 'touch';
    this.L = stick('stickL'); this.R = stick('stickR');
    const mid = document.createElement('div'); mid.id = 'levers';
    this.TL = lever('leverL', 'left track'); this.TR = lever('leverR', 'right track');
    mid.append(this.TL.el, this.TR.el);
    const honk = document.createElement('div'); honk.id = 'honkBtn'; honk.textContent = 'HONK';
    honk.addEventListener('pointerdown', (e) => { e.preventDefault(); controls.events.push('honk'); });
    // the travel speed: a round button left of the track levers, as HONK is right of them (the turtle / rabbit switch)
    const travel = document.createElement('div'); travel.id = 'travelBtn';
    travel.addEventListener('pointerdown', (e) => { e.preventDefault(); controls.events.push('travel'); });
    this.bTravel = travel;
    root.append(this.L.el, mid, this.R.el, honk, travel);
    document.body.append(root);
    // extra buttons next to Auto dig / Start over
    const bar = document.getElementById('buttons');
    const btn = (label, ev, cls = 'off') => { const b = document.createElement('button'); b.textContent = label; b.className = cls; b.onclick = () => (ev === 'togglePattern' ? controls.togglePattern() : controls.events.push(ev)); bar.insertBefore(b, bar.lastChild); return b; };
    this.bCab = btn('Cab', 'KeyC'); this.bPat = btn(controls.pattern, 'togglePattern');
    this.bCab.textContent = 'Cab view'; this.bPat.classList.add('pat');   // plain words: 'Layout ISO' is drawn by the page's style sheet
    this.travel('fast');
    if (document.documentElement.requestFullscreen) {
      const f = document.createElement('button'); f.textContent = 'Full screen'; f.className = 'off';
      f.onclick = async () => { try { await document.documentElement.requestFullscreen(); await screen.orientation.lock('landscape'); } catch (e) { /* not on this phone */ } };
      bar.append(f);
    }
    document.getElementById('hud').addEventListener('click', () => document.body.classList.toggle('hudmin'));
    this.labels();
  }
  // the travel speed button: what the operator picked (the motors may be in slow for now, working hard: the HUD says so)
  travel(want) { if (this.bTravel) { const slow = want === 'slow'; this.bTravel.innerHTML = `<span>${slow ? '\u{1F422}' : '\u{1F407}'}</span><span>${slow ? 'Slow' : 'Fast'}</span>`; this.bTravel.classList.toggle('slow', slow); } }
  labels() {
    const p = LABELS[this.controls.pattern];
    for (const [s, names] of [[this.L, p.L], [this.R, p.R]]) ['up', 'down', 'left', 'right'].forEach((d, i) => { s.el.querySelector(`.lab.${d}`).textContent = names[i]; });
    this.bPat.textContent = this.controls.pattern;
  }
  values() { return { LX: this.L.v.x, LY: this.L.v.y, RX: this.R.v.x, RY: this.R.v.y, TL: this.TL.v.y, TR: this.TR.v.y }; }
}
