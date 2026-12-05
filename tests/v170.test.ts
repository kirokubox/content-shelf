// v1.7.0：続きの分け方（作品の状態と読む手段）・読む手段3つ・電子の自由入力・続きの札。架空データだけ
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup } from "../src/backup.js";
import { ACCESS_LABEL, LOG_VIA_LABEL, MEDIUM_LABEL, accessText, purchaseFormatText, shapeText, storeName } from "../src/constants.js";
import { defaultVia } from "../src/courLogic.js";
import { normalizeLog, normalizeWork } from "../src/dataOps.js";
import { buildMarkdown } from "../src/markdownExport.js";
import { continueChipWorks, continueGroup, hasNext, isLoanManga, isWeeklyManga } from "../src/progressLogic.js";
import { storeCandidates } from "../src/purchaseLogic.js";
import { emptyWork, newLog } from "../src/workFactory.js";
import type { Access, DataSet, Work, WorkState } from "../src/types.js";

const NOW = "2026-12-05T03:00:00.000Z";
const TODAY = "2026-12-05";
const manga = (patch: Partial<Work> = {}): Work => ({ ...emptyWork("manga", NOW), title: "架空マンガ", status: "active", ...patch });

test("続きの振り分け表（読書中のマンガ）：①連載・未完結→現在 ②連載・完結→途中 ③所持・未完結→現在 ④所持・完結→途中 ⑤借り読み→途中", () => {
  const states: WorkState[] = ["ongoing", "upcoming", null, "finished"];
  const expected = (access: Access, state: WorkState) => {
    if (access === "rental") return "partway"; // ⑤ 連載中でも途中
    return state === "finished" ? "partway" : "current"; // ①③ と ②④。不明・連載前も未完結として現在
  };
  for (const access of ["weekly", null, "rental"] as Access[]) {
    for (const state of states) {
      assert.equal(continueGroup(manga({ access, workState: state })), expected(access, state), `${access} / ${state}`);
    }
  }
});

test("所持：まだ1冊も持っていない・既刊が不明でも、未完結なら現在", () => {
  const none = manga({ access: null, workState: null, owned: { known: false, ranges: [], reserved: [], place: null, volumeDates: [] } });
  assert.equal(continueGroup(none), "current");
  assert.equal(continueGroup({ ...none, purchase: { stage: "none", format: null, store: null } }), "current");
});

test("「新刊の購入」の印（buying）は続きの判定に使わない", () => {
  for (const access of ["weekly", null, "rental"] as Access[]) {
    for (const state of ["ongoing", "finished", null] as WorkState[]) {
      const a = continueGroup(manga({ access, workState: state, buying: true }));
      const b = continueGroup(manga({ access, workState: state, buying: false }));
      assert.equal(a, b, `${access} / ${state}`);
    }
  }
  // 完結していて印が付いていても途中、借り読みで印が付いていても途中
  assert.equal(continueGroup(manga({ buying: true, workState: "finished" })), "partway");
  assert.equal(continueGroup(manga({ buying: true, access: "rental", workState: "ongoing" })), "partway");
});

test("読書予定は予定、中断は途中、読了は続きに出ない（読む手段・完結に関わらず）", () => {
  for (const access of ["weekly", null, "rental"] as Access[]) {
    assert.equal(continueGroup(manga({ access, status: "wish" })), "planned");
    assert.equal(continueGroup(manga({ access, status: "paused" })), "partway");
    assert.equal(continueGroup(manga({ access, status: "done" })), null);
  }
});

test("最新まで読んだ所持のマンガは、現在の中でたたむ側（hasNext が false）。連載は巻を数えず、連載のたたみへ", () => {
  const caught = manga({ latestKnown: 5, progress: 5, workState: "ongoing" });
  assert.equal(continueGroup(caught), "current");
  assert.equal(hasNext(caught, TODAY), false);
  assert.equal(hasNext({ ...caught, progress: 3 }, TODAY), true);
  assert.equal(isWeeklyManga(manga({ access: "weekly" })), true);
  assert.equal(isWeeklyManga(manga({ access: null })), false);
  assert.equal(isLoanManga(manga({ access: "rental" })), true);
  assert.equal(isLoanManga(manga({ access: "manga_cafe" })), true);
});

