// Sensitive tools (saving/deleting memory, anything external, purchases, account changes) require a fresh,
// explicit user approval every time. There is no "always allow". With no UI available the answer is NO.
export class PermissionManager {
  constructor({ ask } = {}) {
    this.ask = ask || (msg => Promise.resolve(typeof confirm === 'function' ? confirm(msg) : false));
    this.history = [];
  }
  async request({ tool, summary }) {
    let granted = false;
    try { granted = !!(await this.ask(summary || `Allow NOVA to run "${tool}"?`)); } catch { granted = false; }
    this.history.push({ tool, granted, at: Date.now() });
    if (this.history.length > 100) this.history.shift();
    return granted;
  }
}
