# Changelog 2.0 (work in progress)
Added: 3D avatar stack (VRM/GLB, lazy Three.js, expressions, eye tracking, blink, idle/state animation, greeting, lip sync from audio analysis, quality LOW/MEDIUM/HIGH, orb fallback); VoiceEngine (chunk prefetch, interrupt, mute, speed, voice select, expressiveness via ElevenLabs stability/style); AgentCore with planner, executor, registry, permissions, activity panel; provider router (timeouts, retry, normalized errors, real `/api/test`, latency stats); `GET /api/voices`.
Security: static allowlist (server.js/.env no longer served), CORS allowlist, rate limits, validation, 1 MB body limit, safe error messages, Gemini key moved to header, SSRF host re-check, security headers, `.gitignore`, `.env.example`.
PWA: manifest icon fixed, network-first service worker v2. CI: main+master, vendor+test+build:www steps.
Changed index.html in 5 places: `setState` event, `stopSpeech`, `speakAll` delegate, `turn` agent path, bridge + bootstrap script.
