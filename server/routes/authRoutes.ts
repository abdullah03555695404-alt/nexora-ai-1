import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { env } from '../config/env.ts';
import { db, type DbUser } from '../db/sqlite.ts';
import {
  clearSessionCookie,
  createSession,
  createWsTicket,
  getActorDailyUsage,
  getActorKey,
  getRateLimits,
  hashPassword,
  rateLimitAuth,
  recordUsageLog,
  requireAuth,
  revokeSession,
  setSessionCookie,
  verifyPassword,
  type AuthedRequest,
} from '../middleware/auth.ts';

export const authRoutes = Router();

function safeCompareText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getClaimedAdminHash(): string | null {
  const row = db
    .prepare("SELECT value FROM admin_config WHERE key = 'admin_passcode_hash'")
    .get() as { value: string } | undefined;
  return row?.value || null;
}

authRoutes.get('/admin-status', (req: AuthedRequest, res: Response) => {
  const envConfigured = Boolean(env.adminPasscode);
  const claimedHash = getClaimedAdminHash();
  res.json({
    envConfigured,
    claimed: Boolean(claimedHash),
    needsSetup: !envConfigured && !claimedHash,
    currentRole: req.auth?.role || 'guest',
  });
});

authRoutes.post('/ws-ticket', rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const auth = req.auth || {
    user: null,
    tokenHash: null,
    actorKey: getActorKey(req),
    role: 'guest' as const,
    authSource: 'none' as const,
  };
  const ticket = createWsTicket(auth);
  res.json({ ticket, expiresInSec: 45 });
});

authRoutes.post('/register', rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const { email, name, password } = req.body as {
    email?: string;
    name?: string;
    password?: string;
  };
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanName = (name || '').trim();
  const rawPassword = password || '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (cleanName.length < 2 || cleanName.length > 60) {
    res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    return;
  }
  if (rawPassword.length < 6 || rawPassword.length > 128) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(cleanEmail) as { id: string } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(rawPassword);
  const now = Date.now();
  db.prepare(
    "INSERT INTO users (id, email, name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'member', 'active', ?)"
  ).run(userId, cleanEmail, cleanName, passwordHash, now);

  const session = createSession(userId);
  setSessionCookie(req, res, session.token, session.expiresAt);
  const limits = getRateLimits('member');
  res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: { id: userId, email: cleanEmail, name: cleanName, role: 'member', status: 'active', created_at: now },
    limits,
  });
});

authRoutes.post('/login', rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };
  const cleanEmail = (email || '').trim().toLowerCase();
  const rawPassword = password || '';

  if (!cleanEmail || !rawPassword) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const user = db
    .prepare('SELECT id, email, name, password_hash, role, status, daily_limit_override, created_at FROM users WHERE email = ?')
    .get(cleanEmail) as DbUser | undefined;

  if (!user || !verifyPassword(rawPassword, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (user.status === 'disabled') {
    res.status(403).json({ error: 'This account has been disabled by an administrator.' });
    return;
  }

  const session = createSession(user.id);
  setSessionCookie(req, res, session.token, session.expiresAt);
  const limits = getRateLimits(user.role, user.daily_limit_override);
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status || 'active',
      daily_limit_override: user.daily_limit_override ?? null,
      created_at: user.created_at,
    },
    limits,
  });
});

