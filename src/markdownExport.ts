// 全記録をテキスト（Markdown）で書き出す。好きなもの台帳やAIの振り返りの材料（仕様181 §6.1）
import { CLEAR_LABEL, EVENT_KIND_LABEL, LOG_VIA_LABEL, MEDIUM_LABEL, accessText, expectLabel, purchaseFormatText, workStateWord, workStatusWord } from "./constants.js";
// 書き出しの表記は既存ファイルとの互換性のため維持する。画面表示だけ新しい呼び名にする。
const exportPurchaseStage = { none: "持ってない", planned: "買う予定", reserved: "予約済み", owned: "持ってる" } as const;
const exportWorkState = (word: string) => ({ 既刊: "発売済", 公開: "公開済", 開催: "開催済" } as Record<string, string>)[word] ?? word;
import { fuzzyKey, workExpect } from "./expectLogic.js";
import { volumeList, volumesText } from "./purchaseLogic.js";
import { subLabel } from "./courLogic.js";
import { completionMode, effectiveCompletions, groupLogs } from "./completionLogic.js";
import { isoToDateKey } from "./dateUtils.js";
import { logInRange } from "./exportRange.js";
import { personNames } from "./linkLogic.js";
import { progressKindOf, roundsLabel } from "./progressLogic.js";
import type { DataSet, DatePrecision, Log, Work } from "./types.js";
import { MEDIA } from "./types.js";

function stars(n: number | null): string {
  return n ? `★${n}` : "";
}

function dateText(date: string, precision: DatePrecision | undefined): string {
  return precision === "unknown" ? "日付不明" : precision === "year" ? date.slice(0, 4) : precision === "month" ? date.slice(0, 7) : date;
}

function logLine(work: Work, l: Log, data: DataSet): string {
  const kind = progressKindOf(work);
  const what = l.position ? (kind === "episode" ? `第${l.position}話` : `${l.position}巻`) : l.issueDate ? `${l.issueDate}発売の号` : "";
  const date = dateText(l.date, l.datePrecision);
  const via = l.impression ? "感想" : l.via ? LOG_VIA_LABEL[l.via] : "";
  // 視聴手段と場所が同じ言葉（配信など）のときは1回だけ
  const parts = [date, what, l.entryTitle, personNames(data, l.personIds ?? []).join("、"), via, l.place && l.place !== via ? l.place : "", stars(l.rating)].filter(Boolean).join("　");
  const note = l.note ? `\n    - ${l.note.replace(/\n+/g, "\n      ")}` : "";
  return `  - ${parts}${note}`;
}

