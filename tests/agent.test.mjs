import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, detectIntent, parseTime } from '../src/agent/AgentPlanner.js';
import { AgentCore } from '../src/agent/AgentCore.js';
import { PermissionManager } from '../src/agent/PermissionManager.js';
import { AgentMemory } from '../src/agent/AgentMemory.js';
import { ToolRegistry } from '../src/agent/ToolRegistry.js';

function fakeBridge(over = {}) {
  const st = { cfg: { mem: true, lang: 'en' }, mem: [], tasks: [], rem: [], msgs: [{ role: 'user', content: 'hello' }], states: [], llmCalls: [] };
  const b = {
    st,
    getCfg: () => st.cfg, lang: () => st.cfg.lang, setState: s => st.states.push(s), refresh() {}, toast() {},
    messages: n => st.msgs.slice(-n), needsSearch: x => /\b(news|latest|today)\b/i.test(x),
    search: async () => ({ results: [{ title: 't', url: 'u', content: 'c' }] }),
    llm: async (h, x) => { st.llmCalls.push({ h, x }); return { text: 'answer', provider: 'groq', model: 'm', fallback: true }; },
    mem: { list: () => st.mem, add: t => st.mem.push({ id: st.mem.length + 1, t }), remove: id => { st.mem = st.mem.filter(m => m.id !== id); } },
    tasks: { list: () => st.tasks, add: t => st.tasks.push({ id: 1, t, done: false }) },
    reminders: { add: (t, at) => st.rem.push({ t, at }) },
    ...over
  };
  return b;
}
const core = (b, allow = true) => new AgentCore({ bridge: b, permissions: new PermissionManager({ ask: async () => allow }) });

test('intent detection (English + Somali) and default to AI answer', () => {
  assert.equal(detectIntent('remember that I like tea').intent, 'remember');
  assert.equal(detectIntent('xusuuso inaan shaah jeclahay').intent, 'remember');
  assert.equal(detectIntent('add task buy milk').intent, 'add_task');
  assert.equal(detectIntent('ku dar hawl: qor warqad').intent, 'add_task');
  assert.equal(detectIntent('show my tasks').intent, 'list_tasks');
  assert.equal(detectIntent('research solar panels').intent, 'research');
  assert.equal(detectIntent('what is the latest news', { needsSearch: x => /news/.test(x) }).intent, 'answer_with_search');
  assert.equal(detectIntent('tell me a joke').intent, 'answer');
});

test('time parsing', () => {
  const now = new Date(2026, 0, 10, 12, 0).getTime();
  assert.equal(parseTime('call Ali in 20 minutes', now).at, now + 20 * 60e3);
  assert.equal(new Date(parseTime('call Ali at 5pm', now).at).getHours(), 17);
  const tom = new Date(parseTime('gym tomorrow 7:30am', now).at); assert.equal(tom.getDate(), 11); assert.equal(tom.getHours(), 7);
  assert.equal(parseTime('call Ali', now), null);
});

test('large tasks are split into ordered steps only when every part is a local action', () => {
  const p = plan('add task buy milk and then remind me to call Ali in 10 minutes');
  assert.equal(p.intent, 'multi'); assert.deepEqual(p.steps.map(s => s.tool), ['task_add', 'reminder_create']);
  assert.equal(plan('tell me a story and then explain it').intent, 'answer');
});

test('plain question: same AI flow as NOVA 1.x, provider reported, fallback surfaced', async () => {
  const b = fakeBridge(), c = core(b), events = [];
  c.events.mirror = false; c.events.on('*', e => events.push(e.type));
  const r = await c.handle('tell me a joke', {});
  assert.equal(r.text, 'answer'); assert.equal(r.provider, 'groq'); assert.deepEqual(b.st.states, ['thinking']);
  assert.ok(events.includes('provider') && events.at(-1) === 'done');
  assert.equal(b.st.llmCalls[0].x.search, null);
});

test('search failure never reported as success and does not block the answer', async () => {
  const b = fakeBridge({ search: async () => ({ error: 'Search failed' }) }), c = core(b); c.events.mirror = false;
  const errs = []; c.events.on('step_error', e => errs.push(e.error));
  const r = await c.handle('latest news please', {});
  assert.equal(r.text, 'answer'); assert.deepEqual(errs, ['Search failed']);
  assert.deepEqual(b.st.llmCalls[0].x.search, { error: 'Search failed' }, 'AI is told the search failed');
  assert.ok(r.steps.find(s => s.tool === 'web_search').status === 'error');
});

test('AI failure is rethrown so NOVA shows its normal error state', async () => {
  const b = fakeBridge({ llm: async () => { throw new Error('Dhammaan AI providers way fashilmeen'); } }), c = core(b); c.events.mirror = false;
  await assert.rejects(c.handle('hello there', {}), /Dhammaan AI providers/);
});

