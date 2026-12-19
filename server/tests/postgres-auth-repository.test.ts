import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PgPool, PgResult } from '../agents/postgresQueue.ts';
import { PostgresAuthRepository, hashPassword, verifyPassword, hashSessionToken } from '../db/postgres/authRepository.ts';

function mockPool(handler:(sql:string,params:unknown[])=>PgResult<unknown>):PgPool {
  return {
    async connect(){ throw new Error('NOT_USED'); },
    async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>> {
      return handler(sql,params) as PgResult<T>;
    }
  };
}
test('password hashes are salted and verified without storing plaintext',()=>{
  const a=hashPassword('sample-only-password');
  const b=hashPassword('sample-only-password');
  assert.notEqual(a,b);
  assert.equal(verifyPassword('sample-only-password',a),true);
  assert.equal(verifyPassword('wrong-password',a),false);
  assert.equal(verifyPassword('sample-only-password','malformed'),false);
});
test('session tokens are HMAC hashed and never used as database identifiers',()=>{
  const a=hashSessionToken('opaque-token','test-secret');
  assert.match(a,/^[a-f0-9]{64}$/);
  assert.notEqual(a,'opaque-token');
  assert.throws(()=>hashSessionToken('opaque-token',''));
});
test('repository uses parameterized SQL and maps a user without password hash',async()=>{
  let captured:{sql:string;params:unknown[]}|undefined;
  const pool=mockPool((sql,params)=>{
    captured={sql,params};
    return {rows:[{id:'u1',email:'user@example.invalid',name:'Test User',password_hash:'never-return-this',role:'member',status:'active',daily_limit_override:null,created_at:'2026-01-01T00:00:00Z'}],rowCount:1};
  });
  const repo=new PostgresAuthRepository(pool,{sessionSecret:'unit-test-secret'});
  const user=await repo.findUserById('u1');
  assert.equal(user?.id,'u1');
  assert.equal('password_hash' in (user||{}),false);
  assert.equal(captured?.params[0],'u1');
  assert.match(captured?.sql||'',/WHERE id=\$1/);
});
test('repository rejects missing session secret before database access',()=>{
  const pool=mockPool(()=>({rows:[],rowCount:0}));
  assert.throws(()=>new PostgresAuthRepository(pool,{sessionSecret:''}),/SESSION_SECRET_REQUIRED/);
});

test('session remains discoverable after repository recreation (mock restart simulation)',async()=>{
  let stored:{tokenHash:string;userId:string;expiresAt:Date}|null=null;
  const pool:PgPool={
    async connect(){throw new Error('NOT_USED');},
    async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
      if(sql.startsWith('INSERT INTO sessions')){stored={tokenHash:String(params[0]),userId:String(params[1]),expiresAt:params[2] as Date};return {rows:[],rowCount:1};}
      if(sql.includes('FROM sessions s JOIN users u')){
        if(stored&&stored.tokenHash===params[0]&&stored.expiresAt.getTime()>Date.now()){
          return {rows:[{token_hash:stored.tokenHash,user_id:stored.userId,expires_at:stored.expiresAt.toISOString(),session_created_at:new Date().toISOString(),id:stored.userId,email:'restart@example.invalid',name:'Restart Test',password_hash:'opaque-test-hash',role:'member',status:'active',daily_limit_override:null,created_at:new Date().toISOString()}] as T[],rowCount:1};
        }
        return {rows:[],rowCount:0};
      }
      throw new Error('UNEXPECTED_QUERY');
    }
  };
  const firstProcess=new PostgresAuthRepository(pool,{sessionSecret:'restart-test-secret'});
  const created=await firstProcess.createSession('restart-user');
  const secondProcess=new PostgresAuthRepository(pool,{sessionSecret:'restart-test-secret'});
  const restored=await secondProcess.findSession(created.token);
  assert.equal(restored?.user.id,'restart-user');
  assert.equal(restored?.session.token_hash,created.tokenHash);
  assert.equal('password_hash' in (restored?.user||{}),false);
});
