// Central voice engine: chunking, prefetch (next chunk downloads while the current one plays), playback queue,
// interruption, loading/error states, lip-sync hook. Uses the existing backend routes only (keys stay server-side).
//
// Capability honesty: ElevenLabs supports speed, voice, stability and style (we expose "expressiveness" using those).
// Neither provider exposes emotion tags, so we do not claim emotional control. Somali TTS has no controls at all.
export function splitText(text, max = 600) {
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) || [text], out = []; let c = '';
  for (const p of parts) { if ((c + p).length > max && c) { out.push(c); c = ''; } c += p; }
  if (c.trim()) out.push(c);
  return out;
}

export class VoiceEngine {
  // director (optional): the anime voice director (src/voice/anime). It cleans the text for speaking and splits it into segments that
  // each carry an emotion and a delivery style. Without it the engine behaves exactly as before.
  constructor({ bridge, settings, audio, fetchImpl = (...a) => fetch(...a), director = null }) {
    this.bridge = bridge; this.settings = settings; this.audio = audio; this.fetch = fetchImpl; this.director = director;
    this.token = 0; this.status = 'idle'; this.error = null; this.listeners = new Set(); this.chain = Promise.resolve();
    this.aborts = new Set();
    this.voiceListWarning = null;
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _set(status, error = null) {
    this.status = status; this.error = error;
    for (const fn of this.listeners) { try { fn({ status, error }); } catch { /* ui */ } }
  }
  capabilities() {
    const somali = this.settings.provider === 'somali';
    return { speed: !somali, voiceSelect: !somali, expressiveness: !somali, emotionTags: false, emotionStyle: !somali && !!(this.director && this.director.enabled), lipSync: true };
  }
  async listVoices() {
    this.voiceListWarning = null;
    try {
      const r = await this.fetch(this.bridge.apiBase() + '/api/voices');
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        this.voiceListWarning = data.error || `Voice list request failed (${r.status}).`;
        return [];
      }
      this.voiceListWarning = data.warning || null;
      return Array.isArray(data.voices) ? data.voices.filter(v => v && typeof v.id === 'string' && v.id) : [];
    } catch {
      this.voiceListWarning = 'Could not connect to the voice list service.';
      return [];
    }
  }
  _request(part) {
    const seg = typeof part === 'string' ? { text: part } : part;
    const somali = this.settings.provider === 'somali';
    const ctl = new AbortController(); this.aborts.add(ctl);
    return this.fetch(this.bridge.apiBase() + (somali ? '/api/tts/somali' : '/api/tts'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(somali ? { text: seg.text } : this.settings.elevenBody(seg.text, seg.style || null)), signal: ctl.signal
    }).then(async r => {
      this.aborts.delete(ctl);
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'Voice error ' + r.status); }
      return r.blob();
    }, e => { this.aborts.delete(ctl); if (e && e.name === 'AbortError') return null; throw new Error(this.bridge.t('net')); });
  }

  // Interrupts whatever is playing, then speaks. Resolves when finished or interrupted. Rejects on real errors.
  async speak(text, { isCurrent = () => true } = {}) {
    if (this.settings.muted) return;
    this.stop();
    const my = ++this.token, alive = () => my === this.token && isCurrent();
    return this._run(text, alive);
  }
  // Waits for current speech to end, then speaks (does not interrupt).
  enqueue(text, opts = {}) {
    const run = () => { const my = this.token, alive = () => my === this.token && (opts.isCurrent || (() => true))(); return this._run(text, alive); };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }
  async _run(text, alive) {
    const parts = this.director ? this.director.plan(text) : splitText(String(text || ''));
    if (!parts.length) return;
    try {
      this._set('loading');
      let next = this._request(parts[0]);
      for (let i = 0; i < parts.length; i++) {
        const blob = await next;
        if (!alive() || !blob) break;
        if (i + 1 < parts.length) { next = this._request(parts[i + 1]); next.catch(() => {}); } // prefetch while playing
        const url = URL.createObjectURL(blob);
        this._set('speaking');
        this._emotion(parts[i]);
        try {
          await this.audio.play(url, {
            volume: this.settings.volume == null ? 1 : this.settings.volume,
            onElement: au => window.dispatchEvent(new CustomEvent('nova:audio', { detail: { audio: au } }))
          });
        } finally { URL.revokeObjectURL(url); }
        if (!alive()) break;
      }
      this._set('idle');
      if (this.director && alive()) this._calm();
    } catch (e) { this._set('error', e.message); throw e; }
  }
  // Tells the avatar which emotion this segment carries, at the moment it starts playing (so face and voice stay in sync).
  _emotion(seg) {
    if (!seg || !seg.emotion || typeof window === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent('nova:emotion', { detail: { emotion: seg.emotion, intensity: seg.intensity, ms: Math.min(6000, Math.max(1500, String(seg.text || '').length * 60)), source: 'voice' } })); } catch { /* no DOM */ }
  }
  _calm() { try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('nova:emotion', { detail: { emotion: 'neutral', source: 'voice' } })); } catch { /* no DOM */ } }
  stop() {
    this.token++;
    for (const c of this.aborts) { try { c.abort(); } catch { /* done */ } }
    this.aborts.clear();
    this.audio.stop();
    if (this.director) this._calm();
    if (this.status !== 'error') this._set('idle');
  }
}
