import {spawn} from 'node:child_process';
import {mkdir,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export type MediaRatio='9:16'|'16:9'|'1:1'|'4:5';
export const MEDIA_DIMENSIONS:Record<MediaRatio,{width:number;height:number}>={
  '9:16':{width:1080,height:1920},
  '16:9':{width:1920,height:1080},
  '1:1':{width:1080,height:1080},
  '4:5':{width:1080,height:1350}
};
export interface TrendResearcher {research(topic:string,signal:AbortSignal):Promise<{sources:string[];findings:string[]}>;}
export interface ScriptGenerator {generate(input:{topic:string;findings:string[];ratio:MediaRatio},signal:AbortSignal):Promise<{title:string;script:string;caption:string;hashtags:string[]}>;}
export interface ImageGenerator {generate(input:{prompt:string;width:number;height:number},signal:AbortSignal):Promise<Uint8Array>;}
export interface VideoGenerator {generate(input:{script:string;ratio:MediaRatio;seconds:number},signal:AbortSignal):Promise<Uint8Array>;}
export interface VoiceGenerator {synthesize(text:string,signal:AbortSignal):Promise<Uint8Array>;}
export interface MediaPolicyReviewer {
  policy(assetPath:string,signal:AbortSignal):Promise<{passed:boolean;reasons:string[]}>;
  copyright(assetPath:string,signal:AbortSignal):Promise<{cleared:boolean;basis:string}>;
}
export interface MediaAdapters {
  trends:TrendResearcher;script:ScriptGenerator;images:ImageGenerator;
  video:VideoGenerator;voice:VoiceGenerator;review:MediaPolicyReviewer;
}
export interface MediaJobInput {
  topic:string;ratio:MediaRatio;seconds:number;outputDir:string;
  adapters:MediaAdapters;signal:AbortSignal;maxRegenerations?:number;
}
export interface MediaJobResult {
  jobId:string;script:{title:string;script:string;caption:string;hashtags:string[]};
  imagePath:string;videoPath:string;voicePath:string;qa:{passed:boolean;reasons:string[];regenerations:number};
}

function run(command:string,args:string[],signal:AbortSignal,timeoutMs=180000):Promise<void>{
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{stdio:['ignore','ignore','pipe']});
    let stderr='';
    const timer=setTimeout(()=>child.kill('SIGKILL'),timeoutMs);
    const abort=()=>child.kill('SIGTERM');
    signal.addEventListener('abort',abort,{once:true});
    child.stderr.on('data',chunk=>{stderr=(stderr+String(chunk)).slice(-4000);});
    child.once('error',error=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(error);});
    child.once('close',code=>{
      clearTimeout(timer);signal.removeEventListener('abort',abort);
      if(signal.aborted)return reject(new Error('MEDIA_CANCELLED'));
      if(code!==0)return reject(new Error(`${command} failed (${code}): ${stderr}`));
      resolve();
    });
  });
}
function subtitleFilter(file:string){
  const escaped=path.resolve(file).replace(/\\/g,'/').replace(/:/g,'\\:').replace(/'/g,"\\'").replace(/,/g,'\\,');
  return `subtitles='${escaped}'`;
}
export function validateMediaMetadata(
  metadata:{width:number;height:number;codec:string;duration:number;audioCodec?:string;audioDuration?:number},
  expected:{width:number;height:number},targetSeconds:number
):string[]{
  const reasons:string[]=[];
  if(metadata.width!==expected.width||metadata.height!==expected.height)reasons.push('RESOLUTION_OR_ASPECT_MISMATCH');
  if(metadata.codec!=='h264')reasons.push('VIDEO_CODEC_NOT_H264');
  if(!metadata.audioCodec)reasons.push('AUDIO_STREAM_MISSING');
  else if(metadata.audioCodec!=='aac')reasons.push('AUDIO_CODEC_NOT_AAC');
  if(metadata.duration<1||Math.abs(metadata.duration-targetSeconds)>Math.max(3,targetSeconds*0.25))reasons.push('VIDEO_DURATION_OUT_OF_RANGE');
  if(metadata.audioDuration===undefined||metadata.audioDuration<1||Math.abs(metadata.audioDuration-metadata.duration)>1.25)reasons.push('AUDIO_VIDEO_SYNC_MISMATCH');
  return reasons;
}

async function probe(file:string,signal:AbortSignal){
  let output='';
  await new Promise<void>((resolve,reject)=>{
    const child=spawn('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,codec_name,duration','-show_entries','format=duration','-of','json',file],{stdio:['ignore','pipe','pipe']});
    let err='';
    const timer=setTimeout(()=>child.kill('SIGKILL'),20000);
    const abort=()=>child.kill('SIGTERM');
    signal.addEventListener('abort',abort,{once:true});
    child.stdout.on('data',x=>output+=String(x));
    child.stderr.on('data',x=>err+=String(x));
    child.once('error',e=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(e);});
    child.once('close',code=>{
      clearTimeout(timer);signal.removeEventListener('abort',abort);
      if(code!==0)reject(new Error(`ffprobe failed: ${err.slice(-1000)}`));else resolve();
    });
  });
  const data=JSON.parse(output);
  const video=data.streams?.find((stream:any)=>stream.codec_type==='video');
  const audio=data.streams?.find((stream:any)=>stream.codec_type==='audio');
  if(!video)throw new Error('VIDEO_STREAM_MISSING');
  return {
    width:Number(video.width),height:Number(video.height),codec:String(video.codec_name),
    duration:Number(video.duration||data.format?.duration||0),
    audioCodec:audio?String(audio.codec_name):undefined,
    audioDuration:audio?Number(audio.duration||data.format?.duration||0):undefined
  };
}

