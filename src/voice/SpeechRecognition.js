// Normalised wrapper over the browser SpeechRecognition API (Chrome / Android WebView).
// NOTE: in this release the existing listen() in index.html is still the active microphone path (no regression risk);
// this class is the tested replacement used by the new agent surfaces and the planned migration.
const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

export const ERRORS = {
  'not-allowed': 'permission_denied', 'service-not-allowed': 'permission_denied',
  'network': 'network', 'no-speech': 'no_speech', 'aborted': 'aborted', 'audio-capture': 'no_microphone'
};

export class NovaSpeechRecognition {
  constructor({ lang = 'en', Impl = SR } = {}) { this.Impl = Impl; this.lang = lang; this.rec = null; this.handlers = {}; }
  static get supported() { return !!SR; }
  get supported() { return !!this.Impl; }
  on(handlers) { this.handlers = handlers; return this; }
  setLang(l) { this.lang = l; }
  start() {
    if (!this.Impl) { this.handlers.error && this.handlers.error('unsupported'); return false; }
    if (this.rec) return true;
    const r = new this.Impl();
    r.lang = this.lang === 'so' ? 'so-SO' : 'en-US'; r.interimResults = true; r.continuous = false;
    let fin = '', err = null;
    r.onstart = () => this.handlers.start && this.handlers.start();
    r.onresult = e => {
      let interim = ''; fin = '';
      for (const x of e.results) { if (x.isFinal) fin += x[0].transcript; else interim += x[0].transcript; }
      this.handlers.interim && this.handlers.interim((fin || interim).trim());
    };
    r.onerror = e => { err = ERRORS[e.error] || 'unknown'; };
    r.onend = () => {
      this.rec = null;
      if (err && err !== 'no_speech' && err !== 'aborted') this.handlers.error && this.handlers.error(err);
      else if (fin.trim()) this.handlers.final && this.handlers.final(fin.trim());
      this.handlers.end && this.handlers.end();
    };
    this.rec = r;
    try { r.start(); return true; } catch { this.rec = null; this.handlers.error && this.handlers.error('start_failed'); return false; }
  }
  stop() { if (this.rec) { try { this.rec.abort(); } catch { /* already stopped */ } this.rec = null; } }
}
