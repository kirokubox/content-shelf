import { RecordPeople, useRecordPeople } from "./RecordPeople";
import { resolvePeople } from "./linkLogic";
import { isListeningOrChannel } from "./viewLogic";
import type { Person } from "./types";
import { EntryTitle } from "./EntryTitle";
import { useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import { BottomSheet, ConfirmSheet } from "./BottomSheet";
import { LOG_VIA_LABEL, doneWord, hasVia, viaChoicesOf, viaFieldLabel } from "./constants";
import { defaultVia } from "./courLogic";
import { viaFromPlace } from "./migrate";
import { dateKeyFromInput, inputFromDateKey, nowIso } from "./dateUtils";
import { DateField, PlaceField, SegRow, hasPlace } from "./formParts";
import type { PrecisionChoice } from "./formParts";
import { progressKindOf } from "./progressLogic";
import { preparePhoto } from "./photos";
import { LogPhotos } from "./LogPhotos";
import { Stars } from "./Screen";
import type { DatePrecision, Log, LogVia, StoredPhoto, Work } from "./types";
import { newLog } from "./workFactory";

interface Props {
  work: Work;
  /** 視聴手段の既定値（前回の記録）を決めるための、全記録 */
  logs: Log[];
  people: Person[];
  /** null＝新しい記録 */
  log: Log | null;
  today: string;
  /** 新しい記録の種類（＋1の長押しなら progress） */
  newKind: Log["kind"];
  /** 新しい記録が感想だけか（続きものの「感想を追加」）。鑑賞・進捗・最後までに数えない */
  impression?: boolean;
  onClose: () => void;
  onSave: (log: Log, photos: StoredPhoto[], removedIds: string[], created: Person[]) => Promise<boolean>;
  onDelete?: (log: Log) => void;
}

/** 記録1件の入力・編集（日付・第何話・感想・星・場所） */
export function LogSheet({ work, people, logs, log, today, newKind, impression = false, onClose, onSave, onDelete }: Props) {
  const kind = progressKindOf(work);
  const isProgress = (log?.kind ?? newKind) === "progress";
  const noteOnly = log ? log.impression === true : impression;
  const defaultPosition = isProgress && (kind === "episode" || kind === "volume") ? String((work.progress ?? 0) + 1) : "";
  const initialPrecision: DatePrecision = log?.datePrecision ?? "day";
  const [precision, setPrecision] = useState<DatePrecision>(initialPrecision);
  const [dateText, setDateText] = useState(inputFromDateKey(log?.date ?? today, initialPrecision));
  const [position, setPosition] = useState(log?.position?.toString() ?? (log ? "" : defaultPosition));
  const [note, setNote] = useState(log?.note ?? "");
  const [rating, setRating] = useState<number | null>(log?.rating ?? null);
  const recordPeople = useRecordPeople(people, log?.personIds);
  const showPeople = isListeningOrChannel(work.medium) || !!log?.personIds?.length;
  const [entryTitle, setEntryTitle] = useState(log?.entryTitle ?? "");
  const [place, setPlace] = useState(log?.place ?? "");
  const [via, setVia] = useState<LogVia | null>(() => (log ? log.via : hasVia(work.medium) && !impression ? defaultVia(work, logs, today) : null));
  const [error, setError] = useState("");
  const [base] = useState(() => log ?? newLog({ workId: work.id, kind: newKind, date: today, ...(impression ? { impression: true } : {}) }, nowIso()));
  const [photoIds, setPhotoIds] = useState<string[]>(log?.photoIds ?? []);
  const [newPhotos, setNewPhotos] = useState<StoredPhoto[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  // 文字を打ったかは ref で持つ（state にすると、最初の1文字の input の途中で描き直しが起き、打った文字が消えていた）
  const typed = useRef(false);
  const initialDraft = useRef<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  // 週刊誌で読み終えた記録には「何巻」が要らない（話数・巻は数えない。v1.2.2）
  const showPosition = (kind === "episode" || kind === "volume") && !(!isProgress && via === "weekly");

  /** 場所のボタン（映画館・配信・テレビ）を押したら、視聴手段もそれに合わせる */
  const onPlace = (p: string) => {
    setPlace(p);
    const v = viaFromPlace(p, work.medium);
    if (v && hasVia(work.medium)) setVia(v);
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    // FileList は入力欄を空にすると中身も消える。先に配列へ写してから空にする（v1.5.1）
    const picked = Array.from(files);
    if (photoInput.current) photoInput.current.value = "";
    const selected = picked.slice(0, Math.max(0, 10 - photoIds.length));
    if (selected.length === 0) return setError("写真は10枚までです");
    setPhotoBusy(true);
    setError("");
    const prepared: StoredPhoto[] = [];
    try {
      for (const file of selected) prepared.push({ ...await preparePhoto(file, work.id, nowIso()), logId: base.id });
      setNewPhotos((current) => [...current, ...prepared]);
      setPhotoIds((current) => [...current, ...prepared.map((p) => p.id)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "写真を読み込めませんでした");
    } finally {
      setPhotoBusy(false);
    }
  };

  const save = async () => {
    const date = dateKeyFromInput(dateText, precision);
    if (!date) return setError(precision === "year" ? "年を4桁で入れてください（例：2015）" : "日付を選んでください");
    if (date > today) return setError("先の日付は入れられません");
    const posText = position.trim().normalize("NFKC");
    const pos = posText ? Number(posText) : null;
    if (pos !== null && (!Number.isInteger(pos) || pos < 1)) return setError("第何話・何巻は1以上の整数で入れてください");
    const now = nowIso();
    setSaving(true);
    const removedIds = (log?.photoIds ?? []).filter((id) => !photoIds.includes(id));
    const guests = resolvePeople(people, recordPeople.pending, now);
    const ok = await onSave({ ...base, personIds: showPeople ? guests.ids : base.personIds, entryTitle: entryTitle.trim() || undefined, date, datePrecision: precision, position: showPosition ? pos : base.position, note: note.trim(), rating, place: place.trim(), via: hasVia(work.medium) ? via : base.via, photoIds, updatedAt: now }, newPhotos.filter((p) => photoIds.includes(p.id)), removedIds, guests.created);
    setSaving(false);
    if (!ok) setError("写真か記録を保存できませんでした。もう一度お試しください");
  };

  const title = log ? "記録を編集" : isProgress ? `${work.title}：日付を選んで記録` : noteOnly ? "感想を追加" : `${doneWord(work.medium)}記録を追加`;
  const draft = JSON.stringify({ precision, dateText, position, note, rating, place, entryTitle, guests: recordPeople.pending, via, photoIds });
  if (initialDraft.current === null) initialDraft.current = draft;
  const tryClose = () => typed.current && draft !== initialDraft.current ? setDiscardOpen(true) : onClose();
  return (
    <>
    <BottomSheet handlesDiscard title={title} onClose={tryClose} className="log-input-sheet">
      <div className="form compact" onInputCapture={(e) => { const target = e.target; if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "number", "search"].includes(target.type))) typed.current = true; }}>
        <div className={showPosition || hasPlace(work.medium) ? "two-col" : undefined}>
          <DateField label="日付" value={dateText} precision={precision} today={today} allowDateUnknown={!isProgress || precision === "unknown"} onChange={(v, p: PrecisionChoice) => { setDateText(v); if (p !== "none") setPrecision(p); }} />
          {showPosition ? (
            <label className="field">
              <span className="field-label">{kind === "episode" ? "第何話" : "何巻"}</span>
              <input className="text-input" inputMode="numeric" value={position} onChange={(e) => setPosition(e.target.value)} />
            </label>
          ) : !isProgress && !noteOnly && hasPlace(work.medium) && work.medium !== "movie" ? (
            <PlaceField medium={work.medium} value={place} onChange={onPlace} />
          ) : <span />}
        </div>
        {!isProgress && <EntryTitle work={work} logs={logs} value={entryTitle} onChange={setEntryTitle} />}
        {showPeople && <RecordPeople field={recordPeople} people={people} />}
        {!isProgress && work.medium === "movie" && <PlaceField medium="movie" value={place} onChange={onPlace} />}
        {!noteOnly && hasVia(work.medium) && work.medium === "manga" && (
          // マンガは3つ（所持・連載・借り読み）なので横並びで選ぶ（v1.0.0 は4つ）。選んだものをもう一度押すと外す
          <SegRow label={viaFieldLabel(work.medium)} value={via} choices={viaChoicesOf(work.medium).map((v) => ({ value: v as LogVia | null, label: LOG_VIA_LABEL[v] }))} onChange={setVia} clearValue={null} />
        )}
        {!noteOnly && hasVia(work.medium) && work.medium !== "manga" && (
          <label className="field">
            <span className="field-label">{viaFieldLabel(work.medium)}</span>
            <select className="text-input" value={via ?? ""} onChange={(e) => setVia((e.target.value || null) as LogVia | null)}>
              <option value="">指定しない</option>
              {viaChoicesOf(work.medium).map((v) => <option key={v} value={v}>{LOG_VIA_LABEL[v]}</option>)}
            </select>
          </label>
        )}
        {isProgress && showPosition && !log && <span className="field-hint">保存すると、ここまで見た・読んだことになります。</span>}
        {!isProgress && (
          <div className="inline-row">
            <span className="field-label">星</span>
            <Stars value={rating} onChange={setRating} />
          </div>
        )}
        <AutoGrowTextarea className="text-input note-input" rows={isProgress ? 2 : 3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="感想（任意）" aria-label="感想" />
        <div className="field">
          <span className="field-label">写真（{photoIds.length}/10枚）</span>
          <LogPhotos ids={photoIds} drafts={newPhotos} onRemove={(id) => setPhotoIds((current) => current.filter((value) => value !== id))} />
          <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={(e) => void addPhotos(e.target.files)} />
          <button type="button" className="secondary-btn" disabled={photoBusy || photoIds.length >= 10} onClick={() => photoInput.current?.click()}>{photoBusy ? "写真を読み込み中…" : "写真を撮る・選ぶ"}</button>
        </div>
        {error && <p className="field-error">{error}</p>}
        <div className="sheet-extra">
          <button type="button" className="text-btn" onClick={tryClose}>
            キャンセル
          </button>
        </div>
      </div>
      <div className={`sheet-actions${log && onDelete ? " split" : " save-only"}`}>
        {log && onDelete && <button type="button" className="secondary-btn danger-text" onClick={() => setConfirmRemoval(true)}>削除</button>}
        <button type="button" className="primary-btn" disabled={photoBusy || saving} onClick={() => void save()}>
          {saving ? "保存中…" : "保存"}
        </button>
      </div>
    </BottomSheet>
    {confirmRemoval && log && onDelete && <ConfirmSheet title="記録を削除" message="この記録と添付した写真を削除します。作品は残ります。" confirmLabel="削除する" danger onConfirm={() => { setConfirmRemoval(false); onDelete(log); }} onClose={() => setConfirmRemoval(false)} />}
    {discardOpen && <ConfirmSheet title="入力を破棄" message="保存していない入力があります。破棄しますか？" confirmLabel="破棄" cancelLabel="キャンセル" danger onConfirm={onClose} onClose={() => setDiscardOpen(false)} />}
    </>
  );
}
