import express, { type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { db, now } from "./db";
import { encrypt, hashPassword, randomToken, verifyPassword } from "./crypto";
import { COOKIE, createSession, credentialsFor, requireUser } from "./auth";
import { HiggsfieldClient, HiggsfieldError } from "./higgsfield";
import { CHARACTER_STYLES, IMAGE_MODELS, VIDEO_MODELS, imageModel, videoModel } from "./models";
import { abs, downloadFromLink, ensureMp4, probeVideo } from "./media";
import { env } from "./env";
import { deleteJob } from "./worker";

export const api = express.Router();
api.use(express.json({ limit: "1mb" }));

const fileUrl = (rel: string | null) => (rel ? `/files/${rel.split(path.sep).join("/")}` : null);
const ah =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

class Bad extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

// Uploads ficam em data/uploads com nome aleatório.
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, path.join(env.dataDir, "uploads")),
    filename: (_req, file, cb) => cb(null, randomToken(9) + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 300 * 1024 * 1024 },
});

/* ---------------------------------- Conta --------------------------------- */

api.post("/auth/register", ah((req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Bad("E-mail inválido.");
  if (password.length < 8) throw new Bad("A senha precisa de pelo menos 8 caracteres.");
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new Bad("Esse e-mail já tem conta.");
  const r = db.prepare("INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)").run(email, hashPassword(password), now());
  createSession(res, Number(r.lastInsertRowid));
  res.json({ ok: true });
}));

api.post("/auth/login", ah((req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const u = db.prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as { id: number; password_hash: string } | undefined;
  if (!u || !verifyPassword(String(req.body.password || ""), u.password_hash)) throw new Bad("E-mail ou senha incorretos.", 401);
  createSession(res, u.id);
  res.json({ ok: true });
}));

api.post("/auth/logout", (req, res) => {
  if (req.cookies?.[COOKIE]) db.prepare("DELETE FROM sessions WHERE token = ?").run(req.cookies[COOKIE]);
  res.clearCookie(COOKIE).json({ ok: true });
});

api.use(requireUser);

function usage(userId: number) {
  const d = new Date();
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const startMonth = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const q = db.prepare("SELECT COALESCE(SUM(est_usd), 0) AS usd FROM jobs WHERE user_id = ? AND kind != 'video_part' AND status = 'completed' AND finished_at >= ?");
  return { todayUsd: (q.get(userId, startDay) as { usd: number }).usd, monthUsd: (q.get(userId, startMonth) as { usd: number }).usd };
}

api.get("/me", (req, res) => {
  const c = credentialsFor(req.userId); // antes do SELECT: pode remover uma chave ilegível
  const u = db.prepare("SELECT email FROM users WHERE id = ?").get(req.userId) as { email: string };
  const hf = db.prepare("SELECT key_hint, status, last_error, checked_at FROM hf_accounts WHERE user_id = ?").get(req.userId) as
    | { key_hint: string; status: string; last_error: string | null; checked_at: number | null }
    | undefined;
  res.json({
    email: u.email,
    hf: { connected: !!c, source: c?.source ?? null, hint: hf?.key_hint ?? null, status: hf?.status ?? (c ? "ok" : null), lastError: hf?.last_error ?? null, checkedAt: hf?.checked_at ?? null },
    usage: usage(req.userId),
  });
});

/** Confere a chave com um /estimate (não cobra nada). */
async function checkKey(credentials: string): Promise<{ status: string; error: string | null }> {
  const m = IMAGE_MODELS[0];
  try {
    await new HiggsfieldClient(credentials).estimate(m.endpoint, m.body("test", 1));
    return { status: "ok", error: null };
  } catch (e) {
    const err = e as HiggsfieldError;
    if (err.code === "invalid_key") return { status: "invalid", error: err.message };
    if (err.code === "no_funds") return { status: "no_funds", error: err.message };
    if (err.code === "bad_input") return { status: "ok", error: null }; // autenticou; só o corpo de teste foi recusado
    return { status: "error", error: err.message };
  }
}

api.put("/hf-key", ah(async (req, res) => {
  const credentials = String(req.body.credentials || "").trim();
  if (!/^[^:\s]+:[^:\s]+$/.test(credentials)) throw new Bad("Cole no formato KEY_ID:KEY_SECRET.");
  const r = await checkKey(credentials);
  if (r.status === "invalid") throw new Bad(r.error!);
  const hint = credentials.split(":")[0].slice(0, 6) + "…";
  db.prepare(
    `INSERT INTO hf_accounts (user_id, key_enc, key_hint, status, last_error, checked_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET key_enc = excluded.key_enc, key_hint = excluded.key_hint, status = excluded.status,
       last_error = excluded.last_error, checked_at = excluded.checked_at`,
  ).run(req.userId, encrypt(credentials), hint, r.status, r.error, now());
  res.json({ ok: true, status: r.status, error: r.error });
}));

