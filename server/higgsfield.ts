// Cliente mínimo da API REST do Higgsfield (https://docs.higgsfield.ai).
// Auth: "Authorization: Key KEY_ID:KEY_SECRET". Use SÓ no servidor.
import { env } from "./env";

export type HfStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";

export interface HfSubmitResponse {
  status: string;
  request_id: string;
  status_url?: string;
  cancel_url?: string;
}

export interface HfStatusResponse {
  status: string;
  request_id?: string;
  images?: { url: string }[];
  video?: { url: string };
  error?: string | null;
}

export class HiggsfieldError extends Error {
  constructor(
    public code: "invalid_key" | "no_funds" | "busy" | "bad_input" | "not_found" | "server" | "network",
    message: string,
    public httpStatus?: number,
  ) {
    super(message);
  }
  /** Vale tentar de novo mais tarde? */
  get retryable() {
    return this.code === "busy" || this.code === "server" || this.code === "network";
  }
}

export class HiggsfieldClient {
  constructor(private credentials: string) {}

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(env.hfBaseUrl + path, {
        method,
        headers: {
          Authorization: `Key ${this.credentials}`,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      throw new HiggsfieldError("network", `Falha de rede ao falar com o Higgsfield: ${(e as Error).message}`);
    }
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : {}) as T;

    let detail = text;
    try {
      const j = JSON.parse(text);
      detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch {}
    detail = detail.slice(0, 500);

    if (res.status === 401) throw new HiggsfieldError("invalid_key", "Chave Higgsfield inválida ou expirada.", 401);
    if (res.status === 402 || res.status === 403)
      throw new HiggsfieldError("no_funds", "Conta Higgsfield sem saldo (adicione créditos na API do Higgsfield).", res.status);
    if (res.status === 404) throw new HiggsfieldError("not_found", detail || "Não encontrado.", 404);
    // Limite de concorrência: 429 (documentado) ou 400 "Maximum number of concurrent requests" (visto na prática).
    if (res.status === 429 || (res.status === 400 && /concurrent/i.test(detail)))
      throw new HiggsfieldError("busy", "Limite de gerações simultâneas atingido; vai tentar de novo.", res.status);
    if (res.status >= 500) throw new HiggsfieldError("server", `Higgsfield indisponível (${res.status}).`, res.status);
    throw new HiggsfieldError("bad_input", `Higgsfield recusou o pedido: ${detail}`, res.status);
  }

  /** Envia uma geração. `endpoint` é o caminho do modelo, ex.: "higgsfield/genjutsu/motion-transfer/v1.0". */
  submit(endpoint: string, body: object, idempotencyKey: string) {
    return this.call<HfSubmitResponse>("POST", `/${endpoint}`, body, { "Idempotency-Key": idempotencyKey });
  }

  /** Preço da geração sem cobrar nada: { usd, credits? } como strings decimais. */
  estimate(endpoint: string, body: object) {
    return this.call<{ usd?: string; credits?: string }>("POST", `/estimate/${endpoint}`, body);
  }

  status(requestId: string) {
    return this.call<HfStatusResponse>("GET", `/requests/${encodeURIComponent(requestId)}/status`);
  }

  /** Só funciona enquanto o pedido está "queued". */
  cancel(requestId: string) {
    return this.call<unknown>("POST", `/requests/${encodeURIComponent(requestId)}/cancel`);
  }

  /** Sobe um arquivo para o CDN do Higgsfield e devolve a URL pública (vale ~7 dias). */
  async upload(data: Buffer, contentType: string): Promise<string> {
    const { upload_url, public_url } = await this.call<{ upload_url: string; public_url: string }>(
      "POST",
      "/files/generate-upload-url",
      { content_type: contentType },
    );
    const put = await fetch(upload_url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: new Uint8Array(data),
      signal: AbortSignal.timeout(300_000),
    });
    if (!put.ok) throw new HiggsfieldError("server", `Falha no upload para o Higgsfield (${put.status}).`, put.status);
    return public_url;
  }
}

export function normalizeStatus(s: string): HfStatus | "unknown" {
  const v = s.toLowerCase();
  if (v === "cancelled") return "canceled";
  if (["queued", "in_progress", "completed", "failed", "nsfw", "canceled"].includes(v)) return v as HfStatus;
  return "unknown"; // trate como "ainda rodando"
}
