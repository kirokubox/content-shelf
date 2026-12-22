// 続きの計算：放送済み・既刊・未消化、＋1、記録への自動切り替え。
// 外部情報なしで動く（仕様181 §5.1）。かぞえ帳の「毎週たまる」と同じ考え方。
import { PROGRESS_KIND } from "./constants.js";
import { complete, finishNow, keepCompletion, roundEntry } from "./completionLogic.js";
import type { Finish } from "./completionLogic.js";
import { addDays, nowIso } from "./dateUtils.js";
import { addCour, courPeriodOf, currentRerun, hasCourIn } from "./courLogic.js";
import type { DigitalStore, Log, LogVia, ProgressKind, RangeMedium, VolumeRange, WeeklySchedule, Work } from "./types.js";

export function progressKindOf(work: Pick<Work, "medium">): ProgressKind {
  return PROGRESS_KIND[work.medium];
}

/** firstDate から毎週、today までに来た日（skipDates を除く）。上限 limit 件 */
export function weeklyDates(schedule: WeeklySchedule, today: string, after: string | null = null, limit = 2000): string[] {
  const skips = new Set(schedule.skipDates);
  const out: string[] = [];
  let d = schedule.firstDate;
  for (let i = 0; d <= today && i < limit; i += 1) {
    if (!skips.has(d) && (after === null || d > after)) out.push(d);
    d = addDays(d, 7);
  }
  return out;
}

/**
 * 今日までに出ている最新（放送済みの話数・既刊の巻）。分からなければ null。
 * アニメ・ドラマは schedule があれば放送日から数え、総話数で止める。無ければ手入力の最新。
 * マンガ・小説は総巻数（完結）か手入力の最新巻。
 */
export function availableCount(work: Work, today: string): number | null {
  const kind = progressKindOf(work);
  if (kind === "episode") {
    if (work.schedule) {
      const count = weeklyDates(work.schedule, today).length;
      const latest = count === 0 ? 0 : work.schedule.firstNumber - 1 + count;
      return work.total !== null ? Math.min(latest, work.total) : latest;
    }
    if (work.latestKnown !== null) return work.latestKnown;
    return work.workState === "finished" ? work.total : null;
  }
  if (kind === "volume") {
    if (work.latestKnown !== null) return work.total !== null ? Math.max(work.latestKnown, work.total) : work.latestKnown;
    return work.total;
  }
  return null;
}

/** 週刊誌：まだ読んでいない号の発売日 */
export function unreadIssues(work: Work, today: string): string[] {
  if (!work.schedule) return [];
  return weeklyDates(work.schedule, today, work.readThrough);
}

/** 未消化の数。分からなければ null */
export function unconsumedCount(work: Work, today: string): number | null {
  const kind = progressKindOf(work);
  if (kind === "issue") return work.schedule ? unreadIssues(work, today).length : null;
  if (kind === "none") return null;
  const available = availableCount(work, today);
  if (available === null) return null;
  return Math.max(0, available - (work.progress ?? 0));
}

/** 全部出ていて全部見た／読んだか（＝記録へ自動で移す条件）。完結と分からないときは false */
export function isFullyConsumed(work: Work): boolean {
  const kind = progressKindOf(work);
  if (kind !== "episode" && kind !== "volume") return false;
  if (work.workState !== "finished" || work.total === null || work.progress === null) return false;
  return work.progress >= work.total;
}

