import { notifyOpsAlert } from '../monitoring/alerts.ts';
import { Router } from 'express';
import { getPostgresPool } from '../db/postgres/pool.ts';

export const healthRoutes = Router();

healthRoutes.get('/health/live', (_req, res) => {
  res.status(200).json({ status: 'alive', service: 'nexora-ai', checkedAt: new Date().toISOString() });
});

healthRoutes.get('/health', async (_req, res) => {
  const checkedAt = new Date().toISOString();

  try {
    const pool = await getPostgresPool();
    const result = await pool.query<{
      version: string;
      database_time: string;
    }>(
      `SELECT current_setting('server_version') AS version,
              now()::text AS database_time`
    );

    res.status(200).json({
      status: 'ok',
      service: 'nexora-ai',
      database: 'connected',
      postgresVersion: result.rows[0]?.version ?? 'unknown',
      databaseTime: result.rows[0]?.database_time ?? null,
      checkedAt
    });
  } catch (error) {
    void notifyOpsAlert('database_health_degraded', error instanceof Error ? error.name : 'unknown database error');
    res.status(503).json({
      status: 'degraded',
      service: 'nexora-ai',
      database: 'unavailable',
      checkedAt
    });
  }
});
