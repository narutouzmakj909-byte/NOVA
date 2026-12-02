// NOVA Agent: input -> intent -> plan -> tools -> validated results -> response (voice + avatar react via events).
// Existing behaviour is preserved: unrecognised input is answered by the same /api/chat flow as NOVA 1.x.
import { AgentEvents } from './AgentEvents.js';
import { ToolRegistry } from './ToolRegistry.js';
import { PermissionManager } from './PermissionManager.js';
import { AgentMemory } from './AgentMemory.js';
import { AgentExecutor } from './AgentExecutor.js';
import { plan as makePlan } from './AgentPlanner.js';

const TXT = {
  en: {
    saved: 'Saved to memory.', notSaved: 'Okay, I did not save it.', memOff: 'Memory is turned off in Settings.',
    taskAdded: t => 'Task added: ' + t, noTasks: 'You have no open tasks.', tasks: l => 'Your open tasks:\n' + l,
    noMem: 'I have nothing saved in memory yet.', mems: l => 'Here is what you asked me to remember:\n' + l,
    forgotten: t => 'Deleted from memory: ' + t, noMatch: q => `I could not find a memory matching "${q}".`, notDeleted: 'Okay, I did not delete anything.',
    reminderSet: (t, at) => `Reminder set for ${new Date(at).toLocaleString()}: ${t}. It fires while NOVA is open.`,
    askTime: 'When should I remind you? For example: "remind me to call Ali at 5pm" or "in 20 minutes".',
    failed: (what, why) => `I could not ${what}: ${why}`, partial: 'Some steps did not finish:'
  },
  so: {
    saved: 'Waa la kaydiyay xusuustaada.', notSaved: 'Hagaag, ma kaydin.', memOff: 'Xusuustu way damisan tahay (Settings).',
    taskAdded: t => 'Hawsha waa lagu daray: ' + t, noTasks: 'Hawlo furan ma haysid.', tasks: l => 'Hawlahaaga furan:\n' + l,
    noMem: 'Weli wax xusuus ah ma kaydsana.', mems: l => 'Waxaad i weydiisay inaan xasuusto:\n' + l,
    forgotten: t => 'Xusuustii waa la tirtiray: ' + t, noMatch: q => `Xusuus la mid ah "${q}" ma helin.`, notDeleted: 'Hagaag, waxba ma tirtirin.',
    reminderSet: (t, at) => `Xasuusin waa la dejiyay ${new Date(at).toLocaleString()}: ${t}. Waxay ogaysiisaa inta NOVA furan tahay.`,
    askTime: 'Goorma ayaan ku xasuusiyaa? Tusaale: "ila xasuuso inaan Cali wacdo berri 5pm" ama "in 20 minutes".',
    failed: (what, why) => `Ma awoodin inaan ${what}: ${why}`, partial: 'Tallaabooyin qaar ma dhammaan:'
  }
};

export function createDefaultTools(bridge, memory, tx) {
  const reg = new ToolRegistry();
  const fail = (e, cause) => ({ ok: false, error: (e && e.message) || String(e), cause });
  reg.register({
    name: 'web_search', description: 'Search the web (Tavily via backend)', timeoutMs: 30000,
    async run({ q }) {
      const r = await bridge.search(q);
      if (!r || r.error) return fail(r && r.error ? r.error : 'Search failed');
      return { ok: true, data: { raw: r, results: r.results || [] }, summary: `${(r.results || []).length} results` };
    },
    validate: r => Array.isArray(r.data.results)
  });
  reg.register({
    name: 'llm_answer', description: 'Answer with the configured AI provider (with automatic fallback)', timeoutMs: 180000,
    async run({ prompt }, ctx) {
      const search = ctx.byTool.web_search && ctx.byTool.web_search.ok ? ctx.byTool.web_search.data.raw : (ctx.byTool.web_search ? { error: ctx.byTool.web_search.error } : null);
      bridge.setState('thinking');
      let history = memory.history(20);
      if (prompt) history = [...history.slice(0, -1), { role: 'user', content: prompt }];
      const query = history.length ? history[history.length - 1].content : '';
      const extra = { search };
      const mem = memory.context(query);
      if (memory.enabled) extra.memory = mem;
      let d;
      try { d = await bridge.llm(history, extra); } catch (e) { return fail(e, e); }
      if (!d || typeof d.text !== 'string' || !d.text.trim()) return fail('The AI returned an empty answer');
      return { ok: true, data: { text: d.text, provider: d.provider, model: d.model, fallback: !!d.fallback, sources: search && search.results }, summary: `via ${d.provider}${d.fallback ? ' (fallback)' : ''}` };
    },
    validate: r => typeof r.data.text === 'string'
  });
  reg.register({
    name: 'memory_list', description: 'Read approved memories',
    async run() { const l = memory.list(); return { ok: true, data: { items: l }, summary: `${l.length} memories` }; }
  });
  reg.register({
    name: 'memory_add', description: 'Save something to memory', sensitive: true,
    describe: a => 'Save to memory?\n\n' + a.text,
    precheck: () => (memory.enabled ? null : { ok: true, data: { disabled: true }, summary: 'memory off' }),
    async run({ text }) {
      if (!memory.enabled) return { ok: true, data: { disabled: true }, summary: 'memory off' };
      memory.add(text);
      return { ok: true, data: { saved: true }, summary: 'saved' };
    }
  });
  reg.register({
    name: 'memory_delete', description: 'Delete a memory', sensitive: true,
    describe: a => 'Delete this memory?\n\n' + memory.find(a.query).map(m => m.t).join('\n'),
    precheck: a => (memory.find(a.query).length ? null : { ok: true, data: { none: true }, summary: 'no match' }),
    async run({ query }) {
      const found = memory.find(query);
      if (!found.length) return { ok: true, data: { none: true }, summary: 'no match' };
      found.forEach(m => memory.remove(m.id));
      return { ok: true, data: { deleted: found.map(m => m.t) }, summary: `${found.length} deleted` };
    }
  });
  reg.register({
    name: 'task_add', description: 'Add a task',
    async run({ text }) { bridge.tasks.add(text); bridge.refresh(); return { ok: true, data: { text }, summary: 'task added' }; }
  });
  reg.register({
    name: 'task_list', description: 'List open tasks',
    async run() { const l = bridge.tasks.list().filter(t => !t.done); return { ok: true, data: { items: l }, summary: `${l.length} open` }; }
  });
  reg.register({
    name: 'reminder_create', description: 'Create an in-app reminder',
    async run({ text, at }) {
      if (!Number.isFinite(at) || at < Date.now() - 1000) return fail('That time is in the past');
      bridge.reminders.add(text, at); bridge.refresh();
      return { ok: true, data: { text, at }, summary: 'reminder set' };
    }
  });
  reg.register({ name: 'need_clarification', description: 'Ask the user for missing details', async run() { return { ok: true, data: { clarify: true } }; } });
  return reg;
}

