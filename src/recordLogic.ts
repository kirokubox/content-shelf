// 記録の保存・編集・削除、状態の変更、作品の登録と編集が、作品の進み具合と完走の履歴にどう効くか（v2.0.0）。純粋ロジック。
import { canEditCompletionDate, clearCompletedDate, complete, completionMode, dropCompletion, effectiveCompletions, finishNow, finishOf, isViewing, keepCompletion, legacyCompletion, moveCompletion, withCompletedDate } from "./completionLogic.js";
import type { Finish } from "./completionLogic.js";
import { movesProgress, withAutoStatus } from "./progressLogic.js";
import { afterView } from "./viewLogic.js";
import { UNKNOWN_DATE } from "./types.js";
import type { DatePrecision, Log, Work, WorkStatus } from "./types.js";

const ofWork = (work: Work, logs: readonly Log[]) => logs.filter((l) => l.workId === work.id);

/** 日付の細かさが違っても、分かる所までで比べて後の日か（日付不明は比べない） */
function isLater(a: { date: string; precision: DatePrecision }, b: { date: string; precision: DatePrecision }): boolean {
  if (a.precision === "unknown") return false;
  if (b.precision === "unknown") return true;
  const len = (p: DatePrecision) => (p === "year" ? 4 : p === "month" ? 7 : 10);
  const n = Math.min(len(a.precision), len(b.precision));
  return a.date.slice(0, n) > b.date.slice(0, n);
}

/** 記録とつながっている完走。古いデータは、はっきり対応するときだけ */
function completionOfLog(work: Work, logs: readonly Log[], log: Log) {
  const linked = work.completions?.find((c) => c.deletedAt === null && c.logId === log.id);
  if (linked) return linked;
  const legacy = completionMode(work.medium) === "history" ? legacyCompletion(work, logs) : null;
  return legacy?.logId === log.id ? legacy : null;
}

/** 記録を保存したあとの作品（週刊誌の＋1は stepForward で扱う）。finish＝「読了（記録を書く）」 */
export function workAfterSave(work: Work, allLogs: readonly Log[], log: Log, isNew: boolean, finish: boolean, now: string): Work {
  const touch = (w: Work): Work => ({ ...w, touchedAt: now, updatedAt: now });
  const logs = ofWork(work, allLogs);
  if (movesProgress(work, log, isNew)) {
    const status = work.status === "wish" || work.status === "paused" ? "active" : work.status;
    return withAutoStatus(touch({ ...work, progress: log.position, status }), now, finishOf(log));
  }
  if (log.kind === "view" && log.impression) return touch(work);
  if (!isNew) {
    const before = logs.find((l) => l.id === log.id);
    const target = before && completionOfLog(work, logs, before);
    if (before && target && (before.date !== log.date || (before.datePrecision ?? "day") !== (log.datePrecision ?? "day"))) return touch(moveCompletion(work, target, finishOf(log), now));
  }
  if (log.kind !== "view") return touch(work);
  if (completionMode(work.medium) === "history") return touch(isNew && finish && work.status !== "done" ? complete(work, finishOf(log), now) : work);
  // 完了日だけの作品に、それより後の鑑賞を足したら、前の1回も残す。同じ日か前の日なら、その1回の記録として扱う
  const legacy = isNew ? legacyCompletion(work, logs) : null;
  const base = legacy && isLater(finishOf(log), legacy) ? keepCompletion(work, logs, now) : work;
  const next = afterView(base, [...logs], log, isNew, finish);
  // この記録で済になったことを残す（取り消すとき、日付の並びで記録を選ばないため）
  return touch(isNew && work.status !== "done" && next.status === "done" ? { ...next, finishedBy: { logId: log.id, round: next.rounds, at: now } } : next);
}

/** 記録を消したあとの作品 */
export function workAfterDelete(work: Work, allLogs: readonly Log[], log: Log, now: string): Work {
  const logs = ofWork(work, allLogs);
  const next: Work = { ...work, updatedAt: now };
  if (completionMode(work.medium) === "history") {
    const target = completionOfLog(work, logs, log);
    if (!target) return next;
    if (target.round !== work.rounds || work.status !== "done") {
      return { ...next, completions: next.completions?.map((c) => (c.id === target.id ? { ...c, updatedAt: now, deletedAt: now } : c)) };
    }
    const back = log.kind === "progress" && log.position !== null && log.position === work.progress;
    return { ...clearCompletedDate(dropCompletion(next, logs, now)), status: "active", progress: back ? log.position! - 1 || null : work.progress };
  }
  if (!isViewing(log)) return next;
  const rest = logs.some((l) => l.id !== log.id && l.deletedAt === null && isViewing(l));
  return rest ? afterView(next, [...logs], { ...log, deletedAt: now }, false) : clearCompletedDate(next);
}

/** 状態を変える。済から離れるときも、それまでの完走は残す */
export function workWithStatus(work: Work, allLogs: readonly Log[], status: WorkStatus, now: string): Work {
  const base: Work = { ...work, touchedAt: now, updatedAt: now };
  if (work.status === status) return base;
  if (status === "done") return complete(base, finishNow(now), now);
  return { ...clearCompletedDate(work.status === "done" ? keepCompletion(base, ofWork(work, allLogs), now) : base), status };
}

/**
 * 「読了を取り消す」で取り消す記録。choices＝どれか決められないので本人に選んでもらう記録。
 * logId＝null は、記録には触れず状態だけを戻す
 */
