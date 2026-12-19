import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {db,getPersistentSessionSecret} from './sqlite.ts';
import {env} from '../config/env.ts';
import {getPostgresPool} from './postgres/pool.ts';

type LegacyUser={id:string;email:string;name:string;password_hash:string;role:string;status:string;daily_limit_override:number|null;created_at:number};
type LegacySession={token_hash:string;user_id:string;expires_at:number;created_at:number};

/**
 * One-time, explicitly opt-in migration of SQLite Auth records.
 * Default is dry-run. Use --apply only after backup and with matching SESSION_SECRET.
 * Only admin_passcode_hash is copied from admin_config; session_secret and unknown
 * config values are deliberately excluded.
 */
export async function migrateLegacyAuth(apply=false){
  const users=db.prepare('SELECT id,email,name,password_hash,role,status,daily_limit_override,created_at FROM users ORDER BY created_at').all() as LegacyUser[];
  const sessions=db.prepare('SELECT token_hash,user_id,expires_at,created_at FROM sessions WHERE expires_at>?').all(Date.now()) as LegacySession[];
  const admin=db.prepare("SELECT value FROM admin_config WHERE key='admin_passcode_hash'").get() as {value:string}|undefined;
  const configuredSecret=env.sessionSecret;
  let sessionsCompatible=false;
  if(configuredSecret){
    // Set LEGACY_SESSION_SECRET to the exact secret used by the old SQLite
    // deployment. Otherwise compare against SQLite's persisted fallback secret.
    const legacySecret=process.env.LEGACY_SESSION_SECRET||getPersistentSessionSecret();
    const a=Buffer.from(configuredSecret),b=Buffer.from(legacySecret);
    sessionsCompatible=a.length===b.length&&crypto.timingSafeEqual(a,b);
  }
  const summary={mode:apply?'apply':'dry-run',usersFound:users.length,sessionsFound:sessions.length,
    sessionsCompatible,adminPasscodeHashFound:Boolean(admin?.value),usersImported:0,usersMatched:0,
    sessionsImported:0,sessionsSkipped:sessionsCompatible?0:sessions.length,adminConfigImported:false};
  if(!apply)return summary;
  if(!env.sessionSecret)throw new Error('SESSION_SECRET is required to apply the Auth migration.');
  const pool=await getPostgresPool(),client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.worker_control','true',true)");
    const idMap=new Map<string,string>();
    for(const user of users){
      const email=user.email.trim().toLowerCase();
      const existing=await client.query<{id:string}>('SELECT id FROM users WHERE lower(email)=lower($1) LIMIT 1',[email]);
      if(existing.rows[0]){
        idMap.set(user.id,existing.rows[0].id);summary.usersMatched++;continue;
      }
      const inserted=await client.query<{id:string}>(
        "INSERT INTO users(id,email,name,password_hash,role,status,daily_limit_override,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,to_timestamp($8/1000.0)) ON CONFLICT(email) DO NOTHING RETURNING id",
        [user.id,email,user.name,user.password_hash,user.role==='admin'?'admin':'member',user.status==='disabled'?'disabled':'active',user.daily_limit_override,user.created_at]);
      if(inserted.rows[0]){idMap.set(user.id,inserted.rows[0].id);summary.usersImported++;}
      else{
        const match=await client.query<{id:string}>('SELECT id FROM users WHERE lower(email)=lower($1) LIMIT 1',[email]);
        if(match.rows[0]){idMap.set(user.id,match.rows[0].id);summary.usersMatched++;}
      }
    }
    for(const legacyUser of users){
      const mapped=idMap.get(legacyUser.id);
      if(!mapped)continue;
      await client.query(
        "INSERT INTO tenant_memberships(user_id,tenant_id,role) SELECT $1,id,$2 FROM tenants WHERE slug='legacy-default' ON CONFLICT(user_id) DO NOTHING",
        [mapped,legacyUser.role==='admin'?'admin':'member']);
    }
    if(sessionsCompatible){
      for(const session of sessions){
        const mapped=idMap.get(session.user_id);
        if(!mapped)continue;
        const inserted=await client.query(
          'INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES($1,$2,to_timestamp($3/1000.0),to_timestamp($4/1000.0)) ON CONFLICT(token_hash) DO NOTHING',
          [session.token_hash,mapped,session.expires_at,session.created_at]);
        summary.sessionsImported+=inserted.rowCount||0;
      }
      summary.sessionsSkipped=sessions.length-summary.sessionsImported;
    }
    if(admin?.value){
      const r=await client.query("INSERT INTO admin_config(key,value,updated_at) VALUES('admin_passcode_hash',$1,now()) ON CONFLICT(key) DO NOTHING",[admin.value]);
      summary.adminConfigImported=(r.rowCount||0)===1;
    }
    await client.query('COMMIT');
    return summary;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{/* keep original error */}
    throw error;
  }finally{client.release();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  migrateLegacyAuth(process.argv.includes('--apply'))
    .then(result=>process.stdout.write(JSON.stringify(result)+'\\n'))
    .catch(error=>{process.stderr.write((error instanceof Error?error.message:'Auth migration failed')+'\\n');process.exitCode=1;});
}
