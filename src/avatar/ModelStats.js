// Mobile budget checks (pure functions, no Three.js import, unit-tested).
const BUDGET = {
  LOW:    { triangles: 60000,  textureMB: 96 },
  MEDIUM: { triangles: 100000, textureMB: 192 },
  HIGH:   { triangles: 200000, textureMB: 384 }
};
export function computeModelStats(root) {
  let triangles = 0, meshes = 0, bones = 0; const seen = new Set(); let textureBytes = 0, maxTex = 0;
  root.traverse(o => {
    if (o.isBone) bones++;
    if (o.isMesh && o.geometry) {
      meshes++; const g = o.geometry;
      triangles += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) for (const v of Object.values(m || {})) {
        if (v && v.isTexture && !seen.has(v.uuid)) {
          seen.add(v.uuid); const im = v.image, w = im && (im.width || im.videoWidth) || 0, h = im && (im.height || im.videoHeight) || 0;
          textureBytes += w * h * 4 * 1.33; maxTex = Math.max(maxTex, w, h);
        }
      }
    }
  });
  return { triangles: Math.round(triangles), meshes, bones, textures: seen.size, textureMB: Math.round(textureBytes / 1048576), maxTextureSize: maxTex };
}
export function assessModel(stats, quality = 'MEDIUM') {
  const b = BUDGET[quality] || BUDGET.MEDIUM, warnings = [];
  if (stats.triangles > b.triangles) warnings.push(`${stats.triangles.toLocaleString()} triangles (budget ${b.triangles.toLocaleString()} at ${quality}); decimate the model`);
  if (stats.textureMB > b.textureMB) warnings.push(`~${stats.textureMB} MB of textures (budget ${b.textureMB} MB at ${quality}); resize textures to 2048 or lower`);
  if (stats.maxTextureSize > 4096) warnings.push(`a ${stats.maxTextureSize}px texture is too large for most phones`);
  return warnings;
}
