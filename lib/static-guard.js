"use strict";
// Developer backup/patch artifacts (e.g. GeminiLiveVoiceSession.mjs.before-setup-fix-...) are kept in the
// repository but must never be served publicly or bundled into the web/Android app.
const BACKUP_RE = /\.(before-[^/\\]*|blink-backup|backup-[^/\\]*|bak|orig)$/i;
const isBackupFile = p => BACKUP_RE.test(String(p));
// Express middleware: 404 for backup files under statically served directories.
const denyBackupFiles = (req, res, next) => (isBackupFile(req.path || "") ? res.status(404).type("text").send("Not found") : next());
module.exports = { isBackupFile, denyBackupFiles };
