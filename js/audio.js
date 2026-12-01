// Sounds made in the browser (no files): excavator horn, the truck's reverse beeper, and a bang if it backs into you.
// Browsers only allow sound after the player touches a key or the screen, so it starts on the first input.
export class Sounds {
  constructor() {
    this.ctx = null; this.on = true; this.beepPhase = 0; this.beepGain = null;
    const start = () => this.start();
    addEventListener('keydown', start, { once: true });
    addEventListener('pointerdown', start, { once: true });
    // tab hidden / app switched away: animation frames stop, so the last beeper level would stay on. Silence it and pause sound.
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.beepGain) { this.beepGain.gain.cancelScheduledValues(0); this.beepGain.gain.value = 0; }
        this.ctx.suspend();
      } else this.ctx.resume();
    });
  }
  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination);
    // reverse beeper: a 1.1 kHz tone switched on and off
    const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = 1100;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 4;
    this.beepGain = this.ctx.createGain(); this.beepGain.gain.value = 0;
    o.connect(f); f.connect(this.beepGain); this.beepGain.connect(this.master); o.start();
  }
  horn() {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, g = this.ctx.createGain(), lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1800; g.connect(this.master); lp.connect(g);
    for (const fr of [392, 494]) { const o = this.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.connect(lp); o.start(t); o.stop(t + 0.62); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32, t + 0.03); g.gain.setValueAtTime(0.32, t + 0.5); g.gain.linearRampToValueAtTime(0, t + 0.6);
  }
  bang() {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, n = this.ctx.sampleRate * 0.5, buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n * 0.12));
    const s = this.ctx.createBufferSource(), lp = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 500; g.gain.value = 0.9;
    s.connect(lp); lp.connect(g); g.connect(this.master); s.start(t);
  }
  // call every frame: reversing = truck backing up, dist = metres from the camera
  update(dt, reversing, dist) {
    if (!this.ctx || !this.beepGain) return;
    this.beepPhase = reversing ? (this.beepPhase + dt) % 1.0 : 0;
    const vol = reversing && this.on && this.beepPhase < 0.5 ? Math.min(0.25, 6 / Math.max(6, dist)) * 0.25 : 0;
    this.beepGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.01);
  }
}
