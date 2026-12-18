// Anime voice director. A separate subsystem from the AI brain: it never calls an AI model. Given a reply it
//   1. cleans the text for speaking,
//   2. reads the emotion of each sentence (src/persona/EmotionEngine.js),
//   3. groups sentences into short segments and gives each a delivery style (speed, stability, style),
// so the voice engine can speak every segment with its own delivery and the avatar can show the matching emotion.
// Honesty note: ElevenLabs exposes speed, stability and style only (no emotion tags), so "emotional delivery" here means those three
// controls, chosen per sentence. It is expressive, not magic.
import { analyzeEmotion, splitSentences } from '../../persona/EmotionEngine.js';
import { cleanForSpeech } from './SpeechText.js';

// Target delivery at full intensity. speed is a multiplier of the user's own speed; stability/style are ElevenLabs voice settings (0..1).
export const DELIVERY = Object.freeze({
  happy:     { speed: 1.04, stability: 0.45, style: 0.40 },
  excited:   { speed: 1.09, stability: 0.32, style: 0.60 },
  playful:   { speed: 1.06, stability: 0.38, style: 0.55 },
  caring:    { speed: 0.95, stability: 0.62, style: 0.28 },
  sad:       { speed: 0.90, stability: 0.66, style: 0.32 },
  worried:   { speed: 0.97, stability: 0.55, style: 0.30 },
  surprised: { speed: 1.07, stability: 0.38, style: 0.50 },
  confused:  { speed: 0.98, stability: 0.50, style: 0.22 }
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function styleFor(emotion, intensity = 1) {
  const d = DELIVERY[emotion];
  if (!d) return null;
  const k = clamp(Number(intensity) || 0, 0, 1);
  return { speed: +(1 + (d.speed - 1) * k).toFixed(3), stability: +(0.5 + (d.stability - 0.5) * k).toFixed(3), style: +(d.style * k).toFixed(3) };
}

export class AnimeVoiceDirector {
  constructor({ settings, maxChars = 280, analyze = analyzeEmotion } = {}) {
    this.settings = settings; this.maxChars = maxChars; this.analyze = analyze;
  }
  get enabled() { return !this.settings || this.settings.anime !== false; }

  // -> [{ text, emotion, intensity, style }]. style is null for neutral/plain delivery (the user's own settings apply unchanged).
  plan(text) {
    const cleaned = cleanForSpeech(text);
    if (!cleaned) return [];
    if (!this.enabled) return chunk(cleaned, 600).map(t => ({ text: t, emotion: 'neutral', intensity: 0, style: null }));
    const out = [];
    let carry = { emotion: 'neutral', intensity: 0 };
    for (const sentence of splitSentences(cleaned)) {
      let { emotion, intensity } = this.analyze(sentence);
      // A mood does not vanish between sentences: a neutral sentence right after an emotional one keeps a fading trace of it.
      if (emotion === 'neutral' && carry.intensity * 0.6 >= 0.35) { emotion = carry.emotion; intensity = +(carry.intensity * 0.6).toFixed(2); }
      carry = { emotion, intensity };
      const last = out[out.length - 1];
      if (last && last.emotion === emotion && Math.abs(last.intensity - intensity) <= 0.25 && last.text.length + sentence.length + 1 <= this.maxChars) { last.text += ' ' + sentence; last.intensity = Math.max(last.intensity, intensity); }
      else out.push({ text: sentence, emotion, intensity });
    }
    return out.flatMap(seg => chunk(seg.text, this.maxChars).map(t => ({ text: t, emotion: seg.emotion, intensity: seg.intensity, style: styleFor(seg.emotion, seg.intensity) })));
  }
}

function chunk(text, max) {
  if (text.length <= max) return [text];
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) || [text], out = [];
  let c = '';
  for (const p of parts) { if ((c + p).length > max && c) { out.push(c.trim()); c = ''; } c += p; }
  if (c.trim()) out.push(c.trim());
  // a single run-on sentence longer than max is split on spaces
  return out.flatMap(p => p.length <= max * 1.5 ? [p] : p.match(new RegExp(`.{1,${max}}(?:\\s|$)`, 'g')).map(x => x.trim()));
}
