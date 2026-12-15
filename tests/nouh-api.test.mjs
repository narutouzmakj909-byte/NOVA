import test from 'node:test';
import assert from 'node:assert/strict';
import { MEMBERS, selectedMember } from '../lib/nouh-routes.js';

test('NOUH maps exactly six visible members to their own provider', () => {
  assert.deepEqual(Object.keys(MEMBERS), ['chatgpt', 'claude', 'gemini', 'deepseek', 'groq', 'nova']);
  assert.equal(MEMBERS.chatgpt.provider, 'openai');
  assert.equal(MEMBERS.nova.provider, 'openrouter');
});

test('NOUH directs a message to a single explicitly mentioned member and defaults to NOVA', () => {
  assert.equal(selectedMember('Hello @Claude, please review this').id, 'claude');
  assert.equal(selectedMember('Can @DeepSeek help?').id, 'deepseek');
  assert.equal(selectedMember('Hello group').id, 'nova');
});

test('NOUH POST route saves a user turn and requests one explicit provider without fallback', async () => {
  const { mountNouhRoutes } = await import('../lib/nouh-routes.js');
  const routes = {};
  const app = { get(path, ...handlers) { routes[`GET ${path}`] = handlers; }, post(path, ...handlers) { routes[`POST ${path}`] = handlers; } };
  const calls = [];
  const db = {
    configured: () => true,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('RETURNING id, role, content, created_at')) return { rows: [{ id: 1, role: 'user', content: params[1], created_at: new Date().toISOString() }] };
      if (sql.includes('SELECT role, content')) return { rows: [{ role: 'user', content: params[0] === 'main' ? 'Hi @Claude' : '' }] };
      if (sql.includes("role, member_id, member_name")) return { rows: [{ id: 2, role: 'assistant', member_id: 'claude', member_name: 'Claude', content: 'Hello', created_at: new Date().toISOString() }] };
      return { rows: [] };
    }
  };
  let providerArgs;
  const router = { async chat(args) { providerArgs = args; return { text: 'Hello', provider: 'claude', model: 'test-model' }; } };
  const keys = { openai: true, claude: true, gemini: true, deepseek: true, groq: true, openrouter: true };
  mountNouhRoutes(app, { router, keys, db });
  const handler = routes['POST /api/nouh/groups/:groupId/messages'].at(-1);
  const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
  await handler({ params: { groupId: 'main' }, body: { text: 'Hi @Claude' } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.reply.member_id, 'claude');
  assert.equal(providerArgs.provider, 'claude');
  assert.equal(providerArgs.allowFallback, false);
  assert.ok(calls.every(call => !call.sql.includes('SECRET')));
});

test('NOUH private access protects all three API routes', async () => {
  const { mountNouhRoutes } = await import('../lib/nouh-routes.js');
  const routes = {};
  const app = {
    get(path, ...handlers) { routes[`GET ${path}`] = handlers; },
    post(path, ...handlers) { routes[`POST ${path}`] = handlers; }
  };

  const expectedToken = 'a'.repeat(64);
  mountNouhRoutes(app, {
    router: {},
    keys: {},
    db: { configured: () => false },
    accessToken: expectedToken
  });

  const auth = routes['GET /api/nouh/status'][0];

  assert.equal(typeof auth, 'function');
  assert.equal(
    routes['GET /api/nouh/groups/:groupId/messages'][0],
    auth
  );
  assert.equal(
    routes['POST /api/nouh/groups/:groupId/messages'][0],
    auth
  );

  async function check(authorization) {
    const res = {
      code: 200,
      status(n) { this.code = n; return this; },
      json(body) { this.body = body; return this; }
    };
    let passed = false;

    auth(
      { get: () => authorization || '' },
      res,
      () => { passed = true; }
    );

    return { res, passed };
  }

  const missing = await check('');
  assert.equal(missing.res.code, 401);
  assert.equal(missing.passed, false);

  const wrong = await check('Bearer ' + 'b'.repeat(64));
  assert.equal(wrong.res.code, 401);
  assert.equal(wrong.passed, false);

  const valid = await check('Bearer ' + expectedToken);
  assert.equal(valid.res.code, 200);
  assert.equal(valid.passed, true);
});

test('NOUH private access fails closed when no server token is configured', async () => {
  const { mountNouhRoutes } = await import('../lib/nouh-routes.js');
  let middleware;
  const app = {
    get(_path, ...handlers) { middleware = handlers[0]; },
    post() {}
  };

  mountNouhRoutes(app, {
    router: {},
    keys: {},
    db: { configured: () => false },
    accessToken: ''
  });

  const res = {
    code: 200,
    status(n) { this.code = n; return this; },
    json(body) { this.body = body; return this; }
  };
  let passed = false;

  middleware(
    { get: () => 'Bearer ' + 'a'.repeat(64) },
    res,
    () => { passed = true; }
  );

  assert.equal(res.code, 503);
  assert.equal(passed, false);
});
