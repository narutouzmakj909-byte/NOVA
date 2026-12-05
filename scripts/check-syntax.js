"use strict";
// Syntax-checks every JS file (CommonJS + ES modules) and every inline <script> in index.html.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const root = path.join(__dirname, "..");
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (["node_modules","vendor","www","android",".git","phase1-backup","phase1-review"].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
let bad = 0;
for (const f of walk(root).filter(f => /\.(js|mjs)$/.test(f))) {
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); } catch (e) { bad++; console.error("SYNTAX ERROR", path.relative(root, f), String(e.stderr).split("\n")[0]); }
}
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
let m, i = 0; const re = /<script>([\s\S]*?)<\/script>/g;
while ((m = re.exec(html))) { i++; try { new Function(m[1]); } catch (e) { bad++; console.error("index.html script", i, e.message); } }
console.log(bad ? `FAILED (${bad})` : "syntax OK");
process.exit(bad ? 1 : 0);
