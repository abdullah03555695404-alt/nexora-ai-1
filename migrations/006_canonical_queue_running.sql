BEGIN;
-- Normalize legacy worker lease state to the single public running state.
UPDATE tasks SET state='running',updated_at=now() WHERE state='leased';
COMMIT;
