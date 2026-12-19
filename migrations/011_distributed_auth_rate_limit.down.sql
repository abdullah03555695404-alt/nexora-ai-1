-- Rollback for 011_distributed_auth_rate_limit.sql
BEGIN;
DROP TABLE IF EXISTS auth_rate_limits;
COMMIT;
