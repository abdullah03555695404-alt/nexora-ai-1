import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { PgPool } from '../../agents/postgresQueue.ts';

export type AuthRole = 'member' | 'admin';
export type AuthStatus = 'active' | 'disabled';
export interface AuthUser { id:string; email:string; name:string; password_hash:string; role:AuthRole; status:AuthStatus; daily_limit_override:number|null; created_at:string; }
export type PublicAuthUser = Omit<AuthUser,'password_hash'>;
export interface AuthSession { token_hash:string; user_id:string; expires_at:string; created_at:string; }
export interface AuthRepositoryOptions { sessionSecret:string; sessionTtlMs?:number; now?:()=>number; }
function required(value:string,label:string):string { if(!value.trim()) throw new Error(label+'_REQUIRED'); return value; }
function publicUser(user:AuthUser):PublicAuthUser { const {password_hash:_secret,...safe}=user; return safe; }

export function hashPassword(password:string):string {
  if(password.length<8||password.length>128) throw new Error('PASSWORD_LENGTH_INVALID');
  const salt=randomBytes(16).toString('hex');
  return salt+':'+scryptSync(password,salt,64).toString('hex');
}
export function verifyPassword(password:string,stored:string):boolean {
  const [salt,hex,...extra]=stored.split(':');
  if(!salt||!hex||extra.length||!/^[a-f0-9]{128}$/i.test(hex)) return false;
  try { const actual=scryptSync(password,salt,64); const expected=Buffer.from(hex,'hex'); return actual.length===expected.length&&timingSafeEqual(actual,expected); }
  catch { return false; }
}
export function hashSessionToken(token:string,secret:string):string {
  required(secret,'SESSION_SECRET');
  return createHmac('sha256',secret).update(token).digest('hex');
}
export function createOpaqueSessionToken():string { return randomBytes(32).toString('hex'); }

