import {getPostgresPool} from '../db/postgres/pool.ts';
import {startFairTenantWorker} from './workerRuntime.ts';
import {createTaskHandlers} from './taskHandlers.ts';\nimport {startSocialPublisher} from './socialPublisher.ts';

if(process.env.NEXORA_WORKER_ENABLED!=='true'){
  process.stdout.write('NEXORA worker disabled. Set NEXORA_WORKER_ENABLED=true on a persistent worker host.\n');
}else{
  const pool=await getPostgresPool();
  const socialController=new AbortController();\n  void startSocialPublisher(socialController.signal).catch(error=>process.stderr.write('[social-publisher] stopped: '+String(error)+'\\n'));\n  const handle=await startFairTenantWorker(pool,createTaskHandlers(),{
    workerId:process.env.NEXORA_WORKER_ID||`nexora-worker-${process.pid}`,
    concurrency:Number(process.env.NEXORA_WORKER_CONCURRENCY||2),
    pollMs:Number(process.env.NEXORA_WORKER_POLL_MS||2000),
    leaseSeconds:120,heartbeatMs:30000,reapEveryLoops:10
  });
  process.stdout.write('NEXORA fair tenant worker started.\n');
  const stop=()=>{socialController.abort();void handle.stop().finally(()=>process.exit(0));};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
