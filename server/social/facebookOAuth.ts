import crypto from 'node:crypto';
import {db} from '../db/sqlite.ts';

type StoredToken = {ciphertext:string;iv:string;tag:string;expiresAt:number};

function credentials(){
 const appId=process.env.FB_APP_ID?.trim(),appSecret=process.env.FB_APP_SECRET?.trim();
 const pageId=process.env.FB_PAGE_ID?.trim(),redirect=process.env.PUBLIC_BASE_URL?.trim();
 const key=process.env.FB_TOKEN_ENCRYPTION_KEY?.trim();
 if(!appId||!appSecret||!pageId||!redirect||!key)throw new Error('FACEBOOK_OAUTH_CONFIGURATION_MISSING');
 const encryptionKey=/^[a-f0-9]{64}$/i.test(key)?Buffer.from(key,'hex'):Buffer.from(key,'base64');
 if(encryptionKey.length!==32)throw new Error('FB_TOKEN_ENCRYPTION_KEY_MUST_BE_32_BYTES');
 const base=new URL(redirect);if(base.protocol!=='https:'&&base.hostname!=='localhost')throw new Error('PUBLIC_BASE_URL_MUST_USE_HTTPS');
 return {appId,appSecret,pageId,redirectUri:new URL('/api/social/facebook/oauth/callback',base).toString(),encryptionKey};
}
function stateSecret(appSecret:string){return crypto.createHash('sha256').update('nexora-facebook-oauth-state:'+appSecret).digest();}
export function createFacebookOAuthState(userId:string){
 const c=credentials();const nonce=crypto.randomBytes(24).toString('base64url');
 const payload=Buffer.from(JSON.stringify({userId,nonce,iat:Date.now()})).toString('base64url');
 const signature=crypto.createHmac('sha256',stateSecret(c.appSecret)).update(payload).digest('base64url');
 return payload+'.'+signature;
}
function consumeState(state:string){
 const c=credentials();const parts=state.split('.');
 if(parts.length!==2)throw new Error('FACEBOOK_OAUTH_STATE_INVALID');
 const [payload,sig]=parts;const expected=crypto.createHmac('sha256',stateSecret(c.appSecret)).update(payload).digest();
 let supplied:Buffer;try{supplied=Buffer.from(sig,'base64url')}catch{throw new Error('FACEBOOK_OAUTH_STATE_INVALID')}
 if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))throw new Error('FACEBOOK_OAUTH_STATE_INVALID');
 let data:{userId:string;nonce:string;iat:number};try{data=JSON.parse(Buffer.from(payload,'base64url').toString())}catch{throw new Error('FACEBOOK_OAUTH_STATE_INVALID')}
 if(!data.userId||!data.nonce||!Number.isFinite(data.iat)||Date.now()-data.iat>10*60_000||data.iat>Date.now()+30_000)throw new Error('FACEBOOK_OAUTH_STATE_EXPIRED');
 db.prepare(`CREATE TABLE IF NOT EXISTS facebook_oauth_states(
  nonce TEXT PRIMARY KEY,expires_at INTEGER NOT NULL)`).run();
 db.prepare('DELETE FROM facebook_oauth_states WHERE expires_at < ?').run(Date.now());
 try {
  db.prepare('INSERT INTO facebook_oauth_states(nonce,expires_at) VALUES(?,?)').run(data.nonce,Date.now()+10*60_000);
 } catch {
  throw new Error('FACEBOOK_OAUTH_STATE_REPLAYED');
 }
 return data.userId;
}
function encryptToken(token:string,key:Buffer){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const ciphertext=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
 return {ciphertext:ciphertext.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64')};
}
function decryptToken(row:StoredToken,key:Buffer){
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(row.iv,'base64'));
 decipher.setAuthTag(Buffer.from(row.tag,'base64'));
 return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
}
async function graph(url:string){
 const response=await fetch(url,{signal:AbortSignal.timeout(15_000)});
 const data=await response.json() as Record<string,unknown>;
 if(!response.ok||data.error)throw new Error('FACEBOOK_OAUTH_PROVIDER_REQUEST_FAILED');
 return data;
}
function storeToken(recordKey:string,token:string,expiresAt:number){
 const c=credentials();const encrypted=encryptToken(token,c.encryptionKey);
 db.prepare(`CREATE TABLE IF NOT EXISTS facebook_oauth_tokens(
  user_id TEXT PRIMARY KEY,ciphertext TEXT NOT NULL,iv TEXT NOT NULL,tag TEXT NOT NULL,
  expires_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`).run();
 db.prepare(`INSERT INTO facebook_oauth_tokens(user_id,ciphertext,iv,tag,expires_at,updated_at)
  VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET ciphertext=excluded.ciphertext,
  iv=excluded.iv,tag=excluded.tag,expires_at=excluded.expires_at,updated_at=excluded.updated_at`)
  .run(recordKey,encrypted.ciphertext,encrypted.iv,encrypted.tag,expiresAt,Date.now());
}
export async function completeFacebookOAuth(code:string,state:string){
 const userId=consumeState(state);const c=credentials();
 const tokenUrl=new URL('https://graph.facebook.com/oauth/access_token');
 tokenUrl.searchParams.set('client_id',c.appId);tokenUrl.searchParams.set('client_secret',c.appSecret);
 tokenUrl.searchParams.set('redirect_uri',c.redirectUri);tokenUrl.searchParams.set('code',code);
 const short=await graph(tokenUrl.toString());
 if(typeof short.access_token!=='string')throw new Error('FACEBOOK_OAUTH_CODE_EXCHANGE_FAILED');
 const longUrl=new URL('https://graph.facebook.com/oauth/access_token');
 longUrl.searchParams.set('grant_type','fb_exchange_token');longUrl.searchParams.set('client_id',c.appId);
 longUrl.searchParams.set('client_secret',c.appSecret);longUrl.searchParams.set('fb_exchange_token',short.access_token);
 const long=await graph(longUrl.toString());
 if(typeof long.access_token!=='string')throw new Error('FACEBOOK_LONG_LIVED_TOKEN_EXCHANGE_FAILED');
 const pagesUrl=new URL('https://graph.facebook.com/v27.0/me/accounts');
 pagesUrl.searchParams.set('fields','id,access_token');pagesUrl.searchParams.set('access_token',long.access_token);
 const pages=await graph(pagesUrl.toString());
 const rows=Array.isArray(pages.data)?pages.data as Array<Record<string,unknown>>:[];
 const page=rows.find(row=>String(row.id||'')===c.pageId);
 if(!page||typeof page.access_token!=='string')throw new Error('FACEBOOK_PAGE_ACCESS_NOT_GRANTED');
 const ttl=Number(long.expires_in)||60*24*60*60;
 storeToken('nexora-facebook-user',long.access_token,Date.now()+ttl*1000);
 storeToken('nexora-facebook-page',page.access_token,Date.now()+ttl*1000);
 return {userId,connected:true,expiresAt:Date.now()+ttl*1000};
}
export async function refreshFacebookPageToken(){
 const c=credentials();
 db.prepare(`CREATE TABLE IF NOT EXISTS facebook_oauth_tokens(
  user_id TEXT PRIMARY KEY,ciphertext TEXT NOT NULL,iv TEXT NOT NULL,tag TEXT NOT NULL,
  expires_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`).run();
 const row=db.prepare('SELECT ciphertext,iv,tag,expires_at AS expiresAt FROM facebook_oauth_tokens WHERE user_id=?').get('nexora-facebook-user') as StoredToken|undefined;
 if(!row)throw new Error('FACEBOOK_OAUTH_NOT_CONNECTED');
 const current=decryptToken(row,c.encryptionKey);
 const url=new URL('https://graph.facebook.com/oauth/access_token');
 url.searchParams.set('grant_type','fb_exchange_token');url.searchParams.set('client_id',c.appId);
 url.searchParams.set('client_secret',c.appSecret);url.searchParams.set('fb_exchange_token',current);
 const refreshed=await graph(url.toString());
 if(typeof refreshed.access_token!=='string')throw new Error('FACEBOOK_TOKEN_REFRESH_FAILED');
 const ttl=Number(refreshed.expires_in)||60*24*60*60;
 const pagesUrl=new URL('https://graph.facebook.com/v27.0/me/accounts');
 pagesUrl.searchParams.set('fields','id,access_token');pagesUrl.searchParams.set('access_token',refreshed.access_token);
 const pages=await graph(pagesUrl.toString());
 const rows=Array.isArray(pages.data)?pages.data as Array<Record<string,unknown>>:[];
 const page=rows.find(item=>String(item.id||'')===c.pageId);
 if(!page||typeof page.access_token!=='string')throw new Error('FACEBOOK_PAGE_ACCESS_NOT_GRANTED');
 storeToken('nexora-facebook-user',refreshed.access_token,Date.now()+ttl*1000);
 storeToken('nexora-facebook-page',page.access_token,Date.now()+ttl*1000);
 return {refreshed:true,expiresAt:Date.now()+ttl*1000};
}
export function getStoredFacebookPageToken():string|null{
 try{
  const c=credentials();
  const row=db.prepare('SELECT ciphertext,iv,tag,expires_at AS expiresAt FROM facebook_oauth_tokens WHERE user_id=?').get('nexora-facebook-page') as StoredToken|undefined;
  if(!row||row.expiresAt<=Date.now())return null;
  return decryptToken(row,c.encryptionKey);
 }catch{return null;}
}
export function facebookOAuthUrl(userId:string){
 const c=credentials();const url=new URL('https://www.facebook.com/v27.0/dialog/oauth');
 url.searchParams.set('client_id',c.appId);url.searchParams.set('redirect_uri',c.redirectUri);
 url.searchParams.set('response_type','code');url.searchParams.set('scope','pages_show_list,pages_read_engagement,pages_manage_posts');
 url.searchParams.set('state',createFacebookOAuthState(userId));return url.toString();
}
