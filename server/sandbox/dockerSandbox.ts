import {spawn} from 'node:child_process';

export interface SandboxResult {stdout:string;stderr:string;exitCode:number;}
/**
 * Requires a preloaded, pinned sandbox image. --pull=never prevents surprise
 * network pulls; --network=none, read-only rootfs, no capabilities, bounded
 * memory/CPU/PIDs and no host mounts isolate untrusted source.
 */
export async function runIsolatedJavaScript(
  source:string,options:{timeoutMs?:number;maxOutputBytes?:number}={}
):Promise<SandboxResult>{
  if(typeof source!=='string'||source.length>128_000)throw new Error('SANDBOX_SOURCE_LIMIT');
  const timeoutMs=Math.max(1000,Math.min(30000,options.timeoutMs??10000));
  const maxOutput=Math.max(1024,Math.min(256_000,options.maxOutputBytes??64_000));
  return new Promise((resolve,reject)=>{
    const child=spawn('docker',[
      'run','--rm','--pull=never','--network=none','--read-only',
      '--cap-drop=ALL','--security-opt=no-new-privileges',
      '--memory=256m','--cpus=0.5','--pids-limit=32',
      '--user=65532:65532','--tmpfs','/tmp:rw,noexec,nosuid,size=16m',
      '-i','node:22-alpine','node','--input-type=module','-'
    ],{stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH||'/usr/bin:/bin'}});
    let stdout='',stderr='',settled=false;
    const finish=(error?:Error,result?:SandboxResult)=>{
      if(settled)return;settled=true;clearTimeout(timer);
      if(error)reject(error);else resolve(result!);
    };
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new Error('SANDBOX_TIMEOUT'));},timeoutMs);
    child.stdout.on('data',chunk=>{
      stdout+=String(chunk);
      if(Buffer.byteLength(stdout)>maxOutput){child.kill('SIGKILL');finish(new Error('SANDBOX_OUTPUT_LIMIT'));}
    });
    child.stderr.on('data',chunk=>{
      stderr+=String(chunk);
      if(Buffer.byteLength(stderr)>maxOutput){child.kill('SIGKILL');finish(new Error('SANDBOX_OUTPUT_LIMIT'));}
    });
    child.once('error',error=>{
      finish(new Error(`SANDBOX_RUNTIME_UNAVAILABLE: ${error.message}`));
    });
    child.once('close',code=>{
      if(code===0)finish(undefined,{stdout,stderr,exitCode:0});
      else finish(new Error(`SANDBOX_EXECUTION_FAILED:${code}:${stderr.slice(-1000)}`));
    });
    child.stdin.end(source);
  });
}
