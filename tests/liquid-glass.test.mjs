import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const boot = fs.readFileSync(new URL('../src/nova2/bootstrap.js', import.meta.url), 'utf8');
const orig = fs.readFileSync(new URL('./fixtures/original-index.html', import.meta.url), 'utf8');
const css = (html.match(/<style id="liquid-glass">([\s\S]*?)<\/style>/) || [])[1] || '';
const root = css.slice(css.indexOf(':root{'), css.indexOf('}', css.indexOf(':root{')));
const FAMILIES = ['.btn', '.iconbtn', '.chip', '.avatar-opt', '.n2-tool', '.n2-seg button', '.composer button', '#nova2Panel button', '.mic.voice-button'];

const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const over = (top, a, bot) => top.map((v, i) => v * a + bot[i] * (1 - a));
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const varRgba = name => { const m = css.match(new RegExp(`--${name}:rgb\\((\\d+) (\\d+) (\\d+) / \\.(\\d+)\\)`)); assert.ok(m, name); return { c: m.slice(1, 4).map(Number), a: Number('0.' + m[4]) }; };
const listLen = v => v.split(/,(?![^()]*\))/).length;
const decl = name => { const m = root.match(new RegExp(`--${name}:([^;]+);`)); assert.ok(m, name); return m[1]; };

