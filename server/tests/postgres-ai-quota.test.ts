import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

const testUrl = process.env.TEST_DATABASE_URL;

test(
  'PostgreSQL distributed AI quota counter enforces an atomic shared limit under concurrency',
  { skip: !testUrl ? 'TEST_DATABASE_URL is not configured; requires the disposable PostgreSQL CI database.' : false },
  async () => {
    process.env.DATABASE_URL = testUrl!;
    process.env.PG_SSL = process.env.TEST_PG_SSL || 'false';

    const { runPostgresMigrations } = await import('../db/postgres/migrate.ts');
    const { getPostgresPool, closePostgresPool } = await import('../db/postgres/pool.ts');
    const migration = await runPostgresMigrations();
    assert.ok(
      migration.applied.includes('012_distributed_ai_quota') ||
      migration.skipped.includes('012_distributed_ai_quota'),
      '012_distributed_ai_quota must be registered and applied or already present'
    );

    const pool = await getPostgresPool();
    const key = randomBytes(32).toString('hex');
    try {
      const table = await pool.query<{ exists: string | null }>(
        "SELECT to_regclass('public.ai_quota_counters') AS exists"
      );
      assert.ok(table.rows[0]?.exists, 'quota counter table must exist');

      const attempts = await Promise.all(
        Array.from({ length: 40 }, () =>
          pool.query(
            `INSERT INTO ai_quota_counters(counter_key,window_started_at,requests,updated_at)
             VALUES($1,now(),1,now())
             ON CONFLICT(counter_key) DO UPDATE SET
               requests=ai_quota_counters.requests+1,
               updated_at=now()
             WHERE ai_quota_counters.requests < $2
             RETURNING requests`,
            [key, 10]
          )
        )
      );
      assert.equal(
        attempts.filter(result => result.rowCount === 1).length,
        10,
        'only the first ten concurrent increments may be accepted'
      );

      const stored = await pool.query<{ requests: number }>(
        'SELECT requests FROM ai_quota_counters WHERE counter_key=$1',
        [key]
      );
      assert.equal(Number(stored.rows[0]?.requests), 10, 'rejected increments must not exceed the configured limit');

      await pool.query(
        "UPDATE ai_quota_counters SET window_started_at=now()-interval '25 hours' WHERE counter_key=$1",
        [key]
      );
      const reset = await pool.query<{ requests: number }>(
        `INSERT INTO ai_quota_counters(counter_key,window_started_at,requests,updated_at)
         VALUES($1,now()-interval '25 hours',1,now())
         ON CONFLICT(counter_key) DO UPDATE SET
           window_started_at=CASE
             WHEN ai_quota_counters.window_started_at <= now()-interval '24 hours' THEN now()
             ELSE ai_quota_counters.window_started_at
           END,
           requests=CASE
             WHEN ai_quota_counters.window_started_at <= now()-interval '24 hours' THEN 1
             ELSE ai_quota_counters.requests+1
           END,
           updated_at=now()
         RETURNING requests`,
        [key]
      );
      assert.equal(Number(reset.rows[0]?.requests), 1, 'an expired 24-hour window must reset to one');
    } finally {
      await pool.query('DELETE FROM ai_quota_counters WHERE counter_key=$1', [key]);
      await closePostgresPool();
    }
  }
);