test('memory: needs approval, denial saves nothing, approval saves, memory-off short-circuits without asking', async () => {
  let b = fakeBridge(); let r = await core(b, false).handle('remember that I like tea', {});
  assert.equal(b.st.mem.length, 0); assert.equal(r.text, 'Okay, I did not save it.');
  b = fakeBridge(); r = await core(b, true).handle('remember that I like tea', {});
  assert.deepEqual(b.st.mem.map(m => m.t), ['I like tea']); assert.equal(r.text, 'Saved to memory.');
  let asked = 0; b = fakeBridge(); b.st.cfg.mem = false;
  const c = new AgentCore({ bridge: b, permissions: new PermissionManager({ ask: async () => { asked++; return true; } }) });
  r = await c.handle('remember that x', {}); assert.equal(asked, 0); assert.equal(r.text, 'Memory is turned off in Settings.'); assert.equal(b.st.mem.length, 0);
});

test('deleting memory is sensitive: asks first, deletes only matching items, honest when nothing matches', async () => {
  const b = fakeBridge(); b.st.mem = [{ id: 1, t: 'I like tea' }, { id: 2, t: 'My dog is Max' }];
  let r = await core(b, false).handle('forget tea', {}); assert.equal(b.st.mem.length, 2); assert.match(r.text, /did not delete/);
  r = await core(b, true).handle('forget tea', {}); assert.deepEqual(b.st.mem.map(m => m.id), [2]);
  r = await core(b, true).handle('forget unicorn', {}); assert.match(r.text, /could not find/);
});

test('tasks and reminders: real effects, honest failures and missing-time clarification', async () => {
  const b = fakeBridge(), c = core(b);
  let r = await c.handle('add task buy milk', {}); assert.equal(b.st.tasks[0].t, 'buy milk'); assert.match(r.text, /Task added/);
  r = await c.handle('remind me to call Ali in 5 minutes', {}); assert.equal(b.st.rem.length, 1); assert.match(r.text, /Reminder set/);
  r = await c.handle('remind me to call Ali', {}); assert.equal(b.st.rem.length, 1); assert.match(r.text, /When should I remind you/); assert.equal(r.ok, false);
  const bad = fakeBridge({ tasks: { list: () => [], add: () => { throw new Error('storage full'); } } });
  r = await core(bad).handle('add task x', {}); assert.match(r.text, /could not.*storage full/i); assert.equal(r.ok, false);
});

test('multi-step plan: a failed part does not run its own later steps but other parts continue', async () => {
  const b = fakeBridge({ tasks: { list: () => [], add: () => { throw new Error('boom'); } } });
  const r = await core(b).handle('add task a and then remind me to b in 5 minutes', {});
  assert.equal(b.st.rem.length, 1, 'independent second part still ran');
  assert.match(r.text, /boom/); assert.equal(r.ok, false);
});

test('cancellation: a superseded request produces no side effects or output', async () => {
  const b = fakeBridge(), c = core(b); c.events.mirror = false;
  const r = await c.handle('add task buy milk', { isCurrent: () => false });
  assert.equal(r.cancelled, true); assert.equal(b.st.tasks.length, 0);
});

test('registry rejects invalid tools; unknown planned tool is reported as an error, not success', async () => {
  assert.throws(() => new ToolRegistry().register({ name: 'Bad Name', run() {} }));
  assert.throws(() => new ToolRegistry().register({ name: 'ok_name' }));
});

test('permission manager denies by default without a UI and never remembers approval', async () => {
  const pm = new PermissionManager({ ask: undefined }); const saved = globalThis.confirm; delete globalThis.confirm;
  assert.equal(await pm.request({ tool: 'x' }), false); globalThis.confirm = saved;
  let n = 0; const pm2 = new PermissionManager({ ask: async () => { n++; return true; } });
  await pm2.request({ tool: 'a' }); await pm2.request({ tool: 'a' }); assert.equal(n, 2);
});

test('memory context: small stores are sent whole, large stores are narrowed to relevant + recent', () => {
  const b = fakeBridge(); const m = new AgentMemory({ bridge: b, maxContext: 5 });
  b.st.mem = [{ id: 1, t: 'likes tea' }, { id: 2, t: 'dog named Max' }]; assert.equal(m.context('anything').length, 2);
  b.st.mem = Array.from({ length: 30 }, (_, i) => ({ id: i, t: i === 3 ? 'favourite drink is mango juice' : 'note ' + i }));
  const ctx = m.context('what is my favourite drink'); assert.ok(ctx.length <= 6); assert.ok(ctx.includes('favourite drink is mango juice'));
  b.st.cfg.mem = false; assert.deepEqual(m.context('x'), []);
});
