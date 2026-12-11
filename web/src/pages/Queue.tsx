import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type Job } from "../api";
import { JobCard } from "../components/JobCard";
import { usePoll } from "../components/usePoll";

const TABS = [
  ["running", "Rodando"],
  ["failed", "Com erro"],
  ["completed", "Prontos"],
  ["all", "Todos"],
] as const;

export default function Queue() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("running");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const load = () => api<Job[]>(`/jobs?status=${tab}`).then(setJobs);
  usePoll(load, 3000, [tab]);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Fila</h1>
        <div className="chips">
          {TABS.map(([id, label]) => (
            <button key={id} className={tab === id ? "chip on" : "chip"} onClick={() => { setJobs(null); setTab(id); }}>{label}</button>
          ))}
        </div>
      </div>
      {jobs && !jobs.length ? (
        <div className="empty card">
          <b>{tab === "running" ? "Nada rodando agora" : "Nada por aqui"}</b>
          <p className="muted">Gere vídeos no Estúdio. Eles aparecem aqui com o progresso de cada etapa.</p>
          <Link className="btn primary" to="/">Ir para o Estúdio</Link>
        </div>
      ) : (
        <div className="job-list">{jobs?.map((j) => <JobCard key={j.id} job={j} onChange={load} />)}</div>
      )}
    </div>
  );
}
