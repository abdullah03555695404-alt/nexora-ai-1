const SENSITIVE_KEY=/(password|passwd|token|secret|authorization|cookie|api[_-]?key|client[_-]?secret|private[_-]?key)/i;
const SENSITIVE_VALUE=/(Bearer\s+)[A-Za-z0-9._~+/-]+=*|((?:access|refresh|page_access)_token\s*[:=]\s*)[^\s&,;]+/gi;
export function redactText(value:string):string {
  return value.replace(SENSITIVE_VALUE,(_m,prefix,assignment)=>assignment?'[REDACTED]':(prefix||'')+'[REDACTED]')
    .replace(/([\w.-]+@[\w.-]+\.[A-Za-z]{2,})/g,'[EMAIL_REDACTED]');
}
export function redactValue(value:unknown,depth=0):unknown {
  if(depth>6)return '[TRUNCATED]';
  if(typeof value==='string')return redactText(value).slice(0,2000);
  if(Array.isArray(value))return value.slice(0,100).map(v=>redactValue(v,depth+1));
  if(value&&typeof value==='object') {
    const out:Record<string,unknown>={};
    for(const [key,item] of Object.entries(value as Record<string,unknown>))out[key]=SENSITIVE_KEY.test(key)?'[REDACTED]':redactValue(item,depth+1);
    return out;
  }
  return value;
}
