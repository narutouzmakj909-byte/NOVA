# Migration plan
- No storage migration was needed so far: memory, tasks, reminders, messages and settings stay in the same `nova.*` localStorage keys with the same shapes; the agent reads/writes them through `NOVA_BRIDGE`. New keys only: `nova.avatar`, `nova.voice`, IndexedDB `nova-avatar`.
- Rollback: `git checkout pre-2.0-checkpoint` or delete the one `<script src="/src/nova2/bootstrap.js">` line to return to 1.x behaviour.
- Pending: move conversation history to IndexedDB; authenticated server-side memory (not started; local only today).
