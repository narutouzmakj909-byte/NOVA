// Glue: owns renderer + expression + animation + lip sync + state machine, connects them to real app events.
// Never throws into the app: any failure falls back to the existing 2D orb.
import { AvatarStateMachine, StateProfiles, fromLegacy } from './AvatarState.js';
import { AvatarRenderer, defaultQuality, QUALITY, detectWebGL } from './AvatarRenderer.js';
import { ExpressionController } from './ExpressionController.js';
import { AnimationController } from './AnimationController.js';
import { LipSyncController } from './LipSyncController.js';
import { computeModelStats, assessModel } from './ModelStats.js';
import { discoverModel, loadAvatar, saveUserModel, clearUserModel } from './AvatarLoader.js';

const KEY = 'nova.avatar';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage full */ } };

export class AvatarController {
  constructor({ stage, canvas, layer = null, getInsets = null, audioManager, events = window }) {
    this.stage = stage; this.canvas = canvas; this.layer = layer; this.getInsets = getInsets; this.am = audioManager; this.events = events;
    this.sm = new AvatarStateMachine();
    this.settings = { quality: defaultQuality(), ...load() };
    this.status = { phase: 'idle', message: 'No avatar model loaded. Using the NOVA orb.', model: null };
    this.listeners = new Set();
    this._offs = [];
    this._gazeOff = [];
    this._disposed = false;
  }
  // Pause rendering when the voice view is not on screen (chat/settings pages cover it).
  setActive(on) { this._active = !!on; if (this.renderer) this.renderer.setActive(on); }
  onStatus(fn) { this.listeners.add(fn); fn(this.status); return () => this.listeners.delete(fn); }
  _status(phase, message, extra = {}) {
    this.status = { ...this.status, phase, message, ...extra };
    this.stage.classList.toggle('avatar-on', phase === 'ready');
    try { const b = this.stage.ownerDocument && this.stage.ownerDocument.body; if (b) b.classList.toggle('avatar-live', phase === 'ready'); } catch { /* no DOM */ }
    this.canvas.hidden = phase !== 'ready';
    for (const fn of this.listeners) { try { fn(this.status); } catch { /* ui error */ } }
    this.events.dispatchEvent(new CustomEvent('nova:avatar-status', { detail: this.status }));
  }

