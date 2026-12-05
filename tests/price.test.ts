// 値段（価格・1冊の目安・これからの目安。v1.5.0）。架空データだけを使う
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeWork, yen } from "../src/dataOps.js";
import { purchaseOutlook } from "../src/purchaseLogic.js";
import { emptyWork } from "../src/workFactory.js";
import type { FuzzyDate, Medium, Work } from "../src/types.js";

const NOW = "2026-12-03T03:00:00.000Z";
const TODAY = "2026-12-03";
const day = (date: string): FuzzyDate => ({ date, precision: "day" });
let seq = 0;
function work(medium: Medium, patch: Partial<Work> = {}): Work {
  seq += 1;
  return { ...emptyWork(medium, NOW), id: `w${seq}`, title: `架空${seq}`, ...patch };
}
function manga(patch: Partial<Work> = {}, owned: Partial<NonNullable<Work["owned"]>> = {}): Work {
  const base = work("manga", { status: "active", latestKnown: 5, buying: true, pricePerVolume: 700, ...patch });
  return { ...base, owned: { known: true, ranges: [{ from: 1, to: 2, medium: "paper", store: null }], reserved: [], place: null, volumeDates: [], ...owned } };
}

test("価格の正規化：無い・文字・負の数は null。マンガは価格を持たず、マンガ以外は1冊の目安を持たない", () => {
  assert.equal(yen(1200), 1200);
  assert.equal(yen("1200"), null);
  assert.equal(yen(-1), null);
  assert.equal(yen(0), 0);
  const old = { ...emptyWork("novel", NOW) } as Record<string, unknown>;
  delete old.price;
  delete old.pricePerVolume;
  const n = normalizeWork(old as unknown as Work);
  assert.equal(n.price, null);
  assert.equal(n.pricePerVolume, null);
  const m = normalizeWork({ ...emptyWork("manga", NOW), price: 500, pricePerVolume: 693 });
  assert.equal(m.price, null);
  assert.equal(m.pricePerVolume, 693);
  const v = normalizeWork({ ...emptyWork("video", NOW), price: 8800, pricePerVolume: 100 });
  assert.equal(v.price, 8800);
  assert.equal(v.pricePerVolume, null);
});

test("これからの目安：日・月だけは月ごと、年だけ・無しは日付なし。過ぎた月は今月、7か月目からはそれより先", () => {
  const works = [
    work("other", { purchase: { stage: "planned", format: null, store: null }, price: 3300, expect: day("2027-01-21") }),
    work("other", { purchase: { stage: "reserved", format: null, store: null }, price: 2000, expect: { date: "2027-02-01", precision: "month" } }),
    work("video", { purchase: { stage: "reserved", format: "bluray", store: null }, price: 9000, expect: day("2026-11-20") }),
    work("novel", { purchase: { stage: "planned", format: null, store: null }, price: 1500, expect: { date: "2027-01-01", precision: "year" } }),
    work("novel", { purchase: { stage: "planned", format: null, store: null }, price: 800, expect: null }),
    work("game", { purchase: { stage: "planned", format: null, store: null }, price: 7000, expect: day("2027-06-01") }),
    work("novel", { purchase: { stage: "planned", format: null, store: null }, price: null }),
    work("video", { purchase: { stage: "owned", format: null, store: null }, price: 5000, expect: day("2026-12-10") }),
    work("live", { price: 9800, expect: day("2026-12-20") }),
  ];
  const o = purchaseOutlook(works, TODAY);
  assert.deepEqual(o.months.map((m) => [m.month, m.total]), [["2026-12", 9000], ["2027-01", 3300], ["2027-02", 2000]]);
  assert.equal(o.later.total, 7000);
  assert.equal(o.undated.total, 2300);
  assert.equal(o.missing.length, 1);
  assert.ok(o.hasTarget);
});

test("これからの目安：マンガの巻は、巻の日付があれば月ごと、無ければ予約中は日付なし・買う予定は残りの巻（別枠）。二重に数えない", () => {
  const m = manga({ purchase: { stage: "planned", format: "paper", store: null } }, {
    reserved: [{ from: 3, to: 3, medium: "paper", store: null }, { from: 6, to: 6, medium: "paper", store: null }],
    volumeDates: [{ volume: 6, date: day("2027-01-05") }],
  });
  const o = purchaseOutlook([m], TODAY);
  // 予約中：3巻（日付なし）・6巻（1月）。買う予定：4・5巻（日付なし＝残りの巻）
  assert.deepEqual(o.months.map((x) => [x.month, x.total, x.entries[0].volumes]), [["2027-01", 700, [6]]]);
  assert.deepEqual(o.undated.entries.map((e) => e.volumes), [[3]]);
  assert.equal(o.mangaRest.volumeCount, 2);
  assert.equal(o.mangaRest.total, 1400);
  // 1冊の目安が無ければ金額に入れず、価格が入っていないものへ
  const none = purchaseOutlook([manga({ pricePerVolume: null })], TODAY);
  assert.equal(none.mangaRest.total, 0);
  assert.equal(none.missing.length, 1);
  // 対象が無ければ hasTarget は false
  assert.equal(purchaseOutlook([work("novel", { purchase: { stage: "owned", format: null, store: null }, price: 100 })], TODAY).hasTarget, false);
});

test("既刊が未入力のマンガは購入予定または新刊の購入の印で目安に残し、金額には加えない", () => {
  const planned = manga({ latestKnown: null, total: null, buying: false, purchase: { stage: "planned", format: null, store: null } });
  const buying = manga({ latestKnown: null, total: null });
  const known = manga({ latestKnown: 5 });
  const dated = manga({ latestKnown: null, total: null }, { volumeDates: [{ volume: 6, date: day("2027-01-05") }] });
  const ignored = manga({ latestKnown: null, total: null, buying: false });
  const deleted = manga({ latestKnown: null, total: null, deletedAt: NOW });
  const o = purchaseOutlook([planned, buying, known, dated, ignored, deleted], TODAY);
  assert.deepEqual(o.missingVolumes.map((w) => w.id), [planned.id, buying.id, dated.id]);
  assert.equal(o.mangaRest.total, 2100);
  assert.equal(o.months[0].total, 700);
  assert.equal(purchaseOutlook([buying], TODAY).hasTarget, true);
});
