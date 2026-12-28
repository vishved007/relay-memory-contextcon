-- Rebuildable SQLite read model. The JSON checkpoint remains authoritative.
CREATE TABLE IF NOT EXISTS ledger (
  seq INTEGER PRIMARY KEY, event TEXT NOT NULL, object_id TEXT NOT NULL,
  role TEXT NOT NULL, session_id TEXT NOT NULL, created_at TEXT NOT NULL,
  detail TEXT NOT NULL CHECK(json_valid(detail)),
  UNIQUE(event, object_id)
);
CREATE VIEW IF NOT EXISTS audit AS
SELECT seq, event, object_id, role, created_at, json_extract(detail,'$.title') AS title,
  json_extract(detail,'$.choice') AS choice, json_extract(detail,'$.reason') AS reason,
  json_extract(detail,'$.evidence_links') AS evidence
FROM ledger ORDER BY seq;
CREATE TABLE IF NOT EXISTS tools (
  session_id TEXT, ordinal INTEGER, name TEXT NOT NULL, detail TEXT,
  ms REAL CHECK(ms>=0), ok INTEGER NOT NULL, hits TEXT, PRIMARY KEY(session_id,ordinal)
);
