BEGIN;
-- Legacy lease state is no longer written; rollback does not downgrade active work.
COMMIT;
