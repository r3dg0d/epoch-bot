-- Community knowledge base for EPOCH Intelligence: research members add, split into searchable chunks.
-- Restore the pre-migration backup to roll back.
CREATE TABLE si_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  added_by TEXT,
  chunks INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX si_knowledge_guild ON si_knowledge (guild_id, created_at);

CREATE TABLE si_knowledge_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  doc_id INTEGER NOT NULL REFERENCES si_knowledge (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  content TEXT NOT NULL
);
CREATE INDEX si_knowledge_chunks_doc ON si_knowledge_chunks (doc_id);

-- Full-text index (BM25 ranking) over chunk text and the document title.
CREATE VIRTUAL TABLE si_knowledge_fts USING fts5(title, content, tokenize = 'porter unicode61');
