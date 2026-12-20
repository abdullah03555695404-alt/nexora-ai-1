import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {PgClient} from '../../agents/postgresQueue.ts';
import {getPostgresPool} from './pool.ts';

const ADVISORY_LOCK_ID=741_928_601;
const here=path.dirname(fileURLToPath(import.meta.url));
const migrations=[
  {version:'001_initial_schema',name:'initial_postgres_schema',file:path.join(here,'schema.sql')},
  {version:'002_multi_tenant_rls',name:'multi_tenant_rls',file:path.resolve(here,'../../../migrations/001_multi_tenant_rls.sql')},
  {version:'003_company_agent_runtime',name:'company_agent_runtime',file:path.resolve(here,'../../../migrations/003_company_agent_runtime.sql')},
  {version:'004_media_social_pipeline',name:'media_social_pipeline',file:path.resolve(here,'../../../migrations/004_media_social_pipeline.sql')},
  {version:'005_facebook_oauth_storage',name:'facebook_oauth_storage',file:path.resolve(here,'../../../migrations/005_facebook_oauth_storage.sql')},
  {version:'006_canonical_queue_running',name:'canonical_queue_running',file:path.resolve(here,'../../../migrations/006_canonical_queue_running.sql')},
  {version:'007_canonical_agent_run_states',name:'canonical_agent_run_states',file:path.resolve(here,'../../../migrations/007_canonical_agent_run_states.sql')},
  {version:'008_distributed_alert_throttle',name:'distributed_alert_throttle',file:path.resolve(here,'../../../migrations/008_distributed_alert_throttle.sql')},
  {version:'009_auth_schema',name:'durable_auth_schema',file:path.resolve(here,'../../../migrations/009_auth_schema.sql')},
  {version:'010_tenant_control_plane',name:'tenant_control_plane',file:path.resolve(here,'../../../migrations/010_tenant_control_plane.sql')},
  {version:'011_distributed_auth_rate_limit',name:'distributed_auth_rate_limit',file:path.resolve(here,'../../../migrations/011_distributed_auth_rate_limit.sql')},
  {version:'012_distributed_ai_quota',name:'distributed_ai_quota',file:path.resolve(here,'../../../migrations/012_distributed_ai_quota.sql')},
  {version:'013_tenant_control_plane_worker_access',name:'tenant_control_plane_worker_access',file:path.resolve(here,'../../../migrations/013_tenant_control_plane_worker_access.sql')},
  {version:'014_distributed_api_rate_limits',name:'distributed_api_rate_limits',file:path.resolve(here,'../../../migrations/014_distributed_api_rate_limits.sql')}
] as const;

export function stripOuterTransaction(sql:string):string {
  return sql.replace(/^(?:\uFEFF)?(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)*BEGIN\s*;?/i,'')
    .replace(/COMMIT\s*;?\s*$/i,'');
}
async function withClient<T>(fn:(client:PgClient)=>Promise<T>):Promise<T>{
  const pool=await getPostgresPool();
  const client=await pool.connect();
  try{return await fn(client);}finally{client.release();}
}

export async function runPostgresMigrations():Promise<{applied:string[];skipped:string[]}>{
  return withClient(async client=>{
    await client.query('SELECT pg_advisory_lock($1)',[ADVISORY_LOCK_ID]);
    const applied:string[]=[];
    const skipped:string[]=[];
    try{
      const version=await client.query<{version_num:number}>(
        "SELECT current_setting('server_version_num')::int AS version_num"
      );
      if(Number(version.rows[0]?.version_num)<150000){
        throw new Error('PostgreSQL 15 or newer is required.');
      }

      await client.query('BEGIN');
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
        version text PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      await client.query('COMMIT');

      for(const migration of migrations){
        const raw=await fs.readFile(migration.file,'utf8');
        const checksum=createHash('sha256').update(raw).digest('hex');
        await client.query('BEGIN');
        try{
          const existing=await client.query<{checksum:string}>(
            'SELECT checksum FROM schema_migrations WHERE version=$1',
            [migration.version]
          );
          if(existing.rows.length){
            if(existing.rows[0].checksum!==checksum){
              throw new Error(
                `Migration checksum mismatch for ${migration.version}; create a new migration instead of editing an applied migration.`
              );
            }
            await client.query('COMMIT');
            skipped.push(migration.version);
            continue;
          }
          await client.query(stripOuterTransaction(raw));
          await client.query(
            'INSERT INTO schema_migrations(version,name,checksum) VALUES($1,$2,$3)',
            [migration.version,migration.name,checksum]
          );
          await client.query('COMMIT');
          applied.push(migration.version);
        }catch(error){
          try{await client.query('ROLLBACK');}catch{/* retain original error */}
          throw error;
        }
      }
      return {applied,skipped};
    }finally{
      await client.query('SELECT pg_advisory_unlock($1)',[ADVISORY_LOCK_ID]);
    }
  });
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  runPostgresMigrations()
    .then(result=>process.stdout.write(JSON.stringify(result)+'\\n'))
    .catch(error=>{
      process.stderr.write((error instanceof Error?error.message:'Migration failed')+'\\n');
      process.exitCode=1;
    });
}
