# Changelog 2.0 (work in progress)
Added: 3D avatar stack (VRM/GLB, lazy Three.js, expressions, eye tracking, blink, idle/state animation, greeting, lip sync from audio analysis, quality LOW/MEDIUM/HIGH, orb fallback); VoiceEngine (chunk prefetch, interrupt, mute, speed, voice select, expressiveness via ElevenLabs stability/style); AgentCore with planner, executor, registry, permissions, activity panel; provider router (timeouts, retry, normalized errors, real `/api/test`, latency stats); `GET /api/voices`.
Security: static allowlist (server.js/.env no longer served), CORS allowlist, rate limits, validation, 1 MB body limit, safe error messages, Gemini key moved to header, SSRF host re-check, security headers, `.gitignore`, `.env.example`.
PWA: manifest icon fixed, network-first service worker v2. CI: main+master, vendor+test+build:www steps.
Changed index.html in 5 places: `setState` event, `stopSpeech`, `speakAll` delegate, `turn` agent path, bridge + bootstrap script.

## Update 2
Voice input: `SpeechRecognition.js` is now the real microphone path (web + Android native plugin). Runtime: renderer frame-error containment, automatic quality downgrade on slow devices, model triangle/texture budget warnings, error capture + "Copy diagnostics". Build: lockfile checker, strict vendoring, APK content verification, microphone permission step, e2e smoke test (unrun), `check:lock` script, speech + local-notification plugins declared as dependencies.

## 2026-12-10 streaming and hardening pass
- Gemini Live: Blob frame fix, watchdog, diagnostics. Providers: streaming + AbortController cancellation, opt-in fallback, `/api/chat/stream`.
- Android: microphone/notification permissions, allowBackup off, assets synced. Dev backup files excluded from www/.
