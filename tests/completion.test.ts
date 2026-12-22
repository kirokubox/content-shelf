// v2.0.0：完走の履歴と集計。架空データだけ
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup, planMerge, planUpdate } from "../src/backup.js";
import { effectiveCompletions, finishes, undoWork } from "../src/completionLogic.js";
import { applyChanges } from "../src/dataOps.js";
import { buildMarkdown } from "../src/markdownExport.js";
import { addCurrentRerun, startAgain, stepForward, withAutoStatus, lastProgressLog } from "../src/progressLogic.js";
import { buildRecordItems, finishText, timesText } from "../src/recordItems.js";
import { cancelFinish, settleEdited, workAfterDelete, workAfterSave, workWithStatus } from "../src/recordLogic.js";
import { completedCount, monthSummary, monthlyCounts, recordedYears, soFarText, summarize, yearSummary } from "../src/summaryLogic.js";
import { MEDIA } from "../src/types.js";
import type { DataSet, Log, Medium, Work } from "../src/types.js";
import { emptyWork, newLog } from "../src/workFactory.js";

const T1 = "2025-03-20T03:00:00.000Z";
const T2 = "2026-12-20T03:00:00.000Z";
const T3 = "2026-12-21T03:00:00.000Z";
const TODAY = "2026-12-22";
const ds = (work: Work | Work[], logs: Log[] = []): DataSet => ({ franchises: [], people: [], works: Array.isArray(work) ? work : [work], logs });
const make = (medium: Medium, patch: Partial<Work> = {}): Work => ({ ...emptyWork(medium, T1), title: `架空の${medium}`, status: "active", ...patch });
const series = (medium: Medium, total: number, patch: Partial<Work> = {}) => make(medium, { workState: "finished", total, ...patch });
/** 年ごとと累計の「最後まで」 */
const done = (d: DataSet) => ({ y25: yearSummary(d, "2025").completed, y26: yearSummary(d, "2026").completed, all: completedCount(d, "all", TODAY) });

/** ＋1（画面と同じ手順） */
function step(d: DataSet, id: string, date: string, now: string): DataSet {
  const work = d.works.find((w) => w.id === id)!;
  const log = newLog({ workId: id, kind: "progress", date }, now);
  const r = stepForward(work, date, TODAY, now, log.id);
  assert.ok(!("error" in r));
  return applyChanges(d, { works: [r.work], logs: [{ ...log, ...r.log }] });
}
function save(d: DataSet, log: Log, now: string, isNew = true, finish = false): DataSet {
  const work = d.works.find((w) => w.id === log.workId)!;
  return applyChanges(d, { works: [workAfterSave(work, d.logs, log, isNew, finish, now)], logs: [log] });
}
function remove(d: DataSet, log: Log, now: string): DataSet {
  const work = d.works.find((w) => w.id === log.workId)!;
  return applyChanges(d, { works: [workAfterDelete(work, d.logs, log, now)], logs: [{ ...log, deletedAt: now }] });
}
const logsOf = (d: DataSet) => d.logs.filter((l) => l.deletedAt === null);

/** 2025年3月に1周、2026年12月に2周目を完走 */
function twice(medium: Medium): DataSet {
  let d = ds(series(medium, 3));
  const id = d.works[0].id;
  for (const x of ["01", "02", "03"]) d = step(d, id, `2025-03-${x}`, T1);
  d = applyChanges(d, { works: [startAgain(d.works[0], T2, d.logs)] });
  for (const x of ["18", "19", "20"]) d = step(d, id, `2026-12-${x}`, T2);
  return d;
}

test("前年と今年に1周ずつ：各年1回、累計1作品2回（アニメ・ドラマ・マンガ）", () => {
  for (const m of ["anime", "drama", "manga"] as const) {
    const d = twice(m);
    assert.deepEqual(done(d), { y25: 1, y26: 1, all: { works: 1, times: 2 } }, m);
    assert.equal(d.works[0].status, "done");
    assert.equal(d.works[0].rounds, 2);
  }
});

test("映画・小説・イベント・映像作品・その他は、鑑賞の記録1件が1回", () => {
  for (const m of ["movie", "novel", "live", "video", "other"] as const) {
    let d = ds(make(m, { status: "wish" }));
    const id = d.works[0].id;
    d = save(d, newLog({ workId: id, kind: "view", date: "2025-05-01" }, T1), T1);
    d = save(d, newLog({ workId: id, kind: "view", date: "2026-12-10" }, T2), T2);
    assert.deepEqual(done(d), { y25: 1, y26: 1, all: { works: 1, times: 2 } }, m);
    assert.equal(buildRecordItems(d).length, 2);
  }
});

