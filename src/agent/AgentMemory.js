// User-approved memory + conversation context, backed by the existing NOVA stores (nova.mem / nova.msgs).
// Nothing is saved here without the PermissionManager approving it first (enforced in the memory tools).
const words = s => (String(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);

export class AgentMemory {
  constructor({ bridge, maxContext = 25 }) { this.bridge = bridge; this.maxContext = maxContext; }
  get enabled() { return !!this.bridge.getCfg().mem; }
  list() { return this.bridge.mem.list(); }
  add(text) { return this.bridge.mem.add(text); }
  remove(id) { return this.bridge.mem.remove(id); }
  find(query) { const q = words(query); return this.list().filter(m => q.length ? q.every(w => String(m.t).toLowerCase().includes(w)) : false); }
  history(n = 20) { return this.bridge.messages(n); }
  // Memories to send with an AI request. Small stores are sent whole (same as NOVA 1.x);
  // larger ones are reduced to the most relevant + most recent so prompts stay focused.
  context(query) {
    if (!this.enabled) return [];
    const all = this.list();
    if (all.length <= this.maxContext) return all.map(m => m.t);
    const q = new Set(words(query));
    const scored = all.map((m, i) => ({ m, i, s: words(m.t).filter(w => q.has(w)).length })).sort((a, b) => b.s - a.s || b.i - a.i);
    const pick = new Set(scored.slice(0, Math.max(1, this.maxContext - 5)).map(x => x.i));
    all.slice(-5).forEach((_, k) => pick.add(all.length - 1 - k));
    return all.filter((_, i) => pick.has(i)).map(m => m.t);
  }
}
