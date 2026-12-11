import { useEffect, useState } from "react";
import { api, type Job, type Models } from "../api";
import { JobCard } from "../components/JobCard";
import { Modal } from "../components/Modal";

export default function Gallery() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [models, setModels] = useState<Models | null>(null);
  const [q, setQ] = useState("");
  const [model, setModel] = useState("");
  const [fav, setFav] = useState(false);
  const [compare, setCompare] = useState<number[]>([]);
  const [showCompare, setShowCompare] = useState(false);

  const load = () => {
    const p = new URLSearchParams({ status: "completed", q, model, favorites: fav ? "1" : "" });
    api<Job[]>(`/jobs?${p}`).then(setJobs);
  };
  useEffect(() => {
    api<Models>("/models").then(setModels);
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, model, fav]);

  const toggle = (id: number) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Galeria</h1>
        <input className="search" placeholder="Buscar personagem ou vídeo" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">Todos os modelos</option>
          {models?.video.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <label className="row gap small">
          <span className="switch"><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /><span /></span>
          Só favoritos
        </label>
        <div className="push" />
        {compare.length >= 2 ? (
          <button className="btn primary" onClick={() => setShowCompare(true)}>Comparar {compare.length}</button>
        ) : (
          <span className="muted small">Marque ✓ em 2 ou mais para comparar</span>
        )}
      </div>
      {!jobs.length ? (
        <div className="empty card">
          <b>Nenhum vídeo pronto ainda</b>
          <p className="muted">Cada vídeo pronto fica disponível para baixar por um tempo limitado. Baixe os que quiser guardar.</p>
        </div>
      ) : (
        <div className="gallery">
          {jobs.map((j) => (
            <div key={j.id} className="gallery-item">
              <label className="check"><input type="checkbox" checked={compare.includes(j.id)} onChange={() => toggle(j.id)} /> ✓</label>
              <JobCard job={j} onChange={load} />
            </div>
          ))}
        </div>
      )}
      {showCompare && (
        <Modal title="Comparar" wide onClose={() => setShowCompare(false)}>
          <div className="compare">
            {jobs.filter((j) => compare.includes(j.id)).map((j) => (
              <div key={j.id}>
                <video src={j.resultUrl!} controls autoPlay muted loop />
                <div className="small muted">{j.characterName} · {j.model} · {j.resolution}</div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
