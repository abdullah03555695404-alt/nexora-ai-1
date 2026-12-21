import test from 'node:test';
import assert from 'node:assert/strict';
import {AGENT_PLATFORM_CATALOG,getAgentPlatformCatalog} from '../agents/agentPlatformCatalog.ts';

test('curates a broad set of external agent and app-builder platforms',()=>{
  assert.ok(AGENT_PLATFORM_CATALOG.length>=15);
  const ids=new Set(AGENT_PLATFORM_CATALOG.map(platform=>platform.id));
  for(const id of ['replit-agent','lovable','bolt','v0','openhands','devin','dify','flowise','langflow','n8n','crewai','langgraph','autogen','google-adk','openai-agents-sdk','composio']){
    assert.ok(ids.has(id),`missing platform: ${id}`);
  }
});

test('catalog never reports an external platform connected without credentials',()=>{
  const catalog=getAgentPlatformCatalog();
  assert.equal(catalog.total,16);
  assert.equal(catalog.connected,0);
  assert.equal(catalog.pending,16);
  assert.ok(catalog.platforms.every(platform=>platform.status==='catalogued_not_connected'));
  assert.ok(catalog.platforms.every(platform=>platform.credentialRequired));
});

test('all catalog destinations use HTTPS and have official docs links',()=>{
  for(const platform of AGENT_PLATFORM_CATALOG){
    assert.equal(new URL(platform.url).protocol,'https:');
    assert.equal(new URL(platform.docsUrl).protocol,'https:');
  }
});