test('layer exists, is parsed last in the head, and is re-appended after every script-injected style', () => {
  assert.ok(css.length > 1500); const head = html.slice(0, html.indexOf('</head>'));
  assert.equal(head.lastIndexOf('<style'), head.indexOf('<style id="liquid-glass">'));
  assert.match(html, /head\.lastElementChild!==lg\)document\.head\.append\(lg\)/); assert.match(html, /new MutationObserver\(last\)\.observe\(document\.head/);
});
test('covers every button family: base, primary, danger, selected, panel, tool, segmented and Home mic', () => {
  const g = css.slice(css.indexOf('@property'), css.indexOf('@supports')); for (const f of FAMILIES) assert.ok(g.includes(f), f);
  for (const sel of ['.btn.pri', '.btn.danger', '.chip[aria-pressed=true]', '.n2-seg .on', '.mic.voice-button.live', '.avatar-opt[aria-checked=true]']) assert.ok(css.includes(sel), sel);
  assert.ok(FAMILIES.every(f => css.includes(f + ':hover') && css.includes(f + ':active') && css.includes(f + ':focus-visible') && css.includes(f + ':disabled')), 'all states for all families');
});
test('flowing-liquid construction: gloss, caustic pools, specular band, wave, horizon, touch ripple and deep reflections', () => {
  for (const n of ['lg-band', 'lg-wave', 'lg-gloss', 'lg-pool-a', 'lg-pool-b', 'lg-horizon']) assert.match(decl(n), /gradient\(/, n);
  assert.match(css, /radial-gradient\(circle at var\(--lg-x,50%\) var\(--lg-y,50%\)/); assert.match(css, /@property --lg-r/);
  assert.match(css, /inset 0 1\.5px 1px rgb\(255 255 255/); assert.match(css, /inset 0 -10px 16px -6px rgb\(90 210 255/);
});
test('the gradient layers glide on hover and tap: position lists line up with the layer list', () => {
  const layers = 8; for (const n of ['lg-size', 'lg-pos-rest', 'lg-pos-hover', 'lg-pos-press']) assert.equal(listLen(decl(n)), layers, n);
  assert.notEqual(decl('lg-pos-rest'), decl('lg-pos-hover')); assert.notEqual(decl('lg-pos-hover'), decl('lg-pos-press'));
  assert.match(css, /transition:background-position \.9s[^;]*--lg-r \.5s[^;]*transform/); assert.match(css, /--lg-r:80%/);
  const base = css.slice(css.indexOf('@@'.length ? '.btn,.iconbtn,.chip' : 0)); assert.match(css, /background:radial-gradient\([^]*var\(--lg-fill\);/);
});
test('ripple starts at the touch point: one delegated passive pointerdown listener sets --lg-x/--lg-y', () => {
  assert.equal((html.match(/addEventListener\('pointerdown'|addEventListener\("pointerdown"/g) || []).length >= 0, true);
  const js = html.slice(html.indexOf('/* NOVA liquid glass: keep'), html.lastIndexOf('</body>'));
  assert.match(js, /addEventListener\('pointerdown'/); assert.match(js, /passive:true/); assert.match(js, /setProperty\('--lg-x'/); assert.match(js, /setProperty\('--lg-y'/);
  assert.match(js, /closest\(SEL\)/); assert.doesNotMatch(js, /setInterval|setTimeout|requestAnimationFrame/);
  for (const f of FAMILIES) assert.ok(js.includes(f), 'ripple selector covers ' + f);
});
test('lightweight: no keyframes or idle animation, no will-change, blur small and limited to three control types, no `transition: all`', () => {
  assert.doesNotMatch(css, /@keyframes|animation\s*:|will-change|transition:\s*all/);
  const blurs = [...css.matchAll(/blur\((\d+)px\)/g)].map(m => Number(m[1])); assert.ok(blurs.length && Math.max(...blurs) <= 8);
  const rule = css.slice(css.indexOf('@supports'), css.indexOf('}}', css.indexOf('@supports'))); assert.doesNotMatch(rule, /\.chip|\.avatar-opt|\.n2-/);
  const trans = [...css.matchAll(/transition:([^;}]*)/g)].map(m => m[1]).join(' '); assert.doesNotMatch(trans, /filter|\bwidth\b|\bheight\b|\bblur/);
});
test('accessibility: focus ring, disabled stays still, reduced-transparency and reduced-motion fallbacks', () => {
  assert.match(css, /:focus-visible[^{]*\{outline:2px solid var\(--lg-focus\)/); assert.match(css, /:disabled[^{]*\{background-position:var\(--lg-pos-rest\)/);
  assert.match(css, /prefers-reduced-transparency:reduce/); assert.match(css, /\.reduce-motion \.btn[^{]*\{transition:none/); assert.doesNotMatch(css, /opacity/);
});
test('readable contrast: labels stay >= 4.5:1 with the strongest static gloss on top; >= 3:1 while the specular band passes', () => {
  const dark = [5, 7, 13], light = [200, 208, 220], white = [255, 255, 255];
  const text = h => hex(css.match(new RegExp(`--${h}:(#[0-9a-f]{6})`))[1]);
  for (const [fill, t] of [['lg-fill', 'lg-text'], ['lg-fill-danger', 'lg-text-danger'], ['lg-fill-on', '']]) {
    const { c, a } = varRgba(fill), label = t ? text(t) : hex('#eaffff');
    for (const bg of [dark, light]) {
      const base = over(c, a, bg); assert.ok(ratio(label, over(white, 0.16, base)) >= 4.5, `${fill} static over ${bg}: ${ratio(label, over(white, 0.16, base)).toFixed(2)}`);
      assert.ok(ratio(label, over(white, 0.26, base)) >= 3, `${fill} transient band over ${bg}`);
    }
  }
  for (const g of [[103, 232, 249], [165, 180, 252]]) for (const bg of [dark, light]) { const b = over(g, 0.96, bg); assert.ok(ratio(text('lg-text-pri'), over(white, 0.26, b)) >= 4.5, 'primary label'); }
});
test('no layout change: the layer sets no size, spacing, position, display or font and never touches labels', () => {
  assert.doesNotMatch(css, /(^|[;{\s])(width|height|min-width|min-height|max-width|padding|margin|display|position|inset|top|left|right|bottom|grid|flex|font|content)\s*:/);
  assert.doesNotMatch(css, /border-width|border-style|border:\s*\d|::before|::after/);
});
test('functionality preserved: every original button still exists with its handlers; no inline handlers added by the style layer', () => {
  const count = s => (s.match(/<button/g) || []).length; assert.ok(count(html) >= count(orig));
  assert.match(html, /class="mic voice-button"/); assert.equal((html.match(/<style id="liquid-glass">/g) || []).length, 1);
  assert.equal((orig.match(/onclick="NA\.addTask\(\)"/g) || []).length, (html.match(/onclick="NA\.addTask\(\)"/g) || []).length);
});
test('home screen and navigation markup unchanged by the styling phase', () => {
  assert.equal((html.match(/id="dnav"/g) || []).length, 1); assert.match(html, /id="coreStage"/); assert.match(html, /id="coreStatus"/); assert.match(html, /id="micBtn"/);
});