test("種類の札：現在では連載のマンガを「マンガ」の札に入れない。連載のマンガがあるときだけ「連載」の札（serial）が出る", () => {
  const serialOnly = [manga({ id: "s", access: "weekly" })];
  const a = continueChipWorks(serialOnly, "current");
  assert.equal(a.serial.length, 1);
  assert.deepEqual(a.forMedia, []);
  const mixed = [manga({ id: "s", access: "weekly" }), manga({ id: "o", access: null }), { ...emptyWork("game", NOW), id: "g", status: "active" as const }];
  const b = continueChipWorks(mixed, "current");
  assert.deepEqual(b.serial.map((w) => w.id), ["s"]);
  assert.deepEqual(b.forMedia.map((w) => w.id), ["o", "g"]);
  const none = continueChipWorks([manga({ id: "o" })], "current");
  assert.equal(none.serial.length, 0);
  // 途中・予定では分けない
  const c = continueChipWorks(mixed, "partway");
  assert.equal(c.serial.length, 0);
  assert.equal(c.forMedia.length, 3);
});

test("呼び名：読む手段は 所持／連載／借り読み。雑誌そのものの種類は「雑誌」（保存値 magazine は変えない）", () => {
  assert.equal(ACCESS_LABEL.weekly, "連載");
  assert.equal(ACCESS_LABEL.rental, "借り読み");
  assert.equal(ACCESS_LABEL.manga_cafe, "借り読み");
  assert.equal(LOG_VIA_LABEL.own_book, "所持");
  assert.equal(LOG_VIA_LABEL.weekly, "連載");
  assert.equal(LOG_VIA_LABEL.rental, "借り読み");
  assert.equal(MEDIUM_LABEL.magazine, "雑誌");
  assert.equal(emptyWork("magazine", NOW).medium, "magazine");
});

test("古い値の読み替え：作品の manga_cafe は借り読み（rental）、weekly・rental はそのまま、記録の manga_cafe も rental。何度通しても同じ", () => {
  const cafe = normalizeWork(manga({ access: "manga_cafe" }));
  assert.equal(cafe.access, "rental");
  assert.equal(normalizeWork(cafe).access, "rental");
  assert.equal(normalizeWork(manga({ access: "weekly" })).access, "weekly");
  assert.equal(normalizeWork(manga({ access: "rental" })).access, "rental");
  assert.equal(normalizeWork(manga({ access: null })).access, null);
  const w = manga();
  const log = normalizeLog({ ...newLog({ workId: w.id, kind: "progress", date: "2026-11-01" }, NOW), via: "manga_cafe" });
  assert.equal(log.via, "rental");
  assert.equal(normalizeLog(log).via, "rental");
  assert.equal(normalizeLog({ ...log, via: "weekly" }).via, "weekly");
  assert.equal(normalizeLog({ ...log, via: "own_book" }).via, "own_book");
  // 記録の既定の手段も、借り読みへ
  assert.equal(defaultVia(manga({ id: "x", access: "manga_cafe" }), [], TODAY), "rental");
});

