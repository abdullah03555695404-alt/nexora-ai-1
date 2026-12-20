import type {MediaKind} from './mediaConnectors.ts';
export interface MediaMetadataContract {width?:number;height?:number;durationSeconds?:number;aspectRatio?:number;thumbnailMimeType?:string;thumbnailSizeBytes?:number;caption?:string;}
const THUMBNAIL_TYPES=new Set(['image/jpeg','image/png','image/webp']);
export function validateMediaMetadata(kind:MediaKind,input:Record<string,unknown>):MediaMetadataContract {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('MEDIA_METADATA_INVALID');
  const result:MediaMetadataContract={};
  const hasWidth=input.width!==undefined,hasHeight=input.height!==undefined;
  if(hasWidth!==hasHeight||((kind==='image'||kind==='video')&&!hasWidth))throw new Error('MEDIA_METADATA_RESOLUTION_INVALID');
  if(hasWidth&&hasHeight){
    const width=input.width,height=input.height;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||(width as number)<64||(height as number)<64||(width as number)>16384||(height as number)>16384)throw new Error('MEDIA_METADATA_RESOLUTION_INVALID');
    result.width=width as number;result.height=height as number;
    const calculated=(width as number)/(height as number);
    if(input.aspectRatio!==undefined){
      const supplied=input.aspectRatio;
      if(typeof supplied!=='number'||!Number.isFinite(supplied)||supplied<0.1||supplied>10||Math.abs(supplied-calculated)>0.02)throw new Error('MEDIA_METADATA_ASPECT_RATIO_INVALID');
      result.aspectRatio=supplied;
    }else result.aspectRatio=calculated;
  }else if(input.aspectRatio!==undefined)throw new Error('MEDIA_METADATA_ASPECT_RATIO_INVALID');
  if(kind==='video'||kind==='audio'){
    const duration=input.durationSeconds;
    const maximum=kind==='video'?3600:4*60*60;
    if(typeof duration!=='number'||!Number.isFinite(duration)||duration<=0||duration>maximum)throw new Error('MEDIA_METADATA_DURATION_INVALID');
    result.durationSeconds=duration;
  }else if(input.durationSeconds!==undefined)throw new Error('MEDIA_METADATA_DURATION_INVALID');
  const hasThumbnailType=input.thumbnailMimeType!==undefined,hasThumbnailSize=input.thumbnailSizeBytes!==undefined;
  if(hasThumbnailType!==hasThumbnailSize)throw new Error('MEDIA_METADATA_THUMBNAIL_INVALID');
  if(hasThumbnailType){
    if(typeof input.thumbnailMimeType!=='string'||!THUMBNAIL_TYPES.has(input.thumbnailMimeType.toLowerCase())||!Number.isSafeInteger(input.thumbnailSizeBytes)||Number(input.thumbnailSizeBytes)<1||Number(input.thumbnailSizeBytes)>5*1024*1024)throw new Error('MEDIA_METADATA_THUMBNAIL_INVALID');
    result.thumbnailMimeType=input.thumbnailMimeType.toLowerCase();result.thumbnailSizeBytes=Number(input.thumbnailSizeBytes);
  }
  if(input.caption!==undefined){
    if(typeof input.caption!=='string'||input.caption.length>2200||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(input.caption))throw new Error('MEDIA_METADATA_CAPTION_INVALID');
    result.caption=input.caption.trim();
  }
  return result;
}
