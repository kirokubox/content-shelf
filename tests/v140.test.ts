// v1.4.0：集計とまとめの統合・星の表示・ホームの今週・記録タブの星
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchRatingFilter, sortByRating, sortOptionsFor, parseSortPref, hasDirection, recordOrderOf, recordOrderPref } from "../src/sortLogic.js";
import type { RatingFilter } from "../src/sortLogic.js";
import { TOP_RATED_MIN, coverSheetTitle, lowRated, monthSummary, ratingSpread, summarize, topRated, weekLine, worksOfMedium, yearSummary } from "../src/summaryLogic.js";
import type { MonthWork } from "../src/summaryLogic.js";
import { MEDIUM_LABEL } from "../src/constants.js";
import { emptyWork, newLog } from "../src/workFactory.js";
import type { Medium } from "../src/types.js";

const NOW = "2026-12-02T03:00:00.000Z";

function mw(id: string, rating: number | null, firstDate: string, medium: Medium = "movie"): MonthWork {
  return { workId: id, medium, count: 1, rating, firstDate };
}

test("星が高かったもの：月は★4以上を全部、年は★5を全部。星の高い順 → 最初に記録した日の順", () => {
  const works = [
    mw("a", 4, "2026-11-01"),
    mw("b", 5, "2026-11-09"),
    mw("c", 3, "2026-11-02"),
    mw("d", 5, "2026-11-03"),
    mw("e", null, "2026-11-04"),
    ...Array.from({ length: 8 }, (_, i) => mw(`x${i}`, 4, `2026-11-2${i}`)),
  ];
  const month = topRated(works, TOP_RATED_MIN.month);
  assert.equal(month.length, 11);
  assert.deepEqual(month.slice(0, 3).map((w) => w.workId), ["d", "b", "a"]);
  assert.deepEqual(topRated(works, TOP_RATED_MIN.year).map((w) => w.workId), ["d", "b"]);
});

test("合わなかったもの：★2以下だけ（★3は入れない）、星の低い順 → 最初に記録した日の順、最大3件", () => {
  const works = [mw("two-late", 2, "2026-11-20"), mw("three", 3, "2026-11-01"), mw("one", 1, "2026-11-25"), mw("two-early", 2, "2026-11-02"), mw("two-mid", 2, "2026-11-10"), mw("none", null, "2026-11-03")];
  assert.deepEqual(lowRated(works).map((w) => w.workId), ["one", "two-early", "two-mid"]);
  assert.deepEqual(lowRated([mw("three", 3, "2026-11-01")]), []);
});

test("星の付き方：★1〜★5の作品数と星なしの数", () => {
  const spread = ratingSpread([mw("a", 5, "x"), mw("b", 5, "x"), mw("c", 1, "x"), mw("d", null, "x"), mw("e", 4, "x")]);
  assert.deepEqual(spread.counts, [1, 0, 0, 1, 2]);
  assert.equal(spread.unrated, 1);
});

test("種類で絞る：表紙・星の欄は選んだ種類だけ。null はすべて", () => {
  const works = [mw("a", 5, "x", "anime"), mw("b", 4, "x", "novel"), mw("c", 1, "x", "anime")];
  assert.deepEqual(worksOfMedium(works, "anime").map((w) => w.workId), ["a", "c"]);
  assert.equal(worksOfMedium(works, null).length, 3);
  assert.deepEqual(topRated(worksOfMedium(works, "novel"), 4).map((w) => w.workId), ["b"]);
  assert.deepEqual(lowRated(worksOfMedium(works, "novel")), []);
});

test("画像の見出し：絞っているときは種類も入れる", () => {
  assert.equal(coverSheetTitle("2026年11月", null), "2026年11月");
  assert.equal(coverSheetTitle("2026年11月", "アニメ"), "2026年11月・アニメ");
  assert.equal(coverSheetTitle("2026年", "小説"), "2026年・小説");
});

