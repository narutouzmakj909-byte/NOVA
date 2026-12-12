import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createRouter, PROVIDER_ORDER, DEFAULT_MODELS } = require('../lib/providers.js');

const ok = body => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
const bad = (status, h = {}) => ({ ok: false, status, headers: new Headers(h), json: async () => ({ error: { message: 'SECRET-UPSTREAM-DETAIL' } }) });
const oai = text => ok({ choices: [{ message: { content: text } }] });
const allKeys = Object.fromEntries(PROVIDER_ORDER.map(p => [p, 'k-' + p]));
const mk = (fetchImpl, keys = allKeys, extra = {}) => createRouter({ keys, fetchImpl, sleep: async () => {}, ...extra });

test('defaults and provider order are unchanged from NOVA 1.x', () => {
  assert.deepEqual(PROVIDER_ORDER, ['openrouter', 'openai', 'claude', 'gemini', 'deepseek', 'groq', 'apinex']);
  assert.equal(DEFAULT_MODELS.groq, 'openai/gpt-oss-120b');
  assert.equal(DEFAULT_MODELS.apinex, 'auto');
  assert.equal(DEFAULT_MODELS.claude, 'claude-haiku-5-5');
});

test('preferred provider answers first, response shape is backward compatible', async () => {
  const r = mk(async url => { assert.match(url, /openrouter/); return oai('hi'); });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter' });
  assert.equal(out.text, 'hi'); assert.equal(out.provider, 'openrouter'); assert.equal(out.fallback, false); assert.equal(out.requestedProvider, 'openrouter');
});

test('falls back through providers; requested model only used for the first provider', async () => {
  const seen = [];
  const r = mk(async (url, init) => {
    seen.push({ url, model: JSON.parse(init.body).model });
    if (url.includes('openrouter')) return bad(401);
    return oai('from openai');
  });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter', model: 'custom/model', allowFallback: true });
  assert.equal(out.provider, 'openai'); assert.equal(out.fallback, true);
  assert.equal(seen[0].model, 'custom/model'); assert.equal(seen[1].model, 'gpt-4o-mini');
});

test('skips providers without keys and reports normalized failures without leaking upstream text', async () => {
  const r = mk(async () => bad(500), { openrouter: 'k', claude: 'k' });
  await assert.rejects(r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'auto' }), e => {
    assert.ok(e.failures.some(f => f.startsWith('openai: no_api_key')));
    assert.ok(e.failures.some(f => f.startsWith('openrouter: upstream_error')));
    assert.ok(!JSON.stringify(e.failures).includes('SECRET-UPSTREAM-DETAIL'));
    return true;
  });
});

test('retries once on 429 then succeeds on the same provider', async () => {
  let n = 0, slept = 0;
  const r = mk(async () => (++n === 1 ? bad(429, { 'retry-after': '1' }) : oai('ok')), allKeys, { sleep: async ms => { slept = ms; } });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'groq' });
  assert.equal(out.provider, 'groq'); assert.equal(n, 2); assert.equal(slept, 1000);
  assert.equal(r.stats.groq.failures, 0);
});

test('auth errors are not retried; timeouts are normalized', async () => {
  let n = 0;
  const r = mk(async () => { n++; return bad(403); }, { openai: 'k' });
  await assert.rejects(r.call('openai', [{ role: 'user', content: 'x' }], 's'), e => e.code === 'auth_failed');
  assert.equal(n, 1);
  const r2 = mk(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }, { openai: 'k' });
  await assert.rejects(r2.call('openai', [{ role: 'user', content: 'x' }], 's'), e => e.code === 'timeout');
});

