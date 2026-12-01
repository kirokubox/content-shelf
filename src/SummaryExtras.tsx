import { LogPhotos } from "./LogPhotos";
import { Stars } from "./Screen";
import type { MonthWork, PeriodExtras } from "./summaryLogic";
import type { Work } from "./types";

/** どこでの帯に使う色（評価を連想させない中立色。多い順に割り当て、6つ目以降は「ほか」にまとめる） */
const PLACE_COLORS = ["#5C6BC0", "#26A69A", "#FFB300", "#8D6E63", "#EC407A"];

/** 星が高かったもの：題名・星と、感想の最初の一言（v1.3.0。数ではなく、何が良かったかを思い出す） */
export function TopRatedList({ topRated, workOf, notes, onOpen }: { topRated: MonthWork[]; workOf: Map<string, Work>; notes: Map<string, string>; onOpen: (work: Work) => void }) {
  if (topRated.length === 0) return null;
  return (
    <section className="card">
      <h2>星が高かったもの</h2>
      <ul className="month-top">
        {topRated.map((m) => {
          const work = workOf.get(m.workId);
          if (!work) return null;
          const note = notes.get(m.workId);
          return (
            <li key={m.workId}>
              <button type="button" className="month-top-row" onClick={() => onOpen(work)}>
                <span className="month-top-main">
                  <span className="month-top-title">{work.title}</span>
                  {note && <span className="month-top-note">{note}</span>}
                </span>
                <Stars value={m.rating} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 写真の壁：記録の写真を新しい順に並べる。押すとその作品を開く（v1.3.0） */
export function PhotoWall({ photos, workOf, onOpen }: { photos: PeriodExtras["photos"]; workOf: Map<string, Work>; onOpen: (work: Work) => void }) {
  if (photos.length === 0) return null;
  const workByPhoto = new Map(photos.map((p) => [p.photoId, p.workId]));
  return (
    <section className="card">
      <h2>写真</h2>
      <LogPhotos
        ids={photos.map((p) => p.photoId)}
        onOpenPhoto={(id) => {
          const work = workOf.get(workByPhoto.get(id) ?? "");
          if (work) onOpen(work);
        }}
      />
    </section>
  );
}

/** どこで：記録の場所（無ければ視聴手段）の割合を1本の帯で（v1.3.0） */
export function PlaceBar({ places }: { places: PeriodExtras["places"] }) {
  if (places.length === 0) return null;
  const head = places.slice(0, PLACE_COLORS.length);
  const rest = places.slice(PLACE_COLORS.length).reduce((a, p) => a + p.count, 0);
  const rows = [...head.map((p, i) => ({ ...p, color: PLACE_COLORS[i] })), ...(rest > 0 ? [{ label: "ほか", count: rest, color: "#B0BEC5" }] : [])];
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <section className="card">
      <h2>どこで</h2>
      <div className="place-bar" role="img" aria-label={rows.map((r) => `${r.label} ${r.count}件`).join("、")}>
        {rows.map((r) => <span key={r.label} style={{ width: `${(r.count / total) * 100}%`, background: r.color }} />)}
      </div>
      <ul className="place-legend">
        {rows.map((r) => <li key={r.label}><i style={{ background: r.color }} />{r.label} {r.count}</li>)}
      </ul>
    </section>
  );
}
