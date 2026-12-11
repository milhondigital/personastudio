import { useEffect, useState } from "react";
import { api, type Models } from "../api";
import { useMe } from "../App";

const STATUS_TEXT: Record<string, string> = {
  ok: "Conectada",
  no_funds: "Sem saldo",
  invalid: "Chave recusada",
  error: "Não foi possível verificar",
  unchecked: "Não verificada",
};

export default function Settings() {
  const { me, refresh } = useMe();
  const [models, setModels] = useState<Models | null>(null);
  const [credentials, setCredentials] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Models>("/models").then(setModels);
  }, []);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      if (ok) setMsg(ok);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page narrow">
      <h1>Configurações</h1>

      <section className="card">
        <div className="card-head"><b>Higgsfield</b><span className="muted small">chave da API · os gastos caem na sua conta</span></div>
        {me.hf.connected ? (
          <div className="row gap wrap">
            <div>
              <div><span className={`dot ${me.hf.status === "ok" ? "ok" : "warn"}`} /> <b>{me.hf.source === "owner" ? "Chave do sistema" : `Chave ${me.hf.hint}`}</b></div>
              <div className="muted small">{STATUS_TEXT[me.hf.status ?? "unchecked"]}{me.hf.checkedAt ? ` · verificada em ${new Date(me.hf.checkedAt).toLocaleString("pt-BR")}` : ""}</div>
              {me.hf.lastError && <div className="error small">{me.hf.lastError}</div>}
            </div>
            <div className="push" />
            <button className="btn" disabled={busy} onClick={() => run(() => api("/hf-key/check", { method: "POST" }), "Verificado.")}>Verificar</button>
            {me.hf.source === "own" && (
              <button className="link" disabled={busy} onClick={() => run(() => api("/hf-key", { method: "DELETE" }))}>Desconectar</button>
            )}
          </div>
        ) : (
          <p className="muted">Nenhuma chave conectada.</p>
        )}
        <details open={!me.hf.connected || me.hf.source === "owner"}>
          <summary>{me.hf.source === "own" ? "Trocar chave" : "Conectar minha chave"}</summary>
          <ol className="muted small steps">
            <li>Entre no console da API do Higgsfield e crie uma API key.</li>
            <li>Adicione saldo (a API é pré-paga em dólar, separada da assinatura do app).</li>
            <li>Cole aqui no formato <code>KEY_ID:KEY_SECRET</code>.</li>
          </ol>
          <div className="row gap">
            <input type="password" placeholder="KEY_ID:KEY_SECRET" value={credentials} onChange={(e) => setCredentials(e.target.value)} autoComplete="off" />
            <button className="btn primary" disabled={busy || !credentials}
              onClick={() => run(async () => { await api("/hf-key", { method: "PUT", body: { credentials } }); setCredentials(""); }, "Chave salva.")}>
              Salvar
            </button>
          </div>
          <p className="muted small">A chave fica criptografada no servidor e nunca volta para o navegador.</p>
        </details>
        {msg && <div className="small">{msg}</div>}
      </section>

      <section className="card">
        <div className="card-head"><b>Sua conta</b><span className="muted small">{me.email}</span></div>
        <div className="muted small">Gasto estimado: hoje US$ {me.usage.todayUsd.toFixed(2)} · mês US$ {me.usage.monthUsd.toFixed(2)} (valor do /estimate do Higgsfield)</div>
      </section>

      <section className="card">
        <div className="card-head"><b>Modelos</b><span className="muted small">edite em server/models.ts</span></div>
        <table className="table">
          <thead><tr><th>Etapa</th><th>Modelo</th><th>Limites</th><th>Preço de tabela</th></tr></thead>
          <tbody>
            {models?.image.map((m) => (
              <tr key={m.id}><td>Criar imagem</td><td><b>{m.label}</b><div className="muted small mono">{m.id}</div></td><td className="small">4 opções</td><td className="small muted">via /estimate</td></tr>
            ))}
            {models?.video.map((m) => (
              <tr key={m.id}>
                <td>Troca de personagem</td>
                <td><b>{m.label}</b><div className="muted small">{m.note}</div></td>
                <td className="small">{m.minSeconds}–{m.maxSeconds} s · {m.resolutions.join(", ")}</td>
                <td className="small mono">{m.listUsdPerSecond ? Object.entries(m.listUsdPerSecond).map(([r, v]) => `${r}: $${v}/s`).join(" · ") : "via /estimate"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
