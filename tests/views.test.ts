import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup } from "../src/backup.js";
import { emptyWork, newLog } from "../src/workFactory.js";
import { afterView } from "../src/viewLogic.js";
import { completedCount, summarize } from "../src/summaryLogic.js";
import { buildRecordItems } from "../src/recordItems.js";
import { searchMine } from "../src/searchLogic.js";
import type { DataSet, Work, Log } from "../src/types.js";

const now = "2026-12-17T10:00:00Z";
const data = (w: Work, ...logs: Log[]): DataSet => ({works:[w],logs,people:[],franchises:[]});
const view = (w: Work) => newLog({workId:w.id,kind:"view",date:"2025-02-01",entryTitle:"空の庭"},now);

test("予定から済へ。再鑑賞しても元の鑑賞月を維持", () => {
  for (const m of ["movie","novel","other","video","live","music"] as const) {
    const work = {...emptyWork(m,now),status:"wish" as const};
    const first = view(work);
    const next = afterView(work,[first],{...view(work),date:"2026-01-12"},true);
    assert.equal(next.status,"done");
    assert.equal(next.completedAt?.slice(0,10),first.date);
  }
  const game = {...emptyWork("game",now),status:"wish" as const};
  assert.equal(afterView(game,[],view(game),true).status,"wish");
});

test("日付不明と年だけの完了を登録月に含めない", () => {
  const w = {...emptyWork("movie",now),status:"wish" as const};
  for(const datePrecision of ["year","unknown"] as const) {
    const l = {...view(w),datePrecision,date:datePrecision === "year" ? "2025-01-01":"1900-01-01"};
    const d = data(afterView(w,[],l,true),l);
    assert.equal(completedCount(d,"all","2025-01-01").times,1);
    assert.equal(completedCount(d,"year","2025-01-01").times,datePrecision === "year" ? 1 : 0);
    assert.equal(completedCount(d,"month","2025-01-01").times,0);
  }
});

test("完了日の訂正、日付不明、削除時は最初の有効な鑑賞記録で数える", () => {
  const work = {...emptyWork("movie",now),status:"wish" as const};
  const earlier = view(work);
  const later = {...view(work),date:"2025-09-01"};
  const done = afterView(work,[later],earlier,true);
  const edited = afterView(done,[earlier,later],{...earlier,date:"1900-01-01",datePrecision:"unknown"},false);
  assert.equal(edited.completedPrecision,"unknown");
  const removed = afterView(edited,[earlier,later],{...earlier,deletedAt:now},false);
  assert.equal(removed.completedAt?.slice(0,10),later.date);
  const imported = {...done,completedPrecision:undefined,completedAt:now};
  assert.equal(afterView(imported,[earlier],later,true).completedAt,now);
});

test("新しい2種類の検索・バックアップ・件数・代わりの行", () => {
  for (const m of ["music","channel"] as const) {
    const work = {...emptyWork(m,now),title:"月の窓",completedAt:now};
    const d = data(work,view(work),view(work));
    const result = parseBackup(JSON.stringify(buildBackup(d,now)));
    assert.ok(result.ok);
    assert.equal(searchMine(result.data,"空の庭")[0].logs.length,2);
    assert.equal(completedCount(d,"all","2026-12-17").times,0);
    assert.equal(buildRecordItems(d).filter(x=>x.done).length,0);
    assert.deepEqual(summarize(d,"all","2026-12-17").find(x=>x.medium===m),{medium:m,works:1,progress:0,views:2});
  }
});
