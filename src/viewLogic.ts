import { completionMode, isViewing } from "./completionLogic.js";
import type { Log, Medium, Work } from "./types.js";

export function isListeningOrChannel(medium: Medium): boolean {
  return medium === "music" || medium === "channel";
}

export function firstView(logs: Log[], id: string): Log | undefined {
  return logs.filter(l => l.workId === id && isViewing(l) && !l.deletedAt)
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
  // 続きもの・ゲームの完走は recordLogic と completionLogic で扱う
  if (!isViewing(change) || completionMode(work.medium) === "history") return work;
  const previous = firstView(logs, work.id);
  const first = firstView([...logs.filter(l => l.id !== change.id), change], work.id);
  if (!first) return work;
  if (adding && (work.status === "wish" || finish)) return withViewDate({ ...work, status: "done" }, first);
  if (work.status !== "done") return work;
  const importedDate = !work.completedPrecision && work.completedAt && previous?.date !== work.completedAt.slice(0, 10);
  if (importedDate) return work;
  return withViewDate(work, first);
}
