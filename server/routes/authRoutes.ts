import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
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

type PgHandler = (req:AuthedRequest,res:Response)=>Promise<void>;
function postgresRoute(handler:PgHandler) {
  return (req:Request,res:Response,next:NextFunction):void => {
    if (!(process.env.DATABASE_URL||'').trim()) { next(); return; }
    void handler(req as AuthedRequest,res).catch(() => {
      if (!res.headersSent) res.status(503).json({error:'Authentication service is temporarily unavailable.'});
    });
  };
}
async function postgresAuthRepository() {
  if (!env.sessionSecret) throw new Error('AUTH_STORAGE_NOT_CONFIGURED');
  const [{getPostgresPool},{PostgresAuthRepository}] = await Promise.all([
    import('../db/postgres/pool.ts'),
    import('../db/postgres/authRepository.ts'),
  ]);
  const pool=await getPostgresPool();
  return {pool,repository:new PostgresAuthRepository(pool,{sessionSecret:env.sessionSecret})};
}
function publicAuthUser(user:import('../db/postgres/authRepository.ts').PublicAuthUser) {
  return {id:user.id,email:user.email,name:user.name,role:user.role,status:user.status,
    daily_limit_override:user.daily_limit_override,created_at:user.created_at};
}
function postgresSessionResponse(req:AuthedRequest,res:Response,session:{token:string;expiresAt:Date},user:import('../db/postgres/authRepository.ts').PublicAuthUser,status=200) {
  setSessionCookie(req,res,session.token,session.expiresAt.getTime());
  res.status(status).json({token:session.token,expiresAt:session.expiresAt.getTime(),user:publicAuthUser(user),limits:getRateLimits(user.role,user.daily_limit_override)});
}

