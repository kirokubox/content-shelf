// 親作品・人物のつながり（段階3）。名前で探し、無ければ新しく作る。自動で統合はしない
import { normalize } from "./searchLogic.js";
import type { DataSet, Franchise, Person, Work } from "./types.js";
import { newBase } from "./workFactory.js";

export function findFranchiseByTitle(franchises: Franchise[], title: string): Franchise | null {
  const key = normalize(title);
  if (!key) return null;
  return franchises.find((f) => f.deletedAt === null && normalize(f.title) === key) ?? null;
}

export function findPersonByName(people: Person[], name: string): Person | null {
  const key = normalize(name);
  if (!key) return null;
  return people.find((p) => p.deletedAt === null && normalize(p.name) === key) ?? null;
}

/** 親作品の名前から id を決める。無ければ新しい親作品を作る（created に入れて返す） */
export function resolveFranchise(franchises: Franchise[], title: string, now: string): { id: string | null; created: Franchise[] } {
  const t = title.trim();
  if (!t) return { id: null, created: [] };
  const found = findFranchiseByTitle(franchises, t);
  if (found) return { id: found.id, created: [] };
  const f: Franchise = { ...newBase(now), title: t, kana: "", memo: "" };
  return { id: f.id, created: [f] };
}

export interface PersonCount {
  person: Person;
  /** その人がつながっている作品・公演の数（消した作品は数えない） */
  works: number;
  records: number;
}

/** 人物一覧：作品と個別指定の記録が多い順 → 名前（読み仮名）の順 */
export function peopleWithCounts(data: DataSet): PersonCount[] {
  const counts = new Map<string, number>();
  for (const w of data.works) {
    if (w.deletedAt !== null) continue;
    for (const id of new Set(w.personIds)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const records = new Map<string, number>();
  const live = new Set(data.works.filter(w => !w.deletedAt).map(w => w.id));
  for (const log of data.logs) {
    if (log.deletedAt || !live.has(log.workId)) continue;
    for (const id of new Set(log.personIds)) records.set(id, (records.get(id) ?? 0) + 1);
  }
  return data.people
    .filter((p) => p.deletedAt === null)
    .map((person) => ({ person, works: counts.get(person.id) ?? 0, records: records.get(person.id) ?? 0 }))
    .sort((a, b) => b.works + b.records - a.works - a.records || (a.person.kana || a.person.name).localeCompare(b.person.kana || b.person.name, "ja"));
}

/** 人物の名前の並びから id を決める。無い人は新しく作る。同じ人は1回だけ */
export function resolvePeople(people: Person[], names: string[], now: string): { ids: string[]; created: Person[] } {
  const ids: string[] = [];
  const created: Person[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const found = findPersonByName([...people, ...created], name);
    const id = found ? found.id : (() => {
      const p: Person = { ...newBase(now), name, kana: "", memo: "" };
      created.push(p);
      return p.id;
    })();
    if (!ids.includes(id)) ids.push(id);
  }
  return { ids, created };
}

export function worksOfFranchise(data: DataSet, franchiseId: string): Work[] {
  return data.works.filter((w) => w.deletedAt === null && w.franchiseId === franchiseId);
}

/** 作品の関連と個別指定が重なっても1記録につき1行。 */
export function recordsOfPerson(data: DataSet, id: string) {
  const works = new Map(data.works.filter(w => !w.deletedAt).map(w => [w.id,w]));
  return data.logs.flatMap(log => {
    const work = works.get(log.workId);
    const direct = log.personIds?.includes(id) ?? false;
    if (!work || log.deletedAt || (!direct && !work.personIds.includes(id))) return [];
    return [{ log, work, direct }];
  }).sort((a,b) => b.log.date.localeCompare(a.log.date) || b.log.createdAt.localeCompare(a.log.createdAt));
}

export function unlinkPerson(data: DataSet, id: string, now: string): Partial<DataSet> {
  const person = data.people.find(p => p.id === id);
  if (!person) return {};
  return {
    people: [{ ...person, deletedAt: now, updatedAt: now }],
    works: data.works.filter(w => w.personIds.includes(id)).map(w => ({
      ...w, personIds: w.personIds.filter(x => x !== id), updatedAt: now
    })),
    logs: data.logs.filter(l => l.personIds?.includes(id)).map(l => ({
      ...l, personIds: l.personIds?.filter(x => x !== id), updatedAt: now
    })),
  };
}

export function worksOfPerson(data: DataSet, personId: string): Work[] {
  return data.works.filter((w) => w.deletedAt === null && w.personIds.includes(personId));
}

export function personNames(data: Pick<DataSet, "people">, ids: string[]): string[] {
  return ids.map((id) => data.people.find((p) => p.id === id && !p.deletedAt)?.name).filter((n): n is string => !!n);
}
