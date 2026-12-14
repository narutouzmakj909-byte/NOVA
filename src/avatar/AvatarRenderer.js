import { computeFraming, landmarksFromBones, fadeBand } from './framing.js';
// Three.js renderer. Three is imported lazily (never at page load). Pauses when hidden, caps FPS by quality,
// handles WebGL context loss, and disposes all GPU resources.
import { PerformanceMonitor } from './PerformanceMonitor.js';

// pixelRatio is a ceiling, maxPixels a per-frame budget: the render resolution adapts to the screen so big phones never
// render native-resolution frames, while small screens keep a sharp image. Never 4K on low-memory devices.
export const QUALITY = {
  LOW:    { pixelRatio: 1.25, maxPixels: 1.0e6, antialias: false, fps: 30, shadows: false },
  MEDIUM: { pixelRatio: 1.75, maxPixels: 2.0e6, antialias: true,  fps: 45, shadows: false },
  HIGH:   { pixelRatio: 2,    maxPixels: 3.6e6, antialias: true,  fps: 60, shadows: false }
};
export const IDLE_FPS = 24;   // resting avatar (breathing, blinking) does not need the full frame rate

// Pure (unit-tested): CSS size + device pixel ratio + quality tier -> renderer pixel ratio.
export function computePixelRatio({ dpr = 1, width, height, quality }) {
  const q = QUALITY[quality] || QUALITY.MEDIUM, area = Math.max(1, (width || 1) * (height || 1));
  return Math.max(0.75, Math.min(dpr || 1, q.pixelRatio, Math.sqrt(q.maxPixels / area)));
}

export function detectWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

export function defaultQuality() {
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent) || (matchMedia && matchMedia('(pointer:coarse)').matches);
  if (!mobile) return 'HIGH';
  const mem = navigator.deviceMemory || 4;
  return mem <= 4 ? 'LOW' : 'MEDIUM';
}

