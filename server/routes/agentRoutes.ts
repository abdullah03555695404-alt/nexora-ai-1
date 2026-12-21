import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,requireAdmin,type AuthedRequest} from '../middleware/auth.ts';
import {
  createTask,dailyCount,listTasks,getTask,eventList,metrics,workerList,dispatch,hrStatus
} from '../agents/agentHr.ts';
import {DEFAULT_AGENT_POLICY,ROLE_SYSTEM_PROMPTS} from '../agents/agentTypes.ts';
import {getAgentPlatformCatalog} from '../agents/agentPlatformCatalog.ts';
import {getNexoraWorkforce} from '../agents/agentWorkforce.ts';

export const agentRoutes=Router();
const kinds=new Set(['research','code','image','website','app']);
agentRoutes.use(requireAuth);

agentRoutes.get('/agents/workforce',(_req,res)=>{
  res.json(getNexoraWorkforce());
});

agentRoutes.get('/agents/platforms',(_req,res)=>{
  res.json(getAgentPlatformCatalog());
});

agentRoutes.post('/agents/tasks',async(req:AuthedRequest,res:Response)=>{
  try{
    const owner=req.auth!.user!.id;
    const {kind,title,prompt,payload,priority,assignedRole}=req.body||{};
    if(!kinds.has(kind)||typeof prompt!=='string'||!prompt.trim()||prompt.length>20000||
       (assignedRole!==undefined&&(typeof assignedRole!=='string'||!Object.prototype.hasOwnProperty.call(ROLE_SYSTEM_PROMPTS,assignedRole)))){
      res.status(400).json({error:'Valid kind and prompt (1–20000 chars) required.'});
      return;
    }
    if(await dailyCount(owner)>=DEFAULT_AGENT_POLICY.dailyTaskBudget){
      res.status(429).json({error:'Daily task budget reached; no provider request started.'});
      return;
    }
    const task=await createTask({
      ownerId:owner,kind,title:typeof title==='string'?title.slice(0,160):kind+' task',
      prompt:prompt.trim(),payload:{...(payload&&typeof payload==='object'&&!Array.isArray(payload)?payload:{}),...(assignedRole?{assignedRole}:{})},
      priority:Number(priority)||0,maxAttempts:DEFAULT_AGENT_POLICY.maxAttempts
    });
    res.status(201).json({task});
  }catch(error){
    const message=error instanceof Error?error.message:'Task creation failed';
    res.status(message==='TENANT_MEMBERSHIP_REQUIRED'?403:503).json({error:message});
  }
});

agentRoutes.get('/agents/tasks',async(req:AuthedRequest,res:Response)=>{
  try{res.json({tasks:await listTasks(req.auth!.user!.id,Number(req.query.limit)||30)});}
  catch(error){res.status(503).json({error:error instanceof Error?error.message:'Task listing failed'});}
});
agentRoutes.get('/agents/tasks/:id',async(req:AuthedRequest,res:Response)=>{
  try{
    const owner=req.auth!.user!.id;
    const task=await getTask(req.params.id,owner);
    if(!task){res.status(404).json({error:'Task not found'});return;}
    res.json({task,events:await eventList(owner,task.id)});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'Task lookup failed'});}
});
agentRoutes.post('/agents/dispatch',async(req:AuthedRequest,res:Response)=>{
  try{res.json({success:true,...await dispatch(req.auth!.user!.id)});}
  catch(error){res.status(503).json({error:error instanceof Error?error.message:'Dispatch failed'});}
});
agentRoutes.get('/agents/hr/status',requireAdmin,async(req:AuthedRequest,res:Response)=>{
  try{
    const owner=req.auth!.user!.id;
    res.json({workforce:await hrStatus(owner),workers:await workerList(owner),providerMetrics:await metrics(owner)});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'HR status unavailable'});}
});
agentRoutes.get('/agents/hr/audit',requireAdmin,async(req:AuthedRequest,res:Response)=>{
  try{
    const taskId=typeof req.query.taskId==='string'?req.query.taskId:undefined;
    res.json({events:await eventList(req.auth!.user!.id,taskId)});
  }catch(error){res.status(503).json({error:error instanceof Error?error.message:'HR audit unavailable'});}
});
agentRoutes.post('/agents/hr/dispatch',requireAdmin,async(req:AuthedRequest,res:Response)=>{
  try{res.json({success:true,...await dispatch(req.auth!.user!.id)});}
  catch(error){res.status(503).json({error:error instanceof Error?error.message:'HR dispatch failed'});}
});
