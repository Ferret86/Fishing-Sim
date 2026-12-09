// Prozedurale Klänge (WebAudio) – keine Audiodateien nötig
export class Sound {
  constructor() { this.ctx = null; this.on = true; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = this.ctx = new C();
    this.master = ctx.createGain(); this.master.gain.value = 0.7; this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 3, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    this.noise = buf;
    // Meeresrauschen
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const g = ctx.createGain(); g.gain.value = 0.25;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11; const lg = ctx.createGain(); lg.gain.value = 0.14;
    lfo.connect(lg); lg.connect(g.gain); lfo.start();
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.07; const lg2 = ctx.createGain(); lg2.gain.value = 180;
    lfo2.connect(lg2); lg2.connect(lp.frequency); lfo2.start();
    src.connect(lp); lp.connect(g); g.connect(this.master); src.start();
    this.ambient = g;
  }
  setNight(n) { if (this.ambient) this.ambient.gain.value = 0.2 + 0.1 * n; }
  _burst(dur, f0, f1, vol, type = 'bandpass') {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 1 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); f.Q.value = 0.8;
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 2, dur + 0.05);
  }
  _tone(freq, dur, vol, type = 'sine', delay = 0, slide = 0) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  splash(big = 1) { this._burst(0.5 * big, 2400, 300, 0.7 * Math.min(big, 1.4)); }
  whoosh() { this._burst(0.35, 300, 1800, 0.35); }
  bite() { this._tone(880, 0.12, 0.25, 'triangle'); this._tone(1320, 0.16, 0.25, 'triangle', 0.1); }
  nibble() { this._burst(0.12, 900, 500, 0.12); }
  reel() { this._burst(0.07, 3000, 2500, 0.05, 'highpass'); }
  coin() { this._tone(1175, 0.1, 0.18, 'square'); this._tone(1568, 0.25, 0.18, 'square', 0.08); }
  win(rarity = 0) { [523, 659, 784, 1047, 1319].slice(0, 3 + Math.min(rarity, 2)).forEach((f, i) => this._tone(f, 0.28, 0.2, 'triangle', i * 0.1)); }
  lose() { this._tone(330, 0.4, 0.2, 'sawtooth', 0, 0.5); }
  click() { this._tone(700, 0.05, 0.1, 'square'); }
  step() { this._burst(0.06, 500, 200, 0.12, 'lowpass'); }
}
