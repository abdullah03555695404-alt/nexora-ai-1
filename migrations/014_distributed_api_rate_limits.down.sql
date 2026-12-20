-- Rollback for 014_distributed_api_rate_limits.sql
BEGIN;
DROP TABLE IF EXISTS api_rate_limits;
COMMIT;
