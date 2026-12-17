import JSZip from 'jszip';
import { transform } from 'sucrase';

export type BuilderFramework = 'html-js' | 'typescript' | 'react-ts';

export interface BuilderFile {
  path: string;
  content: string;
}

export interface BuilderProject {
  id: string;
  name: string;
  framework: BuilderFramework;
  description: string;
  entryFile: string;
  files: BuilderFile[];
  updatedAt: number;
}

export interface PreviewConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  timestamp: number;
}

export interface BuilderTemplate {
  id: string;
  name: string;
  framework: BuilderFramework;
  description: string;
  entryFile: string;
  files: BuilderFile[];
}

export const BUILDER_TEMPLATES: BuilderTemplate[] = [
  {
    id: 'react-saas-starter',
    name: 'React + TS Analytics App',
    framework: 'react-ts',
    description: 'Interactive React 19 + TypeScript workspace dashboard with state & charts',
    entryFile: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PulseMetrics â€” React App</title>
  <link rel="stylesheet" href="./src/styles.css" />
</head>
<body>
  <div id="root"></div>
  <script type="module" src="./src/main.tsx"></script>
</body>
</html>`,
      },
      {
        path: 'src/styles.css',
        content: `* { box-sizing: border-box; margin: 0; paddi¶»§q«^