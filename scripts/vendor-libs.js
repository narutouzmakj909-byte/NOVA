"use strict";
// Copies the (minified) Three.js + three-vrm runtime files from node_modules into vendor/ so the web app,
// the installed PWA and the Android APK load them locally (no CDN needed). Run: npm run vendor
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const nm = p => path.join(root, "node_modules", p);
const out = p => path.join(root, "vendor", p);

const files = [
  ["three/build/three.module.min.js", "three/build/three.module.min.js"],
  ["three/build/three.core.min.js", "three/build/three.core.min.js"],
  ["three/examples/jsm/loaders/GLTFLoader.js", "three/examples/jsm/loaders/GLTFLoader.js"],
  ["three/examples/jsm/utils/BufferGeometryUtils.js", "three/examples/jsm/utils/BufferGeometryUtils.js"],
  ["three/examples/jsm/utils/SkeletonUtils.js", "three/examples/jsm/utils/SkeletonUtils.js"],
  ["three/examples/jsm/libs/meshopt_decoder.module.js", "three/examples/jsm/libs/meshopt_decoder.module.js"],
  ["@pixiv/three-vrm/lib/three-vrm.module.min.js", "three-vrm/lib/three-vrm.module.min.js"]
];
let missing = 0;
for (const [from, to] of files) {
  if (!fs.existsSync(nm(from))) { console.warn("MISSING:", from, "(check installed package versions)"); missing++; continue; }
  fs.mkdirSync(path.dirname(out(to)), { recursive: true });
  fs.copyFileSync(nm(from), out(to));
}
console.log(`vendor: copied ${files.length - missing}/${files.length} files`);
if (missing && process.argv.includes("--strict")) { console.error("vendor: required files missing (CI builds must ship Three.js locally)"); process.exit(1); }
// The app falls back to a pinned CDN copy when vendor/ is absent, so a missing file is a warning, not a build failure.
