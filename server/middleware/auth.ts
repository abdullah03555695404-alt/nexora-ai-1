import crypto from 'node:crypto';
import type http from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.ts';
import { db, getPersistentSessionSecret, type DbUser } from '../db/sqlite.ts';

export const SESSION_COOKIE_NAME = 'nexora_session';

export interface AuthContext {
  user: Omit<DbUser, 'password_hash'> | null;
  tokenHash: string | null;
  actorKey: string;
  role: 'guest' | 'member' | 'admin';
  authSource: 'bearer' | 'cookie' | 'ticket' | 'none';
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

function getEffectiveSessionSecret(): string {
  return env.sessionSecret || getPersistentSessionSecret();
}

export function parseCookies(cookieHeader?: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isSecureRequest(req: Request): boolean {
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto;
  return Boolean(req.secure || (typeof proto === 'string' && proto.split(',')[0].trim() === 'https'));
}

export function setSessionCookie(req: Request, res: Response, token: string, expiresAt: number): void {
  const maxAgeSec = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

const burstWindow = new Map<string, number[]>();
const authBurstWindow = new Map<string, number[]>();

interface WsTicketEntry {
  auth: AuthContext;
  expiresAt: number;
}
const wsTickets = new Map<string, WsTicketEntry>();

export function createWsTicket(auth: AuthContext): string {
  const now = Date.now();
  if (wsTickets.size > 500) {
    for (const [k, v] of wsTickets.entries()) {
      if (v.expiresAt <= now) wsTickets.delete(k);
    }
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  wsTickets.set(ticket, {
    auth,
    expiresAt: now + 45_000,
  });
  return ticket;
}

export function consumeWsTicket(ticket?: string | null): AuthContext | null {
  if (!ticket || !ticket.trim()) return null;
  const entry = wsTickets.get(ticket.trim());
  wsTickets.delete(ticket.trim());
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return {
    ...entry.auth,
    authSource: 'ticket',
  };
}

export function cleanupExpiredSessions(): void {
  try {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  } catch {
    // Ignore cleanup errors
  }
}

if (!(process.env.DATABASE_URL || '').trim()) cleanupExpiredSessions();

function pruneWindow(map: Map<string, number[]>, cutoff: number): void {
  if (map.size <= 500) return;
  for (const [key, timestamps] of map.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      map.delete(key);
    } else {
      map.set(key, active);
    }
  }
}

export async function rateLimitAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const actorKey = getActorKey(req);
  const now = Date.now();
  const oneMinuteAgo = now - 60_000;

  // In PostgreSQL mode, use an atomic shared counter so attempts are limited
  // across serverless instances. Only a one-way hash of the actor key is stored.
  if ((process.env.DATABASE_URL || '').trim()) {
    try {
      const actorKeyHash = crypto.createHash('sha256').update(actorKey).digest('hex');
      const { getPostgresPool } = await import('../db/postgres/pool.ts');
      const pool = await getPostgresPool();
      const result = await pool.query<{ attempts: number | string }>(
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
      if (result.rowCount !== 1) {
        res.setHeader('Retry-After', '60');
        res.status(429).json({
          error: 'Too many authentication attempts. Please wait a minute and try again.',
        });
        return;
      }
      next();
      return;
    } catch {
      // Fail closed: never fall back to a per-instance memory counter when
      // PostgreSQL is authoritative, or replicas could bypass the shared limit.
      res.status(503).json({ error: 'Authentication protection is temporarily unavailable.' });
      return;
    }
  }

  // Single-process compatibility mode for SQLite deployments.
  pruneWindow(authBurstWindow, oneMinuteAgo);
  const recent = (authBurstWindow.get(actorKey) || []).filter((ts) => ts > oneMinuteAgo);
  if (recent.length >= 15) {
    res.setHeader('Retry-After', '60');
        res.status(429).json({
      error: 'Too many authentication attempts. Please wait a minute and try again.',
    });
    return;
  }
  recent.push(now);
  authBurstWindow.set(actorKey, recent);
  next();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function hashToken(token: string): string {
  return crypto
    .createHmac('sha256', getEffectiveSessionSecret())
    .update(token)
    .digest('hex');
}

export function createSession(userId: string): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, now);
  return { token, expiresAt };
}

export function revokeSession(tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getActorKey(req: Request, userId?: string | null): string {
  if (userId) return `user:${userId}`;
  const trustedIp = (req.ip || req.socket?.remoteAddress || 'local').trim();
  return `ip:${trustedIp || 'local'}`;
}

export function isSameHostOrigin(headers: http.IncomingHttpHeaders, allowMissingOrigin = false): boolean {
  const originHeader = headers.origin;
  if (typeof originHeader !== 'string' || !originHeader.trim()) {
    return allowMissingOrigin;
  }
  const xfHost = headers['x-forwarded-host'];
  const hostHeader = (Array.isArray(xfHost) ? xfHost[0] : xfHost) || headers.host || '';
  if (!hostHeader) return false;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
    return originHost === expectedHost;
  } catch {
    return false;
  }
}

export function resolveAuthFromToken(
  token?: string | null,
  remoteAddr = 'local',
  authSource: 'bearer' | 'cookie' = 'bearer'
): AuthContext {
  let user: Omit<DbUser, 'password_hash'> | null = null;
  let tokenHash: string | null = null;

  if (token && token.trim()) {
    const candidateHash = hashToken(token.trim());
    const row = db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.status, u.daily_limit_override, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(candidateHash) as
      | (Omit<DbUser, 'password_hash'> & { expires_at: number })
      | undefined;

    if (row && row.expires_at > Date.now() && row.status !== 'disabled') {
      user = {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        status: row.status || 'active',
        daily_limit_override: row.daily_limit_override ?? null,
        created_at: row.created_at,
      };
      tokenHash = candidateHash;
    } else if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(candidateHash);
    }
  }

  return {
    user,
    tokenHash,
    actorKey: user?.id ? `user:${user.id}` : `ip:${remoteAddr.trim()}`,
    role: user ? user.role : 'guest',
    authSource: user ? authSource : 'none',
  };
}

export async function attachAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+([a-f0-9]{32,256})$/i);
  const bearerToken = match?.[1];
  const cookieToken = !bearerToken ? parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] : undefined;
  const token = bearerToken || cookieToken;
  const source: 'bearer' | 'cookie' = bearerToken ? 'bearer' : 'cookie';

  // PostgreSQL is authoritative whenever explicitly configured. Never fall back
  // to SQLite on a PostgreSQL outage: that could accept stale/revoked sessions.
  if ((process.env.DATABASE_URL || '').trim()) {
    if (!token) {
      req.auth = { user:null, tokenHash:null, actorKey:getActorKey(req), role:'guest', authSource:'none' };
      next();
      return;
    }
    try {
      if (!env.sessionSecret) {
        res.status(503).json({ error:'Authentication storage is not configured.' });
        return;
      }
      const [{ getPostgresPool }, { PostgresAuthRepository }] = await Promise.all([
        import('../db/postgres/pool.ts'),
        import('../db/postgres/authRepository.ts'),
      ]);
      const pool = await getPostgresPool();
      const repository = new PostgresAuthRepository(pool, { sessionSecret:env.sessionSecret });
      const found = await repository.findSession(token);
      if (!found) {
        req.auth = { user:null, tokenHash:null, actorKey:getActorKey(req), role:'guest', authSource:'none' };
        next();
        return;
      }
      const user = {
        id:found.user.id,
        email:found.user.email,
        name:found.user.name,
        role:found.user.role,
        status:found.user.status,
        daily_limit_override:found.user.daily_limit_override,
        created_at:Date.parse(found.user.created_at) || Date.now(),
      } as Omit<DbUser,'password_hash'>;
      req.auth = {
        user,
        tokenHash:found.session.token_hash,
        actorKey:getActorKey(req,user.id),
        role:user.role,
        authSource:source,
      };
      next();
      return;
    } catch {
      res.status(503).json({ error:'Authentication is temporarily unavailable.' });
      return;
    }
  }

  // Compatibility mode for deployments that have not enabled PostgreSQL yet.
  const resolved = resolveAuthFromToken(token, getActorKey(req).replace(/^ip:/, ''), source);
  req.auth = { ...resolved, actorKey:getActorKey(req,resolved.user?.id) };
  next();
}

