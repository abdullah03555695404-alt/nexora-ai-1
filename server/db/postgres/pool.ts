import type {PgClient, PgPool, PgResult} from '../../agents/postgresQueue.ts';

type NativePool = {
  connect(): Promise<{query<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<{rows:T[];rowCount:number|null}>;release():void}>;
  query<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<{rows:T[];rowCount:number|null}>;
  end():Promise<void>;
  on(event:'error',listener:(error:Error)=>void):unknown;
};

let nativePool: NativePool | null = null;
let adapter: PgPool | null = null;
let shutdownPromise: Promise<void> | null = null;

function positiveInt(name:string,fallback:number,min=1,max=1000):number {
  const raw=process.env[name];
  if(raw===undefined||raw.trim()==='') return fallback;
  const n=Number(raw);
  if(!Number.isSafeInteger(n)||n<min||n>max) throw new Error(`Invalid ${name}; expected integer ${min}..${max}.`);
  return n;
}
function sslConfig(): false | {rejectUnauthorized:true} {
  const raw=(process.env.PG_SSL||'false').trim().toLowerCase();
  if(!['true','false','1','0'].includes(raw)) throw new Error('Invalid PG_SSL; use true or false.');
  return raw==='true'||raw==='1' ? {rejectUnauthorized:true} : false;
}
function safeConnectionSummary(raw:string):string {
  try { const u=new URL(raw); return `${u.protocol}//${u.hostname}:${u.port||'5432'}/${u.pathname.replace(/^\//,'')}`; }
  catch { return 'configured PostgreSQL connection'; }
}

export async function getPostgresPool():Promise<PgPool> {
  if(adapter) return adapter;
  const connectionString=((process.env.NODE_ENV==='test' ? process.env.TEST_DATABASE_URL : undefined)||process.env.DATABASE_URL||'').trim();
  if(!connectionString) throw new Error('DATABASE_URL is required for PostgreSQL mode.');
  const max=positiveInt('PG_POOL_MAX',5,1,30);
  const idleTimeoutMillis=positiveInt('PG_IDLE_TIMEOUT_MS',30000,1000,300000);
  const connectionTimeoutMillis=positiveInt('PG_CONNECTION_TIMEOUT_MS',10000,1000,120000);
  const ssl=sslConfig();
  // pg is an optional runtime dependency until PostgreSQL mode is explicitly enabled.
  // @ts-ignore pg is installed only when PostgreSQL mode is enabled.
  const pg=await import('pg');
  const PoolCtor=pg.Pool as unknown as new(options:Record<string,unknown>)=>NativePool;
  const p=new PoolCtor({connectionString,max,idleTimeoutMillis,connectionTimeoutMillis,ssl,application_name:'nexora-ai'});
  p.on('error',(error:Error)=>{ process.stderr.write(`[postgres] pool error: ${error.name}; connection=${safeConnectionSummary(connectionString)}\n`); });
  nativePool=p;
  adapter={
    async connect():Promise<PgClient>{
      const c=await p.connect();
      return {query:async<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<PgResult<T>>=>{const r=await c.query<T>(sql,params);return {rows:r.rows,rowCount:r.rowCount};},release:()=>c.release()};
    },
    async query<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<PgResult<T>>{const r=await p.query<T>(sql,params);return {rows:r.rows,rowCount:r.rowCount};}
  };
  return adapter;
}
export async function getNativePostgresPool():Promise<NativePool>{
  await getPostgresPool();
  if(!nativePool) throw new Error('PostgreSQL pool initialization failed.');
  return nativePool;
}
export async function closePostgresPool():Promise<void>{
  if(shutdownPromise) return shutdownPromise;
  shutdownPromise=(async()=>{const p=nativePool;nativePool=null;adapter=null;if(p)await p.end();})().finally(()=>{shutdownPromise=null;});
  return shutdownPromise;
}
export function installPostgresShutdownHandlers():void {
  const shutdown=()=>{void closePostgresPool().catch(()=>{process.stderr.write('[postgres] pool shutdown failed\n');});};
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
}