test("古い完了日だけのデータ：1回と数え、完了日が消える操作のあとも過去の回数が変わらない", () => {
  const old = series("anime", 12, { status: "done", progress: 12, completedAt: "2025-03-10T03:00:00.000Z" });
  assert.deepEqual(done(ds(old)), { y25: 1, y26: 0, all: { works: 1, times: 1 } });
  const ways: Record<string, Work> = {
    再視聴: startAgain(old, T2, []),
    再放送: addCurrentRerun(old, TODAY, T2, []),
    視聴予定: workWithStatus(old, [], "wish", T2),
    中断: workWithStatus(old, [], "paused", T2),
    編集画面: settleEdited(old, { ...old, status: "wish", title: "直した題名" }, [], { date: TODAY, precision: "day", logId: null }, T2),
  };
  for (const [name, w] of Object.entries(ways)) {
    assert.equal(w.completedAt, null, name);
    assert.deepEqual(done(ds(w)), { y25: 1, y26: 0, all: { works: 1, times: 1 } }, name);
  }
  assert.equal(ways.編集画面.title, "直した題名");
  // 元のデータは書き換えない
  assert.equal(old.completions, undefined);
});

test("取り消し：直近の周の完走だけを消し、前の周は残す。古い完了日だけの作品でも同じ", () => {
  for (const m of ["anime", "manga"] as const) {
    const d = twice(m);
    const c = cancelFinish(d.works[0], d.logs, T3);
    assert.equal(c.work.status, "active");
    assert.deepEqual(c.logs, []);
    const after = applyChanges(d, { works: [c.work] });
    assert.deepEqual(done(after), { y25: 1, y26: 0, all: { works: 1, times: 1 } });
    // 自動の判定で、取り消した完走が戻らない
    assert.equal(withAutoStatus(c.work, T3, { date: "2026-12-20", precision: "day", logId: "x", at: T2 }).status, "active");
    // もう一度済にすれば、同じ周として1回だけ
    const again = applyChanges(after, { works: [workWithStatus(c.work, d.logs, "done", T3)] });
    assert.deepEqual(done(again).all, { works: 1, times: 2 });
  }
  const old = series("anime", 12, { status: "done", progress: 12, completedAt: T1 });
  assert.deepEqual(done(ds(cancelFinish(old, [], T3).work)).all, { works: 0, times: 0 });
});

test("小説の読了を取り消す：書いた感想は残して回数だけ減らす。前の読了はそのまま", () => {
  let d = ds(make("novel"));
  const id = d.works[0].id;
  d = save(d, newLog({ workId: id, kind: "view", date: "2025-04-01" }, T1), T1, true, true);
  d = applyChanges(d, { works: [startAgain(d.works[0], T2, d.logs)] });
  d = save(d, newLog({ workId: id, kind: "view", date: "2026-12-10", note: "架空の感想", rating: 4 }, T2), T2, true, true);
  assert.deepEqual(done(d).all, { works: 1, times: 2 });
  const c = cancelFinish(d.works[0], d.logs, T3);
  const after = applyChanges(d, { works: [c.work], logs: c.logs });
  assert.equal(after.works[0].status, "active");
  assert.deepEqual(done(after), { y25: 1, y26: 0, all: { works: 1, times: 1 } });
  assert.ok(buildRecordItems(after).some((r) => r.log?.note === "架空の感想"));
});

