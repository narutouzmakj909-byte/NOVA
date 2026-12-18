// Emotion from a live transcript (Gemini Live speaks; its words arrive as text deltas). Each finished sentence is analysed and, when it
// carries an emotion, the avatar is told. Nothing is sent for neutral sentences, and events are spaced out so the face never flickers.
import { analyzeEmotion } from './EmotionEngine.js';

export class EmotionStream {
  constructor({ emit, analyze = analyzeEmotion, minGapMs = 1200, now = () => Date.now() } = {}) {
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.analyze = analyze; this.minGapMs = minGapMs; this.now = now;
    this.reset();
  }
  reset() { this.buffer = ''; this.lastAt = -Infinity; }
  push(delta) {
    this.buffer += String(delta || '');
    const re = /[^.!?…\n]*[.!?…]+(?:["')\]]*)(?=\s|$)|[^\n]*\n/g;   // complete sentences only; the unfinished tail stays in the buffer
    let end = 0, m;
    while ((m = re.exec(this.buffer))) { end = re.lastIndex; this._sentence(m[0]); }
    this.buffer = this.buffer.slice(end);
  }
  // End of the assistant turn: the last sentence may have had no final punctuation.
  end() { const rest = this.buffer; this.buffer = ''; this._sentence(rest); }
  _sentence(text) {
    const s = String(text || '').trim();
    if (!s) return;
    const r = this.analyze(s);
    if (!r || r.emotion === 'neutral') return;
    const t = this.now();
    if (t - this.lastAt < this.minGapMs && r.intensity < 0.7) return;
    this.lastAt = t;
    this.emit({ emotion: r.emotion, intensity: r.intensity, ms: Math.min(6000, Math.max(1500, s.length * 60)), source: 'live' });
  }
}
