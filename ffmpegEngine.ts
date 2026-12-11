import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';

export interface VideoClipSpec {
  id: string;
  name: string;
  file: File | Blob;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
}

export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface TextOverlaySpec {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  position: 'top' | 'center' | 'bottom';
  fontSize: number;
  color: string;
  bgOpacity: number;
}

export interface ImageOverlaySpec {
  file: File | Blob;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  scalePct: number;
  opacity: number;
}

export interface VideoExportOptions {
  clips: VideoClipSpec[];
  format: 'mp4' | 'webm' | 'gif';
  resolution: 'source' | '1080p' | '720p' | '480p' | '1080x1920';
  aspectCrop: 'original' | '16:9' | '9:16' | '1:1' | '4:3';
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  filter: 'none' | 'grayscale' | 'contrast' | 'sepia' | 'vivid' | 'warm' | 'cool';
  brightness?: number; // 50 to 150, default 100
  contrast?: number; // 50 to 150, default 100
  saturation?: number; // 0 to 200, default 100
  transition: 'none' | 'fade';
  audioMode: 'keep' | 'mute' | 'replace' | 'mix';
  masterVolume: number; // 0 to 2
  bgVolume: number; // 0 to 2
  audioFadeInSec?: number;
  audioFadeOutSec?: number;
  bgAudioFile?: File | Blob | null;
  imageOverlay?: ImageOverlaySpec | null;
  textOverlays: TextOverlaySpec[];
  subtitles: SubtitleCue[];
  onProgress?: (pct: number, stage: string) => void;
  onLog?: (line: string) => void;
}

let ffmpegSingleton: FFmpeg | null = null;
let loadedOnce = false;

export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

export function resetFFmpegInstance(): void {
  if (ffmpegSingleton) {
    try {
      ffmpegSingleton.terminate();
    } catch {
      // Ignore terminate errors
    }
  }
  ffmpegSingleton = null;
  loadedOnce = false;
}

export async function getFFmpegInstance(
  onProgress?: (pct: number, stage: string) => void,
  onLog?: (line: string) => void
): Promise<FFmpeg> {
  if (!ffmpegSingleton) {
    ffmpegSingleton = new FFmpeg();
  }
  if (!loadedOnce) {
    onProgress?.(5, 'Loading FFmpeg WebAssembly engine...');
    await ffmpegSingleton.load({
      classWorkerURL: '/vendor/ffmpeg/worker/worker.js',
      coreURL: '/vendor/ffmpeg/core/ffmpeg-core.js',
      wasmURL: '/vendor/ffmpeg/core/ffmpeg-core.wasm',
    });
    loadedOnce = true;
  }

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    onProgress?.(pct, 'Encoding video...');
  };
  const logHandler = ({ message }: { message: string }) => {
    onLog?.(message);
  };

  ffmpegSingleton.on('progress', progressHandler);
  ffmpegSingleton.on('log', logHandler);
  return ffmpegSingleton;
}

