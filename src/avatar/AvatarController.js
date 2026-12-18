// Glue: owns renderer + expression + animation + lip sync + state machine, connects them to real app events.
// Never throws into the app: any failure shows a clean avatar-unavailable state (voice and chat keep working).
import { AvatarStateMachine, StateProfiles, fromLegacy } from './AvatarState.js';
import { EMOTION_AVATAR_STATE } from '../persona/emotions.js';
import { AvatarRenderer, defaultQuality, QUALITY, detectWebGL } from './AvatarRenderer.js';
import { ExpressionController } from './ExpressionController.js';
import { AnimationController } from './AnimationController.js';
import { LipSyncController } from './LipSyncController.js';
import { computeModelStats, assessModel } from './ModelStats.js';
import { discoverModel, loadAvatar, saveUserModel, clearUserModel, freeImageBitmapsAfterUpload } from './AvatarLoader.js';
import { AVATARS, getAvatar, isAvatarId, otherAvatar, loadSelectedId, saveSelectedId } from './AvatarRegistry.js';
import { disposeObject } from './AvatarRenderer.js';

const KEY = 'nova.avatar';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage full */ } };

export class AvatarController {
  constructor({ stage, canvas, layer = null, getInsets = null, audioManager, events = window }) {
    this.stage = stage; this.canvas = canvas; this.layer = layer; this.getInsets = getInsets; this.am = audioManager; this.events = events;
    this.sm = new AvatarStateMachine();
    this.settings = { quality: defaultQuality(), ...load() };
    this.status = { phase: 'idle', message: 'No avatar model loaded.', model: null };
    this.listeners = new Set();
    this._offs = [];
    this._gazeOff = [];
    this._disposed = false;
    this._loadToken = 0;                       // invalidates in-flight loads when the user switches again
    this.selectedId = loadSelectedId();        // restored from device storage; defaults to Avatar A
  }
  // Pause rendering when the voice view is not on screen (chat/settings pages cover it).
  setActive(on) { this._active = !!on; if (this.renderer) this.renderer.setActive(on); }
  onStatus(fn) { this.listeners.add(fn); fn(this.status); return () => this.listeners.delete(fn); }
  _status(phase, message, extra = {}) {
    this.status = { ...this.status, phase, message, ...extra };
    this.stage.classList.toggle('avatar-on', phase === 'ready');
    try { const b = this.stage.ownerDocument && this.stage.ownerDocument.body; if (b) b.classList.toggle('avatar-live', phase === 'ready'); } catch { /* no DOM */ }
    this.canvas.hidden = phase !== 'ready';
    this._showUnavailable(phase, message);
    for (const fn of this.listeners) { try { fn(this.status); } catch { /* ui error */ } }
    this.events.dispatchEvent(new CustomEvent('nova:avatar-status', { detail: this.status }));
  }

  // Lightweight avatar-unavailable state: static DOM, no canvas, no animation loop.
  _showUnavailable(phase, message) {
    try {
      const q = s => this.stage.querySelector && this.stage.querySelector(s);
      const box = q('#avatarOff'); if (!box) return;
      const off = phase === 'fallback' || phase === 'no-model';
      box.hidden = !off;
      const msg = q('#avatarOffMsg'); if (msg && off) msg.textContent = message;
      const retry = q('#avatarRetry');
      if (retry && !retry._bound) { retry._bound = true; retry.addEventListener('click', () => { if (!this._disposed) this.start(); }); }
    } catch { /* no DOM */ }
  }

