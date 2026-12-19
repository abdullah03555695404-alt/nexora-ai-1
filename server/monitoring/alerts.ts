import type {PgPool} from '../agents/postgresQueue.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';

const DEDUPE_MS = 5 * 60_000;

/** Atomically claim a global alert slot shared by every worker using PostgreSQL. */
export async function claimDistributedAlertSlot(
  pool: PgPool,
  event: string,
  intervalMs = DEDUPE_MS
): Promise<boolean> {
  const key = event.replace(/[^a-z0-9_.-]/gi, '_').slice(0, 80);
  if (!key || !Number.isSafeInteger(intervalMs) || intervalMs < 1000 || intervalMs > 24 * 60 * 60_000) {
    throw new Error('ALERT_THROTTLE_ARGUMENT_INVALID');
  }
  const sql = [
    'INSERT INTO ops_alert_throttle(alert_key,last_sent_at,updated_at) VALUES($1,now(),now())',
    'ON CONFLICT(alert_key) DO UPDATE SET last_sent_at=now(),updated_at=now()',
    "WHERE ops_alert_throttle.last_sent_at <= now()-($2::double precision * interval '1 millisecond')",
    'RETURNING alert_key'
  ].join(' ');
  const result = await pool.query<{alert_key: string}>(sql, [key, intervalMs]);
  return result.rowCount === 1;
}

/** Send a minimal operational alert. Never include request bodies, tokens, or provider secrets. */
export async function notifyOpsAlert(event: string, detail: string): Promise<void> {
  const safeEvent = event.replace(/[^a-z0-9_.-]/gi, '_').slice(0, 80);
  const safeDetail = detail.replace(/[\r\n\t]+/g, ' ')
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(access_token|refresh_token|page_access_token|api[_-]?key|secret|password)\s*[:=]\s*[^\s&,;]+/gi, '$1=[REDACTED]')
    .slice(0, 240);
  const raw = (process.env.NEXORA_ALERT_WEBHOOK_URL || '').trim();
  if (!raw) return;

  let url: URL;
  try {
    url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return;
  } catch {
    return;
  }

  // Fail closed if shared PostgreSQL throttling is unavailable; do not fall back
  // to per-process delivery, which could flood the webhook across replicas.
  let allowed = false;
  try {
    const pool = await getPostgresPool();
    allowed = await claimDistributedAlertSlot(pool, safeEvent, DEDUPE_MS);
  } catch {
    return;
  }
  if (!allowed) return;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '[NEXORA AI] ' + safeEvent + ': ' + safeDetail }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) process.stderr.write('[alerts] webhook delivery failed with HTTP ' + response.status + '\n');
  } catch {
    process.stderr.write('[alerts] webhook delivery failed\n');
  }
}
