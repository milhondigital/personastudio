import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env";
import { randomToken } from "./crypto";

const run = promisify(execFile);

export const abs = (rel: string) => path.join(env.dataDir, rel);

export interface VideoInfo {
  seconds: number;
  width: number;
  height: number;
}

/** Lê duração e tamanho com ffprobe (precisa do ffmpeg instalado). */
export async function probeVideo(file: string): Promise<VideoInfo> {
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration",
    "-of", "json",
    file,
  ]);
  const j = JSON.parse(stdout);
  const seconds = Number(j.format?.duration);
  const s = j.streams?.[0];
  if (!s || !Number.isFinite(seconds)) throw new Error("Arquivo não parece um vídeo válido.");
  return { seconds, width: s.width, height: s.height };
}

/** Converte para MP4 (H.264/AAC), formato que o Higgsfield aceita. Devolve o novo caminho relativo. */
export async function ensureMp4(rel: string): Promise<string> {
  if (rel.toLowerCase().endsWith(".mp4")) return rel;
  const out = rel.replace(/\.[^.]+$/, "") + ".mp4";
  await run("ffmpeg", ["-y", "-i", abs(rel), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-movflags", "+faststart", abs(out)], {
    timeout: 600_000,
  });
  fs.rmSync(abs(rel), { force: true });
  return out;
}

/** Baixa vídeo de um link (TikTok/Instagram/etc.) com yt-dlp. */
export async function downloadFromLink(url: string): Promise<string> {
  if (!/^https:\/\/([a-z0-9-]+\.)*(tiktok\.com|instagram\.com)\//i.test(url))
    throw new Error("Cole um link https do TikTok ou do Instagram.");
  const rel = path.join("uploads", `${randomToken(9)}.mp4`);
  try {
    await run("yt-dlp", ["-f", "mp4/best", "--max-filesize", "300M", "-o", abs(rel), "--no-playlist", url], { timeout: 300_000 });
  } catch (e) {
    const msg = (e as NodeJS.ErrnoException).code === "ENOENT" ? "yt-dlp não está instalado no servidor (pip install yt-dlp)." : "Não foi possível baixar esse link.";
    throw new Error(msg);
  }
  return rel;
}

/** Baixa um resultado do Higgsfield para data/ (as URLs deles expiram em ~7 dias). */
export async function downloadTo(url: string, dir: string, ext: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`Download falhou (${res.status}).`);
  const rel = path.join(dir, `${randomToken(9)}${ext}`);
  fs.writeFileSync(abs(rel), Buffer.from(await res.arrayBuffer()));
  return rel;
}

export function contentTypeOf(file: string): string {
  const ext = path.extname(file).toLowerCase();
  return { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4" }[ext] ?? "application/octet-stream";
}

export function extFromUrl(url: string, fallback: string) {
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  return /^\.(png|jpe?g|webp|mp4)$/.test(ext) ? ext : fallback;
}

/** Divide o vídeo em partes iguais de no máximo `maxSeconds` (cada uma ≥ 4 s se o vídeo tiver ≥ 4 s). */
export function planParts(seconds: number, maxSeconds: number): { start: number; duration: number }[] {
  const n = Math.max(1, Math.ceil(seconds / maxSeconds - 1e-6));
  const duration = seconds / n;
  return Array.from({ length: n }, (_, i) => ({ start: i * duration, duration }));
}

/** Corta um trecho (recodifica para o corte ficar exato). Devolve o caminho relativo da parte. */
export async function cutPart(rel: string, start: number, duration: number): Promise<string> {
  const out = path.join("uploads", `${randomToken(9)}.mp4`);
  await run(
    "ffmpeg",
    ["-y", "-ss", start.toFixed(3), "-i", abs(rel), "-t", duration.toFixed(3),
     "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-c:a", "aac", "-movflags", "+faststart", abs(out)],
    { timeout: 600_000 },
  );
  return out;
}

/**
 * Junta as partes geradas em um vídeo só e põe por cima o áudio do vídeo original
 * (fica sincronizado mesmo se algum modelo devolver a parte sem som).
 */
export async function joinParts(parts: string[], originalRel: string): Promise<string> {
  const list = abs(path.join("results", `${randomToken(9)}.txt`));
  fs.writeFileSync(list, parts.map((p) => `file '${abs(p).replace(/'/g, "'\\''")}'`).join("\n"));
  const out = path.join("results", `${randomToken(9)}.mp4`);
  try {
    await run(
      "ffmpeg",
      ["-y", "-f", "concat", "-safe", "0", "-i", list, "-i", abs(originalRel),
       "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
       "-c:a", "aac", "-shortest", "-movflags", "+faststart", abs(out)],
      { timeout: 1_200_000 },
    );
  } finally {
    fs.rmSync(list, { force: true });
  }
  return out;
}
