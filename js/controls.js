// Player input -> hydraulic levers. Keyboard (two "joysticks") and game controller. ISO pattern by default, SAE is
// one switch (P), not a rebind. Tab switches between digging and driving the tracks.
//   ISO: left stick  fwd/back = arm out/in,   left/right = swing;   right stick fwd/back = boom down/up, left/right = curl/dump
//   SAE: left stick  fwd/back = boom down/up, left/right = swing;   right stick fwd/back = arm out/in,   left/right = curl/dump
export class Controls {
  constructor() {
    this.pattern = 'ISO'; this.drive = false;
    this.keys = new Set();
    this.lv = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    this.pads = {}; this.events = [];
    this.touch = null;      // phone / tablet controls (js/touch.js), when present
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Tab') { e.preventDefault(); this.drive = !this.drive; this.events.push('mode'); }
      if (e.code === 'KeyH') this.events.push('honk');
      if (e.code === 'KeyP') { this.pattern = this.pattern === 'ISO' ? 'SAE' : 'ISO'; this.events.push('pattern'); }
      if (['Space', 'KeyR', 'KeyC'].includes(e.code)) { e.preventDefault(); this.events.push(e.code); }
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }
  k(...codes) { return codes.some((c) => this.keys.has(c)) ? 1 : 0; }
  active() { return this.keys.size > 0 || Object.values(this.raw || {}).some((v) => Math.abs(v) > 0.2); }
  update(dt) {
    // two virtual joysticks: forward = +, right = +
    let LY = this.k('KeyW') - this.k('KeyS'), LX = this.k('KeyD') - this.k('KeyA');
    let RY = this.k('KeyI', 'ArrowUp') - this.k('KeyK', 'ArrowDown'), RX = this.k('KeyL', 'ArrowRight') - this.k('KeyJ', 'ArrowLeft');
    const gp = (navigator.getGamepads ? [...navigator.getGamepads()] : []).find((p) => p && p.connected);
    if (gp) {
      const dz = (v) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      LX += dz(gp.axes[0] || 0); LY -= dz(gp.axes[1] || 0); RX += dz(gp.axes[2] || 0); RY -= dz(gp.axes[3] || 0);
      const press = (i, ev) => { const b = gp.buttons[i] && gp.buttons[i].pressed; if (b && !this.pads[i]) this.events.push(ev); this.pads[i] = b; };
      press(3, 'mode'); press(9, 'Space'); press(8, 'pattern'); press(1, 'KeyC'); press(0, 'honk');
    }
    let TL = 0, TR = 0;
    if (this.touch) { const v = this.touch.values(); LX += v.LX; LY += v.LY; RX += v.RX; RY += v.RY; TL = v.TL; TR = v.TR; }
    const c = (v) => Math.max(-1, Math.min(1, v));
    LX = c(LX); LY = c(LY); RX = c(RX); RY = c(RY);
    this.raw = { LX, LY, RX, RY, TL, TR };
    const t = { boom: 0, stick: 0, bucket: 0, swing: 0, left: 0, right: 0 };
    if (this.drive) { t.left = c(LY + LX); t.right = c(LY - LX); }
    else if (this.pattern === 'ISO') { t.stick = -LY; t.swing = -LX; t.boom = -RY; t.bucket = -RX; }
    else { t.boom = -LY; t.swing = -LX; t.stick = -RY; t.bucket = -RX; }
    // touch track levers work any time (no drive mode needed): push forward = that track drives forward
    if (TL || TR) { t.left = c(t.left + TL); t.right = c(t.right + TR); }
    // keys ramp the lever over ~0.2 s, like easing a joystick over instead of slamming it
    for (const j in t) { const d = t[j] - this.lv[j], m = 5 * dt; this.lv[j] += Math.max(-m, Math.min(m, d)); }
    return this.lv;
  }
  help() {
    if (this.drive) return '<b>W / S</b>: drive forward / back &nbsp;·&nbsp; <b>A / D</b>: turn &nbsp;·&nbsp; <b>Tab</b>: back to digging';
    const l = this.pattern === 'ISO' ? ['arm out / in', 'boom down / up'] : ['boom down / up', 'arm out / in'];
    return `<b>${this.pattern}</b> controls (P switches to ${this.pattern === 'ISO' ? 'SAE' : 'ISO'}) &nbsp;·&nbsp; <b>W / S</b>: ${l[0]} &nbsp;·&nbsp; <b>A / D</b>: swing left / right &nbsp;·&nbsp; ` +
      `<b>I / K</b> (or arrows): ${l[1]} &nbsp;·&nbsp; <b>J / L</b>: bucket curl / dump &nbsp;·&nbsp; <b>Tab</b>: drive the tracks &nbsp;·&nbsp; ` +
      '<b>H</b>: honk the horn (call the truck, stop it backing, send it away) &nbsp;·&nbsp; <b>C</b>: cab view &nbsp;·&nbsp; <b>Right mouse</b>: look around &nbsp;·&nbsp; <b>Wheel</b>: zoom &nbsp;·&nbsp; <b>Space</b>: auto dig &nbsp;·&nbsp; <b>R</b>: start over &nbsp;·&nbsp; game controller works too';
  }
}
