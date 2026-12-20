export interface FacebookOAuthConfig {
  appId:string;
  appSecret:string;
  pageId:string;
  graphApiVersion:string;
  redirectUri:string;
  encryptionKey:Buffer;
}

export function readFacebookOAuthConfig(env:Record<string,string|undefined>):FacebookOAuthConfig {
  const appId=env.FB_APP_ID?.trim();
  const appSecret=env.FB_APP_SECRET?.trim();
  const pageId=env.FB_PAGE_ID?.trim();
  const publicBaseUrl=env.PUBLIC_BASE_URL?.trim();
  const encodedKey=env.FB_TOKEN_ENCRYPTION_KEY?.trim();
  const graphApiVersion=(env.FB_GRAPH_API_VERSION||'v27.0').trim();

  if(!appId||!appSecret||!pageId||!publicBaseUrl||!encodedKey)
    throw new Error('FACEBOOK_OAUTH_CONFIGURATION_MISSING');
  if(!/^v[0-9]{1,2}\.0$/.test(graphApiVersion))
    throw new Error('FACEBOOK_GRAPH_API_VERSION_INVALID');

  let encryptionKey:Buffer;
  if(/^[a-f0-9]{64}$/i.test(encodedKey))encryptionKey=Buffer.from(encodedKey,'hex');
  else {
    try{encryptionKey=Buffer.from(encodedKey,'base64');}
    catch{throw new Error('FB_TOKEN_ENCRYPTION_KEY_MUST_BE_32_BYTES');}
  }
  if(encryptionKey.length!==32)throw new Error('FB_TOKEN_ENCRYPTION_KEY_MUST_BE_32_BYTES');

  let base:URL;
  try{base=new URL(publicBaseUrl);}catch{throw new Error('PUBLIC_BASE_URL_INVALID');}
  if(base.protocol!=='https:'&&!(base.protocol==='http:'&&base.hostname==='localhost'))
    throw new Error('PUBLIC_BASE_URL_MUST_USE_HTTPS');

  const config={
    appId,pageId,graphApiVersion,
    redirectUri:new URL('/api/social/facebook/oauth/callback',base).toString(),
    encryptionKey
  } as FacebookOAuthConfig;
  Object.defineProperty(config,'appSecret',{value:appSecret,enumerable:false,writable:false,configurable:false});
  return config;
}
