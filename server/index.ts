import "./env";
import express from "express";
import cookieParser from "cookie-parser";
import path from "node:path";
import fs from "node:fs";
import { env } from "./env";
import { api } from "./api";
import { requireUser } from "./auth";
import { startWorker } from "./worker";

const app = express();
app.disable("x-powered-by");
app.use(cookieParser());

app.use("/api", api);

// Arquivos (imagens de personagem, vídeos) só para quem está logado.
// Só as pastas de mídia; nunca a raiz de data/ (lá fica o banco).
for (const dir of ["uploads", "characters", "drafts", "results"]) {
  app.use(`/files/${dir}`, requireUser, express.static(path.join(env.dataDir, dir), { index: false, dotfiles: "deny", fallthrough: false }));
}

// Em produção, serve o front compilado (npm run build).
const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api|files).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(env.port, () => {
  console.log(`Servidor em http://localhost:${env.port}`);
  startWorker();
});
