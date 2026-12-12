# NOVA 2.0 — Progress Report (2026-12-10, final for this pass)

Release status: NOT a fully verified release. Code, tests and packaging are done for the items below;
device, live-provider and APK verification are blocked in the build environment (no network, no Android SDK, no API keys).

## Completed and covered by automated tests (167/167 pass)
**Gemini Live voice** — Root cause found in code: Blob frames were decoded only during setup, so every later frame
was silently dropped (UI stuck in "Listening"). Fixed with ordered frame decoding, bounded thinking watchdog, safe diagnostics
(`getDiagnostics()`: counters/close code only), 40 ms mic chunks, and text relay of upstream frames in the proxy.
Reproduced by tests that failed before the fix. Not confirmed against live Google traffic.

**Provider streaming and cancellation** (`lib/providers.js`, `lib/sse-chat.js`, `server.js`, `index.html`)
- Streaming adapters for all six providers: OpenRouter, OpenAI, DeepSeek, Groq (OpenAI-compatible SSE), Claude (SSE), Gemini (`streamGenerateContent?alt=sse`). Gemini key now sent in a header, not the URL.
- `POST /api/chat/stream` (SSE) added; `POST /api/chat` kept unchanged for compatibility. Front end falls back to `/api/chat` if the backend has no stream route.
- AbortController end to end: client disconnect, Stop button, and a newer message all cancel the provider request; cancelled requests are not retried, not counted as failures, and cannot produce a stale reply.
- Connect timeout and mid-stream idle timeout; retries only before any text was shown; mid-answer failure keeps the partial text and reports a normalized error (no upstream text or keys leaked).
- Explicit provider is never replaced. Fallback only for "auto" or `NOVA_ALLOW_FALLBACK=1`; `/api/status` reports `fallback` and `fallbackPolicy` from the effective setting.

**Security/Android config**
- Added `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`; set `allowBackup=false` (the manifest previously had no microphone permission, which would block voice on Android).
- Developer backup files (`*.before-*`, `*.blink-backup`, ...) are no longer served or bundled into `www/` or the APK (they stay in the repo).
- Secret scan of shipped code/assets and env template: none found. Keys never appear in the front end.

**Android web assets** synchronized with `www/` (tested). Capacitor-generated `cordova*.js` kept.

## Test results
npm test 167 pass / 0 fail / 0 skipped; `npm run check` OK; `npm run check:lock` OK; `npm run build:www` OK.
Baseline at start: 124 tests. Changed legacy assertions: mic chunk size (2x20 ms -> 1x40 ms), Claude default model, `/api/status` fallback field, explicit-provider fallback.

## Blocked / not verified
- `npm run cap:sync` and Gradle/APK build: not run (dependencies cannot be installed without network; no Android SDK). Assets were copied manually; run `npm ci && npm run cap:sync && npm run android:build`. **No APK was produced.**
- No real-device test (microphone, Gemini Live audio, notifications) and no live-provider test (no keys). No real browser run.
- `npm audit` / dependency vulnerability scan: not run (no network).
- Default model names for OpenAI, DeepSeek, Groq, OpenRouter not re-verified; Gemini and Claude defaults were.
- Gemini Live: Google now lists `gemini-4-live` as the newer model; not adopted.

## Not done
- Full UI redesign: only the streaming bubble, Stop control and reduced-motion handling were added. Navigation, settings and visual identity are unchanged.
- Provider registry with capability metadata and usage reporting; Android lifecycle (backgrounding) review of Gemini Live on a device.
- `nova.vrm` avatar is 14 MB (about 93% of the app bundle); compress/lazy-load it before release.
- Rate limiter is per-instance memory only; `SCHEDULE_EXACT_ALARM` for exact alarms not added (policy review needed).
