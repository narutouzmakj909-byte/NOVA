CREATE TABLE IF NOT EXISTS nouh_groups (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'NOUH AI SYSTEMS',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nouh_messages (
  id BIGSERIAL PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES nouh_groups(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  member_id TEXT,
  member_name TEXT,
  provider TEXT,
  model TEXT,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS nouh_messages_group_created_idx
  ON nouh_messages (group_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS nouh_group_memory (
  group_id TEXT PRIMARY KEY REFERENCES nouh_groups(id) ON DELETE CASCADE,
  summary TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO nouh_groups (id, title)
VALUES ('main', 'NOUH AI SYSTEMS')
ON CONFLICT (id) DO NOTHING;