authRoutes.post('/logout', (req: AuthedRequest, res: Response) => {
  if (req.auth?.tokenHash) {
    revokeSession(req.auth.tokenHash);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRoutes.get('/me', (req: AuthedRequest, res: Response) => {
  const auth = req.auth;
  const role = auth?.role || 'guest';
  const limits = getRateLimits(role, auth?.user?.daily_limit_override);
  const dailyUsed = auth ? getActorDailyUsage(auth.actorKey) : 0;
  res.json({
    user: auth?.user || null,
    role,
    limits,
    dailyUsed,
  });
});

authRoutes.post('/claim-admin', rateLimitAuth, requireAuth, (req: AuthedRequest, res: Response) => {
  const started = Date.now();
  const { passcode } = req.body as { passcode?: string };
  const cleanPasscode = (passcode || '').trim();
  const user = req.auth?.user;
  if (!user) {
    res.status(401).json({ error: 'Sign in first before claiming or elevating admin access.' });
    return;
  }

  if (cleanPasscode.length < 6 || cleanPasscode.length > 128) {
    res.status(400).json({ error: 'Admin passcode must be between 6 and 128 characters.' });
    return;
  }

  // Env ADMIN_PASSCODE always takes precedence over claimed fallback hash
  if (env.adminPasscode) {
    if (!safeCompareText(cleanPasscode, env.adminPasscode)) {
      recordUsageLog({
        actorKey: req.auth!.actorKey,
        userId: user.id,
        route: '/api/auth/claim-admin',
        provider: 'auth',
        model: 'admin-env',
        status: 403,
        latencyMs: Date.now() - started,
      });
      res.status(403).json({ error: 'Incorrect administrator passcode.' });
      return;
    }
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    recordUsageLog({
      actorKey: req.auth!.actorKey,
      userId: user.id,
      route: '/api/auth/claim-admin',
      provider: 'auth',
      model: 'admin-env',
      status: 200,
      latencyMs: Date.now() - started,
    });
    res.json({
      ok: true,
      mode: 'verified-env',
      user: { ...user, role: 'admin' },
      limits: getRateLimits('admin', user.daily_limit_override),
    });
    return;
  }

  const claimedHash = getClaimedAdminHash();
  if (!claimedHash) {
    // Atomic first-run bootstrap: insert only if absent
    const newHash = hashPassword(cleanPasscode);
    const result = db
      .prepare(
        "INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES ('admin_passcode_hash', ?, ?)"
      )
      .run(newHash, Date.now());
    if (result.changes === 0) {
      res.status(409).json({ error: 'Admin passcode was already claimed. Enter the existing passcode.' });
      return;
    }
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    recordUsageLog({
      actorKey: req.auth!.actorKey,
      userId: user.id,
      route: '/api/auth/claim-admin',
      provider: 'auth',
      model: 'admin-first-run',
      status: 200,
      latencyMs: Date.now() - started,
    });
    res.json({
      ok: true,
      mode: 'claimed-first-run',
      user: { ...user, role: 'admin' },
      limits: getRateLimits('admin', user.daily_limit_override),
    });
    return;
  }

  if (!verifyPassword(cleanPasscode, claimedHash)) {
    recordUsageLog({
      actorKey: req.auth!.actorKey,
      userId: user.id,
      route: '/api/auth/claim-admin',
      provider: 'auth',
      model: 'admin-claimed',
      status: 403,
      latencyMs: Date.now() - started,
    });
    res.status(403).json({ error: 'Incorrect administrator passcode.' });
    return;
  }

  db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
  recordUsageLog({
    actorKey: req.auth!.actorKey,
    userId: user.id,
    route: '/api/auth/claim-admin',
    provider: 'auth',
    model: 'admin-claimed',
    status: 200,
    latencyMs: Date.now() - started,
  });
  res.json({
    ok: true,
    mode: 'verified-claimed',
    user: { ...user, role: 'admin' },
    limits: getRateLimits('admin', user.daily_limit_override),
  });
});

authRoutes.post('/google', rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const { email, name, picture, googleId } = req.body as {
    email?: string;
    name?: string;
    picture?: string;
    googleId?: string;
  };

  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanName = (name || '').trim() || 'Google User';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Valid email from Google authentication is required.' });
    return;
  }

  let user = db
    .prepare('SELECT id, email, name, role, status, daily_limit_override, created_at FROM users WHERE email = ?')
    .get(cleanEmail) as unknown as DbUser | undefined;

  const now = Date.now();
  if (!user) {
    const userId = googleId || crypto.randomUUID();
    const dummyPasswordHash = hashPassword(crypto.randomUUID());
    try {
      db.prepare(
        "INSERT INTO users (id, email, name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'member', 'active', ?)"
      ).run(userId, cleanEmail, cleanName, dummyPasswordHash, now);
    } catch {
      // Fallback if ID collision
      const altId = crypto.randomUUID();
      db.prepare(
        "INSERT INTO users (id, email, name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'member', 'active', ?)"
      ).run(altId, cleanEmail, cleanName, dummyPasswordHash, now);
    }
    user = db
      .prepare('SELECT id, email, name, role, status, daily_limit_override, created_at FROM users WHERE email = ?')
      .get(cleanEmail) as unknown as DbUser;
  }

  if (user.status === 'disabled') {
    res.status(403).json({ error: 'This Google account has been disabled by an administrator.' });
    return;
  }

  const session = createSession(user.id);
  setSessionCookie(req, res, session.token, session.expiresAt);
  const limits = getRateLimits(user.role, user.daily_limit_override);
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status || 'active',
      daily_limit_override: user.daily_limit_override ?? null,
      created_at: user.created_at,
    },
    limits,
  });
});