export function verifyCsrfForCookieAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (req.auth?.authSource !== 'cookie') {
    next();
    return;
  }

  const originMatchesHost = isSameHostOrigin(req.headers, false);
  const hasRequestedWith = Boolean(req.headers['x-requested-with']);
  if (!originMatchesHost && !hasRequestedWith) {
    res.status(403).json({
      error: 'Cross-site request validation failed. Please refresh and try again.',
    });
    return;
  }

  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth?.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth?.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.auth.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator permission required.' });
    return;
  }
  next();
}

export function getRateLimits(role: 'guest' | 'member' | 'admin', dailyLimitOverride?: number | null) {
  const base =
    role === 'admin'
      ? { perMinute: 120, perDay: 1000 }
      : role === 'member'
        ? { perMinute: 30, perDay: 120 }
        : { perMinute: 12, perDay: 40 };
  if (typeof dailyLimitOverride === 'number' && dailyLimitOverride > 0) {
    return { perMinute: base.perMinute, perDay: Math.min(10000, Math.round(dailyLimitOverride)) };
  }
  return base;
}

export function getActorDailyUsage(actorKey: string): number {
  const startOfDay = Date.now() - 24 * 60 * 60 * 1000;
  const row = db
    .prepare('SELECT COUNT(*) as total FROM usage_logs WHERE actor_key = ? AND created_at >= ?')
    .get(actorKey, startOfDay) as { total: number } | undefined;
  return Number(row?.total || 0);
}

