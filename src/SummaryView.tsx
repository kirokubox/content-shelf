import { useListState } from "./navigation";
// 集計タブ＝まとめ（v1.4.0）：月／年の2つ。今までの「月のまとめ」「年のまとめ」の中身を、別画面ではなくここに出す。
// 今週はホームの1行へ、累計は年の画面のいちばん下の「これまで」へ移した。
import { ScrollChips } from "./ScrollChips";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmSheet } from "./BottomSheet";
import { CoverImg } from "./CoverImg";
import { MEDIUM_LABEL } from "./constants";
import { COVER_SHEET_LIMIT, buildCoverSheet } from "./coverSheet";
import { formatDate } from "./dateUtils";
import { downloadBlob } from "./fileUtils";
import { Icon } from "./Icon";
import { visibleFilterMedia } from "./mediaPrefs";
import { LowRatedList, PhotoWall, PlaceBar, RatingBar, TopRatedList } from "./SummaryExtras";
import {
  TOP_RATED_MIN,
  completedCount,
  soFarText,
  coverSheetTitle,
  lowRated,
  monthLabel,
  monthSummary,
  monthlyCounts,
  ratingSpread,
  recordedYears,
  shiftMonth,
  summarize,
  topRated,
  worksOfMedium,
  yearSummary,
} from "./summaryLogic";
import type { MonthSummary, MonthWork, YearSummary } from "./summaryLogic";
import type { DataSet, Medium, Work } from "./types";
import { MEDIA } from "./types";

/** 年の画像に入る作品の上限（表紙が小さくなりすぎないよう、月より少ない） */
const YEAR_SHEET_LIMIT = 60;

type Mode = "month" | "year";

interface Props {
  data: DataSet;
  today: string;
  enabledMedia: Medium[] | null;
  onOpen: (work: Work) => void;
}

export function SummaryView({ data, today, enabledMedia, onOpen }: Props) {
  const [mode, setMode] = useListState<Mode>("SummaryView.SummaryView.mode", "month");
  const [month, setMonth] = useListState("SummaryView.SummaryView.month", today.slice(0, 7), today.slice(0, 7));
  const [year, setYear] = useListState("SummaryView.SummaryView.year", today.slice(0, 4), today.slice(0, 4));
  // 月／年や、表示する月・年を切り替えたら、画面のいちばん上から見せる（年の棒から月へ移ったときに途中から始まらないように）
  const topRef = useRef<HTMLDivElement>(null);
  const previousPeriod = useRef(mode === "month" ? month : year);
  const shown = mode === "month" ? month : year;
  useEffect(() => {
    if (previousPeriod.current === shown) return;
    previousPeriod.current = shown;
    topRef.current?.closest(".content")?.scrollTo({ top: 0 });
  }, [mode, shown]);
  const showYear = (y: string) => {
    setYear(y);
    setMode("year");
  };
  const showMonth = (m: string) => {
    setMonth(m);
    setMode("month");
  };
  return (
    <>
      <div ref={topRef} className="segmented" role="tablist">
        <button type="button" role="tab" aria-selected={mode === "month"} className={`seg${mode === "month" ? " on" : ""}`} onClick={() => showMonth(mode === "year" && year !== month.slice(0, 4) ? latestMonthOf(year, today) : month)}>
          月
        </button>
        <button type="button" role="tab" aria-selected={mode === "year"} className={`seg${mode === "year" ? " on" : ""}`} onClick={() => showYear(month.slice(0, 4))}>
          年
        </button>
      </div>
      {mode === "month" ? (
        <MonthPanel data={data} month={month} today={today} enabledMedia={enabledMedia} onChangeMonth={setMonth} onOpen={onOpen} />
      ) : (
        <YearPanel data={data} year={year} today={today} enabledMedia={enabledMedia} onChangeYear={setYear} onOpenMonth={showMonth} onOpen={onOpen} />
      )}
      <p className="muted small center">{formatDate(today, today)}時点</p>
    </>
  );
}

/** 年から月の画面へ戻るときの月：今年なら今月、過去の年なら12月 */
function latestMonthOf(year: string, today: string): string {
  return year === today.slice(0, 4) ? today.slice(0, 7) : `${year}-12`;
}

/** 種類のチップ（記録タブと同じ見た目）。その期間に記録がある種類だけ。選んだ種類が無くなったら「すべて」に戻す */
function useMediumFilter(summary: Pick<MonthSummary, "byMedium">, enabledMedia: Medium[] | null) {
  const [medium, setMedium] = useState<Medium | null>(null);
  const media = visibleFilterMedia(summary.byMedium.map((row) => row.medium), enabledMedia);
  const selected = medium !== null && media.includes(medium) ? medium : null;
  useEffect(() => {
    if (medium !== null && !media.includes(medium)) setMedium(null);
  }, [medium, media]);
  return { media, selected, setMedium };
}

