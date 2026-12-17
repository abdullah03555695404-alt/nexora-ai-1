export interface SavedVideoClipRecord {
  id: string;
  name: string;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  blob: Blob;
}

export interface SavedVideoProject {
  id: string;
  name: string;
  updatedAt: number;
  clips: SavedVideoClipRecord[];
  aspectCrop: 'original' | '16:9' | '9:16' | '1:1' | '4:3';
  resolution: 'source' | '1080p' | '720p' | '480p' | '1080x1920';
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  filter: 'none' | 'grayscale' | 'contrast' | 'sepia' | 'vivid' | 'warm' | 'cool';
  brightness: number;
  contrast: number;
  saturation: number;
  transition: 'none' | 'fade';
  audioMode: 'keep' | 'mute' | 'replace' | 'mix';
  masterVolume: number;
  bgVolume: number;
  audioFadeInSec: number;
  audioFadeOutSec: number;
  bgAudio?: { name: string; blob: Blob } | null;
  imageOverlay?: {
    name: string;
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
    scalePct: number;
    opacity: number;
    blob: Blob;
  } | null;
  textOverlays: Array<{
    id: string;
    text: string;
    startSec: number;
    endSec: number;
    position: 'top' | 'center' | 'bottom';
    fontSize: number;
    color: string;
    bgOpacity: number;
  }>;
  subtitles: Array<{
    id: string;
    startSec: number;
    endSec: number;
    text: string;
  }>;
}

export interface SavedImageProject {
  id: string;
  name: string;
  updatedAt: number;
  originalSrc: string | null;
  snapshot: Record<s¶»§q«^