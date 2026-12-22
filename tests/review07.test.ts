// 第8回 Codexレビュー07の再現テスト。架空データだけ
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup, planUpdate } from "../src/backup.js";
import { applyChanges } from "../src/dataOps.js";
import { undoWork } from "../src/completionLogic.js";
import { startAgain } from "../src/progressLogic.js";
import { buildRecordItems } from "../src/recordItems.js";
import { cancelFinish, cancelTarget, workAfterDelete, workAfterSave } from "../src/recordLogic.js";
import { completedCount, soFarText, summarize, weekLine, yearSummary } from "../src/summaryLogic.js";
import type { DataSet, DatePrecision, Log, Work } from "../src/types.js";
import { emptyWork, newLog } from "../src/workFactory.js";

const T1 = "2025-03-20T03:00:00.000Z";
const T2 = "2026-12-20T03:00:00.000Z";
const T3 = "2026-12-21T03:00:00.000Z";
const T4 = "2026-12-21T04:00:00.000Z";
const TODAY = "2026-12-22";
const ds = (work: Work, logs: Log[] = []): DataSet => ({ franchises: [], people: [], works: [work], logs });
const times = (d: DataSet) => completedCount(d, "all", TODAY).times;
const logOf = (d: DataSet, id: string) => d.logs.find((l) => l.id === id)!;
const saveLog = (d: DataSet, log: Log, now: string, finish = true) => applyChanges(d, { works: [workAfterSave(d.works[0], d.logs, log, true, finish, now)], logs: [log] });

/** 小説を2025-03-20に読了（感想・星つき）→ 2026-12-20に再読開始 */
function rereading(): { d: DataSet; first: Log } {
  const w: Work = { ...emptyWork("novel", T1), title: "架空の小説", status: "active" };
  const first = newLog({ workId: w.id, kind: "view", date: "2025-03-20", note: "初回の感想", rating: 5 }, T1);
  const d = saveLog(ds(w), first, T1);
  return { d: applyChanges(d, { works: [startAgain(d.works[0], T2, d.logs)] }), first };
}

test("指摘1：再読の読了を取り消しても、初回の記録は変わらない（日付不明・年だけ・同じ日・過去の日付）", () => {
  const dates: [string, DatePrecision][] = [["1900-01-01", "unknown"], ["2025-01-01", "year"], ["2025-03-20", "day"], ["2024-05-01", "day"], ["2026-12-21", "day"]];
  for (const [date, datePrecision] of dates) {
    const { d, first } = rereading();
    const second = newLog({ workId: first.workId, kind: "view", date, datePrecision }, T3);
    const read = saveLog(d, second, T3);
    // 書き出して戻したあとでも同じ
    const back = parseBackup(JSON.stringify(buildBackup(read, T3)));
    assert.ok(back.ok);
    for (const x of [read, back.data]) {
      const r = cancelFinish(x.works[0], x.logs, T4);
      const after = applyChanges(x, { works: [r.work], logs: r.logs });
      assert.equal(after.works[0].status, "active", date);
      assert.deepEqual(logOf(after, first.id), logOf(x, first.id), date);
      assert.notEqual(logOf(after, second.id).deletedAt, null, date);
      assert.deepEqual([times(after), yearSummary(after, "2025").completed], [1, 1], date);
    }
  }
});

/** v1.9 までのデータ：最終話の記録と完了日が同じ日で、履歴が無い */
function oldAnime(): { d: DataSet; last: Log } {
  const w: Work = { ...emptyWork("anime", T1), title: "架空アニメ", status: "done", progress: 12, total: 12, workState: "finished", completedAt: T1 };
  const last = newLog({ workId: w.id, kind: "progress", date: "2025-03-20", position: 12 }, T1);
  return { d: ds(w, [last]), last };
}

test("指摘2：古い最終話と完走は、再視聴を始めても1行のまま。最終話を消せば完走も消える", () => {
  const { d, last } = oldAnime();
  assert.equal(buildRecordItems(d, true).length, 1);
  let again = applyChanges(d, { works: [startAgain(d.works[0], T2, d.logs)] });
  // 古いバックアップを2回重ねても同じ
  for (let i = 0; i < 2; i += 1) again = applyChanges(again, planUpdate(again, d).changes);
  assert.equal(buildRecordItems(again, true).length, 1);
  assert.equal(times(again), 1);
  // 日付を直すと完走も一緒に動く
  const edited = { ...last, date: "2024-12-31" };
  const moved = applyChanges(again, { works: [workAfterSave(again.works[0], again.logs, edited, false, false, T3)], logs: [edited] });
  assert.deepEqual([yearSummary(moved, "2024").completed, yearSummary(moved, "2025").completed], [1, 0]);
  const gone = applyChanges(again, { works: [workAfterDelete(again.works[0], again.logs, last, T3)], logs: [{ ...last, deletedAt: T3 }] });
  assert.deepEqual([times(gone), gone.works[0].rounds, gone.works[0].status], [0, 2, "active"]);
});

test("指摘2：再視聴で完了日が消えた端末に古いバックアップを重ねても、最終話と完走は1行", () => {
  const { d } = oldAnime();
  const lost: Work = { ...d.works[0], status: "active", progress: null, rounds: 2, completedAt: null, updatedAt: T2 };
  let cur = ds(lost, d.logs);
  for (let i = 0; i < 2; i += 1) cur = applyChanges(cur, planUpdate(cur, d).changes);
  assert.deepEqual([times(cur), buildRecordItems(cur, true).length], [1, 1]);
});

const cancel = (d: DataSet, now: string, chosen?: string | null) => {
  const r = cancelFinish(d.works[0], d.logs, now, chosen);
  return applyChanges(d, { works: [r.work], logs: r.logs });
};

