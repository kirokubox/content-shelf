import { useId, useState } from "react";
import { personNames } from "./linkLogic";
import { normalize } from "./searchLogic";
import { TEXT_MAX } from "./textLimits";
import type { Person } from "./types";
import { Icon } from "./Icon";

export function useRecordPeople(people: Person[], ids: string[] = []) {
  const [names, setNames] = useState(() => personNames({ people }, ids));
  const [draft, setDraft] = useState("");
  const pending = draft.trim() ? [...names, draft.trim()] : names;
  return { names, setNames, draft, setDraft, pending };
}

export function RecordPeople({ people, field }: { people: Person[]; field: ReturnType<typeof useRecordPeople> }) {
  const id = useId();
  const { names, setNames, draft, setDraft } = field;
  function add() {
    const name = draft.trim();
    if (name && !names.some(n => normalize(n) === normalize(name))) setNames([...names, name]);
    setDraft("");
  }
  return <div className="field record-people">
    <span className="field-label">この回の人物</span>
    <div className="inline-add">
      <input className="text-input" list={id} value={draft} maxLength={TEXT_MAX.name}
        aria-label="この回の人物" placeholder="ゲストなど（任意）"
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
      <button type="button" className="secondary-btn add-btn" aria-label="この回に追加"
        disabled={!draft.trim()} onClick={add}><Icon name="plus" size={18} /></button>
    </div>
    <datalist id={id}>{people.filter(p => !p.deletedAt).map(p => <option key={p.id} value={p.name} />)}</datalist>
    {names.length > 0 && <div className="chips">{names.map(name =>
      <button type="button" className="chip on" key={name} aria-label={name + "をこの回から外す"}
        onClick={() => setNames(names.filter(n => n !== name))}>{name}<Icon name="close" size={14} /></button>
    )}</div>}
  </div>;
}
