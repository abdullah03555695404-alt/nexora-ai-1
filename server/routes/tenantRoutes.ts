import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {provisionTenantForOwner,resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';

export const tenantRoutes=Router();
tenantRoutes.use(requireAuth);
tenantRoutes.get('/tenant/current',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    res.json({tenantId});
  }catch(error){res.status(404).json({error:error instanceof Error?error.message:'Tenant not found'});}
});
tenantRoutes.post('/tenant/provision',async(req:AuthedRequest,res:Response)=>{
  try{
    const body=req.body||{};
    if(typeof body.name!=='string'||typeof body.slug!=='string'){
      res.status(400).json({error:'Tenant name and slug are required'});return;
    }
    const pool=await getPostgresPool();
    const tenantId=await provisionTenantForOwner(pool,{
      userId:req.auth!.user!.id,name:body.name,slug:body.slug
    });
    res.status(201).json({
      tenantId,
      status:'created',
      dailySpendCapMicros:0,
      dailyTokenCap:0,
      note:'Provider work remains blocked until the owner configures a daily token budget. Spend cap defaults to zero.'
    });
  }catch(error){res.status(400).json({error:error instanceof Error?error.message:'Tenant provisioning failed'});}
});
