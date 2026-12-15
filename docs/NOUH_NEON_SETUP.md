# NOUH AI SYSTEMS — Neon PostgreSQL integration

NOUH has its own API namespace and does not change the existing NOVA `/api/chat` or `/api/chat/stream` routes.

## Environment

Set `DATABASE_URL` in Render's Environment settings to the rotated Neon connection string. Never put it in source control, screenshots, chat messages, or the ZIP. The backend loads `pg` lazily and enables TLS for the Neon connection.

Install dependencies after extracting this project:

```sh
npm install
npm run check:lock
npm test
npm run check
```

`pg` was added to `package.json`. If `package-lock.json` is not yet synchronized, run `npm install` with registry access to refresh it before using `npm ci` or CI. Do not run the repository's lock-refresh workflow if you do not want it to commit and push changes automatically.

## Database schema

The migration is `db/migrations/001_nouh_group.sql`. The backend also applies the same idempotent schema on first NOUH database request. Tables:

- `nouh_groups`: group metadata.
- `nouh_messages`: persistent user and AI messages.
- `nouh_group_memory`: reserved shared-summary storage for the next memory feature.

## API

- `GET /api/nouh/status` — reports database and provider availability as booleans only.
- `GET /api/nouh/groups/main/messages?limit=100` — reads persistent group history.
- `POST /api/nouh/groups/main/messages` — saves a user message and requests one AI response.

Request body: `{"text":"Hello @Claude"}`. Use `@chatgpt`, `@claude`, `@gemini`, `@deepseek`, `@groq`, or `@nova` to direct the reply. If no member is mentioned, NOVA responds. Exactly one member is called per turn to avoid automatically making six billable provider requests for every message. Provider fallback is disabled for these member calls; an unavailable provider is reported honestly.

Member avatars remain local to the device in this phase; they are not uploaded to Neon.


## Private API access

All NOUH API routes require `NOUH_ACCESS_TOKEN`, exactly 64 hexadecimal
characters (32 random bytes).

When ready, generate it locally with `openssl rand -hex 32`.
Configure the same value privately in the backend environment and in the
installed Android app under Settings → NOUH PRIVATE CONNECTION.

Android stores the token using Android Keystore-backed secure storage.
Never paste it into chat, screenshots, source files, commits, or ZIP archives.
Keep DATABASE_URL and provider API keys on the backend only.
