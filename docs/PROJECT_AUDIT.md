# NOVA project audit (pre-2.0, git tag `pre-2.0-checkpoint`)

Stack: Express 5 backend (`server.js`), single-file frontend (`index.html`, ~120 KB, 7 inline scripts), PWA (`manifest.json`, `sw.js`), Capacitor 7 Android via GitHub Actions.

## Backend
Routes: `GET /api/status`, `POST /api/chat`, `/api/tts` (ElevenLabs), `/api/tts/somali` (TextReadTTS), `/api/search` (Tavily), `/api/test`.
Providers: OpenRouter, OpenAI, Claude, Gemini, DeepSeek, Groq; automatic fallback in that order.

## Frontend
Pages: Voice (orb), Chat, Memory, Tasks, Reminders, Apps, Research, Social, Screen, Settings, Profile. Canvas 2D orb with states idle/listening/thinking/searching/speaking/error. **No Three.js and no 3D model existed.**
Storage: `localStorage` keys `nova.*` (cfg, msgs, mem, tasks, rem, res), IndexedDB `nova-audio` (alarm audio). Backend URL is hard-coded: `https://nova-2tv2.onrender.com`.

## Findings (original code)
| # | Severity | Finding |
|---|---|---|
| 1 | Critical | `express.static(__dirname)` served `server.js`, `package.json` and any `.env` publicly |
| 2 | High | `/api/test` only checked that a key exists (reported "connected" without a request) |
| 3 | Medium | CORS open to all origins, no rate limiting, no request timeouts, no input validation; upstream error text returned to clients |
| 4 | Medium | Gemini key sent in URL query string |
| 5 | Low | `icon-512.png.` is a 1-byte file with a wrong name, PWA icon never loaded |
| 6 | Low | `sw.js` cached only `/` and manifest, cache-first, never updated |
| 7 | Low | Workflow ran on `main` only, copied only 4 files into `www` |
| 8 | Info | No `.gitignore` |
All findings 1-8 are addressed in 2.0 (see CHANGELOG_2.0.md).