/** extra＝種類ではない絞り込みの札（続きタブの「連載」。v1.7.0）。選んでいるあいだは、種類の札は選ばれていない見た目にする */
export function MediumChips({ media, value, onChange, extra, onPeople }: { onPeople?: () => void; media: Medium[]; value: Medium | null; onChange: (m: Medium | null) => void; extra?: { label: string; on: boolean; onToggle: () => void } }) {
  if (media.length < 2 && !extra && !onPeople) return null;
  const extraOn = extra?.on === true;
  return (
    <ScrollChips>
      <button type="button" className={`chip${value === null && !extraOn ? " on" : ""}`} onClick={() => onChange(null)}>
        すべて
      </button>
      {onPeople && <button type="button" className="chip people-link" onClick={onPeople}>人物 〉</button>}
      {media.map((m) => (
        <button key={m} type="button" className={`chip${value === m && !extraOn ? " on" : ""}`} onClick={() => onChange(m)}>
          {MEDIUM_LABEL[m]}
        </button>
      ))}
      {extra && (
        <button type="button" className={`chip${extraOn ? " on" : ""}`} aria-pressed={extraOn} onClick={extra.onToggle}>
          {extra.label}
        </button>
      )}
    </ScrollChips>
  );
}

function Totals({ summary, workCount }: { summary: MonthSummary | YearSummary; workCount: number }) {
  return (
    <section className="card">
      <dl className="summary-sub month-totals">
        <div>
          <dt>作品</dt>
          <dd>{workCount}</dd>
        </div>
        <div>
          <dt>鑑賞</dt>
          <dd>{summary.views}</dd>
        </div>
        <div>
          <dt>進捗</dt>
          <dd>{summary.progress}</dd>
        </div>
        <div>
          <dt>最後まで</dt>
          <dd>{summary.completed}</dd>
        </div>
      </dl>
      {/* 種類ごとは1行に縮めた（v1.3.0）。チップでは絞らない */}
      <p className="muted small summary-media">{summary.byMedium.map((row) => `${MEDIUM_LABEL[row.medium]} ${row.works}`).join("・")}</p>
      <details className="count-help">
        <summary>数え方</summary>
        <p className="muted small">鑑賞は見た・読んだ・遊んだ回数、進捗は続きを記録した回数（まとめて12話まで進めても1回）、最後までは見終えた・読み終えた回数（2回目以降も数えます）。映画は1回見ると、鑑賞と最後までに1つずつ入ります。感想だけの記録は数えません。</p>
      </details>
    </section>
  );
}

