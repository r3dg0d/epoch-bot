-- 016: Keep an issued Reddit hand-off locked until its signed code expires.
-- Rollback: restore the automatic pre-migration backup.
ALTER TABLE publication_deliveries ADD COLUMN handoff_expires_at INTEGER;

-- Earlier versions did not record issuance times. Conservatively protect outstanding hand-offs
-- through one signing window from this upgrade, and failed hand-offs from their last delivery update.
UPDATE publication_deliveries
SET handoff_expires_at = CASE
  WHEN status = 'awaiting-bridge' THEN unixepoch() * 1000 + 86400000
  ELSE updated_at + 86400000
END
WHERE platform = 'reddit' AND status IN ('awaiting-bridge', 'failed');
