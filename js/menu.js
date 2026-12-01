// Game states, the main menu, the pause card, How to play, Settings and Watch demo (with its end card).
// main.js keeps the machines; this file only decides WHEN the sim runs, what the player's keys reach, and what is on screen.
//   menu    : the main menu over the live site (the machine digs by itself, the show camera flies over it)
//   playing : the player's own dig (Free dig), or a test address (?shot, ?play, ?demo) that boots straight in as before
//   demo    : Watch demo: digs and hauls by itself to the dump yard until the yard is full or the pit is done
//   paused  : a card is up (pause, start-over question, take-over question); the sim stands still
//   ended   : the demo's end card; the sim stands still
import { SOIL } from './dirt.js?b=505fb6ba4c';
import { DemoCam } from './democam.js?b=505fb6ba4c';
import { Lesson } from './lesson.js?b=505fb6ba4c';

const SAVE_KEY = 'dirtsandbox.v1';
function loadSave() { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } }
function writeSave(s) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) { /* storage blocked: settings last until the page closes */ } }
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Menu {
  // api: what main.js lends this file (see the hook block in main.js)
  constructor(api) {
    this.a = api;
    const Q = api.Q;
    // test addresses and automated browsers boot straight into play exactly as before the menu existed (every check script)
    this.direct = api.SHOT || Q.has('play') || Q.has('demo') || (navigator.webdriver && !Q.has('menu'));
    this.mode = 'loading'; this.under = 'playing'; this.kind = 'free'; this.screen = ''; this.sel = 0; this.back = null;
    this.spd = 1; this.cam = new DemoCam(); this.lastCam = performance.now(); this.pad = {}; this.padT = 0;
    this.device = api.TOUCH ? 'touch' : 'keys'; this.howDev = null; this.endInfo = null;
    this.speeds = api.TOUCH ? [1, 2] : [1, 2, 4];   // phones: 4x cannot hold the frame rate within the step cap
    const save = loadSave(), st = save.settings || {};
    this.settings = { pattern: st.pattern === 'SAE' ? 'SAE' : 'ISO', sound: st.sound !== false, speed: this.speeds.includes(+st.speed) ? +st.speed : 1 };
    this.ov = document.getElementById('ov');
    const lel = document.getElementById('lesson');
    this.lesson = new Lesson(api, lel); this.lastTick = performance.now();
    lel.addEventListener('click', (e) => { if (e.target.id === 'lSkip') { e.target.blur(); this.lessonEnd(false); } });
    this.bar = document.getElementById('demoBar');
    this.ov.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && this.ov.contains(b)) { b.blur(); this.act(b.dataset.act); } });
    this.ov.addEventListener('focusin', (e) => { const i = this.buttons().indexOf(e.target); if (i >= 0 && i !== this.sel) { this.sel = i; this.mark(); } });   // Tab moves the choice too, so Enter picks what has the focus
    this.ov.addEventListener('pointermove', (e) => { const b = e.target.closest('button'); if (b) { const i = this.buttons().indexOf(b); if (i >= 0 && i !== this.sel) { this.sel = i; this.mark(); } } });
    document.getElementById('bPause').onclick = (e) => { e.currentTarget.blur(); this.pause(); };
    document.getElementById('dSpeed').onclick = (e) => { e.currentTarget.blur(); this.nextSpeed(); };
    document.getElementById('dTake').onclick = (e) => { e.currentTarget.blur(); this.askTakeOver(); };
    document.getElementById('dPause').onclick = (e) => { e.currentTarget.blur(); this.pause(); };
    addEventListener('keydown', (e) => this.key(e), { capture: true });
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.device = 'touch'; }, { capture: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'playing' && !this.direct) this.pause(); });
  }

  // ------------------------------------------------------------------ hooks main.js calls
  running() { return this.mode === 'playing' || this.mode === 'demo' || this.mode === 'menu' || this.mode === 'loading'; }
  speed() { return this.mode === 'demo' ? this.spd : 1; }
  // hands on the levers while the machine digs by itself: a player's dig just takes over; the demo asks first
  takeOver() {
    if (this.mode === 'playing') return true;
    if (this.mode === 'demo') this.askTakeOver();
    return false;
  }
  // the show camera runs the camera in the menu and the demo; true = main.js leaves the camera alone this frame
  camera() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastCam) / 1000); this.lastCam = now;
    const show = this.mode === 'menu' || this.mode === 'demo' || this.mode === 'ended' || (this.mode === 'paused' && this.under === 'demo');
    if (!show) return false;
    if (this.mode !== 'paused') { const a = this.a; this.cam.update(dt, a.camera, a.controls, a.ex, a.bucket, a.truck, this.mode === 'menu', this.mode === 'menu' ? (a.TOUCH ? 0.42 : 0.2) : 0); }
    return true;
  }
  askStartOver() {
    if (this.direct && this.mode === 'playing') { this.a.reset(); return; }   // test addresses: R starts over at once, as before
    if (this.mode === 'playing' || this.mode === 'demo') { this.under = this.mode; this.back = 'resume'; }
    else if (this.mode === 'paused') this.back = 'pause';
    else return;
    this.setMode('paused'); this.show('confirm');
  }
  boot() {
    window.sim.menu = this;   // test hook
    this.applySettings();
    if (this.direct) { this.kind = 'free'; this.setMode('playing'); return; }
    this.startRun('menu');
  }

  // ------------------------------------------------------------------ states
  setMode(m) {
    this.mode = m; document.body.dataset.mode = m;
    const a = this.a, show = m === 'menu' || m === 'demo' || m === 'ended' || (m === 'paused' && this.under === 'demo');
    a.input.enabled = m === 'playing' || m === 'demo';
    if (!a.input.enabled) a.input.keys.clear();
    a.controls.enabled = !show && !a.cab();
    if (m !== 'paused') this.show(m === 'menu' ? 'main' : m === 'ended' ? 'end' : '');
    this.drawBar();
  }
  // a fresh run: ground and yard back to new, clock at zero, out of the cab, digging mode, camera to the overview, truck home
  startRun(kind) {
    const a = this.a;
    a.setCab(false); a.input.drive = false; a.input.keys.clear();
    if (a.input.touch && a.input.touch.bCab) a.input.touch.bCab.classList.remove('off');
    if (a.truck) a.truck.yardMode = kind !== 'free' || a.Q.has('yard');
    a.reset();
    a.setAuto(kind !== 'free');
    a.zeroClock();
    a.view('overview');
    this.cam.reset(); this.endInfo = null; this.lessonEnd(null);
    this.kind = kind === 'menu' ? 'free' : kind;
    this.spd = kind === 'demo' ? this.settings.speed : 1;
    document.getElementById('help').innerHTML = a.helpHtml();
    this.setMode(kind === 'menu' ? 'menu' : kind === 'demo' ? 'demo' : 'playing');
  }
  pause() {
    if (this.mode !== 'playing' && this.mode !== 'demo') return;
    this.under = this.mode; this.setMode('paused'); this.show('pause');
  }
  resume() { this.setMode(this.under); }
  askTakeOver() {
    if (this.mode !== 'demo') return;
    this.under = 'demo'; this.setMode('paused'); this.show('takeover');
  }
  takeOverNow() {   // the demo's site is kept as it is; the levers are the player's
    const a = this.a;
    a.setAuto(false); a.setCab(false); this.kind = 'free'; this.spd = 1; this.under = 'playing';
    this.setMode('playing'); a.view('overview');
  }
  nextSpeed() {
    const i = this.speeds.indexOf(this.spd);
    this.spd = this.speeds[(i + 1) % this.speeds.length]; this.drawBar();
  }
  end(reason) {
    const a = this.a, { tot, lost } = a.dirtBook(), t = a.truck;
    const g = a.grid; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, deep = 0;
    for (let cz = 0; cz < g.nz; cz++) for (let cx = 0; cx < g.nx; cx++) {
      const i = g.idx(cx, cz), d = g.orig[i] - g.bank[i];
      if (d > 0.15) { x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); z0 = Math.min(z0, cz); z1 = Math.max(z1, cz); deep = Math.max(deep, d); }
    }
    const L = x1 >= x0 ? (x1 - x0 + 1) * g.dx : 0, W = z1 >= z0 ? (z1 - z0 + 1) * g.dx : 0;
    const loads = t ? (t.yardMode ? t.yardLoads : t.loads) : 0;
    const tonnes = t ? (t.yardMode ? t.yardM3 * SOIL.bankDensity / SOIL.swell : t.hauled * SOIL.bankDensity) / 1000 : 0;
    this.endInfo = { reason, long: Math.max(L, W), wide: Math.min(L, W), deep, dug: tot.dug, loads, tonnes, t: a.t, lost };
    this.setMode('ended');
  }

  startLesson() { this.startRun('free'); this.lesson.start(this.device); document.body.classList.add('lesson'); }
  // finished: true = all steps done (a card says so), false = skipped (keep digging), null = quietly (a new run)
  lessonEnd(finished) {
    if (!this.lesson.on) return;
    this.lesson.stop(); document.body.classList.remove('lesson');
    if (finished) { this.under = 'playing'; this.setMode('paused'); this.show('learned'); }
  }

  // ------------------------------------------------------------------ every frame (real time)
  tick() {
    const a = this.a, now = performance.now(), dt = Math.min(0.1, (now - this.lastTick) / 1000); this.lastTick = now;
    this.pollPad();
    if (this.mode === 'playing' && this.lesson.on && this.lesson.update(dt, this.device, a.input.pattern === 'ISO')) this.lessonEnd(true);
    if (this.mode === 'menu' && this.screen === 'main') {   // the show behind the menu starts again when its job is over
      const t = a.truck, op = a.op;
      if ((t && t.state === 'yardFull') || (op && op.doneMsg && !op.on)) this.startRun('menu');
    }
    if (this.mode === 'demo') {
      const t = a.truck, op = a.op;
      if (t && t.state === 'yardFull') this.end('Dump yard full: nowhere left to dump');
      else if (op && (op.done || (op.doneMsg && !op.on))) this.end(/yard/i.test(op.doneMsg || '') ? 'Dump yard full: nowhere left to dump' : 'The pit is dug: nowhere left to dig');
    }
    if (a.sounds.master) { const g = this.settings.sound ? 0.5 : 0; if (a.sounds.master.gain.value !== g) a.sounds.master.gain.value = g; }
    if (a.input.pattern !== this.settings.pattern) { this.settings.pattern = a.input.pattern; this.store(); }   // P in the game: remembered too
  }
  pollPad() {
    const all = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p && p.connected && p.mapping === 'standard') : [];
    const gp = all[0]; if (!gp) return;
    const now = performance.now(), down = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const edge = (i) => { const d = down(i), was = this.pad[i]; this.pad[i] = d; return d && !was; };
    const y = gp.axes[1] || 0, x = gp.axes[0] || 0;
    if (gp.buttons.some((b) => b && b.pressed) || Math.abs(x) > 0.3 || Math.abs(y) > 0.3) this.device = 'pad';
    const start = edge(9), A = edge(0), B = edge(1), up = edge(12) || edge(14), dn = edge(13) || edge(15);
    if (!this.screen) { if (start) this.pause(); return; }
    let move = up ? -1 : dn ? 1 : 0;
    const sy = Math.abs(y) > Math.abs(x) ? y : x;
    if (!move && Math.abs(sy) > 0.55 && now > this.padT) { move = sy > 0 ? 1 : -1; this.padT = now + 300; }
    if (Math.abs(sy) < 0.3) this.padT = 0;
    if (move) this.move(move);
    if (A) this.choose();
    if (B || (start && this.screen === 'pause')) this.escape();
  }
  key(e) {
    this.device = 'keys';
    const c = e.code;
    if (!this.screen) {
      if (c === 'Escape' && (this.mode === 'playing' || this.mode === 'demo')) { e.preventDefault(); this.pause(); return; }
      if (this.lesson.on && (c === 'Space' || c === 'KeyR')) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // the lesson: no auto dig, no wiping it
      if (this.mode === 'demo' && (c === 'Space' || c === 'Tab')) { e.preventDefault(); e.stopImmediatePropagation(); this.askTakeOver(); }   // auto dig off or drive mode: same question as a lever
      return;
    }
    if (e.repeat && !/Arrow/.test(c)) return;
    if (['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA'].includes(c)) { e.preventDefault(); this.move(-1); }
    else if (['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD'].includes(c)) { e.preventDefault(); this.move(1); }
    else if (c === 'Enter' || c === 'Space' || c === 'NumpadEnter') { e.preventDefault(); e.stopImmediatePropagation(); this.choose(); }   // the same key press must not also reach the levers (Space would flip auto dig)
    else if (c === 'Escape' || c === 'Backspace') { e.preventDefault(); this.escape(); }
  }

  // ------------------------------------------------------------------ the overlay: menu pages and cards
  buttons() { return [...this.ov.querySelectorAll('button')]; }
  move(d) { const n = this.buttons().length; if (!n) return; this.sel = (this.sel + d + n) % n; this.mark(); }
  mark() { this.buttons().forEach((b, i) => b.classList.toggle('sel', i === this.sel)); }
  choose() { const b = this.buttons()[this.sel]; if (b) this.act(b.dataset.act); }
  escape() {
    const s = this.screen;
    if (s === 'howto' || s === 'settings' || s === 'jobs') this.show('main');
    else if (s === 'pause') this.resume();
    else if (s === 'confirm') this.act('no');
    else if (s === 'takeover') this.act('watch');
    else if (s === 'learned') this.resume();
  }
  act(x) {
    if (!x) return;
    const [k, v] = x.split(':');
    if (k === 'free') this.startRun('free');
    else if (k === 'demo' || k === 'again') this.startRun('demo');
    else if (k === 'menu') this.startRun('menu');
    else if (k === 'howto' || k === 'settings' || k === 'jobs' || k === 'main') this.show(k);
    else if (k === 'dev') { this.howDev = v; this.show('howto', true); }
    else if (k === 'resume') this.resume();
    else if (k === 'over') { this.back = 'pause'; this.show('confirm'); }
    else if (k === 'yes') this.startRun(this.under === 'demo' ? 'demo' : this.kind);
    else if (k === 'no') { if (this.back === 'pause') this.show('pause'); else this.resume(); }
    else if (k === 'take') this.takeOverNow();
    else if (k === 'lesson') this.startLesson();
    else if (k === 'watch') this.resume();
    else if (k === 'set') {
      const [name, val] = v.split('=');
      if (name === 'pattern') { this.settings.pattern = val; this.applySettings(); }
      if (name === 'sound') this.settings.sound = val === 'on';
      if (name === 'speed') this.settings.speed = +val;
      this.store(); this.show('settings', true);
    }
  }
  store() { const s = loadSave(); s.settings = this.settings; writeSave(s); }
  applySettings() {
    const a = this.a;
    if (a.input.pattern !== this.settings.pattern) {
      a.input.pattern = this.settings.pattern;
      if (a.input.touch) a.input.touch.labels();
      document.getElementById('help').innerHTML = a.helpHtml();
    }
  }
  show(screen, keepSel = false) {
    this.screen = screen;
    if (!keepSel) this.sel = 0;
    if (screen !== 'howto') this.howDev = null;
    const html = screen ? this[`page_${screen}`]() : '';
    this.ov.className = screen ? `on ${screen === 'main' || screen === 'howto' || screen === 'settings' || screen === 'jobs' ? 'side' : 'card'} s-${screen}` : '';
    this.ov.innerHTML = html;
    const n = this.buttons().length; if (this.sel >= n) this.sel = 0;
    if (screen === 'confirm' && !keepSel) this.sel = 0;   // "No" is first: a stray Enter changes nothing
    this.mark();
  }
  drawBar() {
    this.bar.style.display = this.mode === 'demo' ? '' : 'none';
    document.getElementById('dSpeed').textContent = `Speed: ${this.spd}x`;
  }

  page_main() {
    return `<div class="col"><div class="title"><img src="icons/app-icon-180-v4.png" alt=""><div><h2>Dirt Sandbox</h2><p>Dig it like the real thing.</p></div></div>
      <div class="list">
      <button class="big" data-act="free">Free dig<small>Your machine, your hole, no clock</small></button>
      <button class="big soon" data-act="jobs">Jobs<small>Coming soon: the basement job</small></button>
      <button class="big" data-act="demo">Watch demo<small>The operator digs, the truck hauls</small></button>
      <button class="big" data-act="howto">How to play<small>Your controls and the horn</small></button>
      <button class="big" data-act="settings">Settings<small>Levers, sound, demo speed</small></button></div></div>`;
  }
  page_jobs() {
    return `<div class="col"><h3>Jobs: coming soon</h3><p>The first job will be a basement for a house: dig the hole to the right depth, keep the black topsoil and the clay in their own piles, and truck the rest away. It is not built yet.</p>
      <div class="row"><button class="mid" data-act="main">Back</button></div></div>`;
  }
  page_pause() {
    return `<div class="col"><h3>Paused</h3><div class="list">
      <button class="big" data-act="resume">Resume</button>
      <button class="big" data-act="over">Start over<small>asks first</small></button>
      <button class="big" data-act="menu">Main menu</button></div></div>`;
  }
  page_confirm() {
    return `<div class="col"><h3>Start over?</h3><p>The hole, the piles and the truck all go back to the start. This cannot be undone.</p>
      <div class="row"><button class="mid" data-act="no">No, keep going</button><button class="mid" data-act="yes">Yes, start over</button></div></div>`;
  }
  page_takeover() {
    return `<div class="col"><h3>Take over?</h3><p>The demo stops and the levers are yours. The site stays just as it is.</p>
      <div class="row"><button class="mid" data-act="watch">No, keep watching</button><button class="mid" data-act="take">Yes, take over</button></div></div>`;
  }
  page_learned() {
    return `<div class="col"><h3>That is the basics</h3><p>You can dig, load the truck and send it off to dump. Keep digging, or watch the demo to see how a whole job goes.</p>
      <div class="row"><button class="mid" data-act="resume">Keep digging</button><button class="mid" data-act="menu">Main menu</button></div></div>`;
  }
  page_end() {
    const e = this.endInfo || {}, f = (v, d = 1) => (+v || 0).toFixed(d);
    const h = Math.floor((e.t || 0) / 3600), m = Math.round(((e.t || 0) % 3600) / 60);
    const time = h ? `${h} h ${m} min` : `${m} min`;
    const row = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
    return `<div class="col"><h3>Job over</h3><p class="why">${esc(e.reason || '')}</p>
      ${row('The pit', `${f(e.long)} m long, ${f(e.wide)} m wide, ${f(e.deep)} m deep`)}
      ${row('Dirt dug out', `${f(e.dug)} cubic metres (as it sat in the ground)`)}
      ${row('Truck loads', `${e.loads || 0}`)}
      ${row('Weight hauled', `${f(e.tonnes)} tonnes`)}
      ${row('Time on the job', `${time} of game time`)}
      ${row('Dirt lost or made', `${Math.abs(e.lost || 0).toFixed(3)}%`)}
      <div class="row"><button class="mid" data-act="again">Watch again</button><button class="mid" data-act="free">Free dig</button><button class="mid" data-act="menu">Main menu</button></div></div>`;
  }
  page_settings() {
    const s = this.settings, opt = (name, val, label) => `<button class="opt${String(s[name]) === String(val) ? ' on' : ''}" data-act="set:${name}=${val}">${label}</button>`;
    return `<div class="col wide"><h3>Settings</h3>
      <div class="set"><b>Lever pattern</b><div class="opts">${opt('pattern', 'ISO', 'Standard (ISO)')}${opt('pattern', 'SAE', 'Older style (SAE)')}</div>
        <p>${s.pattern === 'ISO' ? 'Standard: left stick moves the arm and swings, right stick moves the boom and the bucket.' : 'Older style: left stick moves the boom and swings, right stick moves the arm and the bucket.'}</p></div>
      <div class="set"><b>Sound</b><div class="opts">${opt('sound', 'true', 'On')}${opt('sound', 'false', 'Off')}</div></div>
      <div class="set"><b>Demo speed to start at</b><div class="opts">${this.speeds.map((v) => opt('speed', v, `${v}x`)).join('')}</div>
        <p>Watch demo can run faster than real time; the digging is worked out exactly the same.</p></div>
      <p class="note">Saved on this device.</p>
      <div class="row"><button class="mid" data-act="main">Back</button></div></div>`;
  }
  page_howto() {
    const dev = this.howDev || this.device, iso = this.a.input.pattern === 'ISO';
    const arm = ['arm out', 'arm in'], boom = ['boom down', 'boom up'];
    const L = iso ? arm : boom, R = iso ? boom : arm;
    const keys = dev === 'keys';
    const stick = (name, k, ud, lr) => `<div class="stick2"><div class="cap">${name}</div>
      <div class="g"><span></span><span class="c">${k ? `<kbd>${k[0]}</kbd>` : '▲'}<br>${ud[0]}</span><span></span>
      <span class="c">${k ? `<kbd>${k[1]}</kbd>` : '◀'}<br>${lr[0]}</span><span class="mid">${k ? '' : '●'}</span><span class="c">${k ? `<kbd>${k[3]}</kbd>` : '▶'}<br>${lr[1]}</span>
      <span></span><span class="c">${k ? `<kbd>${k[2]}</kbd>` : '▼'}<br>${ud[1]}</span><span></span></div></div>`;
    const names = keys ? ['Left hand', 'Right hand'] : dev === 'pad' ? ['Left stick', 'Right stick'] : ['Left stick (on screen)', 'Right stick (on screen)'];
    const pic = stick(names[0], keys && ['W', 'A', 'S', 'D'], L, ['swing left', 'swing right']) + stick(names[1], keys && ['I', 'J', 'K', 'L'], R, ['curl in', 'dump']);
    const more = keys
      ? ['<kbd>Tab</kbd> switch to driving the tracks (W / S drive, A / D turn)', '<kbd>H</kbd> horn', '<kbd>Shift</kbd> held: slow, fine moves', '<kbd>C</kbd> cab view', '<kbd>P</kbd> other lever pattern', '<kbd>Esc</kbd> pause', 'Right mouse button: look around · wheel: zoom']
      : dev === 'pad'
        ? ['<kbd>Y</kbd> switch to driving the tracks', '<kbd>A</kbd> horn', 'Either trigger held: slow, fine moves', '<kbd>B</kbd> cab view', '<kbd>Back</kbd> other lever pattern (hold it to start over)', '<kbd>Start</kbd> pause', 'Shoulder buttons: zoom']
        : ['The two tall levers in the middle drive the tracks: push up to go forward', 'Red <kbd>HONK</kbd> button: the horn', '<kbd>Cab view</kbd> and <kbd>Layout</kbd> buttons at the top', '<kbd>Pause</kbd> button at the top', 'One finger on the picture: look around'];
    const horn = keys ? 'H' : dev === 'pad' ? 'A' : 'HONK';
    const tab = (d, label) => `<button class="opt${dev === d ? ' on' : ''}" data-act="dev:${d}">${label}</button>`;
    return `<div class="col wide"><h3>How to play</h3>
      <div class="row first"><button class="mid" data-act="lesson">Try it now: your first dig, step by step (about five minutes)</button></div>
      <div class="opts">${tab('keys', 'Keyboard')}${tab('pad', 'Controller')}${tab('touch', 'Phone')}</div>
      <p>Lever pattern: <b>${iso ? 'Standard (ISO)' : 'Older style (SAE)'}</b> (change it in Settings).</p>
      <div class="pic">${pic}</div>
      <ul>${more.map((t) => `<li>${t}</li>`).join('')}</ul>
      <h4>The horn tells the truck driver what to do</h4>
      <ul><li>Truck waiting: honk (<kbd>${horn}</kbd>) and it comes round and backs up to you.</li>
        <li>Truck backing up: honk to stop it where you want it.</li>
        <li>Truck loaded: honk to send it off to dump. It comes back by itself.</li></ul>
      <p>Made a mess? <b>Start over</b> puts everything back (it asks first).</p>
      <div class="row"><button class="mid" data-act="main">Back</button></div></div>`;
  }
}
