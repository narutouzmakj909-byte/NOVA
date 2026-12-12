# NOVA AI

Voice-first, Somali/English personal assistant: Express backend + single-page web app + Capacitor Android shell.
Provider API keys live only on the backend; the browser never receives them.

## Setup
```bash
npm ci
cp .env.example .env        # fill in the keys you have; leave the rest empty
npm start                   # http://localhost:3000 (PORT overridable)
```
Providers: OpenRouter, OpenAI, Claude, Gemini, DeepSeek, Groq (chat); ElevenLabs (TTS); Tavily (search);
Gemini Live / OpenAI Realtime (voice). A provider is available only if its key is set. `GET /api/status` shows which.

## Chat routing
- `POST /api/chat/stream` (SSE, used by the app) and `POST /api/chat` (JSON, kept for compatibility).
- Closing the connection, pressing **Stop**, or sending a new message cancels the provider request (AbortController).
- An explicitly selected provider is never replaced silently. Fallback happens only for provider `auto`, or for every
  request if the server sets `NOVA_ALLOW_FALLBACK=1`. `/api/status` → `fallback` / `fallbackPolicy` report the effective setting.
- Retries happen only before any text has been shown; a failure mid-answer keeps the partial text and reports the error.

## Tests and checks
```bash
npm test               # node:test suite (no network, no real keys; Express is stubbed where not installed)
npm run check          # syntax check
npm run check:lock     # package-lock.json consistent with package.json
```

## Web and Android build
```bash
npm run build:www      # copies the web app into www/ (developer backup files are excluded)
npm run cap:sync       # copies www/ and plugins into android/
npm run android:build  # cap sync + ./gradlew assembleDebug  (needs JDK 17+ and the Android SDK)
```
APK output: `android/app/build/outputs/apk/debug/app-debug.apk`. Set the backend URL in `index.html` (`API_BASE`)
before building a release.

## Required external configuration
Backend keys (`.env.example`), a deployed backend reachable over HTTPS for the Android app, and `GEMINI_API_KEY` for Gemini Live.
See `docs/DEPLOYMENT.md`, `docs/GEMINI_LIVE_INTEGRATION.md` and `docs/NOVA_2_0_PROGRESS_REPORT.md`.

## NOVA 3.0 (partial upgrade)
Added a provider/model registry (`lib/registry.js`, `GET /api/models`) and a 49% smaller avatar. See `docs/NOVA_3_0_RELEASE_NOTES.md`
for exactly what is verified, what is blocked (APK, audit, live providers) and what is not implemented (UI redesign, history, voice rework).