  // Wire application events once. Safe to call before a model exists.
  bind() {
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); this._offs.push(() => target.removeEventListener(type, fn, opts)); };
    on(this.events, 'nova:state', e => this.sm.set(fromLegacy[e.detail.state] || 'IDLE'));
    on(this.events, 'nova:audio', e => {
      if (!e.detail) return;
      this._audio = e.detail.analyser ? { analyser: e.detail.analyser, sampleRate: e.detail.sampleRate } : null;   // remembered so a model switch mid-speech keeps talking
      if (!this.lip) return;
      if (e.detail.analyser) this.lip.attachAnalyser(e.detail.analyser, e.detail.sampleRate);
      else if (e.detail.audio) this.lip.attach(e.detail.audio);
    });
    on(this.events, 'nova:audio-ended', () => { this._audio = null; if (this.lip) this.lip.stop(); });
    // Emotion from what NOVA says (voice engine per spoken segment, Live transcript, typed replies). Weak or unknown emotions are ignored.
    on(this.events, 'nova:emotion', e => {
      const d = (e && e.detail) || {};
      if (d.emotion === 'neutral') return this.sm.calm();
      const state = EMOTION_AVATAR_STATE[d.emotion];
      if (state && (d.intensity == null || d.intensity >= 0.35)) this.sm.react(state, Math.max(800, Math.min(8000, Number(d.ms) || 2400)));
    });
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
    if (this.renderer) this.renderer.setIdle(s === 'IDLE');      // resting pose renders at a lower frame rate
  }
  greet() { if (this.anim) { this.anim.greet(); this.sm.react('HAPPY', 2800); } }
  // Keep the eye gaze camera-centered. Pointer/touch tracking is intentionally
  // disabled so the eyeballs do not wander left/right when the user moves a finger.
  _bindGaze() {
    this._unbindGaze();
    if (this.anim && this.anim.setGaze) this.anim.setGaze(0, 0);
  }
  // Remove all gaze listeners from the current canvas (called on reload/unload/dispose).
  _unbindGaze() {
    if (this._gazeOff) { this._gazeOff.forEach(f => f()); this._gazeOff = []; }
  }

  // Initial load: the saved avatar, else the other one. The saved choice is never overwritten by a fallback.
  async start() {
    this.bind();
    if (!detectWebGL()) return this._status('fallback', '3D is not supported on this device.');
    this._status('loading', 'Looking for an avatar model…');
    const first = getAvatar(this.selectedId), second = otherAvatar(first.id);
    for (const def of [first, second]) {
      let found = null;
      try { found = await discoverModel(def, { lite: this.settings.quality === 'LOW' }); } catch { /* treated as missing */ }
      if (!found) continue;
      try { await this.loadFrom(found, def); if (def !== first) this._status(this.status.phase, `${first.label} is not installed. Showing ${def.label}.`, { alternative: null }); return; }
      catch (e) { if (e && e.code === 'stale') return; this._fail(e, def); }
    }
    if (this.status.phase !== 'fallback') this._status('no-model', 'No avatar model found. Add a .vrm or .glb (see Avatar settings).');
  }

  // Switch avatars at runtime (no restart). Resolves { ok, id, error?, alternative? } and never throws.
  // The currently shown avatar is kept untouched when the requested one is missing.
  async selectAvatar(id) {
    if (this._disposed || !isAvatarId(id)) return { ok: false, id, error: 'Unknown avatar.' };
    const def = getAvatar(id), alt = otherAvatar(id);
    if (id === this.selectedId && this.status.phase === 'ready' && this.found && this.found.avatarId === id) return { ok: true, id, unchanged: true };
    let found = null;
    try { found = await discoverModel(def, { lite: this.settings.quality === 'LOW' }); } catch { /* treated as missing */ }
    if (!found) {
      const error = `${def.label} is not installed on this device.`;
      this._status(this.status.phase === 'ready' ? 'ready' : 'fallback', this.status.phase === 'ready' ? this.status.message : error, { error, alternative: alt.id });
      return { ok: false, id, error, alternative: alt.id };
    }
    try {
      await this.loadFrom(found, def);
      this.selectedId = id; saveSelectedId(id);
      return { ok: true, id };
    } catch (e) {
      if (e && e.code === 'stale') return { ok: false, id, error: 'Superseded by a newer selection.' };
      this._fail(e, def);
      return { ok: false, id, error: this.status.message, alternative: alt.id };
    }
  }

  // Loads one model into the (reused) renderer. Only one avatar's GPU resources exist at a time: the old model is
  // disposed (geometry, materials, textures) before the new file is parsed. Throws code 'stale' if superseded.
  async loadFrom(found, def = getAvatar(this.selectedId)) {
    const token = ++this._loadToken, stale = () => { if (token !== this._loadToken || this._disposed) { const e = new Error('superseded'); e.code = 'stale'; throw e; } };
    this._releaseModel();
    this._status('loading', `Loading ${def.label}…`, { error: null, alternative: null });
    if (!this.renderer) {
      // A canvas whose GL context was released cannot be reused: a brand-new renderer always gets a fresh one.
      const fresh = this.canvas.cloneNode(false); this.canvas.replaceWith(fresh); this.canvas = fresh; fresh.hidden = true;
      let renderer;
      renderer = new AvatarRenderer({ canvas: this.canvas, container: this.layer || this.stage, getInsets: this.getInsets, quality: this.settings.quality,
        onContextLost: () => { if (this.renderer === renderer) this._fail(new Error('GPU context lost'), def); },
        onFatal: e => { if (this.renderer === renderer) this._fail(e, def); },
        onAutoQuality: (q, why) => { this.settings.quality = q; save(this.settings); this._perfClass(); this._status(this.status.phase, `Quality lowered to ${q} (${why}).`); } });
      this.renderer = renderer;
      if (this._active === false) renderer.setActive(false);
      await renderer.init(); stale();
    }
    this._perfClass(); this._bindGaze();
    const THREE = this.renderer.THREE;
    let asset;
    try { asset = await loadAvatar({ THREE, url: found.url, onProgress: e => { if (e.total && token === this._loadToken) this._status('loading', `Loading ${def.label} ${Math.round(e.loaded / e.total * 100)}%`); } }); }
    catch (e) { if (found.revoke) found.revoke(); throw e; }
    try { stale(); } catch (e) { disposeObject(asset.scene); if (found.revoke) found.revoke(); throw e; }
    freeImageBitmapsAfterUpload(asset.scene);
    this.found = found; this.asset = asset; this.avatarId = def.id;
    this.expr = new ExpressionController({ vrm: asset.vrm, morphMeshes: asset.morphMeshes });
    this.anim = new AnimationController({ THREE, root: asset.scene, vrm: asset.vrm, camera: this.renderer.camera, animations: asset.animations, expressions: this.expr, reducedMotion: this._reduced(),
      armDown: this.settings.armDown, lowerArmsForGlb: this.settings.lowerArmsForGlb, elbow: this.settings.elbow });
    this.lip = new LipSyncController({ audioManager: this.am, expressions: this.expr });
    if (this._audio) this.lip.attachAnalyser(this._audio.analyser, this._audio.sampleRate);
    this.renderer.setModel(asset.scene, asset.vrm);
    this.renderer.addUpdater(dt => {
      this.sm.tick(); this.anim.update(dt); this.lip.update(dt); this.expr.update(dt);
      if (asset.vrm) asset.vrm.update(dt);       // spring bones, lookAt, expression apply
    });
    this._applyState(this.sm.state);
    const stats = computeModelStats(asset.scene), warnings = assessModel(stats, this.settings.quality);
    const caps = this.expr.capabilities();
    const missing = ['happy', 'surprised', 'blink', 'aa'].filter(n => !caps[n]);
    this._status('ready', `${def.label} ready`, {
      avatarId: def.id, error: null, alternative: null,
      model: { id: def.id, label: def.label, name: (asset.meta && asset.meta.name) || found.name, kind: asset.kind, source: found.source, license: asset.meta && asset.meta.license, redistribution: asset.meta ? asset.meta.redistribution : null,
               expressions: caps, missing, lipSync: this.lip.mode, stats, warnings }
    });
    this.sm.react('HAPPY', 1800);
  }
  async loadFile(file) {
    if (!/\.(vrm|glb)$/i.test(file.name)) throw new Error('Choose a .vrm or .glb file.');
    if (file.size > 80 * 1024 * 1024) throw new Error('Model is larger than 80 MB. Compress it first (see docs).');
    await saveUserModel(file);                    // a device-loaded model only ever replaces Avatar A
    const def = getAvatar('a');
    try { await this.loadFrom(await discoverModel(def), def); this.selectedId = 'a'; saveSelectedId('a'); } catch (e) { if (!(e && e.code === 'stale')) this._fail(e, def); throw e; }
  }
  async removeUserModel() { await clearUserModel(); this.unload(true); await this.start(); }
  // Decorative page animations switch off on LOW quality (phones with little memory, or after an automatic downgrade).
  _perfClass() { try { const b = this.stage.ownerDocument && this.stage.ownerDocument.body; if (b) b.classList.toggle('perf-lite', this.settings.quality === 'LOW'); } catch { /* no DOM */ } }
  setQuality(q) { if (!QUALITY[q]) return; this.settings.quality = q; save(this.settings); this._perfClass(); this.renderer && this.renderer.setQuality(q); }
  _reduced() {
    try { const v = JSON.parse(localStorage.getItem('nova.visual') || '{}'); if (typeof v.reduced === 'boolean') return v.reduced; } catch { /* default */ }
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  _fail(e, def) {
    console.warn('[avatar] unavailable:', e);
    this.unload(false);
    const d = def || getAvatar(this.selectedId), alt = otherAvatar(d.id);
    const why = e && e.code === 'invalid-model' ? `${d.label} could not be loaded (invalid or unsupported VRM file).` : `Avatar unavailable (${(e && e.message || 'error').slice(0, 80)}).`;
    this._status('fallback', why, { error: why, alternative: alt.id, model: null });
  }
  // Frees the current model only (disposes geometry/materials/textures), keeping the renderer for the next model.
  _releaseModel() {
    this._unbindGaze();
    if (this.anim) this.anim.dispose();
    if (this.renderer) { this.renderer.clearUpdaters(); this.renderer.removeModel(); }
    if (this.found && this.found.revoke) this.found.revoke();
    this.anim = this.expr = this.lip = this.asset = this.found = null;
  }
  // Full teardown including the renderer and its GL context.
  unload(resetStatus) {
    this._loadToken++;                           // cancels any in-flight load
    this._releaseModel();
    const renderer = this.renderer;
    this.renderer = null;
    if (renderer) renderer.dispose();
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
