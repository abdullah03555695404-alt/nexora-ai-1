-- Rollback for 012_distributed_ai_quota.sql
BEGIN;
DROP TABLE IF EXISTS ai_quota_counters;
COMMIT;
