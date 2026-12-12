-- D1 schema for singaseong-visits. One row per page and Seoul date, plus one 'total' row per page.
CREATE TABLE IF NOT EXISTS visits (
  page  TEXT    NOT NULL,
  day   TEXT    NOT NULL,            -- 'YYYY-MM-DD' in Asia/Seoul, or 'total'
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (page, day)
);