  // Wire application events once. Safe to call before a model exists.
  bind() {
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); this._offs.push(() => target.removeEventListener(type, fn, opts)); };
    on(this.events, 'nova:state', e => this.sm.set(fromLegacy[e.detail.state] || 'IDLE'));
    on(this.events, 'nova:audio', e => this.lip && e.detail.audio && this.lip.attach(e.detail.audio));
    on(this.events, 'nova:agent', e => {
      const d = e.detail || {};
      if (d.type === 'done') this.sm.react(d.ok ? (d.localTool ? 'HAPPY' : 'IDLE') : 'CONFUSED');
      if (d.type === 'step_error') this.sm.react('CONFUSED');
      if (d.type === 'greet') this.greet();
    });
    // Gaze-follow is bound on the avatar canvas in _bindGaze() (called on load).
    this._offs.push(this.sm.subscribe(s => this._applyState(s)));
  }
  _applyState(s) {
    const p = StateProfiles[s] || StateProfiles.IDLE;
    if (this.expr) this.expr.setTargets(p.expr);
    if (this.anim) this.anim.setPose(p.pose);
    this.stage.dataset.avatarState = s;
  }
  greet() { if (this.anim) { this.anim.greet(); this.sm.react('HAPPY', 2800); } }
  // Map pointer/touch position over the avatar canvas to gaze direction so NOVA
  // looks where you point. Gaze eases back to center when the pointer leaves.
  // Re-binding is safe: any previous gaze listeners are removed first.
  _bindGaze() {
    this._unbindGaze();
    const el = this.canvas; if (!el) return;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const rect = () => { try { return el.getBoundingClientRect(); } catch { return null; } };
    const set = (x, y) => {
      if (!this.anim || this.status.phase !== 'ready') return;
      const r = rect(); if (!r || !r.width || !r.height) return;
      const gx = clamp(((x - r.left) / r.width) * 2 - 1, -1, 1) * 0.8;
      const gy = clamp(1 - ((y - r.top) / r.height) * 2, -1, 1) * 0.8;
      this.anim.setGaze(gx, gy);
    };
    const reset = () => { if (this.anim) this.anim.setGaze(0, 0); };
    const off = [];
    const on = (type, fn, opts) => { el.addEventListener(type, fn, opts); off.push(() => el.removeEventListener(type, fn)); };
    // No preventDefault here: we track gaze without blocking scroll or UI interaction.
    on('pointermove', e => set(e.clientX, e.clientY), { passive: true });
    on('pointerdown', e => set(e.clientX, e.clientY), { passive: true });
    on('touchmove', e => { const t = e.touches && e.touches[0]; if (t) set(t.clientX, t.clientY); }, { passive: true });
    on('pointerup', reset);
    on('pointerleave', reset);
    on('touchend', reset);
    this._gazeOff = off;
  }
  // Remove all gaze listeners from the current canvas (called on reload/unload/dispose).
  _unbindGaze() {
    if (this._gazeOff) { this._gazeOff.forEach(f => f()); this._gazeOff = []; }
  }

  async start() {
    this.bind();
    if (!detectWebGL()) return this._status('fallback', '3D is not supported on this device. Using the NOVA orb.');
    try {
      this._status('loading', 'Looking for an avatar model…');
      const found = await discoverModel();
      if (!found) return this._status('no-model', 'No avatar model found. Add a .vrm or .glb (see Avatar settings). Using the NOVA orb.');
      await this.loadFrom(found);
    } catch (e) { this._fail(e); }
  }

  async loadFrom(found) {
    this.unload(false);
    this._status('loading', `Loading ${found.name}…`);
    // A canvas whose GL context was released cannot be reused: always render into a fresh one.
    const fresh = this.canvas.cloneNode(false); this.canvas.replaceWith(fresh); this.canvas = fresh; fresh.hidden = true;
    this._bindGaze();
    let renderer;
    renderer = new AvatarRenderer({ canvas: this.canvas, container: this.layer || this.stage, getInsets: this.getInsets, quality: this.settings.quality,
      onContextLost: () => { if (this.renderer === renderer) this._fail(new Error('GPU context lost')); },
      onFatal: e => { if (this.renderer === renderer) this._fail(e); },
      onAutoQuality: (q, why) => { this.settings.quality = q; save(this.settings); this._status(this.status.phase, `Quality lowered to ${q} (${why}).`); } });
    this.renderer = renderer;
    if (this._active === false) this.renderer.setActive(false);
    this._status('loading', 'DIAG: initializing WebGL renderer');
    const THREE = await this.renderer.init();
    this._status('loading', 'DIAG: WebGL ready; loading model');
    const asset = await loadAvatar({ THREE, url: found.url, onProgress: e => { if (e.total) this._status('loading', `Loading ${found.name} ${Math.round(e.loaded / e.total * 100)}%`); } });
    this._status('loading', 'DIAG: model parsed; preparing avatar');
    this.found = found; this.asset = asset;
    this.expr = new ExpressionController({ vrm: asset.vrm, morphMeshes: asset.morphMeshes });
    this.anim = new AnimationController({ THREE, root: asset.scene, vrm: asset.vrm, animations: asset.animations, expressions: this.expr, reducedMotion: this._reduced(),
      armDown: this.settings.armDown, lowerArmsForGlb: this.settings.lowerArmsForGlb, elbow: this.settings.elbow });
    this.lip = new LipSyncController({ audioManager: this.am, expressions: this.expr });
    this.renderer.setModel(asset.scene, asset.vrm);
    this.renderer.addUpdater(dt => {
      this.sm.tick(); this.anim.update(dt); this.lip.update(dt); this.expr.update(dt);
      if (asset.vrm) asset.vrm.update(dt);       // spring bones, lookAt, expression apply
    });
    this._applyState(this.sm.state);
    const stats = computeModelStats(asset.scene), warnings = assessModel(stats, this.settings.quality);
    const caps = this.expr.capabilities();
    const missing = ['happy', 'surprised', 'blink', 'aa'].filter(n => !caps[n]);
    this._status('ready', `${asset.kind.toUpperCase()} avatar ready`, {
      model: { name: (asset.meta && asset.meta.name) || found.name, kind: asset.kind, source: found.source, license: asset.meta && asset.meta.license, expressions: caps, missing,
               lipSync: this.lip.mode, stats, warnings }
    });
    this.sm.react('HAPPY', 1800);
  }
  async loadFile(file) {
    if (!/\.(vrm|glb)$/i.test(file.name)) throw new Error('Choose a .vrm or .glb file.');
    if (file.size > 80 * 1024 * 1024) throw new Error('Model is larger than 80 MB. Compress it first (see docs).');
    await saveUserModel(file);
    try { await this.loadFrom((await discoverModel())); } catch (e) { this._fail(e); throw e; }
  }
  async removeUserModel() { await clearUserModel(); this.unload(true); await this.start(); }
  setQuality(q) { if (!QUALITY[q]) return; this.settings.quality = q; save(this.settings); this.renderer && this.renderer.setQuality(q); }
  _reduced() {
    try { const v = JSON.parse(localStorage.getItem('nova.visual') || '{}'); if (typeof v.reduced === 'boolean') return v.reduced; } catch { /* default */ }
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  _fail(e) {
    console.warn('[avatar] falling back to orb:', e);
    this.unload(false);
    this._status('fallback', `Avatar unavailable (${(e && e.message || 'error').slice(0, 80)}). Using the NOVA orb.`);
  }
  unload(resetStatus) {
    this._unbindGaze();
    if (this.anim) this.anim.dispose();
    const renderer = this.renderer;
    this.renderer = null;
    if (renderer) renderer.dispose();
    if (this.found && this.found.revoke) this.found.revoke();
    this.anim = this.expr = this.lip = this.asset = this.found = null;
    if (resetStatus) this._status('idle', 'Avatar removed.');
  }
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._unbindGaze();
    this._offs.forEach(f => f()); this._offs = [];
    this.unload(false);
    this.sm.dispose();
  }
}
