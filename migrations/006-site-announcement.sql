CREATE TABLE IF NOT EXISTS site_announcements (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  content    TEXT NOT NULL DEFAULT '',
  is_active  INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id)
);

INSERT OR IGNORE INTO site_announcements (id, content, is_active)
VALUES (1, '小站运行中，欢迎参观 可以加友链', 1);
