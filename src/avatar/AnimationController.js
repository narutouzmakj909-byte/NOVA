// Procedural animation: breathing, idle sway, blinking, eye/head tracking, state body language, greeting wave.
// Works on VRM normalized humanoid bones, or on a GLB skeleton found by bone-name heuristics.
// If a GLB ships its own idle clip it is played via AnimationMixer and our motion is layered additively on top.
export const AvatarConfig = {
  // Arms down from T-pose (radians about Z). Tune per model if the arms look off.
  // ~π/2 (1.5708) is fully down; 1.5 leaves a natural ~4° so the arms aren't locked.
  armDown: 1.35,
  // Lower arms for plain GLB skeletons too (not just VRM), so they don't sit in T-pose.
  lowerArmsForGlb: true
};

const BONE_ALIASES = {
  head: ['head', 'Head', 'mixamorigHead', 'J_Bip_C_Head'],
  neck: ['neck', 'Neck', 'mixamorigNeck', 'J_Bip_C_Neck'],
  spine: ['spine', 'Spine', 'mixamorigSpine', 'J_Bip_C_Spine'],
  chest: ['chest', 'Chest', 'mixamorigSpine2', 'J_Bip_C_Chest', 'UpperChest'],
  leftEye: ['leftEye', 'LeftEye', 'eye_L', 'J_Adj_L_FaceEye'],
  rightEye: ['rightEye', 'RightEye', 'eye_R', 'J_Adj_R_FaceEye'],
  leftUpperArm: ['leftUpperArm', 'LeftArm', 'mixamorigLeftArm', 'J_Bip_L_UpperArm'],
  rightUpperArm: ['rightUpperArm', 'RightArm', 'mixamorigRightArm', 'J_Bip_R_UpperArm'],
  rightLowerArm: ['rightLowerArm', 'RightForeArm', 'mixamorigRightForeArm', 'J_Bip_R_LowerArm'],
  leftLowerArm: ['leftLowerArm', 'LeftForeArm', 'mixamorigLeftForeArm', 'J_Bip_L_LowerArm']
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class AnimationController {
  constructor({ THREE, root, vrm = null, camera = null, animations = [], expressions, reducedMotion = false,
                armDown = AvatarConfig.armDown,
                lowerArmsForGlb = AvatarConfig.lowerArmsForGlb,
                elbow = 0.14 }) {
    this.THREE = THREE; this.root = root; this.vrm = vrm; this.camera = camera; this.expr = expressions;
    this._lookWorld = camera && THREE.Vector3 ? new THREE.Vector3() : null;
    this.reduced = reducedMotion;
    this.armDown = armDown; this.lowerArmsForGlb = lowerArmsForGlb; this.elbow = elbow;
    this.t = 0;
    this.pose = { tilt: 0, pitch: 0, yaw: 0, breath: 1, gazeWander: 1, lean: 0, gazeUp: 0, scan: 0, talk: 0 };
    this.poseTarget = { ...this.pose };
    this.gaze = { x: 0, y: 0 };            // -1..1 requested gaze (pointer / wander)
    this.gazeSmooth = { x: 0, y: 0 };
    this.nextSaccade = 1; this.saccade = { x: 0, y: 0 };
    this.blinkAt = 2 + Math.random() * 3; this.blinkT = -1;
    this.greetT = -1;
    this.bones = {}; this.base = {};
    this.mixer = null;
    this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this._findBones();
    if (!vrm && animations.length) this._setupClips(animations);
    if (vrm && vrm.lookAt) { this.lookTarget = new THREE.Object3D(); root.add(this.lookTarget); vrm.lookAt.target = this.lookTarget; }
  }
  _findBones() {
    for (const [name, aliases] of Object.entries(BONE_ALIASES)) {
      let node = null;
      if (this.vrm && this.vrm.humanoid) node = this.vrm.humanoid.getNormalizedBoneNode(name);
      if (!node) for (const a of aliases) { node = this.root.getObjectByName(a); if (node) break; }
      if (node) { this.bones[name] = node; this.base[name] = node.quaternion.clone(); }
    }
  }
  _setupClips(clips) {
    const idle = clips.find(c => /idle|stand|breath/i.test(c.name)) || clips[0];
    if (!idle) return;
    this.mixer = new this.THREE.AnimationMixer(this.root);
    this.mixer.clipAction(idle).play();
  }
  get hasHead() { return !!this.bones.head; }
  setPose(p) { this.poseTarget = { tilt: 0, pitch: 0, yaw: 0, breath: 1, gazeWander: 1, lean: 0, gazeUp: 0, scan: 0, talk: 0, ...p }; }
  setGaze(x, y) { this.gaze.x = clamp(x, -1, 1); this.gaze.y = clamp(y, -1, 1); }
  greet() { this.greetT = 0; }
  setArmConfig(cfg = {}) {
    if (typeof cfg.armDown === 'number') this.armDown = cfg.armDown;
    if (typeof cfg.lowerArmsForGlb === 'boolean') this.lowerArmsForGlb = cfg.lowerArmsForGlb;
    if (typeof cfg.elbow === 'number') this.elbow = cfg.elbow;
  }
  _syncLookTarget() {
    if (!this.lookTarget || !this.camera || !this._lookWorld || !this.camera.getWorldPosition) return;
    // VRM lookAt uses a target in avatar-local coordinates. Track the actual
    // render camera so the eye direction stays centered on the viewer even
    // while the head has small idle/emotion movements.
    this.root.updateWorldMatrix && this.root.updateWorldMatrix(true, false);
    this.camera.getWorldPosition(this._lookWorld);
    if (this.root.worldToLocal) this.root.worldToLocal(this._lookWorld);
    this.lookTarget.position.copy(this._lookWorld);
  }
  _offset(name, x, y, z) {
    const b = this.bones[name]; if (!b) return;
    this._q.setFromEuler(this._e.set(x, y, z));
    if (this.mixer) b.quaternion.multiply(this._q);          // layered on the clip
    else b.quaternion.copy(this.base[name]).multiply(this._q); // procedural from rest pose
  }

  update(dt) {
    const T = this.THREE, m = this.reduced ? 0.25 : 1;
    this.t += dt;
    if (this.mixer) this.mixer.update(dt);

    // ease pose toward the state's body language
    const k = 1 - Math.exp(-dt * 4);
    for (const key of Object.keys(this.pose)) this.pose[key] += ((this.poseTarget[key] ?? 0) - this.pose[key]) * k;
    const p = this.pose, t = this.t;

    // Keep the eyes focused directly on the viewer.
    const ks = 1 - Math.exp(-dt * 7);
    this.gazeSmooth.x += (0 - this.gazeSmooth.x) * ks;
    this.gazeSmooth.y += (0 - this.gazeSmooth.y) * ks;

    if (this.lookTarget && this.camera) {
      this._syncLookTarget();
    } else if (this.lookTarget) {
      this.lookTarget.position.set(0, 1.4, 2);
    } else {
      this._offset('leftEye', 0, 0, 0);
      this._offset('rightEye', 0, 0, 0);
    }

    // breathing + sway
    const breath = Math.sin(t * 1.9) * 0.012 * p.breath * m;
    this._offset('spine', breath + p.lean * m, Math.sin(t * 0.5) * 0.012 * m, 0);
    this._offset('chest', breath * 1.3, 0, 0);

    // head: state pose + partial gaze follow + micro motion + talk nods
    const talkNod = p.talk ? Math.sin(t * 5.2) * 0.025 * m * (this.expr && this.expr.overlay.aa > 0.05 ? 1 : 0.3) : 0;
    const hx = p.pitch + this.gazeSmooth.y * -0.12 + Math.sin(t * 0.8) * 0.012 * m + talkNod;
    const hy = p.yaw + this.gazeSmooth.x * 0.22 + Math.sin(t * 0.45) * 0.02 * m;
    const hz = p.tilt + Math.sin(t * 0.6) * 0.01 * m;
    this._offset('head', hx, hy, hz);
    this._offset('neck', hx * 0.3, hy * 0.3, hz * 0.3);

    // arms: lowered from T-pose; greeting wave temporarily raises the right arm
    if (this.vrm || this.lowerArmsForGlb) {
      const down = this.armDown;
      let rUp = down, rFore = 0;
      if (this.greetT >= 0) {
        this.greetT += dt;
        const g = this.greetT, ramp = clamp(Math.min(g / 0.4, (2.6 - g) / 0.4), 0, 1);
        rUp = down + (-1.25 - down) * ramp;          // raise
        rFore = Math.sin(g * 9) * 0.45 * ramp;       // wave
        if (g > 2.6) this.greetT = -1;
      }
      this._offset('leftUpperArm', 0, 0, down);
      this._offset('rightUpperArm', 0, 0, -rUp);
      // Relaxed elbow bend so the arms don't hang as rigid rods.
      const elbow = this.elbow;
      this._offset('rightLowerArm', 0, 0, rFore || elbow);
      this._offset('leftLowerArm', 0, 0, -elbow);
    }

    // blinking (overlay, so it composes with emotions and lip sync)
    this.blinkAt -= dt;
    if (this.blinkT < 0 && this.blinkAt <= 0) this.blinkT = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const d = 0.16, v = this.blinkT < d / 2 ? this.blinkT / (d / 2) : 1 - (this.blinkT - d / 2) / (d / 2);
      const blink = clamp(v, 0, 1);
      this.expr.setOverlay('blink', blink);
      this.expr.setOverlay('blinkLeft', blink);
      this.expr.setOverlay('blinkRight', blink);
      if (this.blinkT >= d) { this.blinkT = -1; this.blinkAt = 2 + Math.random() * 4; this.expr.setOverlay('blink', 0);
        this.expr.setOverlay('blinkLeft', 0);
        this.expr.setOverlay('blinkRight', 0); }
    }
  }
  dispose() { if (this.mixer) this.mixer.stopAllAction(); this.mixer = null; }
}
