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
