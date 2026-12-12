import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type Character, type Models } from "../api";
import { CharacterTile } from "../components/CharacterGrid";
import { Modal } from "../components/Modal";
import { usePoll } from "../components/usePoll";

interface Folder {
  id: number;
  name: string;
}

export default function Characters() {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<Character[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState<number | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const creating = params.get("novo") === "1";

  const load = useCallback(() => {
    api<Character[]>("/characters").then(setList);
    api<Folder[]>("/folders").then(setFolders);
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(
    () => list.filter((c) => (folder === "all" || c.folderId === folder) && c.name.toLowerCase().includes(q.toLowerCase())),
    [list, folder, q],
  );

  const newFolder = async () => {
    const name = prompt("Nome da pasta");
    if (name) await api("/folders", { body: { name } }).then(load);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Personagens <span className="muted">{list.length}</span></h1>
        <input className="search" placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="push" />
        <button className="btn primary" onClick={() => setParams({ novo: "1" })}>+ Criar personagem</button>
      </div>
      <div className="chips">
        <button className={folder === "all" ? "chip on" : "chip"} onClick={() => setFolder("all")}>Todos {list.length}</button>
        {folders.map((f) => (
          <button key={f.id} className={folder === f.id ? "chip on" : "chip"} onClick={() => setFolder(f.id)}
            onDoubleClick={() => confirm(`Apagar a pasta "${f.name}"? Os personagens continuam.`) && api(`/folders/${f.id}`, { method: "DELETE" }).then(load)}>
            {f.name} {list.filter((c) => c.folderId === f.id).length}
          </button>
        ))}
        <button className="chip dashed" onClick={newFolder}>+ Nova pasta</button>
      </div>
      {!list.length ? (
        <div className="empty card">
          <b>Nenhum personagem ainda</b>
          <p className="muted">Crie por descrição (o Higgsfield gera opções) ou envie fotos de um personagem seu.</p>
        </div>
      ) : (
        <div className="grid-md">
          {shown.map((c) => <CharacterTile key={c.id} c={c} onClick={() => setOpen(c.id)} />)}
        </div>
      )}
      {creating && <CreateCharacter folders={folders} onClose={() => setParams({})} onSaved={() => { setParams({}); load(); }} />}
      {open && <CharacterDetail id={open} folders={folders} onClose={() => setOpen(null)} onChange={load} />}
    </div>
  );
}

interface Draft {
  id: number;
  status: string;
  error: string | null;
  url: string | null;
}

function CreateCharacter({ folders, onClose, onSaved }: { folders: Folder[]; onClose: () => void; onSaved: () => void }) {
  const [tab, setTab] = useState<"describe" | "upload">("describe");
  const [models, setModels] = useState<Models | null>(null);
  const [description, setDescription] = useState("");
  const [style, setStyle] = useState("caricatura");
  const [imageModel, setImageModel] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState("");
  const [folderId, setFolderId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Models>("/models").then(setModels);
  }, []);

  usePoll(() => {
    if (batchId) api<Draft[]>(`/drafts/${batchId}`).then(setDrafts);
  }, 3000, [batchId]);

  const generating = drafts.some((d) => ["pending", "queued", "running"].includes(d.status));

  const generate = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await api<{ batchId: string }>("/drafts", { body: { description, style, model: imageModel || undefined, count: 4 } });
      setDrafts([]);
      setPicked([]);
      setBatchId(r.batchId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("name", name);
      fd.append("description", description);
      if (folderId) fd.append("folderId", folderId);
      if (tab === "describe") fd.append("draftJobIds", picked.join(","));
      else files.forEach((f) => fd.append("images", f));
      await api("/characters", { body: fd });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const canSave = name.trim() && (tab === "describe" ? picked.length > 0 : files.length > 0);

  return (
    <Modal title="Criar personagem" onClose={onClose} wide>
      <div className="chips">
        <button className={tab === "describe" ? "chip on" : "chip"} onClick={() => setTab("describe")}>Descrever (gera com IA)</button>
        <button className={tab === "upload" ? "chip on" : "chip"} onClick={() => setTab("upload")}>Enviar fotos</button>
      </div>

      {tab === "describe" ? (
        <>
          <textarea rows={3} placeholder="Ex.: homem de 40 anos, bigode enorme ruivo, franja reta, terno xadrez marrom" value={description} onChange={(e) => setDescription(e.target.value)} />
          <div className="row gap">
            <select value={style} onChange={(e) => setStyle(e.target.value)}>
              {models?.styles.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            {models && models.image.length > 1 && (
              <select value={imageModel} onChange={(e) => setImageModel(e.target.value)}>
                {models.image.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            )}
            <button className="btn" disabled={busy || generating || description.trim().length < 5} onClick={generate}>
              {generating ? "Gerando opções…" : drafts.length ? "Gerar de novo" : "Gerar 4 opções"}
            </button>
          </div>
          {drafts.length > 0 && (
            <>
              <p className="muted small">Clique nas opções que quer guardar (pode escolher várias: viram as imagens do personagem).</p>
              <div className="drafts">
                {drafts.map((d) => (
                  <button key={d.id} className={`draft ${picked.includes(d.id) ? "selected" : ""}`} disabled={!d.url}
                    onClick={() => setPicked((p) => (p.includes(d.id) ? p.filter((x) => x !== d.id) : [...p, d.id]))}>
                    {d.url ? <img src={d.url} alt="" /> : d.error ? <span className="error small">{d.error}</span> : <div className="spinner" />}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <p className="muted small">Envie 1 a 8 fotos do personagem (frente, perfil, 3/4). Use só imagens que você tem direito de usar.</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 8))} />
          <div className="drafts">
            {files.map((f) => <img key={f.name} src={URL.createObjectURL(f)} alt="" className="draft" />)}
          </div>
        </>
      )}

      <div className="row gap">
        <input placeholder="Nome do personagem" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
          <option value="">Sem pasta</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button className="btn primary" disabled={!canSave || busy} onClick={save}>Salvar</button>
      </div>
      {error && <div className="error">{error}</div>}
    </Modal>
  );
}

function CharacterDetail({ id, folders, onClose, onChange }: { id: number; folders: Folder[]; onClose: () => void; onChange: () => void }) {
  const [c, setC] = useState<any>(null);
  const load = useCallback(() => api(`/characters/${id}`).then(setC), [id]);
  useEffect(() => {
    load();
  }, [load]);

  const patch = (body: object) => api(`/characters/${id}`, { method: "PATCH", body }).then(() => { load(); onChange(); });
  const addImages = async (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    Array.from(list).forEach((f) => fd.append("images", f));
    await api(`/characters/${id}/images`, { body: fd }).catch((e) => alert(e.message));
    load();
    onChange();
  };

  if (!c) return null;
  return (
    <Modal title={c.name} onClose={onClose} wide>
      <div className="drafts">
        {c.images.map((img: { id: number; url: string }) => (
          <div key={img.id} className="draft">
            <img src={img.url} alt="" />
            <button className="img-del" title="Remover imagem"
              onClick={() => confirm("Remover esta imagem?") && api(`/character-images/${img.id}`, { method: "DELETE" }).then(() => { load(); onChange(); })}>✕</button>
          </div>
        ))}
        <label className="draft add">
          + Adicionar
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => addImages(e.target.files)} />
        </label>
      </div>
      <div className="row gap">
        <button className="btn" onClick={() => { const n = prompt("Novo nome", c.name); if (n) patch({ name: n }); }}>Renomear</button>
        <button className="btn" onClick={() => patch({ favorite: !c.favorite })}>{c.favorite ? "★ Favorito" : "☆ Favoritar"}</button>
        <select value={c.folder_id ?? ""} onChange={(e) => patch({ folderId: e.target.value || null })}>
          <option value="">Sem pasta</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <div className="push" />
        <button className="link danger" onClick={() => confirm(`Apagar ${c.name}?`) && api(`/characters/${id}`, { method: "DELETE" }).then(() => { onChange(); onClose(); })}>
          Apagar personagem
        </button>
      </div>
    </Modal>
  );
}
