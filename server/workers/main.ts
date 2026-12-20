import {notifyOpsAlert} from '../monitoring/alerts.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {startFairTenantWorker} from './workerRuntime.ts';
import {parseWorkerRuntimeConfig} from './workerRuntimeConfig.ts';
import {createTaskHandlers} from './taskHandlers.ts';
import {startSocialPublisher} from './socialPublisher.ts';

if(process.env.NEXORA_WORKER_ENABLED!=='true'){
  process.stdout.write('NEXORA worker disabled. Set NEXORA_WORKER_ENABLED=true on a persistent worker host.\n');
}else{
  process.on('uncaughtException',(error)=>{
    process.stderr.write('[worker] fatal uncaught exception: '+error.name+'\\n');
    void notifyOpsAlert('worker_fatal_exception',error.name).finally(()=>process.exit(1));
  });
  process.on('unhandledRejection',(reason)=>{
    const name=reason instanceof Error?reason.name:'unhandled_rejection';
    process.stderr.write('[worker] fatal unhandled rejection: '+name+'\\n');
    void notifyOpsAlert('worker_fatal_rejection',name).finally(()=>process.exit(1));
  });
  const pool=await getPostgresPool();
  const socialController=new AbortController();
  void startSocialPublisher(socialController.signal).catch(error=>{process.stderr.write('[social-publisher] stopped: '+(error instanceof Error?error.name:'unknown')+'\\n');void notifyOpsAlert('social_publisher_stopped',error instanceof Error?error.name:'unknown');});
  const workerConfig=parseWorkerRuntimeConfig({
    ...process.env,
    NEXORA_WORKER_ID:process.env.NEXORA_WORKER_ID||`nexora-worker-${process.pid}`
  });
  const handle=await startFairTenantWorker(pool,createTaskHandlers(),{
    ...workerConfig,reapEveryLoops:10
  });
  process.stdout.write('NEXORA fair tenant worker started.\n');
  const stop=()=>{socialController.abort();void handle.stop().finally(()=>process.exit(0));};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
