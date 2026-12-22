import { LOG_VIA_LABEL, accessText } from "./constants.js";
import { courSearchText } from "./courLogic.js";
import type { DataSet, DatePrecision, Franchise, Log, Person, Work } from "./types.js";

/** 記録日の年候補。日付不明の内部値 1900 は画面に出さない。 */
export function recordYears(items: readonly { date: string; precision: DatePrecision }[]): string[] {
  const years = [...new Set(items.filter((item) => item.precision !== "unknown").map((item) => item.date.slice(0, 4)))].sort().reverse();
  if (items.some((item) => item.precision === "unknown")) years.push("unknown");
  return years;
}

export function matchesRecordYear(item: { date: string; precision: DatePrecision }, year: string | null): boolean {
  if (year === null) return true;
  if (year === "unknown") return item.precision === "unknown";
  return item.precision !== "unknown" && item.date.startsWith(year);
}

/** ひらがな・カタカナ・全角半角・大文字小文字の違いを無視して比べる */
export function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

export const RECENT_SEARCH_LIMIT = 8;

/** localStorageから読んだ値を、安全な最近の検索語へ整える。 */
export function parseRecentSearches(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const term = raw.trim();
    if (!term || out.some((item) => normalize(item) === normalize(term))) continue;
    out.push(term);
    if (out.length === RECENT_SEARCH_LIMIT) break;
  }
  return out;
}

/** 結果があった検索語だけを先頭へ。表記ゆれを含む同じ語は1つにする。 */
export function rememberRecentSearch(recent: string[], query: string, hasResults: boolean): string[] {
  const term = query.trim();
  if (!hasResults || !term) return parseRecentSearches(recent);
  return [term, ...recent.filter((item) => normalize(item) !== normalize(term))].slice(0, RECENT_SEARCH_LIMIT);
}

export function removeRecentSearch(recent: string[], query: string): string[] {
  return recent.filter((item) => normalize(item) !== normalize(query));
}

export interface SearchHit {
  work: Work;
  /** 感想・メモで当たった記録 */
  logs: Log[];
}

export function searchMine(data: DataSet, query: string): SearchHit[] {
  const q = normalize(query);
  if (!q) return [];
  const works = data.works.filter((w) => w.deletedAt === null);
  const peopleName = new Map(data.people.filter(p => !p.deletedAt).map(p => [p.id,p.name]));
  const logsByWork = new Map<string, Log[]>();
  for (const l of data.logs) {
    if (l.deletedAt !== null) continue;
    if (normalize(`${l.personIds?.map(id => peopleName.get(id)).join(" ") ?? ""} ${l.entryTitle ?? ""} ${l.note} ${l.place} ${l.via ? LOG_VIA_LABEL[l.via] : ""}`).includes(q)) logsByWork.set(l.workId, [...(logsByWork.get(l.workId) ?? []), l]);
  }
  const hits: SearchHit[] = [];
  for (const w of works) {
    const names = w.personIds.map((id) => peopleName.get(id) ?? "").join(" ");
    const self = normalize(`${w.title} ${w.kana} ${courSearchText(w)} ${w.memo} ${w.edition} ${w.setlist} ${names} ${accessText(w.access, w.accessStore)}`).includes(q);
    const logs = logsByWork.get(w.id) ?? [];
    if (self || logs.length > 0) hits.push({ work: w, logs });
  }
  return hits.sort((a, b) => b.work.touchedAt.localeCompare(a.work.touchedAt));
}

/** 「記録を追加」で探すとき：題名の一致（完全・前方・途中）→ 読み → 人物・企画名・感想などの一致。同じなら最後に触った順 */
export function searchToRecord(data: DataSet, query: string): SearchHit[] {
  const q = normalize(query);
  const rank = (w: Work) => {
    const title = normalize(w.title);
    if (title === q) return 0;
    if (title.startsWith(q)) return 1;
    if (title.includes(q)) return 2;
    return normalize(w.kana).includes(q) ? 3 : 4;
  };
  return searchMine(data, query).map((hit) => ({ hit, r: rank(hit.work) })).sort((a, b) => a.r - b.r).map((x) => x.hit);
}

/** 同じ種類・同じ題名の登録済みの作品（期・巻が違うものも含む）。登録は止めず、知らせるだけ */
export function sameTitleWorks(works: readonly Work[], work: Pick<Work, "id" | "medium" | "title">): Work[] {
  const t = normalize(work.title);
  return t ? works.filter((w) => w.deletedAt === null && w.id !== work.id && w.medium === work.medium && normalize(w.title) === t) : [];
}

export function searchPeople(data: DataSet, query: string): Person[] {
  const q = normalize(query);
  if (!q) return [];
  return data.people.filter((p) => p.deletedAt === null && normalize(`${p.name} ${p.kana}`).includes(q));
}

export function searchFranchises(data: DataSet, query: string): Franchise[] {
  const q = normalize(query);
  if (!q) return [];
  return data.franchises.filter((f) => f.deletedAt === null && normalize(`${f.title} ${f.kana}`).includes(q));
}
