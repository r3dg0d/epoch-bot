-- 020: Keep ambiguous Reddit deliveries out of the automatic retry path.
-- Restore the pre-migration backup to roll back.
ALTER TABLE publication_deliveries RENAME TO publication_deliveries_old;
CREATE TABLE publication_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id INTEGER NOT NULL REFERENCES publication_drafts (id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('discord', 'bluesky', 'reddit', 'x', 'grivio')),
  draft_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'delivered', 'failed', 'awaiting-bridge', 'unsupported', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  external_id TEXT,
  external_url TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  handoff_expires_at INTEGER,
  UNIQUE (draft_id, platform)
);
INSERT INTO publication_deliveries SELECT * FROM publication_deliveries_old;
DROP TABLE publication_deliveries_old;
