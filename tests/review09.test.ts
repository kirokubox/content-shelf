// 第8回 Codex再レビュー09の回帰テスト。旧データの完走を、対応がはっきりしない記録に結び付けない。架空データだけ
import { test } from "node:test";
import assert from "node:assert/strict";
import { planUpdate } from "../src/backup.js";
import { applyChanges } from "../src/dataOps.js";
import { startAgain } from "../src/progressLogic.js";
import { buildRecordItems } from "../src/recordItems.js";
import { workAfterDelete, workAfterSave } from "../src/recordLogic.js";
import { completedCount, yearSummary } from "../src/summaryLogic.js";
import type { DataSet, Log, Work } from "../src/types.js";
import { emptyWork, newLog } from "../src/workFactory.js";

const DONE = "2025-03-20T03:00:00.000Z";
const T2 = "2026-12-20T03:00:00.000Z";
const T3 = "2026-12-21T03:00:00.000Z";
const ds = (work: Work, logs: Log[]): DataSet => ({ franchises: [], people: [], works: [work], logs });
const before = (minutes: number) => new Date(Date.parse(DONE) - minutes * 60_000).toISOString();
const old = (medium: "anime" | "manga", progress: number | null): Work => ({ ...emptyWork(medium, DONE), title: "架空の作品", status: "done", progress, total: 12, workState: "finished", completedAt: DONE });
const reached = (w: Work, position: number, date: string, at: string) => newLog({ workId: w.id, kind: "progress", date, position }, at);
const times = (d: DataSet) => completedCount(d, "all", "2026-12-22").times;
const again = (d: DataSet) => applyChanges(d, { works: [startAgain(d.works[0], T2, d.logs)] });
/** 古いバックアップを2回重ねる */
const twice = (d: DataSet, backup: DataSet) => [1, 2].reduce((x) => applyChanges(x, planUpdate(x, backup).changes), d);
/** 旧版で再視聴して、完了日が消えた端末 */
const lost = (d: DataSet): DataSet => ({ ...d, works: [{ ...d.works[0], status: "active", progress: null, rounds: 2, completedAt: null, updatedAt: T2 }] });

/** log の日付を直しても消しても、2025-03-20 の完走が1回のまま残る */
function keepsCompletion(d: DataSet, log: Log, backup: DataSet, label: string) {
  const edited = { ...log, date: "2024-02-11", updatedAt: T3 };
  const moved = twice(applyChanges(d, { works: [workAfterSave(d.works[0], d.logs, edited, false, false, T3)], logs: [edited] }), backup);
  assert.deepEqual([times(moved), yearSummary(moved, "2025").completed, yearSummary(moved, "2024").completed], [1, 1, 0], `${label}：日付を直す`);
  const gone = twice(applyChanges(d, { works: [workAfterDelete(d.works[0], d.logs, log, T3)], logs: [{ ...log, deletedAt: T3, updatedAt: T3 }] }), backup);
  assert.deepEqual([times(gone), yearSummary(gone, "2025").completed], [1, 1], `${label}：消す`);
}

function keepsOnEveryPath(d: DataSet, log: Log, label: string) {
  keepsCompletion(d, log, d, `${label}・再視聴の前`);
  keepsCompletion(again(d), log, d, `${label}・再視聴のあと`);
  keepsCompletion(twice(lost(d), d), log, d, `${label}・古いバックアップから補ったあと`);
}

test("途中の話・巻の記録は、作った時刻が近くても手動の完走に結び付けない（0・5・10・11分前）", () => {
  for (const medium of ["anime", "manga"] as const) {
    for (const minutes of [0, 5, 10, 11]) {
      const w = old(medium, 3);
      const third = reached(w, 3, "2025-03-20", before(minutes));
      const d = ds(w, [third]);
      const label = `${medium}・${minutes}分前`;
      assert.equal(again(d).works[0].completions?.[0].logId, null, label);
      // 進捗と完走は別の行
      assert.deepEqual([d, again(d), twice(lost(d), d)].map((x) => buildRecordItems(x, true).length), [2, 2, 2], label);
      keepsOnEveryPath(d, third, label);
    }
  }
});

