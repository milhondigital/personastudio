// Worker em processo: envia jobs pendentes ao Higgsfield e acompanha o status.
// Usa o banco como fila, então sobrevive a reinícios do servidor.
import fs from "node:fs";
import { db, now } from "./db";
import { clientFor } from "./auth";
import { env } from "./env";
import { HiggsfieldClient, HiggsfieldError, normalizeStatus } from "./higgsfield";
import { imageModel, videoModel } from "./models";
import { abs, contentTypeOf, downloadTo, extFromUrl } from "./media";

export interface JobRow {
  id: number;
  user_id: number;
  kind: "character_option" | "video";
  model: string;
  status: string;
  character_id: number | null;
  input_video: string | null;
  prompt: string;
  params: string;
  request_id: string | null;
  idempotency_key: string;
  attempts: number;
  poll_delay: number;
  result_file: string | null;
}

const MAX_SUBMIT_ATTEMPTS = 60; // ~30 min esperando vaga
const MAX_POLL_HOURS = 6;

function update(id: number, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k} = @${k}`).join(", ")}, updated_at = @__now WHERE id = @__id`).run({
    ...fields,
    __now: now(),
    __id: id,
  });
}

function fail(job: JobRow, status: "failed" | "nsfw" | "canceled", error: string) {
  update(job.id, { status, error, finished_at: now() });
}

/** Sobe as entradas para o CDN do Higgsfield (uma vez só) e monta o corpo do pedido. */
async function buildRequest(job: JobRow, client: HiggsfieldClient): Promise<{ endpoint: string; body: object }> {
  const params = JSON.parse(job.params);
  if (job.kind === "character_option") {
    const m = imageModel(job.model);
    return { endpoint: m.endpoint, body: m.body(job.prompt, params.seed) };
  }

  const m = videoModel(job.model);
  if (!m) throw new HiggsfieldError("bad_input", `Modelo desconhecido: ${job.model}`);
  if (!params.hf_inputs) {
    const images = db
      .prepare("SELECT file FROM character_images WHERE character_id = ? ORDER BY position LIMIT ?")
      .all(job.character_id, m.maxImages) as { file: string }[];
    if (!images.length) throw new HiggsfieldError("bad_input", "O personagem não tem imagens.");
    if (!job.input_video || !fs.existsSync(abs(job.input_video))) throw new HiggsfieldError("bad_input", "Vídeo base não encontrado.");
    const imageUrls: string[] = [];
    for (const img of images) imageUrls.push(await client.upload(fs.readFileSync(abs(img.file)), contentTypeOf(img.file)));
    const videoUrl = await client.upload(fs.readFileSync(abs(job.input_video)), "video/mp4");
    params.hf_inputs = { imageUrls, videoUrl };
    update(job.id, { params: JSON.stringify(params) });
  }
  return {
    endpoint: m.endpoint,
    body: m.body({ ...params.hf_inputs, prompt: job.prompt ?? "", resolution: params.resolution }),
  };
}

async function submit(job: JobRow) {
  const client = clientFor(job.user_id);
  if (!client) return fail(job, "failed", "Conecte sua conta Higgsfield em Configurações.");
  try {
    const { endpoint, body } = await buildRequest(job, client);
    let est_usd: number | null = null;
    try {
      const e = await client.estimate(endpoint, body);
      est_usd = e.usd ? Number(e.usd) : null;
    } catch (e) {
      if (e instanceof HiggsfieldError && !e.retryable && e.code !== "bad_input") throw e; // chave ruim/sem saldo
    }
    const r = await client.submit(endpoint, body, job.idempotency_key);
    update(job.id, { status: "queued", request_id: r.request_id, est_usd, error: null, next_poll_at: now() + 3000, poll_delay: 3000 });
  } catch (e) {
    const err = e instanceof HiggsfieldError ? e : new HiggsfieldError("server", (e as Error).message);
    if (err.retryable && job.attempts < MAX_SUBMIT_ATTEMPTS) {
      update(job.id, { attempts: job.attempts + 1, error: err.message, next_poll_at: now() + 30_000 });
    } else {
      fail(job, "failed", err.message);
    }
  }
}

