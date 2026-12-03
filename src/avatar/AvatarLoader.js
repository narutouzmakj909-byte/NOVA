// Loads a VRM (0.x / 1.0) or a plain GLB. Model sources, in priority order:
//   1. a model the user loaded in the app (stored in IndexedDB, survives restarts)
//   2. /assets/avatar/nova.vrm
//   3. /assets/avatar/nova.glb
// Drop a file in assets/avatar/ or use "Load model" in the app: no code change needed.
export const MODEL_PATHS = ['/assets/avatar/nova.vrm', '/assets/avatar/nova.glb'];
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

// Returns { url, name, revoke } or null when no model exists anywhere.
export async function discoverModel() {
  const user = await getUserModel();
  if (user && user.blob) { const url = URL.createObjectURL(user.blob); return { url, name: user.name, source: 'device', revoke: () => URL.revokeObjectURL(url) }; }
  for (const p of MODEL_PATHS) {
    try {
      const r = await fetch(p, { method: 'HEAD', cache: 'no-cache' });
      const type = r.headers.get('content-type') || '';
      if (r.ok && !type.includes('text/html')) return { url: p, name: p.split('/').pop(), source: 'server', revoke: () => {} };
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

  const gltf = await loader.loadAsync(url, onProgress);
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
    authors: vrm.meta.authors || (vrm.meta.author ? [vrm.meta.author] : [])
  } : null;
  return { kind: vrm ? 'vrm' : 'glb', scene, vrm, animations: gltf.animations || [], morphMeshes, meta };
}