/** この期間の作品（表紙の並び）と画像の保存。画像は選んでいる種類に合わせて作る */
function CoverSection({ heading, label, fileKey, works, medium, limit, onOpen }: { heading: string; label: string; fileKey: string; works: Work[]; medium: Medium | null; limit: number; onOpen: (work: Work) => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const title = coverSheetTitle(label, medium ? MEDIUM_LABEL[medium] : null);
  useEffect(() => setMessage(""), [title]);

  const save = async () => {
    setConfirming(false);
    setBusy(true);
    setMessage("");
    try {
      const result = await buildCoverSheet(title, works, limit);
      downloadBlob(`content-shelf-${fileKey}${medium ? `-${medium}` : ""}.png`, result.blob);
      const notes = [`${result.drawn}作品の表紙を画像にしました。`];
      if (result.failed > 0) notes.push(`${result.failed}作品は表紙の画像を読み込めなかったので、題名の表紙にしました。`);
      if (result.omitted > 0) notes.push(`ほか${result.omitted}作品は画像に入れていません。`);
      setMessage(notes.join(""));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "画像を作れませんでした");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>{heading}</h2>
      <ul className="month-grid">
        {works.map((work) => (
          <li key={work.id}>
            <button type="button" className="month-cover" aria-label={work.title} onClick={() => onOpen(work)}>
              <CoverImg work={work} className="month-cover-image" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="secondary-btn month-save" onClick={() => (works.length > limit ? setConfirming(true) : void save())} disabled={busy}>
        <Icon name="download" size={18} /> {busy ? "画像を作っています…" : "表紙の並びを画像で保存"}
      </button>
      {message && <p className="muted small" role="status">{message}</p>}
      <p className="muted small">画像に入るのは「{title}」の見出しと表紙だけです（{limit}作品まで）。表紙の画像が無い作品は、題名の表紙で入ります。</p>
      {confirming && (
        <ConfirmSheet
          title="画像に入りきりません"
          message={`${works.length}作品あります。画像に入るのは${limit}作品までです。${medium === null ? "種類で絞ると全部入ります。" : ""}このまま保存すると、先頭の${limit}作品だけが入ります。`}
          confirmLabel={`先頭の${limit}作品で保存`}
          onConfirm={() => void save()}
          onClose={() => setConfirming(false)}
        />
      )}
    </section>
  );
}

/** 星が高かったもの・合わなかったもの・星の付き方（チップで絞る） */
function Highlights({ works, min, notes, workOf, onOpen, resetKey }: { works: MonthWork[]; min: number; notes: Map<string, string>; workOf: Map<string, Work>; onOpen: (work: Work) => void; resetKey: string }) {
  const top = useMemo(() => topRated(works, min), [works, min]);
  const low = useMemo(() => lowRated(works), [works]);
  const spread = useMemo(() => ratingSpread(works), [works]);
  return (
    <>
      <TopRatedList key={`top-${resetKey}`} topRated={top} workOf={workOf} notes={notes} onOpen={onOpen} />
      <LowRatedList key={`low-${resetKey}`} lowRated={low} workOf={workOf} notes={notes} onOpen={onOpen} />
      <RatingBar spread={spread} />
    </>
  );
}

function PeriodNav({ label, prevLabel, nextLabel, onPrev, onNext }: { label: string; prevLabel: string; nextLabel: string; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  return (
    <div className="month-nav">
      <button type="button" className="icon-btn" aria-label={prevLabel} disabled={!onPrev} onClick={() => onPrev?.()}>
        <Icon name="chevron-left" size={22} />
      </button>
      <h2 className="month-nav-label">{label}</h2>
      <button type="button" className="icon-btn" aria-label={nextLabel} disabled={!onNext} onClick={() => onNext?.()}>
        <Icon name="chevron-right" size={22} />
      </button>
    </div>
  );
}

function useWorkOf(data: DataSet) {
  return useMemo(() => new Map(data.works.map((w) => [w.id, w])), [data.works]);
}

function toWorks(list: MonthWork[], workOf: Map<string, Work>): Work[] {
  return list.map((m) => workOf.get(m.workId)).filter((w): w is Work => !!w);
}

function MonthPanel({ data, month, today, enabledMedia, onChangeMonth, onOpen }: { data: DataSet; month: string; today: string; enabledMedia: Medium[] | null; onChangeMonth: (month: string) => void; onOpen: (work: Work) => void }) {
  const summary = useMemo(() => monthSummary(data, month), [data, month]);
  const workOf = useWorkOf(data);
  const { media, selected, setMedium } = useMediumFilter(summary, enabledMedia);
  const filtered = useMemo(() => worksOfMedium(summary.works, selected), [summary.works, selected]);
  const reviewed = useMemo(() => worksOfMedium(summary.reviewed, selected), [summary.reviewed, selected]);
  const isCurrent = month >= today.slice(0, 7);
  const label = monthLabel(month);
  return (
    <>
      <PeriodNav label={label} prevLabel="前の月" nextLabel="次の月" onPrev={() => onChangeMonth(shiftMonth(month, -1))} onNext={isCurrent ? null : () => onChangeMonth(shiftMonth(month, 1))} />
      {summary.reviewed.length === 0 ? (
        <section className="card">
          <p className="muted">この月の記録はありません。</p>
        </section>
      ) : (
        <>
          <Totals summary={summary} workCount={summary.works.length} />
          <MediumChips media={media} value={selected} onChange={setMedium} />
          {filtered.length > 0 && <CoverSection heading="この月の作品" label={label} fileKey={month} works={toWorks(filtered, workOf)} medium={selected} limit={COVER_SHEET_LIMIT} onOpen={onOpen} />}
          <Highlights works={reviewed} min={TOP_RATED_MIN.month} notes={summary.extras.notes} workOf={workOf} onOpen={onOpen} resetKey={`${month}-${selected ?? "all"}`} />
          <PhotoWall photos={summary.extras.photos} workOf={workOf} onOpen={onOpen} />
          <PlaceBar places={summary.extras.places} />
        </>
      )}
    </>
  );
}

function YearPanel({ data, year, today, enabledMedia, onChangeYear, onOpenMonth, onOpen }: { data: DataSet; year: string; today: string; enabledMedia: Medium[] | null; onChangeYear: (year: string) => void; onOpenMonth: (month: string) => void; onOpen: (work: Work) => void }) {
  const summary = useMemo(() => yearSummary(data, year), [data, year]);
  const workOf = useWorkOf(data);
  const { media, selected, setMedium } = useMediumFilter(summary, enabledMedia);
  const filtered = useMemo(() => worksOfMedium(summary.works, selected), [summary.works, selected]);
  const reviewed = useMemo(() => worksOfMedium(summary.reviewed, selected), [summary.reviewed, selected]);
  // 前後の年は記録がある年へ。未来には進めない
  const years = useMemo(() => recordedYears(data).filter((y) => y <= today.slice(0, 4)), [data, today]);
  const previousYear = years.filter((y) => y < year).pop();
  const nextYear = years.find((y) => y > year);
  const months = useMemo(() => monthlyCounts(data, year), [data, year]);
  const max = Math.max(1, ...months);
  const label = `${Number(year)}年`;
  return (
    <>
      <PeriodNav label={label} prevLabel="前の年" nextLabel="次の年" onPrev={previousYear ? () => onChangeYear(previousYear) : null} onNext={nextYear ? () => onChangeYear(nextYear) : null} />
      {summary.reviewed.length === 0 ? (
        <section className="card">
          <p className="muted">この年の記録はありません。</p>
        </section>
      ) : (
        <>
          <Totals summary={summary} workCount={summary.works.length} />
          <MediumChips media={media} value={selected} onChange={setMedium} />
          {filtered.length > 0 && <CoverSection heading="この年の作品" label={label} fileKey={year} works={toWorks(filtered, workOf)} medium={selected} limit={YEAR_SHEET_LIMIT} onOpen={onOpen} />}
          <section className="card">
            <h2>月ごとの記録</h2>
            <div className="bars" role="group" aria-label="月ごとの記録数">
              {months.map((n, i) => {
                const m = `${year}-${String(i + 1).padStart(2, "0")}`;
                const future = m > today.slice(0, 7);
                return (
                  <button type="button" className="bar-col bar-btn" key={m} aria-label={future ? `${i + 1}月（未来）` : `${i + 1}月を開く（記録 ${n}件）`} disabled={future} onClick={() => onOpenMonth(m)}>
                    <span className="bar-num">{n > 0 ? n : ""}</span>
                    <span className="bar" style={{ height: `${(n / max) * 100}%` }} />
                    <span className="bar-label">{i + 1}</span>
                  </button>
                );
              })}
            </div>
            <p className="muted small">月を押すと、その月の画面に切り替わります。</p>
          </section>
          {summary.busiestMonth && (
            <section className="card">
              <h2>いちばん記録が多かった月</h2>
              <button type="button" className="month-top-row" onClick={() => onOpenMonth(summary.busiestMonth!.month)}>
                <span>{Number(summary.busiestMonth.month.slice(5, 7))}月</span>
                <span>{summary.busiestMonth.count}件</span>
              </button>
            </section>
          )}
          <Highlights works={reviewed} min={TOP_RATED_MIN.year} notes={summary.extras.notes} workOf={workOf} onOpen={onOpen} resetKey={`${year}-${selected ?? "all"}`} />
          <PhotoWall photos={summary.extras.photos} workOf={workOf} onOpen={onOpen} />
          <PlaceBar places={summary.extras.places} />
        </>
      )}
      <SoFarCard data={data} today={today} />
    </>
  );
}

/** これまで（今までの「累計」）：全期間の種類ごとの作品数と回数、最後まで見た・読んだ数。年を切り替えても同じ */
function SoFarCard({ data, today }: { data: DataSet; today: string }) {
  const rows = useMemo(() => summarize(data, "all", today), [data, today]);
  const done = useMemo(() => completedCount(data, "all", today), [data, today]);
  if (rows.length === 0) return null;
  return (
    <section className="card">
      <h2>これまで</h2>
      <dl className="rows">
        {MEDIA.filter((m) => rows.some((r) => r.medium === m)).map((m) => {
          const r = rows.find((x) => x.medium === m)!;
          return (
            <div className="row" key={m}>
              <dt>{MEDIUM_LABEL[m]}</dt>
              <dd>
                {[`${r.works}作品`, soFarText(r)].filter(Boolean).join("・")}
              </dd>
            </div>
          );
        })}
        <div className="row">
          <dt>最後まで見た・読んだ</dt>
          <dd>{done.works}作品・{done.times}回</dd>
        </div>
      </dl>
      <p className="muted small">作品数は、記録か見終えた・読み終えた1回がある作品の数です。進捗は続きを記録した回数、鑑賞は見た・読んだ・遊んだ回数です。</p>
    </section>
  );
}
