import test from 'node:test';
import assert from 'node:assert/strict';
import {runMockSocialWorkflow} from '../agents/mockSocialWorkflow.ts';
import type {PgPool,PgClient,PgResult} from '../agents/postgresQueue.ts';

class WorkflowClient implements PgClient {
  calls:string[]=[];
  released=false;
  constructor(private respond:(sql:string,params:unknown[])=>PgResult){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push(sql);return this.respond(sql,params) as PgResult<T>;
  }
  release(){this.released=true;}
}
class WorkflowPool implements PgPool {
  calls:string[]=[];
  async connect(){
    return new WorkflowClient((sql,params)=>{
      this.calls.push(sql);
      if(sql.includes('INSERT INTO social_posts'))return {rows:[{id:'post-e2e',status:'pending'}],rowCount:1};
      if(sql.includes("SET status='queued'"))return {rows:[{id:'post-e2e',platform:'instagram',status:'queued'}],rowCount:1};
      if(sql.includes("SET status='approved'"))return {rows:[{id:'post-e2e',platform:'instagram',status:'approved',scheduled_at:params[0]}],rowCount:1};
      return {rows:[],rowCount:1};
    });
  }
  async query<T=Record<string,unknown>>():Promise<PgResult<T>>{return {rows:[],rowCount:1} as PgResult<T>;}
}

test('mock E2E workflow creates task, verifies encrypted OAuth token, schedules post and updates status',async()=>{
  const previous=process.env.NEXORA_PUBLIC_URL;
  process.env.NEXORA_PUBLIC_URL='https://nexora.example.test';
  try{
    const pool=new WorkflowPool();
    const result=await runMockSocialWorkflow({
      pool,taskId:'task-e2e',tenantId:'11111111-1111-4111-8111-111111111111',
      oauthToken:'mock-oauth-token-not-a-secret',encryptionKey:Buffer.alloc(32,9),
      platform:'instagram',content:{text:'A mock scheduled post'},
      scheduledAt:new Date(Date.now()+60*60_000).toISOString()
    });
    assert.equal(result.status,'succeeded');
    assert.equal(result.output?.postId,'post-e2e');
    assert.deepEqual(result.events,[
      'task:created','agent:queued','agent:running','task:picked_up',
      'oauth:verified','social:scheduled','task:status_updated','agent:succeeded'
    ]);
    assert.ok(pool.calls.some(sql=>sql.includes('INSERT INTO social_posts')));
    assert.ok(pool.calls.some(sql=>sql.includes("SET status='queued'")));
    assert.ok(pool.calls.some(sql=>sql.includes("SET status='approved'")));
    assert.equal(result.events.join('|').includes('mock-oauth-token-not-a-secret'),false);
  }finally{
    if(previous===undefined)delete process.env.NEXORA_PUBLIC_URL;
    else process.env.NEXORA_PUBLIC_URL=previous;
  }
});
