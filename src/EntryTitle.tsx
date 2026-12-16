import { useId } from "react";
import type { Log, Work } from "./types";
import { TEXT_MAX } from "./textLimits";
import { isListeningOrChannel } from "./viewLogic";

export function EntryTitle({ work, logs, value, onChange }: {
  work: Work; logs: Log[]; value: string; onChange: (s: string) => void;
}) {
  const id = useId();
  if (!isListeningOrChannel(work.medium) && !value) return null;
  const music = work.medium === "music";
  const titles = new Set(logs.filter(l => !l.deletedAt && l.workId === work.id && l.entryTitle)
    .sort((a,b) => b.date.localeCompare(a.date)).map(l => l.entryTitle));
  return <label className="field">
    <span className="field-label">{music ? "曲名" : "タイトル・企画名"}</span>
    <input className="text-input" maxLength={TEXT_MAX.name} value={value} list={id}
      placeholder={music ? "曲名（任意）" : "動画名や配信の企画名（任意）"}
      onChange={e => onChange(e.target.value)} />
    <datalist id={id}>{[...titles].map(t => <option value={t} key={t} />)}</datalist>
  </label>;
}
