// Minimal event bus for the agent. Every event is also mirrored to window as "nova:agent" so the avatar,
// activity panel and any future surface can react without importing the agent.
export class AgentEvents {
  constructor({ mirror = typeof window !== 'undefined' } = {}) { this.h = new Map(); this.mirror = mirror; this.log = []; }
  on(type, fn) { if (!this.h.has(type)) this.h.set(type, new Set()); this.h.get(type).add(fn); return () => this.h.get(type).delete(fn); }
  emit(type, detail = {}) {
    const ev = { type, at: Date.now(), ...detail };
    this.log.push(ev); if (this.log.length > 200) this.log.shift();
    for (const fn of [...(this.h.get(type) || []), ...(this.h.get('*') || [])]) { try { fn(ev); } catch (e) { console.warn('[agent] listener error', e); } }
    if (this.mirror) window.dispatchEvent(new CustomEvent('nova:agent', { detail: ev }));
  }
}
