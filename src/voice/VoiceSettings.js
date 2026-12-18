// Voice settings. Speed and volume stay in the existing NOVA config (nova.cfg) so old settings keep working;
// new options live under nova.voice and are only sent to the server when the user changed them.
const KEY = 'nova.voice';
export const VOICE_PRESETS = Object.freeze({
  nova: { label: 'NOVA · Kurumin (female)', id: 'UiDW9qKjB9LaJDdoINsZ' },
  luna: { label: 'LUNA · Anna Kim (female)', id: 'uyVNoMrnUku1dZyVEXwD' },
  kael: { label: 'KAEL · Alan (male)', id: 'MnXpgT0t34GbXS2z7PH2' },
    voice1: { label: 'VOICE 1 · Anime female', id: 'f6ylgw2vlcB6KTUvdG01' },
    voice3: { label: 'VOICE 3 · Anime female', id: 'FFcFF31L72wokoFK9wSW' }
});
const DEFAULTS = { muted: false, voiceId: '', expressiveness: null, activeProfile: 'nova', anime: true,
  profiles: Object.fromEntries(Object.entries(VOICE_PRESETS).map(([key, voice]) => [key, voice.id])) };   // null = provider defaults (identical to NOVA 1.x)

export class VoiceSettings {
  constructor({ bridge, storage = globalThis.localStorage }) {
    this.bridge = bridge; this.storage = storage;
    try {
      const saved = JSON.parse(storage.getItem(KEY) || '{}');
      const profiles = { ...DEFAULTS.profiles, ...(saved.profiles || {}) };
      for (const [key, voice] of Object.entries(VOICE_PRESETS)) if (!profiles[key]) profiles[key] = voice.id;
      this.data = { ...DEFAULTS, ...saved, profiles };
      if (!this.data.voiceId && profiles[this.data.activeProfile]) this.data.voiceId = profiles[this.data.activeProfile];
    } catch { this.data = { ...DEFAULTS, profiles: { ...DEFAULTS.profiles } }; }
  }
  _save() { try { this.storage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage full */ } }
  get muted() { return !!this.data.muted; }
  get speed() { return Number(this.bridge.getCfg().speed) || 1; }
  get volume() { return this.bridge.getCfg().vol; }
  get provider() { return this.bridge.getCfg().ttsProvider || 'elevenlabs'; }
  get voiceId() {
    const profiles = this.data.profiles || {};
    return Object.hasOwn(profiles, this.activeProfile)
      ? String(profiles[this.activeProfile] || '')
      : String(this.data.voiceId || '');
  }
  get activeProfile() { return this.data.activeProfile || 'nova'; }
  get profiles() { return { ...DEFAULTS.profiles, ...(this.data.profiles || {}) }; }
  setProfileVoice(profile, id) { if (!Object.hasOwn(DEFAULTS.profiles, profile)) return; this.data.profiles = { ...DEFAULTS.profiles, ...(this.data.profiles || {}), [profile]: String(id || '') }; if (this.data.activeProfile === profile) this.data.voiceId = String(id || ''); this._save(); }
  selectProfile(profile) { if (!Object.hasOwn(DEFAULTS.profiles, profile)) return false; this.data.activeProfile = profile; this.data.voiceId = this.data.profiles?.[profile] || ''; this._save(); return true; }
  get expressiveness() { return this.data.expressiveness; }
  // Anime delivery: emotion-aware speed/stability/style per sentence (src/voice/anime). Off = exactly the plain delivery of before.
  get anime() { return this.data.anime !== false; }
  setAnime(v) { this.data.anime = !!v; this._save(); }
  setMuted(v) { this.data.muted = !!v; this._save(); }
  setSpeed(v) { const cfg = this.bridge.getCfg(); cfg.speed = Math.max(0.7, Math.min(1.2, Number(v) || 1)); this.bridge.saveCfg(); }
  setVoice(id) { this.data.voiceId = String(id || ''); if (this.data.activeProfile) this.data.profiles = { ...DEFAULTS.profiles, ...(this.data.profiles || {}), [this.data.activeProfile]: this.data.voiceId }; this._save(); }
  setExpressiveness(v) { this.data.expressiveness = v == null ? null : Math.max(0, Math.min(1, Number(v))); this._save(); }
  // Body fields for the ElevenLabs endpoint. Lower stability + some style = more expressive delivery (supported by the provider).
  // `style` (optional, from the anime voice director) = { speed: multiplier, stability, style } for one sentence/segment. The user's
  // expressiveness slider scales how far the emotion goes (middle = as designed). Without `style` the body is exactly what it always was.
  elevenBody(text, style = null) {
    const b = { text, speed: this.speed };
    if (this.voiceId) b.voice_id = this.voiceId;
    if (style) {
      const e = this.data.expressiveness == null ? 0.5 : this.data.expressiveness, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      b.speed = +clamp(this.speed * style.speed, 0.7, 1.2).toFixed(3);
      b.stability = +clamp(style.stability - 0.2 * (e - 0.5), 0, 1).toFixed(2);
      b.style = +clamp(style.style * (0.5 + e), 0, 1).toFixed(2);
    } else if (this.data.expressiveness != null) {
      b.stability = +(0.75 - 0.5 * this.data.expressiveness).toFixed(2);
      b.style = +(0.6 * this.data.expressiveness).toFixed(2);
    }
    return b;
  }
}
