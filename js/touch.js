// Phone / tablet controls: two joysticks in the bottom corners (same ISO / SAE pattern as the keyboard). The Drive button
// in the bottom middle turns them into the two track levers (left stick = left track, push forward = that track drives
// forward, like a real cab); Dig turns them back. (the owner, 4 Dec: "driving is awkward": the thumbs had to leave the sticks
// for two tall levers in the middle.)
// the owner, 4 Dec (a screenshot from his phone): "Clean up the UI ... This is hard to play." The Fast button and HONK floated
// over the machine and the ground in front of it, the levers stood tall under it, and six buttons and a five-line panel
// filled the top. Now one low row along the bottom middle (Fast, Drive, HONK), three buttons at the top (Pause,
// Auto dig, Cab view; the stick pattern and Full screen are on the Pause card) and a two-line panel (tap it for all).
const LABELS = {
  ISO: { L: ['arm out', 'arm in', 'swing left', 'swing right'], R: ['boom down', 'boom up', 'bucket in', 'bucket out'] },
  SAE: { L: ['boom down', 'boom up', 'swing left', 'swing right'], R: ['arm out', 'arm in', 'bucket in', 'bucket out'] },
  drive: { L: ['left track fwd', 'left track back', '', ''], R: ['right track fwd', 'right track back', '', ''] },
};
// what each stick moves, named inside its ring (the owner, 5 Dec: "which stick does what"; and "bucket in / out", not curl / dump)
const TITLES = { ISO: ['ARM + SWING', 'BOOM + BUCKET'], SAE: ['BOOM + SWING', 'ARM + BUCKET'], drive: ['LEFT TRACK', 'RIGHT TRACK'] };

