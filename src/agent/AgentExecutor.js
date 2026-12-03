// Runs a plan step by step. A step is only "done" when the tool really returned ok AND the result passed validation.
// Failures, denials and timeouts are recorded as such; the executor never reports success it did not observe.
const withTimeout = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error('Tool timed out'), { code: 'timeout' })), ms);
  p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
});

export class AgentExecutor {
  constructor({ registry, permissions, events }) { this.registry = registry; this.permissions = permissions; this.events = events; }

  async run(plan, { isCurrent = () => true } = {}) {
    const ctx = { results: {}, byTool: {} };
    const out = [], failed = new Set();
    for (let i = 0; i < plan.steps.length; i++) {
      if (!isCurrent()) return { cancelled: true, steps: out, ctx };
      const s = plan.steps[i], tool = this.registry.get(s.tool);
      if (failed.has('all') || failed.has(s.part)) { out.push({ id: s.id, tool: s.tool, label: s.label, part: s.part, status: 'skipped', ok: false }); continue; }
      const rec = { id: s.id, tool: s.tool, label: s.label, part: s.part, status: 'running', index: i, total: plan.steps.length };
      out.push(rec);
      this.events.emit('step_start', { step: { ...rec } });

      const markFail = () => { if (!s.continueOnError) failed.add(s.part === undefined ? 'all' : s.part); };
      if (!tool) { this._fail(rec, 'Unknown tool', s); markFail(); continue; }
      let args = typeof s.args === 'function' ? s.args(ctx) : s.args;

      if (tool.precheck) { // lets a tool answer without bothering the user (e.g. memory is off, nothing to delete)
        const pre = tool.precheck(args, ctx);
        if (pre) { rec.status = 'done'; rec.ok = true; rec.summary = pre.summary || ''; ctx.results[s.id] = pre; ctx.byTool[s.tool] = pre; this.events.emit('step_done', { step: { ...rec } }); continue; }
      }
      if (tool.sensitive) {
        this.events.emit('permission', { tool: s.tool, label: s.label });
        const summary = tool.describe ? tool.describe(args, ctx) : undefined;
        const ok = await this.permissions.request({ tool: s.tool, summary });
        if (!ok) { rec.status = 'denied'; rec.ok = false; ctx.results[s.id] = { ok: false, denied: true }; ctx.byTool[s.tool] = ctx.results[s.id]; this.events.emit('step_error', { step: { ...rec }, error: 'Denied by user' }); markFail(); continue; }
      }
      try {
        const res = await withTimeout(Promise.resolve(tool.run(args, ctx)), tool.timeoutMs);
        if (!isCurrent()) return { cancelled: true, steps: out, ctx };
        if (!res || typeof res !== 'object' || res.ok !== true) { const e = (res && res.error) || 'Tool reported failure'; this._fail(rec, e, s, ctx, res && res.cause); markFail(); continue; }
        if (tool.validate && !tool.validate(res)) { this._fail(rec, 'Result failed validation', s, ctx); markFail(); continue; }
        rec.status = 'done'; rec.ok = true; rec.summary = res.summary || '';
        ctx.results[s.id] = res; ctx.byTool[s.tool] = res;
        this.events.emit('step_done', { step: { ...rec } });
      } catch (e) {
        if (!isCurrent()) return { cancelled: true, steps: out, ctx };
        this._fail(rec, e.message || String(e), s, ctx, e); markFail();
      }
    }
    return { cancelled: false, steps: out, ctx };
  }
  _fail(rec, error, step, ctx, cause) {
    rec.status = 'error'; rec.ok = false; rec.error = String(error).slice(0, 200); rec.cause = cause;
    if (ctx) { ctx.results[step.id] = { ok: false, error: rec.error, cause }; ctx.byTool[step.tool] = ctx.results[step.id]; }
    this.events.emit('step_error', { step: { ...rec, cause: undefined }, error: rec.error });
  }
}