test("感想だけの追加・編集・削除では、作品・鑑賞・進捗・最後までが動かない。記録タブには出る", () => {
  let d = twice("anime");
  const before = monthSummary(d, "2026-12");
  const id = d.works[0].id;
  const note = newLog({ workId: id, kind: "view", date: "2026-12-21", impression: true, note: "よかった", rating: 5 }, T3);
  const numbers = (x: DataSet) => { const s = monthSummary(x, "2026-12"); return [s.works.length, s.views, s.progress, s.completed]; };
  const base = [before.works.length, before.views, before.progress, before.completed];
  assert.deepEqual(base, [1, 0, 3, 1]);
  d = save(d, note, T3);
  assert.deepEqual(numbers(d), base);
  d = save(d, { ...note, note: "直した", date: "2026-12-20" }, T3, false);
  assert.deepEqual(numbers(d), base);
  // 完走の行と感想の行の両方が残る
  const rows = buildRecordItems(d).filter((r) => r.date.startsWith("2026-12"));
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((r) => r.done).length, 1);
  // 星・感想は眺める側に入る
  assert.equal(monthSummary(d, "2026-12").reviewed[0].rating, 5);
  assert.deepEqual(numbers(remove(d, note, T3)), base);
  // 感想だけの月は、作品の数に入れずに感想を見返せる
  const other = twice("anime");
  const jan = save(other, { ...note, workId: other.works[0].id, date: "2026-01-05" }, T3);
  assert.equal(monthSummary(jan, "2026-01").works.length, 0);
  assert.equal(monthSummary(jan, "2026-01").reviewed.length, 1);
});

test("鑑賞に感想を書いたときは、本文の有無に関係なく1回", () => {
  for (const note of ["", "架空の感想"]) {
    const w = make("movie", { status: "wish" });
    const s = monthSummary(save(ds(w), newLog({ workId: w.id, kind: "view", date: "2026-12-10", note }, T2), T2), "2026-12");
    assert.deepEqual([s.works.length, s.views, s.progress, s.completed], [1, 1, 0, 1]);
  }
});

test("05の例：映画1回とアニメ12話の完走と感想1件で、鑑賞1・進捗12・最後まで2", () => {
  const anime = series("anime", 12, { rounds: 2, completions: [{ id: "c1", date: "2025-03-01", precision: "day", round: 1, logId: null, createdAt: T1, updatedAt: T1, deletedAt: null }] });
  const movie = make("movie", { status: "done" });
  let d = ds([anime, movie]);
  for (let i = 1; i <= 12; i += 1) d = step(d, anime.id, `2026-12-${String(i).padStart(2, "0")}`, T2);
  d = save(d, newLog({ workId: anime.id, kind: "view", date: "2026-12-13", impression: true, note: "感想" }, T3), T3);
  d = save(d, newLog({ workId: movie.id, kind: "view", date: "2026-12-10" }, T2), T2);
  const s = monthSummary(d, "2026-12");
  assert.deepEqual([s.works.length, s.views, s.progress, s.completed], [2, 1, 12, 2]);
  assert.equal(monthlyCounts(d, "2026")[11], s.views + s.progress);
  assert.deepEqual(completedCount(d, "all", TODAY), { works: 2, times: 3 });
  assert.deepEqual(summarize(d, "all", TODAY).map((r) => [r.medium, r.works, soFarText(r)]), [["anime", 1, "進捗12回"], ["movie", 1, "鑑賞1回"]]);
});

test("最終話の記録：完走の日は記録の日。日付を直すと一緒に動き、消すと1話戻って自動でも復活しない", () => {
  let d = ds(series("anime", 3, { progress: 2 }));
  const id = d.works[0].id;
  d = step(d, id, "2026-11-30", T2);
  assert.equal(monthSummary(d, "2026-11").completed, 1);
  assert.equal(monthSummary(d, "2026-12").completed, 0);
  const last = logsOf(d)[0];
  const moved = save(d, { ...last, date: "2026-12-01" }, T3, false);
  assert.deepEqual([monthSummary(moved, "2026-11").completed, monthSummary(moved, "2026-12").completed], [0, 1]);
  assert.equal(moved.works[0].completedAt?.slice(0, 10), "2026-12-01");
  const gone = remove(d, last, T3);
  assert.deepEqual([gone.works[0].status, gone.works[0].progress, gone.works[0].completedAt], ["active", 2, null]);
  assert.equal(withAutoStatus(gone.works[0], T3).status, "active");
  assert.equal(completedCount(gone, "all", TODAY).times, 0);
  // もう一度最終話を記録すれば、完走は1回
  assert.equal(completedCount(step(gone, id, "2026-12-22", "2026-12-22T03:00:00.000Z"), "all", TODAY).times, 1);
});

test("前の周の最終話を直す・消すと、その周の完走だけが動く", () => {
  const d = twice("anime");
  const first = d.logs.find((l) => l.date === "2025-03-03")!;
  const moved = save(d, { ...first, date: "2024-12-31" }, T3, false);
  assert.deepEqual([yearSummary(moved, "2024").completed, done(moved).y25, done(moved).y26], [1, 0, 1]);
  assert.equal(moved.works[0].completedAt?.slice(0, 10), "2026-12-20");
  const gone = remove(d, first, T3);
  assert.deepEqual([gone.works[0].status, gone.works[0].progress], ["done", 3]);
  assert.deepEqual(done(gone), { y25: 0, y26: 1, all: { works: 1, times: 1 } });
});

