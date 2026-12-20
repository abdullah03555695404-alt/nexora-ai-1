export interface GoogleIdentity {
  sub:string;
  email:string;
  name:string;
  picture?:string;
}

type TokenInfo=Record<string,unknown>;
type TokenInfoFetcher=(url:string,init?:RequestInit)=>Promise<Response>;

function requiredString(value:unknown,max:number):string|null {
  return typeof value==='string'&&value.length>0&&value.length<=max?value:null;
}

export async function verifyGoogleIdToken(
  idToken:string,
  clientId:string,
  options:{now?:()=>number;fetcher?:TokenInfoFetcher}={}
):Promise<GoogleIdentity> {
  if(typeof idToken!=='string'||idToken.length<20||idToken.length>8192)
    throw new Error('GOOGLE_ID_TOKEN_INVALID');
  if(typeof clientId!=='string'||!clientId.trim()||clientId.length>512)
    throw new Error('GOOGLE_CLIENT_ID_NOT_CONFIGURED');

  const fetcher=options.fetcher??fetch;
  let response:Response;
  try {
    const url=new URL('https://oauth2.googleapis.com/tokeninfo');
    url.searchParams.set('id_token',idToken);
    response=await fetcher(url.toString(),{method:'GET',signal:AbortSignal.timeout(10000)});
  } catch {
    throw new Error('GOOGLE_IDENTITY_PROVIDER_UNAVAILABLE');
  }
  if(!response.ok)throw new Error('GOOGLE_ID_TOKEN_REJECTED');

  let claims:TokenInfo;
  try { claims=await response.json() as TokenInfo; }
  catch { throw new Error('GOOGLE_IDENTITY_PROVIDER_INVALID_RESPONSE'); }

  const audience=requiredString(claims.aud,512);
  const issuer=requiredString(claims.iss,128);
  const subject=requiredString(claims.sub,255);
  const email=requiredString(claims.email,320);
  const name=requiredString(claims.name,120);
  const expiry=typeof claims.exp==='string'?Number(claims.exp):claims.exp;
  const now=Math.floor((options.now?.()??Date.now())/1000);
  const verified=claims.email_verified===true||claims.email_verified==='true';

  if(audience!==clientId)throw new Error('GOOGLE_ID_TOKEN_AUDIENCE_MISMATCH');
  if(issuer!=='accounts.google.com'&&issuer!=='https://accounts.google.com')
    throw new Error('GOOGLE_ID_TOKEN_ISSUER_INVALID');
  if(typeof expiry!=='number'||!Number.isSafeInteger(expiry)||expiry<=now)
    throw new Error('GOOGLE_ID_TOKEN_EXPIRED');
  if(!subject||!email||!name||!verified||!/^\\S+@\\S+\\.\\S+$/.test(email))
    throw new Error('GOOGLE_ID_TOKEN_CLAIMS_INVALID');

  const picture=requiredString(claims.picture,2048);
  return {sub:subject,email:email.trim().toLowerCase(),name:name.trim(),...(picture?{picture}:{})};
}
