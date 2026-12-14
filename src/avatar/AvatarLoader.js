// Loads a VRM (0.x / 1.0) or a plain GLB. Model sources, in priority order:
//   1. a model the user loaded in the app (stored in IndexedDB, survives restarts)
//   2. /assets/avatar/nova.vrm
//   3. /assets/avatar/nova.glb
// Which model belongs to which avatar is defined in AvatarRegistry.js. The device-stored user model only ever replaces Avatar A.
import { AVATARS } from './AvatarRegistry.js';
export const MODEL_PATHS = AVATARS[0].paths;
const DB_NAME = 'nova-avatar', STORE = 'model';

const idb = () => new Promise((ok, no) => {
  const q = indexedDB.open(DB_NAME, 1);
  q.onupgradeneeded = () => q.result.createObjectStore(STORE);
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
});
export async function saveUserModel(file) {
  const db = await idb();
  await new Promise((ok, no) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put({ blob: file, name: file.name, size: file.size }, 'user'); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}
export async function getUserModel() {
  try {
    const db = await idb();
    return await new Promise(ok => { const r = db.transaction(STORE).objectStore(STORE).get('user'); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); });
  } catch { return null; }
}
export async function clearUserModel() {
  const db = await idb();
  await new Promise((ok, no) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete('user'); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
}

// Returns { url, name, revoke, avatarId } or null when that avatar has no model anywhere.
export async function discoverModel(def = AVATARS[0], { lite = false } = {}) {
  const user = def.allowUserModel ? await getUserModel() : null;
  if (user && user.blob) { const url = URL.createObjectURL(user.blob); return { url, name: user.name, source: 'device', avatarId: def.id, revoke: () => URL.revokeObjectURL(url) }; }
  for (const p of (lite && def.lite ? [def.lite, ...def.paths] : def.paths)) {
    try {
      const r = await fetch(p, { method: 'HEAD', cache: 'no-cache' });
      const type = r.headers.get('content-type') || '';
      if (r.ok && !type.includes('text/html')) return { url: p, name: p.split('/').pop(), source: 'server', avatarId: def.id, revoke: () => {} };
    } catch { /* offline or missing */ }
  }
  return null;
}

export async function loadAvatar({ THREE, url, onProgress }) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  let vrmLib = null;
  try { vrmLib = await import('@pixiv/three-vrm'); loader.register(p => new vrmLib.VRMLoaderPlugin(p)); }
  catch (e) { console.warn('[avatar] three-vrm unavailable, VRM files load as plain GLB', e); }
  try { // optional compressed models
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    loader.setMeshoptDecoder(MeshoptDecoder);
  } catch { /* optional */ }

  let gltf;
  try { gltf = await loader.loadAsync(url, onProgress); }
  catch (e) { const err = new Error('Invalid or unsupported VRM/GLB file'); err.cause = e; err.code = 'invalid-model'; throw err; }
  if (!gltf || !gltf.scene) { const err = new Error('Invalid or unsupported VRM/GLB file'); err.code = 'invalid-model'; throw err; }
  const vrm = gltf.userData.vrm || null;
  let scene = gltf.scene;
  if (vrm && vrmLib) {
    vrmLib.VRMUtils.removeUnnecessaryVertices && vrmLib.VRMUtils.removeUnnecessaryVertices(gltf.scene);
    vrmLib.VRMUtils.combineSkeletons && vrmLib.VRMUtils.combineSkeletons(gltf.scene);
    vrmLib.VRMUtils.rotateVRM0 && vrmLib.VRMUtils.rotateVRM0(vrm);   // VRM 0.x faces -Z; normalise to +Z
    scene = vrm.scene;
  }
  const morphMeshes = [];
  scene.traverse(o => { o.frustumCulled = false; if (o.isMesh && o.morphTargetDictionary) morphMeshes.push(o); });
  const meta = vrm && vrm.meta ? {
    name: vrm.meta.name || vrm.meta.title || null,
    license: vrm.meta.licenseUrl || vrm.meta.licenseName || vrm.meta.otherLicenseUrl || null,
    authors: vrm.meta.authors || (vrm.meta.author ? [vrm.meta.author] : []),
    // Reported as found in the file. `null` means the file does not say: treat as NOT cleared for redistribution.
    redistribution: typeof vrm.meta.allowRedistribution === 'boolean' ? vrm.meta.allowRedistribution : null
  } : null;
  return { kind: vrm ? 'vrm' : 'glb', scene, vrm, animations: gltf.animations || [], morphMeshes, meta };
}

// After a texture is uploaded to the GPU its decoded ImageBitmap is dead weight in RAM (2048-px = 16 MB each). Close it once
// three.js reports the upload. Textures are never re-uploaded: a lost GL context discards the model and reloads it from file.
export function freeImageBitmapsAfterUpload(root) {
  const seen = new Set();
  root.traverse(o => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) for (const v of Object.values(m)) {
      if (!v || !v.isTexture || seen.has(v)) continue;
      seen.add(v);
      const prev = v.onUpdate;
      v.onUpdate = function (t) { try { if (prev) prev.call(this, t); } finally { try { const im = this.image; if (im && typeof im.close === 'function') im.close(); } catch { /* already closed */ } this.onUpdate = prev || null; } };
    }
  });
  return seen.size;
}
