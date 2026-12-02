import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Runs the REAL turn() / speakAll() / stopSpeech() source from index.html against stubs,
// proving the agent path, the legacy fallback path and the voice delegation are wired correctly.
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const grab = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a > 0 && b > a, from); return html.slice(a, b); };
const src = grab('function stopSpeech()', 'function stopAll');

function run({ NOVA2, legacyLocal = () => null } = {}) {
  const log = []; const ctx = {
    window: { NOVA2 }, NOVA2, A: { gen: 0, busy: false, rec: null, voice: false, audio: null, abort: null }, cfg: { vol: 1, ttsProvider: 'elevenlabs', speakChat: true, speed: 1 },
    msgs: [],
    needsSearch: () => false, webSearch: async () => null, llm: async () => ({ text: 'legacy answer', provider: 'groq' }),
    setState: s => log.push(['state', s]), settle: () => log.push(['settle']), fail: e => log.push(['fail', e.message]), micUI() {}, listen() {},
    fetch: async () => { throw new Error('legacy voice path used'); }, API_BASE: '', Audio: class {}, URL, t: k => k, AbortController, Promise
  };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  // the extracted source defines add()/local(); replace them with observable stubs (the rest of turn() stays real)
  ctx.add = (role, content, extra) => log.push(['add', role, content, extra && extra.provider]); ctx.local = legacyLocal; ctx.llm = async () => ({ text: 'legacy answer', provider: 'groq' }); ctx.webSearch = async () => null;
  return { ctx, log };
}

test('turn(): with the agent present, the agent answers, provider is recorded, voice is delegated to VoiceEngine', async () => {
  const spoken = [];
  const NOVA2 = { agent: { handle: async (t) => ({ text: 'agent says hi', provider: 'openai', sources: [{ title: 's' }] }) }, voice: { speak: async (t) => { spoken.push(t); }, stop() {} } };
  const { ctx, log } = run({ NOVA2 });
  await vm.runInContext('turn("hello")', ctx);
  assert.deepEqual(log.find(l => l[0] === 'add' && l[1] === 'assistant'), ['add', 'assistant', 'agent says hi', 'openai']);
  assert.deepEqual(spoken, ['agent says hi']); assert.ok(log.some(l => l[0] === 'state' && l[1] === 'speaking')); assert.deepEqual(log.at(-1), ['settle']);
});

test('turn(): agent errors reach the normal error state (same UX as NOVA 1.x)', async () => {
  const NOVA2 = { agent: { handle: async () => { throw new Error('Dhammaan AI providers way fashilmeen'); } } };
  const { ctx, log } = run({ NOVA2 });
  await vm.runInContext('turn("hello")', ctx);
  assert.deepEqual(log.find(l => l[0] === 'fail'), ['fail', 'Dhammaan AI providers way fashilmeen']);
});

test('turn(): if NOVA 2.0 modules are absent, the original flow still works unchanged', async () => {
  const { ctx, log } = run({ NOVA2: undefined });
  ctx.cfg.vol = 0;   // skip speech
  await vm.runInContext('turn("hello")', ctx);
  assert.deepEqual(log.find(l => l[0] === 'add' && l[1] === 'assistant'), ['add', 'assistant', 'legacy answer', 'groq']);
  const r2 = run({ NOVA2: undefined, legacyLocal: () => 'Saved to memory.' });
  r2.ctx.cfg.vol = 0; await vm.runInContext('turn("remember x")', r2.ctx);
  assert.equal(r2.log.find(l => l[0] === 'add' && l[1] === 'assistant')[2], 'Saved to memory.');
});

test('stopSpeech() stops the VoiceEngine when present and does not throw when absent', () => {
  let stopped = 0; const { ctx } = run({ NOVA2: { voice: { stop: () => stopped++ } } });
  vm.runInContext('stopSpeech()', ctx); assert.equal(stopped, 1);
  const r = run({ NOVA2: undefined }); vm.runInContext('stopSpeech()', r.ctx);
});