/** from〜to（YYYY-MM-DD、どちらも含む）の記録だけにするときは range を渡す。label は見出しに出す期間の名前 */
export function buildMarkdown(data: DataSet, exportedAt: string, range?: { from: string; to: string; label?: string }): string {
  const every = groupLogs(data.logs);
  const logsByWork = new Map<string, Log[]>();
  for (const l of data.logs) {
    if (l.deletedAt !== null) continue;
    if (range && !logInRange(l.date, l.datePrecision, range)) continue;
    logsByWork.set(l.workId, [...(logsByWork.get(l.workId) ?? []), l]);
  }
  const lines: string[] = ["# コンテンツ棚の記録", "", `- 書き出し：${exportedAt}`];
  if (range) lines.push(`- 期間：${range.label ? `${range.label}　` : ""}${range.from}〜${range.to}（期間内に記録がある作品だけ。年だけ・年月だけの記録は、その年・月がまるごと期間に入るときだけ）`);
  lines.push("- 「状態」（視聴中・視聴済など）は書き出した時点のもの。「作品：」は作品そのものの状態（放送中・完結など）、クールは「2025年夏」「再放送 2026年秋」の形、「購入：」は持ってる・買う予定など（形は 紙／電子・（入れた名前） など）、「読む手段：」は 連載・借り読み など、発売日・公開日・開催日・放送開始日は楽しみの日（月だけ・年だけもある）。記録の「日付不明」は、楽しんだ日が分からない記録。話数・巻は記録したものだけで、空欄は分からないことを表す", "");
  for (const m of MEDIA) {
    const works = data.works
      .filter((w) => w.deletedAt === null && w.medium === m)
      .filter((w) => !range || logsByWork.has(w.id))
      .sort((a, b) => a.title.localeCompare(b.title, "ja"));
    if (works.length === 0) continue;
    lines.push(`## ${MEDIUM_LABEL[m]}（${works.length}）`, "");
    for (const w of works) {
      const fr = w.franchiseId ? data.franchises.find((f) => f.id === w.franchiseId)?.title : undefined;
      const people = personNames(data, w.personIds);
      const sub = subLabel(w);
      const head = [w.title + (sub ? ` ${sub.replace(/　/g, " ")}` : ""), workStatusWord(w, w.status)];
      if (w.workState) head.push(`作品：${exportWorkState(workStateWord(w.medium, w.workState))}`);
      const rounds = roundsLabel(w);
      if (rounds) head.push(rounds);
      if (w.medium === "live" && w.eventKind) head.push(EVENT_KIND_LABEL[w.eventKind]);
      if (w.isOriginal) head.push("原作");
      if (w.platform) head.push(w.platform);
      if (w.clearLevel) head.push(CLEAR_LABEL[w.clearLevel]);
      const fmt = purchaseFormatText(w.purchase.format, w.purchase.store);
      if (w.purchase.stage !== "none") head.push(`購入：${exportPurchaseStage[w.purchase.stage]}${fmt ? `（${fmt}）` : ""}`);
      if (w.price !== null) head.push(`価格：${w.price}円`);
      if (w.pricePerVolume !== null) head.push(`1冊の目安：${w.pricePerVolume}円`);
      if (w.access) head.push(`${w.medium === "manga" ? "読む手段" : "見る手段"}：${accessText(w.access, w.accessStore)}`);
      const expect = workExpect(w);
      if (expect) head.push(`${expectLabel(w.medium)}：${fuzzyKey(expect)}`);
      if (w.progress) head.push(progressKindOf(w) === "episode" ? `第${w.progress}話まで` : `${w.progress}巻まで`);
      // 最後まで見た・読んだ日（続きものなど。映画・小説は下の記録1件が1回）
      const done = effectiveCompletions(w, every.get(w.id) ?? []);
      if (done.length > 0) head.push(`記録へ ${done.map((c) => dateText(c.date, c.precision)).join("、")}`);
      else if (w.status === "done" && w.completedAt && completionMode(w.medium) !== "history") head.push(`記録へ ${w.completedPrecision ? dateText(w.completedAt.slice(0, 10), w.completedPrecision) : isoToDateKey(w.completedAt)}`);
      lines.push(`- ${head.join("｜")}`);
      if (fr) lines.push(`  - 親作品：${fr}`);
      const reserved = volumeList(w.owned?.reserved);
      if (reserved.length) lines.push(`  - 予約中の巻：${volumesText(reserved)}`);
      if (w.owned?.volumeDates.length) lines.push(`  - 巻ごとの発売日：${w.owned.volumeDates.map((v) => `${v.volume}巻 ${fuzzyKey(v.date)}`).join("、")}`);
      if (people.length) lines.push(`  - 人物：${people.join("、")}`);
      if (w.setlist) lines.push(`  - ${w.medium === "music" ? "収録曲" : "セットリスト"}：${w.setlist.replace(/\n+/g, " / ")}`);
      if (w.memo) lines.push(`  - メモ：${w.memo.replace(/\n+/g, " ")}`);
      const logs = (logsByWork.get(w.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
      for (const l of logs) lines.push(logLine(w, l, data));
    }
    lines.push("");
  }
  return lines.join("\n");
}
