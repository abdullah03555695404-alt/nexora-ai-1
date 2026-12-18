import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {saveBuilderProject,exportBuilderProject} from '../builders/projectBuilder.ts';

export const projectBuilderRoutes=Router();
projectBuilderRoutes.use(requireAuth);
projectBuilderRoutes.post('/builder/projects',async(req:AuthedRequest,res:Response)=>{
  try{
    const body=req.body||{};
    if(!['website','app'].includes(body.kind)||typeof body.name!=='string'||typeof body.slug!=='string'){
      res.status(400).json({error:'kind, name and slug are required'});return;
    }
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const result=await saveBuilderProject(pool,{tenantId,name:body.name,slug:body.slug,kind:body.kind});
    res.status(201).json(result);
  }catch(error){res.status(400).json({error:error instanceof Error?error.message:'Project generation failed'});}
});
projectBuilderRoutes.get('/builder/projects/:id/export.zip',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const file=await exportBuilderProject(pool,tenantId,req.params.id);
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition',`attachment; filename="${file.filename}"`);
    res.send(file.content);
  }catch(error){res.status(404).json({error:error instanceof Error?error.message:'Project export failed'});}
});
