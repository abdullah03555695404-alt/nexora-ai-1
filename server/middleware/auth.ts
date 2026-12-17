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
  return Boolean(req.secure || (typeof proto === 'string' && proto.split(',')[0].trim() === 'h¶»§q«^