export async function runMediaFactory(input:MediaJobInput):Promise<MediaJobResult>{
  const {topic,ratio,adapters,signal}=input;
  if(!topic.trim())throw new Error('MEDIA_TOPIC_REQUIRED');
  if(!MEDIA_DIMENSIONS[ratio])throw new Error('UNSUPPORTED_MEDIA_RATIO');
  const jobId=randomUUID();
  const dir=path.resolve(input.outputDir,jobId);
  await mkdir(dir,{recursive:true});
  const dimensions=MEDIA_DIMENSIONS[ratio];
  const findings=await adapters.trends.research(topic,signal);
  const script=await adapters.script.generate({topic,findings:findings.findings,ratio},signal);

  const imageBytes=await adapters.images.generate({
    prompt:`Original editorial visual for: ${script.title}. No logos, no copied characters. Ratio ${ratio}.`,
    ...dimensions
  },signal);
  const imagePath=path.join(dir,'cover.png');
  await writeFile(imagePath,imageBytes);

  const maxRegenerations=Math.max(0,Math.min(3,input.maxRegenerations??2));
  let videoPath=path.join(dir,'video.mp4');
  let voicePath=path.join(dir,'voice.wav');
  let reasons:string[]=[];
  let passed=false;
  let regenerations=0;

  while(regenerations<=maxRegenerations){
    const [videoBytes,voiceBytes]=await Promise.all([
      adapters.video.generate({script:script.script,ratio,seconds:Math.max(5,Math.min(180,input.seconds))},signal),
      adapters.voice.synthesize(script.script,signal)
    ]);
    const sourceVideo=path.join(dir,`source-${regenerations}.mp4`);
    voicePath=path.join(dir,`voice-${regenerations}.wav`);
    await Promise.all([writeFile(sourceVideo,videoBytes),writeFile(voicePath,voiceBytes)]);
    const subtitlePath=path.join(dir,'captions.srt');
    await writeFile(subtitlePath,`1\n00:00:00,000 --> 00:03:00,000\n${script.caption.replace(/\r?\n/g,' ')}\n`,'utf8');
    const finalPath=path.join(dir,`render-${regenerations}.mp4`);
    const filter=`scale=${dimensions.width}:${dimensions.height}:force_original_aspect_ratio=decrease,pad=${dimensions.width}:${dimensions.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,${subtitleFilter(subtitlePath)}`;
    await run('ffmpeg',[
      '-y','-i',sourceVideo,'-i',voicePath,'-map','0:v:0','-map','1:a:0',
      '-vf',filter,'-c:v','libx264','-preset','veryfast','-crf','22',
      '-c:a','aac','-b:a','192k','-af','loudnorm=I=-16:TP=-1.5:LRA=11',
      '-shortest','-movflags','+faststart',finalPath
    ],signal,240000);
    videoPath=finalPath;
    const [metadata,policy,copyright]=await Promise.all([
      probe(videoPath,signal),
      adapters.review.policy(videoPath,signal),
      adapters.review.copyright(videoPath,signal)
    ]);
    const file=await stat(videoPath);
    reasons=validateMediaMetadata(metadata,dimensions,Math.max(5,Math.min(180,input.seconds)));
    if(file.size===0)reasons.push('EMPTY_VIDEO_FILE');
    if(!policy.passed)reasons.push(...policy.reasons);
    if(!copyright.cleared)reasons.push('COPYRIGHT_NOT_CLEARED:'+copyright.basis);
    passed=reasons.length===0;
    if(passed)break;
    regenerations++;
  }
  if(!passed)throw new Error(`MEDIA_QA_FAILED:${reasons.join('|')}`);
  return {jobId,script,imagePath,videoPath,voicePath,qa:{passed,reasons,regenerations}};
}