api.post("/hf-key/check", ah(async (req, res) => {
  const c = credentialsFor(req.userId);
  if (!c) throw new Bad("Nenhuma chave conectada.");
  const r = await checkKey(c.credentials);
  if (c.source === "own") db.prepare("UPDATE hf_accounts SET status = ?, last_error = ?, checked_at = ? WHERE user_id = ?").run(r.status, r.error, now(), req.userId);
  res.json(r);
}));

api.delete("/hf-key", (req, res) => {
  db.prepare("DELETE FROM hf_accounts WHERE user_id = ?").run(req.userId);
  res.json({ ok: true });
});

api.get("/models", (_req, res) => {
  res.json({
    image: IMAGE_MODELS.map(({ id, label, endpoint }) => ({ id, label, endpoint })),
    video: VIDEO_MODELS.map(({ body, ...m }) => m),
    styles: Object.entries(CHARACTER_STYLES).map(([id, s]) => ({ id, label: s.label })),
  });
});

/* ------------------------------- Personagens ------------------------------- */

const charOwned = (userId: number, id: number) => {
  const c = db.prepare("SELECT * FROM characters WHERE id = ? AND user_id = ?").get(id, userId);
  if (!c) throw new Bad("Personagem não encontrado.", 404);
  return c as { id: number; name: string };
};

