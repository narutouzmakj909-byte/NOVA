// Builds a minimal VALID .glb (one triangle mesh + a Hips>Spine>Head node chain). It is a pipeline fixture, NOT a character.
// Used to prove the GLB load/frame/render loop in a real browser; it says nothing about anime-model quality.
export function makeTestGlb() {
  const pos = new Float32Array([-0.2, 1.4, 0, 0.2, 1.4, 0, 0, 1.7, 0]);
  const bin = Buffer.from(pos.buffer);
  const json = {
    asset: { version: '2.0', generator: 'nova-test-fixture' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Hips', children: [1, 3], translation: [0, 1, 0] }, { name: 'Spine', children: [2] }, { name: 'Head', translation: [0, 0.4, 0] }, { name: 'Body', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.8, 0.9, 1], metallicFactor: 0 } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.2, 1.4, 0], max: [0.2, 1.7, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }], buffers: [{ byteLength: bin.length }]
  };
  const pad = (b, ch) => Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4, ch)]);
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20), bn = pad(bin, 0);
  const total = 12 + 8 + j.length + 8 + bn.length;
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546C67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(total, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  return Buffer.concat([h, ch(j.length, 0x4E4F534A), j, ch(bn.length, 0x004E4942), bn]);
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs'); fs.writeFileSync(process.argv[2] || 'test-fixture.glb', makeTestGlb()); console.log('written');
}
