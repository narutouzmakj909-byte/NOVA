# Test report (update 2)
## Executed in the build sandbox
| Command | Result |
|---|---|
| `npm test` | 82 tests, all pass |
| `npm run check` | syntax OK (all JS, ES modules, inline scripts, e2e script) |
| `npm run build:www` | OK, `www/` contains app, `src/`, `assets/`, no `server.js`/`.env` |
| `npm run check:lock` | **FAILS (expected)**: lockfile never contained Capacitor, and now lacks three/three-vrm/speech plugins. Cannot be regenerated offline (needs registry + integrity hashes). CI regenerates it and uploads `package-lock-refreshed`. |
| `npm install` / `npm ci` | NOT run (no registry access) |
| Android build (`cap add/sync`, `gradlew assembleDebug`) | **NOT run** (no network, no Android SDK, no GitHub access). No APK exists. |
| `tests/e2e/smoke.mjs` (real Chromium, real Three.js, GLB fixture) | **NOT run** (no browser/Playwright here). Syntax-checked only. |

## What the 82 tests cover
Providers (routing, fallback, retry, timeouts, test endpoint), validation, rate limits, server routes (Express stand-in, not Express 5), avatar state/expressions/lip-sync math, agent planner/executor/permissions/tools, voice engine, **microphone path: the real `listen()/listenV2()/startVoice()/stopVoice()` from index.html driven by the real SpeechRecognition wrapper with fake web and fake Android-native engines (final text -> turn, silence relisten, permission denied, network error, barge-in, stale-event safety, native partial->final)**, model budget checks, performance monitor (sustained slowness downgrades quality; spikes ignored), renderer error containment (5 consecutive frame errors -> orb fallback), GLB fixture validity, service worker logic (VM), manifest, workflow file rules, import graph, real `turn()` code against stubs.

## Not verified anywhere yet
Real Three.js/VRM loading and rendering; a real anime VRM/GLB; lip sync on a real model; `@capacitor-community/speech-recognition` API details (written from memory of its v7 API, unverified); Android microphone permission flow; mobile frame rates; UI layout on a device; live provider calls; any APK.