api.get("/characters", (req, res) => {
  const q = `%${String(req.query.q || "").toLowerCase()}%`;
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.description, c.folder_id AS folderId, c.favorite,
         (SELECT file FROM character_images i WHERE i.character_id = c.id ORDER BY position LIMIT 1) AS cover,
         (SELECT COUNT(*) FROM character_images i WHERE i.character_id = c.id) AS imageCount
       FROM characters c WHERE c.user_id = ? AND lower(c.name) LIKE ? ORDER BY c.name COLLATE NOCASE`,
    )
    .all(req.userId, q) as any[];
  res.json(rows.map((r) => ({ ...r, favorite: !!r.favorite, cover: fileUrl(r.cover) })));
});

api.get("/characters/:id", (req, res) => {
  const c = charOwned(req.userId, Number(req.params.id));
  const images = db.prepare("SELECT id, file FROM character_images WHERE character_id = ? ORDER BY position").all(c.id) as { id: number; file: string }[];
  res.json({ ...c, images: images.map((i) => ({ id: i.id, url: fileUrl(i.file) })) });
});

function addImages(characterId: number, files: string[]) {
  const start = (db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM character_images WHERE character_id = ?").get(characterId) as { p: number }).p;
  const ins = db.prepare("INSERT INTO character_images (character_id, file, position) VALUES (?, ?, ?)");
  files.forEach((f, i) => ins.run(characterId, f, start + i));
}

/** Move arquivos enviados/rascunhos para data/characters. */
function keepFiles(userId: number, uploaded: Express.Multer.File[], draftJobIds: number[]): string[] {
  const out: string[] = [];
  for (const f of uploaded) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.mimetype) && !/\.(jpe?g|png|webp)$/i.test(f.filename)) {
      fs.rmSync(f.path, { force: true });
      throw new Bad("Envie imagens JPG, PNG ou WEBP.");
    }
    const rel = path.join("characters", path.basename(f.path));
    fs.renameSync(f.path, abs(rel));
    out.push(rel);
  }
  for (const id of draftJobIds) {
    const j = db.prepare("SELECT result_file FROM jobs WHERE id = ? AND user_id = ? AND kind = 'character_option' AND status = 'completed'").get(id, userId) as
      | { result_file: string }
      | undefined;
    if (!j?.result_file) continue;
    const rel = path.join("characters", path.basename(j.result_file));
    fs.copyFileSync(abs(j.result_file), abs(rel));
    out.push(rel);
  }
  return out;
}

const parseIds = (v: unknown): number[] =>
  (Array.isArray(v) ? v : typeof v === "string" && v ? v.split(",") : []).map(Number).filter(Number.isInteger);

api.post("/characters", upload.array("images", 8), ah((req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) throw new Bad("Dê um nome ao personagem.");
  const files = keepFiles(req.userId, (req.files as Express.Multer.File[]) ?? [], parseIds(req.body.draftJobIds));
  if (!files.length) throw new Bad("Escolha pelo menos uma imagem.");
  const folderId = req.body.folderId ? Number(req.body.folderId) : null;
  const r = db
    .prepare("INSERT INTO characters (user_id, folder_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(req.userId, folderId, name, String(req.body.description || ""), now());
  addImages(Number(r.lastInsertRowid), files);
  res.json({ id: Number(r.lastInsertRowid) });
}));

api.post("/characters/:id/images", upload.array("images", 8), ah((req, res) => {
  const c = charOwned(req.userId, Number(req.params.id));
  addImages(c.id, keepFiles(req.userId, (req.files as Express.Multer.File[]) ?? [], parseIds(req.body.draftJobIds)));
  res.json({ ok: true });
}));

api.delete("/character-images/:id", (req, res) => {
  const img = db
    .prepare("SELECT i.id, i.file FROM character_images i JOIN characters c ON c.id = i.character_id WHERE i.id = ? AND c.user_id = ?")
    .get(Number(req.params.id), req.userId) as { id: number; file: string } | undefined;
  if (img) {
    db.prepare("DELETE FROM character_images WHERE id = ?").run(img.id);
    fs.rmSync(abs(img.file), { force: true });
  }
  res.json({ ok: true });
});

api.patch("/characters/:id", ah((req, res) => {
  const c = charOwned(req.userId, Number(req.params.id));
  const b = req.body;
  if (b.name !== undefined) db.prepare("UPDATE characters SET name = ? WHERE id = ?").run(String(b.name).trim() || c.name, c.id);
  if (b.favorite !== undefined) db.prepare("UPDATE characters SET favorite = ? WHERE id = ?").run(b.favorite ? 1 : 0, c.id);
  if (b.folderId !== undefined) db.prepare("UPDATE characters SET folder_id = ? WHERE id = ?").run(b.folderId ? Number(b.folderId) : null, c.id);
  res.json({ ok: true });
}));

api.delete("/characters/:id", ah((req, res) => {
  const c = charOwned(req.userId, Number(req.params.id));
  const imgs = db.prepare("SELECT file FROM character_images WHERE character_id = ?").all(c.id) as { file: string }[];
  db.prepare("DELETE FROM characters WHERE id = ?").run(c.id);
  imgs.forEach((i) => fs.rmSync(abs(i.file), { force: true }));
  res.json({ ok: true });
}));

api.get("/folders", (req, res) => {
  res.json(db.prepare("SELECT id, name FROM folders WHERE user_id = ? ORDER BY name").all(req.userId));
});
api.post("/folders", ah((req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) throw new Bad("Dê um nome à pasta.");
  const r = db.prepare("INSERT INTO folders (user_id, name) VALUES (?, ?)").run(req.userId, name);
  res.json({ id: Number(r.lastInsertRowid), name });
}));
api.delete("/folders/:id", (req, res) => {
  db.prepare("DELETE FROM folders WHERE id = ? AND user_id = ?").run(Number(req.params.id), req.userId);
  res.json({ ok: true });
});

/* ------------------------ Criar personagem (rascunhos) ----------------------- */

function newJob(fields: Record<string, unknown>) {
  const t = now();
  const row = { status: "pending", prompt: "", params: "{}", idempotency_key: randomToken(24), created_at: t, updated_at: t, ...fields };
  const keys = Object.keys(row);
  const r = db.prepare(`INSERT INTO jobs (${keys.join(",")}) VALUES (${keys.map((k) => "@" + k).join(",")})`).run(row);
  return Number(r.lastInsertRowid);
}

api.post("/drafts", ah((req, res) => {
  if (!credentialsFor(req.userId)) throw new Bad("Conecte sua conta Higgsfield em Configurações.");
  const description = String(req.body.description || "").trim();
  if (description.length < 5) throw new Bad("Descreva o personagem.");
  const style = CHARACTER_STYLES[req.body.style] ?? CHARACTER_STYLES.caricatura;
  const model = imageModel(req.body.model);
  const count = Math.min(4, Math.max(1, Number(req.body.count) || 4));
  const batchId = randomToken(9);
  for (let i = 0; i < count; i++) {
    newJob({
      user_id: req.userId,
      kind: "character_option",
      model: model.id,
      batch_id: batchId,
      prompt: style.template(description),
      params: JSON.stringify({ seed: Math.floor(Math.random() * 2 ** 31) }),
    });
  }
  res.json({ batchId });
}));

api.get("/drafts/:batchId", (req, res) => {
  const rows = db
    .prepare("SELECT id, status, error, result_file FROM jobs WHERE user_id = ? AND batch_id = ? ORDER BY id")
    .all(req.userId, req.params.batchId) as any[];
  res.json(rows.map((r) => ({ id: r.id, status: r.status, error: r.error, url: fileUrl(r.result_file) })));
});

/* ------------------------------ Vídeo base ------------------------------ */

async function registerVideo(rel: string) {
  const mp4 = await ensureMp4(rel);
  const info = await probeVideo(abs(mp4)).catch((e) => {
    fs.rmSync(abs(mp4), { force: true });
    throw new Bad(e.message);
  });
  if (info.seconds < 4 || info.seconds > 60) {
    fs.rmSync(abs(mp4), { force: true });
    throw new Bad(`O vídeo tem ${info.seconds.toFixed(1)} s; use um de 4 a 60 s.`);
  }
  return { upload: path.basename(mp4), url: fileUrl(mp4), ...info };
}

api.post("/uploads/video", upload.single("video"), ah(async (req, res) => {
  if (!req.file) throw new Bad("Envie um vídeo.");
  if (!/^video\//.test(req.file.mimetype) && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(req.file.filename)) {
    fs.rmSync(req.file.path, { force: true });
    throw new Bad("Envie MP4, MOV ou WEBM.");
  }
  res.json(await registerVideo(path.join("uploads", req.file.filename)));
}));

api.post("/uploads/link", ah(async (req, res) => {
  try {
    res.json(await registerVideo(await downloadFromLink(String(req.body.url || "").trim())));
  } catch (e) {
    throw e instanceof Bad ? e : new Bad((e as Error).message);
  }
}));

/* --------------------------------- Jobs --------------------------------- */

api.post("/jobs", ah(async (req, res) => {
  if (!credentialsFor(req.userId)) throw new Bad("Conecte sua conta Higgsfield em Configurações.");
  const m = videoModel(req.body.model);
  if (!m) throw new Bad("Escolha um modelo.");
  const resolution = m.resolutions.includes(req.body.resolution) ? req.body.resolution : m.resolutions.at(-1)!;
  const characterIds = parseIds(req.body.characterIds ?? req.body.characterId);
  const uploads: string[] = Array.isArray(req.body.uploads) ? req.body.uploads : [req.body.upload];
  if (!characterIds.length) throw new Bad("Escolha o personagem (1).");
  if (!uploads.filter(Boolean).length) throw new Bad("Envie o vídeo base (2).");

  const created: number[] = [];
  for (const cid of characterIds) {
    const c = charOwned(req.userId, cid);
    for (const u of uploads) {
      if (!/^[A-Za-z0-9_-]+\.mp4$/.test(String(u)) || !fs.existsSync(abs(path.join("uploads", u)))) throw new Bad("Vídeo não encontrado; envie de novo.");
      const rel = path.join("uploads", u);
      const info = await probeVideo(abs(rel));
      if (info.seconds < m.minSeconds) throw new Bad(`${m.label} precisa de vídeo com pelo menos ${m.minSeconds} s.`);
      created.push(
        newJob({
          user_id: req.userId,
          kind: "video",
          model: m.id,
          character_id: c.id,
          character_name: c.name,
          input_video: rel,
          input_seconds: info.seconds,
          prompt: String(req.body.prompt || ""),
          params: JSON.stringify({ resolution }),
        }),
      );
    }
  }
  res.json({ ids: created });
}));

const STATUS_GROUPS: Record<string, string[]> = {
  running: ["pending", "queued", "running"],
  failed: ["failed", "nsfw", "canceled"],
  completed: ["completed"],
};

api.get("/jobs", (req, res) => {
  const group = STATUS_GROUPS[String(req.query.status)] ?? null;
  const params: unknown[] = [req.userId];
  let sql = `SELECT id, model, status, character_id AS characterId, character_name AS characterName, input_video, input_seconds AS inputSeconds,
               prompt, params, request_id AS requestId, est_usd AS estUsd, error, result_file, favorite, expires_at AS expiresAt,
               created_at AS createdAt, finished_at AS finishedAt, progress,
               (SELECT COUNT(*) FROM jobs p WHERE p.parent_id = jobs.id) AS parts
             FROM jobs WHERE user_id = ? AND kind = 'video'`;
  if (group) {
    sql += ` AND status IN (${group.map(() => "?").join(",")})`;
    params.push(...group);
  }
  if (req.query.model) {
    sql += " AND model = ?";
    params.push(String(req.query.model));
  }
  if (req.query.favorites === "1") sql += " AND favorite = 1";
  if (req.query.q) {
    sql += " AND (lower(character_name) LIKE ? OR lower(prompt) LIKE ?)";
    const q = `%${String(req.query.q).toLowerCase()}%`;
    params.push(q, q);
  }
  if (req.query.characterId) {
    sql += " AND character_id = ?";
    params.push(Number(req.query.characterId));
  }
  sql += " ORDER BY created_at DESC LIMIT 200";
  const rows = db.prepare(sql).all(...params) as any[];
  res.json(
    rows.map(({ input_video, result_file, params: p, ...r }) => ({
      ...r,
      favorite: !!r.favorite,
      resolution: JSON.parse(p).resolution,
      inputUrl: fileUrl(input_video),
      resultUrl: fileUrl(result_file),
    })),
  );
});

const jobOwned = (userId: number, id: number) => {
  const j = db.prepare("SELECT * FROM jobs WHERE id = ? AND user_id = ?").get(id, userId) as any;
  if (!j) throw new Bad("Não encontrado.", 404);
  return j;
};

api.post("/jobs/:id/cancel", ah(async (req, res) => {
  const j = jobOwned(req.userId, Number(req.params.id));
  const markCanceled = (id: number) =>
    db.prepare("UPDATE jobs SET status = 'canceled', error = 'Cancelado.', finished_at = ? WHERE id = ?").run(now(), id);
  if (j.status === "pending") {
    markCanceled(j.id);
    return res.json({ ok: true });
  }
  // Vídeo dividido em partes: cancela as que ainda não começaram a gerar.
  const parts = db.prepare("SELECT id, status, request_id FROM jobs WHERE parent_id = ?").all(j.id) as { id: number; status: string; request_id: string | null }[];
  if (parts.length) {
    if (parts.some((p) => p.status === "running")) throw new Bad("Alguma parte já está gerando; não dá mais para cancelar.");
    const c = credentialsFor(req.userId);
    for (const p of parts) {
      if (p.status === "queued" && c) await new HiggsfieldClient(c.credentials).cancel(p.request_id!).catch(() => {});
      if (["pending", "queued"].includes(p.status)) markCanceled(p.id);
    }
    markCanceled(j.id);
    return res.json({ ok: true });
  }
  if (j.status !== "queued") throw new Bad("Só dá para cancelar enquanto está na fila do Higgsfield.");
  const c = credentialsFor(req.userId);
  try {
    await new HiggsfieldClient(c!.credentials).cancel(j.request_id);
  } catch {
    throw new Bad("O Higgsfield já começou a gerar; não dá mais para cancelar.");
  }
  db.prepare("UPDATE jobs SET status = 'canceled', error = 'Cancelado.', finished_at = ? WHERE id = ?").run(now(), j.id);
  res.json({ ok: true });
}));

api.post("/jobs/:id/retry", ah((req, res) => {
  const j = jobOwned(req.userId, Number(req.params.id));
  if (!["failed", "nsfw", "canceled"].includes(j.status)) throw new Bad("Só dá para refazer jobs com erro.");
  if (!fs.existsSync(abs(j.input_video))) throw new Bad("O vídeo base não existe mais; envie de novo.");
  const { hf_inputs, ...params } = JSON.parse(j.params);
  const id = newJob({
    user_id: req.userId, kind: "video", model: j.model, character_id: j.character_id, character_name: j.character_name,
    input_video: j.input_video, input_seconds: j.input_seconds, prompt: j.prompt, params: JSON.stringify(params),
  });
  res.json({ id });
}));

api.patch("/jobs/:id", ah((req, res) => {
  const j = jobOwned(req.userId, Number(req.params.id));
  if (req.body.favorite !== undefined) db.prepare("UPDATE jobs SET favorite = ? WHERE id = ?").run(req.body.favorite ? 1 : 0, j.id);
  res.json({ ok: true });
}));

api.delete("/jobs/:id", ah((req, res) => {
  const j = jobOwned(req.userId, Number(req.params.id));
  if (["pending", "queued", "running"].includes(j.status)) throw new Bad("Cancele antes de apagar.");
  deleteJob(j.id, false);
  res.json({ ok: true });
}));

/* ------------------------------- Erros ------------------------------- */

api.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof Bad) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Arquivo maior que 300 MB." : err.message });
  console.error(err);
  res.status(500).json({ error: "Erro interno." });
});
