// Player input -> hydraulic levers. Keyboard (two "joysticks") and game controller. ISO pattern by default, SAE is
// one switch (P), not a rebind. Tab switches between digging and driving the tracks.
//   ISO: left stick  fwd/back = arm out/in,   left/right = swing;   right stick fwd/back = boom down/up, left/right = curl/dump
//   SAE: left stick  fwd/back = boom down/up, left/right = swing;   right stick fwd/back = arm out/in,   left/right = curl/dump
// seconds to full lever / back to nothing; Shift scale. Let go, a key's lever springs back to the middle as a real one does
// (it came back over 0.25 s, so the key and not the valve set how a part stopped: answer 13's stop never reached the
// keyboard, checker 2 Dec)
const KEY_BUILD = 0.6, KEY_RELEASE = 0.06, SLOW = 0.25;
const curve = (v) => 0.6 * v * Math.abs(v) + 0.4 * v;            // gentle near the middle, still 1.0 at full
export class Controls {
  constructor() {
    this.pattern = 'ISO'; this.drive = false;
    this.keys = new Set();
    this.lv = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    this.pads = {}; this.events = [];
    this.kv = { LX: 0, LY: 0, RX: 0, RY: 0 }; this.slow = 1; this.padSlow = 1; this.hold = {}; this.backT = 0; this.backDone = false; this.badPad = null;
    this.touch = null;      // phone / tablet controls (js/touch.js), when present
    this.enabled = true;    // false while a menu or a card is up (js/menu.js): keys then belong to the page, not the levers
    addEventListener('keydown', (e) => {
      if (e.repeat || !this.enabled) return;
      this.keys.add(e.code);
      if (e.code === 'Tab') { e.preventDefault(); this.toggleDrive(); }
      if (e.code === 'KeyH') this.events.push('honk');
      if (e.code === 'KeyP') this.togglePattern();
      if (e.code === 'KeyT') this.events.push('travel');   // travel speed: fast or slow
      if (['Space', 'KeyR', 'KeyC'].includes(e.code)) { e.preventDefault(); this.events.push(e.code); }
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => { if (!e.gamepad || e.gamepad.mapping === 'standard') this.events.push('padOn'); });
    addEventListener('gamepaddisconnected', () => this.events.push('padOff'));
  }
  // the pad's buttons as they are now, so one held while a menu or card was up must be let go before it counts (play starts
  // in the same frame the menu's A press closed the card: that A used to honk, B to switch the camera. Audit 10 Dec, H7-1)
  syncPad() { const gp = this.pickPad(); if (gp) gp.buttons.forEach((b, i) => { this.pads[i] = !!(b && b.pressed); }); this.hold = {}; this.backT = 0; this.backDone = !!(gp && gp.buttons[8] && gp.buttons[8].pressed); }
  k(...codes) { return codes.some((c) => this.keys.has(c)) ? 1 : 0; }
  toggleDrive() { this.drive = !this.drive; this.events.push('mode'); }
  togglePattern() { this.pattern = this.pattern === 'ISO' ? 'SAE' : 'ISO'; this.events.push('pattern'); }
  // only the lever keys (and the stick / touch values) count as "hands on the levers"; Space, Shift, C, H, R do not
  active() {
    return ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((c) => this.keys.has(c)) ||
      Object.values(this.raw || {}).some((v) => Math.abs(v) > 0.2);
  }
  update(dt) {
    if (!this.enabled) {   // menu or card up: levers to rest, and remember which pad buttons are held so letting go is not a press later
      for (const a in this.kv) this.kv[a] = 0;
      for (const j in this.lv) this.lv[j] = 0;
      this.raw = {}; this.slow = 1;
      const gp = this.pickPad(); if (gp) gp.buttons.forEach((b, i) => { this.pads[i] = !!(b && b.pressed); });
      return this.lv;
    }
    // two virtual joysticks: forward = +, right = +
    // KEYS: all-or-nothing targets that BUILD the longer they are held (about 0.6 s to full) and spring back when let go (0.06 s)
    const kt = { LY: this.k('KeyW') - this.k('KeyS'), LX: this.k('KeyD') - this.k('KeyA'), RY: this.k('KeyI', 'ArrowUp') - this.k('KeyK', 'ArrowDown'), RX: this.k('KeyL', 'ArrowRight') - this.k('KeyJ', 'ArrowLeft') };
    for (const a in kt) {
      const cur = this.kv[a], want = kt[a], dest = cur * want < 0 ? 0 : want;     // reversing: come back through zero quickly first
      const rate = want !== 0 && cur * want >= 0 ? 1 / KEY_BUILD : 1 / KEY_RELEASE;
      this.kv[a] = cur + Math.max(-rate * dt, Math.min(rate * dt, dest - cur));
    }
    // ANALOG (pad sticks, phone sticks): straight through (dead zone, then a gentle curve), no ramp of their own
    let aLX = 0, aLY = 0, aRX = 0, aRY = 0, padSlow = 1;
    const gp = this.pickPad();
    if (gp) {
      const dz = (v) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      aLX += dz(gp.axes[0] || 0); aLY -= dz(gp.axes[1] || 0); aRX += dz(gp.axes[2] || 0); aRY -= dz(gp.axes[3] || 0);
      const val = (i) => { const b = gp.buttons[i]; return b ? (typeof b.value === 'number' && b.value > 0 ? b.value : b.pressed ? 1 : 0) : 0; };
      padSlow = 1 - 0.75 * Math.max(val(6), val(7));                              // either trigger: levers down to 25 percent
      const press = (i, ev) => { const b = gp.buttons[i] && gp.buttons[i].pressed; if (b && !this.pads[i]) { if (typeof ev === 'function') ev(); else this.events.push(ev); } this.pads[i] = b; };
      press(0, 'honk'); press(3, () => this.toggleDrive()); press(1, 'KeyC'); press(2, 'travel');   // Start (9) is pause: js/menu.js; X: travel speed
      press(10, 'resetView'); press(11, 'resetView');                             // stick click: put the view back
      for (const [i, ev] of [[4, 'zoomOut'], [5, 'zoomIn']]) {                    // bumpers: zoom, repeating while held
        const b = gp.buttons[i] && gp.buttons[i].pressed;
        if (b) { this.hold[i] = (this.hold[i] || 0) + dt; if (!this.pads[i] || this.hold[i] > 0.35) { this.events.push(ev); if (this.pads[i]) this.hold[i] = 0.25; } } else this.hold[i] = 0;
        this.pads[i] = b;
      }
      // Back / Select: a tap switches ISO / SAE, holding it for 1 s starts over
      const bk = gp.buttons[8] && gp.buttons[8].pressed;
      if (bk) { this.backT += dt; if (this.backT >= 1 && !this.backDone) { this.backDone = true; this.events.push('KeyR'); } }
      else if (this.pads[8]) { if (!this.backDone) this.togglePattern(); this.backT = 0; this.backDone = false; }
      this.pads[8] = bk;
    }
    this.padSlow = padSlow;
    let TL = 0, TR = 0, tLX = 0, tLY = 0, tRX = 0, tRY = 0;
    if (this.touch) { const v = this.touch.values(); tLX = v.LX; tLY = v.LY; tRX = v.RX; tRY = v.RY; TL = v.TL; TR = v.TR; }
    const c = (v) => Math.max(-1, Math.min(1, v));
    const slow = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? SLOW : 1) * padSlow;   // Shift (or a pad trigger): fine, slow work
    this.slow = slow;
    const mix = (key, pad, touch) => c(key * slow + curve(pad) * slow + curve(touch));
    const LX = mix(this.kv.LX, aLX, tLX), LY = mix(this.kv.LY, aLY, tLY), RX = mix(this.kv.RX, aRX, tRX), RY = mix(this.kv.RY, aRY, tRY);
    this.raw = { LX: c(kt.LX + aLX + tLX), LY: c(kt.LY + aLY + tLY), RX: c(kt.RX + aRX + tRX), RY: c(kt.RY + aRY + tRY), TL, TR };   // "hands on the levers" (before slow work)
    const t = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    if (this.drive) { t.left = c(LY + LX); t.right = c(LY - LX); }
    else if (this.pattern === 'ISO') { t.stick = -LY; t.swing = -LX; t.boom = -RY; t.bucket = -RX; }
    else { t.boom = -LY; t.swing = -LX; t.stick = -RY; t.bucket = -RX; }
    // a phone: the two foot pedals, or in drive mode the sticks, one per track (push forward = that track drives forward)
    if (TL || TR) { t.left = c(t.left + TL); t.right = c(t.right + TR); }
    // only a short safety limiter now (about 0.07 s, so a mode or pattern switch cannot slam a lever): the key build-up above is the real ramp
    for (const j in t) { const d = t[j] - this.lv[j], m = 15 * dt; this.lv[j] += Math.max(-m, Math.min(m, d)); }
    return this.lv;
  }
  // the first connected pad that uses the standard layout; a pad with another layout is ignored (one message, see 'padBad')
  pickPad() {
    const all = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter((p) => p && p.connected);
    const gp = all.find((p) => p.mapping === 'standard');
    if (!gp && all.length && this.badPad !== all[0].id) { this.badPad = all[0].id; this.events.push('padBad'); }
    if (gp) this.badPad = null;
    return gp || null;
  }
  help() {
    if (this.drive) return '<b>W / S</b>: drive forward / back &nbsp;·&nbsp; <b>A / D</b>: turn &nbsp;·&nbsp; <b>T</b>: travel speed, fast or slow &nbsp;·&nbsp; <b>Tab</b>: back to digging';
    const l = this.pattern === 'ISO' ? ['arm out / in', 'boom down / up'] : ['boom down / up', 'arm out / in'];
    return `<b>${this.pattern}</b> controls (P switches to ${this.pattern === 'ISO' ? 'SAE' : 'ISO'}) &nbsp;·&nbsp; <b>W / S</b>: ${l[0]} &nbsp;·&nbsp; <b>A / D</b>: swing left / right &nbsp;·&nbsp; ` +
      `<b>I / K</b> (or arrows): ${l[1]} &nbsp;·&nbsp; <b>J / L</b>: bucket curl / dump &nbsp;·&nbsp; <b>Tab</b>: drive the tracks &nbsp;·&nbsp; ` +
      '<b>Shift</b> (held): slow, fine movement for finishing to grade &nbsp;·&nbsp; <b>H</b>: honk the horn (call the truck, stop it backing, send it away) &nbsp;·&nbsp; <b>C</b>: cab view &nbsp;·&nbsp; <b>Right mouse</b>: look around &nbsp;·&nbsp; <b>Wheel</b>: zoom &nbsp;·&nbsp; <b>Space</b>: auto dig &nbsp;·&nbsp; <b>R</b>: start over &nbsp;·&nbsp; game controller works too';
  }
}