const DEAD = 0.12;
// the travel speed symbols every excavator's switch panel uses (ISO 7000: rabbit fast, turtle slow) and the horn
const RABBIT = `<svg viewBox="0 0 34 26" fill="currentColor"><ellipse cx="15" cy="17" rx="9" ry="6"/><circle cx="24.5" cy="12" r="4.2"/><ellipse cx="22.5" cy="4.6" rx="1.6" ry="4.6" transform="rotate(-14 22.5 4.6)"/><ellipse cx="26.6" cy="4.8" rx="1.6" ry="4.6" transform="rotate(12 26.6 4.8)"/><circle cx="5.6" cy="15" r="2.3"/><rect x="18" y="20" width="7" height="3.4" rx="1.7"/><rect x="8" y="20.5" width="6" height="3" rx="1.5"/></svg>`;
const TURTLE = `<svg viewBox="0 0 34 26" fill="currentColor"><path d="M5 18.5a11 9.5 0 0 1 22 0z"/><circle cx="29.2" cy="16" r="3"/><rect x="7.5" y="18" width="4.2" height="4.6" rx="1.6"/><rect x="20" y="18" width="4.2" height="4.6" rx="1.6"/><path d="M5.2 17.6l-3.4 2.2 3.8.4z"/></svg>`;
const HORN = `<svg viewBox="0 0 24 20"><path d="M2 7.5h4l7-5v15l-7-5H2z" fill="currentColor"/><path d="M16.5 6.5a5 5 0 0 1 0 7M19.3 4a8.6 8.6 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
function stick(id, side) {
  const el = document.createElement('div'); el.className = 'stick'; el.id = id;
  el.innerHTML = '<div class="knob"></div><div class="ring"></div>' + ['up', 'down', 'left', 'right'].map((d) => `<span class="lab ${d}"></span>`).join('') + '<div class="say"></div><span class="ttl"></span>';
  const knob = el.firstChild, ring = el.children[1], v = { x: 0, y: 0 }, labs = [...el.querySelectorAll('.lab')], say = el.querySelector('.say');
  // what the stick is doing now, lit on its label and named over the ring (the owner, 4 Dec: "the sticks are confusing": the thumb covers the labels)
  const show = () => {
    const on = [v.y > 0.15, v.y < -0.15, v.x < -0.15, v.x > 0.15], names = [];
    labs.forEach((l, i) => { l.classList.toggle('on', on[i]); if (on[i]) names.push(l.textContent); });
    say.textContent = names.join(' + '); say.style.display = names.length ? 'block' : 'none';
  };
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
    show();
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); if (pid !== null) return; pid = e.pointerId; el.setPointerCapture(pid);
    const r = el.getBoundingClientRect(), zone = r.width > 220 || r.height > 220;   // zone: a big touch-anywhere area (layout 4), the stick drawn where the thumb lands
    R = zone ? 54 : r.width / 2 - 18;
    cx = e.clientX; cy = e.clientY; ox = cx - (r.left + r.width / 2); oy = cy - (r.top + r.height / 2);
    const ol = Math.hypot(ox, oy); if (!zone && ol > R) { ox *= R / ol; oy *= R / ol; }
    const rr = R + 22; Object.assign(ring.style, { width: 2 * rr + 'px', height: 2 * rr + 'px', margin: `${-rr}px 0 0 ${-rr}px`, transform: `translate(${ox}px, ${oy}px)` });
    el.classList.add('held');
    set(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) set(e); });
  const end = (e) => { if (e.pointerId !== pid) return; pid = null; v.x = v.y = 0; knob.style.transform = ''; el.classList.remove('held'); show(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
  return { el, v, side };
}

// a small foot pedal for one track, spring-loaded: push up = that track forward, down = back (the owner, 4 Dec: "I still want
// the small foot pedals for the operator")
function pedal(id, name, changed) {
  const el = document.createElement('div'); el.className = 'pedal'; el.id = id;
  el.innerHTML = `<div class="knob"></div><span class="arr up">\u25B2</span><span class="arr down">\u25BC</span><span class="name">${name}</span>`;
  const knob = el.firstChild, v = { y: 0 };
  let pid = null, cy = 0, R = 1;
  const set = (e) => { const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / R)); v.y = -dy; knob.style.transform = `translateY(${dy * R}px)`; changed(); };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); pid = e.pointerId; el.setPointerCapture(pid);
    const r = el.getBoundingClientRect(); cy = r.top + r.height / 2; R = r.height / 2 - 16; el.classList.add('held'); set(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) set(e); });
  const end = (e) => { if (e.pointerId !== pid) return; pid = null; v.y = 0; knob.style.transform = ''; el.classList.remove('held'); changed(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
  return { el, v, name };
}

export class TouchUI {
  constructor(controls) {
    this.controls = controls;
    document.body.classList.add('touch', 'hudmin');
    const root = document.createElement('div'); root.id = 'touch';
    this.L = stick('stickL'); this.R = stick('stickR');
    const mid = document.createElement('div'); mid.id = 'midRow';
    const drive = document.createElement('div'); drive.id = 'driveBtn';
    drive.addEventListener('pointerdown', (e) => { e.preventDefault(); controls.toggleDrive(); this.labels(); });
    this.bDrive = drive; mid.append(drive);
    // the two foot pedals, side by side as on a cab floor, with what they do named over them while pressed
    const peds = document.createElement('div'); peds.id = 'pedals';
    const pSay = document.createElement('div'); pSay.id = 'pedalSay';
    const said = () => { const t = [this.PL, this.PR].filter((q) => q && Math.abs(q.v.y) > 0.15).map((q) => `${q.name} track ${q.v.y > 0 ? 'fwd' : 'back'}`).join(' + '); pSay.textContent = t; pSay.style.display = t ? 'block' : 'none'; };
    this.PL = pedal('pedalL', 'left', said); this.PR = pedal('pedalR', 'right', said);
    peds.append(this.PL.el, this.PR.el, pSay); mid.append(peds);
    const honk = document.createElement('div'); honk.id = 'honkBtn'; honk.innerHTML = `${HORN}<span>HONK</span>`;
    honk.addEventListener('pointerdown', (e) => { e.preventDefault(); controls.events.push('honk'); });
    // the travel speed: a round button left of Drive, as HONK is right of it (the turtle / rabbit switch)
    const travel = document.createElement('div'); travel.id = 'travelBtn';
    travel.addEventListener('pointerdown', (e) => { e.preventDefault(); controls.events.push('travel'); });
    this.bTravel = travel;
    mid.append(travel, honk);   // the floor plate: the stick mode rocker, the two pedals, the speed switch and the horn
    root.append(this.L.el, mid, this.R.el);
    document.body.append(root);
    // the top bar: Pause, Auto dig and Cab view (Start over, the stick pattern and Full screen are on the Pause card)
    const bar = document.getElementById('buttons');
    const btn = (label, ev, cls = 'off') => { const b = document.createElement('button'); b.textContent = label; b.className = cls; b.onclick = () => controls.events.push(ev); bar.insertBefore(b, bar.lastChild); return b; };
    this.bCab = btn('Cab view', 'KeyC'); this.bCab.id = 'bCabT';
    this.travel('fast');
    this.canFull = !!document.documentElement.requestFullscreen;
    document.getElementById('hud').addEventListener('click', () => document.body.classList.toggle('hudmin'));
    this.labels();
  }
  async fullScreen() { try { await document.documentElement.requestFullscreen(); await screen.orientation.lock('landscape'); } catch (e) { /* not on this phone */ } }
  // the travel speed button: what the operator picked (the motors may be in slow for now, working hard: the HUD says so)
  travel(want) { if (this.bTravel) { const slow = want === 'slow'; this.bTravel.innerHTML = `${slow ? TURTLE : RABBIT}<span>${slow ? 'Slow' : 'Fast'}</span>`; this.bTravel.classList.toggle('slow', slow); } }
  labels() {
    this.drive = this.controls.drive;
    const p = LABELS[this.drive ? 'drive' : this.controls.pattern];
    this.bDrive.innerHTML = `<span class="cap">Sticks</span><span class="seg${this.drive ? '' : ' on'}">Dig</span><span class="seg${this.drive ? ' on' : ''}">Drive</span>`;
    this.bDrive.classList.toggle('on', this.drive);
    for (const [s, names] of [[this.L, p.L], [this.R, p.R]]) ['up', 'down', 'left', 'right'].forEach((d, i) => { s.el.querySelector(`.lab.${d}`).textContent = names[i]; });
    const t = TITLES[this.drive ? 'drive' : this.controls.pattern] || ['', '']; this.L.el.querySelector('.ttl').textContent = t[0]; this.R.el.querySelector('.ttl').textContent = t[1];
  }
  values() {
    if (this.drive !== this.controls.drive) this.labels();   // Tab on a keyboard, or a new run, switched it
    const TL = this.PL.v.y, TR = this.PR.v.y;   // the pedals drive the tracks in either mode
    return this.drive ? { LX: 0, LY: 0, RX: 0, RY: 0, TL: Math.max(-1, Math.min(1, TL + this.L.v.y)), TR: Math.max(-1, Math.min(1, TR + this.R.v.y)) } : { LX: this.L.v.x, LY: this.L.v.y, RX: this.R.v.x, RY: this.R.v.y, TL, TR };
  }
}
