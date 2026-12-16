// 集計：作品数と回数・話数を混同しない（仕様181 §4.5）
import { LOG_VIA_LABEL, PROGRESS_KIND } from "./constants.js";
import { showsCompletionRow } from "./viewLogic.js";
import { exportRange } from "./exportRange.js";
import type { DataSet, Log, Medium } from "./types.js";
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
  /** 記録がある作品の数 */
  works: number;
  /** 記録の回数（話・巻・号・鑑賞の合計） */
  count: number;
}

function liveLogs(data: DataSet): { logs: Log[]; mediumOf: Map<string, Medium> } {
  const mediumOf = new Map<string, Medium>();
  for (const w of data.works) if (w.deletedAt === null) mediumOf.set(w.id, w.medium);
  return { logs: data.logs.filter((l) => l.deletedAt === null && mediumOf.has(l.workId)), mediumOf };
}

export function summarize(data: DataSet, period: Period, today: string): MediumSummary[] {
  const { from, to } = periodRange(period, today);
  const { logs, mediumOf } = liveLogs(data);
  const map = new Map<Medium, { works: Set<string>; count: number }>();
  for (const l of logs) {
    if (l.date < from || l.date > to) continue;
    // 年だけの記録は月・週の集計に入れない（1月1日として持っているため）
    if ((period === "month" || period === "week") && l.datePrecision === "year") continue;
    // 月だけの記録も、特定の1週間には割り当てない（週次書き出しと同じ）
    if (period === "week" && l.datePrecision === "month") continue;
    const m = mediumOf.get(l.workId)!;
    const cur = map.get(m) ?? { works: new Set<string>(), count: 0 };
    cur.works.add(l.workId);
    cur.count += 1;
    map.set(m, cur);
  }
  return MEDIA.filter((m) => map.has(m)).map((m) => ({ medium: m, works: map.get(m)!.works.size, count: map.get(m)!.count }));
}

/** 回数の単位（アニメ＝話、マンガ＝巻、週刊誌＝号、映画＝回） */
export function countUnit(medium: Medium): string {
  if (medium === "novel") return "冊";
  const kind = PROGRESS_KIND[medium];
  if (kind === "episode") return "話";
  if (kind === "volume") return "巻";
  if (kind === "issue") return "号";
  return "回";
}

/** 今年の月ごとの記録数（1〜12月） */
export function monthlyCounts(data: DataSet, year: string): number[] {
  const out = Array.from({ length: 12 }, () => 0);
  const { logs } = liveLogs(data);
  for (const l of logs) {
    if (l.datePrecision === "unknown" || l.date.slice(0, 4) !== year || l.datePrecision === "year") continue;
    out[Number(l.date.slice(5, 7)) - 1] += 1;
  }
  return out;
}

/** 記録へ移った作品の数（期間内） */
export function completedWorks(data: DataSet, period: Period, today: string): number {
  const { from, to } = periodRange(period, today);
  return data.works.filter((w) => w.deletedAt === null && showsCompletionRow(w) && w.completedAt !== null &&
    (period === "all" || w.completedPrecision !== "unknown") &&
    (period !== "month" && period !== "week" || w.completedPrecision !== "year") &&
    (period !== "week" || w.completedPrecision !== "month") &&
    w.completedAt.slice(0, 10) >= from && w.completedAt.slice(0, 10) <= to).length;
}

// ---------- 月のまとめ（v0.15.0） ----------

export interface MonthWork {
  workId: string;
  medium: Medium;
  /** その月の記録の数 */
  count: number;
  /** その月の記録のうち、いちばん高い星（無ければ null） */
  rating: number | null;
  /** その月で最初に記録した日 */
  firstDate: string;
}

