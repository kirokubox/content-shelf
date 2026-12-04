import { test } from "node:test";
import assert from "node:assert/strict";
import { inlineUnitParts } from "../src/inlineUnitLogic.js";

test("数字と単位、日付、価格、巻の範囲をひとまとまりにする", () => {
  const kept = inlineUnitParts("まだ買っていない：4巻（1冊）・約715円、紙：62-100（紙）巻、10月20日（火）、25:30")
    .filter((part) => part.keep).map((part) => part.text);
  assert.deepEqual(kept, ["4巻（1冊）", "約715円", "62-100（紙）巻", "10月20日（火）", "25:30"]);
});
