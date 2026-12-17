import crypto from 'node:crypto';
import {Router} from 'express';
import {NIGHTLY_CRON,runNightJob,type NightJob,type NightOps} from '../agents/nightlyScheduler.ts';
let ops:NightOps|null=null;
export function configureNightOps(value:NightOps){ops=value;}
export const internalCronRoutes=Router();
const allowed=new Set(NIGHTLY_CRON.map(x=>x.job));
function safeEqual(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);}
internalCronRoutes.post('/internal/cron/:job',async(req,res)=>{
 const expected=(process.env.NEXORA_CRON_SECRET||'').trim();
 if(!expected){res.status(503).json({error:'Cron secret is not configured; scheduler disabled.'});return;}
 const auth=req.headers.authorization||'';const supplied=auth.startsWith('Bearer ')?auth.slice(7):'';
 if(!safeEqual(supplied,expected)){res.status(401).json({error:'Unauthorized'});return;}
 const job=String(req.params.job) as NightJob;
 if(!allowed.has(job)){res.status(404).json({error:'Unknown scheduled job'});return;}
 if(!ops){res.status(503).json({error:'Night operations adapter is not configured; no work was run.'});return;}
 try{res.json(await runNightJob(job,ops));}catch(e){res.status(500).json({error:e instanceof Error?e.message:'Scheduled job failed'});}
});
