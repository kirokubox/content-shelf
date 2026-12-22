// v1.9.1：既存の不具合2件の再発防止。架空データだけ
import { test } from "node:test";
import assert from "node:assert/strict";
import { movesProgress } from "../src/progressLogic.js";
import { workAfterSave } from "../src/recordLogic.js";
import { emptyWork, newLog } from "../src/workFactory.js";

const NOW = "2026-12-22T03:00:00.000Z";

test("連載マンガの「読了（記録を書く）」を保存すると、読了になり、完了日は記録の日になる", () => {
  for (const status of ["active", "paused"] as const) {
    const w = { ...emptyWork("manga", NOW), title: "架空の連載", status, access: "weekly" as const };
    const log = newLog({ workId: w.id, kind: "view", date: "2026-12-20" }, NOW);
    const saved = workAfterSave(w, [], log, true, true, NOW);
    assert.equal(saved.status, "done");
    assert.equal(saved.completedAt?.slice(0, 10), "2026-12-20");
    assert.equal(saved.completedPrecision, "day");
  }
});

test("連載マンガに感想だけ足す・記録を直すときは、読書中のまま", () => {
  const w = { ...emptyWork("manga", NOW), title: "架空の連載", status: "active" as const, access: "weekly" as const };
  const log = newLog({ workId: w.id, kind: "view", date: "2026-12-20" }, NOW);
  assert.equal(workAfterSave(w, [], log, true, false, NOW).status, "active");
  assert.equal(workAfterSave(w, [log], { ...log, note: "直した" }, false, true, NOW).status, "active");
});

test("2周目の途中で1周目の最終話の記録を編集しても、進み具合は動かない", () => {
  const w = { ...emptyWork("anime", NOW), title: "架空アニメ", status: "active" as const, workState: "finished" as const, total: 12, progress: 3, rounds: 2 };
  const last = newLog({ workId: w.id, kind: "progress", date: "2025-03-01", position: 12 }, NOW);
  assert.equal(movesProgress(w, { ...last, note: "誤字を直した" }, false), false);
  // 新しい記録は今までどおり進む。今の位置より前の話を足しても戻らない
  assert.equal(movesProgress(w, { ...last, position: 4 }, true), true);
  assert.equal(movesProgress(w, { ...last, position: 2 }, true), false);
  assert.equal(movesProgress(w, { ...last, kind: "view" }, true), false);
  assert.equal(movesProgress({ ...w, medium: "movie" }, last, true), false);
});