test("古いデータでも、最終話の記録を消すと完走が取り消される", () => {
  const w = series("anime", 12, { status: "done", progress: 12, completedAt: "2026-12-05T03:00:00.000Z" });
  const log = newLog({ workId: w.id, kind: "progress", date: "2026-12-04", position: 12 }, T1);
  const gone = remove(ds(w, [log]), log, T3);
  assert.deepEqual([gone.works[0].status, gone.works[0].progress], ["active", 11]);
  assert.equal(completedCount(gone, "all", TODAY).times, 0);
  assert.equal(buildRecordItems(gone).length, 0);
});

test("＋1の取り消し：作品も完走も元に戻り、間に取ったバックアップで更新しても復活しない", () => {
  const start = ds(series("anime", 3, { progress: 2 }));
  const after = step(start, start.works[0].id, "2026-12-20", T2);
  const between = parseBackup(JSON.stringify(buildBackup(after, T2)));
  assert.ok(between.ok);
  const undone = applyChanges(after, { works: [undoWork(start.works[0], after.works[0], T3)], logs: [{ ...after.logs[0], deletedAt: T3, updatedAt: T3 }] });
  assert.deepEqual([undone.works[0].status, undone.works[0].progress], ["active", 2]);
  assert.equal(completedCount(applyChanges(undone, planUpdate(undone, between.data).changes), "all", TODAY).times, 0);
  // 再視聴の取り消しは、1周目が済のまま1回
  const d = applyChanges(start, { works: [workWithStatus(start.works[0], [], "done", T1)] });
  const again = startAgain(d.works[0], T2, []);
  assert.equal(completedCount(ds(undoWork(d.works[0], again, T3)), "all", TODAY).times, 1);
  const old = series("anime", 12, { status: "done", progress: 12, completedAt: T1 });
  assert.equal(completedCount(ds(undoWork(old, startAgain(old, T2, []), T3)), "all", TODAY).times, 1);
});

test("映画の記録を全部消すと、回数0・記録タブに出ない・作品は残る。取り消せば戻る", () => {
  const w = make("movie", { status: "wish" });
  let d = ds(w);
  const a = newLog({ workId: w.id, kind: "view", date: "2025-05-01" }, T1);
  const b = newLog({ workId: w.id, kind: "view", date: "2026-12-10" }, T2);
  d = save(save(d, a, T1), b, T2);
  d = remove(d, a, T3);
  assert.deepEqual(done(d), { y25: 0, y26: 1, all: { works: 1, times: 1 } });
  const beforeLast = d;
  d = remove(d, b, T3);
  assert.deepEqual(done(d).all, { works: 0, times: 0 });
  assert.equal(buildRecordItems(d).length, 0);
  assert.equal(d.works[0].deletedAt, null);
  // 編集画面で保存し直しても、完了日が付いて復活しない
  const edited = settleEdited(d.works[0], { ...d.works[0], title: "直した" }, d.logs, { date: TODAY, precision: "day", logId: null }, T3);
  assert.equal(buildRecordItems(ds(edited, d.logs)).length, 0);
  const undone = applyChanges(d, { works: [undoWork(beforeLast.works[0], d.works[0], T3)], logs: [b] });
  assert.equal(completedCount(undone, "all", TODAY).times, 1);
});

test("v1.9 までに記録を消して、完了日だけが残っている映画も出し直さない。もう一度見れば数える", () => {
  const w = make("movie", { status: "done", completedAt: "2026-11-01T00:00:00.000Z", completedPrecision: "day" });
  const removed = { ...newLog({ workId: w.id, kind: "view", date: "2026-11-01" }, T1), deletedAt: T2 };
  const d = ds(w, [removed]);
  assert.equal(buildRecordItems(d).length, 0);
  assert.equal(completedCount(d, "all", TODAY).times, 0);
  assert.equal(completedCount(save(d, newLog({ workId: w.id, kind: "view", date: "2026-12-21" }, T3), T3), "all", TODAY).times, 1);
});

