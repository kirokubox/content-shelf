// 集計：作品数と回数・話数を混同しない（仕様181 §4.5）
import { LOG_VIA_LABEL } from "./constants.js";
import { finishes, groupLogs } from "./completionLogic.js";
import { exportRange } from "./exportRange.js";
import type { DataSet, DatePrecision, Log, Medium } from "./types.js";
import { MEDIA } from "./types.js";

export type Period = "week" | "month" | "year" | "all";

export function periodRange(period: Period, today: string): { from: string; to: string } {
  if (period === "week") {
    const { from, to } = exportRange("week", today, 0);
    return { from, to };
  }
  if (period === "month") return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-31` };
  if (period === "year") return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  return { from: "0000-01-01", to: "9999-12-31" };
}

export interface MediumSummary {
  medium: Medium;
  /** 記録か、最後まで見た・読んだ1回がある作品の数 */
  works: number;
  /** 続きを記録した回数（まとめて進めても1回） */
  progress: number;
  /** 鑑賞の数（感想だけの記録は入れない） */
  views: number;
}

function liveLogs(data: DataSet): { logs: Log[]; mediumOf: Map<string, Medium> } {
  const mediumOf = new Map<string, Medium>();
  for (const w of data.works) if (w.deletedAt === null) mediumOf.set(w.id, w.medium);
  return { logs: data.logs.filter((l) => l.deletedAt === null && mediumOf.has(l.workId)), mediumOf };
}

/** 期間に入る日付か。年だけの日付は月・週に、月だけの日付は週に割り当てない。日付不明は全期間だけ */
function inRange(date: string, precision: DatePrecision | undefined, period: Period, range: { from: string; to: string }): boolean {
  if (period === "all") return true;
  if (precision === "unknown") return false;
  if ((period === "month" || period === "week") && precision === "year") return false;
  if (period === "week" && precision === "month") return false;
  return date >= range.from && date <= range.to;
}

interface FinishEntry {
  workId: string;
  medium: Medium;
  date: string;
  precision: DatePrecision;
}

/** 最後まで見た・読んだ1回ずつ（全作品） */
function allFinishes(data: DataSet): FinishEntry[] {
  const byWork = groupLogs(data.logs);
  return data.works
    .filter((w) => w.deletedAt === null)
    .flatMap((w) => finishes(w, byWork.get(w.id) ?? []).map((f) => ({ workId: w.id, medium: w.medium, date: f.date, precision: f.precision })));
}

export function summarize(data: DataSet, period: Period, today: string): MediumSummary[] {
  const range = periodRange(period, today);
  const { logs, mediumOf } = liveLogs(data);
  const map = new Map<Medium, { works: Set<string>; progress: number; views: number }>();
  const of = (m: Medium) => {
    const cur = map.get(m) ?? { works: new Set<string>(), progress: 0, views: 0 };
    map.set(m, cur);
    return cur;
  };
  for (const l of logs) {
    if (l.impression || !inRange(l.date, l.datePrecision, period, range)) continue;
    const cur = of(mediumOf.get(l.workId)!);
    cur.works.add(l.workId);
    if (l.kind === "view") cur.views += 1;
    else cur.progress += 1;
  }
  for (const f of allFinishes(data)) if (inRange(f.date, f.precision, period, range)) of(f.medium).works.add(f.workId);
  return MEDIA.filter((m) => map.has(m)).map((m) => ({ medium: m, works: map.get(m)!.works.size, progress: map.get(m)!.progress, views: map.get(m)!.views }));
}

/** 「これまで」の回数（例：進捗24回・鑑賞2回）。まとめて進めた記録も1回なので、話・巻とは書かない */
export function soFarText(row: Pick<MediumSummary, "progress" | "views">): string {
  return [row.progress > 0 ? `進捗${row.progress}回` : "", row.views > 0 ? `鑑賞${row.views}回` : ""].filter(Boolean).join("・");
}

/** 今年の月ごとの記録数（鑑賞＋進捗。1〜12月） */
export function monthlyCounts(data: DataSet, year: string): number[] {
  const out = Array.from({ length: 12 }, () => 0);
  const { logs } = liveLogs(data);
  for (const l of logs) {
    if (l.impression || l.datePrecision === "unknown" || l.date.slice(0, 4) !== year || l.datePrecision === "year") continue;
    out[Number(l.date.slice(5, 7)) - 1] += 1;
  }
  return out;
}

/** 最後まで見た・読んだ作品の数と回数（期間内。再鑑賞・再完走も1回ずつ数える） */
export function completedCount(data: DataSet, period: Period, today: string): { works: number; times: number } {
  const range = periodRange(period, today);
  const hits = allFinishes(data).filter((f) => inRange(f.date, f.precision, period, range));
  return { works: new Set(hits.map((f) => f.workId)).size, times: hits.length };
}

// ---------- 月のまとめ（v0.15.0） ----------

export interface MonthWork {
  workId: string;
  medium: Medium;
  /** その期間の記録の数（感想だけの記録は入れない） */
  count: number;
  /** その月の記録のうち、いちばん高い星（無ければ null） */
  rating: number | null;
  /** その期間で最初に記録した・最後まで見た日 */
  firstDate: string;
}

export interface MonthSummary {
  /** YYYY-MM */
  month: string;
  /** 記録か、最後まで見た・読んだ1回がある作品（最初の日の順） */
  works: MonthWork[];
  /** 星・感想を眺める用の作品：works に、感想だけを書いた作品も足したもの */
  reviewed: MonthWork[];
  byMedium: MediumSummary[];
  /** 鑑賞の数と進捗の数。足すと「月ごとの記録」になる */
  views: number;
  progress: number;
  /** 最後まで見た・読んだ回数 */
  completed: number;
  /** 中身を眺める用（v1.3.0）：作品ごとの感想の最初の一言、記録の写真（新しい順）、どこで（場所・視聴手段）の割合 */
  extras: PeriodExtras;
}

export interface PeriodExtras {
  /** 作品id → その期間でいちばん星が高い記録の、感想の最初の1行（無ければ入らない） */
  notes: Map<string, string>;
  /** 記録の写真（新しい記録から。最大 PHOTO_WALL_LIMIT 枚） */
  photos: Array<{ photoId: string; workId: string }>;
  /** どこで：記録の場所、無ければ視聴手段。多い順 */
  places: Array<{ label: string; count: number }>;
}

export const PHOTO_WALL_LIMIT = 30;

/** 感想の最初の1行（空行を飛ばし、40字まで） */
export function firstLine(note: string): string {
  const line = note.split(/\r?\n/).map((x) => x.trim()).find((x) => x !== "") ?? "";
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

/** 期間の記録から、感想・写真・どこでを集める（入力は増やさない。もう記録されている中身だけ） */
export function periodExtras(logs: readonly Log[]): PeriodExtras {
  const best = new Map<string, Log>();
  for (const l of logs) {
    if (!l.note.trim()) continue;
    const cur = best.get(l.workId);
    if (!cur || (l.rating ?? 0) > (cur.rating ?? 0) || ((l.rating ?? 0) === (cur.rating ?? 0) && l.date > cur.date)) best.set(l.workId, l);
  }
  const notes = new Map<string, string>();
  for (const [id, l] of best) notes.set(id, firstLine(l.note));
  const photos: PeriodExtras["photos"] = [];
  for (const l of [...logs].sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))) {
    for (const photoId of l.photoIds ?? []) {
      if (photos.length >= PHOTO_WALL_LIMIT) break;
      photos.push({ photoId, workId: l.workId });
    }
  }
  const counts = new Map<string, number>();
  for (const l of logs) {
    if (l.impression) continue;
    const label = l.place.trim() || (l.via ? LOG_VIA_LABEL[l.via] : "");
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const places = [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { notes, photos, places };
}

/** 星が高かったもの：月は★4以上、年は★5を全部（v1.4.0。上限で切らず、画面で5件からたたむ） */
export const TOP_RATED_MIN = { month: 4, year: 5 } as const;
/** 星が高かったもの・合わなかったものを、最初に見せる件数 */
export const HIGHLIGHT_FOLD = 5;
/** 合わなかったもの：★2以下、最大3件（v1.4.0） */
export const LOW_RATED_MAX = 2;
export const LOW_RATED_LIMIT = 3;

/** 星が高かったもの（星の高い順 → 最初に記録した日の順。上限なし） */
export function topRated(works: readonly MonthWork[], min: number): MonthWork[] {
  return works
    .filter((w) => w.rating !== null && w.rating >= min)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.firstDate.localeCompare(b.firstDate));
}

/** 合わなかったもの（★2以下。星の低い順 → 最初に記録した日の順。最大3件。★3は入れない） */
export function lowRated(works: readonly MonthWork[]): MonthWork[] {
  return works
    .filter((w) => w.rating !== null && w.rating <= LOW_RATED_MAX)
    .sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0) || a.firstDate.localeCompare(b.firstDate))
    .slice(0, LOW_RATED_LIMIT);
}

export interface RatingSpread {
  /** ★1〜★5 の作品数（添字0が★1） */
  counts: [number, number, number, number, number];
  /** 星の無い作品の数 */
  unrated: number;
}

/** 星の付き方：その期間の作品の星（いちばん高い星）ごとの作品数 */
export function ratingSpread(works: readonly MonthWork[]): RatingSpread {
  const counts: RatingSpread["counts"] = [0, 0, 0, 0, 0];
  let unrated = 0;
  for (const w of works) {
    if (w.rating === null || w.rating < 1) unrated += 1;
    else counts[Math.min(5, Math.round(w.rating)) - 1] += 1;
  }
  return { counts, unrated };
}

/** 種類で絞る（null はすべて） */
export function worksOfMedium(works: readonly MonthWork[], medium: Medium | null): MonthWork[] {
  return medium === null ? [...works] : works.filter((w) => w.medium === medium);
}

/** 画像の見出し（絞っているときは種類も入れる。例：2026年11月・アニメ） */
export function coverSheetTitle(label: string, mediumLabel: string | null): string {
  return mediumLabel ? `${label}・${mediumLabel}` : label;
}

/** ホームの今週の1行（例：アニメ4回・小説1冊）。記録した回数で、まとめて進めた記録も1回。記録が無ければ空 */
export function weekLine(rows: readonly MediumSummary[], label: (m: Medium) => string): string {
  return rows.map((r) => ({ m: r.medium, n: r.progress + r.views })).filter((x) => x.n > 0).map((x) => `${label(x.m)}${x.n}${x.m === "novel" ? "冊" : "回"}`).join("・");
}

/** 期間のまとめ（月・年で共通） */
function periodSummary(data: DataSet, period: "month" | "year", first: string): Omit<MonthSummary, "month"> {
  const range = periodRange(period, first);
  const { logs, mediumOf } = liveLogs(data);
  const inPeriod = logs.filter((l) => inRange(l.date, l.datePrecision, period, range));
  const map = new Map<string, MonthWork>();
  const counted = new Set<string>();
  let views = 0;
  let progress = 0;
  const touch = (workId: string, medium: Medium, date: string): MonthWork => {
    const cur = map.get(workId) ?? { workId, medium, count: 0, rating: null, firstDate: date };
    if (date < cur.firstDate) cur.firstDate = date;
    map.set(workId, cur);
    return cur;
  };
  for (const l of inPeriod) {
    const cur = touch(l.workId, mediumOf.get(l.workId)!, l.date);
    if (l.rating !== null && (cur.rating === null || l.rating > cur.rating)) cur.rating = l.rating;
    if (l.impression) continue;
    counted.add(l.workId);
    cur.count += 1;
    if (l.kind === "view") views += 1;
    else progress += 1;
  }
  const done = allFinishes(data).filter((f) => inRange(f.date, f.precision, period, range));
  for (const f of done) {
    touch(f.workId, f.medium, f.date);
    counted.add(f.workId);
  }
  const reviewed = [...map.values()].sort((a, b) => a.firstDate.localeCompare(b.firstDate) || a.workId.localeCompare(b.workId));
  const works = reviewed.filter((w) => counted.has(w.workId));
  const byMedium = summarize(data, period, first);
  return { works, reviewed, byMedium, views, progress, completed: done.length, extras: periodExtras(inPeriod) };
}

/** 月のまとめ。年だけの記録は月に割り当てない */
export function monthSummary(data: DataSet, month: string): MonthSummary {
  return { month, ...periodSummary(data, "month", `${month}-01`) };
}

/** 月を n か月ずらす（YYYY-MM） */
export function shiftMonth(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + n;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, "0")}-${String(index - year * 12 + 1).padStart(2, "0")}`;
}

/** 月の表示（例：2026年11月） */
export function monthLabel(month: string): string {
  return `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`;
}

export interface YearSummary extends Omit<MonthSummary, "month"> {
  year: string;
  busiestMonth: { month: string; count: number } | null;
}

/** 年が分かる記録だけで作る。日付不明は含めない。 */
export function yearSummary(data: DataSet, year: string): YearSummary {
  const months = monthlyCounts(data, year);
  const max = Math.max(...months);
  const index = months.indexOf(max);
  const busiestMonth = max > 0 ? { month: `${year}-${String(index + 1).padStart(2, "0")}`, count: max } : null;
  return { year, ...periodSummary(data, "year", `${year}-01-01`), busiestMonth };
}

/** 記録か、最後まで見た・読んだ1回がある年 */
export function recordedYears(data: DataSet): string[] {
  const dated = [...liveLogs(data).logs.map((l) => ({ date: l.date, precision: l.datePrecision })), ...allFinishes(data)];
  return [...new Set(dated.filter((x) => x.precision !== "unknown").map((x) => x.date.slice(0, 4)))].sort();
}
