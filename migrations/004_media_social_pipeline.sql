BEGIN;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS scheduled_at timestamptz;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS policy_status text NOT NULL DEFAULT 'pending'
 CHECK(policy_status IN ('pending','passed','blocked','manual_review'));
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS policy_reasons jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS reviewed_by text;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS provider_response jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS social_posts_due_idx ON social_posts(tenant_id,available_at,created_at)
 WHERE status='approved';
CREATE INDEX IF NOT EXISTS media_jobs_due_idx ON media_jobs(tenant_id,available_at,created_at)
 WHERE status IN ('queued','retry_wait');
CREATE INDEX IF NOT EXISTS media_jobs_owner_idx ON media_jobs(tenant_id,status,created_at DESC);
COMMIT;