// PostgreSQL-first Auth routes. The SQLite handlers below remain as an explicit
// compatibility path only when DATABASE_URL is not configured.
authRoutes.get('/admin-status',postgresRoute(async(req,res)=>{
  const {repository}=await postgresAuthRepository();
  const claimed=Boolean(await repository.getAdminConfig('admin_passcode_hash'));
  res.json({envConfigured:Boolean(env.adminPasscode),claimed,needsSetup:!env.adminPasscode&&!claimed,currentRole:req.auth?.role||'guest'});
}));
authRoutes.post('/ws-ticket',rateLimitAuth,postgresRoute(async(req,res)=>{
  const auth=req.auth||{user:null,tokenHash:null,actorKey:getActorKey(req),role:'guest' as const,authSource:'none' as const};
  res.json({ticket:createWsTicket(auth),expiresInSec:45});
}));
authRoutes.post('/register',rateLimitAuth,postgresRoute(async(req,res)=>{
  const body=req.body as Record<string,unknown>;
  const {normalizeEmail,normalizeDisplayName,validatePassword}=await import('../security/inputValidation.ts');
  const email=normalizeEmail(body.email),name=normalizeDisplayName(body.name),password=validatePassword(body.password);
  if(!email.ok||!name.ok||!password.ok){res.status(400).json({error:'Email, name, or password is invalid.'});return;}
  const {pool,repository}=await postgresAuthRepository();
  const existing=await repository.findUserByEmail(email.value);
  if(existing){res.status(409).json({error:'An account with this email already exists.'});return;}
  try {
    const user=await repository.createUser({id:crypto.randomUUID(),email:email.value,name:name.value,passwordHash:(await import('../db/postgres/authRepository.ts')).hashPassword(password.value)});
    await pool.query("INSERT INTO tenant_memberships(user_id,tenant_id,role) SELECT $1,id,'member' FROM tenants WHERE slug='legacy-default' ON CONFLICT(user_id) DO NOTHING",[user.id]);
    const session=await repository.createSession(user.id);
    postgresSessionResponse(req,res,session,user,201);
  } catch(error) {
    const code=error&&typeof error==='object'&&'code' in error?String((error as {code?:unknown}).code):'';
    if(code==='23505'){res.status(409).json({error:'An account with this email already exists.'});return;}
    throw error;
  }
}));
authRoutes.post('/login',rateLimitAuth,postgresRoute(async(req,res)=>{
  const body=req.body as Record<string,unknown>;
  const {normalizeEmail}=await import('../security/inputValidation.ts');
  const email=normalizeEmail(body.email),password=body.password;
  if(!email.ok||typeof password!=='string'||password.length===0||password.length>128){res.status(400).json({error:'Email and password are required.'});return;}
  const {repository}=await postgresAuthRepository();
  const user=await repository.findUserByEmail(email.value);
  const {verifyPassword:verify}=await import('../db/postgres/authRepository.ts');
  if(!user||!verify(password,user.password_hash)){res.status(401).json({error:'Invalid email or password.'});return;}
  if(user.status!=='active'){res.status(403).json({error:'This account has been disabled by an administrator.'});return;}
  const session=await repository.createSession(user.id);
  postgresSessionResponse(req,res,session,publicAuthUser(user));
}));
authRoutes.post('/logout',postgresRoute(async(req,res)=>{
  const tokenHash=req.auth?.tokenHash;
  if(tokenHash){const {repository}=await postgresAuthRepository();await repository.revokeSessionHash(tokenHash);}
  clearSessionCookie(req,res);res.json({ok:true});
}));
authRoutes.get('/me',postgresRoute(async(req,res)=>{
  const auth=req.auth,role=auth?.role||'guest';
  res.json({user:auth?.user||null,role,limits:getRateLimits(role,auth?.user?.daily_limit_override),dailyUsed:null});
}));
authRoutes.post('/claim-admin',rateLimitAuth,postgresRoute(async(req,res)=>{
  const auth=req.auth,user=auth?.user;
  if(!user){res.status(401).json({error:'Sign in first before claiming or elevating admin access.'});return;}
  const {validatePasscode}=await import('../security/inputValidation.ts');
  const checked=validatePasscode((req.body as Record<string,unknown>).passcode);
  if(!checked.ok){res.status(400).json({error:'Admin passcode is invalid.'});return;}
  const {pool,repository}=await postgresAuthRepository();
  if(env.adminPasscode){
    if(!safeCompareText(checked.value,env.adminPasscode)){res.status(403).json({error:'Incorrect administrator passcode.'});return;}
  } else {
    const existing=await repository.getAdminConfig('admin_passcode_hash');
    if(!existing){
      const hash=(await import('../db/postgres/authRepository.ts')).hashPassword(checked.value);
      const inserted=await pool.query("INSERT INTO admin_config(key,value,updated_at) VALUES('admin_passcode_hash',$1,now()) ON CONFLICT(key) DO NOTHING",[hash]);
      if(inserted.rowCount!==1){res.status(409).json({error:'Admin passcode was already claimed. Enter the existing passcode.'});return;}
    } else {
      const valid=(await import('../db/postgres/authRepository.ts')).verifyPassword(checked.value,existing);
      if(!valid){res.status(403).json({error:'Incorrect administrator passcode.'});return;}
    }
  }
  const updated=await repository.updateUser(user.id,{role:'admin'});
  if(!updated){res.status(404).json({error:'User account not found.'});return;}
  await pool.query("UPDATE tenant_memberships SET role='admin' WHERE user_id=$1",[user.id]);
  res.json({ok:true,mode:env.adminPasscode?'verified-env':'verified-or-first-run',user:publicAuthUser(updated),limits:getRateLimits('admin',updated.daily_limit_override)});
}));
authRoutes.post('/google',rateLimitAuth,postgresRoute(async(_req,res)=>{
  // The legacy endpoint trusts client-supplied email/googleId. Do not preserve
  // that account-takeover risk during PostgreSQL cutover.
  res.status(501).json({error:'Google sign-in requires server-side credential verification and is not enabled in PostgreSQL mode.'});
}));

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