export interface MonthSummary {
  /** YYYY-MM */
  month: string;
  /** その月に記録がある作品（最初に記録した日の順） */
  works: MonthWork[];
  byMedium: MediumSummary[];
  totalLogs: number;
  /** その月に最後まで見た・読んだ作品の数 */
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

/** ホームの今週の1行（例：アニメ4話・週刊誌1号・小説1冊）。記録が無ければ空 */
export function weekLine(rows: readonly MediumSummary[], label: (m: Medium) => string): string {
  return rows.map((r) => `${label(r.medium)}${r.count}${countUnit(r.medium)}`).join("・");
}

/** 月のまとめ。年だけの記録は月に割り当てない（集計タブの「今月」と同じ） */
export function monthSummary(data: DataSet, month: string): MonthSummary {
  const { logs, mediumOf } = liveLogs(data);
  const map = new Map<string, MonthWork>();
  let totalLogs = 0;
  const inPeriod: Log[] = [];
  for (const l of logs) {
    if (l.datePrecision === "unknown" || l.date.slice(0, 7) !== month || l.datePrecision === "year") continue;
    totalLogs += 1;
    inPeriod.push(l);
    const cur = map.get(l.workId);
    if (!cur) {
      map.set(l.workId, { workId: l.workId, medium: mediumOf.get(l.workId)!, count: 1, rating: l.rating, firstDate: l.date });
      continue;
    }
    cur.count += 1;
    if (l.rating !== null && (cur.rating === null || l.rating > cur.rating)) cur.rating = l.rating;
    if (l.date < cur.firstDate) cur.firstDate = l.date;
  }
  const works = [...map.values()].sort((a, b) => a.firstDate.localeCompare(b.firstDate) || a.workId.localeCompare(b.workId));
  const byMedium = MEDIA.map((m) => {
    const list = works.filter((w) => w.medium === m);
    return { medium: m, works: list.length, count: list.reduce((sum, w) => sum + w.count, 0) };
  }).filter((row) => row.works > 0);
  const completed = completedWorks(data, "month", month + "-01");
  return { month, works, byMedium, totalLogs, completed, extras: periodExtras(inPeriod) };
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
  const { logs, mediumOf } = liveLogs(data);
  const map = new Map<string, MonthWork>();
  const months = Array.from({ length: 12 }, () => 0);
  let totalLogs = 0;
  const inPeriod: Log[] = [];
  for (const l of logs) {
    if (l.datePrecision === "unknown" || l.date.slice(0, 4) !== year) continue;
    totalLogs += 1;
    inPeriod.push(l);
    if (l.datePrecision !== "year") months[Number(l.date.slice(5, 7)) - 1] += 1;
    const cur = map.get(l.workId);
    if (!cur) {
      map.set(l.workId, { workId: l.workId, medium: mediumOf.get(l.workId)!, count: 1, rating: l.rating, firstDate: l.date });
    } else {
      cur.count += 1;
      if (l.rating !== null && (cur.rating === null || l.rating > cur.rating)) cur.rating = l.rating;
      if (l.date < cur.firstDate) cur.firstDate = l.date;
    }
  }
  const works = [...map.values()].sort((a, b) => a.firstDate.localeCompare(b.firstDate) || a.workId.localeCompare(b.workId));
  const byMedium = MEDIA.map((medium) => {
    const list = works.filter((w) => w.medium === medium);
    return { medium, works: list.length, count: list.reduce((sum, w) => sum + w.count, 0) };
  }).filter((row) => row.works > 0);
  const completed = completedWorks(data, "year", year + "-01-01");
  const max = Math.max(...months);
  const index = months.indexOf(max);
  const busiestMonth = max > 0 ? { month: `${year}-${String(index + 1).padStart(2, "0")}`, count: max } : null;
  return { year, works, byMedium, totalLogs, completed, busiestMonth, extras: periodExtras(inPeriod) };
}

export function recordedYears(data: DataSet): string[] {
  const liveWorkIds = new Set(data.works.filter((w) => w.deletedAt === null).map((w) => w.id));
  return [...new Set(data.logs.filter((l) => l.deletedAt === null && l.datePrecision !== "unknown" && liveWorkIds.has(l.workId)).map((l) => l.date.slice(0, 4)))].sort();
}