test("作品の星は、その期間の記録の中でいちばん高い星（月・年とも）", () => {
  const work = { ...emptyWork("movie", NOW), title: "架空の映画" };
  const logs = [
    newLog({ workId: work.id, kind: "view", date: "2026-11-01", rating: 2 }, NOW),
    newLog({ workId: work.id, kind: "view", date: "2026-11-20", rating: 4 }, NOW),
    newLog({ workId: work.id, kind: "view", date: "2026-03-01", rating: 5 }, NOW),
  ];
  const data = { franchises: [], people: [], works: [work], logs };
  assert.equal(monthSummary(data, "2026-11").works[0].rating, 4);
  assert.equal(yearSummary(data, "2026").works[0].rating, 5);
  // 月では★4なので合わなかったものに入らない
  assert.deepEqual(lowRated(monthSummary(data, "2026-11").works), []);
});

test("ホームの今週の1行：集計の週と同じ数え方。記録が無ければ空", () => {
  const anime = { ...emptyWork("anime", NOW), title: "アニメ" };
  const novel = { ...emptyWork("novel", NOW), title: "小説" };
  const logs = [
    newLog({ workId: anime.id, kind: "progress", date: "2026-11-29", position: 1 }, NOW), // 前の週（日曜。12/2の週は11/30の月曜から）
    newLog({ workId: anime.id, kind: "progress", date: "2026-12-01", position: 2 }, NOW),
    newLog({ workId: anime.id, kind: "progress", date: "2026-12-02", position: 3 }, NOW),
    newLog({ workId: novel.id, kind: "view", date: "2026-12-02" }, NOW),
  ];
  const data = { franchises: [], people: [], works: [anime, novel], logs };
  assert.equal(weekLine(summarize(data, "week", "2026-12-02"), (m) => MEDIUM_LABEL[m]), "アニメ2話・小説1冊");
  assert.equal(weekLine(summarize({ ...data, logs: [] }, "week", "2026-12-02"), (m) => MEDIUM_LABEL[m]), "");
});

test("記録タブの星の絞り込み：★5／★4以上／★3以下／星なし", () => {
  const cases: Array<[RatingFilter, Array<number | null>]> = [
    ["all", [5, 4, 3, 1, null]],
    ["5", [5]],
    ["4up", [5, 4]],
    ["3down", [3, 1]],
    ["none", [null]],
  ];
  for (const [filter, expected] of cases) {
    assert.deepEqual([5, 4, 3, 1, null].filter((r) => matchRatingFilter(r, filter)), expected, filter);
  }
});

test("記録タブの星が高い順：星が同じなら新しい順、星なしはいちばん下", () => {
  const items = [
    { id: "none-new", rating: null, date: "2026-12-01" },
    { id: "four-old", rating: 4, date: "2026-10-01" },
    { id: "five", rating: 5, date: "2026-09-01" },
    { id: "four-new", rating: 4, date: "2026-11-01" },
    { id: "none-old", rating: null, date: "2026-01-01" },
  ];
  assert.deepEqual(sortByRating(items, (i) => i.rating, (i) => i.date).map((i) => i.id), ["five", "four-new", "four-old", "none-new", "none-old"]);
});

test("記録タブの並び順に「星が高い順」が選べ、向きの切り替えは出さない", () => {
  assert.deepEqual(sortOptionsFor("records", null), ["logged", "rating"]);
  assert.equal(hasDirection("rating"), false);
  assert.deepEqual(parseSortPref("records", { key: "rating", dir: "asc" }), { key: "rating", dir: "asc" });
  assert.deepEqual(parseSortPref("continue-current", { key: "rating", dir: "desc" }).key, "touched");
});

test("記録タブの並び順は1つの選択（新しい順／古い順／星が高い順）。記憶の形は今までと同じ（v1.4.1）", () => {
  assert.equal(recordOrderOf({ key: "logged", dir: "desc" }), "newest");
  assert.equal(recordOrderOf({ key: "logged", dir: "asc" }), "oldest");
  assert.equal(recordOrderOf({ key: "rating", dir: "asc" }), "rating");
  for (const o of ["newest", "oldest", "rating"] as const) assert.equal(recordOrderOf(recordOrderPref(o)), o);
});
