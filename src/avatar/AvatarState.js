// Avatar state machine. States are driven by real app events (legacy NOVA states + agent results), never randomly.
export const AvatarStates = Object.freeze({
  IDLE: 'IDLE', LISTENING: 'LISTENING', THINKING: 'THINKING', SEARCHING: 'SEARCHING',
  SPEAKING: 'SPEAKING', HAPPY: 'HAPPY', SURPRISED: 'SURPRISED', CONFUSED: 'CONFUSED', ERROR: 'ERROR',
  // emotional reactions (src/persona): short-lived, shown on top of the real state
  EXCITED: 'EXCITED', PLAYFUL: 'PLAYFUL', CARING: 'CARING', SAD: 'SAD', WORRIED: 'WORRIED'
});

// Existing NOVA core states -> avatar states
export const fromLegacy = Object.freeze({
  idle: 'IDLE', listening: 'LISTENING', thinking: 'THINKING',
  searching: 'SEARCHING', speaking: 'SPEAKING', error: 'ERROR'
});

// expr: VRM preset expression targets (0..1). pose: procedural body language.
// VRM has no "confused" preset, so CONFUSED is a composite of sad + surprised.
export const StateProfiles = Object.freeze({
  IDLE:      { expr: { relaxed: 0.12 },                 pose: { tilt: 0,     pitch: 0,     yaw: 0,    breath: 1,   gazeWander: 1 } },
  LISTENING: { expr: { happy: 0.12 },                   pose: { tilt: 0.07,  pitch: 0.03,  yaw: 0,    breath: 1,   gazeWander: 0.3, lean: 0.03 } },
  THINKING:  { expr: { relaxed: 0.2, sad: 0.08 },       pose: { tilt: -0.1,  pitch: -0.06, yaw: 0.14, breath: 0.8, gazeWander: 0,   gazeUp: 0.5 } },
  SEARCHING: { expr: { surprised: 0.1, relaxed: 0.1 },  pose: { tilt: 0.04,  pitch: 0.02,  yaw: 0,    breath: 1.2, gazeWander: 2.2, scan: 1 } },
  SPEAKING:  { expr: { happy: 0.18 },                   pose: { tilt: 0,     pitch: 0,     yaw: 0,    breath: 1.1, gazeWander: 0.6, talk: 1 } },
  HAPPY:     { expr: { happy: 0.85 },                   pose: { tilt: 0.05,  pitch: -0.02, yaw: 0,    breath: 1.2, gazeWander: 0.8 } },
  SURPRISED: { expr: { surprised: 0.8 },                pose: { tilt: 0,     pitch: -0.08, yaw: 0,    breath: 1.6, gazeWander: 0 } },
  CONFUSED:  { expr: { sad: 0.25, surprised: 0.15 },    pose: { tilt: -0.14, pitch: 0.02,  yaw: -0.1, breath: 1,   gazeWander: 0.5 } },
  ERROR:     { expr: { sad: 0.3, relaxed: 0.2 },        pose: { tilt: -0.05, pitch: 0.06,  yaw: 0,    breath: 0.8, gazeWander: 0.2 } },
  // VRM has no blush/pout presets, so these are composites of the five real ones (happy, sad, relaxed, surprised, angry).
  EXCITED:   { expr: { happy: 0.9, surprised: 0.15 },   pose: { tilt: 0.06,  pitch: -0.04, yaw: 0,    breath: 1.5, gazeWander: 0.6, talk: 1 } },
  PLAYFUL:   { expr: { happy: 0.55, relaxed: 0.25 },    pose: { tilt: 0.14,  pitch: -0.02, yaw: 0.08, breath: 1.1, gazeWander: 0.9, talk: 1 } },
  CARING:    { expr: { happy: 0.22, relaxed: 0.4 },     pose: { tilt: 0.08,  pitch: 0.04,  yaw: 0,    breath: 0.9, gazeWander: 0.4, lean: 0.04, talk: 1 } },
  SAD:       { expr: { sad: 0.6, relaxed: 0.1 },        pose: { tilt: -0.08, pitch: 0.09,  yaw: 0,    breath: 0.8, gazeWander: 0.2 } },
  WORRIED:   { expr: { sad: 0.3, surprised: 0.14 },     pose: { tilt: -0.1,  pitch: 0.02,  yaw: -0.04, breath: 1.2, gazeWander: 0.5 } }
});

const TRANSIENT = new Set(['HAPPY', 'SURPRISED', 'CONFUSED', 'EXCITED', 'PLAYFUL', 'CARING', 'SAD', 'WORRIED']);

export class AvatarStateMachine {
  constructor({ now = () => Date.now() } = {}) {
    this.base = 'IDLE';       // the real, sustained application state
    this.transient = null;    // short-lived emotional overlay
    this.until = 0;
    this.listeners = new Set();
    this.now = now;
  }
  get state() { return this.transient && this.now() < this.until ? this.transient : this.base; }
  // Sustained state (from application events). Clears any emotion overlay except when it is still fresh and base is IDLE.
  set(state) {
    if (!AvatarStates[state]) return;
    if (TRANSIENT.has(state)) return this.react(state);
    this.base = state;
    if (state !== 'IDLE') this.transient = null;
    this._emit();
  }
  // Timed emotion (task completed, unexpected input, ...). Returns to the base state afterwards.
  react(state, ms = 2600) {
    if (!TRANSIENT.has(state)) return this.set(state);
    this.transient = state; this.until = this.now() + ms;
    this._emit();
    this._timer && clearTimeout(this._timer);
    this._timer = setTimeout(() => this.tick(), ms + 20);
    if (this._timer && this._timer.unref) this._timer.unref();
  }
  // Ends an emotional reaction early (speech stopped or finished). Real application states are never touched.
  calm() { if (this.transient) { this.transient = null; this._emit(); } }
  tick() {
    if (this.transient && this.now() >= this.until) { this.transient = null; this._emit(); }
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { const s = this.state; for (const fn of this.listeners) { try { fn(s); } catch { /* listener errors never break state */ } } }
  dispose() { this._timer && clearTimeout(this._timer); this.listeners.clear(); }
}