export function checkAndConsumeQuota(auth: AuthContext): {
  allowed: boolean;
  reason?: string;
  limits: { perMinute: number; perDay: number };
  dailyUsed?: number;
} {
  const limits = getRateLimits(auth.role, auth.user?.daily_limit_override);
  const now = Date.now();
  const oneMinuteAgo = now - 60_000;
  pruneWindow(burstWindow, oneMinuteAgo);

  const recent = (burstWindow.get(auth.actorKey) || []).filter((ts) => ts > oneMinuteAgo);
  if (recent.length >= limits.perMinute) {
    return {
      allowed: false,
      reason: 'Too many requests in one minute. Please wait briefly and try again.',
      limits,
    };
  }
  recent.push(now);
  burstWindow.set(auth.actorKey, recent);

  const dailyUsed = getActorDailyUsage(auth.actorKey);
  if (dailyUsed >= limits.perDay) {
    return {
      allowed: false,
      reason: `Daily quota reached (${limits.perDay} requests/day for ${auth.role}). Sign in or upgrade role to increase allowance.`,
      limits,
      dailyUsed,
    };
  }
  return { allowed: true, limits, dailyUsed };
}

export async function rateLimitAi(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const auth = req.auth || {
    user: null,
    tokenHash: null,
    actorKey: getActorKey(req),
    role: 'guest' as const,
    authSource: 'none' as const,
  };
  const limits = getRateLimits(auth.role, auth.user?.daily_limit_override);

  if ((process.env.DATABASE_URL || '').trim()) {
    const minuteKey = crypto.createHash('sha256').update(auth.actorKey + ':minute').digest('hex');
    const dayKey = crypto.createHash('sha256').update(auth.actorKey + ':day').digest('hex');
    let client: import('../agents/postgresQueue.ts').PgClient | undefined;
    try {
      const { getPostgresPool } = await import('../db/postgres/pool.ts');
      const pool = await getPostgresPool();
      client = await pool.connect();
      await client.query('BEGIN');
      const minute = await client.query(
        `INSERT INTO ai_quota_counters(counter_key,window_started_at,requests,updated_at)
         VALUES($1,now(),1,now())
         ON CONFLICT(counter_key) DO UPDATE SET
           window_started_at=CASE
             WHEN ai_quota_counters.window_started_at <= now()-interval '1 minute' THEN now()
             ELSE ai_quota_counters.window_started_at
           END,
           requests=CASE
             WHEN ai_quota_counters.window_started_at <= now()-interval '1 minute' THEN 1
             ELSE ai_quota_counters.requests+1
           END,
           updated_at=now()
         WHERE ai_quota_counters.window_started_at <= now()-interval '1 minute'
            OR ai_quota_counters.requests < $2
         RETURNING requests`,
        [minuteKey, limits.perMinute]
      );
      if (minute.rowCount !== 1) {
        await client.query('ROLLBACK');
        res.setHeader('Retry-After', '60');
        res.status(429).json({ error: 'Too many requests in one minute. Please wait briefly and try again.', limits });
        return;
      }
      const daily = await client.query(
        `INSERT INTO ai_quota_counters(counter_key,window_started_at,requests,updated_at)
         VALUES($1,now(),1,now())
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
         WHERE ai_quota_counters.window_started_at <= now()-interval '24 hours'
            OR ai_quota_counters.requests < $2
         RETURNING requests`,
        [dayKey, limits.perDay]
      );
      if (daily.rowCount !== 1) {
        await client.query('ROLLBACK');
        res.setHeader('Retry-After', '60');
        res.status(429).json({
          error: `Daily quota reached (${limits.perDay} requests/day for ${auth.role}).`,
          limits,
          dailyUsed: limits.perDay,
        });
        return;
      }
      await client.query('COMMIT');
      next();
      return;
    } catch {
      if (client) {
        try { await client.query('ROLLBACK'); } catch { /* preserve fail-closed response */ }
      }
      res.status(503).json({ error: 'AI quota protection is temporarily unavailable.' });
      return;
    } finally {
      client?.release();
    }
  }

  const check = checkAndConsumeQuota(auth);
  if (!check.allowed) {
    res.setHeader('Retry-After', '60');
        res.status(429).json({
      error: check.reason,
      limits: check.limits,
      ...(check.dailyUsed !== undefined ? { dailyUsed: check.dailyUsed } : {}),
    });
    return;
  }
  next();
}