test("手動の完走よりあとに足した最終話は、完走に結び付けない", () => {
  for (const medium of ["anime", "manga"] as const) {
    const w = old(medium, 12);
    const last = reached(w, 12, "2025-05-01", "2025-05-01T03:00:00.000Z");
    keepsOnEveryPath(ds(w, [last]), last, medium);
    // 同じ日でも、完走のあとに作った記録なら同じ
    const later = reached(w, 12, "2025-03-20", "2025-03-20T06:00:00.000Z");
    keepsOnEveryPath(ds(w, [later]), later, `${medium}・同じ日`);
  }
});

test("手動の完走のあとに作った最終話は、数秒〜1分後でも完走に結び付けない（1・30・60・61秒後）", () => {
  for (const medium of ["anime", "manga"] as const) {
    for (const seconds of [1, 30, 60, 61]) {
      const w = { ...old(medium, 12), updatedAt: before(-seconds / 60) };
      for (const date of ["2025-03-20", "2025-03-10"]) {
        const last = reached(w, 12, date, before(-seconds / 60));
        keepsOnEveryPath(ds(w, [last]), last, `${medium}・${seconds}秒後・${date}`);
      }
    }
  }
});

test("旧版のマンガの感想は、読了と同じ日でも読了に結び付けない", () => {
  const w = { ...old("manga", null), access: "weekly" as const };
  const note = newLog({ workId: w.id, kind: "view", date: "2025-03-20", note: "感想" }, before(5));
  const d = ds(w, [note]);
  // 同じ日の1行表示は今までどおり
  assert.equal(buildRecordItems(d, true).length, 1);
  keepsOnEveryPath(d, note, "マンガの感想");
});

test("同じ日の最終話が2件あって決められないときは、結び付けない", () => {
  const w = old("anime", 12);
  const a = reached(w, 12, "2025-03-20", before(0));
  const b = reached(w, 12, "2025-03-20", before(3));
  keepsOnEveryPath(ds(w, [a, b]), a, "2件");
});

test("正しい最終話・最終巻は1行のまま。日付を直せば完走も動き、消せば完走も消える", () => {
  for (const medium of ["anime", "manga"] as const) {
    const w = old(medium, 12);
    // 同じ日（0・5・10・11分前）、保存が完走の直後、前の日付で記録したもの、あとで完結と分かって済になったもの
    const cases = [...[0, 5, 10, 11].map((m) => reached(w, 12, "2025-03-20", before(m))), reached(w, 12, "2025-03-20", "2025-03-20T03:00:00.005Z"), reached(w, 12, "2025-03-10", before(1)), reached(w, 12, "2025-03-10", "2025-03-20T03:00:00.005Z"), reached(w, 12, "2025-03-10", "2025-03-10T03:00:00.000Z")];
    for (const last of cases) {
      const base = ds(w, [last]);
      for (const d of [base, twice(again(base), base), twice(lost(base), base)]) {
        const label = `${medium} ${last.date} ${last.createdAt}`;
        assert.equal(buildRecordItems(d, true).length, 1, label);
        const edited = { ...last, date: "2024-02-11", updatedAt: T3 };
        const moved = applyChanges(d, { works: [workAfterSave(d.works[0], d.logs, edited, false, false, T3)], logs: [edited] });
        assert.deepEqual([yearSummary(moved, "2024").completed, times(moved)], [1, 1], label);
        const gone = applyChanges(d, { works: [workAfterDelete(d.works[0], d.logs, last, T3)], logs: [{ ...last, deletedAt: T3, updatedAt: T3 }] });
        assert.equal(times(twice(gone, base)), 0, label);
      }
    }
  }
});
