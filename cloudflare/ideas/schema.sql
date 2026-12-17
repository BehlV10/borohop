-- BoroHop ideas board (Cloudflare D1)
-- Apply with: npx wrangler d1 execute borohop-ideas --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS ideas (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  details     TEXT    NOT NULL DEFAULT '',
  borough     TEXT    NOT NULL DEFAULT '',
  link        TEXT    NOT NULL DEFAULT '',
  name        TEXT    NOT NULL DEFAULT '',
  -- pending (awaiting an organizer) | open | planned | done | rejected
  status      TEXT    NOT NULL DEFAULT 'pending',
  event_url   TEXT    NOT NULL DEFAULT '',
  votes       INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS ideas_status_votes ON ideas (status, votes DESC);

-- One row per (idea, browser). voter_id is a random ID the site keeps in localStorage.
CREATE TABLE IF NOT EXISTS votes (
  idea_id   INTEGER NOT NULL REFERENCES ideas (id) ON DELETE CASCADE,
  voter_id  TEXT    NOT NULL,
  PRIMARY KEY (idea_id, voter_id)
);

-- Rate limiting. key = "<action>:<daily-salted IP hash>"; rows older than a day are pruned.
CREATE TABLE IF NOT EXISTS hits (
  key  TEXT    NOT NULL,
  at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_key_at ON hits (key, at);
