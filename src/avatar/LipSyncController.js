// Lip sync driven by the real audio signal (Web Audio analyser) of the assistant's output: Gemini Live PCM chunks
// (primary path) or a TTS <audio> element (legacy path).
// This is amplitude + spectral-band driven, NOT phoneme-accurate: Gemini Live returns no phoneme/viseme timing, so none is claimed.
// An adaptive speech envelope (noise floor, peak follower, hysteresis) decides how far the jaw opens; spectral balance only picks
// which of the A/I/U/E/O shapes to blend. No random motion: with no audio, or when the model lacks a shape, the mouth stays closed.

// Pure function (unit-tested): turn spectrum band energies into mouth shape weights.
export function mouthFromBands({ rms, low, mid, high }, gain = 1) {
  const open = Math.max(0, Math.min(1, (rms - 0.02) * 6 * gain));
  if (open < 0.02) return { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  const total = low + mid + high || 1;
  const l = low / total, m = mid / total, h = high / total;
  return {
    aa: open * (0.35 + 0.65 * m),
    oh: open * l * 0.9,
    ou: open * l * 0.5,
    ee: open * h * 0.7,
    ih: open * h * 0.5
  };
}

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// Pure (unit-tested): speech loudness -> 0..1 jaw opening with an adaptive noise floor and hysteresis.
export class SpeechEnvelope {
  constructor() { this.reset(); }
  reset() { this.floor = 0.01; this.peak = 0.15; this.level = 0; this.open = false; }
  process(rms, dt) {
    if (rms < this.floor) this.floor = rms;
    else this.floor += (Math.min(rms, this.floor + 0.02) - this.floor) * Math.min(1, dt * 0.05);  // rises very slowly: pauses between words must not raise it
    this.floor = clamp(this.floor, 0, 0.03);
    this.peak = Math.max(0.12, rms, this.peak * Math.exp(-dt / 4));                                 // quiet voices still open the mouth
    if (!this.open && rms > this.floor + 0.03) this.open = true;
    else if (this.open && rms < this.floor + 0.018) this.open = false;                                // hysteresis: no chatter on the threshold
    const raw = this.open ? clamp((rms - this.floor - 0.01) / Math.max(0.05, this.peak - this.floor)) : 0;
    const target = Math.pow(raw, 0.8);
    this.level += (target - this.level) * (1 - Math.exp(-dt * (target > this.level ? 45 : 20)));   // fast attack, slower release
    if (!this.open && this.level < 0.01) this.level = 0;
    return this.level;
  }
}

// Pure (unit-tested): jaw opening + smoothed spectral balance -> A/I/U/E/O weights. One vowel dominates; silence = all zero.
export function mouthFromLevel(level, { low = 0, mid = 0, high = 0 } = {}) {
  if (level < 0.02) return { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  const t = low + mid + high || 1, w = [low / t, mid / t, high / t].map(v => Math.pow(v, 1.5)), top = Math.max(...w) || 1;
  const [l, m, h] = w.map(v => v / top);
  const cap = v => Math.min(0.9, v);
  return { aa: cap(level * (0.45 + 0.45 * m)), oh: cap(level * l * 0.8), ou: cap(level * l * 0.45), ee: cap(level * h * 0.75), ih: cap(level * h * 0.5) };
}

export class LipSyncController {
  constructor({ audioManager, expressions, gain = 1 }) {
    this.am = audioManager; this.expr = expressions; this.gain = gain;
    this.mode = 'none';            // 'analyser' | 'none'
    this.audio = null; this.analyser = null; this.data = null; this.sr = 44100;
    this.mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    this.t = 0; this.fallbackTimer = null;
    this.env = new SpeechEnvelope(); this.shape = { low: 0, mid: 1, high: 0 };
    this.phonemeAccurate = false;   // honest flag: audio-analysis only
  }
  attachAnalyser(analyser, sampleRate) {
    this.detach();
    if (!analyser || typeof analyser.getByteFrequencyData !== 'function') return;
    try {
      this.analyser = analyser;
      this.sr = Number(sampleRate) || this.am.getContext()?.sampleRate || 44100;
      this.data = new Uint8Array(analyser.frequencyBinCount);
      this.audio = null;
      this.mode = 'analyser'; this.env.reset();
    } catch {
      this.detach();
    }
  }
  attach(audioEl) {
    this.detach();
    this.audio = audioEl;
    try {
      const ctx = this.am.getContext();
      if (!ctx) throw new Error('no AudioContext');
      const src = ctx.createMediaElementSource(audioEl);
      const an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.5;
      src.connect(an); an.connect(ctx.destination);   // keep audible: analyser -> speakers
      this.analyser = an; this.sr = ctx.sampleRate; this.data = new Uint8Array(an.frequencyBinCount);
      this.mode = 'analyser';
    } catch {
      this.analyser = null;
      this.data = null;
      this.mode = 'none';
      this.expr.clearOverlay(['aa', 'ih', 'ou', 'ee', 'oh']);
      this.mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    }
    audioEl.addEventListener('ended', () => this.detach(audioEl), { once: true });
    audioEl.addEventListener('pause', () => { if (audioEl.ended || audioEl.currentTime === 0 || audioEl.paused) this.detach(audioEl); }, { once: true });
  }
  detach(only) {
    if (only && this.audio !== only) return;
    this.audio = null; this.analyser = null; this.mode = 'none'; this.env.reset();
    this.expr.clearOverlay(['aa', 'ih', 'ou', 'ee', 'oh']);
    this.mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  }
  stop() { this.detach(); }          // speech ended or was interrupted: mouth closes at once
  get active() { return this.mode !== 'none'; }

  _bands() {
    this.analyser.getByteFrequencyData(this.data);
    const hz = this.sr / this.analyser.fftSize;   // Hz per bin
    let low = 0, mid = 0, high = 0, sum = 0;
    for (let i = 1; i < this.data.length; i++) {
      const f = i * hz, v = this.data[i] / 255; sum += v * v;
      if (f < 800) low += v; else if (f < 2500) mid += v; else if (f < 6000) high += v;
    }
    const rms = Math.sqrt(sum / this.data.length) * 2.2; // normalised so normal speech lands around 0.1-0.4
    return { rms, low, mid, high };
  }
  update(dt) {
    if (this.mode !== 'analyser' || !this.analyser) return;
    const b = this._bands(), level = this.env.process(b.rms * this.gain, dt);
    const tot = b.low + b.mid + b.high;
    if (tot > 0 && level > 0.02) {                       // vowel colour is smoothed separately so shapes do not flicker
      const k = 1 - Math.exp(-dt * 14);
      this.shape.low += (b.low / tot - this.shape.low) * k; this.shape.mid += (b.mid / tot - this.shape.mid) * k; this.shape.high += (b.high / tot - this.shape.high) * k;
    }
    const target = mouthFromLevel(level, this.shape);
    // Strong emotions (smile, surprise) already move the mouth: scale speech motion down so the two never fight.
    const load = this.expr.emotionLoad ? this.expr.emotionLoad() : 0, scale = 1 - 0.35 * clamp(load);
    const k = 1 - Math.exp(-dt * 30);
    for (const key of Object.keys(this.mouth)) {
      this.mouth[key] += (target[key] * scale - this.mouth[key]) * k;
      if (this.mouth[key] < 0.003 && target[key] === 0) this.mouth[key] = 0;
      this.expr.setOverlay(key, this.mouth[key]);
    }
  }
}
