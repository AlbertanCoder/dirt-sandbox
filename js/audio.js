// The game's sounds: the engines from recordings (assets/sound), the rest made in the browser: excavator horn, the truck's
// reverse beeper, the pumps, the track clatter, and a bang if it backs into you.
// Browsers only allow sound after the player touches a key or the screen, so it starts on the first input.
export class Sounds {
  constructor() {
    this.ctx = null; this.on = true; this.beepPhase = 0; this.beepGain = null;
    const start = () => this.start();
    addEventListener('keydown', start, { once: true });
    addEventListener('pointerdown', start, { once: true });
    // an iPhone counts only the finger lifting (touchend, click) as the go-ahead for sound: a context made on the touch
    // going down stays suspended, and the game could be silent for good. Resume on each lift until it runs (audit 10 Dec, H7-2)
    const wake = () => {
      if (!this.ctx) this.start();
      if (this.ctx && this.ctx.state !== 'running' && !document.hidden && this.ctx.resume) this.ctx.resume().catch(() => {});
      if (this.ctx && this.ctx.state === 'running') for (const ev of ['pointerup', 'touchend', 'click', 'keyup']) removeEventListener(ev, wake, true);
    };
    for (const ev of ['pointerup', 'touchend', 'click', 'keyup']) addEventListener(ev, wake, true);
    // tab hidden / app switched away: animation frames stop, so the last beeper level would stay on. Silence it and pause sound.
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.beepGain) { this.beepGain.gain.cancelScheduledValues(0); this.beepGain.gain.value = 0; }
        this.ctx.suspend();
      } else this.ctx.resume();
    });
  }
  start(ctx = null) {   // ctx: an offline context to record into (dev/sound_samples.mjs); normally the speakers
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC && !ctx) return;
    this.ctx = ctx || new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination);
    // reverse beeper: a 1.1 kHz tone switched on and off
    const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = 1100;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 4;
    this.beepGain = this.ctx.createGain(); this.beepGain.gain.value = 0;
    o.connect(f); f.connect(this.beepGain); this.beepGain.connect(this.master); o.start();
    // the engines (silent until engines() is called with them running)
    const n = this.ctx.sampleRate * 2, nb = this.ctx.createBuffer(1, n, this.ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < n; i++) nd[i] = Math.random() * 2 - 1;
    this.noise = nb;
    const click = this.ctx.createBuffer(1, Math.round(this.ctx.sampleRate * 0.035), this.ctx.sampleRate), cd = click.getChannelData(0);
    for (let i = 0; i < cd.length; i++) cd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (cd.length * 0.18));
    this.click = click;
    this.ex = this.diesel(ENGINES.ex, true); this.tr = this.diesel(ENGINES.tr, false);
    this.sw = this.swingVoice();
    this.ready = Promise.all([this.ex.ready, this.tr.ready, this.sw.ready]);   // the recordings loaded (dev/sound_samples.mjs waits for it; the swing has none)
    this.clatter = this.ctx.createBiquadFilter(); this.clatter.type = 'bandpass'; this.clatter.frequency.value = 1300; this.clatter.Q.value = 1.2;
    this.clatterGain = this.ctx.createGain(); this.clatterGain.gain.value = 0;
    this.clatter.connect(this.clatterGain); this.clatterGain.connect(this.master);
    this.shoe = [0, 0]; this.trackP = [0, 0]; this.clicks = 0; this.trackLevel = [0, 0]; this.scrape = 0;
    // a spinning track: its shoes scraping the ground, a low rough noise
    const sc = this.ctx.createBufferSource(); sc.buffer = this.noise; sc.loop = true;
    const scF = this.ctx.createBiquadFilter(); scF.type = 'bandpass'; scF.frequency.value = 420; scF.Q.value = 0.9;
    this.scrapeGain = this.ctx.createGain(); this.scrapeGain.gain.value = 0;
    sc.connect(scF); scF.connect(this.scrapeGain); this.scrapeGain.connect(this.master); sc.start();
  }
  // a diesel's voice: real recordings (assets/sound, CC0, see SOURCES.md there), two loops a machine, played faster or
  // slower with the engine's speed and blended by what it is doing. The excavator: its engine close up, light and working
  // (both at one speed in the take, played at 1 at 1300 rpm: 0.8 at auto-idle up to 1.45 at full working speed, so its
  // note climbs as it digs). The truck: a dump truck idling, and the same truck pulling away hard (played at 1 at 885
  // and 1800 rpm: the idle, and full power). The sound comes through brighter as it works. The excavator also has its
  // pumps' whine and the relief valve's squeal.
  // (The engines were made in code until 2 Dec: one steady oscillator, then two made six-cylinder firing loops. the owner, on
  // hearing them: "sounds like a weed wacker, not even close to an excavator", then "does not sound anything like a
  // diesel"; he chose these two recordings out of eight free ones.)
  diesel(spec, pumps) {
    const c = this.ctx, out = c.createGain(); out.gain.value = 0; out.connect(this.master);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500; lp.Q.value = 0.5; lp.connect(out);
    const g = [0, 1].map((k) => { const n = c.createGain(); n.gain.value = k ? 0 : 1; n.connect(lp); return n; });
    const v = { spec, out, lp, g, src: [] };
    v.ready = Promise.all(spec.loops.map((L) => loadSound(c, L.file))).then((bufs) => {
      const t0 = c.currentTime + 0.02;
      bufs.forEach((b, k) => {
        const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopStart = LOOP_MARGIN; s.loopEnd = LOOP_MARGIN + spec.loops[k].len;
        s.playbackRate.value = (v.rpm || 1000) / spec.loops[k].rpm; s.connect(g[k]); s.start(t0, LOOP_MARGIN + k * 0.37 * spec.loops[k].len);
        v.src[k] = s;
      });
    }).catch(() => {});   // no sound files (offline, a blocked fetch): that engine stays silent, the game goes on
    if (pumps) {
      const whine = c.createOscillator(); whine.type = 'triangle'; whine.frequency.value = 285;
      const whine2 = c.createOscillator(); whine2.type = 'sine'; whine2.frequency.value = 570;
      v.whineG = c.createGain(); v.whineG.gain.value = 0; whine.connect(v.whineG); whine2.connect(v.whineG); v.whineG.connect(this.master);
      const sq = c.createBufferSource(); sq.buffer = this.noise; sq.loop = true;
      const sqF = c.createBiquadFilter(); sqF.type = 'bandpass'; sqF.frequency.value = 2900; sqF.Q.value = 9;
      v.squealG = c.createGain(); v.squealG.gain.value = 0; sq.connect(sqF); sqF.connect(v.squealG); v.squealG.connect(this.master);
      whine.start(); whine2.start(); sq.start();
      Object.assign(v, { whine, whine2 });
    }
    return v;
  }
  // set one engine's voice. e: { on, rpm, effort, boost, dist (m from the camera), flow and press (pumps, 0..1), relief }
  voice(v, e, k) {
    // a missing or odd number (undefined, NaN) is read as quiet/idle: Web Audio throws on a non-finite value
    const num = (x, d) => (Number.isFinite(x) ? x : d);
    const t = this.ctx.currentTime, on = !!(e && e.on && this.on), near = on ? Math.min(1, 9 / Math.max(9, num(e.dist, 9))) : 0;
    const rpm = v.rpm = Math.max(300, num(e && e.rpm, 700)), f = rpm / 20, load = on ? Math.max(0, Math.min(1, num(e.effort, 0))) : 0, L = v.spec.loops;
    v.src.forEach((s, j) => s.playbackRate.setTargetAtTime(rpm / L[j].rpm, t, 0.05));
    const w = Math.max(0, Math.min(1, num(v.spec.mix(rpm, load), 0)));   // the second loop's share, equal power
    v.g[0].gain.setTargetAtTime(Math.cos(w * Math.PI / 2), t, 0.08); v.g[1].gain.setTargetAtTime(Math.sin(w * Math.PI / 2), t, 0.08);
    v.lp.frequency.setTargetAtTime(2500 + 9500 * load, t, 0.08);   // duller at idle, the full sound as it works
    v.out.gain.setTargetAtTime(near * k * (0.45 + 0.55 * load), t, 0.08);
    if (v.whineG) {
      const pump = f * 3;   // nine pistons, the pump on the engine's shaft
      v.whine.frequency.setTargetAtTime(pump, t, 0.05); v.whine2.frequency.setTargetAtTime(pump * 2, t, 0.05);
      v.whineG.gain.setTargetAtTime(near * k * (on ? 0.03 * num(e.flow, 0) * (0.4 + num(e.press, 0)) : 0), t, 0.06);
      v.squealG.gain.setTargetAtTime(near * k * (on ? 0.08 * Math.max(0, Math.min(1, num(+e.relief, 0))) : 0), t, 0.05);   // relief: the squeal 0..1 (js/engine.js)
    }
  }
  // the swing (the owner, 3 Dec: the recordings sounded "like an electric motor that lets off air pressure at the end"; his
  // pick: engine and pumps only). The diesel already works harder as the house speeds up (js/engine.js), so all this
  // adds is the oil: a faint whine from the swing motor, its pitch and level rising with the swing's speed (a little
  // more with the dirt pushing), that glides down and fades as the house settles to a stop. No hiss: the brake is oil
  swingVoice() {
    const c = this.ctx, out = c.createGain(); out.gain.value = 0; out.connect(this.master);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.7; lp.connect(out);
    const osc = [0, 1].map((k) => { const o = c.createOscillator(); o.type = k ? 'sine' : 'triangle'; o.frequency.value = 180; const g = c.createGain(); g.gain.value = k ? 0.35 : 1; o.connect(g); g.connect(lp); o.start(); return o; });
    return { out, osc, ready: Promise.resolve() };
  }
  // e: { on, swingRate (deg/s), swingMax, swingLoad (0..1 of the motor's torque the dirt takes), dist }
  swing(dt, e) {
    const v = this.sw; if (!v) return;
    const num = (x, d) => (Number.isFinite(x) ? x : d), t = this.ctx.currentTime, on = !!(e && e.on && this.on);
    const near = on ? Math.min(1, 9 / Math.max(9, num(e.dist, 9))) : 0, rate = on ? Math.abs(num(e.swingRate, 0)) : 0;
    const sh = Math.min(1, rate / Math.max(1, num(e && e.swingMax, 66))), load = Math.max(0, Math.min(1, num(e && e.swingLoad, 0)));
    // speeding up the pitch follows quickly; settling to a stop it glides down over about half a second
    const f = 170 + 260 * sh + 40 * load, tc = sh > (v.sh || 0) ? 0.08 : 0.25; v.sh = sh;
    v.osc[0].frequency.setTargetAtTime(f, t, tc); v.osc[1].frequency.setTargetAtTime(2 * f, t, tc);
    v.out.gain.setTargetAtTime(near * 0.035 * Math.sqrt(sh) * (0.8 + 0.4 * load), t, tc);
  }
  // call every frame: both engines and the track clatter. ex / tr as voice() takes them; ex.trackV: each track's speed (m/s)
  engines(dt, ex, tr) {
    if (!this.ctx || !this.ex) return;
    this.voice(this.ex, ex, 0.30); this.voice(this.tr, tr, 0.34); this.swing(dt, ex);
    // track clatter: a click each time a shoe (19 cm) goes round the sprocket, both tracks
    const on = ex && ex.on && this.on, t = this.ctx.currentTime;
    this.clatterGain.gain.setTargetAtTime(on ? 0.22 * Math.min(1, 9 / Math.max(9, Number.isFinite(ex.dist) ? ex.dist : 9)) : 0, t, 0.05);
    if (!on) { this.scrapeGain.gain.setTargetAtTime(0, t, 0.05); return; }
    // each track (3 Dec): a track up in the air (the footing's trackOn) only rattles over its rollers, quieter; the
    // harder its motor pushes (press, smoothed: it flickers in a stall) the harder the shoes bite, louder and lower; a
    // spinning track (slip) clicks at its own speed and scrapes
    const num = (x, d) => (Number.isFinite(x) ? x : d), on1 = ex.trackOn, pr = ex.trackPress, sl = ex.trackSlip;
    let scrape = 0;
    for (let s = 0; s < 2; s++) {
      const v = Math.abs(num(ex.trackV && ex.trackV[s], 0)), up = on1 ? Math.max(0, Math.min(1, num(on1[s], 1))) : 1;
      this.trackP[s] += (Math.max(0, Math.min(1, num(pr && pr[s], 0.3))) - this.trackP[s]) * Math.min(1, dt / 0.15);
      const p = this.trackP[s], level = (0.35 + 0.65 * up) * (0.75 + 0.5 * p);
      scrape = Math.max(scrape, Math.max(0, Math.min(1, num(sl && sl[s], 0))) * Math.min(1, v / 0.8) * up);
      this.shoe[s] += (v * dt / 0.19) || 0;   // (a missing speed: no clicks)
      if (this.shoe[s] > 3) this.shoe[s] = 1;    // a long frame: no machine-gun burst
      while (this.shoe[s] >= 1) {
        this.shoe[s] -= 1;
        const src = this.ctx.createBufferSource(), g = this.ctx.createGain(); src.buffer = this.click;
        src.playbackRate.value = (0.85 + Math.random() * 0.3) * (1.05 - 0.2 * p);
        g.gain.value = level; src.connect(g); g.connect(this.clatter); src.start(t + Math.random() * dt);
        this.clicks++;
      }
    }
    this.scrapeGain.gain.setTargetAtTime(0.09 * scrape * Math.min(1, 9 / Math.max(9, num(ex.dist, 9))), t, 0.08);
    this.trackLevel = [0, 1].map((s) => (0.35 + 0.65 * (on1 ? Math.max(0, Math.min(1, num(on1[s], 1))) : 1)) * (0.75 + 0.5 * this.trackP[s]));   // (for the checks)
    this.scrape = scrape;
  }
  horn() {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, g = this.ctx.createGain(), lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1800; g.connect(this.master); lp.connect(g);
    for (const fr of [392, 494]) { const o = this.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.connect(lp); o.start(t); o.stop(t + 0.62); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32, t + 0.03); g.gain.setValueAtTime(0.32, t + 0.5); g.gain.linearRampToValueAtTime(0, t + 0.6);
  }
  bang(vol = 1) {   // vol 1: the truck backing into the machine; less for a knock of steel on steel
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, n = this.ctx.sampleRate * 0.5, buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n * 0.12));
    const s = this.ctx.createBufferSource(), lp = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 500; g.gain.value = 0.9 * vol;
    s.connect(lp); lp.connect(g); g.connect(this.master); s.start(t);
  }
  // a buried line struck (js/jobsite.js): gas roars out as a hard hiss; water gushes, a low rushing noise that wavers.
  // Comes up in a fifth of a second, holds, and dies away over the last 1.5 s of `secs`
  leak(kind, secs = 6) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, sr = this.ctx.sampleRate, n = Math.round(sr * 2), buf = this.ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = buf; s.loop = true;
    const gas = kind === 'gas', top = gas ? 0.22 : 0.3;
    f.type = gas ? 'highpass' : 'lowpass'; f.frequency.value = gas ? 2200 : 900; f.Q.value = 0.7;
    if (!gas) {   // the gush wavers: the filter swept slowly up and down
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 3.1; lg.gain.value = 350;
      lfo.connect(lg); lg.connect(f.frequency); lfo.start(t); lfo.stop(t + secs);
    }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(top, t + 0.2);
    g.gain.setValueAtTime(top, t + Math.max(0.3, secs - 1.5)); g.gain.linearRampToValueAtTime(0, t + secs);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + secs + 0.05);
    this.leaking = { s, g };
  }
  leakStop() {   // the run it belonged to ended (start over, a new job): fade it out at once
    const L = this.leaking; this.leaking = null;
    if (!L || !this.ctx) return;
    const t = this.ctx.currentTime;
    try { L.g.gain.cancelScheduledValues(t); L.g.gain.setTargetAtTime(0, t, 0.05); L.s.stop(t + 0.3); } catch (e) { /* already stopped */ }
  }
  // call every frame: reversing = truck backing up, dist = metres from the camera
  update(dt, reversing, dist) {
    if (!this.ctx || !this.beepGain) return;
    this.beepPhase = reversing ? (this.beepPhase + dt) % 1.0 : 0;
    const vol = reversing && this.on && this.beepPhase < 0.5 ? Math.min(0.25, 6 / Math.max(6, dist)) * 0.25 : 0;
    this.beepGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.01);
  }
}

