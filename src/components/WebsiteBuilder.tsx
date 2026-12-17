import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode2,
  Globe,
  Laptop,
  Loader2,
  Lock,
  Paintbrush,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang } from '../types/nexora';
import {
  compileBuilderPreviewHtml,
  importZipToBuilderFiles,
  type BuilderFile,
} from '../utils/builderRuntime';
import { ConfirmModal } from './ConfirmModal';

export type WebsiteCategory = 'landing' | 'business' | 'dashboard' | 'form' | 'educational';
export type WebsiteStack = 'html-css-js' | 'react-ts';
export type WebsiteDesignStyle = 'modern-clean' | 'editorial' | 'dark-tech' | 'heritage-rtl';

export interface WebsiteProject {
  id: string;
  name: string;
  category: WebsiteCategory;
  stack: WebsiteStack;
  siteLang: Lang;
  designStyle: WebsiteDesignStyle;
  description: string;
  entryFile: string;
  files: BuilderFile[];
  lockedPaths: string[];
  manualEditedPaths: string[];
  updatedAt: number;
}

interface WebsiteBuilderProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

const STORAGE_WEBSITE_KEY = 'nexora_website_projects_v1';

interface WebsitePresetBlueprint {
  category: WebsiteCategory;
  label: string;
  siteLang: Lang;
  stack: WebsiteStack;
  designStyle: WebsiteDesignStyle;
  title: string;
  promptHint: string;
  files: BuilderFile[];
}

