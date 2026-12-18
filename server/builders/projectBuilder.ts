import JSZip from 'jszip';
import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';

export type BuilderKind='website'|'app';
export function buildProjectScaffold(input:{name:string;slug:string;kind:BuilderKind}):Record<string,string>{
  const title=input.name.trim().slice(0,120);
  const slug=input.slug.toLowerCase().trim();
  if(!title||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug))throw new Error('INVALID_PROJECT_NAME_OR_SLUG');
  const pkg={
    name:slug,private:true,type:'module',
    scripts:{dev:'vite',build:'vite build',test:'node --test tests/*.test.mjs'},
    dependencies:{react:'^19.0.1','react-dom':'^19.0.1',express:'^4.21.2'},
    devDependencies:{vite:'^8.3.0',typescript:'^5.9.3'}
  };
  const safeTitle=title.replace(/[<>&"]/g,'');
  const files:Record<string,string>={
    'package.json':JSON.stringify(pkg,null,2),
    'index.html':'<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/src/main.tsx"></script></html>',
    'src/main.tsx':"import React from 'react';import{createRoot}from'react-dom/client';import App from './App';createRoot(document.getElementById('root')!).render(<App/>);",
    'src/App.tsx':"import React from 'react';export default function App(){return <main><h1>"+safeTitle+"</h1><p>Built with NEXORA AI.</p></main>}",
    'server/index.ts':"import express from 'express';const app=express();app.disable('x-powered-by');app.get('/api/health',(_req,res)=>res.json({status:'ok'}));export default app;",
    'api/index.ts':"export {default} from '../server/index.ts';",
    'migrations/001_schema.sql':"CREATE TABLE tenant_records(id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES tenants(id),payload jsonb NOT NULL DEFAULT '{}'::jsonb,created_at timestamptz NOT NULL DEFAULT now());ALTER TABLE tenant_records ENABLE ROW LEVEL SECURITY;ALTER TABLE tenant_records FORCE ROW LEVEL SECURITY;CREATE POLICY tenant_records_isolation ON tenant_records USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);",
    'tests/smoke.test.mjs':"import test from 'node:test';import assert from 'node:assert/strict';import{readFile}from'node:fs/promises';test('generated project has entry points',async()=>{assert.match(await readFile('index.html','utf8'),/root/);assert.ok((await readFile('server/index.ts','utf8')).includes('/api/health'));});",
    'vercel.json':JSON.stringify({buildCommand:'npm run build',outputDirectory:'dist',rewrites:[{source:'/api/(.*)',destination:'/api/index.ts'}]},null,2),
    'README.md':'# '+safeTitle+'\n\nGenerated NEXORA AI '+input.kind+' scaffold. Review dependencies, environment variables, tenant auth and tests before deployment. Deployment is not automatic.\n'
  };
  return files;
}
export function smokeCheckScaffold(files:Record<string,string>){
  const required=['package.json','index.html','src/main.tsx','src/App.tsx','server/index.ts','api/index.ts','migrations/001_schema.sql','tests/smoke.test.mjs','vercel.json'];
  const missing=required.filter(path=>typeof files[path]!=='string'||!files[path].trim());
  const checks=[
    {name:'required-files',passed:missing.length===0,detail:missing.length?missing.join(', '):'all required files present'},
    {name:'tenant-schema',passed:files['migrations/001_schema.sql']?.includes('app.tenant_id')===true,detail:'tenant RLS policy must exist'},
    {name:'health-route',passed:files['server/index.ts']?.includes('/api/health')===true,detail:'API health route must exist'},
    {name:'deployment-manifest',passed:files['vercel.json']?.includes('buildCommand')===true,detail:'Vercel manifest must define build'}
  ];
  return {passed:checks.every(x=>x.passed),checks};
}
export async function saveBuilderProject(pool:PgPool,input:{
  tenantId:string;name:string;slug:string;kind:BuilderKind
}){
  const files=buildProjectScaffold(input);
  const smoke=smokeCheckScaffold(files);
  if(!smoke.passed)throw new Error('GENERATED_SCAFFOLD_SMOKE_FAILED');
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const result=await client.query(
      'INSERT INTO builder_projects(tenant_id,name,slug,kind,files,deployment_manifest,status) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) RETURNING id,name,slug,kind,status,created_at',
      [input.tenantId,input.name,input.slug,input.kind,JSON.stringify(files),JSON.stringify(JSON.parse(files['vercel.json'])),'tested']
    );
    return {project:result.rows[0],smoke};
  });
}
export async function exportBuilderProject(pool:PgPool,tenantId:string,id:string){
  const project=await withTenant(pool,{tenantId},async client=>{
    const r=await client.query('SELECT name,slug,files FROM builder_projects WHERE tenant_id=$1 AND id=$2',[tenantId,id]);
    return r.rows[0]||null;
  });
  if(!project)throw new Error('BUILDER_PROJECT_NOT_FOUND');
  const zip=new JSZip();
  for(const [file,content] of Object.entries(project.files as Record<string,string>))zip.file(file,content);
  return {filename:project.slug+'.zip',content:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})};
}
