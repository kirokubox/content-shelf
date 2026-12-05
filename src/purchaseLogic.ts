// 購入の計算：まだ買っていない巻・巻を選んで買う／予約する・購入画面の一覧。純粋ロジック（v0.17.0）
// 購入の操作は、見る・読む進み具合（progress・status・readThrough）と並び順（touchedAt）を変えない
import { compareFuzzy, isPastFuzzy, workExpect } from "./expectLogic.js";
import { nowIso } from "./dateUtils.js";
import { availableCount } from "./progressLogic.js";
import { storeName } from "./constants.js";
import type { DigitalStore, FuzzyDate, Ownership, PurchaseStage, RangeMedium, VolumeRange, Work } from "./types.js";

/** 巻の範囲を巻の番号の並びにする（重なりは1つに） */
export function volumeList(ranges: readonly VolumeRange[] | undefined): number[] {
  const s = new Set<number>();
  for (const r of ranges ?? []) for (let n = r.from; n <= r.to && n - r.from < 5000; n += 1) s.add(n);
  return Array.from(s).sort((a, b) => a - b);
}

/** 巻の番号の並びを、つながった範囲にまとめる（3,4,5,7 → 3-5, 7） */
export function compressVolumes(nums: readonly number[]): VolumeRange[] {
  const sorted = Array.from(new Set(nums)).sort((a, b) => a - b);
  const out: VolumeRange[] = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && last.to === n - 1) last.to = n;
    else out.push({ from: n, to: n });
  }
  return out;
}

