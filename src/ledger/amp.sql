-- Optional PostgreSQL design only. No AMP connection, provisioning or execution.
CREATE TABLE IF NOT EXISTS relay_ledger (
  project_id text NOT NULL, handoff_id text NOT NULL, seq bigint NOT NULL,
  event text NOT NULL, object_id text NOT NULL, role text NOT NULL,
  session_id text NOT NULL, created_at timestamptz NOT NULL, detail jsonb NOT NULL,
  PRIMARY KEY (project_id, handoff_id, seq),
  UNIQUE (project_id, handoff_id, event, object_id)
);
CREATE OR REPLACE VIEW relay_decision_audit AS
SELECT project_id, handoff_id, seq, created_at, role, object_id,
  detail->>'choice' AS choice, detail->>'reason' AS reason,
  detail->'alternatives' AS alternatives, detail->'evidence_links' AS evidence
FROM relay_ledger WHERE event='decision';

-- Example read, bind the three parameters in a PostgreSQL client.
-- SELECT * FROM relay_decision_audit
-- WHERE project_id=$1 AND handoff_id=$2 AND object_id=$3;