export class PostgresAuthRepository {
  private readonly now:()=>number;
  private readonly ttl:number;
  constructor(private readonly pool:PgPool,private readonly options:AuthRepositoryOptions) {
    required(options.sessionSecret,'SESSION_SECRET');
    this.now=options.now||Date.now;
    this.ttl=options.sessionTtlMs??7*24*60*60_000;
    if(!Number.isSafeInteger(this.ttl)||this.ttl<60_000||this.ttl>90*24*60*60_000) throw new Error('SESSION_TTL_INVALID');
  }
  async createUser(input:{id:string;email:string;name:string;passwordHash:string;role?:AuthRole}):Promise<PublicAuthUser> {
    const r=await this.pool.query<AuthUser>(
      "INSERT INTO users(id,email,name,password_hash,role,status) VALUES($1,lower($2),$3,$4,$5,'active') RETURNING id,email,name,password_hash,role,status,daily_limit_override,created_at",
      [required(input.id,'USER_ID'),required(input.email,'EMAIL'),required(input.name,'NAME'),required(input.passwordHash,'PASSWORD_HASH'),input.role||'member']);
    if(!r.rows[0]) throw new Error('USER_CREATE_FAILED');
    return publicUser(r.rows[0]);
  }
  async createUserWithSession(input:{id:string;email:string;name:string;passwordHash:string;tenantSlug?:string}):Promise<{user:PublicAuthUser;session:{token:string;tokenHash:string;expiresAt:Date}}> {
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.worker_control','true',true)");
      await client.query("SELECT set_config('app.user_id',$1,true)",[input.id]);
      const created=await client.query<AuthUser>(
        "INSERT INTO users(id,email,name,password_hash,role,status) VALUES($1,lower($2),$3,$4,'member','active') RETURNING id,email,name,password_hash,role,status,daily_limit_override,created_at",
        [required(input.id,'USER_ID'),required(input.email,'EMAIL'),required(input.name,'NAME'),required(input.passwordHash,'PASSWORD_HASH')]);
      const row=created.rows[0];
      if(!row)throw new Error('USER_CREATE_FAILED');
      const membership=await client.query(
        "INSERT INTO tenant_memberships(user_id,tenant_id,role) SELECT $1,id,'member' FROM tenants WHERE slug=$2 ON CONFLICT(user_id) DO NOTHING",
        [row.id,input.tenantSlug||'legacy-default']);
      if(membership.rowCount!==1)throw new Error('DEFAULT_TENANT_MEMBERSHIP_FAILED');
      const token=createOpaqueSessionToken();
      const tokenHash=hashSessionToken(token,this.options.sessionSecret);
      const expiresAt=new Date(this.now()+this.ttl);
      await client.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[tokenHash,row.id,expiresAt]);
      await client.query('COMMIT');
      return {user:publicUser(row),session:{token,tokenHash,expiresAt}};
    }catch(error){
      try{await client.query('ROLLBACK');}catch{/* preserve original error */}
      throw error;
    }finally{client.release();}
  }
  async findUserByEmail(email:string):Promise<AuthUser|null> {
    const r=await this.pool.query<AuthUser>('SELECT id,email,name,password_hash,role,status,daily_limit_override,created_at FROM users WHERE email=lower($1) LIMIT 1',[required(email,'EMAIL')]);
    return r.rows[0]||null;
  }
  async findUserById(id:string):Promise<PublicAuthUser|null> {
    const r=await this.pool.query<AuthUser>('SELECT id,email,name,password_hash,role,status,daily_limit_override,created_at FROM users WHERE id=$1 LIMIT 1',[required(id,'USER_ID')]);
    return r.rows[0]?publicUser(r.rows[0]):null;
  }
  async updateUser(id:string,patch:{name?:string;role?:AuthRole;status?:AuthStatus;dailyLimitOverride?:number|null}):Promise<PublicAuthUser|null> {
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.user_id',$1,true)",[required(id,'USER_ID')]);
      const r=await client.query<AuthUser>(
        "UPDATE users SET name=COALESCE($2,name),role=COALESCE($3,role),status=COALESCE($4,status),daily_limit_override=CASE WHEN $5 THEN $6 ELSE daily_limit_override END WHERE id=$1 RETURNING id,email,name,password_hash,role,status,daily_limit_override,created_at",
        [id,patch.name??null,patch.role??null,patch.status??null,Object.hasOwn(patch,'dailyLimitOverride'),patch.dailyLimitOverride??null]);
      if(r.rows[0]&&patch.role){
        const membership=await client.query('UPDATE tenant_memberships SET role=$2 WHERE user_id=$1',[id,patch.role]);
        if(membership.rowCount!==1)throw new Error('TENANT_MEMBERSHIP_NOT_FOUND');
      }
      await client.query('COMMIT');
      return r.rows[0]?publicUser(r.rows[0]):null;
    }catch(error){
      try{await client.query('ROLLBACK');}catch{/* preserve original error */}
      throw error;
    }finally{client.release();}
  }
  async deleteUser(id:string):Promise<boolean> {
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.user_id',$1,true)",[required(id,'USER_ID')]);
      await client.query('DELETE FROM tenant_memberships WHERE user_id=$1',[id]);
      const r=await client.query('DELETE FROM users WHERE id=$1',[id]);
      await client.query('COMMIT');
      return r.rowCount===1;
    }catch(error){
      try{await client.query('ROLLBACK');}catch{/* preserve original error */}
      throw error;
    }finally{client.release();}
  }
  async createSession(userId:string):Promise<{token:string;tokenHash:string;expiresAt:Date}> {
    const token=createOpaqueSessionToken();
    const tokenHash=hashSessionToken(token,this.options.sessionSecret);
    const expiresAt=new Date(this.now()+this.ttl);
    await this.pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[tokenHash,required(userId,'USER_ID'),expiresAt]);
    return {token,tokenHash,expiresAt};
  }
  async findSession(token:string):Promise<{session:AuthSession;user:PublicAuthUser}|null> {
    const tokenHash=hashSessionToken(token,this.options.sessionSecret);
    const r=await this.pool.query<AuthSession&AuthUser&{session_created_at:string}>(
      "SELECT s.token_hash,s.user_id,s.expires_at,s.created_at AS session_created_at,u.id,u.email,u.name,u.password_hash,u.role,u.status,u.daily_limit_override,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.status='active' LIMIT 1",[tokenHash]);
    const row=r.rows[0]; if(!row) return null;
    return {session:{token_hash:row.token_hash,user_id:row.user_id,expires_at:row.expires_at,created_at:row.session_created_at},user:publicUser(row)};
  }
  async revokeSession(token:string):Promise<boolean> { const r=await this.pool.query('DELETE FROM sessions WHERE token_hash=$1',[hashSessionToken(token,this.options.sessionSecret)]); return r.rowCount===1; }
  async revokeSessionHash(tokenHash:string):Promise<boolean> { if(!/^[a-f0-9]{64}$/i.test(tokenHash))return false; const r=await this.pool.query('DELETE FROM sessions WHERE token_hash=$1',[tokenHash]);return r.rowCount===1; }
  async cleanupExpiredSessions():Promise<number> { const r=await this.pool.query('DELETE FROM sessions WHERE expires_at<=now()');return r.rowCount??0; }
  async getDailyUsage(userId:string):Promise<number> {
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.worker_control','true',true)");
      const tenant=await client.query<{tenant_id:string}>(
        "SELECT COALESCE((SELECT tenant_id FROM tenant_memberships WHERE user_id=$1 LIMIT 1),(SELECT id FROM tenants WHERE slug='legacy-default')) AS tenant_id",
        [required(userId,'USER_ID')]);
      const tenantId=tenant.rows[0]?.tenant_id;
      if(!tenantId)throw new Error('USAGE_TENANT_NOT_FOUND');
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
      const result=await client.query<{total:number|string}>(
        "SELECT COUNT(*)::int AS total FROM audit_logs WHERE tenant_id=$1 AND event='usage.recorded' AND entity_type='user' AND entity_id=$2 AND created_at>=now()-interval '24 hours'",
        [tenantId,userId]);
      await client.query('COMMIT');
      return Number(result.rows[0]?.total||0);
    }catch(error){
      try{await client.query('ROLLBACK');}catch{/* preserve original error */}
      throw error;
    }finally{client.release();}
  }
  async getAdminConfig(key:string):Promise<string|null> { const r=await this.pool.query<{value:string}>('SELECT value FROM admin_config WHERE key=$1',[required(key,'CONFIG_KEY')]);return r.rows[0]?.value??null; }
  async setAdminConfig(key:string,value:string):Promise<void> { await this.pool.query('INSERT INTO admin_config(key,value,updated_at) VALUES($1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()',[required(key,'CONFIG_KEY'),value]); }
  async deleteAdminConfig(key:string):Promise<boolean> { const r=await this.pool.query('DELETE FROM admin_config WHERE key=$1',[required(key,'CONFIG_KEY')]);return r.rowCount===1; }
}
