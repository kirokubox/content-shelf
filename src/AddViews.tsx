// 右下の＋（v2.0.0）：「記録を追加」と「作品を登録（種類）」を1枚のシートに。記録は、登録済みの作品を探して選ぶ。
import { useMemo, useState } from "react";
import { BottomSheet } from "./BottomSheet";
import { CoverImg } from "./CoverImg";
import { completionMode } from "./completionLogic";
import { MEDIUM_LABEL, UNIT_LABEL, isReading, mediumTag, workStatusWord } from "./constants";
import { subLabel } from "./courLogic";
import { Icon } from "./Icon";
import { personNames } from "./linkLogic";
import { canStepNow, isWeeklyManga, nextIssue, positionLabel, progressKindOf } from "./progressLogic";
import { formatDateShort } from "./dateUtils";
import { Screen } from "./Screen";
import { searchToRecord } from "./searchLogic";
import { TEXT_MAX } from "./textLimits";
import type { DataSet, Medium, Work } from "./types";

/** ＋のシート。title があるときは、その題名で登録する種類だけを選ぶ */
export function AddSheet({ media, title, onRecord, onRegister, onClose }: { media: Medium[]; title?: string; onRecord?: () => void; onRegister: (medium: Medium) => void; onClose: () => void }) {
  return (
    <BottomSheet title={title ? `「${title}」を登録` : onRecord ? "追加" : "作品を登録"} onClose={onClose} className="add-sheet">
      {onRecord && (
        <>
          <button type="button" className="add-record-btn" onClick={onRecord}>
            <Icon name="search" size={20} />
            <span>記録を追加</span>
            <Icon name="chevron-right" size={18} />
          </button>
          <h3 className="info-head">作品を登録</h3>
        </>
      )}
      <div className="medium-grid">
        {media.map((m) => (
          <button key={m} type="button" className="medium-btn" onClick={() => onRegister(m)}>
            {MEDIUM_LABEL[m]}
          </button>
        ))}
      </div>
    </BottomSheet>
  );
}

export interface RecordActions {
  /** 次の1話・1巻・1号を今日の日付で記録 */
  onStep: (work: Work) => void;
  /** 入力を開く。finish＝読了の記録 */
  onLog: (work: Work, kind: "progress" | "view", finish?: boolean) => void;
  onStartAgain: (work: Work) => void;
  onFinishGame: (work: Work) => void;
}

/** 選んだらそのまま入力を開く種類か（続きものとゲームは、状態に合わせて操作を選ぶ） */
function opensDirectly(work: Work): boolean {
  return completionMode(work.medium) !== "history";
}

function actionsOf(work: Work, today: string, a: RecordActions): { label: string; onClick: () => void }[] {
  const unit = UNIT_LABEL[progressKindOf(work)];
  if (work.medium === "game") {
    return [
      { label: "遊んだ記録を追加", onClick: () => a.onLog(work, "view") },
      work.status === "done" ? { label: `再プレイ（${work.rounds + 1}周目）`, onClick: () => a.onStartAgain(work) } : { label: "クリア済にする", onClick: () => a.onFinishGame(work) },
    ];
  }
  const note = { label: "感想を追加", onClick: () => a.onLog(work, "view") };
  if (work.status === "done") return [note, { label: `${isReading(work.medium) ? "再読" : "再視聴"}（${work.rounds + 1}周目）`, onClick: () => a.onStartAgain(work) }];
  if (isWeeklyManga(work)) return [{ label: "読了（記録を書く）", onClick: () => a.onLog(work, "view", true) }, note];
  const issue = unit === "号" ? nextIssue(work, today) : null;
  const next = unit === "話" ? `第${(work.progress ?? 0) + 1}話を記録` : unit === "巻" ? `${(work.progress ?? 0) + 1}巻を記録` : issue ? `${formatDateShort(issue, today)}発売の号を記録` : "";
  return [
    ...(canStepNow(work, today) ? [{ label: next, onClick: () => a.onStep(work) }] : []),
    { label: "日付を指定して記録", onClick: () => a.onLog(work, "progress") },
    note,
  ];
}

/** 「記録を追加」：登録済みの作品を探して選ぶ。選んだだけでは何も保存しない */
export function RecordPicker({ data, today, actions, onRegister, onBack }: { data: DataSet; today: string; actions: RecordActions; onRegister: (title: string) => void; onBack: () => void }) {
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<string | null>(null);
  const hits = useMemo(() => searchToRecord(data, query), [data, query]);
  const term = query.trim();
  const chosen = choosing ? data.works.find((w) => w.id === choosing && w.deletedAt === null) ?? null : null;
  const pick = (work: Work) => {
    if (opensDirectly(work)) actions.onLog(work, "view", work.medium === "novel" && (work.status === "active" || work.status === "paused"));
    else setChoosing(work.id);
  };
  return (
    <>
      <Screen title="記録を追加" onBack={onBack}>
        <input className="text-input" type="search" autoFocus maxLength={TEXT_MAX.name} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="作品名・人物・企画名" aria-label="記録する作品を探す" />
        {term !== "" && (
          <section className="card list-card">
            {hits.length === 0 ? (
              <div className="empty">
                <p>見つかりませんでした。</p>
                <button type="button" className="secondary-btn" onClick={() => onRegister(term)}>
                  <Icon name="plus" size={18} /> 「{term}」を登録
                </button>
              </div>
            ) : (
              <ul className="list">
                {hits.map(({ work, logs }) => (
                  <li key={work.id}>
                    <button type="button" className="list-row" onClick={() => pick(work)}>
                      <CoverImg work={work} className="cover-thumb record-cover" fallback="icon" />
                      <span className="list-main">
                        <span className="list-name">
                          {work.title}
                          {subLabel(work) && <span className="work-season"> {subLabel(work)}</span>}
                        </span>
                        <span className="list-sub">
                          <span className="medium-tag">{mediumTag(work)}</span>
                          {[workStatusWord(work, work.status), work.status === "done" || isWeeklyManga(work) ? "" : positionLabel(work)].filter(Boolean).join("・")}
                        </span>
                        {logs.slice(0, 1).map((l) => (
                          <span key={l.id} className="list-sub note-excerpt">{[l.entryTitle, personNames(data, l.personIds ?? []).join("、"), l.note || l.place].filter(Boolean).join("　")}</span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </Screen>
      {chosen && (
        <BottomSheet title={[chosen.title, subLabel(chosen)].filter(Boolean).join(" ")} onClose={() => setChoosing(null)}>
          <p className="sheet-message">{[workStatusWord(chosen, chosen.status), chosen.status === "done" || isWeeklyManga(chosen) ? "" : positionLabel(chosen)].filter(Boolean).join("・")}</p>
          <ul className="choice-list">
            {actionsOf(chosen, today, actions).map((x) => (
              <li key={x.label}>
                <button type="button" className="choice" onClick={x.onClick}>
                  <span className="choice-text"><span className="choice-label">{x.label}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      )}
    </>
  );
}
