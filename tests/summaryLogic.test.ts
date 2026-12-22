import { test } from "node:test";
import assert from "node:assert/strict";
import { firstLine, monthlyCounts, periodExtras, periodRange, recordedYears, summarize, yearSummary } from "../src/summaryLogic.js";
import type { Log } from "../src/types.js";
import { emptyWork, newLog } from "../src/workFactory.js";

const NOW = "2026-10-31T03:00:00.000Z";

test("同じ映画を2回見たら、作品は1・回数は2", () => {
  const movie = { ...emptyWork("movie", NOW), title: "映画" };
  const anime = { ...emptyWork("anime", NOW), title: "アニメ" };
  const logs = [
    newLog({ workId: movie.id, kind: "view", date: "2026-10-03" }, NOW),
    newLog({ workId: movie.id, kind: "view", date: "2026-10-20" }, NOW),
    newLog({ workId: anime.id, kind: "progress", date: "2026-10-20", position: 1 }, NOW),
    newLog({ workId: anime.id, kind: "progress", date: "2026-09-20", position: 2 }, NOW),
  ];
  const data = { franchises: [], people: [], works: [movie, anime], logs };
  const month = summarize(data, "month", "2026-10-31");
  assert.deepEqual(month.find((r) => r.medium === "movie"), { medium: "movie", works: 1, progress: 0, views: 2 });
  assert.deepEqual(month.find((r) => r.medium === "anime"), { medium: "anime", works: 1, progress: 1, views: 0 });
  assert.equal(summarize(data, "year", "2026-10-31").find((r) => r.medium === "anime")?.progress, 2);
  const months = monthlyCounts(data, "2026");
  assert.equal(months[9], 3);
  assert.equal(months[8], 1);
});

test("削除した記録・作品は数えない", () => {
  const movie = { ...emptyWork("movie", NOW), title: "映画" };
  const log = { ...newLog({ workId: movie.id, kind: "view", date: "2026-10-03" }, NOW), deletedAt: NOW };
  assert.equal(summarize({ franchises: [], people: [], works: [movie], logs: [log] }, "all", "2026-10-31").length, 0);
});

test("週は月曜から日曜で、年だけの記録は数えない", () => {
  const novel = { ...emptyWork("novel", NOW), title: "小説" };
  const logs = [
    newLog({ workId: novel.id, kind: "view", date: "2026-11-09" }, NOW),
    newLog({ workId: novel.id, kind: "view", date: "2026-11-15" }, NOW),
    newLog({ workId: novel.id, kind: "view", date: "2026-11-16" }, NOW),
    { ...newLog({ workId: novel.id, kind: "view", date: "2026-01-01" }, NOW), datePrecision: "year" as const },
    { ...newLog({ workId: novel.id, kind: "view", date: "2026-11-01" }, NOW), datePrecision: "month" as const },
  ];
  const data = { franchises: [], people: [], works: [novel], logs };
  assert.deepEqual(periodRange("week", "2026-11-12"), { from: "2026-11-09", to: "2026-11-15" });
  assert.deepEqual(summarize(data, "week", "2026-11-12"), [{ medium: "novel", works: 1, progress: 0, views: 2 }]);
});

test("年のまとめは日付不明を除き、最多月と作品数を数える", () => {
  const work = { ...emptyWork("movie", NOW), title: "架空の映画" };
  const logs = [
    newLog({ workId: work.id, kind: "view", date: "2025-12-31" }, NOW),
    { ...newLog({ workId: work.id, kind: "view", date: "2026-01-01" }, NOW), rating: 5 },
    newLog({ workId: work.id, kind: "view", date: "2026-02-02" }, NOW),
    newLog({ workId: work.id, kind: "view", date: "2026-02-03" }, NOW),
    { ...newLog({ workId: work.id, kind: "view", date: "1900-01-01" }, NOW), datePrecision: "unknown" as const },
  ];
  const data = { franchises: [], people: [], works: [work], logs };
  assert.deepEqual(recordedYears(data), ["2025", "2026"]);
  assert.equal(yearSummary(data, "2026").views, 3);
  assert.equal(yearSummary(data, "2026").works.length, 1);
  assert.equal(yearSummary(data, "2026").works[0].rating, 5);
  assert.deepEqual(yearSummary(data, "2026").busiestMonth, { month: "2026-02", count: 2 });
});

test("集計の中身：感想の最初の一言・写真の壁・どこで（v1.3.0）", () => {
  const base = { workId: "w1", kind: "done", datePrecision: "day", rating: null, place: "", via: null, note: "", photoIds: [], deletedAt: null, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" } as unknown as Log;
  const logs = [
    { ...base, id: "a", date: "2026-11-02", rating: 3, note: "ふつう", place: "映画館" },
    { ...base, id: "b", date: "2026-11-05", rating: 5, note: "\n最高の一本だった\n二行目", place: "映画館", photoIds: ["p1", "p2"] },
    { ...base, id: "c", workId: "w2", date: "2026-11-06", via: "streaming", photoIds: ["p3"] },
  ] as Log[];
  const x = periodExtras(logs);
  assert.equal(x.notes.get("w1"), "最高の一本だった");
  assert.equal(x.notes.has("w2"), false);
  assert.deepEqual(x.photos.map((p) => p.photoId), ["p3", "p1", "p2"]);
  assert.deepEqual(x.places, [{ label: "映画館", count: 2 }, { label: "配信", count: 1 }]);
  assert.equal(firstLine("a".repeat(50)), `${"a".repeat(40)}…`);
});
