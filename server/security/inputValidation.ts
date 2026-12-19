export type ValidationResult<T>={ok:true;value:T}|{ok:false;code:string};
export function normalizeEmail(value:unknown):ValidationResult<string>{
  if(typeof value!=='string')return {ok:false,code:'EMAIL_INVALID'};
  const email=value.trim().toLowerCase();
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {ok:false,code:'EMAIL_INVALID'};
  return {ok:true,value:email};
}
export function normalizeDisplayName(value:unknown):ValidationResult<string>{
  if(typeof value!=='string')return {ok:false,code:'NAME_INVALID'};
  const name=value.normalize('NFKC').trim().replace(/[\u0000-\u001f\u007f]/g,'');
  if(name.length<2||name.length>60)return {ok:false,code:'NAME_INVALID'};
  return {ok:true,value:name};
}
export function validatePassword(value:unknown):ValidationResult<string>{
  if(typeof value!=='string'||value.length<8||value.length>128||/[\u0000-\u001f\u007f]/.test(value))return {ok:false,code:'PASSWORD_INVALID'};
  return {ok:true,value};
}
export function validatePasscode(value:unknown):ValidationResult<string>{
  if(typeof value!=='string'||value.length<8||value.length>128)return {ok:false,code:'PASSCODE_INVALID'};
  return {ok:true,value};
}
export function boundedInteger(value:unknown,min:number,max:number):ValidationResult<number>{
  const n=typeof value==='number'?value:typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
  if(!Number.isSafeInteger(n)||n<min||n>max)return {ok:false,code:'INTEGER_OUT_OF_RANGE'};
  return {ok:true,value:n};
}
