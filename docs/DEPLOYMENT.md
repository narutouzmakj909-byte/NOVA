# Deployment
Env vars: see `.env.example` (provider keys, ELEVENLABS_*, TAVILY_API_KEY, optional CORS_ORIGINS, ELEVENLABS_VOICES).
1. `npm install` (refreshes `package-lock.json`, which was not regenerated offline; commit it) 2. `npm run vendor` 3. `npm test` 4. `node server.js`.
Avatar: put `nova.vrm` or `nova.glb` in `assets/avatar/` (or use "Load model" in the app Avatar panel).
Android: GitHub Actions workflow `android-apk.yml` (branches main + master, Node 20, Java 21) runs install, vendor, test, build:www, `cap add/sync android`, `assembleDebug`, uploads artifact `NOVA-AI-APK`. Frontend API base is still `https://nova-2tv2.onrender.com`: deploy this backend there and add any other frontend origin to `CORS_ORIGINS`.

## Update 2
- Lockfile: run `npm install` once online and commit `package-lock.json`, or download the `package-lock-refreshed` artifact from the first workflow run. After that the workflow uses `npm ci` automatically.
- APK: GitHub > Actions > "Build NOVA Android APK" > Run workflow. Artifact: `NOVA-AI-APK` (`app-debug.apk`). The job fails if Three.js, the avatar modules or the speech module are missing from the APK, or if backend files leaked into it.
- Android speech: the APK uses `@capacitor-community/speech-recognition` (WebView has no Web Speech API); RECORD_AUDIO is injected into AndroidManifest by the workflow.
- Real-browser check (also in CI as non-blocking job `e2e-smoke`): `npm install --no-save playwright && npx playwright install chromium && node tests/e2e/smoke.mjs` (add `NOVA_TEST_MODEL=/path/model.vrm` to test a real model).
