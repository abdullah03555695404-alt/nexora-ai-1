import test from 'node:test';
import assert from 'node:assert/strict';
import {createTaskHandlers} from '../workers/taskHandlers.ts';

test('media task handlers fail closed unless free-tier execution is explicitly confirmed',async()=>{
  const previous=process.env.NEXORA_MEDIA_FREE_TIER_CONFIRMED;
  delete process.env.NEXORA_MEDIA_FREE_TIER_CONFIRMED;
  try{
    const handlers=createTaskHandlers();
    for(const kind of ['image','audio','video']){
      await assert.rejects(()=>handlers[kind]({
        id:'task-1',owner_id:'owner-1',department:'media',kind,title:'Media task',prompt:'Make media',priority:0,attempt:0,max_attempts:3,checkpoint:{}
      },{workerId:'worker-1',tenantId:'tenant-1',signal:new AbortController().signal,checkpoint:async()=>{}}),/MEDIA_FREE_TIER_NOT_CONFIRMED/);
    }
  }finally{
    if(previous===undefined)delete process.env.NEXORA_MEDIA_FREE_TIER_CONFIRMED;
    else process.env.NEXORA_MEDIA_FREE_TIER_CONFIRMED=previous;
  }
});
