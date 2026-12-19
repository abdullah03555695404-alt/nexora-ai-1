import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import { createFacebookPageAdapter } from '../social/facebookGraphAdapter.ts';

const keys = ['FB_APP_ID','FB_APP_SECRET','FB_PAGE_ID','FB_PAGE_ACCESS_TOKEN','FB_PUBLISH_MODE','FB_GRAPH_API_VERSION'] as const;
const old = new Map(keys.map(key => [key, process.env[key]]));
afterEach(() => {
  for (const key of keys) {
    const value = old.get(key);
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  globalThis.fetch = originalFetch;

});
const originalFetch = globalThis.fetch;

function setup(mode = 'development') {
  process.env.FB_APP_ID = '123456789012345';
  process.env.FB_APP_SECRET = 'test-secret';
  process.env.FB_PAGE_ID = '123456789012345';
  process.env.FB_PAGE_ACCESS_TOKEN = 'test-page-token';
  process.env.FB_PUBLISH_MODE = mode;
  process.env.FB_GRAPH_API_VERSION = 'v27.0';
}

describe('Facebook Graph Page adapter', () => {
  it('fails explicitly when credentials are absent', async () => {
    for (const key of ['FB_APP_ID','FB_APP_SECRET','FB_PAGE_ID','FB_PAGE_ACCESS_TOKEN']) delete process.env[key];
    await assert.rejects(() => createFacebookPageAdapter().publish({ id:'job-1', platform:'facebook', content:{text:'test'} }), /FACEBOOK_CREDENTIALS_NOT_CONFIGURED/);
  });
  it('checks app token and page identity, then creates an unpublished development post', async () => {
    setup();
    const calls: Array<{url:string;method:string;body?:string}> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({url, method:init?.method || 'GET', body: typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : undefined});
      let payload: Record<string, unknown>;
      if (url.includes('/debug_token?')) payload = {data:{is_valid:true,app_id:'123456789012345',scopes:['pages_manage_posts','pages_read_engagement','pages_show_list']}};
      else if (url.includes('/123456789012345?')) payload = {id:'123456789012345'};
      else if (url.includes('/feed?')) payload = {data:[]};
      else payload = {id:'123456789012345_999'};
      return new Response(JSON.stringify(payload), {status:200,headers:{'content-type':'application/json'}});
    }) as typeof fetch;
    const adapter = createFacebookPageAdapter();
    const receipt = await adapter.publish({id:'job-1',platform:'facebook',content:{text:'Hello from test'}});
    assert.equal(receipt.externalPostId,'123456789012345_999');
    const publishCall = calls.find(call => call.method === 'POST');
    assert.ok(publishCall?.body?.includes('published=false'));
    assert.ok(publishCall?.body?.includes('NEXORA-'));
  });
  it('reuses a previously found marker instead of publishing a duplicate', async () => {
    setup('live');
    let postCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      let payload: Record<string, unknown>;
      if (url.includes('/debug_token?')) payload = {data:{is_valid:true,app_id:'123456789012345',scopes:['pages_manage_posts','pages_read_engagement','pages_show_list']}};
      else if (url.includes('/123456789012345?')) payload = {id:'123456789012345'};
      else if (url.includes('/feed?')) payload = {data:[{id:'123456789012345_999',message:'[NEXORA-' + createHash('sha256').update('job-1').digest('hex').slice(0,20) + ']'}]};
      else { postCalls++; payload = {id:'123456789012345_1000'}; }
      return new Response(JSON.stringify(payload), {status:200,headers:{'content-type':'application/json'}});
    }) as typeof fetch;
    const adapter = createFacebookPageAdapter();
    const receipt = await adapter.publish({id:'job-1',platform:'facebook',content:{text:'Hello'}});
    assert.equal(receipt.externalPostId,'123456789012345_999');
    assert.equal(postCalls,0);
  });
  it('rejects a Graph API permission/token failure without exposing the token', async () => {
    setup();
    globalThis.fetch = (async () => new Response(JSON.stringify({error:{code:190,message:'secret must not be surfaced'}}), {status:400})) as typeof fetch;
    await assert.rejects(() => createFacebookPageAdapter().publish({id:'job-1',platform:'facebook',content:{text:'Hello'}}), /FACEBOOK_PAGE_TOKEN_INVALID_OR_EXPIRED/);
  });
  it('rejects a mismatched Page ID before attempting publication', async () => {
    setup();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url=String(input);
      const payload=url.includes('/debug_token?')
        ? {data:{is_valid:true,app_id:'123456789012345',scopes:['pages_manage_posts','pages_read_engagement','pages_show_list']}}
        : {id:'999999999999999'};
      return new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
    }) as typeof fetch;
    await assert.rejects(
      ()=>createFacebookPageAdapter().publish({id:'wrong-page',platform:'facebook',content:{text:'Hello'}}),
      /FACEBOOK_PAGE_ID_MISMATCH/
    );
  });
  it('returns an explicit rate-limit error and retry hint', async () => {
    setup();
    globalThis.fetch = (async () => new Response(JSON.stringify({error:{code:4}}),{
      status:429,headers:{'content-type':'application/json','retry-after':'5'}
    })) as typeof fetch;
    await assert.rejects(
      ()=>createFacebookPageAdapter().publish({id:'rate-limit',platform:'facebook',content:{text:'Hello'}}),
      (error:Error & {retryAfterMs?:number})=>error.message==='FACEBOOK_RATE_LIMITED'&&Number(error.retryAfterMs)>=1000
    );
  });
  it('distinguishes an expired Page token from other provider failures', async () => {
    setup();
    globalThis.fetch = (async () => new Response(JSON.stringify({error:{code:190,error_subcode:463}}),{
      status:400,headers:{'content-type':'application/json'}
    })) as typeof fetch;
    await assert.rejects(
      ()=>createFacebookPageAdapter().publish({id:'expired-token',platform:'facebook',content:{text:'Hello'}}),
      /FACEBOOK_PAGE_TOKEN_EXPIRED/
    );
  });


  it('requires explicit live mode and sends a published post only after preflight succeeds', async () => {
    setup('live');
    let postBody = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/debug_token?')) return new Response(JSON.stringify({data:{is_valid:true,app_id:'123456789012345',scopes:['pages_manage_posts','pages_read_engagement','pages_show_list']}}),{status:200});
      if (url.includes('/123456789012345?')) return new Response(JSON.stringify({id:'123456789012345'}),{status:200});
      if (url.includes('/feed?')) return new Response(JSON.stringify({data:[]}),{status:200});
      postBody = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body||'');
      return new Response(JSON.stringify({id:'123456789012345_1001'}),{status:200});
    }) as typeof fetch;
    const receipt = await createFacebookPageAdapter().publish({id:'live-preflight-test',platform:'facebook',content:{text:'Live mode guarded test'}});
    assert.equal(receipt.externalPostId,'123456789012345_1001');
    assert.ok(postBody.includes('message='));
    assert.equal(postBody.includes('published=false'),false);
  });
});
