BEGIN;
ALTER TABLE company_agent_runs DROP CONSTRAINT IF EXISTS company_agent_runs_status_check;
UPDATE company_agent_runs SET status=CASE status
  WHEN 'succeeded' THEN 'done'
  WHEN 'retry_wait' THEN 'retry'
  WHEN 'dead_letter' THEN 'blocked'
  ELSE status END;
ALTER TABLE company_agent_runs ADD CONSTRAINT company_agent_runs_status_check
  CHECK(status IN ('queued','running','retry','failed','done','blocked'));
COMMIT;
