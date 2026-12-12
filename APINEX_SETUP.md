# APInex free-model provider setup for NOVA

NOVA uses one server-side `APINEX_API_KEY` for the APInex gateway. You do **not** need separate API keys for GPT, Gemini, Claude, DeepSeek, Kimi, GLM, or other models listed by APInex.

## Render environment

Set only:

- `APINEX_API_KEY` = your APInex key (keep it private).

The base URL is `https://api.apinex.bond/v1`. NOVA calls `GET /v1/models` and `GET /v1/subscription` from the backend, then exposes a safe, filtered list at `/api/apinex/models`. Chat requests use `POST /v1/chat/completions`. The key is never sent to the browser or bundled in Android assets.

## Free-only behavior

- The Settings model picker can load the current APInex daily-free chat models.
- NOVA selects `Automatic · APInex free models only` by default.
- Only model IDs with the `free/` prefix and current daily-free eligibility are allowed. Subscription-only models, paid IDs, and decision-only models are excluded.
- If a model is unavailable due to a model-specific error, NOVA may try another eligible free chat model. It does **not** rotate models to bypass account-wide daily allowance exhaustion or shared RPM/rate limits.
- When APInex free allowance is exhausted, NOVA stops using APInex and can continue with other providers only if the normal NOVA fallback policy permits it.

## Verify

After deployment, open `/api/status` and confirm `providers.apinex` is `true`. Open `/api/apinex/models` to see the filtered free list. Use **Test selected provider** in NOVA Settings for a real tiny chat request. No APInex key is needed for each underlying model.

Free models are not unlimited. APInex controls eligibility, daily allowance, and request-rate limits. The catalogue can change, so NOVA refreshes it from APInex rather than hard-coding a paid model.
