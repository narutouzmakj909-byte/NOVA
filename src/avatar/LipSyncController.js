// Lip sync driven by the real audio signal (Web Audio analyser) of the TTS element.
// This is amplitude + spectral-band driven, NOT phoneme-accurate: neither ElevenLabs nor the Somali TTS return viseme timing.
// If Web Audio is unavailable, the mouth stays closed rather than inventing speech motion.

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

export class LipSyncController {
  constructor({ audioManager, expressions, gain = 1 }) {
    this.am = audioManager; this.expr = expressions; this.gain = gain;
    this.mode = 'none';            // 'analyser' | 'none'
    this.audio = null; this.analyser = null; this.data = null; this.sr = 44100;
    this.mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    this.t = 0; this.fallbackTimer = null;
  }
  attachAnalyser(analyser, sampleRate) {
    this.detach();
    if (!analyser || typeof analyser.getByteFrequencyData !== 'function') return;
    try {
      this.analyser = analyser;
      this.sr = Number(sampleRate) || this.am.getContext()?.sampleRate || 44100;
      this.data = new Uint8Array(analyser.frequencyBinCount);
      this.audio = null;
      this.mode = 'analyser';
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
    this.audio = null; this.analyser = null; this.mode = 'none';
    this.expr.clearOverlay(['aa', 'ih', 'ou', 'ee', 'oh']);
    this.mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  }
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
    const target = mouthFromBands(this._bands(), this.gain);
    const k = 1 - Math.exp(-dt * 22);   // fast attack/release so the mouth tracks syllables
    for (const key of Object.keys(this.mouth)) {
      this.mouth[key] += (target[key] - this.mouth[key]) * k;
      this.expr.setOverlay(key, this.mouth[key]);
    }
  }
}
