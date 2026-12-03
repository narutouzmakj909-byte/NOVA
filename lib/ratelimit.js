"use strict";
// Small in-memory sliding-window limiter (per client IP). Single-instance only; use a shared store if scaled out.
function rateLimit({ windowMs, max, message = "Codsiyo aad u badan. Fadlan wax yar sug.", now = () => Date.now() }) {
  const hits = new Map();
  const timer = setInterval(() => { const t = now(); for (const [k, v] of hits) if (v.reset <= t) hits.delete(k); }, Math.max(windowMs, 1000));
  if (timer.unref) timer.unref();
  const mw = (req, res, next) => {
    const key = req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
    const t = now();
    let h = hits.get(key);
    if (!h || h.reset <= t) { h = { count: 0, reset: t + windowMs }; hits.set(key, h); }
    h.count++;
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - h.count)));
    if (h.count > max) { res.set("Retry-After", String(Math.ceil((h.reset - t) / 1000))); return res.status(429).json({ error: message }); }
    next();
  };
  mw._hits = hits;
  return mw;
}
module.exports = { rateLimit };