export function parseSrtTime(ts: string): number {
  const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

export function parseSrtSubtitles(srt: string): SubtitleCue[] {
  const blocks = srt.replace(/\r\n/g, '\n').split(/\n\n+/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;
    const [startStr, endStr] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join(' ');
    if (!text) continue;
    cues.push({
      id: crypto.randomUUID(),
      startSec: parseSrtTime(startStr),
      endSec: Math.max(parseSrtTime(startStr) + 0.5, parseSrtTime(endStr)),
      text,
    });
  }
  return cues;
}

function buildAtempoChain(speed: number): string {
  const clamped = Math.max(0.25, Math.min(4, speed));
  if (Math.abs(clamped - 1) < 0.01) return '';
  const parts: string[] = [];
  let rem = clamped;
  while (rem > 2.0) {
    parts.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5) {
    parts.push('atempo=0.5');
    rem /= 0.5;
  }
  parts.push(`atempo=${rem.toFixed(3)}`);
  return parts.join(',');
}

function getResolutionBox(
  res: VideoExportOptions['resolution'],
  aspectCrop: VideoExportOptions['aspectCrop']
): { w: number; h: number } | null {
  if (res === '1080x1920') return { w: 1080, h: 1920 };
  const baseH = res === '1080p' ? 1080 : res === '720p' ? 720 : res === '480p' ? 480 : 0;
  if (!baseH) return null;
  if (aspectCrop === '9:16') return { w: Math.round((baseH * 9) / 16 / 2) * 2, h: baseH };
  if (aspectCrop === '1:1') return { w: baseH, h: baseH };
  if (aspectCrop === '4:3') return { w: Math.round((baseH * 4) / 3 / 2) * 2, h: baseH };
  return { w: Math.round((baseH * 16) / 9 / 2) * 2, h: baseH };
}

function buildVisualFilterChain(opts: VideoExportOptions): string {
  const filters: string[] = [];

  if (opts.rotate === 90) filters.push('transpose=1');
  else if (opts.rotate === 180) filters.push('transpose=2,transpose=2');
  else if (opts.rotate === 270) filters.push('transpose=2');

  if (opts.flipH) filters.push('hflip');
  if (opts.flipV) filters.push('vflip');

  if (opts.aspectCrop === '16:9') {
    filters.push("crop='min(iw,ih*16/9)':'min(ih,iw*9/16)'");
  } else if (opts.aspectCrop === '9:16') {
    filters.push("crop='min(iw,ih*9/16)':'min(ih,iw*16/9)'");
  } else if (opts.aspectCrop === '1:1') {
    filters.push("crop='min(iw,ih)':'min(iw,ih)'");
  } else if (opts.aspectCrop === '4:3') {
    filters.push("crop='min(iw,ih*4/3)':'min(ih,iw*3/4)'");
  }

  const box = getResolutionBox(opts.resolution, opts.aspectCrop);
  if (box) {
    filters.push(
      `scale=${box.w}:${box.h}:force_original_aspect_ratio=decrease,pad=${box.w}:${box.h}:(ow-iw)/2:(oh-ih)/2`
    );
  } else {
    filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  }

  if (opts.filter === 'grayscale') filters.push('hue=s=0');
  else if (opts.filter === 'contrast') filters.push('eq=contrast=1.22:brightness=0.02');
  else if (opts.filter === 'vivid') filters.push('eq=saturation=1.4:contrast=1.08');
  else if (opts.filter === 'warm') filters.push('eq=saturation=1.18,colorbalance=rs=0.08:bs=-0.06');
  else if (opts.filter === 'cool') filters.push('eq=saturation=1.06,colorbalance=rs=-0.06:bs=0.09');
  else if (opts.filter === 'sepia') {
    filters.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131');
  }

  const bVal = opts.brightness ?? 100;
  const cVal = opts.contrast ?? 100;
  const sVal = opts.saturation ?? 100;
  if (bVal !== 100 || cVal !== 100 || sVal !== 100) {
    const ffBrightness = Math.max(-0.5, Math.min(0.5, ((bVal - 100) / 100) * 0.5)).toFixed(3);
    const ffContrast = Math.max(0.2, Math.min(2.5, cVal / 100)).toFixed(3);
    const ffSat = Math.max(0, Math.min(3, sVal / 100)).toFixed(3);
    filters.push(`eq=brightness=${ffBrightness}:contrast=${ffContrast}:saturation=${ffSat}`);
  }

  return filters.join(',');
}

/**
 * Renders multilingual text (English / Urdu Nastaliq / Arabic RTL) onto a transparent PNG
 * so FFmpeg overlays text cleanly without requiring font files inside WASM.
 */
async function renderOverlayPngBytes(
  width: number,
  height: number,
  spec: {
    text: string;
    position: 'top' | 'center' | 'bottom';
    fontSize: number;
    color: string;
    bgOpacity: number;
  }
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for text overlay rendering.');

  ctx.clearRect(0, 0, width, height);
  const scaledFont = Math.max(18, Math.round((spec.fontSize / 720) * height));
  ctx.font = `600 ${scaledFont}px "Plus Jakarta Sans", "Noto Nastaliq Urdu", "Cairo", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = width * 0.84;
  const words = spec.text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxTextWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);

  const lineHeight = scaledFont * 1.4;
  const blockH = lines.length * lineHeight + 24;
  const maxW = Math.min(maxTextWidth + 40, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 48);

  let centerY = height * 0.84;
  if (spec.position === 'top') centerY = Math.max(blockH / 2 + 28, height * 0.14);
  else if (spec.position === 'center') centerY = height * 0.5;
  else centerY = Math.min(height - blockH / 2 - 24, height * 0.86);

  if (spec.bgOpacity > 0) {
    ctx.fillStyle = `rgba(15, 23, 42, ${spec.bgOpacity})`;
    const rx = (width - maxW) / 2;
    const ry = centerY - blockH / 2;
    ctx.beginPath();
    ctx.roundRect(rx, ry, maxW, blockH, 12);
    ctx.fill();
  }

  ctx.fillStyle = spec.color || '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 6;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, startY + idx * lineHeight);
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG conversion failed'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function runVideoPipeline(opts: VideoExportOptions): Promise<{
  blob: Blob;
  mimeType: string;
  extension: string;
}> {
  if (opts.clips.length === 0) {
    throw new Error('At least one video clip is required.');
  }

  const ffmpeg = await getFFmpegInstance(opts.onProgress, opts.onLog);
  const createdFiles = new Set<string>();

  const trackFile = (name: string) => {
    createdFiles.add(name);
    return name;
  };
  const releaseFile = async (name: string) => {
    createdFiles.delete(name);
    await ffmpeg.deleteFile(name).catch(() => {});
  };

  try {
    const baseFilters = buildVisualFilterChain(opts);
    const segmentNames: string[] = [];
    let hasAnyAudio = false;
    let totalOutDurationSec = 0;

    // 1. Process and normalize each timeline clip into uniform MP4 intermediate segments
    for (let i = 0; i < opts.clips.length; i++) {
      const clip = opts.clips[i];
      const inName = trackFile(`in_${i}.bin`);
      const segName = trackFile(`seg_${i}.mp4`);
      opts.onProgress?.(
        Math.round(10 + (i / opts.clips.length) * 35),
        `Preparing clip ${i + 1} of ${opts.clips.length}...`
      );
      await ffmpeg.writeFile(inName, await fetchFile(clip.file));

      const start = Math.max(0, clip.trimStart);
      const dur = Math.max(0.4, (clip.trimEnd > start ? clip.trimEnd : clip.duration || 5) - start);
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
      const outDur = dur / speed;
      totalOutDurationSec += outDur;

      const vfParts = [baseFilters];
      if (Math.abs(speed - 1) >= 0.01) {
        vfParts.push(`setpts=PTS/${speed.toFixed(3)}`);
      }
      if (opts.transition === 'fade' && outDur >= 0.8) {
        const fadeDur = Math.min(0.45, outDur / 3);
        const fadeOutStart = Math.max(0, outDur - fadeDur);
        vfParts.push(
          `fade=t=in:st=0:d=${fadeDur.toFixed(2)},fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeDur.toFixed(2)}`
        );
      }
      vfParts.push('fps=30,format=yuv420p');
      const vf = vfParts.join(',');

      const needOriginalAudio = opts.audioMode === 'keep' || opts.audioMode === 'mix';
      let exitCode = 1;

      if (needOriginalAudio) {
        const afParts: string[] = [];
        const atempo = buildAtempoChain(speed);
        if (atempo) afParts.push(atempo);
        if (Math.abs(opts.masterVolume - 1) > 0.01) {
          afParts.push(`volume=${opts.masterVolume.toFixed(2)}`);
        }
        const fadeIn = Math.max(0, opts.audioFadeInSec || 0);
        const fadeOut = Math.max(0, opts.audioFadeOutSec || 0);
        if (i === 0 && fadeIn > 0 && outDur > fadeIn) {
          afParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
        }
        if (i === opts.clips.length - 1 && fadeOut > 0 && outDur > fadeOut + 0.1) {
          afParts.push(`afade=t=out:st=${Math.max(0, outDur - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`);
        }
        const args = [
          '-y',
          '-ss',
          start.toFixed(3),
          '-t',
          dur.toFixed(3),
          '-i',
          inName,
          '-vf',
          vf,
          ...(afParts.length > 0 ? ['-af', afParts.join(',')] : []),
          '-map',
          '0:v:0',
          '-map',
          '0:a:0',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          segName,
        ];
        exitCode = await ffmpeg.exec(args);
        if (exitCode === 0) {
          hasAnyAudio = true;
        }
      }

      if (exitCode !== 0) {
        // Either muted, replacing audio, or clip has no audio track -> encode with clean video or silent stereo track
        const args =
          needOriginalAudio && opts.clips.length > 1
            ? [
                '-y',
                '-ss',
                start.toFixed(3),
                '-t',
                dur.toFixed(3),
                '-i',
                inName,
                '-f',
                'lavfi',
                '-t',
                outDur.toFixed(3),
                '-i',
                'anullsrc=channel_layout=stereo:sample_rate=44100',
                '-vf',
                vf,
                '-map',
                '0:v:0',
                '-map',
                '1:a:0',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-shortest',
                segName,
              ]
            : [
                '-y',
                '-ss',
                start.toFixed(3),
                '-t',
                dur.toFixed(3),
                '-i',
                inName,
                '-vf',
                vf,
                '-an',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                segName,
              ];
        const fallbackExit = await ffmpeg.exec(args);
        if (fallbackExit !== 0) {
          throw new Error(`FFmpeg failed while processing clip "${clip.name}".`);
        }
      }

      segmentNames.push(segName);
      // Free original clip bytes from WASM memory immediately once encoded into segName
      await releaseFile(inName);
    }

    // 2. Concatenate segments if more than 1 clip
    let combinedInput = segmentNames[0];
    if (segmentNames.length > 1) {
      opts.onProgress?.(50, 'Merging clips...');
      const listTxt = trackFile('concat.txt');
      await ffmpeg.writeFile(
        listTxt,
        new TextEncoder().encode(segmentNames.map((n) => `file '${n}'`).join('\n'))
      );
      combinedInput = trackFile('merged.mp4');
      const concatExit = await ffmpeg.exec([
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listTxt,
        '-c',
        'copy',
        combinedInput,
      ]);
      if (concatExit !== 0) {
        throw new Error('Unable to merge clips. Ensure clips are valid video files.');
      }
      // Delete per-clip intermediate segments now that merged.mp4 is ready
      for (const seg of segmentNames) {
        await releaseFile(seg);
      }
      await releaseFile(listTxt);
    }

    // 3. Final pass: overlays (image watermark, titles, subtitles), audio replace/mix, and output format
    opts.onProgress?.(60, 'Compositing overlays and final format...');
    const extraInputs: string[] = [];
    const filterSteps: string[] = [];
    let currentVideoLabel = '[0:v]';
    let nextInputIndex = 1;

    const targetBox = getResolutionBox(opts.resolution, opts.aspectCrop) || { w: 1280, h: 720 };

    if (opts.imageOverlay?.file) {
      const ovName = trackFile('overlay_img.png');
      await ffmpeg.writeFile(ovName, await fetchFile(opts.imageOverlay.file));
      extraInputs.push('-i', ovName);
      const ovIdx = nextInputIndex++;
      const ovW = Math.max(32, Math.round((targetBox.w * opts.imageOverlay.scalePct) / 100));
      const pad = 24;
      const posExpr =
        opts.imageOverlay.position === 'top-left'
          ? `${pad}:${pad}`
          : opts.imageOverlay.position === 'top-right'
            ? `W-w-${pad}:${pad}`
            : opts.imageOverlay.position === 'bottom-left'
              ? `${pad}:H-h-${pad}`
              : opts.imageOverlay.position === 'center'
                ? '(W-w)/2:(H-h)/2'
                : `W-w-${pad}:H-h-${pad}`;

      const ovScaled = `[ov_s_${ovIdx}]`;
      const ovOut = `[v_ov_${ovIdx}]`;
      filterSteps.push(
        `[${ovIdx}:v]scale=${ovW}:-1,format=rgba,colorchannelmixer=aa=${opts.imageOverlay.opacity.toFixed(2)}${ovScaled}`
      );
      filterSteps.push(`${currentVideoLabel}${ovScaled}overlay=${posExpr}${ovOut}`);
      currentVideoLabel = ovOut;
    }

    const combinedTextCues = [
      ...opts.textOverlays.map((t) => ({
        text: t.text,
        startSec: t.startSec,
        endSec: t.endSec,
        position: t.position,
        fontSize: t.fontSize,
        color: t.color,
        bgOpacity: t.bgOpacity,
      })),
      ...opts.subtitles.map((s) => ({
        text: s.text,
        startSec: s.startSec,
        endSec: s.endSec,
        position: 'bottom' as const,
        fontSize: 28,
        color: '#ffffff',
        bgOpacity: 0.72,
      })),
    ].filter((c) => c.text.trim().length > 0);

    for (let k = 0; k < Math.min(combinedTextCues.length, 24); k++) {
      const cue = combinedTextCues[k];
      const pngBytes = await renderOverlayPngBytes(targetBox.w, targetBox.h, cue);
      const pngName = trackFile(`cue_${k}.png`);
      await ffmpeg.writeFile(pngName, pngBytes);
      extraInputs.push('-i', pngName);
      const cIdx = nextInputIndex++;
      const outLabel = `[v_cue_${k}]`;
      const sSec = Math.max(0, cue.startSec).toFixed(2);
      const eSec = Math.max(cue.startSec + 0.2, cue.endSec).toFixed(2);
      filterSteps.push(
        `${currentVideoLabel}[${cIdx}:v]overlay=0:0:enable='between(t,${sSec},${eSec})'${outLabel}`
      );
      currentVideoLabel = outLabel;
    }

    let bgAudioIndex = -1;
    if ((opts.audioMode === 'replace' || opts.audioMode === 'mix') && opts.bgAudioFile) {
      const bgName = trackFile('bg_audio.bin');
      await ffmpeg.writeFile(bgName, await fetchFile(opts.bgAudioFile));
      extraInputs.push('-i', bgName);
      bgAudioIndex = nextInputIndex++;
    }

    let audioOutLabel = '';
    const fadeInGlobal = Math.max(0, opts.audioFadeInSec || 0);
    const fadeOutGlobal = Math.max(0, opts.audioFadeOutSec || 0);
    const bgFadeFilters: string[] = [];
    if (fadeInGlobal > 0 && totalOutDurationSec > fadeInGlobal) {
      bgFadeFilters.push(`afade=t=in:st=0:d=${fadeInGlobal.toFixed(2)}`);
    }
    if (fadeOutGlobal > 0 && totalOutDurationSec > fadeOutGlobal + 0.1) {
      bgFadeFilters.push(
        `afade=t=out:st=${Math.max(0, totalOutDurationSec - fadeOutGlobal).toFixed(2)}:d=${fadeOutGlobal.toFixed(2)}`
      );
    }
    const bgChainSuffix = bgFadeFilters.length > 0 ? `,${bgFadeFilters.join(',')}` : '';

    if (opts.format !== 'gif') {
      if (opts.audioMode === 'replace' && bgAudioIndex >= 0) {
        audioOutLabel = '[aout]';
        filterSteps.push(`[${bgAudioIndex}:a]volume=${opts.bgVolume.toFixed(2)}${bgChainSuffix}${audioOutLabel}`);
      } else if (opts.audioMode === 'mix' && bgAudioIndex >= 0 && hasAnyAudio) {
        audioOutLabel = '[aout]';
        filterSteps.push(
          `[0:a]volume=${opts.masterVolume.toFixed(2)}[a_orig];[${bgAudioIndex}:a]volume=${opts.bgVolume.toFixed(
            2
          )}${bgChainSuffix}[a_bg];[a_orig][a_bg]amix=inputs=2:duration=first:dropout_transition=2${audioOutLabel}`
        );
      } else if (opts.audioMode === 'mix' && bgAudioIndex >= 0 && !hasAnyAudio) {
        audioOutLabel = '[aout]';
        filterSteps.push(`[${bgAudioIndex}:a]volume=${opts.bgVolume.toFixed(2)}${bgChainSuffix}${audioOutLabel}`);
      }
    }

    const outExt = opts.format;
    const outFile = trackFile(`final.${outExt}`);
    const args: string[] = ['-y', '-i', combinedInput, ...extraInputs];

    if (opts.format === 'gif') {
      const gifFilter =
        filterSteps.length > 0
          ? `${filterSteps.join(';')};${currentVideoLabel}fps=12,scale=480:-1:flags=lanczos[vgif]`
          : '[0:v]fps=12,scale=480:-1:flags=lanczos[vgif]';
      args.push('-filter_complex', gifFilter, '-map', '[vgif]', outFile);
    } else {
      if (filterSteps.length > 0) {
        args.push('-filter_complex', filterSteps.join(';'));
        args.push('-map', currentVideoLabel);
      } else {
        args.push('-map', '0:v');
      }

      if (audioOutLabel) {
        args.push('-map', audioOutLabel, '-shortest');
      } else if (opts.audioMode === 'mute' || !hasAnyAudio) {
        args.push('-an');
      } else {
        args.push('-map', '0:a?');
      }

      if (opts.format === 'webm') {
        args.push('-c:v', 'libvpx', '-b:v', '1200k', '-deadline', 'realtime');
        if (audioOutLabel || (opts.audioMode !== 'mute' && hasAnyAudio)) {
          args.push('-c:a', 'libvorbis');
        }
      } else {
        args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
        if (audioOutLabel || (opts.audioMode !== 'mute' && hasAnyAudio)) {
          args.push('-c:a', 'aac');
        }
      }
      args.push(outFile);
    }

    const finalExit = await ffmpeg.exec(args);
    if (finalExit !== 0) {
      throw new Error('FFmpeg failed during final export pass.');
    }

    const data = await ffmpeg.readFile(outFile);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    const mimeType =
      opts.format === 'gif'
        ? 'image/gif'
        : opts.format === 'webm'
          ? 'video/webm'
          : 'video/mp4';

    opts.onProgress?.(100, 'Export complete');
    return {
      blob: new Blob([bytes], { type: mimeType }),
      mimeType,
      extension: outExt,
    };
  } finally {
    for (const f of createdFiles) {
      try {
        await ffmpeg.deleteFile(f);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

export async function extractAudioWithFFmpeg(
  videoFile: File | Blob,
  format: 'mp3' | 'wav',
  onProgress?: (pct: number, stage: string) => void
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  const ffmpeg = await getFFmpegInstance(onProgress);
  const inName = 'extract_in.bin';
  const outName = `extract_out.${format}`;

  try {
    onProgress?.(20, 'Reading video audio track...');
    await ffmpeg.writeFile(inName, await fetchFile(videoFile));

    const args =
      format === 'wav'
        ? ['-y', '-i', inName, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outName]
        : ['-y', '-i', inName, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', outName];

    const exit = await ffmpeg.exec(args);
    if (exit !== 0) {
      throw new Error('No readable audio track found in this video.');
    }

    const data = await ffmpeg.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    const mimeType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
    onProgress?.(100, 'Audio extracted');
    return {
      blob: new Blob([bytes], { type: mimeType }),
      mimeType,
      extension: format,
    };
  } finally {
    await ffmpeg.deleteFile(inName).catch(() => {});
    await ffmpeg.deleteFile(outName).catch(() => {});
  }
}
