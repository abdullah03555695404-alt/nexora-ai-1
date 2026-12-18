import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {createPublication,getPublication,exportPublicationZip,createKanoonchaKamroyTemplate} from '../publications/publicationService.ts';

export const publicationRoutes=Router();
publicationRoutes.use(requireAuth);
publicationRoutes.post('/publications',async(req:AuthedRequest,res:Response)=>{
  try{
    const body=req.body||{};
    if(typeof body.title!=='string'||typeof body.slug!=='string'||!body.content||typeof body.content!=='object'){
      res.status(400).json({error:'title, slug and content are required'});return;
    }
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const publication=await createPublication(pool,{
      tenantId,title:body.title,slug:body.slug,language:body.language,
      format:body.format,content:body.content
    });
    res.status(201).json({publication});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'Publication creation failed'});}
});
publicationRoutes.post('/publications/kanooncha-kamroy/template',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    res.status(201).json({publication:await createKanoonchaKamroyTemplate(pool,tenantId)});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'Template creation failed'});}
});
publicationRoutes.get('/publications/:id',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const publication=await getPublication(pool,tenantId,req.params.id);
    if(!publication){res.status(404).json({error:'Publication not found'});return;}
    res.json({publication});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'Publication lookup failed'});}
});
publicationRoutes.get('/publications/:id/export.zip',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const file=await exportPublicationZip(pool,tenantId,req.params.id);
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition',`attachment; filename="${file.filename}"`);
    res.send(file.content);
  }catch(error){res.status(404).json({error:error instanceof Error?error.message:'Publication export failed'});}
});
