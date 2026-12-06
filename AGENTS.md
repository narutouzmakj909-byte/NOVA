# NOVA project notes

## Run / test
- Backend: `npm start` (node server.js, port 5000). Tests: `npm test` (98 pass). Syntax: `npm run check`.
- Frontend is a static single-file app (`index.html`); NOVA 2.0 modules load from `/src/nova2/bootstrap.js` (deferred), which dynamically imports `/src/{agent,voice,avatar}/`.
- Three.js / three-vrm are vendored under `/vendor/` and mapped via a static `<script type="importmap">` in index.html (lines ~495-500).

## Key pitfalls
- The frontend API base is HARD-CODED to `https://nova-2tv2.onrender.com` (`API_BASE` in index.html). Local dev will not reach the real backend unless CORS_ORIGINS includes the origin.
- Avatar arms: `src/avatar/AnimationController.js` lowers arms via `AvatarConfig.armDown = 1.5` rad (~86°), `lowerArmsForGlb: true`, and an elbow bend (`elbow: 0.14`). All three are per-instance constructor options and tunable via `setArmConfig()`.
- Gaze-follow: `AvatarController._bindGaze()` maps pointer/touch over the canvas to `anim.setGaze(x, y)` (ready-phase only). Listeners are tracked in `_gazeOff` and removed on reload/unload/dispose; no `preventDefault` is called (scroll/UI preserved).
- Android speech relies on `@capacitor-community/speech-recognition` v7 whose API was written from memory and is UNVERIFIED (no APK built / no device test). Web Speech API only works in Chrome + HTTPS.
- Lip sync is amplitude/spectral-band driven (not phoneme-accurate) because neither ElevenLabs nor Somali TTS returns viseme timing.
- `docs/TEST_REPORT.md` documents that real-browser (e2e smoke) and Android APK checks were never run.
