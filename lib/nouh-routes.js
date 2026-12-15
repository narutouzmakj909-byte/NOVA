"use strict";

const MEMBERS = Object.freeze({
  chatgpt: { id: "chatgpt", name: "ChatGPT", provider: "openai", key: "openai" },
  claude: { id: "claude", name: "Claude", provider: "claude", key: "claude" },
  gemini: { id: "gemini", name: "Gemini", provider: "gemini", key: "gemini" },
  deepseek: { id: "deepseek", name: "DeepSeek", provider: "deepseek", key: "deepseek" },
  groq: { id: "groq", name: "Groq", provider: "groq", key: "groq" },
  nova: { id: "nova", name: "NOVA", provider: "openrouter", key: "openrouter" }
});
const safeFail = (res, status, error) => res.status(status).json({ error });
const cleanText = value => typeof value === "string" ? value.trim() : "";

function selectedMember(text) {
  const match = text.match(/@(chatgpt|claude|gemini|deepseek|groq|nova)\b/i);
  return MEMBERS[(match?.[1] || "nova").toLowerCase()];
}

const { timingSafeEqual } = require("node:crypto");

function mountNouhRoutes(app, { router, keys, db, rateLimit, accessToken }) {
  const expectedToken =
    typeof accessToken === "string" && /^[a-f0-9]{64}$/i.test(accessToken)
      ? accessToken
      : "";

  const requireAccess = (req, res, next) => {
    if (!expectedToken) {
      return safeFail(res, 503, "NOUH private access is not configured.");
    }

    const match = /^Bearer ([a-f0-9]{64})$/i.exec(
      req.get("authorization") || ""
    );

    if (!match) return safeFail(res, 401, "Unauthorized.");

    const expected = Buffer.from(expectedToken, "hex");
    const supplied = Buffer.from(match[1], "hex");

    if (!timingSafeEqual(expected, supplied)) {
      return safeFail(res, 401, "Unauthorized.");
    }

    next();
  };

  const limit = rateLimit ? rateLimit({ windowMs: 60000, max: 20 }) : (_req, _res, next) => next();

  app.get("/api/nouh/status", requireAccess, async (_req, res) => {
    let database = { configured: db.configured(), connected: false };
    if (database.configured) {
      try { await db.query("SELECT 1"); database.connected = true; }
      catch { database.error = "database_unavailable"; }
    }
    res.json({ database, members: Object.fromEntries(Object.entries(MEMBERS).map(([id, m]) => [id, Boolean(keys[m.key])])) });
  });

  app.get("/api/nouh/groups/:groupId/messages", requireAccess, async (req, res) => {
    const groupId = typeof req.params?.groupId === "string" && /^[a-z0-9_-]{1,40}$/i.test(req.params.groupId) ? req.params.groupId : "main";
    const limitCount = Math.max(1, Math.min(100, Number.parseInt(req.query?.limit, 10) || 60));
    try {
      await db.query("INSERT INTO nouh_groups (id, title) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING", [groupId, "NOUH AI SYSTEMS"]);
      const result = await db.query(
        "SELECT id, role, member_id, member_name, provider, model, content, created_at FROM nouh_messages WHERE group_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2",
        [groupId, limitCount]
      );
      res.json({ groupId, messages: result.rows.reverse() });
    } catch (error) {
      const status = error.code === "DB_NOT_CONFIGURED" ? 503 : 503;
      safeFail(res, status, error.code === "DB_NOT_CONFIGURED" ? "NOUH database is not configured." : "NOUH history is temporarily unavailable.");
    }
  });

  app.post("/api/nouh/groups/:groupId/messages", requireAccess, limit, async (req, res) => {
    const groupId = typeof req.params?.groupId === "string" && /^[a-z0-9_-]{1,40}$/i.test(req.params.groupId) ? req.params.groupId : "main";
    const text = cleanText(req.body?.text);
    if (!text || text.length > 4000) return safeFail(res, 400, "Message must contain 1–4000 characters.");
    const member = selectedMember(text);
    try {
      await db.query("INSERT INTO nouh_groups (id, title) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING", [groupId, "NOUH AI SYSTEMS"]);
      const userResult = await db.query(
        "INSERT INTO nouh_messages (group_id, role, content) VALUES ($1, 'user', $2) RETURNING id, role, content, created_at",
        [groupId, text]
      );
      if (!keys[member.key]) {
        return res.json({ userMessage: userResult.rows[0], reply: null, unavailable: member.id, note: `${member.name} API is not configured.` });
      }
      const historyResult = await db.query(
        "SELECT role, content FROM nouh_messages WHERE group_id = $1 ORDER BY created_at DESC, id DESC LIMIT 14",
        [groupId]
      );
      const history = historyResult.rows.reverse().map(row => ({ role: row.role, content: row.content }));
      const system = `You are ${member.name}, a member of NOUH AI SYSTEMS, a six-AI group discussion with ChatGPT, Claude, Gemini, DeepSeek, Groq and NOVA. Reply naturally and concisely. You are an AI assistant, not a human. Be respectful, useful and honest. Do not claim other members have spoken unless their messages appear in the conversation history. Reply in the user's language when clear.`;
      let output;
      try {
        output = await router.chat({ messages: history, system, provider: member.provider, allowFallback: false });
      } catch {
        return res.json({ userMessage: userResult.rows[0], reply: null, unavailable: member.id, note: `${member.name} could not reply. Check its API key and provider status.` });
      }
      const replyText = cleanText(output.text).slice(0, 4000);
      if (!replyText) return res.json({ userMessage: userResult.rows[0], reply: null, unavailable: member.id, note: `${member.name} returned an empty reply.` });
      const replyResult = await db.query(
        "INSERT INTO nouh_messages (group_id, role, member_id, member_name, provider, model, content) VALUES ($1, 'assistant', $2, $3, $4, $5, $6) RETURNING id, role, member_id, member_name, provider, model, content, created_at",
        [groupId, member.id, member.name, output.provider, output.model, replyText]
      );
      res.json({ userMessage: userResult.rows[0], reply: replyResult.rows[0] });
    } catch (error) {
      if (error.code === "DB_NOT_CONFIGURED") return safeFail(res, 503, "NOUH database is not configured.");
      safeFail(res, 503, "NOUH message could not be saved. Please try again.");
    }
  });
}

module.exports = { MEMBERS, selectedMember, mountNouhRoutes };
