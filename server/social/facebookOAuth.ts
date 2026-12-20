import crypto from 'node:crypto';
import {getPostgresPool} from '../db/postgres/pool.ts';

type StoredToken={ciphertext:string;iv:string;auth_tag:string;expires_at:Date|string};
function credentials(){
 const appId=process.env.FB_APP_ID?.trim(),appSecret=process.env.FB_APP_SECRET?.trim();
 const pageId=process.env.FB_PAGE_ID?.trim(),redirect=process.env.PUBLIC_BASE_URL?.trim();
 const key=process.env.FB_TOKEN_ENCRYPTION_KEY?.trim();
 const graphApiVersion=(process.env.FB_GRAPH_API_VERSION||'v27.0').trim();
 if(!appId||!appSecret||!pageId||!redirect||!key)throw new Error('FACEBOOK_OAUTH_CONFIGURATION_MISSING');
 if(!/^v[0-9]{1,2}\.0$/.test(graphApiVersion))throw new Error('FACEBOOK_GRAPH_API_VERSION_INVALID');
 const encryptionKey=/^[a-f0-9]{64}$/i.test(key)?Buffer.from(key,'hex'):Buffer.from(key,'base64');
 if(encryptionKey.length!==32)throw new Error('FB_TOKEN_ENCRYPTION_KEY_MUST_BE_32_BYTES');
 const base=new URL(redirect);
 if(base.protocol!=='https:'&&base.hostname!=='localhost')throw new Error('PUBLIC_BASE_URL_MUST_USE_HTTPS');
 return {appId,appSecret,pageId,graphApiVersion,redirectUri:new URL('/api/social/facebook/oauth/callback',base).toString(),encryptionKey};
}
function stateSecret(secret:string){return crypto.createHash('sha256').update('nexora-facebook-oauth-state:'+secret).digest();}
export function encryptFacebookToken(token:string,key:Buffer){
 if(!token||token.length>8192)throw new Error('FACEBOOK_TOKEN_INVALID');
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const ciphertext=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
 return {ciphertext:ciphertext.toString('base64'),iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64')};
}
export function decryptFacebookToken(row:{ciphertext:string;iv:string;authTag:string},key:Buffer){
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(row.iv,'base64'));
 decipher.setAuthTag(Buffer.from(row.authTag,'base64'));
 return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
}
export function createFacebookOAuthState(userId:string){
 if(!userId||userId.length>128)throw new Error('FACEBOOK_OAUTH_USER_INVALID');
 const c=credentials(),nonce=crypto.randomBytes(24).toString('base64url');
 const payload=Buffer.from(JSON.stringify({userId,nonce,iat:Date.now()})).toString('base64url');
 const signature=crypto.createHmac('sha256',stateSecret(c.appSecret)).update(payload).digest('base64url');
 return payload+'.'+signature;
}
async function consumeState(state:string){
 const c=credentials(),parts=state.split('.');
 if(parts.length!==2||state.length>2048)throw new Error('FACEBOOK_OAUTH_STATE_INVALID');
 const [payload,sig]=parts,expected=crypto.createHmac('sha256',stateSecret(c.appSecret)).update(payload).digest();
 const supplied=Buffer.from(sig,'base64url');
 if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))throw new Error('FACEBOOK_OAUTH_STATE_INVALID');
 let data:{userId:string;nonce:string;iat:number};
 try{data=JSON.parse(Buffer.from(payload,'base64url').toString());}catch{throw new Error('FACEBOOK_OAUTH_STATE_INVALID');}
 if(!data.userId||!data.nonce||!Number.isFinite(data.iat)||Date.now()-data.iat>10*60_000||data.iat>Date.now()+30_000)
  throw new Error('FACEBOOK_OAUTH_STATE_EXPIRED');
 const pool=await getPostgresPool();
 await pool.query('DELETE FROM facebook_oauth_states WHERE expires_at < now()');
 const inserted=await pool.query<{nonce:string}>(
  'INSERT INTO facebook_oauth_states(nonce,user_id,expires_at) VALUES($1,$2,now()+interval \'10 minutes\') ON CONFLICT(nonce) DO NOTHING RETURNING nonce',
  [data.nonce,data.userId]
 );
 if(inserted.rows.length!==1)throw new Error('FACEBOOK_OAUTH_STATE_REPLAYED');
 return data.userId;
}
async function graph(url:string){
 const response=await fetch(url,{signal:AbortSignal.timeout(15_000)});
 let data:Record<string,unknown>;
 try{data=await response.json() as Record<string,unknown>;}catch{throw new Error('FACEBOOK_OAUTH_PROVIDER_INVALID_RESPONSE');}
 if(!response.ok||data.error)throw new Error('FACEBOOK_OAUTH_PROVIDER_REQUEST_FAILED');
 return data;
}
async function storeToken(tokenKey:string,userId:string,pageId:string|null,kind:'user'|'page',token:string,expiresAt:number){
 const c=credentials(),encrypted=encryptFacebookToken(token,c.encryptionKey),pool=await getPostgresPool();
 await pool.query(`INSERT INTO facebook_oauth_tokens(token_key,user_id,page_id,token_kind,ciphertext,iv,auth_tag,expires_at,updated_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,to_timestamp($8/1000.0),now())
 ON CONFLICT(token_key) DO UPDATE SET user_id=EXCLUDED.user_id,page_id=EXCLUDED.page_id,
 token_kind=EXCLUDED.token_kind,ciphertext=EXCLUDED.ciphertext,iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,
 expires_at=EXCLUDED.expires_at,updated_at=now()`,
 [tokenKey,userId,pageId,kind,encrypted.ciphertext,encrypted.iv,encrypted.authTag,expiresAt]);
}
export async function completeFacebookOAuth(code:string,state:string){
 if(!code||code.length>4096)throw new Error('FACEBOOK_OAUTH_CODE_INVALID');
 const userId=await consumeState(state),c=credentials();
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
 const pagesUrl=new URL(`https://graph.facebook.com/${c.graphApiVersion}/me/accounts`);
 pagesUrl.searchParams.set('fields','id,access_token');pagesUrl.searchParams.set('access_token',long.access_token);
 const pages=await graph(pagesUrl.toString());
 const rows=Array.isArray(pages.data)?pages.data as Array<Record<string,unknown>>:[];
 const page=rows.find(row=>String(row.id||'')===c.pageId);
 if(!page||typeof page.access_token!=='string')throw new Error('FACEBOOK_PAGE_ACCESS_NOT_GRANTED');
 const ttl=Math.max(60,Math.min(60*24*60*60,Number(long.expires_in)||60*24*60*60));
 const expiresAt=Date.now()+ttl*1000;
 await storeToken('user:'+userId,userId,null,'user',long.access_token,expiresAt);
 await storeToken('page:'+c.pageId,userId,c.pageId,'page',page.access_token,expiresAt);
 return {userId,connected:true,expiresAt};
}
export async function refreshFacebookPageToken(userId:string){
 const c=credentials(),pool=await getPostgresPool();
 const rowResult=await pool.query<StoredToken>('SELECT ciphertext,iv,auth_tag,expires_at FROM facebook_oauth_tokens WHERE token_key=$1 AND user_id=$2 AND token_kind=\'user\'',[ 'user:'+userId,userId]);
 const row=rowResult.rows[0];
 if(!row)throw new Error('FACEBOOK_OAUTH_NOT_CONNECTED');
 const current=decryptFacebookToken({ciphertext:row.ciphertext,iv:row.iv,authTag:row.auth_tag},c.encryptionKey);
 const url=new URL('https://graph.facebook.com/oauth/access_token');
 url.searchParams.set('grant_type','fb_exchange_token');url.searchParams.set('client_id',c.appId);
 url.searchParams.set('client_secret',c.appSecret);url.searchParams.set('fb_exchange_token',current);
 const refreshed=await graph(url.toString());
 if(typeof refreshed.access_token!=='string')throw new Error('FACEBOOK_TOKEN_REFRESH_FAILED');
 const pagesUrl=new URL('https://graph.facebook.com/v27.0/me/accounts');
 pagesUrl.searchParams.set('fields','id,access_token');pagesUrl.searchParams.set('access_token',refreshed.access_token);
 const pages=await graph(pagesUrl.toString());
 const rows=Array.isArray(pages.data)?pages.data as Array<Record<string,unknown>>:[];
 const page=rows.find(item=>String(item.id||'')===c.pageId);
 if(!page||typeof page.access_token!=='string')throw new Error('FACEBOOK_PAGE_ACCESS_NOT_GRANTED');
 const ttl=Math.max(60,Math.min(60*24*60*60,Number(refreshed.expires_in)||60*24*60*60));
 const expiresAt=Date.now()+ttl*1000;
 await storeToken('user:'+userId,userId,null,'user',refreshed.access_token,expiresAt);
 await storeToken('page:'+c.pageId,userId,c.pageId,'page',page.access_token,expiresAt);
 return {refreshed:true,expiresAt};
}
export async function getStoredFacebookPageToken():Promise<string|null>{
 try{
  const c=credentials(),pool=await getPostgresPool();
  const result=await pool.query<StoredToken>('SELECT ciphertext,iv,auth_tag,expires_at FROM facebook_oauth_tokens WHERE token_key=$1 AND expires_at>now()',['page:'+c.pageId]);
  const row=result.rows[0];if(!row)return null;
  return decryptFacebookToken({ciphertext:row.ciphertext,iv:row.iv,authTag:row.auth_tag},c.encryptionKey);
 }catch{return null;}
}
export function facebookOAuthUrl(userId:string){
 const c=credentials(),url=new URL(`https://www.facebook.com/${c.graphApiVersion}/dialog/oauth`);
 url.searchParams.set('client_id',c.appId);url.searchParams.set('redirect_uri',c.redirectUri);
 url.searchParams.set('response_type','code');url.searchParams.set('scope','pages_show_list,pages_read_engagement,pages_manage_posts');
 url.searchParams.set('state',createFacebookOAuthState(userId));return url.toString();
}