test("完了日だけの映画：後の日の鑑賞を足すと前の1回も残り、同じ日か前の日ならその1回の記録になる", () => {
  const w = make("movie", { status: "done", completedAt: "2025-06-01T03:00:00.000Z" });
  assert.deepEqual(buildRecordItems(ds(w)).map((r) => [r.date, r.dateOnly]), [["2025-06-01", true]]);
  const later = save(ds(w), newLog({ workId: w.id, kind: "view", date: "2026-12-10" }, T2), T2);
  assert.deepEqual(done(later), { y25: 1, y26: 1, all: { works: 1, times: 2 } });
  const same = save(ds(w), newLog({ workId: w.id, kind: "view", date: "2025-06-01" }, T2), T2);
  assert.deepEqual(done(same).all, { works: 1, times: 1 });
  const earlier = save(ds(w), newLog({ workId: w.id, kind: "view", date: "2015-01-01", datePrecision: "year" }, T2), T2);
  assert.deepEqual(done(earlier).all, { works: 1, times: 1 });
  assert.equal(yearSummary(earlier, "2015").completed, 1);
});

test("全12種類：1つの操作で増える数（作品・鑑賞・進捗・最後まで）", () => {
  const nums = (d: DataSet) => { const s = monthSummary(d, "2026-12"); return [s.works.length, s.views, s.progress, s.completed]; };
  const viewed: Record<Medium, number[]> = {
    anime: [1, 1, 0, 0], drama: [1, 1, 0, 0], magazine: [1, 1, 0, 0], manga: [1, 1, 0, 0], game: [1, 1, 0, 0],
    novel: [1, 1, 0, 1], movie: [1, 1, 0, 1], live: [1, 1, 0, 1], video: [1, 1, 0, 1], other: [1, 1, 0, 1],
    channel: [1, 1, 0, 0], music: [1, 1, 0, 0],
  };
  const marked: Record<Medium, number[]> = {
    anime: [1, 0, 0, 1], drama: [1, 0, 0, 1], manga: [1, 0, 0, 1], game: [1, 0, 0, 1], magazine: [0, 0, 0, 0],
    novel: [1, 0, 0, 1], movie: [1, 0, 0, 1], live: [1, 0, 0, 1], video: [1, 0, 0, 1], other: [1, 0, 0, 1],
    channel: [0, 0, 0, 0], music: [0, 0, 0, 0],
  };
  for (const m of MEDIA) {
    const w = make(m);
    const log = newLog({ workId: w.id, kind: "view", date: "2026-12-10" }, T2);
    assert.deepEqual(nums(save(ds(w), log, T2)), viewed[m], `${m} 鑑賞`);
    assert.deepEqual(nums(save(ds(w), { ...log, impression: true }, T2)), [0, 0, 0, 0], `${m} 感想だけ`);
    assert.deepEqual(nums(ds(workWithStatus(w, [], "done", T2))), marked[m], `${m} 状態だけ`);
  }
  // 週刊誌の1号、続きものの1話・1巻
  for (const [m, patch] of ([["anime", {}], ["drama", {}], ["manga", {}], ["magazine", { schedule: { firstDate: "2026-12-07", firstNumber: 1, skipDates: [] } }]] as [Medium, Partial<Work>][])) {
    const w = make(m, patch);
    assert.deepEqual(nums(step(ds(w), w.id, "2026-12-10", T2)), [1, 0, 1, 0], m);
  }
});

test("ゲーム：途中までは数えない。再プレイしても前のクリアが残る", () => {
  const clear = workWithStatus(make("game"), [], "done", T1);
  assert.equal(completedCount(ds(clear), "all", TODAY).times, 1);
  const partway = { ...clear, clearLevel: "partway" as const };
  assert.equal(completedCount(ds(partway), "all", TODAY).times, 0);
  assert.equal(buildRecordItems(ds(clear))[0].dateOnly, false);
  assert.equal(finishText(partway, effectiveCompletions(partway, [])[0]), "途中まで");
  const replay = startAgain(clear, T2, []);
  const second = workWithStatus(replay, [], "done", T2);
  assert.deepEqual(completedCount(ds(second), "all", TODAY), { works: 1, times: 2 });
  assert.equal(timesText(second, []), "クリア2回");
  // 途中までから再プレイしても、途中までの分は数えないまま
  assert.equal(completedCount(ds(startAgain(partway, T2, [])), "all", TODAY).times, 0);
});