test('claude and gemini request shapes; gemini key is in a header, never in the URL', async () => {
  const calls = {};
  const r = mk(async (url, init) => {
    if (url.includes('anthropic')) { calls.claude = { url, init }; return ok({ content: [{ text: 'c' }] }); }
    calls.gemini = { url, init }; return ok({ candidates: [{ content: { parts: [{ text: 'g' }] } }] });
  });
  assert.equal((await r.call('claude', [{ role: 'user', content: 'x' }], 's')).text, 'c');
  assert.equal((await r.call('gemini', [{ role: 'user', content: 'x' }], 's')).text, 'g');
  assert.equal(calls.claude.init.headers['x-api-key'], 'k-claude');
  assert.ok(!calls.gemini.url.includes('k-gemini') && !calls.gemini.url.includes('key='));
  assert.equal(calls.gemini.init.headers['x-goog-api-key'], 'k-gemini');
});

test('provider test performs a real request and does not treat a key as proof of connectivity', async () => {
  let called = 0;
  const r = mk(async () => { called++; return bad(401); });
  const t = await r.test('openai');
  assert.equal(called, 1); assert.equal(t.ok, false); assert.equal(t.code, 'auth_failed');
  assert.deepEqual(await mk(async () => oai('ok'), {}).test('openai'), { ok: false, code: 'no_api_key' });
  const good = await mk(async () => oai('ok')).test('groq');
  assert.equal(good.ok, true); assert.ok('latencyMs' in good);
});



test('APInex keeps cached free catalog when subscription returns HTTP failure', async () => {
  let modelCalls = 0;
  let subscriptionCalls = 0;

  const r = mk(async url => {
    if (url.endsWith('/models')) {
      modelCalls++;
      return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] });
    }
    if (url.endsWith('/subscription')) {
      subscriptionCalls++;
      return bad(503);
    }
    throw new Error('unexpected url');
  });

  const first = await r.listApinexFreeModels();
  const second = await r.listApinexFreeModels();

  assert.equal(first.available, true);
  assert.equal(second.available, true);
  assert.equal(second.cached, true);
  assert.equal(modelCalls, 1, 'cached catalog should be reused');
  assert.equal(subscriptionCalls, 2, 'failed subscription check should be retried');
});

test('APInex keeps cached free catalog when subscription request has a network failure', async () => {
  let modelCalls = 0;
  let subscriptionCalls = 0;

  const r = mk(async url => {
    if (url.endsWith('/models')) {
      modelCalls++;
      return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] });
    }
    if (url.endsWith('/subscription')) {
      subscriptionCalls++;
      throw new Error('simulated network failure');
    }
    throw new Error('unexpected url');
  });

  const first = await r.listApinexFreeModels();
  const second = await r.listApinexFreeModels();

  assert.equal(first.available, true);
  assert.equal(second.available, true);
  assert.equal(second.cached, true);
  assert.equal(modelCalls, 1, 'network failure must not discard cached catalog');
  assert.equal(subscriptionCalls, 2, 'unchecked subscription must be retried');
});

test('APInex rechecks subscription after 15 seconds and refreshes catalog after 5 minutes', async () => {
  let clock = 1_000_000;
  let modelCalls = 0;
  let subscriptionCalls = 0;

  const r = mk(async url => {
    if (url.endsWith('/models')) {
      modelCalls++;
      return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] });
    }
    if (url.endsWith('/subscription')) {
      subscriptionCalls++;
      return ok({ allowed: true, tokens_remaining: 10000 });
    }
    throw new Error('unexpected url');
  }, allKeys, { now: () => clock });

  await r.listApinexFreeModels();
  assert.equal(modelCalls, 1);
  assert.equal(subscriptionCalls, 1);

  clock += 14_999;
  const before15Seconds = await r.listApinexFreeModels();
  assert.equal(before15Seconds.cached, true);
  assert.equal(subscriptionCalls, 1, 'subscription should not be rechecked before 15 seconds');

  clock += 1;
  await r.listApinexFreeModels();
  assert.equal(subscriptionCalls, 2, 'subscription should be rechecked at 15 seconds');
  assert.equal(modelCalls, 1, 'catalog should still be cached');

  clock += 285_000;
  const after5Minutes = await r.listApinexFreeModels();
  assert.equal(after5Minutes.cached, undefined, 'expired catalog should be fetched again');
  assert.equal(modelCalls, 2, 'catalog should refresh at 5 minutes');
  assert.equal(subscriptionCalls, 3, 'subscription should be checked with refreshed catalog');
});

