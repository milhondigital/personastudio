import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, usd, type Me } from "./api";
import Login from "./pages/Login";
import Studio from "./pages/Studio";
import Characters from "./pages/Characters";
import Queue from "./pages/Queue";
import Gallery from "./pages/Gallery";
import Settings from "./pages/Settings";

const MeCtx = createContext<{ me: Me; refresh: () => void } | null>(null);
export const useMe = () => useContext(MeCtx)!;

export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refresh = useCallback(() => {
    api<Me>("/me").then(setMe).catch(() => setMe(null));
  }, []);

  useEffect(() => {
    refresh();
    const out = () => setMe(null);
    window.addEventListener("logged-out", out);
    const t = setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener("logged-out", out);
      clearInterval(t);
    };
  }, [refresh]);

  if (me === undefined) return <div className="center muted">Carregando…</div>;
  if (me === null) return <Login onDone={refresh} />;

  return (
    <MeCtx.Provider value={{ me, refresh }}>
      <TopBar />
      <HfBanner />
      <main>
        <Routes>
          <Route path="/" element={<Studio />} />
          <Route path="/personagens" element={<Characters />} />
          <Route path="/fila" element={<Queue />} />
          <Route path="/galeria" element={<Gallery />} />
          <Route path="/configuracoes" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </MeCtx.Provider>
  );
}

function TopBar() {
  const { me } = useMe();
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    window.dispatchEvent(new Event("logged-out"));
  };
  const hfClass = !me.hf.connected ? "pill bad" : me.hf.status === "ok" ? "pill ok" : "pill warn";
  return (
    <header className="topbar">
      <span className="brand">Persona<b>Studio</b></span>
      <nav>
        <NavLink to="/" end>Estúdio</NavLink>
        <NavLink to="/personagens">Personagens</NavLink>
        <NavLink to="/fila">Fila</NavLink>
        <NavLink to="/galeria">Galeria</NavLink>
        <NavLink to="/configuracoes">Configurações</NavLink>
      </nav>
      <div className="topbar-right">
        <span className="muted small">Hoje <b className="mono">{usd(me.usage.todayUsd)}</b></span>
        <span className="muted small">Mês <b className="mono">{usd(me.usage.monthUsd)}</b></span>
        <NavLink to="/configuracoes" className={hfClass}>
          Higgsfield {me.hf.connected ? (me.hf.status === "ok" ? "conectado" : "verificar") : "desconectado"}
        </NavLink>
        <button className="link" onClick={logout}>Sair</button>
      </div>
    </header>
  );
}

function HfBanner() {
  const { me } = useMe();
  const nav = useNavigate();
  let msg: string | null = null;
  if (!me.hf.connected) msg = "Conecte sua chave da API do Higgsfield para gerar personagens e vídeos.";
  else if (me.hf.status === "no_funds") msg = "Sua conta da API do Higgsfield está sem saldo. Adicione créditos e clique em Verificar.";
  else if (me.hf.status === "invalid") msg = "Sua chave do Higgsfield foi recusada. Gere uma nova e cole em Configurações.";
  if (!msg) return null;
  return (
    <div className="banner">
      <span>{msg}</span>
      <button className="btn small" onClick={() => nav("/configuracoes")}>Abrir Configurações</button>
    </div>
  );
}
