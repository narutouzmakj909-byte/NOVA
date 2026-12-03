// Deterministic intent detection + task planning (no extra AI call, so it is fast, free and testable).
// English and Somali phrases. Anything unrecognised becomes a normal AI answer, exactly like NOVA 1.x.
export const LOCAL_INTENTS = new Set(['remember', 'forget', 'add_task', 'list_tasks', 'recall', 'reminder']);

const RE = {
  remember: /^(?:remember|xusuuso)(?: that)?\s+(.+)/i,
  forget: /^(?:forget|delete (?:the )?memory|tir(?:tir)? xusuusta|illow)\s+(.+)/i,
  addTask: /^(?:add (?:a )?task|new task|ku dar hawl)[:\s]+(.+)/i,
  listTasks: /\b(?:my tasks|show (?:my )?tasks|list (?:my )?tasks|hawlahayga|hawlaha)\b/i,
  recall: /\b(?:what do you (?:remember|know about me)|show (?:my )?memor(?:y|ies)|maxaad xasuustaa|xusuustayda)\b/i,
  reminder: /^(?:remind me|set (?:a )?reminder|ila xasuuso|i xasuusi)\s*(?:to|inaan|in)?\s*(.+)/i,
  research: /^(?:research|investigate|baar|baaritaan)\s+(.+)/i,
  split: /\s+(?:and then|then|after that|kadib|markaas)\s+/i
};

// Returns { at (epoch ms), rest (text without the time phrase) } or null.
export function parseTime(text, now = Date.now()) {
  const s = String(text);
  let m;
  if ((m = s.match(/\b(?:in|kadib)\s+(\d{1,3})\s*(minutes?|mins?|min|daqiiq\w*|hours?|hrs?|hr|saac\w*|days?|maalm\w*)\b/i))) {
    const n = +m[1], u = m[2].toLowerCase();
    const ms = /^(h|saac)/.test(u) ? 3600e3 : /^(d|maalm)/.test(u) ? 86400e3 : 60e3;
    return { at: now + n * ms, rest: s.replace(m[0], '').trim() };
  }
  const clock = /(?:at|saacadda)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;
  if ((m = s.match(/\b(tomorrow|berri)\b\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i))) {
    return { at: atClock(now, +m[2], +(m[3] || 0), m[4], 1), rest: s.replace(m[0], '').trim() };
  }
  if ((m = s.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i))) {
    let at = atClock(now, +m[1], +(m[2] || 0), m[3], 0);
    if (at <= now) at += 86400e3;
    return { at, rest: s.replace(m[0], '').trim() };
  }
  void clock;
  return null;
}
function atClock(now, h, min, ap, addDays) {
  if (ap) { ap = ap.toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; }
  if (h > 23 || min > 59) return NaN;
  const d = new Date(now); d.setDate(d.getDate() + addDays); d.setHours(h, min, 0, 0);
  return d.getTime();
}

export function detectIntent(text, { needsSearch = () => false } = {}) {
  const t = String(text || '').trim();
  let m;
  if ((m = t.match(RE.remember))) return { intent: 'remember', args: { text: m[1].trim() } };
  if ((m = t.match(RE.forget))) return { intent: 'forget', args: { query: m[1].trim() } };
  if ((m = t.match(RE.addTask))) return { intent: 'add_task', args: { text: m[1].trim() } };
  if ((m = t.match(RE.reminder))) return { intent: 'reminder', args: { raw: m[1].trim() } };
  if (RE.listTasks.test(t) && t.length < 60) return { intent: 'list_tasks', args: {} };
  if (RE.recall.test(t) && t.length < 80) return { intent: 'recall', args: {} };
  if ((m = t.match(RE.research))) return { intent: 'research', args: { q: m[1].trim() } };
  if (needsSearch(t)) return { intent: 'answer_with_search', args: { q: t } };
  return { intent: 'answer', args: {} };
}

let seq = 0;
const step = (tool, label, args, extra = {}) => ({ id: `s${++seq}`, tool, label, args, ...extra });

function stepsFor(d, text, now) {
  switch (d.intent) {
    case 'remember': return [step('memory_add', 'Save to memory', { text: d.args.text })];
    case 'forget': return [step('memory_delete', 'Delete memory', { query: d.args.query })];
    case 'add_task': return [step('task_add', 'Add task', { text: d.args.text })];
    case 'list_tasks': return [step('task_list', 'List tasks', {})];
    case 'recall': return [step('memory_list', 'Read approved memories', {})];
    case 'reminder': {
      const tm = parseTime(d.args.raw, now);
      if (!tm || !Number.isFinite(tm.at)) return [step('need_clarification', 'Ask for a time', { kind: 'reminder_time' })];
      return [step('reminder_create', 'Create reminder', { text: tm.rest.replace(/^(to|inaan)\s+/i, '') || d.args.raw, at: tm.at })];
    }
    case 'research': return [
      step('web_search', 'Search the web', { q: d.args.q }, { continueOnError: true }),
      step('llm_answer', 'Summarize research', { prompt: `Research and summarize with sources: ${d.args.q}` }, { usesSearch: true })];
    case 'answer_with_search': return [
      step('web_search', 'Search the web', { q: d.args.q }, { continueOnError: true }),
      step('llm_answer', 'Write answer', {}, { usesSearch: true })];
    default: return [step('llm_answer', 'Write answer', {})];
  }
}

// Breaks "add task A and then remind me to B at 5pm" into ordered sub-plans. Only splits when EVERY part is a local action.
export function plan(text, { now = Date.now(), needsSearch } = {}) {
  const parts = String(text).split(RE.split).map(s => s.trim()).filter(Boolean);
  if (parts.length > 1) {
    const ds = parts.map(p => detectIntent(p, { needsSearch }));
    if (ds.every(d => LOCAL_INTENTS.has(d.intent))) {
      return { task: text, intent: 'multi', local: true, steps: ds.flatMap((d, i) => stepsFor(d, parts[i], now).map(s => ({ ...s, part: i }))) };
    }
  }
  const d = detectIntent(text, { needsSearch });
  return { task: text, intent: d.intent, local: LOCAL_INTENTS.has(d.intent), steps: stepsFor(d, text, now) };
}