test('APInex discovers daily-free chat models and uses one gateway key', async () => {
  const seen = [];
  const r = mk(async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/models')) return ok({ data: [
      { id: 'free/gpt-6-luna', name: 'Free GPT 6 Luna', allowFree: true },
      { id: 'free/deepseek-v4.1-flash', name: 'Free DeepSeek', allowFree: true },
      { id: 'free/claude-opus-4.6', name: 'Subscription Claude', allowFree: false },
      { id: 'paid/gpt-6.1-sol', name: 'Paid GPT' },
      { id: 'free/jev-1.13', name: 'Decision only', allowFree: true }
    ] });
    if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 });
    return oai('APInex free response');
  });
  const catalog = await r.listApinexFreeModels();
  assert.deepEqual(catalog.models.map(x => x.id), ['free/gpt-6-luna', 'free/deepseek-v4.1-flash']);
  const out = await r.chat({ messages: [{ role: 'user', content: 'hello' }], system: 's', provider: 'apinex' });
  assert.equal(out.text, 'APInex free response');
  const request = seen.find(x => x.url.endsWith('/chat/completions'));
  assert.equal(request.url, 'https://api.apinex.bond/v1/chat/completions');
  assert.equal(request.init.headers.Authorization, 'Bearer k-apinex');
  assert.equal(JSON.parse(request.init.body).model, 'free/gpt-6-luna');
  assert.ok(!JSON.stringify(out).includes('k-apinex'));
  assert.equal(seen.filter(x => x.url.endsWith('/models')).length, 1);
});

test('APInex accepts only models explicitly marked allowFree true', async () => {
  const r = mk(async url => {
    if (url.endsWith('/models')) return ok({ data: [
      { id: 'free/gpt-6-luna' },
      { id: 'free/kimi-k3', allowFree: false },
      { id: 'free/deepseek-v4.1-flash', allow_free: true },
      { id: 'free/claude-opus-5-5', allowFree: true, chat: false },
      { id: 'free/jev-1.13', allowFree: true, type: 'decision' }
    ] });
    if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 });
    throw new Error('unexpected url');
  });

  const catalog = await r.listApinexFreeModels();
  assert.deepEqual(catalog.models.map(x => x.id), ['free/deepseek-v4.1-flash']);
});

test('APInex skips a model-specific unavailable free model but never rotates around 429 quota/rate limits', async () => {
  const seen = [];
  const r = mk(async (url, init) => {
    seen.push(url);
    if (url.endsWith('/models')) return ok({ data: [
      { id: 'free/gpt-6-luna', allowFree: true }, { id: 'free/deepseek-v4.1-flash', allowFree: true }
    ] });
    if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 });
    if (url.endsWith('/chat/completions')) {
      const model = JSON.parse(init.body).model;
      return model === 'free/gpt-6-luna' ? bad(404) : oai('second free model');
    }
    throw new Error('unexpected url');
  });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'apinex' });
  assert.equal(out.model, 'free/deepseek-v4.1-flash');

  const chatModels = [];
  const limited = mk(async (url, init) => {
    if (url.endsWith('/models')) return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }, { id: 'free/deepseek-v4.1-flash', allowFree: true }] });
    if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 });
    if (url.endsWith('/chat/completions')) {
      chatModels.push(JSON.parse(init.body).model);
      return bad(429);
    }
    throw new Error('unexpected url');
  });
  await assert.rejects(limited.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'apinex' }), e => e.message === 'all_providers_failed');
  assert.deepEqual(chatModels, ['free/gpt-6-luna'], '429 must stop immediately: no retry and no model rotation');
});

