import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {provisionTenantForOwner,resolveTenantIdForOwner,getTenantRoleForOwner} from '../db/postgres/tenantIdentity.ts';
import {withTenant} from '../db/postgres/tenant.ts';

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

tenantRoutes.patch('/tenant/budget',async(req:AuthedRequest,res:Response)=>{
  try{
    const body=req.body||{};
    const dailyTokenCap=Number(body.dailyTokenCap);
    const maxConcurrency=Number(body.maxConcurrency??2);
    const dailySpendCapMicros=Number(body.dailySpendCapMicros??0);
    if(!Number.isInteger(dailyTokenCap)||dailyTokenCap<0||dailyTokenCap>1000000||
       !Number.isInteger(maxConcurrency)||maxConcurrency<1||maxConcurrency>16||
       !Number.isSafeInteger(dailySpendCapMicros)||dailySpendCapMicros!==0){
      res.status(400).json({error:'Token cap must be 0..1,000,000; concurrency 1..16; paid spend cap must remain zero.'});
      return;
    }
    const pool=await getPostgresPool();
    const ownerId=req.auth!.user!.id;
    const tenantId=await resolveTenantIdForOwner(pool,ownerId);
    const role=await getTenantRoleForOwner(pool,ownerId,tenantId);
    if(role!=='owner'&&role!=='admin'){res.status(403).json({error:'Tenant owner approval required.'});return;}
    const result=await withTenant(pool,{tenantId},client=>client.query(
      'UPDATE tenants SET daily_token_cap=$1,daily_spend_cap_micros=0,max_concurrency=$2,updated_at=now() WHERE id=$3 RETURNING id,daily_token_cap,daily_spend_cap_micros,max_concurrency',
      [dailyTokenCap,maxConcurrency,tenantId]
    ));
    res.json({budget:result.rows[0],paidSpend:'DISABLED'});
  }catch(error){res.status(400).json({error:error instanceof Error?error.message:'Tenant budget update failed'});}
});
