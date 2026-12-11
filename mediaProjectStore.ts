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
  snapshot: Record<string, unknown>;
  overlay: {
    src: string | null;
    x: number;
    y: number;
    scale: number;
    opacity: number;
  };
  exportFormat: 'png' | 'jpeg' | 'webp';
  exportQuality: number;
}

const DB_NAME = 'nexora_media_projects_v1';
const DB_VERSION = 1;
const STORE_VIDEO = 'video_projects';
const STORE_IMAGE = 'image_projects';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_VIDEO)) {
        db.createObjectStore(STORE_VIDEO, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_IMAGE)) {
        db.createObjectStore(STORE_IMAGE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed.'));
  });
}

async function listStore<T extends { updatedAt: number }>(storeName: string): Promise<T[]> {
  try {
    const db = await openMediaDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as T[];
        resolve(items.sort((a, b) => b.updatedAt - a.updatedAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function putStore<T>(storeName: string, record: T): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Save failed.'));
  });
}

async function deleteStore(storeName: string, id: string): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Delete failed.'));
  });
}

export const listSavedVideoProjects = () => listStore<SavedVideoProject>(STORE_VIDEO);
export const saveVideoProject = (project: SavedVideoProject) => putStore(STORE_VIDEO, project);
export const deleteVideoProject = (id: string) => deleteStore(STORE_VIDEO, id);

export const listSavedImageProjects = () => listStore<SavedImageProject>(STORE_IMAGE);
export const saveImageProject = (project: SavedImageProject) => putStore(STORE_IMAGE, project);
export const deleteImageProject = (id: string) => deleteStore(STORE_IMAGE, id);
