import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {test} from 'node:test';
import type {Request,Response} from 'express';
import {rateLimitAuth} from '../middleware/auth.ts';

const testUrl=process.env.TEST_DATABASE_URL;

test(
  'rateLimitAuth enforces one shared atomic limit across concurrent requests',
  {skip:!testUrl?'TEST_DATABASE_URL is not configured; requires the disposable PostgreSQL CI database.':false},
  async()=>{
    process.env.DATABASE_URL=testUrl!;
    process.env.PG_SSL=process.env.TEST_PG_SSL||'false';
    const {runPostgresMigrations}=await import('../db/postgres/migrate.ts');
    const {getPostgresPool,closePostgresPool}=await import('../db/postgres/pool.ts');
    const migration=await runPostgresMigrations();
    assert.ok(
      migration.applied.includes('011_distributed_auth_rate_limit')||
      migration.skipped.includes('011_distributed_auth_rate_limit')
    );

    const ip='198.51.100.'+(1+randomBytes(1)[0]%200);
    const actorKeyHash=createHash('sha256').update('ip:'+ip).digest('hex');
    const pool=await getPostgresPool();
    try{
      const results=await Promise.all(Array.from({length:40},async()=>{
        let status=200,nextCalled=false;
        const headers:Record<string,string>={};
        const req={ip,headers:{},socket:{remoteAddress:ip}} as unknown as Request;
        const res={
          setHeader(name:string,value:string){headers[name]=value;return this;},
          status(code:number){status=code;return this;},
          json(_value:unknown){return this;}
        } as unknown as Response;
        await rateLimitAuth(req,res,(()=>{nextCalled=true;}) as never);
        return {status,headers,nextCalled};
      }));
      assert.equal(results.filter(result=>result.nextCalled).length,15,
        'exactly fifteen simultaneous attempts should pass');
      assert.equal(results.filter(result=>result.status===429).length,25,
        'the remaining attempts should receive HTTP 429');
      assert.ok(results.filter(result=>result.status===429).every(result=>result.headers['Retry-After']==='60'));
      const stored=await pool.query<{attempts:number}>(
        'SELECT attempts FROM auth_rate_limits WHERE actor_key_hash=$1',[actorKeyHash]
      );
      assert.equal(Number(stored.rows[0]?.attempts),15);
    }finally{
      await pool.query('DELETE FROM auth_rate_limits WHERE actor_key_hash=$1',[actorKeyHash]);
      await closePostgresPool();
    }
  }
);