test('APInex streaming 429 stops immediately without retry or model rotation', async () => {
  const chatModels = [];
  const limited = mk(async (url, init) => {
    if (url.endsWith('/models')) {
      return ok({ data: [
        { id: 'free/gpt-6-luna', allowFree: true },
        { id: 'free/deepseek-v4.1-flash', allowFree: true }
      ] });
    }
    if (url.endsWith('/subscription')) {
      return ok({ allowed: true, tokens_remaining: 10000 });
    }
    if (url.endsWith('/chat/completions')) {
      chatModels.push(JSON.parse(init.body).model);
      return bad(429);
    }
    throw new Error('unexpected url');
  });

  await assert.rejects(
    limited.chatStream({
      messages: [{ role: 'user', content: 'x' }],
      system: 's',
      provider: 'apinex',
      onDelta: () => {}
    }),
    e => e.message === 'all_providers_failed'
  );

  assert.deepEqual(
    chatModels,
    ['free/gpt-6-luna'],
    'streaming 429 must stop immediately: no retry and no model rotation'
  );
});

test('APInex daily allowance exhaustion stops before chat requests', async () => {
  let chatCalls = 0;
  const r = mk(async url => {
    if (url.endsWith('/models')) return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] });
    if (url.endsWith('/subscription')) return ok({ allowed: false, tokens_remaining: 0 });
    if (url.endsWith('/chat/completions')) { chatCalls++; return oai('should not happen'); }
    throw new Error('unexpected url');
  });
  const result = await r.listApinexFreeModels();
  assert.equal(result.reason, 'free_allowance_exhausted');
  assert.equal(chatCalls, 0);
});

test('selected provider rate limit falls through to APInex when explicit fallback is enabled', async () => {
  const seen = [];
  const keys = { openrouter: 'k-openrouter', apinex: 'k-apinex' };
  const r = mk(async (url, init) => {
    seen.push(url);
    if (url.includes('openrouter')) return bad(429);
    if (url.endsWith('/models')) return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] });
    if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 });
    return oai('APInex recovered');
  }, keys);
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter', allowFallback: true });
  assert.equal(out.provider, 'apinex');
  assert.equal(out.fallback, true);
  assert.ok(seen.includes('https://api.apinex.bond/v1/chat/completions'));
});

test('APInex is attempted as the final automatic fallback when earlier providers are unavailable', async () => {
  const seen = [];
  const keys = { apinex: 'k-apinex' };
  const r = mk(async (url, init) => { seen.push(url); if (url.endsWith('/models')) return ok({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] }); if (url.endsWith('/subscription')) return ok({ allowed: true, tokens_remaining: 10000 }); return oai('via APInex'); }, keys);
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'auto' });
  assert.equal(out.provider, 'apinex');
  assert.equal(out.fallback, true);
  assert.deepEqual(seen, ['https://api.apinex.bond/v1/models', 'https://api.apinex.bond/v1/subscription', 'https://api.apinex.bond/v1/chat/completions']);
});

test('stats track requests, failures and latency; log lines contain no secrets', async () => {
  const lines = [];
  const r = mk(async () => oai('x'), allKeys, { log: l => lines.push(JSON.stringify(l)) });
  await r.call('groq', [{ role: 'user', content: 'x' }], 's');
  assert.equal(r.stats.groq.requests, 1); assert.ok(r.stats.groq.lastOkAt);
  assert.ok(!lines.join('').includes('k-groq'));
});

test('an explicitly selected provider is never silently replaced by another provider', async () => {
  const urls = [];
  const r = mk(async url => { urls.push(url); return bad(500); });
  await assert.rejects(r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter' }), e => e.message === 'all_providers_failed');
  assert.ok(urls.length >= 1 && urls.every(u => u.includes('openrouter')), 'only the selected provider is contacted');
});
