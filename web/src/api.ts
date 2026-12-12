export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: opts.body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: isForm ? (opts.body as FormData) : opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth")) window.dispatchEvent(new Event("logged-out"));
    throw new ApiError(data.error || `Erro ${res.status}`, res.status);
  }
  return data as T;
}

export interface Me {
  email: string;
  hf: { connected: boolean; source: "own" | "owner" | null; hint: string | null; status: string | null; lastError: string | null; checkedAt: number | null };
  usage: { todayUsd: number; monthUsd: number };
}

export interface Character {
  id: number;
  name: string;
  description: string;
  folderId: number | null;
  favorite: boolean;
  cover: string | null;
  imageCount: number;
}

export interface Job {
  id: number;
  model: string;
  status: "pending" | "queued" | "running" | "completed" | "failed" | "nsfw" | "canceled";
  characterId: number | null;
  characterName: string | null;
  inputSeconds: number;
  prompt: string;
  requestId: string | null;
  estUsd: number | null;
  error: string | null;
  favorite: boolean;
  expiresAt: number | null;
  createdAt: number;
  finishedAt: number | null;
  resolution: string;
  inputUrl: string | null;
  resultUrl: string | null;
  progress: string | null;
  parts: number;
}

export interface VideoModel {
  id: string;
  label: string;
  minSeconds: number;
  maxSeconds: number;
  resolutions: string[];
  listUsdPerSecond?: Record<string, number>;
  note: string;
}

export interface Models {
  image: { id: string; label: string }[];
  video: VideoModel[];
  styles: { id: string; label: string }[];
}

export const usd = (v: number | null | undefined) => (v == null ? "—" : `US$ ${v.toFixed(2)}`);

export const STATUS_LABEL: Record<Job["status"], string> = {
  pending: "Enviando",
  queued: "Na fila",
  running: "Gerando",
  completed: "Pronto",
  failed: "Erro",
  nsfw: "Bloqueado",
  canceled: "Cancelado",
};
