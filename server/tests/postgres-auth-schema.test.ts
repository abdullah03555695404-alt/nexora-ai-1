import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';

const testUrl = process.env.TEST_DATABASE_URL;

test(
  'PostgreSQL 009 auth schema creates durable users, sessions, and admin_config',
  { skip: !testUrl ? 'TEST_DATABASE_URL is not configured; requires a disposable PostgreSQL 15+ database.' : false },
  async () => {
    process.env.DATABASE_URL = testUrl!;
    process.env.PG_SSL = process.env.TEST_PG_SSL || 'false';

    const { runPostgresMigrations } = await import('../db/postgres/migrate.ts');
    const { getPostgresPool, closePostgresPool } = await import('../db/postgres/pool.ts');
    const migration = await runPostgresMigrations();
    assert.ok(
      migration.applied.includes('009_auth_schema') || migration.skipped.includes('009_auth_schema'),
      '009_auth_schema must be registered and applied or already present'
    );

    const pool = await getPostgresPool();
    const suffix = randomUUID();
    const userId = `auth-schema-test-${suffix}`;
    const email = `${suffix}@example.invalid`;
    const tokenHash = createHash('sha256').update(randomUUID()).digest('hex');
    const configKey = `test-only-${suffix}`;

    try {
      const tables = await pool.query<{ table_name: string }>(
        "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','sessions','admin_config') ORDER BY table_name"
      );
      assert.deepEqual(tables.rows.map(row => row.table_name), ['admin_config', 'sessions', 'users']);

      await pool.query(
        "INSERT INTO users(id,email,name,password_hash,role,status) VALUES($1,$2,$3,$4,'member','active')",
        [userId, email, 'Auth Schema Integration', 'test-hash-not-a-credential']
      );
      await pool.query(
        'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'5 minutes\')',
        [tokenHash, userId]
      );
      await pool.query(
        'INSERT INTO admin_config(key,value) VALUES($1,$2)',
        [configKey, 'test-only-value']
      );

      const persisted = await pool.query<{ session_count: number; email: string }>(
        'SELECT (SELECT count(*)::int FROM sessions WHERE user_id=$1) AS session_count, email FROM users WHERE id=$1',
        [userId]
      );
      assert.equal(persisted.rows[0]?.session_count, 1);
      assert.equal(persisted.rows[0]?.email, email);

      const config = await pool.query<{ value: string }>(
        'SELECT value FROM admin_config WHERE key=$1',
        [configKey]
      );
      assert.equal(config.rows[0]?.value, 'test-only-value');

      await pool.query('DELETE FROM users WHERE id=$1', [userId]);
      const cascaded = await pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM sessions WHERE token_hash=$1',
        [tokenHash]
      );
      assert.equal(cascaded.rows[0]?.count, 0, 'deleting a user must revoke its sessions');
    } finally {
      await pool.query('DELETE FROM admin_config WHERE key=$1', [configKey]);
      await pool.query('DELETE FROM users WHERE id=$1', [userId]);
      await closePostgresPool();
    }
  }
);
