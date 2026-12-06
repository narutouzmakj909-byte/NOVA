# NOVA Gemini Live integration

## What changed

- Gemini Live is the preferred Realtime Voice provider when `/api/status` reports a configured Gemini API key.
- The browser connects to NOVA at `/api/gemini/live`; NOVA relays the session to Google's `BidiGenerateContent` WebSocket.
- `GEMINI_API_KEY` stays on the backend and is sent to Google as a server-side `x-goog-api-key` header. It is never sent to the browser.
- The backend forces the Live model to `GEMINI_LIVE_MODEL` (default: `gemini-3.8-live`) and forces audio responses.
- Microphone audio is converted to mono PCM16 at 16 kHz. Gemini audio output is decoded as PCM16 at 24 kHz.
- The existing OpenAI Realtime session remains available and is selected if Gemini is not configured. Legacy voice paths remain intact.
- The existing shared AudioContext is reused so NOVA's avatar lip-sync can attach to Gemini playback.

## Render environment

Required:
- `GEMINI_API_KEY`: the Gemini Developer API key, stored only in Render's environment settings.

Optional:
- `GEMINI_LIVE_MODEL`: model name without the `models/` prefix. Defaults to `gemini-3.8-live`.

No key is required in frontend files, GitHub Actions variables, or the Android app.

## Verification

Run:

```bash
npm run check
npm test
npm run check:lock
npm run build:www
```

The new automated tests cover PCM conversion/chunking, session cleanup, audio output/lip-sync element reuse, server-side key handling, model enforcement, and WebSocket origin checks.

## Deployment and live-device checks

This patch has not been deployed and has not been tested against the user's live Render service or a physical Android device. After an authorized deployment, verify:
1. `GET /api/status` reports `realtimeProviders.gemini: true`.
2. Tap NOVA's microphone and grant microphone permission.
3. Confirm that the session reaches listening, then speaking, and that stopping releases the microphone.
4. Confirm that OpenAI Realtime and legacy voice still work when Gemini is not selected.

Google's Gemini API Free Tier has quotas and usage conditions; it is not unlimited. Check the current Google AI Studio usage dashboard. Google indicates Free Tier data may be used to improve its products, so avoid sending private or sensitive information when using that tier.
