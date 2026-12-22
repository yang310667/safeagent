-- SafeAgent 公開交流留言板資料表（Cloudflare D1 / SQLite）
CREATE TABLE IF NOT EXISTS guestbook_messages (
  id TEXT PRIMARY KEY,
  author_name TEXT NOT NULL,
  affiliation TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '一般留言',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_guestbook_created_at
  ON guestbook_messages (created_at DESC);
