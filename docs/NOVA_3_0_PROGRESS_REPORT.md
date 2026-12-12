# NOVA AI 3.0 — Release notes and progress report (partial upgrade)

Baseline: `NOVA_2_0_streaming_hardening.zip` (sha256 83fa5885…bebb9, kept unchanged). Baseline tests re-run independently: **167 / 167 passing**.
Earlier snapshot: **175 / 175 passing**. Latest voice/alarm update: **180 / 180 passing**. `npm run check`, `check:lock`, `build:www` pass.

This is NOT the complete directive. Status labels per feature:

| Area | Status | Notes |
|---|---|---|
| Baseline preserved (6 providers, streaming, cancellation, Gemini Live, Android shell) | COMPLETED AND VERIFIED | Original 167 tests unchanged and passing; no feature removed. |
| Avatar optimization | COMPLETED AND VERIFIED (size/structure); NOT visually/GPU verified | `nova.vrm` 14,198,800 → 7,189,724 bytes (−49.4%). PNG textures >1024 px downsized (Body/Onepiece/Body-normal 2048→1024), thumbnail 2048→256, all PNGs re-compressed losslessly. Accessors, meshes, skins, nodes, materials and the whole VRM extension JSON are byte-identical to the original (checked programmatically); 8 VRM tests pass. Body detail at close zoom is lower than the original; original kept at `source-assets/avatar/nova.original.vrm`. Not rendered in a browser/GPU here. Service-worker avatar cache bumped to `nova-avatar-v2`. |
| Avatar lazy-load | COMPLETED AND VERIFIED (pre-existing) | Already starts on `requestIdleCallback`; not changed. |
| Provider + model registry (`lib/registry.js`, `GET /api/models`, `/api/status.registry`) | COMPLETED AND VERIFIED (unit tests) | Capability metadata describes only what the adapters implement (no vision/tools). Default models equal router defaults. Model IDs other than Claude's are marked `verified: "unverified"` (no network access to check official docs). Never swaps a user's model. |
| Fallback policy reporting | COMPLETED AND VERIFIED | Registry policy: automatic / explicit / opt-in; respects `NOVA_ALLOW_FALLBACK=1`. |
| Android assets sync | IMPLEMENTED BUT NOT LIVE-VERIFIED | `cap sync` impossible (no `node_modules`, no network). `www/` was rebuilt and copied into `android/app/src/main/assets/public`; identical by `diff -rq` except Capacitor-generated cordova files; test 103 passes. |
| APK build | BLOCKED | No network/Android SDK/Gradle deps in the sandbox. No APK included. Run: `npm ci && npm run build:www && npm run android:build`. |
| `npm audit`, dependency upgrades | BLOCKED | Requires registry access. Run `npm audit` locally. |
| Live provider / Gemini Live testing | BLOCKED | No keys/network. Existing Gemini Live tests are simulated, not real-provider tests. |
| Full UI/UX redesign, navigation, settings overhaul | NOT IMPLEMENTED | Frontend is a 1,270-line single `index.html`; a redesign was not started. |
| Conversation history (rename/search/delete), Markdown/code highlighting | NOT IMPLEMENTED | |
| Voice screen rework / new voice tests | NOT IMPLEMENTED | Gemini Live untouched. |
| Performance before/after measurements (TTI, memory) | NOT IMPLEMENTED | Only file size measured (avatar above). |
| i18n/accessibility pass | NOT IMPLEMENTED | |

## Security observations (from reading code, not from a scan)
- Keys stay server-side; Gemini key is sent in a header; `/api/status` returns booleans only.
- Static serving is an explicit allowlist with a backup-file guard; `www/` build excludes dev backups.
- Concern: dozens of `*.before-*`/`.nova-*-backup` dev files sit in the repo root; they are excluded from this release ZIP and from `www/`.
- Concern: `API_BASE` is hard-coded to `https://nova-2tv2.onrender.com` in `index.html`.
- `/api/realtime/token` and `/api/status` are unauthenticated (rate-limited only).

## How to finish the blocked items
```bash
npm ci && npm test && npm run check && npm run check:lock
npm audit
npm run build:www && npm run cap:sync
npm run android:build      # JDK 21 + Android SDK; APK: android/app/build/outputs/apk/debug/app-debug.apk
python3 tools/optimize-vrm.py source-assets/avatar/nova.original.vrm assets/avatar/nova.vrm --max-tex 1024
```


## Latest voice/alarm update (2026-12-12)
- Three user-selected ElevenLabs IDs are now the default NOVA/LUNA/KAEL Voice Switch presets. Their active selection persists locally.
- The Reminders page now uses an Android-native exact alarm plugin, a foreground Android TTS service, Stop/Snooze actions, and reboot rescheduling. It does not call the AI backend to speak alarm text.
- The Android TTS service prefers an installed offline Somali female voice, then another local female voice, then a local fallback. Availability and actual Somali pronunciation depend on voice data installed on the device; this has not been tested on the user's phone.
- Latest checks: **180/180 tests pass**, `npm run check`, `npm run check:lock`, and `npm run build:www` pass.
- Android APK compilation remains blocked because Gradle 8.11.1 could not be downloaded (DNS/network unavailable) and no Android SDK is configured.
- Home Screen and navigation were intentionally left in their existing structure. The larger UI redesign, complete conversation management, full accessibility/localization pass, device performance measurements, and physical-device verification remain outstanding.
