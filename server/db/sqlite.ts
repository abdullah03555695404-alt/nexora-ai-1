import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const defaultDataDir = process.env.VERCEL === '1'
  ? path.join('/tmp', 'nexora-data')
  : path.resolve(process.cwd(), 'data');
const dataDir = process.env.NEXORA_DATA_DIR
  ? path.resolve(process.env.NEXORA_DATA_DIR)
  : defaultDataDir;
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
} else {
  try {
    fs.chmodSync(dataDir, 0o700);
  } catch {
    // Ignore chmod error on unsupported filesystems
  }
}

export const dbPath = path.join(dataDir, 'nexora.db');
export const backupsDir = path.join(dataDir, 'backups');
export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admin_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workspace_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    meta_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    settings_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS usage_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_key TEXT NOT NULL,
    user_id TEXT,
    route TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS builder_projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    framework TEXT NOT NULL,
    description TEXT NOT NULL,
    files_json TEXT NOT NULL,
    entry_file TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS website_projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'landing',
    stack TEXT NOT NULL DEFAULT 'html-css-js',
    site_lang TEXT NOT NULL DEFAULT 'en',
    design_style TEXT NOT NULL DEFAULT 'modern-clean',
    description TEXT NOT NULL DEFAULT '',
    files_json TEXT NOT NULL,
    locked_paths_json TEXT NOT NULL DEFAULT '[]',
    manual_paths_json TEXT NOT NULL DEFAULT '[]',
    entry_file TEXT NOT NULL DEFAULT 'index.html',
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS media_generations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    prompt TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL DEFAULT '1:1',
    status TEXT NOT NULL DEFAULT 'completed',
    result_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    job_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_usage_actor_time ON usage_logs(actor_key, created_at);
  CREATE INDEX IF NOT EXISTS idx_threads_user ON threads(user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_items_user ON workspace_items(user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_builder_user ON builder_projects(user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_website_user ON website_projects(user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_media_gen_user ON media_generations(user_id, kind, created_at DESC);
`);

const mediaCols = db.prepare('PRAGMA table_info(media_generations)').all() as Array<{ name: string }>;
if (!mediaCols.some((c) => c.name === 'job_id')) {
  db.exec("ALTER TABLE media_generations ADD COLUMN job_id TEXT NOT NULL DEFAULT '';");
}
db.exec('CREATE INDEX IF NOT EXISTS idx_media_gen_job ON media_generations(user_id, provider, job_id);');

const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
if (!userCols.some((c) => c.name === 'status')) {
  db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
}
if (!userCols.some((c) => c.name === 'daily_limit_override')) {
  db.exec('ALTER TABLE users ADD COLUMN daily_limit_override INTEGER DEFAULT NULL;');
}

for (const fileTarget of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
  try {
    if (fs.existsSync(fileTarget)) fs.chmodSync(fileTarget, 0o600);
  } catch {
    // Ignore chmod error
  }
}

let cachedDbSessionSecret: string | null = null;
export function getPersistentSessionSecret(): string {
  if (cachedDbSessionSecret) return cachedDbSessionSecret;
  const row = db
    .prepare("SELECT value FROM admin_config WHERE key = 'session_secret'")
    .get() as { value: string } | undefined;
  if (row?.value) {
    cachedDbSessionSecret = row.value;
    return cachedDbSessionSecret;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(
    "INSERT OR IGNORE INTO admin_config (key, value, updated_at) VALUES ('session_secret', ?, ?)"
  ).run(generated, Date.now());
  const finalRow = db
    .prepare("SELECT value FROM admin_config WHERE key = 'session_secret'")
    .get() as { value: string } | undefined;
  cachedDbSessionSecret = finalRow?.value || generated;
  return cachedDbSessionSecret;
}

export interface DbUser {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: 'member' | 'admin';
  status?: 'active' | 'disabled';
  daily_limit_override?: number | null;
  created_at: number;
}
