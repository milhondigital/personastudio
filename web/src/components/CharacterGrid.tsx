import type { Character } from "../api";

export function CharacterTile({ c, selected, onClick, size = "md" }: { c: Character; selected?: boolean; onClick?: () => void; size?: "sm" | "md" }) {
  return (
    <button className={`tile ${size} ${selected ? "selected" : ""}`} onClick={onClick} title={c.name}>
      {c.cover ? <img src={c.cover} alt="" loading="lazy" /> : <div className="tile-empty">sem imagem</div>}
      {c.favorite && <span className="tile-star">★</span>}
      <span className="tile-label">
        <b>{c.name}</b>
        {size === "md" && <small>{c.imageCount} {c.imageCount === 1 ? "imagem" : "imagens"}</small>}
      </span>
    </button>
  );
}
