// Facial expressions. Uses VRM expressionManager when available, otherwise GLB morph targets (ARKit/VRoid-style names).
// Base emotion is smoothed; blink and mouth (lip sync) are per-frame overlays so they never fight the emotion.
const GLB_ALIASES = {
  happy: ['happy', 'joy', 'smile', 'mouthSmile', 'Fcl_ALL_Joy'],
  sad: ['sad', 'sorrow', 'mouthFrown', 'Fcl_ALL_Sorrow'],
  relaxed: ['relaxed', 'fun', 'Fcl_ALL_Fun'],
  surprised: ['surprised', 'Surprised', 'surprise', 'Fcl_ALL_Surprised', 'jawOpen'],
  angry: ['angry', 'Fcl_ALL_Angry'],
  blink: ['blink', 'Blink', 'eyeBlink', 'Fcl_EYE_Close', 'eyeBlinkLeft'],
  aa: ['aa', 'A', 'viseme_aa', 'Fcl_MTH_A', 'jawOpen'],
  ih: ['ih', 'I', 'viseme_I', 'Fcl_MTH_I'],
  ou: ['ou', 'U', 'viseme_U', 'Fcl_MTH_U', 'mouthPucker'],
  ee: ['ee', 'E', 'viseme_E', 'Fcl_MTH_E'],
  oh: ['oh', 'O', 'viseme_O', 'Fcl_MTH_O']
};
// VRM 0.x preset/custom names exposed by NOVA's actual model.
const VRM_ALIASES = {
  happy: ['happy', 'joy'],
  sad: ['sad', 'sorrow'],
  relaxed: ['relaxed', 'fun'],
  surprised: ['surprised', 'Surprised', 'surprise'],
  angry: ['angry'],
  blink: ['blink', 'blink_l', 'blink_r'],
  aa: ['aa', 'a'],
  ih: ['ih', 'i'],
  ou: ['ou', 'u'],
  ee: ['ee', 'e'],
  oh: ['oh', 'o']
};
const EMOTIONS = ['happy', 'sad', 'relaxed', 'surprised', 'angry'];

export class ExpressionController {
  constructor({ vrm = null, morphMeshes = [] } = {}) {
    this.vrm = vrm;
    this.morphMeshes = morphMeshes;   // meshes that have morphTargetDictionary (GLB path)
    this.current = {}; this.target = {}; this.overlay = {}; this.zero = new Set();
    this.speed = 7;                   // smoothing rate (1/s)
  }
  // Which logical expressions this model can actually show (used for honest status text).
  _vrmName(name) {
    const manager = this.vrm && this.vrm.expressionManager;
    if (!manager) return null;
    const aliases = VRM_ALIASES[name] || [name];
    return aliases.find(alias => !!manager.getExpression(alias)) || null;
  }
  supports(name) {
    if (this.vrm && this.vrm.expressionManager) return !!this._vrmName(name);
    return this._morphTargets(name).length > 0;
  }
  capabilities() {
    return Object.fromEntries(Object.keys(GLB_ALIASES).map(n => [n, this.supports(n)]));
  }
  setTargets(map) { this.target = { ...map }; }
  setOverlay(name, v) { this.overlay[name] = v; }
  // Removing an overlay also writes 0 once: a VRM expression keeps its last weight, so without this a mouth that was open
  // when speech ended would stay open.
  clearOverlay(names) { for (const n of names) if (n in this.overlay) { delete this.overlay[n]; this.zero.add(n); } }
  emotionLoad() { let m = 0; for (const n of EMOTIONS) if (n !== 'relaxed') m = Math.max(m, this.current[n] || 0); return m; }

  update(dt) {
    const k = 1 - Math.exp(-dt * this.speed);
    for (const n of EMOTIONS) {
      const t = this.target[n] || 0, c = this.current[n] || 0;
      this.current[n] = Math.abs(t - c) < 0.002 ? t : c + (t - c) * k;
    }
    const values = { ...this.current, ...this.overlay };
    for (const [name, v] of Object.entries(values)) this._apply(name, Math.max(0, Math.min(1, v)));
    for (const n of this.zero) if (!(n in values)) this._apply(n, 0);
    this.zero.clear();
  }
  _apply(name, v) {
    if (this.vrm && this.vrm.expressionManager) {
      const actualName = this._vrmName(name);
      if (actualName) this.vrm.expressionManager.setValue(actualName, v);
      return;
    }
    for (const [mesh, idx] of this._morphTargets(name)) mesh.morphTargetInfluences[idx] = v;
  }
  _morphTargets(name) {
    const out = [], aliases = GLB_ALIASES[name] || [name];
    for (const mesh of this.morphMeshes) {
      const dict = mesh.morphTargetDictionary || {};
      const hit = aliases.find(a => a in dict);
      if (hit !== undefined) out.push([mesh, dict[hit]]);
    }
    return out;
  }
  reset() { this.target = {}; this.overlay = {}; this.zero.clear(); }
}
