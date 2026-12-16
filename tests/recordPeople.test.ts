import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup } from "../src/backup.js";
import { applyChanges, normalizeLog } from "../src/dataOps.js";
import { recordsOfPerson, unlinkPerson, resolvePeople, peopleWithCounts } from "../src/linkLogic.js";
import { emptyWork, newLog } from "../src/workFactory.js";
import { searchMine } from "../src/searchLogic.js";
import { buildMarkdown } from "../src/markdownExport.js";

const now = "2026-12-17T10:00:00Z";
function sample() {
  const host = resolvePeople([], ["月組"], now);
  const guests = resolvePeople(host.created, ["月組","星組","星組"], now);
  const work = {...emptyWork("channel",now), title:"風の便り", personIds: host.ids};
  const log = (id:string, ids:string[]) => newLog({workId:work.id,id,kind:"view",date:"2026-12-15",personIds:ids},now);
  return {works:[work],logs:[log("1",[]),log("2",[]),log("3",guests.ids)],people:[...host.created,...guests.created],franchises:[]};
}
test("作品・記録の人物は重複せず、その回だけの人にはほかの回を出さない",()=>{
  const d = sample();
  assert.equal(d.people.length,2);
  assert.equal(recordsOfPerson(d,d.people[0].id).length,3);
  assert.deepEqual(recordsOfPerson(d,d.people[1].id).map(r=>r.log.id),["3"]);
  assert.equal(searchMine(d,"星組")[0].logs.length,1);
  assert.equal(peopleWithCounts(d).find(x=>x.person.name==="星組")?.records,1);
  assert.match(buildMarkdown(d, now), /星組/);
});
test("人物の削除は作品と記録の関連だけを外す。復元時に不正な関連を除外する",()=>{
  const original = sample();
  const backup = parseBackup(JSON.stringify(buildBackup(original,now)));
  assert.ok(backup.ok);
  const d = backup.data;
  assert.equal(recordsOfPerson(d,d.people[1].id).length,1);
  const next = applyChanges(d,unlinkPerson(d,d.people[0].id,now));
  assert.equal(next.logs.filter(l=>!l.deletedAt).length,3);
  assert.deepEqual(next.logs[2].personIds,[d.people[1].id]);
  assert.deepEqual(next.works[0].personIds,[]);
  assert.deepEqual(normalizeLog({...d.logs[0],personIds:["a","a",""]}).personIds,["a"]);
});
