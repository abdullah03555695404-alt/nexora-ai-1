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
  imageOver¶»§q«^