// 完走の履歴（v2.0.0）。1作品に何回でも「最後まで見た・読んだ」を残す。純粋ロジック。
// - 続きもの・ゲーム（history）：作品の completions に1周1件で持つ
// - 映画・小説など（views）：鑑賞の記録1件が1回。履歴には書かない（二重に持つとずれるため）
// - 古いデータの完了日（completedAt だけ）は書き換えず、読むときに1回分とみなす。消える操作の直前にだけ履歴へ写す
import { isoToDateKey } from "./dateUtils.js";
import { isFullyConsumed } from "./progressLogic.js";
import type { Completion, DatePrecision, FinishedBy, Log, Medium, Work } from "./types.js";

export type CompletionMode = "history" | "views" | "none";

export function completionMode(medium: Medium): CompletionMode {
  if (medium === "channel" || medium === "music") return "none";
  return medium === "movie" || medium === "novel" || medium === "live" || medium === "video" || medium === "other" ? "views" : "history";
}

/** 鑑賞の記録か（感想だけの記録は鑑賞に数えない） */
export function isViewing(log: Pick<Log, "kind" | "impression">): boolean {
  return log.kind === "view" && log.impression !== true;
}

/** 作品ごとの記録。消した記録も含む（消したことを完了日の扱いに使うため） */
export function groupLogs(logs: readonly Log[]): Map<string, Log[]> {
  const map = new Map<string, Log[]>();
  for (const l of logs) {
    const list = map.get(l.workId);
    if (list) list.push(l);
    else map.set(l.workId, [l]);
  }
  return map;
}

/** 最後まで見た・読んだときの日付と、元になった記録 */
export interface Finish {
  date: string;
  precision: DatePrecision;
  logId: string | null;
  /** 元になった記録を作った日時 */
  at?: string;
}

export function finishOf(log: Log): Finish {
  return { date: log.date, precision: log.datePrecision ?? "day", logId: log.id, at: log.createdAt };
}

/** 記録なしで「視聴済」などにしたとき：端末の今日 */
export function finishNow(now: string): Finish {
  return { date: isoToDateKey(now), precision: "day", logId: null };
}

function entryId(work: Work, date: string): string {
  // 1周に1件。決まった id にして、何度取り込んでも増えないようにする
  return completionMode(work.medium) === "history" ? `${work.id}:round:${work.rounds}` : `${work.id}:date:${date}`;
}

function put(work: Work, entry: Completion): Work {
  return { ...work, completions: [...(work.completions ?? []).filter((c) => c.id !== entry.id), entry] };
}

/** 今の周の履歴（取り消したものも含む） */
export function roundEntry(work: Work): Completion | null {
  return work.completions?.find((c) => c.round === work.rounds) ?? null;
}

/** 作品の completedAt・completedPrecision を履歴に合わせる */
export function withCompletedDate(work: Work, f: Pick<Finish, "date" | "precision">): Work {
  return { ...work, status: "done", completedAt: `${f.date}T00:00:00.000Z`, completedPrecision: f.precision };
}

export function clearCompletedDate(work: Work): Work {
  return { ...work, completedAt: null, completedPrecision: undefined, finishedBy: undefined };
}

/** 記録を消したあとに残っていた完了日か（本人が消した鑑賞の記録を、完了日から出し直さない）。続きもの・ゲームは、旧版の記録と完了日の対応を特定できないので、完了日を残す */
function belongsToRemovedLog(work: Work, logs: readonly Log[]): boolean {
  if (completionMode(work.medium) !== "views") return false;
  const viewings = logs.filter(isViewing);
  if (viewings.some((l) => l.deletedAt === null)) return false;
  return viewings.some((l) => l.deletedAt !== null && Date.parse(l.deletedAt) >= Date.parse(work.completedAt!));
}

/**
 * 旧版の＋1は、済の日時を決めた直後に同じ処理の中で記録を作るので、記録の方がわずかに後になる（v0.1.0〜v1.9.0）。
 * その分だけの幅。人が次の操作をできる長さにはしない
 */
const SAME_STEP_MS = 100;

/** 済になった時点で、もうあった記録か（同じ＋1で作った記録を含む）。済のあとで作った記録は、その完走の元ではない */
function madeByCompletion(log: Log, work: Work): boolean {
  return Date.parse(log.createdAt) <= Date.parse(work.completedAt!) + SAME_STEP_MS;
}

/**
 * 古い完了日の元になった記録。はっきり対応するものだけを返し、分からなければ null（推測で結び付けない）。
 * 結び付けると、記録の日付の編集・削除で完走も動く。迷うときは結び付けず、完走をそのまま残す。
 * 行の表示・日付の編集・削除・履歴への写し・古いバックアップからの補完は、すべてこの判定（legacyCompletion の logId）を使う
 */