export function cancelTarget(work: Work, allLogs: readonly Log[]): { logId: string | null } | { choices: Log[] } {
  if (completionMode(work.medium) === "history") return { logId: null };
  const logs = ofWork(work, allLogs);
  const live = logs.filter((l) => l.deletedAt === null && isViewing(l)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  if (live.length === 0) return { logId: null };
  const by = work.finishedBy?.round === work.rounds ? work.finishedBy : undefined;
  if (!by) {
    // 古いデータ：1周目で記録が1件だけなら、その記録しかない
    return work.rounds === 1 && live.length === 1 && effectiveCompletions(work, logs).length === 0 ? { logId: live[0].id } : { choices: live };
  }
  const target = by.logId === null ? null : live.find((l) => l.id === by.logId);
  if (target === undefined) return { choices: live };
  // 済にしたあとで足した記録は、はっきり前の日付（過去分の入力）のとき以外、そちらが直近かもしれない
  const unsure = live.some((l) => l !== target && l.createdAt > by.at && !(target && isLater(finishOf(target), finishOf(l))));
  return unsure ? { choices: live } : { logId: by.logId };
}

/**
 * 「視聴済みを取り消す」「読了を取り消す」：直近の1回だけを取り消して、進行中へ戻す。前の周の完走と、書いた感想は残す。
 * chosen は本人が選んだ記録（null＝記録は変えない）。決められないのに chosen が無ければ、記録には触れない
 */
export function cancelFinish(work: Work, allLogs: readonly Log[], now: string, chosen?: string | null): { work: Work; logs: Log[] } {
  const logs = ofWork(work, allLogs);
  const base: Work = { ...work, touchedAt: now, updatedAt: now };
  const active = (w: Work): Work => ({ ...clearCompletedDate(w), status: "active" });
  if (completionMode(work.medium) === "history") return { work: active(dropCompletion(base, logs, now)), logs: [] };
  const found = cancelTarget(work, logs);
  const id = chosen !== undefined ? chosen : "logId" in found ? found.logId : null;
  const last = logs.find((l) => l.id === id && l.deletedAt === null && isViewing(l));
  if (!last) return { work: active(base), logs: [] };
  // 小説の読了は記録そのもの。書いたものがあれば感想として残し、空の記録なら消す
  const written = last.note.trim() !== "" || last.rating !== null || (last.photoIds?.length ?? 0) > 0;
  return { work: active(base), logs: [written ? { ...last, impression: true, updatedAt: now } : { ...last, deletedAt: now, updatedAt: now }] };
}

/**
 * 登録・編集の画面で保存するとき。before＝null は新規。by＝済にした日（新規で分からなければ日付不明）。
 * firstLogs は新規で一緒に付ける記録
 */
export function settleEdited(before: Work | null, edited: Work, allLogs: readonly Log[], by: Finish, now: string, opts: { firstLogs?: readonly Log[]; seenBefore?: boolean } = {}): Work {
  const mode = completionMode(edited.medium);
  let next = edited;
  if (!before) {
    if (mode === "none") return { ...next, completedAt: next.status === "done" ? now : null };
    if (mode === "history") {
      if (opts.seenBefore) {
        // 2周目から：日付が分からない1周目の完走を残す
        const first = complete({ ...next, rounds: 1 }, { date: UNKNOWN_DATE, precision: "unknown", logId: null }, now);
        next = { ...clearCompletedDate(first), status: edited.status, rounds: Math.max(2, edited.rounds) };
      }
      return next.status === "done" ? complete(next, by, now) : withAutoStatus(next, now, { ...by, at: now });
    }
    if (next.status !== "done") return clearCompletedDate(next);
    const first = (opts.firstLogs ?? []).filter(isViewing).sort((a, b) => a.date.localeCompare(b.date))[0];
    // 一緒に付けた記録のうち最後のものが、今の周の鑑賞
    const own = (opts.firstLogs ?? []).filter(isViewing).pop();
    return { ...withCompletedDate(next, first ? finishOf(first) : by), finishedBy: { logId: own?.id ?? null, round: next.rounds, at: now } };
  }
  const logs = ofWork(before, allLogs);
  if (before.status === "done" && next.status !== "done") next = { ...clearCompletedDate(keepCompletion({ ...before, medium: edited.medium }, logs, now)), ...withoutCompletion(next) };
  else if (before.status !== "done" && next.status === "done") next = complete(clearCompletedDate(next), by, now);
  else if (next.status === "done" && mode === "history") {
    const target = next.completions?.find((c) => c.deletedAt === null && c.round === next.rounds) ?? legacyCompletion(next, logs);
    if (target && canEditCompletionDate(target, logs) && (target.date !== by.date || target.precision !== by.precision)) next = moveCompletion(next, target, { ...by, logId: target.logId }, now);
  }
  // 話数・巻を直して最後まで進んだら、今までどおり済にする
  const moved = before.progress !== next.progress || before.total !== next.total || before.workState !== next.workState;
  return withAutoStatus(next, now, { ...by, at: moved ? now : undefined });
}

/** 編集した中身のうち、完走にかかわる項目を除いたもの */
function withoutCompletion(work: Work): Partial<Work> {
  const { completions: _c, completedAt: _a, completedPrecision: _p, finishedBy: _f, ...rest } = work;
  return rest;
}
