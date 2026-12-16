import { useState } from "react";
import { peopleWithCounts, findPersonByName } from "./linkLogic";
import { normalize } from "./searchLogic";
import { Screen } from "./Screen";
import { PersonImg } from "./PersonImg";
import { TEXT_MAX } from "./textLimits";
import type { DataSet, Person } from "./types";

export function PeopleView({data, onBack, onOpen, onRegister}: {
  data: DataSet; onBack: () => void; onOpen: (p: Person) => void; onRegister: (name: string) => Promise<boolean>;
}) {
  const [query,setQuery] = useState("");
  const [name,setName] = useState("");
  const [adding,setAdding] = useState(false);
  const [busy,setBusy] = useState(false);
  const existing = findPersonByName(data.people, name);
  const key = normalize(query);
  const rows = peopleWithCounts(data).filter(({person}) => normalize(person.name+" "+person.kana).includes(key));
  return <Screen title="人物" onBack={onBack} actions={
    <button type="button" className="people-add" onClick={() => setAdding(!adding)}>
      {adding ? "閉じる" : "＋ 登録"}
    </button>
  }>
    {adding && <form className="card form" onSubmit={async e => {
      e.preventDefault();
      if (!name.trim() || busy) return;
      setBusy(true);
      try {
        if (!await onRegister(name.trim())) return;
        setName("");
        setAdding(false);
      } finally { setBusy(false); }
    }}>
      <div className="inline-add person-name-row">
        <input autoFocus aria-label="名前" className="text-input" maxLength={TEXT_MAX.name} value={name}
          onChange={e => setName(e.target.value)} placeholder="人物・グループ名" />
        <button className="primary-btn" disabled={busy || !name.trim()}>{existing ? "開く" : "登録する"}</button>
      </div>
      {existing && <span className="field-hint">「{existing.name}」は登録済みです。</span>}
    </form>}
    <input className="text-input" type="search" placeholder="人物を探す" aria-label="人物を探す" value={query} onChange={e => setQuery(e.target.value)} />
    <section className="card list-card">
      {!rows.length && <p className="muted pad">{key ? "該当する人物はいません。" : "右上の「＋ 登録」から人物を追加できます。"}</p>}
      <ul className="list">{rows.map(({person,works,records}) =>
        <li key={person.id}><button type="button" className="list-row" onClick={() => onOpen(person)}>
          <PersonImg person={person} size={48} />
          <span className="list-main">
            <span className="list-name">{person.name}</span>
            <span className="list-sub">作品・公演 {works}件{records > 0 && "　個別の記録 " + records + "件"}</span>
          </span>
        </button></li>
      )}</ul>
    </section>
  </Screen>;
}
