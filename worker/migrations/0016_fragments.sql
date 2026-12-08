-- REVERIE：短篇随笔 / 诗文 / 思想的碎片集合。
-- 与 posts 解耦：一块碎片就是一段正文，不需要封面、阅读时长、标签。
CREATE TABLE IF NOT EXISTS fragments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published')),
  content_format TEXT NOT NULL DEFAULT 'md' CHECK(content_format IN ('md', 'html')),
  content_md TEXT,
  content_html TEXT NOT NULL,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fragments_status ON fragments(status);
