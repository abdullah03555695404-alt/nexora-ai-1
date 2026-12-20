import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

const testUrl = process.env.TEST_DATABASE_URL;

test(
  'PostgreSQL authentication rate limit is shared and atomic across concurrent instances',
  { skip: !testUrl ? 'TEST_DATABASE_URL is not configured; requires the disposable PostgreSQL CI database.' : false },
  async () => {
    process.env.DATABASE_URL = testUrl!;
    process.env.PG_SSL = process.env.TEST_PG_SSL || 'false';

    const { runPostgresMigrations } = await import('../db/postgres/migrate.ts');
    const { getPostgresPool, closePostgresPool } = await import('../db/postgres/pool.ts');
    const migration = await runPostgresMigrations();
    assert.ok(
      migration.applied.includes('011_distributed_auth_rate_limit') ||
      migration.skipped.includes('011_distributed_auth_rate_limit'),
      '011_distributed_auth_rate_limit must be registered and applied or already present'
    );

    const pool = await getPostgresPool();
    const actorKeyHash = randomBytes(32).toString('hex');
    try {
      const table = await pool.query<{ exists: string | null }>(
        "SELECT to_regclass('public.auth_rate_limits') AS exists"
      );
      assert.ok(table.rows[0]?.exists, 'shared authentication rate-limit table must exist');

      const attempts = await Promise.all(
        Array.from({ length: 40 }, () =>
          pool.query(
            `INSERT INTO auth_rate_limits(actor_key_hash,window_started_at,attempts,updated_at)
             VALUES($1,date_trunc('minute',now()),1,now())
             ON CONFLICT(actor_key_hash) DO UPDATE SET
               window_started_at=CASE
                 WHEN auth_rate_limits.window_started_at <= now()-interval '1 minute'
                 THEN date_trunc('minute',now())
                 ELSE auth_rate_limits.window_started_at
               END,
               attempts=CASE
                 WHEN auth_rate_limits.window_started_at <= now()-interval '1 minute'
                 THEN 1
                 ELSE auth_rate_limits.attempts+1
               END,
               updated_at=now()
             WHERE auth_rate_limits.window_started_at <= now()-interval '1 minute'
                OR auth_rate_limits.attempts < 15
             RETURNING attempts`,
            [actorKeyHash]
          )
        )
      );

      assert.equal(
        attempts.filter(result => result.rowCount === 1).length,
        15,
        'only the first fifteen concurrent authentication attempts may be accepted'
      );

      const stored = await pool.query<{ attempts: number }>(
        'SELECT attempts FROM auth_rate_limits WHERE actor_key_hash=$1',
        [actorKeyHash]
      );
      assert.equal(Number(stored.rows[0]?.attempts), 15, 'rejected attempts must not increase the shared counter');

      await pool.query(
        "UPDATE auth_rate_limits SET window_started_at=now()-interval '2 minutes' WHERE actor_key_hash=$1",
        [actorKeyHash]
      );
      const reset = await pool.query<{ attempts: number }>(
        `INSERT INTO auth_rate_limits(actor_key_hash,window_started_at,attempts,updated_at)
         VALUES($1,date_trunc('minute',now()),1,now())
         ON CONFLICT(actor_key_hash) DO UPDATE SET
           window_started_at=CASE
             WHEN auth_rate_limits.window_started_at <= now()-interval '1 minute'
             THEN date_trunc('minute',now())
             ELSE auth_rate_limits.window_started_at
           END,
           attempts=CASE
             WHEN auth_rate_limits.window_started_at <= now()-interval '1 minute'
             THEN 1
             ELSE auth_rate_limits.attempts+1
           END,
           updated_at=now()
         WHERE auth_rate_limits.window_started_at <= now()-interval '1 minute'
            OR auth_rate_limits.attempts < 15
         RETURNING attempts`,
        [actorKeyHash]
      );
      assert.equal(Number(reset.rows[0]?.attempts), 1, 'an expired one-minute window must reset to one');
    } finally {
      await pool.query('DELETE FROM auth_rate_limits WHERE actor_key_hash=$1', [actorKeyHash]);
      await closePostgresPool();
    }
  }
);
