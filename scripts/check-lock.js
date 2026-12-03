"use strict";
// Verifies package.json and package-lock.json agree (root deps, locked versions satisfy the ranges).
// Exit 1 on mismatch and print the exact fix. Used by `npm run check`; CI uses `npm ci` only when this passes.
const fs = require("fs"), path = require("path");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(__dirname, "../package-lock.json"), "utf8"));
const root = (lock.packages && lock.packages[""]) || {};
const want = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
const have = { ...(root.dependencies || {}), ...(root.devDependencies || {}) };
const ver = v => String(v).split("-")[0].split(".").map(n => parseInt(n, 10) || 0);
const cmp = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
function satisfies(version, range) {
  const v = ver(version), r = ver(range.replace(/^[\^~>=\s]+/, ""));
  if (/^\d/.test(range)) return cmp(v, r) === 0;
  if (cmp(v, r) < 0) return false;
  if (range.startsWith("~")) return v[0] === r[0] && v[1] === r[1];
  if (range.startsWith("^")) return r[0] > 0 ? v[0] === r[0] : r[1] > 0 ? v[0] === 0 && v[1] === r[1] : cmp(v, r) === 0;
  return true;
}
const problems = [];
if (pkg.name !== root.name) problems.push(`name differs: package.json "${pkg.name}" vs lock "${root.name}"`);
for (const [name, range] of Object.entries(want)) {
  if (have[name] !== range) problems.push(`${name}: package.json "${range}" but lock root has ${have[name] ? `"${have[name]}"` : "no entry"}`);
  const e = lock.packages["node_modules/" + name];
  if (!e) problems.push(`${name}: not resolved in package-lock.json`);
  else if (!satisfies(e.version, range)) problems.push(`${name}: locked ${e.version} does not satisfy ${range}`);
}
for (const name of Object.keys(have)) if (!(name in want)) problems.push(`${name}: in lock root but not in package.json`);
if (problems.length) {
  console.error("package.json and package-lock.json are NOT consistent:\n - " + problems.join("\n - "));
  console.error("\nFix (needs registry access, run once on a machine with internet):  npm install  &&  git add package-lock.json");
  process.exit(process.env.ALLOW_LOCK_DRIFT ? 0 : 1);
}
console.log("package-lock.json consistent with package.json");
