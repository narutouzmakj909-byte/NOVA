// One shared AudioContext (browsers allow a limited number), unlocked by the first user gesture,
// plus a helper that plays a blob URL and resolves when playback ends or is stopped.
export class AudioManager {
  constructor() { this.ctx = null; this.current = null; this._unlock = () => this.unlock(); }
  installUnlock() {
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, this._unlock, { passive: true });
  }
  getContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
    }
    return this.ctx;
  }
  async unlock() {
    const c = this.getContext();
    if (c && c.state === 'suspended') { try { await c.resume(); } catch { /* needs a gesture */ } }
  }
  // Plays one audio blob URL. onElement(audio) is called before play() so lip sync can attach.
  play(url, { volume = 1, onElement } = {}) {
    return new Promise((resolve, reject) => {
      const au = new Audio(url);
      au.volume = Math.max(0, Math.min(1, volume));
      this.current = { au, resolve };
      const done = () => { if (this.current && this.current.au === au) this.current = null; resolve(); };
      au.onended = done; au.onpause = done;
      au.onerror = () => { this.current = null; reject(new Error('Audio playback failed')); };
      try { onElement && onElement(au); } catch { /* lip sync is optional */ }
      this.unlock().finally(() => au.play().catch(e => { this.current = null; reject(e); }));
    });
  }
  stop() {
    const c = this.current; this.current = null;
    if (c) { try { c.au.pause(); } catch { /* ignore */ } c.resolve(); }
  }
  get playing() { return !!this.current; }
}
