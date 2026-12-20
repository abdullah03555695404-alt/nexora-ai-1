import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {test} from 'node:test';
import type {Request,Response} from 'express';

const testUrl=process.env.TEST_DATABASE_URL;

test(
  'PostgreSQL rate-limit middleware shares limits across independent instances',
  {skip:!testUrl?'TEST_DATABASE_URL is not configured; requires the disposable PostgreSQL CI database.':false},
  async()=>{
    process.env.DATABASE_URL=testUrl!;
    process.env.PG_SSL=process.env.TEST_PG_SSL||'false';
    const {runPostgresMigrations}=await import('../db/postgres/migrate.ts');
    const {getPostgresPool,closePostgresPool}=await import('../db/postgres/pool.ts');
    const migration=await runPostgresMigrations();
    assert.ok(
      migration.applied.includes('014_distributed_api_rate_limits')||
      migration.skipped.includes('014_distributed_api_rate_limits')
    );

    const key='integration:'+randomBytes(24).toString('hex');
    const keyHash=createHash('sha256').update(key).digest('hex');
    const {createRateLimitGuard,createRateLimitMiddleware}=await import('../middleware/rateLimit.ts');
    const first=createRateLimitMiddleware(createRateLimitGuard({limit:12,windowMs:60_000}),()=>key);
    const second=createRateLimitMiddleware(createRateLimitGuard({limit:12,windowMs:60_000}),()=>key);
    const pool=await getPostgresPool();
    try{
      const results=await Promise.all(Array.from({length:40},(_,index)=>new Promise<{status:number;nextCalled:boolean;headers:Record<string,string>}>(resolve=>{
        let status=200,nextCalled=false;
        const headers:Record<string,string>={};
        const req={headers:{},ip:'127.0.0.1'} as unknown as Request;
        const res={
          setHeader(name:string,value:string){headers[name]=value;return this;},
          status(code:number){status=code;return this;},
          json(_body:unknown){resolve({status,nextCalled,headers});return this;}
        } as unknown as Response;
        const middleware=index%2===0?first:second;
        middleware(req,res,(()=>{nextCalled=true;resolve({status,nextCalled,headers});}) as never);
      })));
      assert.equal(results.filter(result=>result.nextCalled).length,12,
        'independent middleware instances must share one twelve-request quota');
      assert.equal(results.filter(result=>result.status===429).length,28);
      assert.ok(results.filter(result=>result.status===429).every(result=>Number(result.headers['Retry-After'])>=1));
      const stored=await pool.query<{requests:number}>(
        'SELECT requests FROM api_rate_limits WHERE key_hash=$1',[keyHash]
      );
      assert.equal(Number(stored.rows[0]?.requests),12);
    }finally{
      await pool.query('DELETE FROM api_rate_limits WHERE key_hash=$1',[keyHash]);
      await closePostgresPool();
    }
  }
);
