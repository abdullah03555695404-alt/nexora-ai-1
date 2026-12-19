-- Rollback for 009_auth_schema.sql.
-- WARNING: this permanently deletes PostgreSQL auth users, sessions and admin configuration.
-- Export/verify required data before running. Execute only after application traffic is stopped.
BEGIN;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS admin_config;
COMMIT;
