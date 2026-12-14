# NOVA avatar model

`nova.vrm` — the bundled 3D character (VRM 0.x, UniVRM 0.44, 7.2 MB (optimized from the 14.2 MB original, kept in `source-assets/avatar/nova.original.vrm`; textures >1024 px downsized, thumbnail 2048→256 px, geometry/rig/VRM metadata byte-identical in JSON; rebuild with `python3 tools/optimize-vrm.py`), 27,002 triangles, 28 textures,
54 humanoid bones, 18 spring-bone groups for hair/clothes).

- Author (from the file's metadata): VRoid Project (ヴィータ / "Vita"). Selected by the project owner as VRoid Hub "AvatarSample_3";
  the file's embedded title/author match a VRoid Project sample, but the model name could not be confirmed from the file alone.
- License (embedded in the file, VRoid Hub terms): redistribution allowed, commercial use allowed, modification allowed,
  credit unnecessary, violent/sexual expression allowed. See `otherLicenseUrl` inside the VRM metadata.
- Expressions present: A I U E O (lip sync), Blink / Blink_L / Blink_R, Joy, Fun, Sorrow, Angry, Surprised (custom), Extra.

To replace the model: overwrite `nova.vrm` and bump `AVATAR_CACHE` in `sw.js` so installed PWAs re-download it.
Users can also load their own `.vrm`/`.glb` from Settings → Avatar (stored on-device only).
Touch/pointer input never drives the avatar; `tests/vrm-asset.test.mjs` enforces this.

## Avatar B — AvatarSample_B

`nova-b.vrm` (VRM 0.x, VRoid Studio 1.26.0, 14.3 MB, 2048-px textures; optimized from the 28.3 MB original kept in
`source-assets/avatar/nova-b.original.vrm`) and `nova-b.lite.vrm` (9.8 MB, 1024-px textures, used automatically when quality is LOW
on low-memory devices). Both are produced with `python3 tools/optimize-vrm.py <original> <out> --max-tex 2048|1024`; geometry, rig,
spring bones, expressions and VRM metadata are unchanged. 32,847 triangles, 54 humanoid bones, 11 spring-bone groups.

- Author: VRoid Project, sample model "AvatarSample_B" (https://hub.vroid.com/en/characters/7939147878897061040/models/2292219474373673889).
- License (embedded in the file and shown on the VRoid Hub page): avatar use by everyone, commercial use (corporate and personal) allowed,
  **redistribution allowed**, **modification allowed**, credit not required, violent/sexual expression allowed. Not CC0; copyright is retained by the author.
- Expressions: A I U E O, Blink / Blink_L / Blink_R, Joy, Fun, Sorrow, Angry, Surprised (custom), Neutral.
- Avatar A (`nova.vrm`) is never overwritten. The selection is stored on-device under `nova.avatar.selected`.
- Previews shown in Settings: `nova-a-preview.webp`, `nova-b-preview.webp` (the models' embedded thumbnails).