export class AvatarRenderer {
  constructor({ canvas, container, quality = defaultQuality(), onContextLost = () => {}, onFatal = () => {}, onAutoQuality = () => {}, getInsets = null }) {
    this.canvas = canvas; this.container = container; this.qualityName = QUALITY[quality] ? quality : 'MEDIUM';
    this.getInsets = getInsets; this.active = true; this.onContextLost = onContextLost; this.onFatal = onFatal; this.errors = 0;
    this.perf = new PerformanceMonitor({ targetFps: QUALITY[this.qualityName].fps, quality: this.qualityName,
      onDowngrade: (q, why) => { this.setQuality(q); onAutoQuality(q, why); } });
    this.updaters = new Set();
    this.idle = false; this.visible = true; this.running = false; this.lastDraw = 0; this.lastTick = 0; this.disposed = false;
  }
  async init() {
    if (!detectWebGL()) throw new Error('WebGL is not available');
    const THREE = this.THREE = await import('three');
    const q = QUALITY[this.qualityName];
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: q.antialias, powerPreference: 'default' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.05, 50);
    this.camera.position.set(0, 1.35, 2.6);
    this.camera.lookAt(0, 1.3, 0);
    this.scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1a2540, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(0.8, 1.8, 2); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x33d6ff, 1.4); rim.position.set(-1.6, 1.4, -1.2); this.scene.add(rim);

    this.canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.stop(); this.onContextLost(); });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.container);
    this.io = new IntersectionObserver(es => { this.visible = es.some(e => e.isIntersecting); this._sync(); });
    this.io.observe(this.canvas);
    this._vis = () => this._sync(); document.addEventListener('visibilitychange', this._vis);
    this.resize();
    this.clock = new THREE.Clock();
    return THREE;
  }
  setQuality(name) {
    if (!QUALITY[name]) return;
    this.qualityName = name; this.perf.setQuality(name, QUALITY[name].fps); this.resize();
  }
  resize() {
    if (!this.renderer) return;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(computePixelRatio({ dpr: window.devicePixelRatio, width: w, height: h, quality: this.qualityName }));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this._applyFraming();
  }
  // Frame head -> upper chest with both shoulders visible (see framing.js). `vrm` gives bone landmarks.
  frame(object, vrm) {
    const THREE = this.THREE, box = new THREE.Box3().setFromObject(object);
    const h = vrm && vrm.humanoid, bone = n => { try { const b = h && h.getRawBoneNode(n); if (!b) return null; object.updateMatrixWorld(true); return b.getWorldPosition(new THREE.Vector3()); } catch { return null; } };
    const chest = bone('chest') || bone('upperChest') || bone('spine'), arm = bone('leftUpperArm') || bone('rightUpperArm');
    const height = box.max.y - box.min.y || 1.6;
    this.landmarks = landmarksFromBones({ boxTopY: box.max.y, chestY: chest ? chest.y : box.min.y + height * 0.67, upperArmX: arm ? arm.x : 0.11 });
    this.height = height; this._applyFraming();
  }
  setIdle(on) { this.idle = !!on; }
  get targetFps() { const f = QUALITY[this.qualityName].fps; return this.idle ? Math.min(f, IDLE_FPS) : f; }
  setActive(on) { this.active = !!on; this._sync(); }
  _applyFraming() {
    if (!this.landmarks || !this.camera) return;
    let it = 0, ib = 0;
    try { const H = this.container.clientHeight, ins = this.getInsets && this.getInsets(); if (ins && H) { it = Math.min(0.3, Math.max(0, ins.top / H)); ib = Math.min(0.4, Math.max(0, ins.bottom / H)); } } catch { /* no insets */ }
    const f = computeFraming({ ...this.landmarks, fov: this.camera.fov, aspect: this.camera.aspect, insetTop: it, insetBottom: ib });
    this.camera.position.set(0, f.centerY, f.distance); this.camera.lookAt(0, f.centerY, 0);
    this.focusY = f.centerY; this.framing = f;
    try { const fb = fadeBand(f, this.landmarks.bottom), st = this.container && this.container.style;   // hide everything below the chest
      if (st) { st.setProperty('--fade-a', (fb.start * 100).toFixed(1) + '%'); st.setProperty('--fade-b', (fb.end * 100).toFixed(1) + '%'); } } catch { /* no DOM */ }
  }
  add(object) { this.scene.add(object); }
  clearUpdaters() { this.updaters.clear(); }
  addUpdater(fn) { this.updaters.add(fn); return () => this.updaters.delete(fn); }
  start() { if (this.running || this.disposed) return; this.running = true; this.clock.getDelta(); this._loop(performance.now()); }
  stop() { this.running = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  _sync() {
    const should = this.visible && this.active && document.visibilityState === 'visible';
    if (should && !this.running && this.model) this.start(); else if (!should && this.running) this.stop();
  }
  _loop = now => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this._loop);
    const minDt = 1000 / this.targetFps;
    if (now - this.lastDraw < minDt - 2) return;      // FPS cap keeps mid-range phones cool
    this.lastDraw = now;
    const raw = this.clock.getDelta(); this.perf.sample(raw);
    const dt = Math.min(raw, 0.05);
    try {
      for (const fn of this.updaters) fn(dt);
      this.renderer.render(this.scene, this.camera);
      this.errors = 0;
    } catch (e) {                                   // a broken model/shader must never take the chat down
      console.warn('[avatar] frame error', e);
      if (++this.errors >= 5) { this.stop(); this.onFatal(e); }
    }
  };
  setModel(object, vrm) { this.model = object; this.scene.add(object); this.frame(object, vrm); this._sync(); }
  removeModel() {
    if (!this.model) return;
    this.scene.remove(this.model); disposeObject(this.model); this.model = null; this.stop();
  }
  dispose() {
    this.disposed = true; this.stop();
    this.ro && this.ro.disconnect(); this.io && this.io.disconnect();
    document.removeEventListener('visibilitychange', this._vis);
    this.removeModel(); this.updaters.clear();
    if (this.renderer) { this.renderer.dispose(); try { this.renderer.forceContextLoss(); } catch { /* already lost */ } }
  }
}

export function disposeObject(root) {
  root.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
      m.dispose && m.dispose();
    }
  });
}