function legacyFinishLog(work: Work, logs: readonly Log[], date: string): Log | null {
  // 完結した作品を、最終話・最終巻まで進めた記録だけが候補。途中の話や感想は、時刻や日付が近くても結び付けない
  if (completionMode(work.medium) !== "history" || !isFullyConsumed(work)) return null;
  const used = new Set((work.completions ?? []).map((c) => c.logId));
  // 完了日を日付で直してあるもの（completedPrecision）は時刻が無いので、同じ日の記録だけを見る
  const timed = !work.completedPrecision;
  const finals = logs.filter((l) => l.workId === work.id && l.deletedAt === null && !used.has(l.id) && l.kind === "progress" && l.position !== null && l.position === work.progress && (!timed || madeByCompletion(l, work)));
  // 周の数だけ最終話の記録が無ければ、前の周の記録かもしれない
  if (finals.length < work.rounds) return null;
  const sameDay = finals.filter((l) => l.date === date && (l.datePrecision ?? "day") === "day" && (work.completedPrecision ?? "day") === "day");
  if (sameDay.length > 0) return sameDay.length === 1 ? sameDay[0] : null;
  // 日が違うのは、前の日付を選んで記録したときと、最終話のあとで完結と分かって済になったとき。1周目で1件だけなら、その記録しかない
  return timed && work.rounds === 1 && finals.length === 1 && finals[0].date <= date ? finals[0] : null;
}

/** 履歴に無い、完了日だけの1回分。logs はこの作品の記録（消したものも含む） */
export function legacyCompletion(work: Work, logs: readonly Log[]): Completion | null {
  const mode = completionMode(work.medium);
  if (mode === "none" || work.status !== "done" || !work.completedAt) return null;
  if (mode === "views" && logs.some((l) => isViewing(l) && l.deletedAt === null)) return null;
  const date = work.completedPrecision ? work.completedAt.slice(0, 10) : isoToDateKey(work.completedAt);
  const id = entryId(work, date);
  if (work.completions?.some((c) => c.id === id && c.deletedAt === null)) return null;
  if (belongsToRemovedLog(work, logs)) return null;
  return { id, date, precision: work.completedPrecision ?? "day", logId: legacyFinishLog(work, logs, date)?.id ?? null, round: mode === "history" ? work.rounds : 1, createdAt: work.completedAt, updatedAt: work.completedAt, deletedAt: null };
}

export interface EffectiveCompletion extends Completion {
  /** 「最後まで」に数えるか（雑誌と、途中までのゲームは数えない） */
  counted: boolean;
  /** 履歴に書いていない、古い完了日 */
  legacy: boolean;
}

/** 有効な完走（履歴＋古い完了日）。映画・小説などの鑑賞の記録は含まない */
export function effectiveCompletions(work: Work, logs: readonly Log[]): EffectiveCompletion[] {
  if (completionMode(work.medium) === "none") return [];
  const counted = (c: Completion) => work.medium !== "magazine" && !(work.medium === "game" && work.clearLevel === "partway" && c.round === work.rounds);
  const out = (work.completions ?? []).filter((c) => c.deletedAt === null).map((c) => ({ ...c, counted: counted(c), legacy: false }));
  const legacy = legacyCompletion(work, logs);
  if (legacy) out.push({ ...legacy, counted: counted(legacy), legacy: true });
  return out.sort((a, b) => a.round - b.round || a.date.localeCompare(b.date));
}

/** 「最後まで」の1回ずつ。映画・小説などは鑑賞の記録1件＝1回 */
export function finishes(work: Work, logs: readonly Log[]): Pick<Completion, "date" | "precision">[] {
  const out: Pick<Completion, "date" | "precision">[] = effectiveCompletions(work, logs).filter((c) => c.counted);
  if (completionMode(work.medium) !== "views") return out;
  return [...out, ...logs.filter((l) => l.deletedAt === null && isViewing(l)).map((l) => ({ date: l.date, precision: l.datePrecision ?? "day" }))];
}

/** 完了日が消える操作の直前に、古い完了日を履歴へ写す */
export function keepCompletion(work: Work, logs: readonly Log[], now: string): Work {
  if (work.medium === "game" && work.clearLevel === "partway") return dropCompletion(work, logs, now);
  const legacy = legacyCompletion(work, logs);
  return legacy ? put(work, { ...legacy, createdAt: now, updatedAt: now }) : work;
}

