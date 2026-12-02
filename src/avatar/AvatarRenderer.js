// Three.js renderer. Three is imported lazily (never at page load). Pauses when hidden, caps FPS by quality,
// handles WebGL context loss, and disposes all GPU resources.
import { PerformanceMonitor } from './PerformanceMonitor.js';

export const QUALITY = {
  LOW:    { pixelRatio: 1,   antialias: false, fps: 30, shadows: false },
  MEDIUM: { pixelRatio: 1.5, antialias: true,  fps: 45, shadows: false },
  HIGH:   { pixelRatio: 2,   antialias: true,  fps: 60, shadows: false }
};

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
  constructor({ canvas, container, quality = defaultQuality(), onContextLost = () => {}, onFatal = () => {}, onAutoQuality = () => {} }) {
    this.canvas = canvas; this.container = container; this.qualityName = QUALITY[quality] ? quality : 'MEDIUM';
    this.onContextLost = onContextLost; this.onFatal = onFatal; this.errors = 0;
    this.perf = new PerformanceMonitor({ targetFps: QUALITY[this.qualityName].fps, quality: this.qualityName,
      onDowngrade: (q, why) => { this.setQuality(q); onAutoQuality(q, why); } });
    this.updaters = new Set();
    this.visible = true; this.running = false; this.lastDraw = 0; this.lastTick = 0; this.disposed = false;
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[this.qualityName].pixelRatio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  // Frame the upper body of whatever model was loaded.
  frame(object) {
    const THREE = this.THREE, box = new THREE.Box3().setFromObject(object);
    const size = box.getSize(new THREE.Vector3()), min = box.min;
    const height = size.y || 1.6;
    const focusY = min.y + height * 0.78;            // head/shoulders
    const visibleH = height * 0.42;                   // bust shot
    const dist = (visibleH / 2) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.camera.position.set(0, focusY, dist * Math.max(1, 1 / Math.min(1.2, this.camera.aspect + 0.35)));
    this.camera.lookAt(0, focusY - height * 0.03, 0);
    this.focusY = focusY; this.height = height;
  }
  add(object) { this.scene.add(object); }
  addUpdater(fn) { this.updaters.add(fn); return () => this.updaters.delete(fn); }
  start() { if (this.running || this.disposed) return; this.running = true; this.clock.getDelta(); this._loop(performance.now()); }
  stop() { this.running = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  _sync() {
    const should = this.visible && document.visibilityState === 'visible';
    if (should && !this.running && this.model) this.start(); else if (!should && this.running) this.stop();
  }
  _loop = now => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this._loop);
    const minDt = 1000 / QUALITY[this.qualityName].fps;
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
  setModel(object) { this.model = object; this.scene.add(object); this.frame(object); this._sync(); }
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
