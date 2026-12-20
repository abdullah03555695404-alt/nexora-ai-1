import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';

export interface EncryptedOAuthToken {ciphertext:string;iv:string;authTag:string;}
export interface OAuthStatePayload {subject:string;nonce:string;issuedAt:number;}
const STATE_TTL_MS=10*60_000;
export function encryptOAuthToken(token:string,key:Buffer):EncryptedOAuthToken {
  if(!Buffer.isBuffer(key)||key.length!==32)throw new Error('OAUTH_ENCRYPTION_KEY_INVALID');
  if(typeof token!=='string'||!token||token.length>8192)throw new Error('OAUTH_TOKEN_INVALID');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return {ciphertext:ciphertext.toString('base64'),iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64')};
}
export function decryptOAuthToken(envelope:EncryptedOAuthToken,key:Buffer):string {
  if(!Buffer.isBuffer(key)||key.length!==32)throw new Error('OAUTH_ENCRYPTION_KEY_INVALID');
  if(!envelope||typeof envelope.ciphertext!=='string'||typeof envelope.iv!=='string'||typeof envelope.authTag!=='string')
    throw new Error('OAUTH_TOKEN_ENVELOPE_INVALID');
  const iv=Buffer.from(envelope.iv,'base64'),tag=Buffer.from(envelope.authTag,'base64');
  if(iv.length!==12||tag.length!==16)throw new Error('OAUTH_TOKEN_ENVELOPE_INVALID');
  const decipher=createDecipheriv('aes-256-gcm',key,iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString('utf8');
}
function stateEncryptionKey(secret:string):Buffer {
  return createHash('sha256').update('nexora-oauth-state-v1:').update(secret).digest();
}
export function signOAuthState(input:{subject:string;nonce:string},secret:string,now=Date.now()):string {
  if(!secret||secret.length<8||!input.subject||input.subject.length>128||!input.nonce||input.nonce.length>128)
    throw new Error('OAUTH_STATE_INPUT_INVALID');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',stateEncryptionKey(secret),iv);
  const plaintext=Buffer.from(JSON.stringify({subject:input.subject,nonce:input.nonce,issuedAt:now}));
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return [iv.toString('base64url'),ciphertext.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
}
export function verifyOAuthState(state:string,secret:string,now=Date.now()):OAuthStatePayload {
  if(!secret||secret.length<8||typeof state!=='string'||state.length>2048)throw new Error('OAUTH_STATE_INVALID');
  const parts=state.split('.');
  if(parts.length!==3)throw new Error('OAUTH_STATE_INVALID');
  let plaintext:Buffer;
  try{
    const iv=Buffer.from(parts[0],'base64url'),ciphertext=Buffer.from(parts[1],'base64url'),tag=Buffer.from(parts[2],'base64url');
    if(iv.length!==12||tag.length!==16||ciphertext.length<2)throw new Error('OAUTH_STATE_INVALID');
    const decipher=createDecipheriv('aes-256-gcm',stateEncryptionKey(secret),iv);
    decipher.setAuthTag(tag);
    plaintext=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  }catch{throw new Error('OAUTH_STATE_INVALID');}
  let parsed:unknown;
  try{parsed=JSON.parse(plaintext.toString('utf8'));}catch{throw new Error('OAUTH_STATE_INVALID');}
  if(!parsed||typeof parsed!=='object')throw new Error('OAUTH_STATE_INVALID');
  const value=parsed as Record<string,unknown>;
  if(typeof value.subject!=='string'||!value.subject||value.subject.length>128||
     typeof value.nonce!=='string'||!value.nonce||value.nonce.length>128||
     !Number.isSafeInteger(value.issuedAt))throw new Error('OAUTH_STATE_INVALID');
  const issuedAt=value.issuedAt as number;
  if(issuedAt>now+30_000)throw new Error('OAUTH_STATE_INVALID');
  if(now-issuedAt>STATE_TTL_MS)throw new Error('OAUTH_STATE_EXPIRED');
  return {subject:value.subject,nonce:value.nonce,issuedAt};
}
