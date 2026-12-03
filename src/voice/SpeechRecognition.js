// Speech-to-text wrapper used by the real microphone button (index.html listen() delegates here).
//  - Browsers (Chrome/Edge/Safari): Web Speech API.
//  - Capacitor Android APK: the Android WebView has NO Web Speech API, so the native plugin
//    @capacitor-community/speech-recognition is used when present (Capacitor.Plugins.SpeechRecognition).
// Errors are normalised to: unsupported | permission_denied | network | no_speech | no_microphone | aborted | start_failed | unknown
const webImpl = () => (typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null) || null;
const nativePlugin = () => {
  if (typeof window === 'undefined') return null;
  const c = window.Capacitor;
  try { return c && c.isNativePlatform && c.isNativePlatform() && c.Plugins && c.Plugins.SpeechRecognition ? c.Plugins.SpeechRecognition : null; } catch { return null; }
};

export const ERRORS = {
  'not-allowed': 'permission_denied', 'service-not-allowed': 'permission_denied',
  'network': 'network', 'no-speech': 'no_speech', 'aborted': 'aborted', 'audio-capture': 'no_microphone'
};
export function normalizeNativeError(e) {
  const m = String((e && (e.message || e.errorMessage)) || e || '').toLowerCase();
  if (/permission|denied|not granted/.test(m)) return 'permission_denied';
  if (/no match|no speech|speech timeout|didn'?t hear/.test(m)) return 'no_speech';
  if (/network/.test(m)) return 'network';
  if (/not available|unavailable|unsupported/.test(m)) return 'unsupported';
  return 'unknown';
}

export class NovaSpeechRecognition {
  constructor({ lang = 'en', Impl = webImpl(), Native = nativePlugin() } = {}) {
    this.Impl = Impl; this.Native = Native; this.lang = lang; this.rec = null; this.handlers = {};
  }
  get engine() { return this.Native ? 'native' : this.Impl ? 'web' : 'none'; }
  get supported() { return this.engine !== 'none'; }
  on(handlers) { this.handlers = handlers; return this; }
  setLang(l) { this.lang = l; }
  get locale() { return this.lang === 'so' ? 'so-SO' : 'en-US'; }
  _emit(name, arg) { const f = this.handlers[name]; if (f) f(arg); }

  start() {
    if (!this.supported) { this._emit('error', 'unsupported'); return false; }
    if (this.rec) return true;
    return this.Native ? this._startNative() : this._startWeb();
  }
  _startWeb() {
    const r = new this.Impl(); let fin = '', err = null;
    r.lang = this.locale; r.interimResults = true; r.continuous = false;
    r.onstart = () => { if (!r._dead) this._emit('start'); };
    r.onresult = e => {
      if (r._dead) return; let interim = ''; fin = '';
      for (const x of e.results) { if (x.isFinal) fin += x[0].transcript; else interim += x[0].transcript; }
      this._emit('interim', (fin || interim).trim());
    };
    r.onerror = e => { err = ERRORS[e.error] || 'unknown'; };
    r.onend = () => {
      if (this.rec === r) this.rec = null;
      if (r._dead) return;                 // aborted by us: the caller already moved on, stay silent
      if (err && err !== 'no_speech' && err !== 'aborted') this._emit('error', err);
      else if (fin.trim()) this._emit('final', fin.trim());
      this._emit('end');
    };
    this.rec = r;
    try { r.start(); return true; } catch { this.rec = null; this._emit('error', 'start_failed'); return false; }
  }
  _startNative() {
    const p = this.Native, s = { native: true, _dead: false }; this.rec = s;
    let last = '', err = null, finished = false; const subs = [];
    const finish = () => {
      if (finished) return; finished = true;
      subs.forEach(x => { try { x && x.remove && x.remove(); } catch { /* ignore */ } });
      if (this.rec === s) this.rec = null;
      if (s._dead) return;
      if (err && err !== 'no_speech' && err !== 'aborted') this._emit('error', err);
      else if (last.trim()) this._emit('final', last.trim());
      this._emit('end');
    };
    s.finish = finish;
    (async () => {
      try {
        const av = await p.available(); if (av && av.available === false) throw new Error('not available');
        let perm = p.checkPermissions ? await p.checkPermissions() : { speechRecognition: 'granted' };
        if (perm.speechRecognition !== 'granted') { perm = await p.requestPermissions(); if (perm.speechRecognition !== 'granted') throw new Error('permission denied'); }
        subs.push(await p.addListener('partialResults', d => { if (s._dead) return; const m = d && d.matches && d.matches[0]; if (m) { last = m; this._emit('interim', m.trim()); } }));
        subs.push(await p.addListener('listeningState', d => { if (d && d.status === 'stopped') finish(); }));
        if (s._dead) return finish();
        this._emit('start');
        await p.start({ language: this.locale, maxResults: 1, partialResults: true, popup: false });
      } catch (e) { err = normalizeNativeError(e); finish(); }
    })();
    return true;
  }
  stop() {
    const r = this.rec; this.rec = null; if (!r) return;
    r._dead = true;
    try { if (r.native) { const p = this.Native; p.stop && p.stop(); r.finish && r.finish(); } else r.abort(); } catch { /* already stopped */ }
  }
  abort() { this.stop(); }
}
