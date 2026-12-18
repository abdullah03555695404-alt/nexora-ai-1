import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {PgClient} from '../../agents/postgresQueue.ts';
import {getPostgresPool} from './pool.ts';

const VERSION='001_initial_schema';
const MIGRATION_NAME='initial_postgres_schema';
const ADVISORY_LOCK_ID=741_928_601;
const here=path.dirname(fileURLToPath(import.meta.url));

function stripOuterTransaction(sql:string):string {
  return sql.replace(/^\s*BEGIN\s*;?/im,'').replace(/COMMIT\s*;?\s*$/i,'');
}
async function withClient<T>(fn:(client:PgClient)=>Promise<T>):Promise<T>{
  const pool=await getPostgresPool();const client=await pool.connect();
  try{return await fn(client);}finally{client.release();}
}
export async function runPostgresMigrations():Promise<{applied:string[];skipped:string[]}>{
  const schemaPath=path.join(here,'schema.sql');
  const raw=await fs.readFile(schemaPath,'utf8');
  const sql=stripOuterTransaction(raw);
  const checksum=createHash('sha256').update(raw).digest('hex');
  return withClient(async client=>{
    await client.query('SELECT pg_advisory_lock($1)',[ADVISORY_LOCK_ID]);
    try {
      const version=await client.query<{version_num:number}>(`SELECT current_setting('server_version_num')::int AS version_num`);
      if(Number(version.rows[0]?.version_num)<150000) throw new Error('PostgreSQL 15 or newer is required.');
      await client.query('BEGIN');
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
        version text PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const existing=await client.query<{checksum:string}>('SELECT checksum FROM schema_migrations WHERE version=$1',[VERSION]);
      if(existing.rows.length){
        if(existing.rows[0].checksum!==checksum) throw new Error(`Migration checksum mismatch for ${VERSION}; create a new migration instead of editing an applied migration.`);
        await client.query('COMMIT');
        return {applied:[],skipped:[VERSION]};
      }
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(version,name,checksum) VALUES($1,$2,$3)',[VERSION,MIGRATION_NAME,checksum]);
      await client.query('COMMIT');
      return {applied:[VERSION],skipped:[]};
    } catch(error) {
      try{await client.query('ROLLBACK');}catch{/* retain original error */}
      throw error;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)',[ADVISORY_LOCK_ID]);
    }
  });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  runPostgresMigrations().then(r=>{process.stdout.write(JSON.stringify(r)+'\n');}).catch(e=>{process.stderr.write((e instanceof Error?e.message:'Migration failed')+'\n');process.exitCode=1;});
}
