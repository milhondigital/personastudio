import { api, STATUS_LABEL, usd, type Job } from "../api";

export function JobCard({ job, onChange, compact }: { job: Job; onChange: () => void; compact?: boolean }) {
  const act = (path: string, method = "POST", body?: unknown) =>
    api(`/jobs/${job.id}${path}`, { method, body }).then(onChange).catch((e) => alert(e.message));
  const running = ["pending", "queued", "running"].includes(job.status);
  const failed = ["failed", "nsfw", "canceled"].includes(job.status);
  return (
    <div className={`job ${compact ? "compact" : ""}`}>
      <div className="job-media">
        {job.resultUrl ? (
          <video src={job.resultUrl} controls preload="metadata" />
        ) : job.inputUrl ? (
          <video src={job.inputUrl} muted preload="metadata" className={running ? "dim" : ""} />
        ) : null}
        {running && <div className="spinner" />}
      </div>
      <div className="job-info">
        <div className="row between">
          <b>{job.characterName ?? "Personagem"}</b>
          <span className={`status s-${job.status}`}>{STATUS_LABEL[job.status]}</span>
        </div>
        <div className="muted small">
          {job.model} · {job.resolution} · {job.inputSeconds?.toFixed(0)} s{job.parts > 0 ? ` · ${job.parts} partes` : ""} · {usd(job.estUsd)}
        </div>
        {running && job.progress && <div className="small warn-text">{job.progress}</div>}
        {job.error && <div className={failed ? "error small" : "muted small"}>{job.error}</div>}
        {job.expiresAt && (
          <div className="muted small">Disponível até {new Date(job.expiresAt).toLocaleDateString("pt-BR")}</div>
        )}
        <div className="row gap">
          {job.resultUrl && (
            <a className="btn small" href={job.resultUrl} download={`${job.characterName ?? "video"}-${job.id}.mp4`}>Baixar</a>
          )}
          {job.status === "completed" && (
            <button className="btn small" onClick={() => act("", "PATCH", { favorite: !job.favorite })}>{job.favorite ? "★ Favorito" : "☆ Favoritar"}</button>
          )}
          {(job.status === "pending" || job.status === "queued") && <button className="btn small" onClick={() => act("/cancel")}>Cancelar</button>}
          {failed && <button className="btn small" onClick={() => act("/retry")}>Tentar de novo</button>}
          {!running && !compact && (
            <button className="link small" onClick={() => confirm("Apagar este vídeo?") && act("", "DELETE")}>Apagar</button>
          )}
        </div>
      </div>
    </div>
  );
}