/** 今の位置まで進めた、いちばん新しい記録（前の周の完走につながった記録は除く） */
export function lastProgressLog(work: Work, logs: readonly Log[]): Log | null {
  const past = new Set((work.completions ?? []).filter((c) => c.round !== work.rounds).map((c) => c.logId));
  return logs
    .filter((l) => l.workId === work.id && l.deletedAt === null && l.kind === "progress" && l.position !== null && l.position === work.progress && !past.has(l.id))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/**
 * 進行中・休止中で全部見終わっていたら済にする。by＝最後まで進めた記録（完走の日になる。無ければ今日）。
 * 本人が「視聴済みを取り消す」をしたあとは、その後に進めるまで自動で済に戻さない
 */
export function withAutoStatus(work: Work, now: string = nowIso(), by: Finish | null = null): Work {
  if ((work.status !== "active" && work.status !== "paused") || !isFullyConsumed(work)) return work;
  const cancelledAt = roundEntry(work)?.deletedAt;
  if (cancelledAt && !(by?.at && by.at >= cancelledAt)) return work;
  return complete(work, by ?? finishNow(now), now);
}

/** 週刊誌の次に読む号（today までに出ているもの）。無ければ null */
export function nextIssue(work: Work, today: string): string | null {
  const list = unreadIssues(work, today);
  return list.length > 0 ? list[0] : null;
}

/** いま進められる作品だけ、詳細の「次の○を記録」を出す。 */
export function canStepNow(work: Work, today: string): boolean {
  const kind = progressKindOf(work);
  if (kind === "none" || work.status === "done" || work.workState === "upcoming") return false;
  if (kind === "issue") return nextIssue(work, today) !== null;
  return unconsumedCount(work, today) !== 0;
}

export interface StepResult {
  work: Work;
  /** 作る記録の中身（id などは呼び出し側で付ける） */
  log: Pick<Log, "workId" | "kind" | "date" | "position" | "issueDate">;
}

/**
 * ＋1（次の話・次の号・次の巻）。進められないときは null と理由。
 * date は楽しんだ日（長押しで選んだ日。普段は今日）。logId は作る記録の id（最後まで進んだら完走とつなぐ）
 */
export function stepForward(work: Work, date: string, today: string, now: string = nowIso(), logId: string | null = null): StepResult | { error: string } {
  const kind = progressKindOf(work);
  const base = { ...work, touchedAt: now, updatedAt: now, status: work.status === "wish" || work.status === "paused" ? "active" as const : work.status };
  if (kind === "issue") {
    const next = nextIssue(work, today);
    if (!next) return { error: work.schedule ? "次の号はまだ出ていません" : "発売曜日を入れると号を数えられます" };
    return {
      work: { ...base, readThrough: next },
      log: { workId: work.id, kind: "progress", date, position: null, issueDate: next },
    };
  }
  if (kind === "none") return { error: "この作品は続きを数えません" };
  const position = (work.progress ?? 0) + 1;
  if (work.total !== null && position > work.total) return { error: "最後まで進んでいます" };
  const updated = withAutoStatus({ ...base, progress: position }, now, { date, precision: "day", logId, at: now });
  return { work: updated, log: { workId: work.id, kind: "progress", date, position, issueDate: null } };
}

/** 記録を保存したとき、見た話数・読んだ巻を進めるか。記録の編集では動かさない（前の周の最終話を直すと、今の周まで完走になっていたため。v1.9.1） */
export function movesProgress(work: Work, log: Log, isNew: boolean): boolean {
  const kind = progressKindOf(work);
  return isNew && log.kind === "progress" && log.position !== null && (kind === "episode" || kind === "volume") && log.position > (work.progress ?? 0);
}

/** 位置の表示（例：第12話まで／5巻まで／10月12日号まで） */
export function positionLabel(work: Work): string {
  const kind = progressKindOf(work);
  if (kind === "episode") return work.progress ? `第${work.progress}話まで` : "未視聴";
  if (kind === "volume") return work.progress ? `${work.progress}巻まで` : "未読";
  if (kind === "issue") return work.readThrough ? "" : "未読";
  return "";
}

/** 「最新」の表示（例：最新 第13話／全12話／既刊 20巻） */
export function latestLabel(work: Work, today: string): string {
  const kind = progressKindOf(work);
  const available = availableCount(work, today);
  if (kind === "episode") {
    if (work.workState === "finished" && work.total !== null && available === work.total) return `全${work.total}話`;
    return available !== null ? `放送 第${available}話まで` : "";
  }
  if (kind === "volume") {
    if (available === null) return "";
    return work.workState === "finished" ? `全${available}巻` : `既刊 ${available}巻`;
  }
  return "";
}

/** 持っている巻のうち一番大きい巻（持っていなければ 0） */
export function ownedMax(work: Work): number {
  if (!work.owned) return 0;
  return work.owned.ranges.reduce((m, r) => Math.max(m, r.to), 0);
}

export interface OwnedGapSummary {
  count: number;
  ranges: VolumeRange[];
  text: string;
}

/** 1巻から所持最大巻までの間にある抜け。未購入（所持最大巻より後ろ）とは分けて数える。 */
export function ownedGapSummary(work: Work): OwnedGapSummary {
  if (!work.owned?.known || work.owned.ranges.length === 0) return { count: 0, ranges: [], text: "" };
  const max = ownedMax(work);
  const owned = work.owned.ranges
    .map((range) => ({ from: Math.max(1, range.from), to: Math.min(max, range.to) }))
    .filter((range) => range.from <= range.to)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const ranges: VolumeRange[] = [];
  let next = 1;
  for (const range of owned) {
    if (range.to < next) continue;
    if (range.from > next) ranges.push({ from: next, to: range.from - 1 });
    next = Math.max(next, range.to + 1);
    if (next > max) break;
  }
  if (next <= max) ranges.push({ from: next, to: max });
  const count = ranges.reduce((sum, range) => sum + range.to - range.from + 1, 0);
  return {
    count,
    ranges,
    text: ranges.map((range) => range.from === range.to ? `${range.from}` : `${range.from}-${range.to}`).join(", "),
  };
}

/**
 * 新刊を買うシリーズで、まだ買っていない巻の数（既刊 − 持っている最大の巻）。
 * 「新刊を買う」の印が無い・既刊が分からないときは 0
 */
export function unpurchasedCount(work: Work): number {
  if (!work.buying || progressKindOf(work) !== "volume") return 0;
  const latest = availableCount(work, "9999-12-31");
  if (latest === null) return 0;
  return Math.max(0, latest - ownedMax(work));
}

/** 範囲の並びから、1つの巻だけ取り除く（予約中の巻を買ったとき） */
export function removeVolume(ranges: VolumeRange[], n: number): VolumeRange[] {
  const out: VolumeRange[] = [];
  for (const r of ranges) {
    if (n < r.from || n > r.to) out.push({ ...r });
    else {
      if (r.from < n) out.push({ ...r, to: n - 1 });
      if (n < r.to) out.push({ ...r, from: n + 1 });
    }
  }
  return out;
}

/** 「買った」：持っている巻の次の1巻を足す（範囲がつながっていて形も同じならのばす）。購入の段階は「所持」にする */
export function markBoughtNext(work: Work, now: string = nowIso()): Work {
  const owned = work.owned ?? { known: true, ranges: [], reserved: [], place: null, volumeDates: [] };
  const next = ownedMax(work) + 1;
  const ranges = owned.ranges.map((r) => ({ ...r }));
  const lastRange = ranges.find((r) => r.to === next - 1);
  const fmt = work.purchase.format;
  const medium: RangeMedium = fmt === "paper" || fmt === "digital" ? fmt : (lastRange?.medium ?? null);
  const store: DigitalStore | null = medium !== "digital" ? null : fmt === "digital" ? work.purchase.store : (lastRange?.store ?? null);
  if (lastRange && (lastRange.medium ?? null) === medium && (lastRange.store ?? null) === store) lastRange.to = next;
  else ranges.push({ from: next, to: next, medium, store });
  return {
    ...work,
    owned: { ...owned, known: true, ranges, reserved: removeVolume(owned.reserved, next), volumeDates: owned.volumeDates.filter((v) => v.volume !== next) },
    purchase: { ...work.purchase, stage: "owned" },
    updatedAt: now,
    touchedAt: now,
  };
}

/** 「新刊が出た」：既刊を1つ増やす（既刊が分からなければ、持っている巻・読んだ巻の大きい方の次） */
export function markNewVolume(work: Work, now: string = nowIso()): Work {
  const base = Math.max(availableCount(work, "9999-12-31") ?? 0, ownedMax(work), work.progress ?? 0);
  return withAutoStatus({ ...work, latestKnown: base + 1, workState: work.workState === "finished" ? "ongoing" : work.workState, updatedAt: now, touchedAt: now }, now);
}

/** 続きタブの区分（v0.17.0）：現在／途中／予定。中断（休止）は「途中」の一番下にたたむ（区分としては出さない） */
export type ContinueGroup = "current" | "partway" | "planned";

export interface ContinueContext {
  today: string;
  /** その作品の一番新しい記録の視聴手段（無ければ null＝放送として扱う） */
  latestVia: LogVia | null;
}

/**
 * 続きタブの区分（2026-11-19 v0.17.0 で3つに分け直した。見る・読む・遊ぶの進み具合だけで決め、購入では決めない）。
 * 現在（current）＝作品が進行中で、今追っているもの：
 *   アニメ・ドラマ＝放送予定が入っていて完結していない、または今期のクール（本放送で放送中・再放送）が付いていて最新の記録が配信でない
 *   雑誌（号で数えるもの）、読書中で完結していない所持・連載のマンガ（v1.7.0。購入の印 buying では決めない）、プレイ中のゲーム
 * 途中（partway）＝関係が進行中で、現在に入らないもの全部（完結した作品・過去作品・再放送が終わった作品・読書中の小説など）。中断もここ（画面で一番下にたたむ）
 * 予定（planned）＝関係が予定のもの。済は null
 */
export function continueGroup(work: Work, ctx: ContinueContext = { today: "9999-12-31", latestVia: null }): ContinueGroup | null {
  if (work.status === "done") return null;
  if (work.status === "wish") return "planned";
  if (work.status === "paused") return "partway";
  if (work.medium === "game" || work.medium === "magazine") return "current";
  // マンガ（読書中。v1.7.0）：作品の状態と読む手段で決める。「新刊の購入」の印（buying）は使わない
  //   借り読み＝途中（連載中でも）／完結＝途中／それ以外（連載・所持で完結していない。状態の不明・連載前・まだ持っていないものを含む）＝現在
  if (work.medium === "manga") return isLoanManga(work) || work.workState === "finished" ? "partway" : "current";
  if (progressKindOf(work) === "episode") {
    if (work.schedule && work.workState !== "finished") return "current";
    const period = courPeriodOf(ctx.today);
    const rerun = hasCourIn(work, period, "rerun");
    const airing = hasCourIn(work, period, "original") && work.workState === "ongoing";
    if ((rerun || airing) && ctx.latestVia !== "streaming") return "current";
    return "partway";
  }
  return "partway";
}

/**
 * 続きタブの絞り込みの札に使う作品の分け方（v1.7.0）。現在では、読む手段が連載のマンガ（serial）を「マンガ」の札に入れない
 * （「連載」の札と「連載」のたたみで扱う）。forMedia＝種類の札を数える作品。ほかのタブは分けない
 */
export function continueChipWorks<T extends Pick<Work, "medium" | "access" | "status">>(inTab: readonly T[], tab: ContinueGroup): { serial: T[]; forMedia: T[] } {
  if (tab !== "current") return { serial: [], forMedia: [...inTab] };
  return { serial: inTab.filter(isWeeklyManga), forMedia: inTab.filter((w) => !isWeeklyManga(w)) };
}

/** 借り読み（漫喫・レンタル・図書館など）で読むマンガ。manga_cafe は古い保存値 */
export function isLoanManga(work: Pick<Work, "medium" | "access">): boolean {
  return work.medium === "manga" && (work.access === "rental" || work.access === "manga_cafe");
}

/** 中断（休止）か。途中の一番下に「中断」としてたたむ */
export function isStopped(work: Pick<Work, "status">): boolean {
  return work.status === "paused";
}

/** 積読：予定（まだ読み始めていない）で、手元にある（購入の段階が所持）。表示だけの自動判定 */
export function isTsundoku(work: Pick<Work, "status" | "purchase">): boolean {
  return work.status === "wish" && work.purchase.stage === "owned";
}

/** 「2周目」など。1周目は出さない */
export function roundsLabel(work: Pick<Work, "rounds">): string {
  return work.rounds >= 2 ? `${work.rounds}周目` : "";
}

/**
 * 新刊待ち：マンガで、進行中、作品が完結していない、読んだ巻が最新の巻と同じ。
 * 表示だけの自動判定で、保存はしない。
 */
export function isWaitingForNewVolume(work: Work, today: string): boolean {
  if (work.medium !== "manga" || work.status !== "active" || work.workState === "finished") return false;
  const available = availableCount(work, today);
  return available !== null && available > 0 && work.progress === available;
}

/** 次に見る・読むものがある（未消化がある）か。購入は購入画面で扱うので見ない（v0.17.0） */
export function hasNext(work: Work, today: string): boolean {
  return (unconsumedCount(work, today) ?? 0) > 0;
}

/**
 * 今期の再放送の印をつける（v0.17.0）。すでに済（見終えた）の作品なら、2周目以降として最初から（周回数を1つ増やす）。
 * 済でなければ1周目のまま、予定・中断は進行中にする（今期のアニメと「現在」に出すため）
 */
export function addCurrentRerun(work: Work, today: string, now: string = nowIso(), logs: readonly Log[] = []): Work {
  const cours = addCour(work.cours, currentRerun(today));
  const finishedBefore = work.status === "done" || work.completedAt !== null;
  if (finishedBefore) return { ...startAgain(work, now, logs), cours };
  return { ...work, cours, status: "active", updatedAt: now, touchedAt: now };
}

/** 再読・再視聴・再プレイ：記録と今までの完走はそのまま、位置を最初に戻して進行中へ。logs はこの作品の記録 */
export function startAgain(work: Work, now: string = nowIso(), logs: readonly Log[] = []): Work {
  const kept = keepCompletion(work, logs, now);
  return { ...kept, status: "active", progress: null, rounds: Math.max(1, work.rounds) + 1, clearLevel: work.clearLevel === "partway" ? null : work.clearLevel, completedAt: null, completedPrecision: undefined, finishedBy: undefined, touchedAt: now, updatedAt: now };
}

/** 文字列から決まる 0 以上の整数（日替わりの選び方に使う。同じ日なら同じ値） */
function dayHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * ホームの「楽しみの予定」に出す積読（v0.22.0）。
 * 詳細画面で選んだ1冊（homePick）があればそれ。無ければ、積読の小説から日替わりで1冊（2026-11-22 本人「ランダムでもいいかも」）。
 * 開くたびに変わると落ち着かないので、同じ日は同じ本にする
 */
export function homeTsundoku(
  works: readonly Pick<Work, "id" | "medium" | "status" | "purchase" | "homePick" | "deletedAt">[],
  today: string,
): { id: string; random: boolean } | null {
  const alive = works.filter((w) => w.deletedAt === null && isTsundoku(w));
  const picked = alive.find((w) => w.homePick);
  if (picked) return { id: picked.id, random: false };
  const novels = alive.filter((w) => w.medium === "novel").sort((a, b) => a.id.localeCompare(b.id));
  if (novels.length === 0) return null;
  return { id: novels[dayHash(today) % novels.length].id, random: true };
}

/**
 * 完結したマンガの持っている巻（v1.0.0。本人「完結作品で完結まで単行本持ってる持ってないが分かりにくい」）。
 * 一覧の行と詳細に文字で出す。完結していない・マンガ以外は空
 */
export function ownedVolumesText(work: Pick<Work, "medium" | "workState" | "owned" | "purchase" | "total" | "latestKnown">): string {
  if (work.medium !== "manga" || work.workState !== "finished") return "";
  const vols = new Set<number>();
  for (const r of work.owned?.ranges ?? []) for (let v = r.from; v <= r.to && v - r.from < 1000; v++) vols.add(v);
  const total = work.total ?? work.latestKnown;
  if (vols.size === 0) return work.purchase.stage === "owned" ? "所持（巻は不明）" : "未所持";
  if (total !== null && total > 0) return vols.size >= total ? "全巻所持" : `${vols.size}/${total}巻所持`;
  return `${vols.size}巻所持`;
}

/** 連載（雑誌・アプリで話ごとに読む）で追っているマンガ（巻を数えない。「＋1巻」を出さず、読み終えたら記録を書く。v1.0.0。v1.7.0 から呼び名が「連載」） */
export function isWeeklyManga(work: Pick<Work, "medium" | "access" | "status">): boolean {
  return work.medium === "manga" && work.access === "weekly" && work.status !== "done";
}
