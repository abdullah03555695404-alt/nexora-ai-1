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
    role: 'gu¶»§q«^