/** 済にする。今の周の完走がもうあれば増やさない */
export function complete(work: Work, by: Finish, now: string): Work {
  if (completionMode(work.medium) !== "history") return { ...work, status: "done", completedAt: work.completedAt ?? now, finishedBy: { logId: null, round: work.rounds, at: now } };
  const current = roundEntry(work);
  if (current && current.deletedAt === null) return withCompletedDate(work, current);
  const entry: Completion = { id: entryId(work, by.date), date: by.date, precision: by.precision, logId: by.logId, round: work.rounds, createdAt: now, updatedAt: now, deletedAt: null };
  return withCompletedDate(put(work, entry), entry);
}

/** 今の周の完走だけを取り消す（印を残す。前の周はそのまま） */
export function dropCompletion(work: Work, logs: readonly Log[], now: string): Work {
  const current = roundEntry(work) ?? legacyCompletion(work, logs);
  return current ? put(work, { ...current, updatedAt: now, deletedAt: now }) : work;
}

/** 記録とつながった完走の日付を、記録に合わせる */
export function moveCompletion(work: Work, target: Completion, f: Finish, now: string): Work {
  const moved: Completion = { id: target.id, round: target.round, createdAt: target.createdAt, deletedAt: null, date: f.date, precision: f.precision, logId: f.logId, updatedAt: now };
  const next = put(work, moved);
  return work.status === "done" && moved.round === work.rounds ? withCompletedDate(next, moved) : next;
}

/** 完走の日を作品の編集で直せるか。記録とつながり、日付も同じなら、記録の方で直す */
export function canEditCompletionDate(c: Completion, logs: readonly Log[]): boolean {
  const log = c.logId === null ? null : logs.find((l) => l.id === c.logId && l.deletedAt === null);
  return !log || log.date !== c.date || (log.datePrecision ?? "day") !== c.precision;
}

/** 「取り消す」：作品を操作の前へ戻す。操作で増えた完走は印つきで残し、間に取ったバックアップから復活しないようにする */
export function undoWork(before: Work, after: Work, now: string): Work {
  const old = before.completions ?? [];
  const added = (after.completions ?? []).filter((c) => !old.some((x) => x.id === c.id)).map((c) => ({ ...c, updatedAt: now, deletedAt: now }));
  const kept = old.map((c) => ({ ...c, updatedAt: now }));
  const completions = [...kept, ...added];
  return { ...before, updatedAt: now, ...(completions.length > 0 ? { completions } : {}) };
}

/**
 * 「バックアップから更新」：作品の中身は base（新しい方）、完走の履歴は両方を合わせる。
 * 前の周の完了日が相手側にだけ残っているときは、それも足す（事実として残っている日付だけで、推測はしない）。
 * 元の記録が base 側で消されていれば足さず、日付が直されていればその日付に合わせる
 */
export function mergeCompletions(base: Work, other: Work, otherLogs: readonly Log[], baseLogs: readonly Log[] = []): Work {
  if (base.medium !== other.medium) return base;
  const map = new Map((base.completions ?? []).map((c) => [c.id, c]));
  let changed = false;
  const add = (c: Completion) => {
    const cur = map.get(c.id);
    if (cur && cur.updatedAt >= c.updatedAt) return;
    map.set(c.id, c);
    changed = true;
  };
  (other.completions ?? []).forEach(add);
  if (completionMode(base.medium) === "history" && other.rounds < base.rounds) {
    const legacy = legacyCompletion(other, otherLogs);
    const source = legacy?.logId ? otherLogs.find((l) => l.id === legacy.logId) : undefined;
    const mine = source && baseLogs.find((l) => l.id === source.id);
    const removed = !!mine && mine.deletedAt !== null && mine.updatedAt >= source!.updatedAt;
    const edited = !!mine && mine.updatedAt > source!.updatedAt && (mine.date !== source!.date || mine.datePrecision !== source!.datePrecision);
    if (legacy && !removed && !map.has(legacy.id)) add(edited ? { ...legacy, date: mine.date, precision: mine.datePrecision ?? "day" } : legacy);
  }
  return changed ? { ...base, completions: [...map.values()] } : base;
}

export function isFinishedBy(v: unknown): v is FinishedBy {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Record<string, unknown>;
  return (f.logId === null || (typeof f.logId === "string" && f.logId !== "")) && typeof f.round === "number" && Number.isInteger(f.round) && f.round >= 1 && typeof f.at === "string" && f.at !== "";
}

export function isCompletion(v: unknown): v is Completion {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  const str = (x: unknown) => typeof x === "string" && x !== "";
  return str(c.id) && typeof c.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.date) &&
    (c.precision === "day" || c.precision === "month" || c.precision === "year" || c.precision === "unknown") &&
    (c.logId === null || str(c.logId)) && typeof c.round === "number" && Number.isInteger(c.round) && c.round >= 1 &&
    str(c.createdAt) && str(c.updatedAt) && (c.deletedAt === null || str(c.deletedAt));
}