test("連載マンガの読了の記録を消すと、完走も取り消される。古いマンガの感想を消しても、手動の読了は残る", () => {
  const w = make("manga", { access: "weekly" });
  const log = newLog({ workId: w.id, kind: "view", date: "2026-12-10" }, T2);
  const d = save(ds(w), log, T2, true, true);
  assert.deepEqual([d.works[0].status, completedCount(d, "all", TODAY).times, buildRecordItems(d).length], ["done", 1, 1]);
  const gone = remove(d, log, T3);
  assert.deepEqual([gone.works[0].status, completedCount(gone, "all", TODAY).times, buildRecordItems(gone).length], ["active", 0, 0]);
  const old = make("manga", { status: "done", completedAt: T1 });
  const oldLog = newLog({ workId: old.id, kind: "view", date: "2025-03-20" }, T1);
  assert.equal(buildRecordItems(ds(old, [oldLog])).length, 1);
  // 旧版のマンガは、記録と一緒に読了になったのか、別々に付けたのかを見分けられないので、記録を消しても読了の日は残す
  assert.equal(completedCount(ds(old, [{ ...oldLog, deletedAt: T2 }]), "all", TODAY).times, 1);
});

test("日付の細かさ：年だけは年と累計、月だけは月から、日付不明は累計だけ", () => {
  const w = make("anime");
  const at = (date: string, precision: "month" | "year" | "unknown") => ds({ ...w, status: "done", completedAt: `${date}T00:00:00.000Z`, completedPrecision: precision });
  const nums = (d: DataSet) => [monthSummary(d, "2026-01").completed, yearSummary(d, "2026").completed, completedCount(d, "all", TODAY).times];
  assert.deepEqual(nums(at("2026-01-01", "year")), [0, 1, 1]);
  assert.deepEqual(nums(at("2026-01-01", "month")), [1, 1, 1]);
  assert.deepEqual(nums(at("1900-01-01", "unknown")), [0, 0, 1]);
  assert.deepEqual(recordedYears(at("1900-01-01", "unknown")), []);
  assert.deepEqual(recordedYears(at("2026-01-01", "year")), ["2026"]);
});

test("古い完了日は端末の日付で数え、記録タブと同じ月に入る（月初の朝）", () => {
  // 端末の 12/1 朝8時
  const w = make("anime", { status: "done", completedAt: new Date(2026, 11, 1, 8, 0, 0).toISOString() });
  assert.equal(monthSummary(ds(w), "2026-12").completed, 1);
  assert.equal(monthSummary(ds(w), "2026-11").completed, 0);
  assert.equal(buildRecordItems(ds(w))[0].date, "2026-12-01");
  const now = new Date(2026, 11, 1, 0, 30, 0).toISOString();
  assert.equal(monthSummary(ds(workWithStatus(make("anime"), [], "done", now)), "2026-12").completed, 1);
});

test("記録タブ：最終話の進捗と完走は1行。進捗を出すと印が付き、隠すと完走の行になる", () => {
  const d = twice("anime");
  const hidden = buildRecordItems(d);
  assert.deepEqual(hidden.map((r) => [r.date, r.log, finishText(r.work, r.done!)]), [["2026-12-20", null, "完走（2周目）"], ["2025-03-03", null, "完走"]]);
  const shown = buildRecordItems(d, true);
  assert.equal(shown.length, 6);
  assert.deepEqual(shown.filter((r) => r.done).map((r) => r.log?.position), [3, 3]);
  // 古いデータ（完了日が操作した日にずれている）でも1行にまとまる
  const old = series("anime", 3, { status: "done", progress: 3, completedAt: T3 });
  const log = newLog({ workId: old.id, kind: "progress", date: "2026-12-01", position: 3 }, T1);
  assert.equal(buildRecordItems(ds(old, [log]), true).length, 1);
  assert.equal(buildRecordItems(ds(old, [log]))[0].dateOnly, false);
});