async function poll(job: JobRow, createdAt: number) {
  const client = clientFor(job.user_id);
  if (!client || !job.request_id) return fail(job, "failed", "Conta Higgsfield desconectada durante a geração.");
  const nextDelay = Math.min(10_000, Math.round(job.poll_delay * 1.5));
  const jitter = Math.round(Math.random() * 1000);
  try {
    const s = await client.status(job.request_id);
    const st = normalizeStatus(s.status);
    if (st === "completed") {
      const url = job.kind === "video" ? s.video?.url : s.images?.[0]?.url;
      if (!url) return fail(job, "failed", "O Higgsfield concluiu sem devolver o arquivo. Fale com o suporte deles com o request_id.");
      const isVideo = job.kind === "video";
      const file = await downloadTo(url, isVideo ? "results" : "drafts", extFromUrl(url, isVideo ? ".mp4" : ".png"));
      update(job.id, {
        status: "completed",
        result_file: file,
        error: null,
        finished_at: now(),
        expires_at: isVideo ? now() + env.retentionDays * 86400_000 : null,
      });
    } else if (st === "failed") fail(job, "failed", s.error || "A geração falhou no Higgsfield (sem cobrança).");
    else if (st === "nsfw") fail(job, "nsfw", "Bloqueado pela moderação do Higgsfield (sem cobrança).");
    else if (st === "canceled") fail(job, "canceled", "Cancelado.");
    else {
      if (now() - createdAt > MAX_POLL_HOURS * 3600_000) return fail(job, "failed", "Tempo esgotado esperando o Higgsfield.");
      update(job.id, { status: st === "in_progress" ? "running" : job.status, next_poll_at: now() + nextDelay + jitter, poll_delay: nextDelay });
    }
  } catch (e) {
    const err = e as HiggsfieldError;
    if (err.code === "invalid_key" || err.code === "not_found") return fail(job, "failed", err.message);
    update(job.id, { next_poll_at: now() + nextDelay + jitter, poll_delay: nextDelay, error: err.message });
  }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const due = db
      .prepare(
        `SELECT *, created_at AS createdAt FROM jobs
         WHERE status IN ('pending','queued','running') AND next_poll_at <= ?
         ORDER BY next_poll_at LIMIT 10`,
      )
      .all(now()) as (JobRow & { createdAt: number })[];
    await Promise.all(due.map((j) => (j.status === "pending" ? submit(j) : poll(j, j.createdAt))));
  } catch (e) {
    console.error("[worker]", e);
  } finally {
    busy = false;
  }
}

/** Apaga vídeos vencidos e rascunhos de personagem não salvos. */
function cleanup() {
  const expired = db
    .prepare("SELECT id, result_file, input_video FROM jobs WHERE kind = 'video' AND expires_at IS NOT NULL AND expires_at < ?")
    .all(now()) as { id: number; result_file: string | null; input_video: string | null }[];
  for (const j of expired) {
    for (const f of [j.result_file, j.input_video]) if (f) fs.rmSync(abs(f), { force: true });
    db.prepare("DELETE FROM jobs WHERE id = ?").run(j.id);
  }
  const drafts = db
    .prepare("SELECT id, result_file FROM jobs WHERE kind = 'character_option' AND created_at < ?")
    .all(now() - 2 * 86400_000) as { id: number; result_file: string | null }[];
  for (const j of drafts) {
    if (j.result_file) fs.rmSync(abs(j.result_file), { force: true });
    db.prepare("DELETE FROM jobs WHERE id = ?").run(j.id);
  }
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now());
}

export function startWorker() {
  setInterval(tick, 2000);
  cleanup();
  setInterval(cleanup, 3600_000);
  console.log("[worker] rodando");
}