/** 「3, 5-7」 */
export function volumesText(nums: readonly number[]): string {
  return compressVolumes(nums).map((r) => (r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`)).join(", ");
}

function emptyOwned(): Ownership {
  return { known: true, ranges: [], reserved: [], place: null, volumeDates: [] };
}

/**
 * まだ買っていない巻：1巻〜既刊のうち、持っている巻にも予約中の巻にも無いもの（飛び飛びで持っていても数える）。
 * 既刊より先の巻でも、巻ごとの楽しみの日（発売日）が入っていれば「買う予定の巻」として入れる
 */
export function unboughtVolumes(work: Work): number[] {
  if (work.medium !== "manga") return [];
  const latest = availableCount(work, "9999-12-31") ?? 0;
  const owned = new Set(volumeList(work.owned?.ranges));
  const reserved = new Set(volumeList(work.owned?.reserved));
  const out = new Set<number>();
  for (let n = 1; n <= latest && n <= 5000; n += 1) if (!owned.has(n) && !reserved.has(n)) out.add(n);
  for (const v of work.owned?.volumeDates ?? []) if (!owned.has(v.volume) && !reserved.has(v.volume)) out.add(v.volume);
  return Array.from(out).sort((a, b) => a - b);
}

/**
 * 電子の2段目の候補（v1.7.0）：その人が前に入れた名前だけ。決め打ちの候補は置かない。
 * 購入の形・巻の範囲・予約の範囲・読む手段のどれに入れたものも集め、同じ名前は1つにして、よく使う順（同じ回数なら入れた順）に並べる。
 * 古い保存値（kindle・jump_plus）は名前（Kindle・ジャンプ＋）に読み替え、「その他」（other）は出さない
 */
export function storeCandidates(works: readonly Work[]): string[] {
  const count = new Map<string, number>();
  const add = (s: DigitalStore | null | undefined) => {
    const name = storeName(s);
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  };
  for (const w of works) {
    if (w.deletedAt !== null) continue;
    if (w.purchase.format === "digital") add(w.purchase.store);
    if (w.access === "digital") add(w.accessStore);
    for (const r of [...(w.owned?.ranges ?? []), ...(w.owned?.reserved ?? [])]) if (r.medium === "digital") add(r.store);
  }
  const order = Array.from(count.keys());
  return order.sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || order.indexOf(a) - order.indexOf(b));
}

/** 形（紙／電子＋2段目） */
export interface Shape {
  medium: RangeMedium;
  store: DigitalStore | null;
}

/** 作品の購入の形から、これから買う巻の形の既定（マンガだけ。無ければ最後の範囲の形） */
export function defaultShape(work: Work): Shape {
  if (work.purchase.format === "paper") return { medium: "paper", store: null };
  if (work.purchase.format === "digital") return { medium: "digital", store: work.purchase.store };
  const last = [...(work.owned?.ranges ?? [])].sort((a, b) => b.to - a.to)[0];
  return last ? { medium: last.medium ?? null, store: last.store ?? null } : { medium: null, store: null };
}

function sameShape(r: VolumeRange, s: Shape): boolean {
  return (r.medium ?? null) === s.medium && (s.medium !== "digital" || (r.store ?? null) === s.store);
}

/** 範囲に巻を足す。同じ形でつながる範囲はのばす */
export function addVolumes(ranges: readonly VolumeRange[], nums: readonly number[], shape: Shape): VolumeRange[] {
  const out = ranges.map((r) => ({ ...r }));
  for (const piece of compressVolumes(nums)) {
    const before = out.find((r) => r.to === piece.from - 1 && sameShape(r, shape));
    if (before) before.to = piece.to;
    else out.push({ from: piece.from, to: piece.to, medium: shape.medium, store: shape.medium === "digital" ? shape.store : null });
  }
  // のばした結果、後ろの範囲とつながったらまとめる
  out.sort((a, b) => a.from - b.from);
  const merged: VolumeRange[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && last.to === r.from - 1 && (last.medium ?? null) === (r.medium ?? null) && (last.store ?? null) === (r.store ?? null)) last.to = r.to;
    else merged.push({ ...r });
  }
  return merged;
}

/** 範囲から巻を取り除く */
export function removeVolumes(ranges: readonly VolumeRange[], nums: readonly number[]): VolumeRange[] {
  const drop = new Set(nums);
  const out: VolumeRange[] = [];
  for (const r of ranges) {
    let start: number | null = null;
    for (let n = r.from; n <= r.to + 1; n += 1) {
      const keep = n <= r.to && !drop.has(n);
      if (keep && start === null) start = n;
      if (!keep && start !== null) {
        out.push({ ...r, from: start, to: n - 1 });
        start = null;
      }
    }
  }
  return out;
}

export type PurchaseResult = { work: Work } | { error: string };

/**
 * 巻を選んで「買った」：持っている巻へ足し、予約中だった巻は予約から外し、その巻の楽しみの日も消す。
 * すでに持っている巻があれば何もしないで理由を返す（同じ巻を2回買えない）
 */
export function buyVolumes(work: Work, nums: readonly number[], shape: Shape, now: string = nowIso()): PurchaseResult {
  const list = Array.from(new Set(nums)).filter((n) => Number.isInteger(n) && n >= 1).sort((a, b) => a - b);
  if (list.length === 0) return { error: "買った巻を選んでください" };
  const owned = work.owned ?? emptyOwned();
  const have = new Set(volumeList(owned.ranges));
  const dup = list.filter((n) => have.has(n));
  if (dup.length > 0) return { error: `${volumesText(dup)}巻はもう持っています` };
  const format = work.purchase.format ?? (shape.medium === "paper" ? "paper" : shape.medium === "digital" ? "digital" : null);
  return {
    work: {
      ...work,
      owned: {
        ...owned,
        known: true,
        ranges: addVolumes(owned.ranges, list, shape),
        reserved: removeVolumes(owned.reserved, list),
        volumeDates: owned.volumeDates.filter((v) => !list.includes(v.volume)),
      },
      purchase: { stage: "owned", format, store: format === "digital" ? (work.purchase.format === "digital" ? work.purchase.store : shape.store) : null },
      updatedAt: now,
    },
  };
}

/** 巻を選んで「予約した」：持っている巻・予約中の巻とは重ねない */
export function reserveVolumes(work: Work, nums: readonly number[], shape: Shape, now: string = nowIso()): PurchaseResult {
  const list = Array.from(new Set(nums)).filter((n) => Number.isInteger(n) && n >= 1).sort((a, b) => a - b);
  if (list.length === 0) return { error: "予約した巻を選んでください" };
  const owned = work.owned ?? emptyOwned();
  const have = new Set(volumeList(owned.ranges));
  const res = new Set(volumeList(owned.reserved));
  const dupOwned = list.filter((n) => have.has(n));
  if (dupOwned.length > 0) return { error: `${volumesText(dupOwned)}巻はもう持っています` };
  const dupRes = list.filter((n) => res.has(n));
  if (dupRes.length > 0) return { error: `${volumesText(dupRes)}巻はもう予約しています` };
  return {
    work: {
      ...work,
      owned: { ...owned, reserved: addVolumes(owned.reserved, list, shape) },
      // 1冊も持っていないシリーズは、作品の段階も予約済みに（持っている巻があれば「持ってる」のまま）
      purchase: { ...work.purchase, stage: owned.ranges.length > 0 ? work.purchase.stage : "reserved" },
      updatedAt: now,
    },
  };
}

/** 単巻のもの（小説・映像・ゲームなど）：購入の段階を変えるだけ */
export function setPurchaseStage(work: Work, stage: PurchaseStage, now: string = nowIso()): Work {
  return { ...work, purchase: { ...work.purchase, stage }, updatedAt: now };
}

/** マンガの巻ごとの楽しみの日を入れる・消す（date が null で消す） */
export function setVolumeDate(work: Work, volume: number, date: FuzzyDate | null, now: string = nowIso()): Work {
  const owned = work.owned ?? emptyOwned();
  const rest = owned.volumeDates.filter((v) => v.volume !== volume);
  const volumeDates = date ? [...rest, { volume, date }].sort((a, b) => a.volume - b.volume) : rest;
  return { ...work, owned: { ...owned, volumeDates }, updatedAt: now };
}

export type PurchaseTab = "planned" | "reserved" | "owned";

export interface PurchaseItem {
  work: Work;
  /** マンガ：その一覧に関係する巻（買う予定＝まだ買っていない巻、予約済み＝予約中の巻、持ってる＝持っている巻）。単巻は空 */
  volumes: number[];
  /** 楽しみの日（マンガは関係する巻の中でいちばん近い日。無ければ作品の楽しみの日） */
  date: FuzzyDate | null;
  /** 予約済みで、楽しみの日を過ぎたもの（自動で「持ってる」には変えない） */
  overdue: boolean;
}

function datesFor(work: Work, vols: readonly number[]): FuzzyDate | null {
  const set = new Set(vols);
  const ds = (work.owned?.volumeDates ?? []).filter((v) => set.has(v.volume)).map((v) => v.date).sort(compareFuzzy);
  return ds[0] ?? workExpect(work);
}

/** その作品が、購入画面のその一覧に出るか（出るなら中身） */
export function purchaseItem(work: Work, tab: PurchaseTab, today: string): PurchaseItem | null {
  if (work.deletedAt !== null) return null;
  const stage = work.purchase.stage;
  if (work.medium === "manga") {
    const ranges = work.owned?.ranges ?? [];
    const reserved = work.owned?.reserved ?? [];
    if (tab === "planned") {
      const vols = unboughtVolumes(work);
      // 「続きの巻も買う」の印か、作品が買う予定。印だけで、もう買う巻が無いものは出さない
      if (!(stage === "planned" || (work.buying && vols.length > 0))) return null;
      return { work, volumes: vols, date: vols.length > 0 ? datesFor(work, vols) : workExpect(work), overdue: false };
    }
    if (tab === "reserved") {
      const vols = volumeList(reserved);
      if (vols.length === 0 && !(stage === "reserved" && ranges.length === 0)) return null;
      const date = vols.length > 0 ? datesFor(work, vols) : workExpect(work);
      return { work, volumes: vols, date, overdue: date !== null && isPastFuzzy(date, today) };
    }
    const vols = volumeList(ranges);
    if (vols.length === 0 && stage !== "owned") return null;
    return { work, volumes: vols, date: null, overdue: false };
  }
  if (stage !== tab) return null;
  const date = workExpect(work);
  return { work, volumes: [], date: tab === "owned" ? null : date, overdue: tab === "reserved" && date !== null && isPastFuzzy(date, today) };
}

/**
 * 購入画面の一覧。並び：（予約済みは、発売日を過ぎたものを一番上に）→ 楽しみの日が近い順 → 追加した順（古いものから）
 */
export function purchaseList(works: readonly Work[], tab: PurchaseTab, today: string): PurchaseItem[] {
  const items = works.map((w) => purchaseItem(w, tab, today)).filter((x): x is PurchaseItem => x !== null);
  return items.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.date && b.date) return compareFuzzy(a.date, b.date) || a.work.createdAt.localeCompare(b.work.createdAt);
    if (a.date || b.date) return a.date ? -1 : 1;
    return a.work.createdAt.localeCompare(b.work.createdAt);
  });
}

// ---------- これからの目安（v1.5.0） ----------
// 管理ではなく、見るための数字。日付のある予定（月ごと）と、いつ買うか決まっていないマンガの残りの巻（別枠）は混ぜない

export interface OutlookEntry {
  work: Work;
  /** 金額（円） */
  amount: number;
  /** マンガ：数えた巻。単巻は空 */
  volumes: number[];
}

export interface OutlookGroup {
  total: number;
  entries: OutlookEntry[];
}

export interface PurchaseOutlook {
  /** 今月から6か月ぶん（金額のある月だけ。YYYY-MM の昇順） */
  months: (OutlookGroup & { month: string })[];
  /** 7か月目から */
  later: OutlookGroup;
  /** 楽しみの日が無い・年だけ（マンガは予約中で日付の無い巻） */
  undated: OutlookGroup;
  /** マンガの買っていない巻で日付の無いもの */
  mangaRest: OutlookGroup & { volumeCount: number };
  /** 対象なのに価格（マンガは1冊の目安）が無い作品 */
  missing: Work[];
  /** 買う対象だが既刊・全巻数が分からず、巻数を計算できないマンガ */
  missingVolumes: Work[];
  /** 対象の作品が1件でもあるか */
  hasTarget: boolean;
}

const OUTLOOK_MONTHS = 6;

function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** 楽しみの日を入れる月。日・月だけの日付だけ（年だけ・無しは null）。今月より前は今月 */
function outlookMonth(d: FuzzyDate | null, thisMonth: string): string | null {
  if (!d || d.precision === "year") return null;
  const m = d.date.slice(0, 7);
  return m < thisMonth ? thisMonth : m;
}

/** 購入タブの「これからの目安」。対象は買う予定と予約済みの一覧に出ている作品（イベントは出ないので入らない） */
export function purchaseOutlook(works: readonly Work[], today: string): PurchaseOutlook {
  const thisMonth = today.slice(0, 7);
  const lastMonth = addMonths(thisMonth, OUTLOOK_MONTHS - 1);
  const monthMap = new Map<string, OutlookEntry[]>();
  const later: OutlookEntry[] = [];
  const undated: OutlookEntry[] = [];
  const rest: OutlookEntry[] = [];
  const missing = new Map<string, Work>();
  const missingVolumes = new Map<string, Work>();
  const seen = new Set<string>();
  let hasTarget = false;

  const putDated = (month: string, entry: OutlookEntry) => {
    if (month > lastMonth) later.push(entry);
    else monthMap.set(month, [...(monthMap.get(month) ?? []), entry]);
  };

  const items = [...purchaseList(works, "planned", today), ...purchaseList(works, "reserved", today)];
  for (const work of works) {
    if (work.deletedAt !== null || work.medium !== "manga" || !(work.purchase.stage === "planned" || work.buying)) continue;
    if (availableCount(work, "9999-12-31") !== null) continue;
    missingVolumes.set(work.id, work);
    hasTarget = true;
  }
  for (const { work } of items) {
    if (seen.has(work.id)) continue;
    seen.add(work.id);
    hasTarget = true;
    if (work.medium !== "manga") {
      if (work.price === null) { missing.set(work.id, work); continue; }
      const entry = { work, amount: work.price, volumes: [] };
      const month = outlookMonth(workExpect(work), thisMonth);
      if (month) putDated(month, entry);
      else undated.push(entry);
      continue;
    }
    // マンガ：予約中の巻と買う予定の巻。巻ごとの楽しみの日があれば月ごと、無ければ予約中は日付なし・買う予定は残りの巻
    const per = work.pricePerVolume;
    const reserved = volumeList(work.owned?.reserved);
    const planned = purchaseItem(work, "planned", today) ? unboughtVolumes(work) : [];
    if (reserved.length + planned.length === 0) continue;
    if (per === null) { missing.set(work.id, work); continue; }
    const dateOf = new Map((work.owned?.volumeDates ?? []).map((v) => [v.volume, v.date]));
    const byMonth = new Map<string, number[]>();
    const undatedReserved: number[] = [];
    const undatedPlanned: number[] = [];
    for (const [vols, undatedBucket] of [[reserved, undatedReserved], [planned, undatedPlanned]] as const) {
      for (const v of vols) {
        const month = outlookMonth(dateOf.get(v) ?? null, thisMonth);
        if (month) byMonth.set(month, [...(byMonth.get(month) ?? []), v]);
        else undatedBucket.push(v);
      }
    }
    for (const [month, vols] of byMonth) putDated(month, { work, amount: per * vols.length, volumes: vols });
    if (undatedReserved.length) undated.push({ work, amount: per * undatedReserved.length, volumes: undatedReserved });
    if (undatedPlanned.length) rest.push({ work, amount: per * undatedPlanned.length, volumes: undatedPlanned });
  }

  const group = (entries: OutlookEntry[]): OutlookGroup => ({ total: entries.reduce((s, e) => s + e.amount, 0), entries });
  return {
    months: [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, entries]) => ({ month, ...group(entries) })),
    later: group(later),
    undated: group(undated),
    mangaRest: { ...group(rest), volumeCount: rest.reduce((s, e) => s + e.volumes.length, 0) },
    missing: [...missing.values()],
    missingVolumes: [...missingVolumes.values()],
    hasTarget,
  };
}
