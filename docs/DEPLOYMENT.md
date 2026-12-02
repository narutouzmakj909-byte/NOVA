# Deployment
Env vars: see `.env.example` (provider keys, ELEVENLABS_*, TAVILY_API_KEY, optional CORS_ORIGINS, ELEVENLABS_VOICES).
1. `npm install` (refreshes `package-lock.json`, which was not regenerated offline; commit it) 2. `npm run vendor` 3. `npm test` 4. `node server.js`.
Avatar: put `nova.vrm` or `nova.glb` in `assets/avatar/` (or use "Load model" in the app Avatar panel).
Android: GitHub Actions workflow `android-apk.yml` (branches main + master, Node 20, Java 21) runs install, vendor, test, build:www, `cap add/sync android`, `assembleDebug`, uploads artifact `NOVA-AI-APK`. Frontend API base is still `https://nova-2tv2.onrender.com`: deploy this backend there and add any other frontend origin to `CORS_ORIGINS`.