export function recordUsageLog(params: {
  actorKey: string;
  userId?: string | null;
  route: string;
  provider: string;
  model: string;
  status: number;
  latencyMs: number;
}): void {
  if ((process.env.DATABASE_URL || '').trim()) {
    // PostgreSQL audit_logs is the durable usage sink in PostgreSQL mode.
    // Never include request bodies, tokens, IP addresses, or credential values.
    void import('../db/postgres/pool.ts').then(async ({getPostgresPool}) => {
      const pool=await getPostgresPool();
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.worker_control','true',true)");
        const tenant=await client.query<{tenant_id:string}>(
          "SELECT COALESCE((SELECT tenant_id FROM tenant_memberships WHERE user_id=$1 LIMIT 1),(SELECT id FROM tenants WHERE slug='legacy-default')) AS tenant_id",
          [params.userId || 'anonymous']
        );
        const tenantId=tenant.rows[0]?.tenant_id;
        if(!tenantId)throw new Error('USAGE_TENANT_NOT_FOUND');
        await client.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
        await client.query(
          "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'usage.recorded','user',$3,$4::jsonb)",
          [tenantId,params.userId || 'system:usage',params.userId || 'anonymous',
            JSON.stringify({route:params.route,provider:params.provider,model:params.model,
              status:params.status,latencyMs:Math.max(0,Math.round(params.latencyMs))})]
        );
        await client.query('COMMIT');
      }catch(error){
        try{await client.query('ROLLBACK');}catch{/* preserve original error */}
        throw error;
      }finally{client.release();}
    }).catch(() => { /* audit logging must not break the request */ });
    return;
  }
  try {
    db.prepare(
      `INSERT INTO usage_logs (actor_key, user_id, route, provider, model, status, latency_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.actorKey,
      params.userId ?? null,
      params.route,
      params.provider,
      params.model,
      params.status,
      Math.max(0, Math.round(params.latencyMs)),
      Date.now()
    );
  } catch {
    // Non-blocking audit log
  }
}
