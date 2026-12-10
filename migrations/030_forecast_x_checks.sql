CREATE TABLE forecast_x_checks (
  question_id INTEGER PRIMARY KEY REFERENCES forecast_questions(id) ON DELETE CASCADE,
  checked_at INTEGER NOT NULL,
  next_check_at INTEGER NOT NULL
);

CREATE TABLE forecast_x_leads (
  question_id INTEGER NOT NULL REFERENCES forecast_questions(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL,
  url TEXT NOT NULL,
  handle TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  designated INTEGER NOT NULL CHECK (designated IN (0,1)),
  PRIMARY KEY (question_id, post_id)
);