test("新しい登録：見終えた日が分からなければ日付不明。2周目からなら1周目の完走を残す", () => {
  const unknown = { date: "1900-01-01", precision: "unknown" as const, logId: null };
  for (const m of ["anime", "manga", "game", "movie"] as const) {
    const w = settleEdited(null, make(m, { status: "done" }), [], unknown, T2);
    assert.deepEqual([monthSummary(ds(w), "2026-12").completed, completedCount(ds(w), "all", TODAY).times], [0, 1], m);
  }
  const second = settleEdited(null, make("anime"), [], unknown, T2, { seenBefore: true });
  assert.deepEqual([second.status, second.rounds, completedCount(ds(second), "all", TODAY).times], ["active", 2, 1]);
  // 編集で日付を入れると、その日に移る
  const w = settleEdited(null, make("anime", { status: "done" }), [], unknown, T2);
  const dated = settleEdited(w, w, [], { date: "2025-08-01", precision: "month", logId: null }, T3);
  assert.deepEqual([yearSummary(ds(dated), "2025").completed, completedCount(ds(dated), "all", TODAY).times], [1, 1]);
  // 何も変えずに保存しても動かない
  const same = settleEdited(w, w, [], unknown, T3);
  assert.deepEqual(finishes(same, []), finishes(w, []));
});

test("AniListの確認で済になるとき：完走の日は確認した日ではなく、最後の話を記録した日", () => {
  const w = make("anime", { progress: 12, total: 12, workState: "finished" });
  const log = newLog({ workId: w.id, kind: "progress", date: "2026-11-28", position: 12 }, T1);
  const by = lastProgressLog(w, [log])!;
  const r = withAutoStatus(w, T3, { date: by.date, precision: "day", logId: by.id, at: by.createdAt });
  assert.deepEqual([r.status, r.completedAt?.slice(0, 10)], ["done", "2026-11-28"]);
});

test("バックアップ：完走の履歴が残る。古い版1〜3の形も読め、更新・追加を2回続けても回数が同じ", () => {
  const d = twice("anime");
  const round = parseBackup(JSON.stringify(buildBackup(d, T3)));
  assert.ok(round.ok);
  assert.deepEqual(round.data.works[0].completions, d.works[0].completions);
  assert.deepEqual(done(round.data), done(d));
  assert.equal(planUpdate(d, round.data).counts[0].kept, 1);
  assert.equal(planMerge(d, round.data).add.works.length, 0);
  // 履歴の無い古い版で触った作品の方が新しくても、履歴は消えない
  const { completions: _c, ...plain } = d.works[0];
  const older = { ...plain, memo: "古い版で書いたメモ", updatedAt: "2026-12-30T00:00:00.000Z" } as Work;
  let cur = d;
  for (let i = 0; i < 2; i += 1) {
    cur = applyChanges(cur, planUpdate(cur, ds(older, d.logs)).changes);
    assert.equal(cur.works[0].memo, "古い版で書いたメモ");
    assert.deepEqual(done(cur), done(d));
  }
  // 端末では再視聴で消えた完了日が、再視聴の前に取った古いバックアップに残っていれば戻る。2回目は変わらない
  const lost = series("anime", 12, { rounds: 2, status: "active", updatedAt: T3 });
  const before = { ...lost, rounds: 1, status: "done" as const, progress: 12, completedAt: "2025-03-10T03:00:00.000Z", updatedAt: T1 };
  const fixed = applyChanges(ds(lost), planUpdate(ds(lost), ds(before)).changes);
  assert.deepEqual(done(fixed), { y25: 1, y26: 0, all: { works: 1, times: 1 } });
  assert.deepEqual([fixed.works[0].rounds, fixed.works[0].status], [2, "active"]);
  assert.equal(planUpdate(fixed, ds(before)).changes.works.length, 0);
  // 取り消した完走は、古いバックアップの更新で戻らない
  const cancelled = applyChanges(d, { works: [cancelFinish(d.works[0], d.logs, "2026-12-31T00:00:00.000Z").work] });
  assert.deepEqual(done(applyChanges(cancelled, planUpdate(cancelled, d).changes)).all, { works: 1, times: 1 });
});

test("バックアップ：形の崩れた履歴は、何も読まずに知らせる", () => {
  const d = twice("anime");
  const broken = buildBackup(d, T3);
  const text = JSON.stringify({ ...broken, works: [{ ...d.works[0], completions: [{ id: "x", date: "きのう" }] }] });
  assert.equal(parseBackup(text).ok, false);
});

test("書き出し：何度見終えたかが日付で残り、感想だけの記録が分かる", () => {
  const d = twice("anime");
  const note = newLog({ workId: d.works[0].id, kind: "view", date: "2026-12-21", impression: true, note: "よかった" }, T3);
  const text = buildMarkdown(applyChanges(d, { logs: [note] }), T3);
  assert.match(text, /記録へ 2025-03-03、2026-12-20/);
  assert.match(text, /2026-12-21　感想/);
});