test("古い形のバックアップ（weekly・manga_cafe・rental・store kindle・jump_plus・other）が読めて、書き出しても壊れない", () => {
  const works = [
    manga({ id: "w", title: "架空W", access: "weekly" }),
    manga({ id: "c", title: "架空C", access: "manga_cafe" }),
    manga({ id: "r", title: "架空R", access: "rental" }),
    manga({ id: "k", title: "架空K", purchase: { stage: "owned", format: "digital", store: "kindle" }, owned: { known: true, ranges: [{ from: 1, to: 2, medium: "digital", store: "kindle" }, { from: 3, to: 3, medium: "digital", store: "other" }], reserved: [], place: null, volumeDates: [] } }),
    manga({ id: "j", title: "架空J", access: "digital", accessStore: "jump_plus" }),
  ];
  const logs = [newLog({ workId: "c", kind: "progress", date: "2026-11-01", position: 1, via: "manga_cafe" }, NOW), newLog({ workId: "w", kind: "progress", date: "2026-11-02", via: "weekly" }, NOW)];
  const data: DataSet = { franchises: [], people: [], works, logs };
  const file = { app: "content-shelf", version: 3, exportedAt: NOW, ...data };
  const r = parseBackup(JSON.stringify(file));
  assert.ok(r.ok);
  if (!r.ok) return;
  const byId = (id: string) => r.data.works.find((w) => w.id === id)!;
  assert.deepEqual(["w", "c", "r"].map((id) => byId(id).access), ["weekly", "rental", "rental"]);
  assert.deepEqual(r.data.logs.map((l) => l.via), ["rental", "weekly"]);
  // 電子の2段目は保存値のまま残し、表示のときに名前へ読み替える
  assert.equal(byId("k").purchase.store, "kindle");
  assert.equal(byId("k").owned!.ranges[0].store, "kindle");
  assert.equal(byId("j").accessStore, "jump_plus");
  assert.equal(accessText(byId("j").access, byId("j").accessStore), "電子・ジャンプ＋");
  assert.equal(purchaseFormatText("digital", byId("k").purchase.store), "電子・Kindle");
  assert.equal(shapeText("digital", "other"), "電子");
  // 書き出し→読み戻しで同じ
  const out = buildBackup(r.data, NOW);
  const again = parseBackup(JSON.stringify(out));
  assert.ok(again.ok);
  if (!again.ok) return;
  assert.deepEqual(again.data.works.map((w) => [w.id, w.access, w.accessStore, w.purchase.store]), r.data.works.map((w) => [w.id, w.access, w.accessStore, w.purchase.store]));
  // 書き出した文章（Markdown）に新しい名前が出る
  const md = buildMarkdown(r.data, NOW);
  assert.ok(md.includes("読む手段：連載"), md);
  assert.ok(md.includes("読む手段：借り読み"), md);
  assert.ok(md.includes("購入：持ってる（電子・Kindle）"), md);
});

test("電子は自由入力：自分で入れた名前はそのまま保存・表示（前後の空白は除く）。空は null", () => {
  const w = normalizeWork(manga({ purchase: { stage: "owned", format: "digital", store: "  架空ストア  " }, owned: { known: true, ranges: [{ from: 1, to: 1, medium: "digital", store: "架空アプリ" }], reserved: [], place: null, volumeDates: [] } }));
  assert.equal(w.purchase.store, "架空ストア");
  assert.equal(w.owned!.ranges[0].store, "架空アプリ");
  assert.equal(shapeText("digital", w.owned!.ranges[0].store), "電子・架空アプリ");
  assert.equal(normalizeWork(manga({ purchase: { stage: "owned", format: "digital", store: "   " } })).purchase.store, null);
  assert.equal(normalizeWork(manga({ purchase: { stage: "owned", format: "paper", store: "架空ストア" } })).purchase.store, null);
  assert.equal(storeName("kindle"), "Kindle");
  assert.equal(storeName("jump_plus"), "ジャンプ＋");
  assert.equal(storeName("other"), "");
  assert.equal(storeName("架空アプリ"), "架空アプリ");
  assert.equal(storeName(null), "");
});

test("電子の候補は、その人が前に入れた名前だけ（決め打ちなし）。同じ名前は1つ、よく使う順、古い値は名前に読み替え、削除した作品は除く", () => {
  assert.deepEqual(storeCandidates([]), []);
  assert.deepEqual(storeCandidates([manga({ purchase: { stage: "owned", format: "paper", store: null } })]), []);
  const works = [
    manga({ id: "1", purchase: { stage: "owned", format: "digital", store: "架空B" } }),
    manga({ id: "2", purchase: { stage: "owned", format: "digital", store: "架空A" }, owned: { known: true, ranges: [{ from: 1, to: 1, medium: "digital", store: "架空A" }], reserved: [{ from: 2, to: 2, medium: "digital", store: "kindle" }], place: null, volumeDates: [] } }),
    manga({ id: "3", access: "digital", accessStore: "jump_plus" }),
    manga({ id: "4", purchase: { stage: "owned", format: "digital", store: "other" } }),
    manga({ id: "5", deletedAt: NOW, purchase: { stage: "owned", format: "digital", store: "架空削除" } }),
  ];
  assert.deepEqual(storeCandidates(works), ["架空A", "架空B", "Kindle", "ジャンプ＋"]);
});
