"use strict";
// Minimal stand-in for Express/cors/dotenv so server.js route logic can be tested where real Express is not installed.
// It is NOT Express: it does not test express.static, body parsing or Express 5 routing. CI with real deps should add supertest.
function express() {
  const stack = [];
  const app = {
    stack, disable() {}, set() {}, listen() {},
    use(a, ...b) { stack.push(typeof a === "string" ? { path: a, prefix: true, fns: b } : { path: "/", prefix: true, fns: [a, ...b] }); },
    get(p, ...f) { stack.push({ method: "GET", path: p, fns: f }); },
    post(p, ...f) { stack.push({ method: "POST", path: p, fns: f }); },
    async handle(req) {
      const res = { code: 200, headers: {}, body: undefined, sent: false,
        set(k, v) { res.headers[k] = v; return res; }, status(c) { res.code = c; return res; }, type(t) { res.headers["Content-Type"] = t; return res; },
        json(b) { res.body = b; res.sent = true; return res; }, send(b) { res.body = b; res.sent = true; return res; }, sendFile(f) { res.file = f; res.sent = true; return res; } };
      req.headers = req.headers || {}; req.ip = req.ip || "9.9.9.9";
      const layers = stack.filter(l => (!l.method || l.method === req.method) && (l.prefix ? req.path.startsWith(l.path) : l.path === req.path));
      const chain = layers.flatMap(l => l.fns);
      let err = null;
      for (const fn of chain) {
        if (res.sent) break;
        const isErr = fn.length === 4;
        if (err && !isErr) continue; if (!err && isErr) continue;
        await new Promise(resolve => {
          const next = e => { if (e) err = e; resolve(); };
          try { const r = isErr ? fn(err, req, res, next) : fn(req, res, next); if (r && r.then) r.then(() => { if (res.sent) resolve(); }, e => { err = e; resolve(); }); if (res.sent) resolve(); } catch (e) { err = e; resolve(); }
        });
        if (err && fn.length === 4) err = null;
      }
      return res;
    }
  };
  return app;
}
express.json = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();
module.exports = express;
