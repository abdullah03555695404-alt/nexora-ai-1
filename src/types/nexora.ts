export type Lang = 'en' | 'ur' | 'ar';
export type Theme = 'light' | 'dark';
export type AppMode = 'chat' | 'tools' | 'builder' | 'image' | 'video' | 'utilities' | 'voice' | 'admin' | 'autonomous';

export interface BuilderCloudProject {
  id: string;
  name: string;
  framework: 'html-js' | 'typescript' | 'react-ts';
  description: string;
  files: ArtifactFile[];
  entryFile: string;
  updatedAt: number;
}

export interface WebsiteCloudProject {
  id: string;
  name: string;
  category: 'landing' | 'business' | 'dashboard' | 'form' | 'educational';
  stack: 'html-css-js' | 'react-ts';
  siteLang: Lang;
  designStyle: string;
  description: string;
  files: ArtifactFile[];
  lockedPaths: string[];
  manualEditedPaths: string[];
  entryFile: string;
  updatedAt: number;
}

export interface AttachmentPayload {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  base64: string;
  textContent?: string;
}

export interface NoteEntry {
  id: string;
  title: string;
  content: string;
  pinned?: boolean;
  updatedAt: number;
}

export interface VaultItem {
  id: string;
  title: string;
  kind: 'code' | 'note' | 'image' | 'video' | 'text';
  filename: string;
  mimeType: string;
  content: string;
  source: string;
  createdAt: number;
}

export type SectionId =
  | 'hub'
  | 'chat'
  | 'research'
  | 'coding'
  | 'builder'
  | 'website'
  | 'documents'
  | 'writing'
  | 'education'
  | 'business'
  | 'notes'
  | 'voice'
  | 'image'
  | 'video'
  | 'files'
  | '¶»§q«^