-- 013: EPOCH Forecasts — community predictions tied to research trackers, scored with the Brier score.
--
-- forecast_questions   binary questions with explicit resolution criteria and a close date; optionally tied to an
--                      EPOCH Intelligence tracker (ein_trackers.slug). Resolved only by staff, against a cited source.
-- forecast_predictions every probability a member submits (append-only history). Scoring is time-weighted over
--                      the open period, so early accurate forecasts count more than last-minute ones.
-- forecast_scores      per-member Brier score for each resolved question (0 = perfect, 0.25 = a constant 50%).
--
-- No money, no stakes: reputation only. Rollback: drop the three tables and
--   DELETE FROM schema_migrations WHERE version = 13;

CREATE TABLE forecast_questions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT    NOT NULL,
  tracker_slug      TEXT,
  title             TEXT    NOT NULL,
  criteria          TEXT    NOT NULL,
  close_at          INTEGER NOT NULL,
  status            TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'resolved', 'annulled')),
  outcome           INTEGER CHECK (outcome IN (0, 1)),
  resolution_source TEXT,
  resolution_note   TEXT,
  created_by        TEXT    NOT NULL,
  resolved_by       TEXT,
  channel_id        TEXT,
  message_id        TEXT,
  created_at        INTEGER NOT NULL,
  resolved_at       INTEGER
);
CREATE INDEX idx_forecast_questions_open ON forecast_questions (guild_id, status, close_at);
CREATE INDEX idx_forecast_questions_tracker ON forecast_questions (guild_id, tracker_slug);

CREATE TABLE forecast_predictions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES forecast_questions (id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL,
  probability REAL    NOT NULL CHECK (probability >= 0.01 AND probability <= 0.99),
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_forecast_predictions_q ON forecast_predictions (question_id, user_id, created_at);
CREATE INDEX idx_forecast_predictions_user ON forecast_predictions (user_id);

CREATE TABLE forecast_scores (
  question_id INTEGER NOT NULL REFERENCES forecast_questions (id) ON DELETE CASCADE,
  guild_id    TEXT    NOT NULL,
  user_id     TEXT    NOT NULL,
  brier       REAL    NOT NULL,
  final_p     REAL    NOT NULL,
  updates     INTEGER NOT NULL,
  PRIMARY KEY (question_id, user_id)
);
CREATE INDEX idx_forecast_scores_user ON forecast_scores (guild_id, user_id);
