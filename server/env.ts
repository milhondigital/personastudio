import fs from "node:fs";
import path from "node:path";

// Carrega .env sem dependência extra (formato CHAVE=valor por linha).
const envFile = path.resolve(".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export const env = {
  port: Number(process.env.PORT || 3000),
  appSecret: process.env.APP_SECRET || "",
  ownerCredentials: process.env.HF_CREDENTIALS || "",
  hfBaseUrl: (process.env.HF_BASE_URL || "https://api.higgsfield.ai").replace(/\/$/, ""),
  retentionDays: Number(process.env.VIDEO_RETENTION_DAYS || 30),
  production: process.env.NODE_ENV === "production",
  dataDir: path.resolve(process.env.DATA_DIR || "data"),
};

if (!/^[0-9a-f]{64}$/i.test(env.appSecret)) {
  console.error(
    "APP_SECRET ausente ou inválido. Crie um .env (veja .env.example) com 64 caracteres hex:\n" +
      "  node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
  );
  process.exit(1);
}

for (const dir of ["uploads", "characters", "drafts", "results"]) {
  fs.mkdirSync(path.join(env.dataDir, dir), { recursive: true });
}
