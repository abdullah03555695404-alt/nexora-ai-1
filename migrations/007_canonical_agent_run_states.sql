BEGIN;
ALTER TABLE company_agent_runs DROP CONSTRAINT IF EXISTS company_agent_runs_status_check;
UPDATE company_agent_runs SET status=CASE status
  WHEN 'done' THEN 'succeeded'
  WHEN 'retry' THEN 'retry_wait'
  WHEN 'blocked' THEN 'dead_letter'
  ELSE status END;
ALTER TABLE company_agent_runs ADD CONSTRAINT company_agent_runs_status_check
  CHECK(status IN ('queued','running','retry_wait','succeeded','failed','dead_letter'));
COMMIT;
