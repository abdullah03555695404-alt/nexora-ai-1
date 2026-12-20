export type PublishingPlatform='youtube'|'tiktok'|'instagram'|'facebook'|'x';
export interface PublishingReceipt {externalPostId:string;url:string;}
const HOSTS:Record<PublishingPlatform,string[]>={youtube:['youtube.com','youtu.be'],tiktok:['tiktok.com'],instagram:['instagram.com'],facebook:['facebook.com','fb.watch'],x:['x.com','twitter.com']};
export function validateScheduleTime(value:string,now=Date.now()):string {
  const timestamp=Date.parse(value);
  if(!Number.isFinite(timestamp)||timestamp<now-60_000||timestamp>now+365*86_400_000)
    throw new Error('SCHEDULE_TIME_OUT_OF_RANGE');
  return new Date(timestamp).toISOString();
}
export function validatePublishReceipt(platform:PublishingPlatform|string,receipt:PublishingReceipt):URL {
  if(!Object.hasOwn(HOSTS,platform)||!receipt||typeof receipt.externalPostId!=='string'||
     !receipt.externalPostId.trim()||receipt.externalPostId.length>512||typeof receipt.url!=='string'||receipt.url.length>2048)
    throw new Error('PUBLISHED_URL_VERIFICATION_FAILED');
  let url:URL;
  try{url=new URL(receipt.url);}catch{throw new Error('PUBLISHED_URL_VERIFICATION_FAILED');}
  const hosts=HOSTS[platform as PublishingPlatform];
  const host=url.hostname.toLowerCase();
  const allowed=hosts.some(domain=>host===domain||host.endsWith('.'+domain));
  if(url.protocol!=='https:'||!allowed||url.username||url.password)
    throw new Error('PUBLISHED_URL_VERIFICATION_FAILED');
  return url;
}
