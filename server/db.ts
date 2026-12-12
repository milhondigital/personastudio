import Database from "better-sqlite3";
import path from "node:path";
import { env } from "./env";

export const db = new Database(path.join(env.dataDir, "app.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Chave Higgsfield do aluno, criptografada (AES-256-GCM).
CREATE TABLE IF NOT EXISTS hf_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unchecked',   -- ok | invalid | no_funds | unchecked | error
  last_error TEXT,
  checked_at INTEGER
);

CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  favorite INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS character_images (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  file TEXT NOT NULL,            -- caminho relativo dentro de data/
  position INTEGER NOT NULL DEFAULT 0
);

-- Toda chamada ao Higgsfield vira um job: opções de personagem (imagem) ou vídeo.
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                    -- character_option | video
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',-- pending | queued | running | completed | failed | nsfw | canceled
  batch_id TEXT,                         -- agrupa as opções de um mesmo personagem
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  character_name TEXT,
  input_video TEXT,                      -- caminho relativo em data/
  input_seconds REAL,
  prompt TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',     -- JSON (resolução, seed, etc.)
  request_id TEXT,
  idempotency_key TEXT NOT NULL,
  est_usd REAL,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_poll_at INTEGER NOT NULL DEFAULT 0,
  poll_delay INTEGER NOT NULL DEFAULT 2000,
  result_file TEXT,                      -- resultado salvo em data/
  favorite INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, kind, status);
CREATE INDEX IF NOT EXISTS jobs_work ON jobs(status, next_poll_at);
`);

// Migrações simples: colunas novas em bancos já existentes.
const jobCols = new Set((db.prepare("PRAGMA table_info(jobs)").all() as { name: string }[]).map((c) => c.name));
for (const [col, type] of [
  ["parent_id", "INTEGER REFERENCES jobs(id) ON DELETE CASCADE"], // parte de um vídeo dividido
  ["part_index", "INTEGER"],
  ["part_start", "REAL"],                                          // início da parte no vídeo original (s)
  ["progress", "TEXT"],                                            // texto curto para a Fila
]) {
  if (!jobCols.has(col)) db.exec(`ALTER TABLE jobs ADD COLUMN ${col} ${type}`);
}
db.exec("CREATE INDEX IF NOT EXISTS jobs_parent ON jobs(parent_id)");

export const now = () => Date.now();
