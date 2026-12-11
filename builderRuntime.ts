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
  <title>PulseMetrics — React App</title>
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
        content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: system-ui, -apple-system, sans-serif;
  background: #f8fafc;
  color: #0f172a;
  line-height: 1.5;
  padding: 24px;
}
.container { max-width: 960px; margin: 0 auto; display: grid; gap: 20px; }
.header {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px;
  background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px 20px;
}
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
.card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; }
.label { font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
.val { font-size: 28px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
.btn {
  background: #2563eb; color: #ffffff; border: none; border-radius: 8px;
  padding: 10px 16px; font-size: 13px; font-weight: 600; cursor: pointer;
}
.btn:hover { background: #1d4ed8; }
.list { display: grid; gap: 10px; margin-top: 12px; }
.row {
  display: flex; justify-content: space-between; align-items: center;
  padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 14px;
}`,
      },
      {
        path: 'src/components/MetricCard.tsx',
        content: `import React from 'react';

interface MetricCardProps {
  label: string;
  value: string;
  delta: string;
}

export const MetricCard: React.FC<MetricCardProps> = ({ label, value, delta }) => (
  <div className="card">
    <div className="label">{label}</div>
    <div className="val">{value}</div>
    <div style={{ fontSize: 12, color: '#059669', marginTop: 4 }}>{delta}</div>
  </div>
);`,
      },
      {
        path: 'src/App.tsx',
        content: `import React, { useState } from 'react';
import { MetricCard } from './components/MetricCard';

interface Milestone {
  id: number;
  title: string;
  done: boolean;
}

export const App: React.FC = () => {
  const [visitors, setVisitors] = useState(1420);
  const [tasks, setTasks] = useState<Milestone[]>([
    { id: 1, title: 'Connect responsive layout breakpoints', done: true },
    { id: 2, title: 'Verify sandbox console telemetry', done: false },
    { id: 3, title: 'Export production ZIP bundle', done: false },
  ]);

  const toggleTask = (id: number) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  };

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700 }}>PulseMetrics Workspace</h1>
          <p style={{ fontSize: 13, color: '#64748b' }}>Live React + TypeScript Sandbox</p>
        </div>
        <button
          className="btn"
          onClick={() => {
            setVisitors((v) => v + 25);
            console.log('Simulated traffic spike: +25 visitors');
          }}
        >
          Simulate +25 Visits
        </button>
      </header>

      <div className="grid">
        <MetricCard label="Active Visitors" value={visitors.toLocaleString()} delta="+12.4% today" />
        <MetricCard label="Tasks Completed" value={\`\${tasks.filter((t) => t.done).length}/\${tasks.length}\`} delta="Real-time state" />
        <MetricCard label="Build Status" value="Ready" delta="TSX compiled in browser" />
      </div>

      <section className="card">
        <h2 style={{ fontSize: 16, fontWeight: 600 }}>Launch Checklist</h2>
        <div className="list">
          {tasks.map((task) => (
            <label key={task.id} className="row" style={{ cursor: 'pointer' }}>
              <span style={{ textDecoration: task.done ? 'line-through' : 'none', color: task.done ? '#94a3b8' : '#0f172a' }}>
                {task.title}
              </span>
              <input type="checkbox" checked={task.done} onChange={() => toggleTask(task.id)} />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
};`,
      },
      {
        path: 'src/main.tsx',
        content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}`,
      },
    ],
  },
  {
    id: 'landing-page',
    name: 'Modern SaaS Landing Page',
    framework: 'html-js',
    description: 'Conversion-focused landing page with interactive pricing & contact form',
    entryFile: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AtlasFlow — Smart Workflow Automation</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <nav class="nav">
    <strong class="brand">AtlasFlow</strong>
    <div class="nav-actions">
      <a href="#features">Features</a>
      <a href="#pricing">Pricing</a>
      <button id="demo-btn" class="btn-primary">Book Demo</button>
    </div>
  </nav>

  <main class="hero">
    <h1>Ship client portals and internal tools in hours, not quarters.</h1>
    <p>Unify approvals, automated invoices, and customer status updates in one reliable workspace.</p>
    <div class="hero-cta">
      <button id="toggle-billing" class="btn-secondary">Toggle Annual Discount (20% Off)</button>
      <span id="billing-status" class="status-text">Showing monthly billing</span>
    </div>
  </main>

  <section id="features" class="cards">
    <article class="card">
      <h3>Automated Intake</h3>
      <p>Capture structured requests with instant client confirmations and SLA timers.</p>
    </article>
    <article class="card">
      <h3>Role Permissions</h3>
      <p>Keep client files isolated with audit trails and verified sign-offs.</p>
    </article>
    <article class="card">
      <h3>Export Ready</h3>
      <p>Download clean CSV reports and client deliverables in one click.</p>
    </article>
  </section>

  <section id="pricing" class="pricing">
    <div class="card price-card">
      <h3>Starter</h3>
      <div class="price" data-monthly="29">$29<span>/mo</span></div>
      <p>Up to 5 team members &amp; unlimited forms.</p>
    </div>
    <div class="card price-card featured">
      <h3>Growth</h3>
      <div class="price" data-monthly="79">$79<span>/mo</span></div>
      <p>Custom domains, API webhooks, and priority support.</p>
    </div>
  </section>

  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; line-height: 1.6; }
.nav {
  max-width: 1040px; margin: 0 auto; padding: 18px 20px;
  display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0;
}
.brand { font-size: 18px; letter-spacing: -0.02em; }
.nav-actions { display: flex; align-items: center; gap: 18px; font-size: 14px; }
.nav-actions a { color: #475569; text-decoration: none; }
.hero { max-width: 780px; margin: 56px auto 40px; padding: 0 20px; text-align: center; display: grid; gap: 16px; }
.hero h1 { font-size: clamp(28px, 5vw, 44px); line-height: 1.15; letter-spacing: -0.03em; }
.hero p { color: #475569; font-size: 17px; }
.hero-cta { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 12px; margin-top: 8px; }
.btn-primary {
  background: #2563eb; color: #ffffff; border: none; border-radius: 8px; padding: 10px 16px; font-weight: 600; cursor: pointer;
}
.btn-secondary {
  background: #f1f5f9; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 16px; font-weight: 600; cursor: pointer;
}
.status-text { font-size: 13px; color: #2563eb; font-weight: 600; }
.cards, .pricing {
  max-width: 1040px; margin: 0 auto 40px; padding: 0 20px;
  display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 18px;
}
.card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; background: #f8fafc; }
.card h3 { font-size: 16px; margin-bottom: 6px; }
.card p { font-size: 14px; color: #475569; }
.price { font-size: 32px; font-weight: 800; margin: 8px 0; }
.price span { font-size: 14px; font-weight: 500; color: #64748b; }
.featured { border-color: #2563eb; background: #eff6ff; }`,
      },
      {
        path: 'app.js',
        content: `let annual = false;
const toggleBtn = document.getElementById('toggle-billing');
const statusEl = document.getElementById('billing-status');
const demoBtn = document.getElementById('demo-btn');

if (toggleBtn && statusEl) {
  toggleBtn.addEventListener('click', () => {
    annual = !annual;
    document.querySelectorAll('.price').forEach((el) => {
      const base = Number(el.getAttribute('data-monthly') || '0');
      const next = annual ? Math.round(base * 0.8) : base;
      el.innerHTML = '$' + next + '<span>/mo</span>';
    });
    statusEl.textContent = annual ? 'Annual billing active (20% saved)' : 'Showing monthly billing';
    console.log('Billing mode switched:', annual ? 'annual' : 'monthly');
  });
}

if (demoBtn) {
  demoBtn.addEventListener('click', () => {
    console.info('Demo request triggered cleanly.');
    demoBtn.textContent = 'Demo Scheduled!';
  });
}`,
      },
    ],
  },
  {
    id: 'urdu-business-rtl',
    name: 'Business Site (RTL Urdu/Arabic Ready)',
    framework: 'html-js',
    description: 'Bilingual RTL business services website with quote calculator',
    entryFile: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="ur" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>نور ڈیجیٹل اسٹوڈیو</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header class="topbar">
    <strong>نور ڈیجیٹل اسٹوڈیو</strong>
    <span>جدید ویب اور کاروباری حل</span>
  </header>
  <main class="wrap">
    <section class="card">
      <h1>اپنے کاروبار کے لیے فوری ویب سائٹ کوٹیشن حاصل کریں</h1>
      <p>مطلوبہ صفحات کی تعداد اور اضافی فیچرز منتخب کریں:</p>
      <div class="form-grid">
        <label>صفحات کی تعداد: <input id="pages" type="number" min="1" max="30" value="5" /></label>
        <label><input id="ecommerce" type="checkbox" /> آن لائن اسٹور (E-Commerce)</label>
        <label><input id="seo" type="checkbox" checked /> مکمل SEO اور رفتار کی بہتری</label>
      </div>
      <div class="total-box">تخمینی لاگت: <strong id="total">$450</strong></div>
    </section>
  </main>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { margin: 0; font-family: system-ui, "Noto Nastaliq Urdu", sans-serif; background: #f8fafc; color: #0f172a; }
.topbar { background: #0f172a; color: #fff; padding: 16px 24px; display: flex; justify-content: space-between; align-items: center; }
.wrap { max-width: 720px; margin: 32px auto; padding: 0 16px; }
.card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; display: grid; gap: 16px; }
.form-grid { display: grid; gap: 12px; font-size: 15px; }
input[type="number"] { padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; width: 100px; }
.total-box { padding: 14px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; font-size: 18px; }`,
      },
      {
        path: 'app.js',
        content: `const pagesEl = document.getElementById('pages');
const ecomEl = document.getElementById('ecommerce');
const seoEl = document.getElementById('seo');
const totalEl = document.getElementById('total');

function recalc() {
  const pages = Math.max(1, Number(pagesEl.value || 1));
  const price = 150 + pages * 40 + (ecomEl.checked ? 220 : 0) + (seoEl.checked ? 100 : 0);
  totalEl.textContent = '$' + price;
}
[pagesEl, ecomEl, seoEl].forEach((el) => el.addEventListener('input', recalc));
recalc();`,
      },
    ],
  },
  {
    id: 'edu-quiz-ts',
    name: 'Interactive TypeScript Quiz App',
    framework: 'typescript',
    description: 'TypeScript web app with strict interfaces, live scoring & timer',
    entryFile: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>QuickQuiz — TypeScript App</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <main id="quiz-root" class="quiz-shell"></main>
  <script type="module" src="./main.ts"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
.quiz-shell { max-width: 600px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 24px; display: grid; gap: 16px; }
.opt { text-align: left; background: #0f172a; color: #f8fafc; border: 1px solid #475569; border-radius: 10px; padding: 12px 14px; cursor: pointer; font-size: 14px; }
.opt:hover { border-color: #60a5fa; }
.opt.ok { background: #064e3b; border-color: #10b981; }
.opt.bad { background: #7f1d1d; border-color: #ef4444; }`,
      },
      {
        path: 'main.ts',
        content: `interface Question {
  prompt: string;
  options: string[];
  answer: number;
}

const QUESTIONS: Question[] = [
  { prompt: 'Which HTML attribute isolates iframe scripts without same-origin access?', options: ['sandbox="allow-scripts"', 'crossorigin="anonymous"', 'defer="true"'], answer: 0 },
  { prompt: 'What HTTP status code means Rate Limit / Quota Exceeded?', options: ['404', '429', '500'], answer: 1 },
  { prompt: 'Which TypeScript keyword defines a reusable object shape?', options: ['interface', 'return', 'switch'], answer: 0 },
];

let index = 0;
let score = 0;

function render() {
  const root = document.getElementById('quiz-root');
  if (!root) return;
  if (index >= QUESTIONS.length) {
    root.innerHTML = '<h2>Quiz Finished</h2><p>Final Score: <strong>' + score + ' / ' + QUESTIONS.length + '</strong></p><button class="opt" id="restart">Restart Quiz</button>';
    document.getElementById('restart')?.addEventListener('click', () => { index = 0; score = 0; render(); });
    return;
  }
  const q = QUESTIONS[index];
  root.innerHTML = '<div style="font-size:12px;color:#94a3b8">Question ' + (index + 1) + ' of ' + QUESTIONS.length + '</div><h2>' + q.prompt + '</h2><div id="opts" style="display:grid;gap:10px"></div>';
  const optsEl = document.getElementById('opts');
  q.options.forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.className = 'opt';
    btn.textContent = opt;
    btn.onclick = () => {
      if (i === q.answer) score++;
      index++;
      render();
    };
    optsEl?.appendChild(btn);
  });
}

render();`,
      },
    ],
  },
  {
    id: 'blank-html',
    name: 'Blank HTML / CSS / JS Project',
    framework: 'html-js',
    description: 'Clean minimal starter for custom websites and web utilities',
    entryFile: 'index.html',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My NEXORA Web App</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <main class="app">
    <h1>Hello from NEXORA Builder</h1>
    <p id="counter-text">Clicks: 0</p>
    <button id="inc-btn">Increment</button>
  </main>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { font-family: system-ui, sans-serif; padding: 32px; background: #f8fafc; color: #0f172a; }
.app { max-width: 480px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 12px; border: 1px solid #e2e8f0; display: grid; gap: 12px; }
button { padding: 10px 16px; border-radius: 8px; border: none; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }`,
      },
      {
        path: 'app.js',
        content: `let count = 0;
const btn = document.getElementById('inc-btn');
const label = document.getElementById('counter-text');
btn?.addEventListener('click', () => {
  count += 1;
  if (label) label.textContent = 'Clicks: ' + count;
});`,
      },
    ],
  },
];

function normalizeVfsPath(p: string): string {
  const cleaned = String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  const parts: string[] = [];
  for (const seg of cleaned.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function resolveRelativePath(fromFile: string, specifier: string): string {
  if (!specifier.startsWith('.')) return normalizeVfsPath(specifier);
  const baseParts = normalizeVfsPath(fromFile).split('/');
  baseParts.pop();
  for (const seg of specifier.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function findMatchingModulePath(fileMap: Map<string, string>, baseTarget: string): string | null {
  const candidates = [
    baseTarget,
    `${baseTarget}.ts`,
    `${baseTarget}.tsx`,
    `${baseTarget}.js`,
    `${baseTarget}.jsx`,
    `${baseTarget}.json`,
    `${baseTarget}/index.ts`,
    `${baseTarget}/index.tsx`,
    `${baseTarget}/index.js`,
    `${baseTarget}/index.jsx`,
  ];
  for (const c of candidates) {
    if (fileMap.has(c)) return c;
  }
  return null;
}

export function compileBuilderPreviewHtml(params: {
  files: BuilderFile[];
  entryFile: string;
  runId: string;
  reactBundleScript: string;
}): { html: string; compileErrors: string[] } {
  const compileErrors: string[] = [];
  const fileMap = new Map<string, string>();
  for (const f of params.files) {
    const norm = normalizeVfsPath(f.path);
    if (norm) fileMap.set(norm, f.content);
  }

  const entryNorm = normalizeVfsPath(params.entryFile) || 'index.html';
  let html =
    fileMap.get(entryNorm) ||
    fileMap.get('index.html') ||
    '<!doctype html><html><body><div id="root"></div></body></html>';

  // Transpile all JS/TS/JSX/TSX modules upfront via Sucrase (fast, synchronous, zero WASM)
  const compiledModules: Record<string, string> = {};
  const rawStyles: Record<string, string> = {};

  for (const [fPath, content] of fileMap.entries()) {
    if (fPath.endsWith('.css')) {
      rawStyles[fPath] = content;
    } else if (/\.(ts|tsx|js|jsx)$/i.test(fPath)) {
      try {
        const res = transform(content, {
          transforms: ['typescript', 'jsx', 'imports'],
          filePath: fPath,
          production: true,
        });
        compiledModules[fPath] = res.code;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        compileErrors.push(`Syntax error in ${fPath}: ${msg}`);
      }
    } else if (fPath.endsWith('.json')) {
      compiledModules[fPath] = `module.exports = ${content || '{}'};`;
    }
  }

  // Inline local <link rel="stylesheet" href="..."> references
  const entryDir = entryNorm.includes('/') ? entryNorm.split('/').slice(0, -1).join('/') : '';
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi,
    (_full, href: string) => {
      if (/^https?:\/\//i.test(href)) return _full;
      const resolved = resolveRelativePath(entryNorm, href);
      const cssText = rawStyles[resolved] ?? rawStyles[normalizeVfsPath(href)] ?? '';
      return cssText ? `<style data-vfs="${resolved}">\n${cssText.replace(/<\/style>/gi, '<\\/style>')}\n</style>` : '';
    }
  );

  // Also inject any root CSS file if HTML didn't explicitly link styles
  if (!/<style\b/i.test(html)) {
    const autoCss = Object.entries(rawStyles)
      .map(([p, c]) => `/* ${p} */\n${c.replace(/<\/style>/gi, '<\\/style>')}`)
      .join('\n');
    if (autoCss) {
      html = html.replace(/<\/head>/i, () => `<style>${autoCss}</style>\n</head>`);
    }
  }

  // Collect & replace local <script src="..."> tags with module entry calls
  const entryScripts: string[] = [];
  html = html.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi,
    (_full, _a, src: string) => {
      if (/^https?:\/\//i.test(src)) return _full;
      const resolved =
        findMatchingModulePath(fileMap, resolveRelativePath(entryNorm, src)) ||
        findMatchingModulePath(fileMap, normalizeVfsPath(src));
      if (resolved) {
        entryScripts.push(resolved);
      }
      return '';
    }
  );

  // If HTML has no <script src> but src/main.tsx or main.ts exists, auto-run it
  if (entryScripts.length === 0) {
    const fallbackEntry =
      findMatchingModulePath(fileMap, entryDir ? `${entryDir}/src/main` : 'src/main') ||
      findMatchingModulePath(fileMap, 'src/index') ||
      findMatchingModulePath(fileMap, 'main') ||
      findMatchingModulePath(fileMap, 'app');
    if (fallbackEntry) entryScripts.push(fallbackEntry);
  }

  const safeSerialize = (obj: unknown) =>
    JSON.stringify(obj).replace(/<\/script>/gi, '<\\/script>');

  const bridgeScript = `
<script>
(function() {
  var RUN_ID = ${JSON.stringify(params.runId)};
  function postMsg(payload) {
    try {
      window.parent.postMessage(Object.assign({ source: 'nexora-builder-preview', runId: RUN_ID }, payload), '*');
    } catch (e) {}
  }
  function formatArg(val) {
    if (val instanceof Error) return val.stack || val.message;
    if (typeof val === 'string') return val;
    try { return JSON.stringify(val); } catch (e) { return String(val); }
  }
  ['log', 'info', 'warn', 'error'].forEach(function(lvl) {
    var orig = console[lvl];
    console[lvl] = function() {
      var args = Array.prototype.slice.call(arguments).map(formatArg).join(' ');
      postMsg({ type: 'console', level: lvl, text: args });
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(ev) {
    postMsg({
      type: 'console',
      level: 'error',
      text: (ev.message || 'Uncaught error') + (ev.lineno ? ' (line ' + ev.lineno + ')' : '')
    });
  });
  window.addEventListener('unhandledrejection', function(ev) {
    postMsg({
      type: 'console',
      level: 'error',
      text: 'Unhandled Promise Rejection: ' + formatArg(ev.reason)
    });
  });
})();
</script>`;

  const safeReactBundle = params.reactBundleScript.replace(/<\/script>/gi, '<\\/script>');
  const moduleLoaderScript = `
<script>${safeReactBundle}</script>
<script>
(function() {
  var MODULES = ${safeSerialize(compiledModules)};
  var CACHE = {};

  function norm(p) {
    var parts = [];
    String(p || '').replace(/\\\\/g, '/').split('/').forEach(function(seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    });
    return parts.join('/');
  }

  function resolveModule(fromFile, spec) {
    if (!spec.startsWith('.')) {
      if (window.__NEXORA_MODULES__ && window.__NEXORA_MODULES__[spec]) return { builtin: spec };
      var clean = norm(spec);
      if (MODULES[clean]) return { path: clean };
      throw new Error('Module "' + spec + '" is not available in sandbox. Only local files and react / react-dom are bundled.');
    }
    var base = norm(fromFile).split('/');
    base.pop();
    var joined = norm(base.concat([spec]).join('/'));
    var attempts = [
      joined, joined + '.ts', joined + '.tsx', joined + '.js', joined + '.jsx', joined + '.json',
      joined + '/index.ts', joined + '/index.tsx', joined + '/index.js', joined + '/index.jsx'
    ];
    for (var i = 0; i < attempts.length; i++) {
      if (Object.prototype.hasOwnProperty.call(MODULES, attempts[i])) return { path: attempts[i] };
    }
    if (/\\.css$/i.test(joined)) return { cssStub: true };
    throw new Error('Cannot resolve "' + spec + '" from "' + fromFile + '"');
  }

  function runModule(filePath) {
    if (CACHE[filePath]) return CACHE[filePath].exports;
    var code = MODULES[filePath];
    if (typeof code !== 'string') throw new Error('Missing compiled module: ' + filePath);
    var module = { exports: {} };
    CACHE[filePath] = module;
    function localRequire(spec) {
      var res = resolveModule(filePath, spec);
      if (res.builtin) return window.__NEXORA_MODULES__[res.builtin];
      if (res.cssStub) return {};
      return runModule(res.path);
    }
    var fn = new Function('require', 'module', 'exports', 'React', code);
    fn(localRequire, module, module.exports, (window.__NEXORA_MODULES__ && window.__NEXORA_MODULES__.react) || window.React);
    return module.exports;
  }

  try {
    var ENTRIES = ${safeSerialize(entryScripts)};
    var COMPILE_ERRORS = ${safeSerialize(compileErrors)};
    if (COMPILE_ERRORS.length > 0) {
      COMPILE_ERRORS.forEach(function(err) { console.error(err); });
    } else {
      ENTRIES.forEach(function(entry) { runModule(entry); });
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : String(err));
  }
})();
</script>`;

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `${bridgeScript}\n</head>`);
  } else {
    html = `${bridgeScript}\n${html}`;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, () => `${moduleLoaderScript}\n</body>`);
  } else {
    html = `${html}\n${moduleLoaderScript}`;
  }

  return { html, compileErrors };
}

export function formatCodeBasic(filePath: string, content: string): string {
  if (filePath.endsWith('.json')) {
    try {
      return JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      return content;
    }
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let indent = 0;
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }

    const startsClose =
      /^[}\])]/.test(trimmed) ||
      /^<\//.test(trimmed);

    if (startsClose) {
      indent = Math.max(0, indent - 1);
    }

    out.push(`${'  '.repeat(indent)}${trimmed}`);

    const opensBlock =
      /[{[(]\s*$/.test(trimmed) ||
      (/^<[a-zA-Z][^>]*[^/]>$/.test(trimmed) && !/<\/[a-zA-Z]+>$/.test(trimmed));

    if (opensBlock && !startsClose) {
      indent += 1;
    }
  }

  return out.join('\n');
}

export async function importZipToBuilderFiles(zipFile: File): Promise<BuilderFile[]> {
  const zip = await JSZip.loadAsync(await zipFile.arrayBuffer());
  const imported: BuilderFile[] = [];
  const textExt = /\.(html|htm|css|scss|js|jsx|ts|tsx|json|md|txt|svg)$/i;

  for (const [relPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const clean = normalizeVfsPath(relPath);
    if (!clean) continue;
    if (clean.includes('node_modules/') || clean.startsWith('.git/') || clean.startsWith('.env')) continue;
    if (!textExt.test(clean)) continue;
    const text = await entry.async('string');
    imported.push({ path: clean, content: text });
    if (imported.length >= 60) break;
  }

  return imported;
}