test("指摘1：済にしたあとで過去分を足しても、取り消すのは今の周の読了", () => {
  const { d, first } = rereading();
  const second = newLog({ workId: first.workId, kind: "view", date: "2026-12-21", note: "2回目の感想" }, T3);
  let x = saveLog(d, second, T3);
  const past = newLog({ workId: first.workId, kind: "view", date: "2020-05-01" }, T4);
  x = saveLog(x, past, T4, false);
  assert.deepEqual(cancelTarget(x.works[0], x.logs), { logId: second.id });
  const after = cancel(x, "2026-12-21T05:00:00.000Z");
  assert.deepEqual([logOf(after, first.id), logOf(after, past.id)], [first, past]);
  assert.deepEqual([logOf(after, second.id).impression, logOf(after, second.id).note, times(after)], [true, "2回目の感想", 2]);
});

test("指摘1：どれが直近か決められないときは記録に触れず、選んだ1件だけを変える", () => {
  const { d, first } = rereading();
  const second = newLog({ workId: first.workId, kind: "view", date: "1900-01-01", datePrecision: "unknown" }, T3);
  const read = saveLog(d, second, T3);
  // 元の記録の情報を持たない（この修正より前に読了した）データ
  const old = { ...read, works: [{ ...read.works[0], finishedBy: undefined }] };
  const target = cancelTarget(old.works[0], old.logs);
  assert.ok("choices" in target);
  assert.deepEqual(target.choices.map((l) => l.id).sort(), [first.id, second.id].sort());
  for (const chosen of [undefined, null]) {
    const same = cancel(old, T4, chosen);
    assert.deepEqual([same.logs, same.works[0].status], [old.logs, "active"]);
  }
  const picked = cancel(old, T4, second.id);
  assert.deepEqual([logOf(picked, first.id), times(picked)], [first, 1]);
  // 日付不明の読了のあとに足した記録があるときも、決めつけない
  const later = saveLog(read, newLog({ workId: first.workId, kind: "view", date: "2020-05-01" }, T4), T4, false);
  assert.ok("choices" in cancelTarget(later.works[0], later.logs));
});

test("指摘1：取り消しを戻して、もう一度取り消しても初回は変わらない。1件だけの古い読了はそのまま取り消せる", () => {
  const { d, first } = rereading();
  const second = newLog({ workId: first.workId, kind: "view", date: "2025-01-01", datePrecision: "year" }, T3);
  const read = saveLog(d, second, T3);
  const off = cancel(read, T4);
  // 画面の「取り消す」と同じ戻し方
  const back = applyChanges(off, { works: [undoWork(read.works[0], off.works[0], T4)], logs: [{ ...second, updatedAt: T4 }] });
  assert.deepEqual([times(back), yearSummary(back, "2025").completed, logOf(back, first.id)], [2, 2, first]);
  const again = cancel(back, "2026-12-21T06:00:00.000Z");
  assert.deepEqual([times(again), logOf(again, first.id)], [1, first]);

  const w: Work = { ...emptyWork("novel", T1), status: "done", completedAt: T1 };
  const only = newLog({ workId: w.id, kind: "view", date: "2025-03-20" }, T1);
  assert.deepEqual(cancelTarget(w, [only]), { logId: only.id });
});

test("指摘2：前の周の最終話・同じ日の感想・日が合わない記録は、完走に結び付けない", () => {
  const { d, last } = oldAnime();
  // v1.9で2周目を見終えた形。残っているのは1周目の最終話だけ
  const second: Work = { ...d.works[0], rounds: 2, completedAt: "2026-05-01T03:00:00.000Z" };
  const again = startAgain(second, T2, d.logs);
  assert.deepEqual(again.completions?.map((c) => [c.logId, c.date]), [[null, "2026-05-01"]]);
  const gone = workAfterDelete(again, d.logs, last, T3);
  assert.equal(gone.completions?.[0].deletedAt, null);
  // 同じ日の感想は、最終話の代わりにならない
  const note = newLog({ workId: last.workId, kind: "view", date: "2025-03-20", note: "感想", impression: true }, T1);
  assert.equal(startAgain(d.works[0], T2, [note]).completions?.[0].logId, null);
  assert.equal(startAgain(d.works[0], T2, [last, note]).completions?.[0].logId, last.id);
});

test("指摘2：古いバックアップの完走は、最終話を消した・日付を直した今の記録に合わせる", () => {
  const { d, last } = oldAnime();
  const lost: Work = { ...d.works[0], status: "active", progress: null, rounds: 2, completedAt: null, updatedAt: T2 };
  const put = (log: Log) => { const cur = ds(lost, [log]); return applyChanges(cur, planUpdate(cur, d).changes); };
  assert.equal(times(put({ ...last, deletedAt: T2, updatedAt: T2 })), 0);
  const moved = put({ ...last, date: "2024-12-31", updatedAt: T2 });
  assert.deepEqual([yearSummary(moved, "2024").completed, yearSummary(moved, "2025").completed, buildRecordItems(moved, true).length], [1, 0, 1]);
});

test("指摘3：まとめて12話まで進めた記録は1回と数え、12話とは書かない", () => {
  const w: Work = { ...emptyWork("anime", T1), status: "active", progress: 12, total: 24 };
  const d = ds(w, [newLog({ workId: w.id, kind: "progress", date: "2025-03-20", position: 12 }, T1)]);
  const row = summarize(d, "all", TODAY)[0];
  assert.equal(row.progress, 1);
  assert.equal(soFarText(row), "進捗1回");
  assert.equal(weekLine([row], () => "アニメ"), "アニメ1回");
});
