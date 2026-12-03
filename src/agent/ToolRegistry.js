// Only tools registered here can ever run. The model's text is never executed: it can only influence which
// registered tool the planner picks, and sensitive tools still need explicit user approval (PermissionManager).
export class ToolRegistry {
  constructor() { this.tools = new Map(); }
  register(tool) {
    if (!tool || !/^[a-z_]+$/.test(tool.name || '') || typeof tool.run !== 'function') throw new Error('Invalid tool definition');
    this.tools.set(tool.name, { sensitive: false, timeoutMs: 30000, validate: null, description: '', ...tool });
    return this;
  }
  has(name) { return this.tools.has(name); }
  get(name) { return this.tools.get(name) || null; }
  list() { return [...this.tools.values()].map(({ name, description, sensitive }) => ({ name, description, sensitive })); }
}
