// Watches real frame intervals. If the device cannot keep up for a sustained period, quality is lowered one step
// (HIGH -> MEDIUM -> LOW). Single spikes (tab switch, GC) are ignored.
export const ORDER = ['HIGH', 'MEDIUM', 'LOW'];
export class PerformanceMonitor {
  constructor({ targetFps, onDowngrade, quality = 'HIGH', slowFactor = 1.6, windowFrames = 60 }) {
    this.target = targetFps; this.onDowngrade = onDowngrade; this.quality = quality; this.slowFactor = slowFactor; this.n = windowFrames;
    this.samples = []; this.avgMs = null;
  }
  setQuality(q, targetFps) { this.quality = q; this.target = targetFps; this.samples = []; }
  sample(dtSec) {
    if (!(dtSec > 0) || dtSec > 0.5) { return; }          // ignore pauses / tab switches
    this.samples.push(dtSec); if (this.samples.length > this.n) this.samples.shift();
    this.avgMs = Math.round(this.samples.reduce((a, b) => a + b, 0) / this.samples.length * 1000);
    if (this.samples.length < this.n) return;
    const slow = this.samples.filter(d => d > (1 / this.target) * this.slowFactor).length;
    if (slow / this.n >= 0.8) {                               // 80% of the last window is too slow
      const i = ORDER.indexOf(this.quality);
      if (i >= 0 && i < ORDER.length - 1) { const next = ORDER[i + 1]; this.samples = []; this.onDowngrade(next, `average frame ${this.avgMs} ms`); }
    }
  }
}