export class AgentCore {
  constructor({ bridge, permissions, registry } = {}) {
    this.bridge = bridge;
    this.events = new AgentEvents();
    this.memory = new AgentMemory({ bridge });
    this.permissions = permissions || new PermissionManager();
    this.registry = registry || createDefaultTools(bridge, this.memory);
    this.executor = new AgentExecutor({ registry: this.registry, permissions: this.permissions, events: this.events });
    this.running = null;
  }
  get tx() { return TXT[this.bridge.lang() === 'so' ? 'so' : 'en']; }

  async handle(text, { isCurrent = () => true } = {}) {
    const tx = this.tx;
    const plan = makePlan(text, { needsSearch: x => this.bridge.needsSearch(x) });
    this.events.emit('task_start', { task: text, intent: plan.intent });
    this.events.emit('plan', { steps: plan.steps.map(s => ({ id: s.id, tool: s.tool, label: s.label })) });
    const run = await this.executor.run(plan, { isCurrent });
    if (run.cancelled) { this.events.emit('done', { ok: false, cancelled: true }); return { text: '', cancelled: true, steps: run.steps }; }
    const by = run.ctx.byTool, steps = run.steps;

    // AI answer path: success -> text; failure -> rethrow so NOVA shows its normal error state (same as 1.x).
    const llm = steps.find(s => s.tool === 'llm_answer');
    if (llm) {
      if (llm.status !== 'done') {
        const e = by.llm_answer && by.llm_answer.cause instanceof Error ? by.llm_answer.cause : new Error(llm.error || 'AI request failed');
        this.events.emit('done', { ok: false, error: e.message });
        throw e;
      }
      const d = by.llm_answer.data;
      this.events.emit('provider', { provider: d.provider, model: d.model, fallback: d.fallback });
      this.events.emit('done', { ok: true, provider: d.provider });
      return { text: d.text, provider: d.provider, sources: d.sources, steps, ok: true, plan: plan.intent };
    }

    // Local-tool path: each line states what REALLY happened.
    const lines = []; let allOk = true;
    for (const s of steps) {
      const r = run.ctx.results[s.id] || {};
      if (s.status === 'skipped') { allOk = false; continue; }
      if (s.status === 'denied') { allOk = false; lines.push(s.tool === 'memory_delete' ? tx.notDeleted : tx.notSaved); continue; }
      if (s.status === 'error') { allOk = false; lines.push(tx.failed(s.label.toLowerCase(), s.error)); continue; }
      const st = plan.steps.find(p => p.id === s.id);
      const d = r.data || {};
      switch (s.tool) {
        case 'memory_add': lines.push(d.disabled ? tx.memOff : tx.saved); if (d.disabled) allOk = false; break;
        case 'memory_delete': lines.push(d.none ? tx.noMatch(st.args.query) : tx.forgotten(d.deleted.join('; '))); if (d.none) allOk = false; break;
        case 'task_add': lines.push(tx.taskAdded(d.text)); break;
        case 'task_list': lines.push(d.items.length ? tx.tasks(d.items.map(t => '• ' + t.t).join('\n')) : tx.noTasks); break;
        case 'memory_list': lines.push(d.items.length ? tx.mems(d.items.map(m => '• ' + m.t).join('\n')) : tx.noMem); break;
        case 'reminder_create': lines.push(tx.reminderSet(d.text, d.at)); break;
        case 'need_clarification': lines.push(tx.askTime); allOk = false; break;
        default: break;
      }
    }
    this.events.emit('done', { ok: allOk, localTool: true });
    return { text: lines.join('\n') || tx.failed('finish', 'no result'), provider: undefined, sources: null, steps, ok: allOk, plan: plan.intent };
  }
}
