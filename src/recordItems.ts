// 記録タブ・ホームに出す行（v2.0.0 で TabViews から分けた）。純粋ロジック。
import { completionMode, effectiveCompletions, finishes, groupLogs, isViewing } from "./completionLogic.js";
import type { EffectiveCompletion } from "./completionLogic.js";
import { statusWord } from "./constants.js";
import type { DataSet, DatePrecision, Log, Medium, Work } from "./types.js";

/** 1件＝鑑賞の記録・感想・完走。進捗を出すときは進捗も */
export interface RecordItem {
  key: string;
  date: string;
  precision: DatePrecision;
  work: Work;
  log: Log | null;
  /** この行で最後まで見た・読んだ */
  done: EffectiveCompletion | null;
  /** 記録が無く、完了日だけが残っている */
  dateOnly: boolean;
}

/** 行と同じ操作で済になった完走か（1つの操作を2行にしない） */
function sameAct(c: EffectiveCompletion, log: Log): boolean {
  if (c.logId !== null) return c.logId === log.id;
  // つながりを持たない完了日は、同じ日の鑑賞の記録にまとめる（数や履歴は変えない）
  // 感想だけの記録は別の操作なので、まとめない
  if (log.impression) return false;
  return log.kind === "view" && c.date === log.date && c.precision === (log.datePrecision ?? "day");
}

export function buildRecordItems(data: DataSet, withProgress = false): RecordItem[] {
  const byWork = groupLogs(data.logs);
  const items: (RecordItem & { at: string })[] = [];
  for (const work of data.works) {
    if (work.deletedAt !== null) continue;
    const logs = byWork.get(work.id) ?? [];
    const alive = logs.filter((l) => l.deletedAt === null);
    const rest = effectiveCompletions(work, logs);
    for (const log of alive) {
      if (log.kind !== "view" && !withProgress) continue;
      const i = rest.findIndex((c) => sameAct(c, log));
      const done = i >= 0 ? rest.splice(i, 1)[0] : null;
      items.push({ key: `log-${log.id}`, date: log.date, precision: log.datePrecision ?? "day", work, log, done, dateOnly: false, at: log.createdAt });
    }
    for (const c of rest) {
      // 今の版で状態だけ済にしたもの（履歴あり）には付けない
      const dateOnly = c.precision !== "unknown" && (completionMode(work.medium) === "views" || (c.legacy && alive.length === 0));
      items.push({ key: `done-${c.id}`, date: c.date, precision: c.precision, work, log: null, done: c, dateOnly, at: c.createdAt });
    }
  }
  return items
    .sort((a, b) => b.date.localeCompare(a.date) || (a.work.id === b.work.id ? (b.log?.position ?? 0) - (a.log?.position ?? 0) : 0) || b.at.localeCompare(a.at) || b.key.localeCompare(a.key))
    .map(({ at: _at, ...item }) => item);
}

/** 最後まで見た・読んだときの言葉（アニメ・ドラマ＝完走、本＝読了、ゲーム＝クリア） */
export function finishWord(medium: Medium): string {
  if (medium === "anime" || medium === "drama") return "完走";
  if (medium === "game") return "クリア";
  return statusWord(medium, "done");
}

export function finishText(work: Pick<Work, "medium" | "clearLevel">, c: Pick<EffectiveCompletion, "round" | "counted">): string {
  const word = work.medium === "game" && !c.counted ? "途中まで" : finishWord(work.medium);
  return c.round >= 2 ? `${word}（${c.round}周目）` : word;
}

/** 作品の並びに添える回数（鑑賞2回・完走2回）。続きものは2回から */
export function timesText(work: Work, logs: readonly Log[]): string {
  if (completionMode(work.medium) === "views") {
    const views = logs.filter((l) => l.deletedAt === null && isViewing(l)).length;
    return views > 0 ? `鑑賞${views}回` : "";
  }
  const n = finishes(work, logs).length;
  return n >= 2 ? `${finishWord(work.medium)}${n}回` : "";
}
