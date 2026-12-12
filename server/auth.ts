import type { NextFunction, Request, Response } from "express";
import { db, now } from "./db";
import { decrypt, randomToken } from "./crypto";
import { env } from "./env";
import { HiggsfieldClient } from "./higgsfield";

const SESSION_DAYS = 30;
export const COOKIE = "sid";

declare global {
  namespace Express {
    interface Request {
      userId: number;
    }
  }
}

export function createSession(res: Response, userId: number) {
  const token = randomToken();
  const expires = now() + SESSION_DAYS * 86400_000;
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, userId, expires);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.production,
    maxAge: SESSION_DAYS * 86400_000,
  });
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  const row = token
    ? (db.prepare("SELECT user_id FROM sessions WHERE token = ? AND expires_at > ?").get(token, now()) as
        | { user_id: number }
        | undefined)
    : undefined;
  if (!row) return res.status(401).json({ error: "Faça login." });
  req.userId = row.user_id;
  next();
}

/** Chave Higgsfield a usar para este aluno: a dele, ou a do dono (HF_CREDENTIALS) se existir. */
export function credentialsFor(userId: number): { credentials: string; source: "own" | "owner" } | null {
  const row = db.prepare("SELECT key_enc FROM hf_accounts WHERE user_id = ?").get(userId) as { key_enc: string } | undefined;
  if (row) {
    try {
      return { credentials: decrypt(row.key_enc), source: "own" };
    } catch {
      // APP_SECRET mudou: a chave salva não pode mais ser lida. O aluno precisa colar de novo.
      db.prepare("DELETE FROM hf_accounts WHERE user_id = ?").run(userId);
      console.warn(`[auth] chave do usuário ${userId} ilegível (APP_SECRET mudou?) e foi removida`);
    }
  }
  if (env.ownerCredentials) return { credentials: env.ownerCredentials, source: "owner" };
  return null;
}

export function clientFor(userId: number): HiggsfieldClient | null {
  const c = credentialsFor(userId);
  return c ? new HiggsfieldClient(c.credentials) : null;
}
