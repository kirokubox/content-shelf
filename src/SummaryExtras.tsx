import { useState } from "react";
import { Icon } from "./Icon";
import { LogPhotos } from "./LogPhotos";
import { Stars } from "./Screen";
import { HIGHLIGHT_FOLD } from "./summaryLogic";
import type { MonthWork, PeriodExtras, RatingSpread } from "./summaryLogic";
import type { Work } from "./types";

/** どこでの帯に使う色（評価を連想させない中立色。多い順に割り当て、6つ目以降は「ほか」にまとめる） */
const PLACE_COLORS = ["#5C6BC0", "#26A69A", "#FFB300", "#8D6E63", "#EC407A"];

/** 1行：題名・感想の最初の一言・星。押すと作品を開く */
function RatedRow({ m, workOf, notes, onOpen }: { m: MonthWork; workOf: Map<string, Work>; notes: Map<string, string>; onOpen: (work: Work) => void }) {
  const work = workOf.get(m.workId);
  if (!work) return null;
  const note = notes.get(m.workId);
  return (
    <li>
      <button type="button" className="month-top-row" onClick={() => onOpen(work)}>
        <span className="month-top-main">
          <span className="month-top-title">{work.title}</span>
          {note && <span className="month-top-note">{note}</span>}
        </span>
        <Stars value={m.rating} />
      </button>
    </li>
  );
}

/** 星が高かったもの：題名・星と、感想の最初の一言（v1.3.0）。
 *  v1.4.0：上限で切らず全部。最初は5件だけ見せて、残りは「あと○件」で開く */
export function TopRatedList({ topRated, workOf, notes, onOpen }: { topRated: MonthWork[]; workOf: Map<string, Work>; notes: Map<string, string>; onOpen: (work: Work) => void }) {
  const [open, setOpen] = useState(false);
  if (topRated.length === 0) return null;
  const shown = open ? topRated : topRated.slice(0, HIGHLIGHT_FOLD);
  const rest = topRated.length - HIGHLIGHT_FOLD;
  return (
    <section className="card">
      <h2>星が高かったもの</h2>
      <ul className="month-top">
        {shown.map((m) => <RatedRow key={m.workId} m={m} workOf={workOf} notes={notes} onOpen={onOpen} />)}
      </ul>
      {rest > 0 && (
        <button type="button" className="fold-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "たたむ" : `あと${rest}件`}
          <Icon name={open ? "chevron-up" : "chevron-down"} size={16} />
        </button>
      )}
    </section>
  );
}

/** 合わなかったもの（v1.4.0）：★2以下、最大3件。眺める画面の空気を下げないよう、最初は閉じておく */
export function LowRatedList({ lowRated, workOf, notes, onOpen }: { lowRated: MonthWork[]; workOf: Map<string, Work>; notes: Map<string, string>; onOpen: (work: Work) => void }) {
  const [open, setOpen] = useState(false);
  if (lowRated.length === 0) return null;
  return (
    <section className="card list-card">
      <button type="button" className="list-head link-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h2>合わなかったもの（{lowRated.length}作品）</h2>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={18} />
      </button>
      {open && (
        <ul className="month-top low-rated">
          {lowRated.map((m) => <RatedRow key={m.workId} m={m} workOf={workOf} notes={notes} onOpen={onOpen} />)}
        </ul>
      )}
    </section>
  );
}

/** 星の付き方の色：良し悪しを感じさせない、同じ色の濃さだけの違い（★1が薄く、★5が濃い） */
const RATING_COLORS = ["#C5CAE9", "#9FA8DA", "#7986CB", "#5C6BC0", "#3949AB"];

/** 星の付き方（v1.4.0）：その期間の作品の星の件数を1本の帯で。星の無い作品は帯に入れず、下に添える */
export function RatingBar({ spread }: { spread: RatingSpread }) {
  const rows = spread.counts.map((count, i) => ({ label: `★${i + 1}`, count, color: RATING_COLORS[i] })).filter((r) => r.count > 0);
  if (rows.length === 0) return null;
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <section className="card">
      <h2>星の付き方</h2>
      <div className="place-bar" role="img" aria-label={rows.map((r) => `${r.label} ${r.count}作品`).join("、")}>
        {rows.map((r) => <span key={r.label} style={{ width: `${(r.count / total) * 100}%`, background: r.color }} />)}
      </div>
      <ul className="place-legend">
        {rows.map((r) => <li key={r.label}><i style={{ background: r.color }} />{r.label} {r.count}作品</li>)}
      </ul>
      {spread.unrated > 0 && <p className="muted small rating-unrated">星なし {spread.unrated}作品</p>}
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
