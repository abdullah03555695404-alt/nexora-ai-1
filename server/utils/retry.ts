export interface RetryOptions {attempts?:number;baseDelayMs?:number;maxDelayMs?:number;shouldRetry?:(error:unknown)=>boolean;sleep?:(ms:number)=>Promise<void>;random?:()=>number;}
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export function isTransientDatabaseError(error:unknown):boolean {
  const code=error&&typeof error==='object'&&'code' in error?String((error as {code?:unknown}).code||''):'';
  return ['08000','08003','08006','08001','57P01','53300','40001','40P01'].includes(code);
}
/** Bounded retry with jitter. Never retries by default unless caller opts in. */
export async function retryTransient<T>(operation:()=>Promise<T>,options:RetryOptions={}):Promise<T>{
  const attempts=Math.max(1,Math.min(5,options.attempts??3));
  const base=Math.max(25,Math.min(5000,options.baseDelayMs??150));
  const max=Math.max(base,Math.min(30000,options.maxDelayMs??3000));
  const wait=options.sleep||sleep,random=options.random||Math.random;
  const shouldRetry=options.shouldRetry||isTransientDatabaseError;
  for(let attempt=1;;attempt++){
    try{return await operation();}
    catch(error){
      if(attempt>=attempts||!shouldRetry(error))throw error;
      const delay=Math.min(max,base*2**(attempt-1));
      await wait(Math.floor(delay*(0.5+random()*0.5)));
    }
  }
}