const WEBSITE_PRESETS: WebsitePresetBlueprint[] = [
  {
    category: 'landing',
    label: 'Landing Page',
    siteLang: 'en',
    stack: 'html-css-js',
    designStyle: 'modern-clean',
    title: 'HorizonPay Landing Page',
    promptHint: 'Create a modern SaaS product landing page with hero, pricing toggle, testimonials, and newsletter signup',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>HorizonPay — Modern Billing Landing Page</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header class="site-nav">
    <strong class="logo">HorizonPay</strong>
    <nav class="nav-links">
      <a href="#features">Features</a>
      <a href="#plans">Pricing</a>
      <a href="#contact">Contact</a>
    </nav>
  </header>

  <section class="hero">
    <h1>Automated invoicing and client portals built for modern agencies.</h1>
    <p>Accept payments globally, send clean client reminders, and track every invoice in real time.</p>
    <div class="hero-actions">
      <button id="plan-toggle" class="btn-primary">Switch to Annual Billing (Save 20%)</button>
      <span id="plan-note" class="badge-note">Monthly rates shown</span>
    </div>
  </section>

  <section id="features" class="grid-3">
    <article class="box"><h3>Smart Quotes</h3><p>Send itemized proposals that convert into approved invoices in one click.</p></article>
    <article class="box"><h3>Client Portal</h3><p>Clients view deliverables and download PDF receipts without extra passwords.</p></article>
    <article class="box"><h3>Audit Logs</h3><p>Every approval, tax line, and payout timestamp stays organized for year-end reports.</p></article>
  </section>

  <section id="plans" class="grid-2">
    <div class="box"><h3>Studio</h3><div class="amount" data-monthly="24">$24<span>/mo</span></div><p>Up to 25 active clients and automated reminders.</p></div>
    <div class="box featured"><h3>Agency</h3><div class="amount" data-monthly="69">$69<span>/mo</span></div><p>Unlimited team seats, custom domain branding, and CSV exports.</p></div>
  </section>

  <section id="contact" class="contact-card">
    <h2>Request Early Access</h2>
    <form id="lead-form" class="lead-form">
      <input type="email" id="lead-email" required placeholder="you@company.com" />
      <button type="submit" class="btn-primary">Join Waitlist</button>
    </form>
    <p id="lead-status" class="status"></p>
  </section>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; line-height: 1.6; }
.site-nav { max-width: 1060px; margin: 0 auto; padding: 18px 20px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; }
.logo { font-size: 18px; letter-spacing: -0.02em; }
.nav-links { display: flex; gap: 20px; font-size: 14px; }
.nav-links a { color: #475569; text-decoration: none; }
.hero { max-width: 780px; margin: 56px auto 40px; padding: 0 20px; text-align: center; display: grid; gap: 16px; }
.hero h1 { font-size: clamp(28px, 4.5vw, 44px); line-height: 1.15; letter-spacing: -0.03em; }
.hero p { color: #475569; font-size: 17px; }
.hero-actions { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 12px; }
.btn-primary { background: #2563eb; color: #fff; border: none; border-radius: 8px; padding: 11px 18px; font-size: 14px; font-weight: 600; cursor: pointer; }
.badge-note { font-size: 13px; color: #2563eb; font-weight: 600; }
.grid-3, .grid-2 { max-width: 1060px; margin: 0 auto 36px; padding: 0 20px; display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 18px; }
.box { border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; background: #f8fafc; }
.featured { border-color: #2563eb; background: #eff6ff; }
.amount { font-size: 32px; font-weight: 800; margin: 8px 0; }
.amount span { font-size: 14px; color: #64748b; font-weight: 500; }
.contact-card { max-width: 560px; margin: 0 auto 56px; padding: 24px 20px; text-align: center; display: grid; gap: 12px; }
.lead-form { display: flex; flex-wrap: wrap; gap: 8px; }
.lead-form input { flex: 1; min-width: 200px; padding: 11px 14px; border: 1px solid #cbd5e1; border-radius: 8px; }
.status { font-size: 13px; color: #059669; font-weight: 600; min-height: 20px; }`,
      },
      {
        path: 'app.js',
        content: `let annual = false;
const toggleBtn = document.getElementById('plan-toggle');
const noteEl = document.getElementById('plan-note');
toggleBtn?.addEventListener('click', () => {
  annual = !annual;
  document.querySelectorAll('.amount').forEach((el) => {
    const monthly = Number(el.getAttribute('data-monthly') || '0');
    const next = annual ? Math.round(monthly * 0.8) : monthly;
    el.innerHTML = '$' + next + '<span>/mo</span>';
  });
  if (noteEl) noteEl.textContent = annual ? 'Annual billing active (20% off)' : 'Monthly rates shown';
});

const leadForm = document.getElementById('lead-form');
const leadStatus = document.getElementById('lead-status');
leadForm?.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const email = document.getElementById('lead-email')?.value || '';
  if (leadStatus) leadStatus.textContent = 'Added ' + email + ' to waitlist preview.';
});`,
      },
    ],
  },
  {
    category: 'business',
    label: 'Business Site (Urdu RTL)',
    siteLang: 'ur',
    stack: 'html-css-js',
    designStyle: 'heritage-rtl',
    title: 'نور ٹریول اینڈ کنسلٹنسی ویب سائٹ',
    promptHint: 'اردو میں ایک پیشہ ورانہ بزنس ویب سائٹ بنائیں جس میں خدمات، قیمت کا حساب اور رابطہ فارم شامل ہو',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="ur" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>نور بزنس سلوشنز</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header class="topbar">
    <strong>نور بزنس سلوشنز</strong>
    <span>جدید ویب، ای کامرس اور کاروباری مشاورت</span>
  </header>
  <main class="wrap">
    <section class="card hero">
      <h1>اپنے کاروبار کو جدید ڈیجیٹل پہچان دیں</h1>
      <p>پیشہ ورانہ ویب سائٹ، آن لائن آرڈر سسٹم اور کسٹمر سپورٹ کے ساتھ اپنے کاروبار کو تیزی سے بڑھائیں۔</p>
    </section>
    <section class="card">
      <h2>سروس پیکج کا فوری تخمینہ</h2>
      <div class="opts">
        <label><input type="checkbox" id="opt-store" /> آن لائن اسٹور شامل کریں (+18,000 روپے)</label>
        <label><input type="checkbox" id="opt-seo" checked /> مکمل اردو و انگریزی SEO (+8,000 روپے)</label>
      </div>
      <div class="quote-box">تخمینی قیمت: <strong id="quote-total">33,000 روپے</strong></div>
    </section>
  </main>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { margin: 0; font-family: system-ui, "Noto Nastaliq Urdu", sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.8; }
.topbar { background: #0f172a; color: #fff; padding: 16px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.wrap { max-width: 820px; margin: 28px auto; padding: 0 16px; display: grid; gap: 20px; }
.card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; display: grid; gap: 12px; }
.opts { display: grid; gap: 10px; font-size: 15px; }
.quote-box { padding: 14px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; font-size: 17px; }`,
      },
      {
        path: 'app.js',
        content: `const storeEl = document.getElementById('opt-store');
const seoEl = document.getElementById('opt-seo');
const totalEl = document.getElementById('quote-total');
function calc() {
  const total = 25000 + (storeEl?.checked ? 18000 : 0) + (seoEl?.checked ? 8000 : 0);
  if (totalEl) totalEl.textContent = total.toLocaleString() + ' روپے';
}
storeEl?.addEventListener('change', calc);
seoEl?.addEventListener('change', calc);
calc();`,
      },
    ],
  },
  {
    category: 'dashboard',
    label: 'Web Dashboard (React)',
    siteLang: 'en',
    stack: 'react-ts',
    designStyle: 'modern-clean',
    title: 'OpsBoard Analytics Website',
    promptHint: 'Create a responsive React web dashboard with KPI summary cards, filterable orders table, and status controls',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OpsBoard — Web Dashboard</title>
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
body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; padding: 20px; }
.shell { max-width: 960px; margin: 0 auto; display: grid; gap: 16px; }
.top { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; }
.btn { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 13px; }
.btn.active { background: #2563eb; color: #fff; border-color: #2563eb; }
table { width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 8px; }
th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e2e8f0; }`,
      },
      {
        path: 'src/App.tsx',
        content: `import React, { useState } from 'react';

interface Order { id: string; client: string; status: 'Paid' | 'Pending'; amount: number; }

export const App: React.FC = () => {
  const [filter, setFilter] = useState<'All' | 'Paid' | 'Pending'>('All');
  const [orders] = useState<Order[]>([
    { id: 'INV-101', client: 'Al-Noor Trading', status: 'Paid', amount: 1250 },
    { id: 'INV-102', client: 'Crescent Tech', status: 'Pending', amount: 890 },
    { id: 'INV-103', client: 'Zainab Studio', status: 'Paid', amount: 640 },
  ]);
  const visible = filter === 'All' ? orders : orders.filter((o) => o.status === filter);
  return (
    <div className="shell">
      <header className="top">
        <strong>OpsBoard Portal</strong>
        <div style={{ display: 'flex', gap: 8 }}>
          {(['All', 'Paid', 'Pending'] as const).map((f) => (
            <button key={f} className={\`btn \${filter === f ? 'active' : ''}\`} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
      </header>
      <div className="kpis">
        <div className="card"><small>Invoices</small><div style={{ fontSize: 24, fontWeight: 700 }}>{visible.length}</div></div>
        <div className="card"><small>Total Value</small><div style={{ fontSize: 24, fontWeight: 700 }}>\${visible.reduce((s, o) => s + o.amount, 0).toLocaleString()}</div></div>
      </div>
      <div className="card">
        <table>
          <thead><tr><th>ID</th><th>Client</th><th>Status</th><th>Amount</th></tr></thead>
          <tbody>
            {visible.map((o) => <tr key={o.id}><td>{o.id}</td><td>{o.client}</td><td>{o.status}</td><td>\${o.amount}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
};`,
      },
      {
        path: 'src/main.tsx',
        content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);`,
      },
    ],
  },
  {
    category: 'form',
    label: 'Booking / Intake Form',
    siteLang: 'en',
    stack: 'html-css-js',
    designStyle: 'editorial',
    title: 'Client Intake & Consultation Form',
    promptHint: 'Build a clean responsive client consultation booking form with live validation and summary confirmation',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Consultation Intake Portal</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <main class="card">
    <h1>Project Intake &amp; Booking</h1>
    <p>Complete your project details to generate a scoped proposal.</p>
    <form id="intake-form" class="grid">
      <label>Full Name <input id="name" required placeholder="Sara Ahmed" /></label>
      <label>Service Type <select id="service"><option>Business Website</option><option>Web Application</option><option>UI Redesign</option></select></label>
      <label>Target Launch Timeline <select id="timeline"><option>2 Weeks</option><option>1 Month</option><option>Flexible</option></select></label>
      <label>Brief Notes <textarea id="notes" rows="3" placeholder="Describe pages, goals, or languages..."></textarea></label>
      <button type="submit">Submit Request</button>
    </form>
    <div id="result" class="confirm" hidden></div>
  </main>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { font-family: system-ui, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px; }
.card { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; display: grid; gap: 14px; }
.grid { display: grid; gap: 12px; }
label { display: grid; gap: 4px; font-size: 13px; font-weight: 600; }
input, select, textarea { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; font-weight: 400; }
button { padding: 12px; border: none; border-radius: 8px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
.confirm { padding: 12px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 8px; font-size: 13px; }`,
      },
      {
        path: 'app.js',
        content: `document.getElementById('intake-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = document.getElementById('name')?.value || 'Client';
  const service = document.getElementById('service')?.value || '';
  const timeline = document.getElementById('timeline')?.value || '';
  const box = document.getElementById('result');
  if (box) {
    box.hidden = false;
    box.textContent = 'Confirmed inquiry for ' + name + ' (' + service + ', timeline: ' + timeline + ').';
  }
});`,
      },
    ],
  },
  {
    category: 'educational',
    label: 'Educational Website',
    siteLang: 'en',
    stack: 'html-css-js',
    designStyle: 'modern-clean',
    title: 'ScholarAcademy Course Portal',
    promptHint: 'Create an educational academy website with course track filters, syllabus accordion, and interactive knowledge check',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ScholarAcademy — Learning Portal</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header class="head"><strong>ScholarAcademy</strong><span>Interactive Curriculum Portal</span></header>
  <main class="wrap">
    <div class="filters">
      <button class="chip active" data-track="all">All Courses</button>
      <button class="chip" data-track="web">Web Development</button>
      <button class="chip" data-track="data">Data &amp; AI</button>
    </div>
    <div class="cards" id="course-list">
      <article class="card" data-track="web"><h3>Responsive HTML &amp; CSS Mastery</h3><p>6 modules · Semantic layout, Flexbox, Grid &amp; RTL typography.</p></article>
      <article class="card" data-track="web"><h3>TypeScript &amp; React Foundations</h3><p>8 modules · Strong types, components, and state architecture.</p></article>
      <article class="card" data-track="data"><h3>Applied Python &amp; Analytics</h3><p>7 modules · Clean datasets, charts, and automated reporting.</p></article>
    </div>
  </main>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: `body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
.head { background: #1e293b; color: #fff; padding: 16px 24px; display: flex; justify-content: space-between; align-items: center; }
.wrap { max-width: 900px; margin: 28px auto; padding: 0 16px; display: grid; gap: 18px; }
.filters { display: flex; gap: 8px; flex-wrap: wrap; }
.chip { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-weight: 600; }
.chip.active { background: #2563eb; color: #fff; border-color: #2563eb; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }
.card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; }`,
      },
      {
        path: 'app.js',
        content: `document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const track = btn.getAttribute('data-track');
    document.querySelectorAll('#course-list .card').forEach((card) => {
      card.style.display = track === 'all' || card.getAttribute('data-track') === track ? 'block' : 'none';
    });
  });
});`,
      },
    ],
  },
];

function makeProjectFromPreset(preset: WebsitePresetBlueprint): WebsiteProject {
  return {
    id: crypto.randomUUID(),
    name: preset.title,
    category: preset.category,
    stack: preset.stack,
    siteLang: preset.siteLang,
    designStyle: preset.designStyle,
    description: preset.promptHint,
    entryFile: 'index.html',
    files: preset.files.map((f) => ({ ...f })),
    lockedPaths: [],
    manualEditedPaths: [],
    updatedAt: Date.now(),
  };
}

export const WebsiteBuilder: React.FC<WebsiteBuilderProps> = ({
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  const [websites, setWebsites] = useState<WebsiteProject[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_WEBSITE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const valid = Array.isArray(parsed)
        ? parsed.filter(
            (w): w is WebsiteProject =>
              Boolean(w) && typeof w.id === 'string' && Array.isArray(w.files) && w.files.length > 0
          )
        : [];
      return valid.length > 0 ? valid : [makeProjectFromPreset(WEBSITE_PRESETS[0])];
    } catch {
      return [makeProjectFromPreset(WEBSITE_PRESETS[0])];
    }
  });

  const [activeId, setActiveId] = useState<string>(() => websites[0]?.id || '');
  const activeSite = useMemo(
    () => websites.find((w) => w.id === activeId) || websites[0],
    [websites, activeId]
  );

  const [activeFilePath, setActiveFilePath] = useState<string>(
    () => activeSite.files[0]?.path || 'index.html'
  );
  const [sitePrompt, setSitePrompt] = useState('');
  const [preserveManualEdits, setPreserveManualEdits] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNotes, setAiNotes] = useState<{
    summary: string;
    designNotes: string;
    checklist: string[];
    skippedLocked: string[];
  } | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<BuilderFile[] | null>(null);

  const [viewportMode, setViewportMode] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [viewMode, setViewMode] = useState<'split' | 'preview' | 'code'>('split');
  const [reactBundleScript, setReactBundleScript] = useState('');
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [newFileName, setNewFileName] = useState('');
  const [showNewFileRow, setShowNewFileRow] = useState(false);
  const [renamingSite, setRenamingSite] = useState(false);
  const [siteNameDraft, setSiteNameDraft] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_WEBSITE_KEY, JSON.stringify(websites.slice(0, 25)));
    } catch {
      // Ignore quota errors
    }
  }, [websites]);

  useEffect(() => {
    const onRestore = () => {
      try {
        const raw = localStorage.getItem(STORAGE_WEBSITE_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        const valid = Array.isArray(parsed)
          ? parsed.filter(
              (w): w is WebsiteProject =>
                Boolean(w) && typeof w.id === 'string' && Array.isArray(w.files) && w.files.length > 0
            )
          : [];
        if (valid.length > 0) {
          setWebsites(valid);
          setActiveId(valid[0].id);
        }
      } catch {
        // Ignore malformed backup payload
      }
    };
    window.addEventListener('nexora-backup-restored', onRestore);
    return () => window.removeEventListener('nexora-backup-restored', onRestore);
  }, []);

  useEffect(() => {
    fetch('/api/builder/vendor/react-runtime.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt) setReactBundleScript(txt);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!authToken) return;
    fetch('/api/website/projects', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ projects?: WebsiteProject[] }>) : null))
      .then((data) => {
        if (!data?.projects?.length) return;
        setWebsites((prev) => {
          const map = new Map<string, WebsiteProject>();
          for (const p of prev) map.set(p.id, p);
          for (const c of data.projects!) {
            const existing = map.get(c.id);
            if (!existing || c.updatedAt >= existing.updatedAt) map.set(c.id, c);
          }
          return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        });
      })
      .catch(() => {});
  }, [authToken]);

  useEffect(() => {
    const paths = activeSite.files.map((f) => f.path);
    if (!paths.includes(activeFilePath)) {
      setActiveFilePath(paths[0] || '');
    }
  }, [activeSite, activeFilePath]);

  const updateActiveSite = (updater: (site: WebsiteProject) => WebsiteProject) => {
    setWebsites((prev) =>
      prev.map((w) => (w.id === activeSite.id ? { ...updater(w), updatedAt: Date.now() } : w))
    );
  };

  const activeFile = useMemo(
    () => activeSite.files.find((f) => f.path === activeFilePath) || activeSite.files[0] || null,
    [activeSite.files, activeFilePath]
  );

  const needsReact =
    activeSite.stack === 'react-ts' || activeSite.files.some((f) => /\.(tsx|jsx)$/i.test(f.path));

  const previewResult = useMemo(() => {
    if (needsReact && !reactBundleScript) {
      return { html: '', compileErrors: [] as string[] };
    }
    return compileBuilderPreviewHtml({
      files: activeSite.files,
      entryFile: activeSite.entryFile,
      runId: `${activeSite.id}-${activeSite.updatedAt}`,
      reactBundleScript,
    });
  }, [activeSite, needsReact, reactBundleScript]);

  const handleManualFileEdit = (content: string) => {
    if (!activeFile) return;
    updateActiveSite((s) => {
      const manual = s.manualEditedPaths.includes(activeFile.path)
        ? s.manualEditedPaths
        : [...s.manualEditedPaths, activeFile.path];
      return {
        ...s,
        manualEditedPaths: manual,
        files: s.files.map((f) => (f.path === activeFile.path ? { ...f, content } : f)),
      };
    });
  };

  const toggleLockFile = (filePath: string) => {
    updateActiveSite((s) => {
      const exists = s.lockedPaths.includes(filePath);
      return {
        ...s,
        lockedPaths: exists
          ? s.lockedPaths.filter((p) => p !== filePath)
          : [...s.lockedPaths, filePath],
      };
    });
  };

  const runWebsiteAi = async (
    mode: 'generate-site' | 'visual-improve' | 'modify-site' | 'translate-rtl',
    overridePrompt?: string
  ) => {
    const promptToSend = (overridePrompt ?? sitePrompt).trim();
    if (!promptToSend) {
      setErrorMsg('Enter an Urdu, Arabic, or English website description or visual request.');
      return;
    }
    setAiLoading(true);
    setErrorMsg('');
    setStatusMsg('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/website/ai', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode,
          prompt: promptToSend,
          category: activeSite.category,
          stack: activeSite.stack,
          siteLang: activeSite.siteLang,
          designStyle: activeSite.designStyle,
          preserveManualEdits,
          manualEditedPaths: activeSite.manualEditedPaths,
          lockedPaths: activeSite.lockedPaths,
          files: activeSite.files,
          uiLang: lang,
        }),
      });
      const data = (await resp.json()) as {
        summary?: string;
        designNotes?: string;
        deploymentChecklist?: string[];
        filesToUpsert?: BuilderFile[];
        filesToDelete?: string[];
        skippedLocked?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      const upserts = data.filesToUpsert || [];
      const deletes = new Set(data.filesToDelete || []);
      if (upserts.length > 0 || deletes.size > 0) {
        setUndoSnapshot(activeSite.files.map((f) => ({ ...f })));
        updateActiveSite((s) => {
          const map = new Map<string, string>();
          for (const f of s.files) {
            if (!deletes.has(f.path)) map.set(f.path, f.content);
          }
          for (const u of upserts) {
            if (!s.lockedPaths.includes(u.path)) {
              map.set(u.path, u.content);
            }
          }
          const nextFiles = Array.from(map.entries()).map(([p, content]) => ({ path: p, content }));
          return { ...s, files: nextFiles.length > 0 ? nextFiles : s.files };
        });
        if (upserts[0]) setActiveFilePath(upserts[0].path);
      }

      setAiNotes({
        summary: data.summary || 'Website updated.',
        designNotes: data.designNotes || '',
        checklist: data.deploymentChecklist || [],
        skippedLocked: data.skippedLocked || [],
      });
      setStatusMsg(data.summary || 'Website updated.');
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Website AI generation failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveWebsite = async () => {
    setErrorMsg('');
    const current = { ...activeSite, updatedAt: Date.now() };
    updateActiveSite(() => current);

    if (authToken) {
      try {
        const resp = await fetch('/api/website/projects', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(current),
        });
        if (!resp.ok) throw new Error('Cloud save failed.');
        setStatusMsg(`Saved website "${current.name}" to SQLite Cloud & browser.`);
        return;
      } catch {
        setErrorMsg('Cloud sync failed; saved locally.');
        return;
      }
    }

    onSaveOutput(
      `Website — ${current.name}`,
      current.files.map((f) => `<!-- ${f.path} -->\n${f.content}`).join('\n\n'),
      'website'
    );
    setStatusMsg(`Saved website "${current.name}" locally & backed up to File Manager.`);
  };

  const handleExportWebsiteZip = async () => {
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/website/export-zip', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: activeSite.name,
          category: activeSite.category,
          stack: activeSite.stack,
          siteLang: activeSite.siteLang,
          entryFile: activeSite.entryFile,
          files: activeSite.files,
        }),
      });
      if (!resp.ok) {
        const d = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Website ZIP export failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeSite.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'nexora-site'}-website.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Downloaded website ZIP with DEPLOYMENT_GUIDE.md.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP export failed.');
    }
  };

  const handleImportWebsiteZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      const imported = await importZipToBuilderFiles(file);
      if (imported.length === 0) {
        throw new Error('No supported HTML/CSS/JS/TSX website files found in ZIP.');
      }
      const isReact = imported.some((f) => f.path.endsWith('.tsx') || f.path.endsWith('.jsx'));
      const newSite: WebsiteProject = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.zip$/i, ''),
        category: 'business',
        stack: isReact ? 'react-ts' : 'html-css-js',
        siteLang: lang,
        designStyle: 'modern-clean',
        description: `Imported from ${file.name}`,
        entryFile: imported.find((f) => f.path.endsWith('index.html'))?.path || imported[0].path,
        files: imported,
        lockedPaths: [],
        manualEditedPaths: [],
        updatedAt: Date.now(),
      };
      setWebsites((prev) => [newSite, ...prev]);
      setActiveId(newSite.id);
      setStatusMsg(`Imported ${imported.length} website files.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import website ZIP.');
    }
  };

  const handleAddWebsiteFile = () => {
    const clean = newFileName.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\./g, '');
    if (!clean) return;
    if (activeSite.files.some((f) => f.path === clean)) {
      setErrorMsg(`File "${clean}" already exists.`);
      return;
    }
    const content = clean.endsWith('.html')
      ? `<!doctype html>\n<html lang="${activeSite.siteLang}" dir="${activeSite.siteLang === 'en' ? 'ltr' : 'rtl'}">\n<head><meta charset="UTF-8" /><title>New Page</title><link rel="stylesheet" href="./styles.css" /></head>\n<body><h1>New Page</h1></body>\n</html>`
      : clean.endsWith('.css')
        ? `/* Additional styles for ${clean} */\n`
        : `// ${clean}\n`;
    updateActiveSite((s) => ({
      ...s,
      manualEditedPaths: [...s.manualEditedPaths, clean],
      files: [...s.files, { path: clean, content }],
    }));
    setActiveFilePath(clean);
    setNewFileName('');
    setShowNewFileRow(false);
  };

  const handleDuplicateWebsite = () => {
    const copy: WebsiteProject = {
      ...activeSite,
      id: crypto.randomUUID(),
      name: `${activeSite.name} (Copy)`,
      files: activeSite.files.map((f) => ({ ...f })),
      lockedPaths: [...activeSite.lockedPaths],
      manualEditedPaths: [...activeSite.manualEditedPaths],
      updatedAt: Date.now(),
    };
    setWebsites((prev) => [copy, ...prev]);
    setActiveId(copy.id);
    setStatusMsg(`Duplicated website as "${copy.name}".`);
  };

  const performDeleteWebsite = async () => {
    if (websites.length <= 1) {
      const fresh = makeProjectFromPreset(WEBSITE_PRESETS[0]);
      setWebsites([fresh]);
      setActiveId(fresh.id);
      setActiveFilePath(fresh.entryFile);
      setStatusMsg('Reset website workspace to a clean starter site.');
      return;
    }
    const idToDelete = activeSite.id;
    const deletedName = activeSite.name;
    setWebsites((prev) => {
      const rest = prev.filter((w) => w.id !== idToDelete);
      if (rest[0]) {
        setActiveId(rest[0].id);
        setActiveFilePath(rest[0].entryFile);
      }
      return rest;
    });
    if (authToken) {
      await fetch(`/api/website/projects/${encodeURIComponent(idToDelete)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setStatusMsg(`Deleted website "${deletedName}".`);
  };

  const requestDeleteWebsite = () => {
    setPendingConfirm({
      title: `${t.common.delete}: ${activeSite.name}`,
      message:
        websites.length <= 1
          ? `Reset "${activeSite.name}" to a clean starter website?`
          : `${t.common.confirmDelete} ("${activeSite.name}")`,
      destructive: true,
      action: () => {
        void performDeleteWebsite();
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Website Builder Top Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Globe className="w-5 h-5 text-blue-600 shrink-0" />
            {renamingSite ? (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={siteNameDraft}
                  onChange={(e) => setSiteNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && siteNameDraft.trim()) {
                      updateActiveSite((s) => ({ ...s, name: siteNameDraft.trim() }));
                      setRenamingSite(false);
                    } else if (e.key === 'Escape') {
                      setRenamingSite(false);
                    }
                  }}
                  className="min-h-[38px] px-2.5 text-xs rounded-lg border border-blue-500 bg-white dark:bg-slate-800"
                  placeholder="Website name"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (siteNameDraft.trim()) {
                      updateActiveSite((s) => ({ ...s, name: siteNameDraft.trim() }));
                    }
                    setRenamingSite(false);
                  }}
                  className="min-h-[38px] px-2.5 rounded-lg bg-blue-600 text-white text-xs font-medium"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <select
                  aria-label="Active Website Project"
                  value={activeSite.id}
                  onChange={(e) => setActiveId(e.target.value)}
                  className="min-h-[38px] max-w-[240px] px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 truncate"
                >
                  {websites.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.category})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title={t.common.rename}
                  aria-label={t.common.rename}
                  onClick={() => {
                    setSiteNameDraft(activeSite.name);
                    setRenamingSite(true);
                  }}
                  className="min-h-[38px] min-w-[38px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              title={t.common.duplicate}
              onClick={handleDuplicateWebsite}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{t.common.duplicate}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveWebsite()}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Site</span>
            </button>

            <label className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Import ZIP</span>
              <input type="file" accept=".zip" onChange={(e) => void handleImportWebsiteZip(e)} className="hidden" />
            </label>

            <button
              type="button"
              onClick={() => void handleExportWebsiteZip()}
              className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Website ZIP</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDeployModal(true)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Rocket className="w-3.5 h-3.5 text-blue-600" />
              <span>Prepare Deployment</span>
            </button>

            <button
              type="button"
              title={t.common.delete}
              aria-label={t.common.delete}
              onClick={requestDeleteWebsite}
              className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
            {([
              { id: 'split', label: 'Split' },
              { id: 'preview', label: 'Preview' },
              { id: 'code', label: 'Files & Code' },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`min-h-[32px] px-2.5 rounded-md font-medium ${
                  viewMode === m.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Website Type Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-xs">
          <span className="text-slate-500 font-medium">Website Starters:</span>
          {WEBSITE_PRESETS.map((preset) => (
            <button
              key={preset.category}
              type="button"
              onClick={() => {
                const proj = makeProjectFromPreset(preset);
                setWebsites((prev) => [proj, ...prev]);
                setActiveId(proj.id);
                setActiveFilePath(proj.entryFile);
                setSitePrompt(preset.promptHint);
                setStatusMsg(`Loaded "${preset.label}" starter website.`);
              }}
              className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-slate-700 dark:text-slate-300 font-medium"
            >
              + {preset.label}
            </button>
          ))}
        </div>

        {/* Prompt-First Urdu/English Website Designer Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="lg:col-span-8 space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <select
                aria-label="Website Category"
                value={activeSite.category}
                onChange={(e) =>
                  updateActiveSite((s) => ({ ...s, category: e.target.value as WebsiteCategory }))
                }
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="landing">Landing Page</option>
                <option value="business">Business Website</option>
                <option value="dashboard">Web Dashboard</option>
                <option value="form">Contact / Intake Form</option>
                <option value="educational">Educational Site</option>
              </select>

              <select
                aria-label="Website Stack"
                value={activeSite.stack}
                onChange={(e) =>
                  updateActiveSite((s) => ({ ...s, stack: e.target.value as WebsiteStack }))
                }
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="html-css-js">HTML / CSS / JS</option>
                <option value="react-ts">React Website</option>
              </select>

              <select
                aria-label="Website Output Language"
                value={activeSite.siteLang}
                onChange={(e) =>
                  updateActiveSite((s) => ({ ...s, siteLang: e.target.value as Lang }))
                }
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="en">English (LTR)</option>
                <option value="ur">Urdu (اردو RTL)</option>
                <option value="ar">Arabic (العربية RTL)</option>
              </select>

              <select
                aria-label="Visual Style"
                value={activeSite.designStyle}
                onChange={(e) =>
                  updateActiveSite((s) => ({
                    ...s,
                    designStyle: e.target.value as WebsiteDesignStyle,
                  }))
                }
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="modern-clean">Modern Clean</option>
                <option value="editorial">Editorial Classic</option>
                <option value="dark-tech">Dark Tech</option>
                <option value="heritage-rtl">Heritage RTL</option>
              </select>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={sitePrompt}
                onChange={(e) => setSitePrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runWebsiteAi('generate-site');
                }}
                placeholder="Describe your website in English or Urdu (e.g. لاہور ریسٹورنٹ کی خوبصورت اردو ویب سائٹ بنائیں مع مینو اور بکنگ فارم)..."
                className="flex-1 min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void runWebsiteAi('generate-site')}
                className="min-h-[42px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>Generate / Redesign</span>
              </button>
            </div>
          </div>

          {/* Visual Polish & Manual Edit Preservation Guard */}
          <div className="lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={preserveManualEdits}
                  onChange={(e) => setPreserveManualEdits(e.target.checked)}
                />
                <span>Preserve Manual User Changes</span>
              </label>
              {undoSnapshot && (
                <button
                  type="button"
                  onClick={() => {
                    updateActiveSite((s) => ({ ...s, files: undoSnapshot }));
                    setUndoSnapshot(null);
                    setStatusMsg('Restored previous website files.');
                  }}
                  className="text-blue-600 hover:underline inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Undo AI</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() =>
                  void runWebsiteAi(
                    'visual-improve',
                    'Visually upgrade spacing, typography, color contrast, hover states, and mobile responsiveness while keeping user copy.'
                  )
                }
                className="min-h-[36px] px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500 inline-flex items-center gap-1"
              >
                <Paintbrush className="w-3 h-3 text-blue-600" />
                <span>Visual Polish</span>
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() =>
                  void runWebsiteAi(
                    'modify-site',
                    'Add an interactive mobile navigation drawer and clean form validation feedback.'
                  )
                }
                className="min-h-[36px] px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500"
              >
                + Mobile Menu &amp; Forms
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => {
                  updateActiveSite((s) => ({ ...s, siteLang: 'ur' }));
                  void runWebsiteAi(
                    'translate-rtl',
                    'Localize visible headings, buttons, and paragraphs cleanly into natural Urdu (اردو) with dir="rtl".'
                  );
                }}
                className="min-h-[36px] px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500"
              >
                Urdu RTL Version
              </button>
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {aiNotes && (
        <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs space-y-1">
          <p className="font-semibold text-blue-900 dark:text-blue-200">{aiNotes.summary}</p>
          {aiNotes.designNotes && (
            <p className="text-blue-800 dark:text-blue-300">{aiNotes.designNotes}</p>
          )}
          {aiNotes.skippedLocked.length > 0 && (
            <p className="text-amber-700 dark:text-amber-300">
              Locked files preserved untouched: {aiNotes.skippedLocked.join(', ')}
            </p>
          )}
        </div>
      )}

      {/* Main Website Preview + File Editor Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[580px]">
        {/* Left/Code Panel */}
        {viewMode !== 'preview' && (
          <section
            className={`${
              viewMode === 'code' ? 'lg:col-span-12' : 'lg:col-span-5'
            } flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
          >
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {activeSite.files.map((f) => {
                  const locked = activeSite.lockedPaths.includes(f.path);
                  const manual = activeSite.manualEditedPaths.includes(f.path);
                  return (
                    <div
                      key={f.path}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border shrink-0 font-mono ${
                        activeFile?.path === f.path
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <button type="button" onClick={() => setActiveFilePath(f.path)}>
                        {f.path}
                      </button>
                      {manual && (
                        <span title="Manually edited" className="text-[10px] text-amber-600 dark:text-amber-400">
                          •
                        </span>
                      )}
                      <button
                        type="button"
                        title={locked ? 'Unlock from AI edits' : 'Lock file from AI overwrite'}
                        onClick={() => toggleLockFile(f.path)}
                        className="text-slate-400 hover:text-blue-600"
                      >
                        {locked ? <Lock className="w-3 h-3 text-amber-500" /> : <Unlock className="w-3 h-3" />}
                      </button>
                      {activeSite.files.length > 1 && (
                        <button
                          type="button"
                          title={`Delete ${f.path}`}
                          aria-label={`Delete ${f.path}`}
                          onClick={() =>
                            setPendingConfirm({
                              title: `${t.common.delete}: ${f.path}`,
                              message: `${t.common.confirmDelete} ("${f.path}")`,
                              destructive: true,
                              action: () =>
                                updateActiveSite((s) => ({
                                  ...s,
                                  files: s.files.filter((x) => x.path !== f.path),
                                })),
                            })
                          }
                          className="min-h-[28px] min-w-[28px] flex items-center justify-center text-slate-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowNewFileRow((v) => !v)}
                className="min-h-[36px] px-2.5 rounded border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>File</span>
              </button>
            </div>

            {showNewFileRow && (
              <div className="p-2 border-b border-slate-200 dark:border-slate-800 flex gap-2 bg-slate-50 dark:bg-slate-950">
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="about.html or src/Banner.tsx"
                  className="flex-1 min-h-[32px] px-2 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={handleAddWebsiteFile}
                  className="px-3 rounded bg-blue-600 text-white text-xs font-medium"
                >
                  Create
                </button>
              </div>
            )}

            <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-mono flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5" />
                {activeFile?.path}
              </span>
              <span>
                {activeSite.lockedPaths.includes(activeFile?.path || '')
                  ? 'Locked from AI'
                  : activeSite.manualEditedPaths.includes(activeFile?.path || '')
                    ? 'Manual edits tracked'
                    : 'AI managed'}
              </span>
            </div>

            <div dir="ltr" className="flex-1 bg-slate-950 flex min-h-[460px]">
              <textarea
                aria-label="Website source file editor"
                spellCheck={false}
                wrap="off"
                value={activeFile?.content || ''}
                onChange={(e) => handleManualFileEdit(e.target.value)}
                className="w-full h-full bg-slate-950 text-slate-100 p-3 font-mono text-[12.5px] leading-[20px] resize-none focus:outline-none overflow-auto"
              />
            </div>
          </section>
        )}

        {/* Right Live Website Preview */}
        {viewMode !== 'code' && (
          <section
            className={`${
              viewMode === 'preview' ? 'lg:col-span-12' : 'lg:col-span-7'
            } flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
          >
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                <Eye className="w-4 h-4 text-blue-600" />
                <span>Live Website Preview (Local Isolated Sandbox — Not Published Live)</span>
              </div>
              <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                {[
                  { id: 'desktop' as const, icon: Laptop },
                  { id: 'tablet' as const, icon: Tablet },
                  { id: 'mobile' as const, icon: Smartphone },
                ].map(({ id, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={`Website ${id} preview`}
                    onClick={() => setViewportMode(id)}
                    className={`min-h-[30px] px-2 ${
                      viewportMode === id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            </div>

            {previewResult.compileErrors.length > 0 && (
              <div className="p-2.5 bg-red-950 text-red-300 font-mono text-xs space-y-1">
                {previewResult.compileErrors.map((err, idx) => (
                  <div key={idx}>{err}</div>
                ))}
              </div>
            )}

            <div className="flex-1 bg-slate-100 dark:bg-slate-950 p-3 flex justify-center overflow-auto min-h-[480px]">
              {needsReact && !reactBundleScript ? (
                <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading React website preview runtime...</span>
                </div>
              ) : (
                <iframe
                  ref={iframeRef}
                  title={`${activeSite.name} Website Live Preview`}
                  sandbox="allow-scripts"
                  srcDoc={previewResult.html}
                  style={{
                    width:
                      viewportMode === 'mobile'
                        ? '375px'
                        : viewportMode === 'tablet'
                          ? '768px'
                          : '100%',
                  }}
                  className="h-full min-h-[480px] bg-white rounded-lg border border-slate-300 dark:border-slate-700 shadow-sm transition-all"
                />
              )}
            </div>
          </section>
        )}
      </div>

      {/* Honest Deployment Preparation Modal */}
      {showDeployModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Website Deployment Preparation — {activeSite.name}
              </h3>
              <Code2 className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p>
                <strong>Publishing Status:</strong> This website is currently compiled and previewed in your local NEXORA browser sandbox. It is <strong>not live on a public domain</strong> yet.
              </p>
              <ol className="list-decimal ps-5 space-y-1.5">
                <li>Click <strong>Download Website ZIP</strong> below to package all {activeSite.files.length} files alongside a customized <span className="font-mono">DEPLOYMENT_GUIDE.md</span>.</li>
                <li>
                  {activeSite.stack === 'react-ts'
                    ? 'Run npm install + vite build locally to generate dist/, then publish dist/ to Vercel, Netlify, or Cloudflare Pages.'
                    : 'Upload the unzipped folder directly to Netlify Drop, Cloudflare Pages, Vercel, or GitHub Pages.'}
                </li>
                <li>Check responsive layout in Mobile (375px) &amp; Desktop previews and connect any lead/booking forms to your live backend before launch.</li>
              </ol>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleExportWebsiteZip()}
                className="flex-1 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Download Website ZIP</span>
              </button>
              <button
                type="button"
                onClick={() => setShowDeployModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || t.common.confirm}
        message={pendingConfirm?.message || t.common.confirmDelete}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        destructive={pendingConfirm?.destructive ?? true}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const run = pendingConfirm?.action;
          setPendingConfirm(null);
          run?.();
        }}
      />
    </div>
  );
};
