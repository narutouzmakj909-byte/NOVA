"use strict";
// Prepares www/ for Capacitor (and any static hosting): every file the app needs at runtime.
const fs = require("fs");
const path = require("path");
const { isBackupFile } = require("../lib/static-guard");
const root = path.join(__dirname, "..");
const www = path.join(root, "www");
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
for (const f of ["index.html", "manifest.json", "sw.js", "nova-icon.svg"]) fs.copyFileSync(path.join(root, f), path.join(www, f));
for (const d of ["src", "vendor", "assets"]) {
  const from = path.join(root, d);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(www, d), { recursive: true, filter: src => !isBackupFile(src) }); // dev backups stay in the repo, not in the app
}
console.log("www ready:", fs.readdirSync(www).join(", "));