// The engines' recordings (assets/sound, cut by dev/make_engine_loops.py from two CC0 takes): each file is its loop
// with LOOP_MARGIN s of the same loop before and after, so wherever a decoder starts the file, loopStart..loopEnd is a
// whole seamless loop. len: the loop's length (s), a whole number of firings; rpm: the engine speed played at 1.
// mix(rpm, effort): how much of the second loop.
const LOOP_MARGIN = 0.2;
const ENGINES = {
  ex: { loops: [{ file: 'excavator_light.mp3', len: 6.00544, rpm: 1300 }, { file: 'excavator_hard.mp3', len: 3.99456, rpm: 1300 }],
        mix: (rpm, effort) => effort },
  tr: { loops: [{ file: 'truck_idle.mp3', len: 3.99549, rpm: 885 }, { file: 'truck_pull.mp3', len: 5.0, rpm: 1800 }],
        mix: (rpm, effort) => Math.max(0.75 * (rpm - 885) / 915 + 0.5 * effort, (rpm - 1300) / 400) },   // (high revs coasting: not the idle loop at twice its speed: checker, batch 35)
};
function loadSound(ctx, file) {
  return fetch(new URL('../assets/sound/' + file, import.meta.url)).then((r) => { if (!r.ok) throw new Error(file + ' ' + r.status); return r.arrayBuffer(); })
    .then((b) => new Promise((res, rej) => {
      // the callback form (older Safari); newer browsers ALSO return a promise, which rejects unhandled on a broken file
      // (a page error) unless it is caught here: the failure already reaches rej
      const p = ctx.decodeAudioData(b, res, rej);
      if (p && p.catch) p.catch(() => {});
    }));
}
