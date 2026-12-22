import { PROGRESS_KIND } from "./constants.js";
import type { Log, Medium, Work } from "./types.js";

export function isListeningOrChannel(medium: Medium): boolean {
  return medium === "music" || medium === "channel";
}

export function firstView(logs: Log[], id: string): Log | undefined {
  return logs.filter(l => l.workId === id && l.kind === "view" && !l.deletedAt)
    .sort((a, b) => a.date.localeCompare(b.date) || precisionRank(a) - precisionRank(b))[0];
}

function precisionRank(l: Log): number {
  return ["unknown","year","month","day"].indexOf(l.datePrecision ?? "day");
}

// 保存時刻と鑑賞日を分ける。元の取り込み日時は一括補正しない。
export function withViewDate(work: Work, first: Log): Work {
  return { ...work, completedAt: first.date + "T00:00:00.000Z", completedPrecision: first.datePrecision ?? "day" };
}

export function afterView(work: Work, logs: Log[], change: Log, adding: boolean, finish = false): Work {
  // 連載マンガの「読了（記録を書く）」：巻を数えない読み方なので、書いた記録の日で読了にする（v1.9.1）
  if (change.kind === "view" && adding && finish && work.medium === "manga" && work.status !== "done") return withViewDate({ ...work, status: "done" }, change);
  if (change.kind !== "view" || PROGRESS_KIND[work.medium] !== "none" || work.medium === "game") return work;
  const previous = firstView(logs, work.id);
  const first = firstView([...logs.filter(l => l.id !== change.id), change], work.id);
  if (!first) return work;
  if (adding && (work.status === "wish" || finish)) return withViewDate({ ...work, status: "done" }, first);
  if (work.status !== "done") return work;
  const importedDate = !work.completedPrecision && work.completedAt && previous?.date !== work.completedAt.slice(0, 10);
  if (importedDate) return work;
  return withViewDate(work, first);
}

export function showsCompletionRow(work: Work): boolean {
  return work.status === "done" && !!work.completedAt && !isListeningOrChannel(work.medium);
}
