import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, usd, type Character, type Job, type Models } from "../api";
import { CharacterTile } from "../components/CharacterGrid";
import { JobCard } from "../components/JobCard";
import { usePoll } from "../components/usePoll";
import { useMe } from "../App";

interface Upload {
  upload: string;
  url: string;
  seconds: number;
  width: number;
  height: number;
}

export default function Studio() {
  const { me, refresh } = useMe();
  const nav = useNavigate();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [models, setModels] = useState<Models | null>(null);
  const [q, setQ] = useState("");
  const [onlyFav, setOnlyFav] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [videos, setVideos] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(0);
  const [link, setLink] = useState("");
  const [modelId, setModelId] = useState("");
  const [resolution, setResolution] = useState("");
  const [usePrompt, setUsePrompt] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessionIds, setSessionIds] = useState<number[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Character[]>("/characters").then(setCharacters);
    api<Models>("/models").then((m) => {
      setModels(m);
      setModelId(m.video[0]?.id ?? "");
      setResolution(m.video[0]?.resolutions.at(-1) ?? "");
    });
  }, []);

  const model = models?.video.find((m) => m.id === modelId);
  useEffect(() => {
    if (model && !model.resolutions.includes(resolution)) setResolution(model.resolutions.at(-1)!);
  }, [model, resolution]);

  usePoll(() => {
    if (!sessionIds.length) return;
    api<Job[]>("/jobs").then((all) => {
      setJobs(all.filter((j) => sessionIds.includes(j.id)));
      if (all.some((j) => sessionIds.includes(j.id) && j.status === "completed")) refresh();
    });
  }, 3000, [sessionIds.join(",")]);

  const shown = useMemo(
    () => characters.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()) && (!onlyFav || c.favorite)),
    [characters, q, onlyFav],
  );

  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const uploadFiles = async (files: FileList | File[]) => {
    setError("");
    for (const f of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const fd = new FormData();
        fd.append("video", f);
        const v = await api<Upload>("/uploads/video", { body: fd });
        setVideos((vs) => [...vs, v]);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const fromLink = async () => {
    if (!link) return;
    setError("");
    setUploading((n) => n + 1);
    try {
      const v = await api<Upload>("/uploads/link", { body: { url: link } });
      setVideos((vs) => [...vs, v]);
      setLink("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading((n) => n - 1);
    }
  };

  // Estimativa de tabela (o valor exato vem do /estimate do Higgsfield na hora do envio).
  const estimate = useMemo(() => {
    if (!model?.listUsdPerSecond || !videos.length || !selected.length) return null;
    const rate = model.listUsdPerSecond[resolution] ?? 0;
    const secs = videos.reduce((s, v) => s + v.seconds * 2, 0); // cobra entrada + saída
    return rate * secs * selected.length;
  }, [model, resolution, videos, selected]);

  const tooShort = model ? videos.filter((v) => v.seconds < model.minSeconds) : [];
  const ready = selected.length > 0 && videos.length > 0 && !!model && me.hf.connected && !tooShort.length;

  const generate = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ ids: number[] }>("/jobs", {
        body: { characterIds: selected, uploads: videos.map((v) => v.upload), model: modelId, resolution, prompt: usePrompt ? prompt : "" },
      });
      setSessionIds((s) => [...r.ids, ...s]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && generate();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      className="studio"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
      }}
    >
      <section className="panel">
        <PanelHead n={1} title="Personagem" hint={selected.length ? `${selected.length} escolhido(s)` : "clique para escolher"} />
        <div className="panel-body">
          <input placeholder="Buscar personagem" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips">
            <button className={!onlyFav ? "chip on" : "chip"} onClick={() => setOnlyFav(false)}>Todos</button>
            <button className={onlyFav ? "chip on" : "chip"} onClick={() => setOnlyFav(true)}>★ Favoritos</button>
          </div>
          <div className="grid-sm scroll">
            <button className="tile sm create" onClick={() => nav("/personagens?novo=1")}>
              <span className="plus">+</span>Criar
            </button>
            {shown.map((c) => (
              <CharacterTile key={c.id} c={c} size="sm" selected={selected.includes(c.id)} onClick={() => toggle(c.id)} />
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <PanelHead n={2} title="Vídeo base" hint="arraste para a janela" />
        <div className="panel-body">
          <button className="dropzone" onClick={() => fileRef.current?.click()}>
            <b>+ Solte ou escolha vídeos de 4 a 60 s</b>
            <span className="muted small">MP4, MOV ou WEBM, até 300 MB</span>
          </button>
          <input ref={fileRef} type="file" accept="video/*" multiple hidden onChange={(e) => e.target.files && uploadFiles(e.target.files)} />
          <div className="row gap">
            <input placeholder="Link do TikTok ou Instagram" value={link} onChange={(e) => setLink(e.target.value)} />
            <button className="btn" onClick={fromLink} disabled={!link}>Baixar</button>
          </div>
          {uploading > 0 && <div className="muted small">Enviando {uploading} vídeo(s)…</div>}
          <div className="scroll video-list">
            {videos.map((v) => (
              <div key={v.upload} className="video-item">
                <video src={v.url} muted controls preload="metadata" />
                <div className="row between small">
                  <span className="muted">
                    {v.seconds.toFixed(1)} s · {v.width}×{v.height}
                    {model && v.seconds > model.maxSeconds && ` · vai em ${Math.ceil(v.seconds / model.maxSeconds - 1e-6)} partes`}
                  </span>
                  <button className="link" onClick={() => setVideos((vs) => vs.filter((x) => x !== v))}>Remover</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <PanelHead n={3} title="Gerar" />
        <div className="panel-body">
          <label className="field">
            <span>Modelo</span>
            <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
              {models?.video.map((m) => (
                <option key={m.id} value={m.id}>{m.label} ({m.maxSeconds} s por parte)</option>
              ))}
            </select>
          </label>
          {model && (
            <p className="muted small">
              {model.note} Vídeos com mais de {model.maxSeconds} s são divididos em partes iguais, gerados separadamente e
              juntados no final com o áudio original.
            </p>
          )}
          <label className="field">
            <span>Resolução</span>
            <div className="chips">
              {model?.resolutions.map((r) => (
                <button key={r} className={r === resolution ? "chip on" : "chip"} onClick={() => setResolution(r)}>{r}</button>
              ))}
            </div>
          </label>
          <div className="box">
            <div className="row between">
              <b className="small upper">Prompt</b>
              <label className="switch">
                <input type="checkbox" checked={usePrompt} onChange={(e) => setUsePrompt(e.target.checked)} />
                <span />
              </label>
            </div>
            {usePrompt ? (
              <textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Instruções extras para a troca (opcional)" />
            ) : (
              <p className="muted small">Desligado: usa o padrão do modelo (mantém movimento, câmera, fundo e luz).</p>
            )}
          </div>
          <div className="spacer" />
          {error && <div className="error">{error}</div>}
          {tooShort.length > 0 && <div className="error">Há vídeo com menos de {model?.minSeconds} s.</div>}
          <div className="muted small">
            {!me.hf.connected
              ? "Conecte o Higgsfield em Configurações."
              : !selected.length || !videos.length
                ? "Escolha o personagem (1) e o vídeo (2)."
                : `${selected.length * videos.length} vídeo(s) · estimativa ${estimate != null ? "≈ " + usd(estimate) : "na hora do envio"}`}
          </div>
          <button className="btn primary big" disabled={!ready || busy} onClick={generate}>
            {busy ? "Enviando…" : "Gerar"} <kbd>Ctrl+↵</kbd>
          </button>
        </div>
      </section>

      <section className="panel">
        <PanelHead n={4} title="Resultados" right={<Link to="/galeria">Galeria →</Link>} />
        <div className="panel-body scroll">
          {!jobs.length ? (
            <div className="empty">
              <b>Nada gerado ainda</b>
              <p className="muted">Os vídeos aparecem aqui assim que você clicar em Gerar, com o progresso de cada um.</p>
            </div>
          ) : (
            jobs.map((j) => <JobCard key={j.id} job={j} compact onChange={() => setSessionIds((s) => [...s])} />)
          )}
        </div>
      </section>
    </div>
  );
}

function PanelHead({ n, title, hint, right }: { n: number; title: string; hint?: string; right?: React.ReactNode }) {
  return (
    <div className="panel-head">
      <span className="step">{n}</span>
      <b>{title}</b>
      <span className="muted small push">{hint}</span>
      {right}
    </div>
  );
}
