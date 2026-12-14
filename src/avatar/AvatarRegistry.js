// The selectable NOVA avatars. Only metadata lives here: no model is fetched or parsed by importing this file.
// Avatar A is the original bundled NOVA model and is never overwritten. Avatar B is an optional second model:
// `lite` is an optional 1024-px-texture variant used on low-memory devices (quality LOW).
// until assets/avatar/nova-b.vrm exists it is reported as "not installed" and Avatar A keeps working.
export const AVATARS = Object.freeze([
  Object.freeze({ id: 'a', label: 'NOVA Avatar A', short: 'Avatar A', paths: Object.freeze(['/assets/avatar/nova.vrm', '/assets/avatar/nova.glb']), preview: '/assets/avatar/nova-a-preview.webp', allowUserModel: true }),
  Object.freeze({ id: 'b', label: 'NOVA Avatar B', short: 'Avatar B', paths: Object.freeze(['/assets/avatar/nova-b.vrm']), lite: '/assets/avatar/nova-b.lite.vrm', preview: '/assets/avatar/nova-b-preview.webp', allowUserModel: false })
]);
export const DEFAULT_AVATAR = 'a';
export const SELECTION_KEY = 'nova.avatar.selected';

export const isAvatarId = id => AVATARS.some(a => a.id === id);
export const getAvatar = id => AVATARS.find(a => a.id === id) || AVATARS[0];
export const otherAvatar = id => AVATARS.find(a => a.id !== getAvatar(id).id);

// Selection persistence (device-local). Never throws: unavailable or corrupt storage falls back to Avatar A.
export function loadSelectedId(storage = globalThis.localStorage) {
  try { const v = storage.getItem(SELECTION_KEY); return isAvatarId(v) ? v : DEFAULT_AVATAR; } catch { return DEFAULT_AVATAR; }
}
export function saveSelectedId(id, storage = globalThis.localStorage) {
  if (!isAvatarId(id)) return false;
  try { storage.setItem(SELECTION_KEY, id); return true; } catch { return false; }
}
