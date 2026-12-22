import { RecordPeople, useRecordPeople } from "./RecordPeople";
import { EntryTitle } from "./EntryTitle";
import { isListeningOrChannel } from "./viewLogic";
import { canEditCompletionDate, completionMode, effectiveCompletions } from "./completionLogic";
import { settleEdited } from "./recordLogic";
import { sameTitleWorks } from "./searchLogic";
import { useEffect, useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import { preparePhoto } from "./photos";
import { deletePhoto, putPhotos } from "./storage";
import { rememberPhoto, useCoverSrc } from "./useCover";
import { ACCESS_LABEL, RENTAL_HINT, EDITION_CANDIDATES, expectLabel, shapeText, EVENT_KIND_LABEL, MEDIUM_LABEL, PLATFORMS, PURCHASE_FORMAT_LABEL, PURCHASE_STAGE_LABEL, isStageEvent, WEEKDAY_LABEL, doneWord, hasOngoingStatus, hasVia, isReading, purchaseFormatChoices, workPeopleLabel, workStateChoices, workStateWord, workStatusWord } from "./constants";
import { SEASON_WORD, addCour, courPeriodOf, defaultVia, formatCour, hasCourIn, subLabel } from "./courLogic";
import { viaFromPlace } from "./migrate";
import { dateKeyFromInput, formatDate, formatDateShort, inputFromDateKey, isDateKey, nowIso, weekdayOf } from "./dateUtils";
import { DateField, DateInput, PlaceField, SegRow, StoreField, YenField } from "./formParts";
import type { PrecisionChoice } from "./formParts";
import { Icon } from "./Icon";
import { addCurrentRerun, progressKindOf } from "./progressLogic";
import { Screen, Stars } from "./Screen";
import { ConfirmSheet } from "./BottomSheet";
import { airedFromAnilist, courOf, splitPartLabel, workStateOf } from "./anilist";
import type { AnilistMedia } from "./anilist";
import { AnilistResults } from "./AnilistPicker";
import { personNames, resolveFranchise, resolvePeople } from "./linkLogic";
import { storeCandidates } from "./purchaseLogic";
import type { AirSlot, Access, ClearLevel, Cour, DataSet, DatePrecision, DigitalStore, EventKind, FuzzyDate, StoredPhoto, Franchise, Log, Medium, PaperPlace, Person, PurchaseFormat, PurchaseStage, RangeMedium, Season, VolumeDate, VolumeRange, Work, WorkStatus } from "./types";
import { MEDIA, PURCHASE_STAGES, SEASONS, UNKNOWN_DATE } from "./types";
import { emptyWork, newLog } from "./workFactory";
import { formatSlotTime, parseSlotTime, toAirSlot } from "./airSlot";
import { compareTitle } from "./sortLogic";
import { TEXT_MAX } from "./textLimits";

/** 「1-5, 7」→ [{1,5},{7,7}] */
export function parseRanges(text: string): VolumeRange[] | null {
  const parts = text.split(/[,、\s]+/).filter(Boolean);
  const out: VolumeRange[] = [];
  for (const p of parts) {
    const m = p.match(/^(\d+)(?:[-〜~ー](\d+))?$/);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || to < from) return null;
    out.push({ from, to });
  }
  return out;
}

export function rangesText(ranges: VolumeRange[]): string {
  return ranges.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`)).join(", ");
}

/** 詳細画面用：同じ形が続く範囲は「紙：1-5, 6-8」にまとめる。 */
export function rangesDetailText(ranges: VolumeRange[]): string {
  const groups: { shape: string; values: string[] }[] = [];
  for (const r of ranges) {
    const shape = r.medium ? shapeText(r.medium, r.store) : "";
    const value = r.from === r.to ? String(r.from) : `${r.from}-${r.to}`;
    if (groups.length > 0 && groups[groups.length - 1].shape === shape) groups[groups.length - 1].values.push(value);
    else groups.push({ shape, values: [value] });
  }
  return groups.map((g) => `${g.shape ? `${g.shape}：` : ""}${g.values.join(", ")}`).join("、");
}

interface RangeRow {
  from: string;
  to: string;
  medium: RangeMedium;
  store: DigitalStore | null;
}

function toRows(ranges: VolumeRange[]): RangeRow[] {
  return ranges.map((r) => ({ from: String(r.from), to: String(r.to), medium: r.medium ?? null, store: r.store ?? null }));
}

/** 入力の行を巻の範囲にする。正しくなければ null */
function rowsToRanges(rows: RangeRow[]): VolumeRange[] | null {
  const out: VolumeRange[] = [];
  for (const r of rows) {
    if (!r.from.trim() && !r.to.trim()) continue;
    const from = Number(r.from.trim().normalize("NFKC"));
    const to = r.to.trim() ? Number(r.to.trim().normalize("NFKC")) : from;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return null;
    out.push({ from, to, medium: r.medium, store: r.medium === "digital" ? r.store?.trim() || null : null });
  }
  return out;
}

/** 範囲ごとの形の選択（不明／紙／電子。電子の名前は行の下に自由入力で出す。v1.7.0） */
function ShapeSelect({ medium, label, onChange }: { medium: RangeMedium; label: string; onChange: (medium: RangeMedium) => void }) {
  return (
    <select className="text-input" value={medium ?? ""} onChange={(e) => onChange(e.target.value === "paper" ? "paper" : e.target.value === "digital" ? "digital" : null)} aria-label={label}>
      <option value="">形は不明</option>
      <option value="paper">紙</option>
      <option value="digital">電子</option>
    </select>
  );
}

/** 巻の範囲を、1行ずつ（何巻から・何巻まで・紙か電子か。電子は名前を自由に入れられる） */
function RangeRows({ label, rows, candidates, onChange }: { label: string; rows: RangeRow[]; candidates: readonly string[]; onChange: (rows: RangeRow[]) => void }) {
  const update = (i: number, patch: Partial<RangeRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {rows.map((r, i) => (
        <div key={i}>
          <div className="range-row">
            <input className="text-input" inputMode="numeric" value={r.from} onChange={(e) => update(i, { from: e.target.value })} placeholder="から" aria-label={`${label}の開始の巻`} />
            <span className="range-sep">〜</span>
            <input className="text-input" inputMode="numeric" value={r.to} onChange={(e) => update(i, { to: e.target.value })} placeholder="まで" aria-label={`${label}の終わりの巻`} />
            <ShapeSelect medium={r.medium} label={`${label}の形`} onChange={(medium) => update(i, { medium, store: medium === "digital" ? r.store : null })} />
            <button type="button" className="icon-btn" aria-label="削除" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              <Icon name="close" size={16} />
            </button>
          </div>
          {r.medium === "digital" && <StoreField label={`${label}（${r.from || "?"}巻〜）の電子`} value={r.store} candidates={candidates} onChange={(store) => update(i, { store })} />}
        </div>
      ))}
      <button type="button" className="secondary-btn" onClick={() => onChange([...rows, { from: "", to: "", medium: rows[rows.length - 1]?.medium ?? null, store: rows[rows.length - 1]?.store ?? null }])}>
        <Icon name="plus" size={16} /> 範囲を追加
      </button>
    </div>
  );
}

/** クール（放送の時期）の編集：足す・消す・本放送／再放送 */
function CoursEditor({ cours, today, onChange }: { cours: Cour[]; today: string; onChange: (cours: Cour[]) => void }) {
  const period = courPeriodOf(today);
  const [year, setYear] = useState(String(period.year));
  const [season, setSeason] = useState<Season>(period.season);
  const [kind, setKind] = useState<Cour["kind"]>("original");
  const y = Number(year.normalize("NFKC"));
  const valid = Number.isInteger(y) && y >= 1900 && y <= 2200;
  return (
    <div className="field">
      <span className="field-label">クール</span>
      {cours.length > 0 && (
        <div className="chips">
          {cours.map((c) => (
            <button key={`${c.year}-${c.season}-${c.kind}`} type="button" className="chip on" aria-label={`${formatCour(c)}を外す`} onClick={() => onChange(cours.filter((x) => x !== c))}>
              {formatCour(c)} <Icon name="close" size={14} />
            </button>
          ))}
        </div>
      )}
      <div className="cour-add">
        <input className="text-input" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} aria-label="年" />
        <select className="text-input" value={season} onChange={(e) => setSeason(e.target.value as Season)} aria-label="季節">
          {SEASONS.map((x) => <option key={x} value={x}>{SEASON_WORD[x]}</option>)}
        </select>
        <select className="text-input" value={kind} onChange={(e) => setKind(e.target.value as Cour["kind"])} aria-label="放送の種類">
          <option value="original">本放送</option>
          <option value="rerun">再放送</option>
        </select>
        <button type="button" className="secondary-btn add-btn" aria-label="クールを追加" disabled={!valid} onClick={() => onChange(addCour(cours, { year: y, season, kind }))}>
          <Icon name="plus" size={18} />
        </button>
      </div>
    </div>
  );
}

function numOrNull(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t.normalize("NFKC"));
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

const PLACES: { value: PaperPlace; label: string }[] = [
  { value: null, label: "未設定" },
  { value: "home", label: "自宅" },
  { value: "parents_home", label: "実家" },
  { value: "both", label: "両方" },
];
const EVENT_CHOICES: { value: EventKind; label: string }[] = (Object.keys(EVENT_KIND_LABEL) as Exclude<EventKind, null>[]).map((k) => ({ value: k, label: EVENT_KIND_LABEL[k] }));
const CLEAR_CHOICES: { value: ClearLevel; label: string }[] = [
  { value: "clear", label: "クリア" },
  { value: "complete", label: "やりこみ" },
  { value: "partway", label: "途中まで" },
];
const STAGE_CHOICES: { value: PurchaseStage; label: string }[] = PURCHASE_STAGES.map((st) => ({ value: st, label: PURCHASE_STAGE_LABEL[st] }));
/** 読む・見る手段を持てる種類と、その選択肢 */
function accessChoices(medium: Medium): { value: Access; label: string }[] | null {
  // マンガは「所持」（空）／連載（雑誌・アプリ）／借り読み（v1.7.0。v1.0.0 は 所持／週刊誌／漫喫／レンタル）。紙・電子は購入の欄で分かるので、読む手段には出さない
  if (medium === "manga") return [{ value: null, label: "所持" }, { value: "weekly", label: ACCESS_LABEL.weekly }, { value: "rental", label: ACCESS_LABEL.rental }];
  if (medium === "anime" || medium === "drama" || medium === "movie" || medium === "video") return [{ value: null, label: "なし" }, { value: "streaming", label: ACCESS_LABEL.streaming }];
  return null;
}
/** 購入の欄を出す種類 */
/** 購入を持つ種類。円盤は映像作品だけが持つので、イベント（LIVE）には出さない（v0.20.0）。その他は買う物としてのアルバム・本などのため（v1.5.0。形は持たない） */
function hasPurchase(w: Pick<Work, "medium">): boolean {
  return w.medium === "manga" || w.medium === "novel" || w.medium === "game" || w.medium === "video" || w.medium === "music" || w.medium === "other";
}

interface VolDateRow {
  volume: string;
  text: string;
  precision: "day" | "month" | "year";
}

/** マンガの巻ごとの楽しみの日（予約中の巻・買う予定の巻の発売日） */
function VolumeDateRows({ rows, today, onChange }: { rows: VolDateRow[]; today: string; onChange: (rows: VolDateRow[]) => void }) {
  const update = (i: number, patch: Partial<VolDateRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="field">
      <span className="field-label">巻ごとの発売日（楽しみの日）</span>
      {rows.map((r, i) => (
        <div className="range-row volume-date-row" key={i}>
          <input className="text-input vol-input" inputMode="numeric" value={r.volume} onChange={(e) => update(i, { volume: e.target.value })} placeholder="巻" aria-label="何巻" />
          <select className="text-input" value={r.precision} onChange={(e) => {
            const p = e.target.value as VolDateRow["precision"];
            const y = r.text.slice(0, 4) || today.slice(0, 4);
            const m = r.text.length >= 7 ? r.text.slice(0, 7) : `${y}-${today.slice(5, 7)}`;
            update(i, { precision: p, text: p === "year" ? y : p === "month" ? m : r.text.length === 10 ? r.text : `${m}-01` });
          }} aria-label="日付の細かさ">
            <option value="day">日</option>
            <option value="month">月</option>
            <option value="year">年</option>
          </select>
          {r.precision === "day" && <DateInput value={r.text} onChange={(e) => update(i, { text: e.target.value })} aria-label={`${r.volume}巻の発売日`} />}
          {r.precision === "month" && <DateInput type="month" value={r.text} onChange={(e) => update(i, { text: e.target.value })} aria-label={`${r.volume}巻の発売月`} />}
          {r.precision === "year" && <input className="text-input" inputMode="numeric" value={r.text} onChange={(e) => update(i, { text: e.target.value })} placeholder="2027" aria-label={`${r.volume}巻の発売年`} />}
          <button type="button" className="icon-btn" aria-label="削除" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
      <button type="button" className="secondary-btn" onClick={() => onChange([...rows, { volume: "", text: "", precision: "day" }])}>
        <Icon name="plus" size={16} /> 発売日を追加
      </button>
    </div>
  );
}

/** 読む・見る手段（マンガは 所持／連載／借り読み。借り読みには「漫喫・レンタル・図書館など」と添える） */
function AccessFields({ w, set }: { w: Work; set: (patch: Partial<Work>) => void }) {
  const choices = accessChoices(w.medium);
  if (!choices) return null;
  return (
    <>
      <SegRow label={w.medium === "manga" ? "読む手段" : "見る手段"} value={w.access} choices={choices} onChange={(v) => set({ access: v, accessStore: v === "digital" ? w.accessStore : null })} />
      {w.medium === "manga" && <p className="field-hint access-hint">連載＝雑誌・アプリで話ごとに読む　借り読み＝{RENTAL_HINT}</p>}
    </>
  );
}

interface Props {
  /** null＝新規 */
  work: Work | null;
  initialMedium: Medium;
  today: string;
  /** 親作品・人物の候補と名前の解決に使う */
  data: DataSet;
  /** 検索画面でAniListの作品を選んで来たとき */
  pick?: AnilistMedia | null;
  /** 「記録を追加」で見つからなかったときに引き継ぐ題名 */
  initialTitle?: string;
  /** 登録済みの作品を開く（新規のとき、同じ種類・同じ題名を知らせる） */
  onOpenExisting?: (work: Work) => void;
  focusLatest?: boolean;
  /** 「種類を変える」に出す種類（使う種類）。今の種類は、外してあっても出す */
  media: Medium[];
  onCancel: () => void;
  onDelete?: () => void;
  /** firstLogs：新規で付ける記録（見た記録・前に見終わっていた「済」の記録） */
  onSave: (work: Work, firstLogs: Log[], created: { franchises: Franchise[]; people: Person[] }) => Promise<void>;
}

export function WorkEditor({ work, initialMedium, today, data, pick, initialTitle = "", onOpenExisting, focusLatest, media, onCancel, onDelete, onSave }: Props) {
  const isNew = work === null;
  // 週刊誌は登録したらすぐ毎週数えたいので、発売日の欄を最初から出す
  const withMagazineSchedule = (x: Work): Work => (x.medium === "magazine" && !x.schedule ? { ...x, schedule: { firstDate: today, firstNumber: 1, skipDates: [] } } : x);
  const [w, setW] = useState<Work>(() => work ?? withMagazineSchedule({ ...emptyWork(initialMedium), title: initialTitle }));
  const kind = progressKindOf(w);
  // 電子の名前の候補：その人が前に入れたものだけ（v1.7.0）
  const storeChoices = storeCandidates(data.works);
  const [progressText, setProgressText] = useState(w.progress?.toString() ?? "");
  const [totalText, setTotalText] = useState(w.total?.toString() ?? "");
  const [latestText, setLatestText] = useState(w.latestKnown?.toString() ?? "");
  const [firstNumberText, setFirstNumberText] = useState(w.schedule?.firstNumber.toString() ?? "1");
  const [rangeRows, setRangeRows] = useState<RangeRow[]>(() => toRows(w.owned?.ranges ?? []));
  const [reservedRows, setReservedRows] = useState<RangeRow[]>(() => toRows(w.owned?.reserved ?? []));
  const [skipDraft, setSkipDraft] = useState("");
  // 楽しみの日（発売日・公開日・開催日・放送開始日）
  const [expectText, setExpectText] = useState(() => (w.expect ? inputFromDateKey(w.expect.date, w.expect.precision) : ""));
  const [expectPrecision, setExpectPrecision] = useState<PrecisionChoice>(() => w.expect?.precision ?? "none");
  // マンガの巻ごとの楽しみの日
  const [volDateRows, setVolDateRows] = useState<VolDateRow[]>(() => (w.owned?.volumeDates ?? []).map((v) => ({ volume: String(v.volume), text: inputFromDateKey(v.date.date, v.date.precision), precision: v.date.precision })));
  // 新規：2周目から・読み終わってる（2周目から登録する）
  const [seenBefore, setSeenBefore] = useState(false);
  // 新規の映画・小説などは、その場で「見た記録」も付けられる
  const recordPeople = useRecordPeople(data.people);
  const [entryTitle, setEntryTitle] = useState("");
  const [viewDate, setViewDate] = useState(today);
  const [viewPrecision, setViewPrecision] = useState<PrecisionChoice>("day");
  // ドラマの話数は、視聴中・中断のとき以外はたたむ（昔のドラマは「視聴済み」だけで十分。2026-11-01 本人）
  const [episodesOpen, setEpisodesOpen] = useState(() => w.medium !== "drama" || w.progress !== null || w.total !== null || w.latestKnown !== null || w.schedule !== null);
  // 続きもの・ゲームを見終えた・読み終えた日。新しく登録するときは「日付不明」から（今日とは限らないため）
  const ownLogs = work ? data.logs.filter((l) => l.workId === work.id) : [];
  const finished = work ? effectiveCompletions(work, ownLogs).find((c) => c.round === work.rounds) ?? null : null;
  const [donePrecision, setDonePrecision] = useState<PrecisionChoice>(finished?.precision ?? (isNew ? "unknown" : "day"));
  const [doneDate, setDoneDate] = useState(finished ? inputFromDateKey(finished.date, finished.precision) : isNew ? "" : today);
  const [viewNote, setViewNote] = useState("");
  const [viewRating, setViewRating] = useState<number | null>(null);
  const [viewPlace, setViewPlace] = useState("");
  const [error, setError] = useState("");
  // 上の「保存」で失敗しても気づけるよう、エラーが出たらその位置まで動かす（v1.5.1）
  const errorRef = useRef<HTMLParagraphElement>(null);
  const latestRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusLatest) latestRef.current?.scrollIntoView({ block: "center" });
  }, [focusLatest]);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [error]);
  const [franchiseText, setFranchiseText] = useState(() => (work?.franchiseId ? data.franchises.find((f) => f.id === work.franchiseId)?.title ?? "" : ""));
  const [people, setPeople] = useState<string[]>(() => (work ? personNames(data, work.personIds) : []));
  // 放送枠（アニメ・ドラマ。v0.20.0）：曜日と時刻（深夜は 25:30 のように入れる）
  const [slotDay, setSlotDay] = useState<string>(() => (w.airSlot ? String(w.airSlot.weekday) : ""));
  const [slotTime, setSlotTime] = useState<string>(() => (w.airSlot ? formatSlotTime(w.airSlot.minutes) : ""));
  // 映像作品の関連LIVE（v0.20.0）
  const liveChoices = data.works.filter((x) => x.deletedAt === null && x.medium === "live" && x.id !== w.id).sort((a, b) => compareTitle(a, b));
  const [liveDraft, setLiveDraft] = useState("");
  const [personDraft, setPersonDraft] = useState("");
  const [searching, setSearching] = useState(false);
  const [mediumOpen, setMediumOpen] = useState(false);
  // 表紙の写真：選んだ写真は保存を押すまで端末に書かない（やめたら捨てる）
  const photoInput = useRef<HTMLInputElement>(null);
  const [newPhoto, setNewPhoto] = useState<{ photo: StoredPhoto; url: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [leaveFor, setLeaveFor] = useState<Work | null>(null);
  // 文字を打ったかは ref で持つ（state にすると、最初の1文字の input の途中で描き直しが起き、打った文字が消えていた）
  const typed = useRef(false);
  const initialDraft = useRef<string | null>(null);
  useEffect(() => () => { if (newPhoto) URL.revokeObjectURL(newPhoto.url); }, [newPhoto]);
  const savedCover = useCoverSrc(w);
  const coverSrc = newPhoto?.url ?? savedCover;
  const onPhotoFile = async (file: File | undefined) => {
    if (photoInput.current) photoInput.current.value = "";
    if (!file) return;
    setPhotoBusy(true);
    setError("");
    try {
      const photo = await preparePhoto(file, w.id, nowIso());
      setNewPhoto({ photo, url: URL.createObjectURL(photo.thumb ?? photo.blob) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "写真を読み込めませんでした");
    } finally {
      setPhotoBusy(false);
    }
  };
  const removePhoto = () => {
    setNewPhoto(null);
    set({ coverPhotoId: null });
  };
  const applyPick = (m: AnilistMedia) => {
    // 新しく登録するときは、検索のために打った文字ではなく AniList の題名にし、期・編を分けて入れる（v1.1.0）。
    // 登録済みの作品をつなぎ直すときは、手で直した題名・期を変えない（空のときだけ入れる）
    const split = splitPartLabel(m.title, m.format);
    const isNew = !work;
    if (m.authors.length > 0) setPeople((cur) => (cur.length > 0 ? cur : m.authors));
    setW((cur) => ({
      ...cur,
      title: isNew || !cur.title.trim() ? split.title : cur.title,
      partLabel: (isNew && split.part) || !cur.partLabel.trim() ? split.part || cur.partLabel : cur.partLabel,
      cours: courOf(m) && !cur.cours.some((c) => c.kind === "original") ? addCour(cur.cours, courOf(m)!) : cur.cours,
      workState: workStateOf(m, cur.workState),
      coverUrl: m.cover ?? cur.coverUrl,
      externalIds: { ...cur.externalIds, anilist: m.id },
      infoCheckedAt: nowIso(),
    }));
    const total = m.type === "ANIME" ? m.episodes : m.volumes;
    if (total) setTotalText(String(total));
    const aired = airedFromAnilist(m);
    if (aired !== null) setLatestText(String(aired));
    setSearching(false);
  };
  // 検索画面から来たときは、選んだ作品で最初から埋める
  useEffect(() => {
    if (pick) applyPick(pick);
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const addPerson = () => {
    const n = personDraft.trim();
    if (n && !people.includes(n)) setPeople([...people, n]);
    setPersonDraft("");
  };

  const set = (patch: Partial<Work>) => setW((cur) => ({ ...cur, ...patch }));
  const changeMedium = (m: Medium) =>
    setW((cur) =>
      withMagazineSchedule({
        ...cur,
        medium: m,
        eventKind: m === "live" ? cur.eventKind ?? "live" : null,
        owned: m === "manga" ? cur.owned ?? { known: false, ranges: [], reserved: [], place: null, volumeDates: [] } : null,
        purchase: purchaseFormatChoices(m).includes(cur.purchase.format as PurchaseFormat) ? cur.purchase : { ...cur.purchase, format: null },
        access: accessChoices(m)?.some((c) => c.value === cur.access) ? cur.access : null,
        accessStore: accessChoices(m)?.some((c) => c.value === cur.access) ? cur.accessStore : null,
        schedule: m === "anime" || m === "drama" || m === "magazine" ? cur.schedule : null,
        status: m === "channel" ? "done" : progressKindOf({ medium: m }) === "none" && !hasOngoingStatus(m) && (cur.status === "active" || cur.status === "paused") ? "done" : cur.status,
      }),
    );

  const scheduleOn = w.schedule !== null;
  const toggleSchedule = (on: boolean) => set({ schedule: on ? { firstDate: today, firstNumber: 1, skipDates: [] } : null });

  // 続きもの・ゲームを済にするとき、見終えた日を選べる。記録とつながった日は、記録の方で直す
  const asksDoneDate = (x: Work) => x.status === "done" && completionMode(x.medium) === "history" && !(isNew && x.medium === "game") && !(work?.status === "done" && finished && !canEditCompletionDate(finished, ownLogs));
  const doneDateLabel = isReading(w.medium) ? "読み終えた日" : w.medium === "game" ? "クリアした日" : "見終えた日";
  // 同じ種類・同じ題名（またはAniListの同じ作品）が、もう登録されているか
  const anilistId = w.externalIds.anilist;
  const registered = !isNew ? [] : [...new Set([...sameTitleWorks(data.works, w), ...data.works.filter((x) => anilistId && x.deletedAt === null && x.medium === w.medium && x.externalIds.anilist === anilistId)])];

  const save = async () => {
    if (saving) return;
    if (!w.title.trim()) return setError("タイトルを入れてください");
    const progress = numOrNull(progressText);
    const total = numOrNull(totalText);
    const latest = numOrNull(latestText);
    const firstNumber = numOrNull(firstNumberText);
    if ([progress, total, latest].some((n) => Number.isNaN(n)) || (scheduleOn && (firstNumber === null || Number.isNaN(firstNumber) || firstNumber < 1))) return setError("数字の欄は0以上の整数で入れてください");
    if (w.schedule && !isDateKey(w.schedule.firstDate)) return setError("日付を選んでください");
    let ranges: VolumeRange[] = [];
    let reserved: VolumeRange[] = [];
    if (w.owned) {
      const parsed = rowsToRanges(rangeRows);
      if (!parsed) return setError("所持の巻は、1以上の整数で「から」「まで」を入れてください");
      ranges = parsed;
      const parsedReserved = rowsToRanges(reservedRows);
      if (!parsedReserved) return setError("予約済の巻は、1以上の整数で「から」「まで」を入れてください");
      reserved = parsedReserved;
    }
    // 楽しみの日
    let expect: FuzzyDate | null = null;
    if (expectPrecision !== "none" && expectPrecision !== "unknown") {
      const d = dateKeyFromInput(expectText, expectPrecision);
      if (!d) return setError(`${expectLabel(w.medium)}を入れてください（年だけは4桁）`);
      expect = { date: d, precision: expectPrecision };
    }
    let volumeDates: VolumeDate[] = [];
    if (w.owned) {
      for (const r of volDateRows) {
        if (!r.volume.trim() && !r.text.trim()) continue;
        const vol = Number(r.volume.trim().normalize("NFKC"));
        const d = dateKeyFromInput(r.text, r.precision);
        if (!Number.isInteger(vol) || vol < 1 || !d) return setError("巻ごとの発売日は、巻（1以上の整数）と日付を入れてください");
        if (volumeDates.some((v) => v.volume === vol)) return setError(`${vol}巻の発売日が2つあります`);
        volumeDates.push({ volume: vol, date: { date: d, precision: r.precision } });
      }
      volumeDates = volumeDates.sort((a, b) => a.volume - b.volume);
    }
    // 予約中の巻と持っている巻は重ねない
    const ownedSet = new Set<number>();
    for (const r of ranges) for (let n = r.from; n <= r.to && n - r.from < 5000; n += 1) ownedSet.add(n);
    const overlap = reserved.find((r) => { for (let n = r.from; n <= r.to && n - r.from < 5000; n += 1) if (ownedSet.has(n)) return true; return false; });
    if (overlap) return setError("予約済の巻と所持の巻が重なっています。買った巻は所持の巻だけに入れてください");
    // 放送枠：曜日と時刻の両方が入っていれば持つ。両方空なら外す。変えていなければ自動で入れた印のまま
    let airSlot: AirSlot | null = null;
    if ((w.medium === "anime" || w.medium === "drama") && (slotDay !== "" || slotTime.trim() !== "")) {
      const minutes = parseSlotTime(slotTime);
      if (slotDay === "" || minutes === null) return setError("放送枠は曜日と時刻（例 25:30 または 2530）を両方入れてください");
      const slot = toAirSlot(Number(slotDay), minutes, "manual");
      airSlot = w.airSlot && w.airSlot.weekday === slot.weekday && w.airSlot.minutes === slot.minutes ? w.airSlot : slot;
    }
    const askDone = asksDoneDate(w);
    const doneKey = !askDone ? today : donePrecision === "none" ? null : dateKeyFromInput(doneDate, donePrecision);
    if (!doneKey) return setError(donePrecision === "year" ? "年を4桁で入れてください（例：2015）" : `${doneDateLabel}を選んでください`);
    if (askDone && doneKey > today) return setError("先の日付は入れられません");
    const now = nowIso();
    const fr = resolveFranchise(data.franchises, franchiseText, now);
    const pp = resolvePeople(data.people, personDraft.trim() ? [...people, personDraft] : people, now);
    let next: Work = {
      ...w,
      franchiseId: fr.id,
      personIds: pp.ids,
      setlist: isStageEvent(w) || w.medium === "video" || w.medium === "music" ? w.setlist.trim() : w.setlist,
      title: w.title.trim(),
      kana: w.kana.trim(),
      partLabel: w.partLabel.trim(),
      purchase: { stage: w.owned && ranges.length > 0 && w.purchase.stage === "none" ? "owned" : w.purchase.stage, format: w.purchase.format, store: w.purchase.format === "digital" ? w.purchase.store?.trim() || null : null },
      accessStore: w.access === "digital" ? w.accessStore : null,
      price: w.medium === "manga" ? null : w.price,
      pricePerVolume: w.medium === "manga" ? w.pricePerVolume : null,
      expect,
      rounds: isNew && !isListeningOrChannel(w.medium) && seenBefore ? Math.max(2, w.rounds) : w.rounds,
      progress: kind === "episode" || kind === "volume" ? progress : null,
      total: kind === "episode" || kind === "volume" ? total : null,
      latestKnown: kind === "episode" && scheduleOn ? null : kind === "episode" || kind === "volume" ? latest : null,
      schedule: w.schedule ? { ...w.schedule, firstNumber: kind === "issue" ? 1 : (firstNumber as number) } : null,
      owned: w.owned ? { ...w.owned, ranges, reserved, volumeDates, known: w.owned.known || ranges.length > 0 } : null,
      platform: w.medium === "game" ? w.platform.trim() : "",
      clearLevel: w.medium === "game" ? w.clearLevel : null,
      shelfPlace: w.medium === "novel" ? w.shelfPlace : null,
      isOriginal: franchiseText.trim() ? w.isOriginal : false,
      airSlot,
      relatedLiveIds: w.medium === "video" ? w.relatedLiveIds : [],
      updatedAt: now,
      touchedAt: isNew ? now : w.touchedAt,
    };
    const firstLogs: Log[] = [];
    // 2周目から：1周目を日付不明で残す（映画・小説などは鑑賞の記録、続きもの・ゲームは完走の履歴）
    if (isNew && completionMode(w.medium) === "views" && seenBefore) firstLogs.push(newLog({ workId: next.id, kind: "view", date: UNKNOWN_DATE, datePrecision: "unknown", note: "", source: "" }, now));
    let firstLog: Log | null = null;
    if (isNew && kind === "none" && next.status === "done") {
      if (viewPrecision !== "none" || viewNote.trim() || viewRating || entryTitle.trim()) {
        const p = viewPrecision === "none" ? null : viewPrecision;
        const date = p ? dateKeyFromInput(viewDate, p) : null;
        if (!date || !p) return setError(viewPrecision === "year" ? "年を4桁で入れてください（例：2015）" : viewPrecision === "none" ? "感想・星を残すときは日付（年だけでも可）を入れてください" : `${doneWord(w.medium)}日を選んでください`);
        if (date > today) return setError("先の日付は入れられません");
        firstLog = newLog({ workId: next.id, kind: "view", date, datePrecision: p, entryTitle: isListeningOrChannel(w.medium) ? entryTitle.trim() : undefined, note: viewNote.trim(), rating: viewRating, place: isListeningOrChannel(w.medium) ? "" : viewPlace.trim(), via: hasVia(w.medium) ? viaFromPlace(viewPlace, w.medium) ?? defaultVia(next, [], today) : null }, now);
      }
    }
    const oldPhotoId = work?.coverPhotoId ?? null;
    if (newPhoto) next = { ...next, coverPhotoId: newPhoto.photo.id };
    setSaving(true);
    try {
      if (newPhoto) {
        await putPhotos([newPhoto.photo]);
        rememberPhoto(newPhoto.photo);
      }
      if (oldPhotoId && oldPhotoId !== next.coverPhotoId) await deletePhoto(oldPhotoId).catch(() => undefined);
    } catch {
      setSaving(false);
      return setError("写真を保存できませんでした（端末の空きが足りないかもしれません）");
    }
    if (firstLog) {
      if (isListeningOrChannel(next.medium)) {
        const guests = resolvePeople([...data.people, ...pp.created], recordPeople.pending, now);
        firstLog.personIds = guests.ids;
        pp.created.push(...guests.created);
      }
      firstLogs.push(firstLog);
    }
    // 最後まで見た・読んだ日と完走の履歴をそろえる
    const by = isNew && w.medium === "game" && firstLog
      ? { date: firstLog.date, precision: firstLog.datePrecision ?? "day", logId: null }
      : askDone ? { date: doneKey, precision: donePrecision as DatePrecision, logId: null } : { date: isNew ? UNKNOWN_DATE : today, precision: isNew ? "unknown" as const : "day" as const, logId: null };
    next = settleEdited(work, next, ownLogs, by, now, { firstLogs, seenBefore: isNew && seenBefore && !isListeningOrChannel(w.medium) });
    // 編集で今期の再放送のクールを足したら、詳細の「今期の再放送を足す」と同じく扱う（済なら2周目から）
    const period = courPeriodOf(today);
    if (work && !hasCourIn(work, period, "rerun") && hasCourIn(next, period, "rerun")) next = addCurrentRerun(next, today, now, ownLogs);
    await onSave(next, firstLogs, { franchises: fr.created, people: pp.created });
    setSaving(false);
  };

  const statusChoices: WorkStatus[] = kind === "none" && !hasOngoingStatus(w.medium) ? ["done", "wish"] : ["active", "wish", "paused", "done"];
  // 新規でマンガの「読書中」を選んでいるときだけ、読む手段を題名の下へ出す。ほかの組み合わせは今の位置のまま
  const accessUp = isNew && w.medium === "manga" && w.status === "active";
  const showEpisodes = kind !== "episode" || episodesOpen || w.status === "active" || w.status === "paused";
  const removePerson = (n: string) => setPeople(people.filter((x) => x !== n));
  const draft = JSON.stringify({ w, progressText, totalText, latestText, firstNumberText, rangeRows, reservedRows, skipDraft, expectText, expectPrecision, volDateRows, seenBefore, doneDate, donePrecision, viewDate, viewPrecision, viewNote, viewRating, viewPlace, entryTitle, guests: recordPeople.pending, franchiseText, people, slotDay, slotTime, personDraft, liveDraft, coverPhotoId: newPhoto?.photo.id ?? null });
  if (initialDraft.current === null) initialDraft.current = draft;
  const tryCancel = () => typed.current && draft !== initialDraft.current ? setDiscardOpen(true) : onCancel();

  return (
    <>
    <Screen
      title={isNew ? "作品を登録" : "作品を編集"}
      onBack={tryCancel}
      onTextInput={() => { typed.current = true; }}
      footerSplit={!isNew && !!onDelete}
      footer={<>{!isNew && onDelete && <button type="button" className="secondary-btn danger-text" onClick={onDelete}>削除</button>}<button type="button" className="primary-btn" disabled={saving} onClick={() => void save()}>{saving ? "保存中…" : "保存"}</button></>}
    >
      {/* 作品：種類・タイトル・状態 */}
      <div className="form card compact">
        <div className="inline-row">
          <span className="field-label">種類</span>
          <span className="inline-value">{MEDIUM_LABEL[w.medium]}</span>
          <button type="button" className="text-btn" onClick={() => setMediumOpen(!mediumOpen)}>{mediumOpen ? "閉じる" : "変える"}</button>
        </div>
        {mediumOpen && (
          <div className="chips">
            {MEDIA.filter((m) => media.includes(m) || m === w.medium).map((m) => (
              <button key={m} type="button" className={`chip${w.medium === m ? " on" : ""}`} onClick={() => { changeMedium(m); setMediumOpen(false); }}>
                {MEDIUM_LABEL[m]}
              </button>
            ))}
          </div>
        )}
        <div className="title-row">
          {coverSrc && <img className="cover-thumb" src={coverSrc} alt="" />}
          <div className="grow form-stack">
            <label className="field">
              <span className="field-label">{w.medium === "channel" ? "チャンネル名" : "タイトル"}</span>
              <input maxLength={TEXT_MAX.name} className="text-input" value={w.title} onChange={(e) => set({ title: e.target.value })} placeholder={w.medium === "channel" ? "配信者名・チャンネル名など" : w.medium === "music" ? "曲名・アルバム名など" : w.medium === "magazine" ? "例：週刊少年ジャンプ" : "作品名"} />
            </label>
            {kind === "episode" && (
              <input maxLength={TEXT_MAX.short} className="text-input" value={w.partLabel} onChange={(e) => set({ partLabel: e.target.value })} placeholder="期・編（例：第2期）" aria-label="期・編" />
            )}
          </div>
        </div>
        {registered.length > 0 && (
          <div className="registered" role="status">
            <span className="field-label">登録済み</span>
            {registered.slice(0, 5).map((x) => (
              <button key={x.id} type="button" className="link-row" onClick={() => (typed.current && draft !== initialDraft.current ? setLeaveFor(x) : onOpenExisting?.(x))}>
                <span>{[x.title, subLabel(x)].filter(Boolean).join(" ")}（{workStatusWord(x, x.status)}）</span>
                <Icon name="chevron-right" size={18} />
              </button>
            ))}
            {registered.length > 5 && <span className="field-hint">ほか{registered.length - 5}件</span>}
          </div>
        )}
        {/* 新しく登録するとき：自分との関係を、題名のすぐ下に大きなボタンで選ぶ（v1.7.0）。マンガの読書中だけ、読む手段もすぐ下に出す */}
        {isNew && w.medium !== "channel" && (
          <div className="status-big" role="radiogroup" aria-label="自分との関係">
            {(["done", "active", "wish"] as const).filter((s) => statusChoices.includes(s)).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={w.status === s} className={`status-big-btn${w.status === s ? " on" : ""}`} onClick={() => set({ status: s })}>
                {workStatusWord(w, s)}
              </button>
            ))}
          </div>
        )}
        {accessUp && <AccessFields w={w} set={set} />}
        <div className="photo-row">
          <button type="button" className="secondary-btn small-btn" disabled={photoBusy} onClick={() => photoInput.current?.click()}>
            <Icon name="camera" size={16} /> {photoBusy ? "読み込み中…" : newPhoto || w.coverPhotoId ? "表紙の写真を変える" : "表紙の写真を撮る・選ぶ"}
          </button>
          {(newPhoto || w.coverPhotoId) && (
            <button type="button" className="text-btn" onClick={removePhoto}>写真を外す</button>
          )}
          <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => void onPhotoFile(e.target.files?.[0])} />
        </div>
        {(w.medium === "anime" || w.medium === "manga") && (
          <div className="field">
            {w.externalIds.anilist ? (
              <div className="picked">
                <span className="muted small">AniListとつながっています（表紙・話数・完結を自動で確かめます）</span>
                <button type="button" className="text-btn" onClick={() => setW({ ...w, externalIds: { ...w.externalIds, anilist: undefined }, coverUrl: null, infoCheckedAt: null })}>外す</button>
              </div>
            ) : (
              <button type="button" className="secondary-btn" disabled={!w.title.trim()} onClick={() => setSearching(!searching)}>
                <Icon name="search" size={18} /> {searching ? "キャンセル" : "AniListで表紙・話数を探す"}
              </button>
            )}
            {searching && <AnilistResults term={w.title} type={w.medium === "anime" ? "ANIME" : "MANGA"} onPick={applyPick} />}
          </div>
        )}
        {w.medium === "live" && <SegRow label="区分" value={w.eventKind} choices={EVENT_CHOICES} onChange={(v) => set({ eventKind: v })} />}
        {!isNew && w.medium !== "channel" && <SegRow label="状態" value={w.status} choices={statusChoices.map((s) => ({ value: s, label: workStatusWord(w, s) }))} onChange={(s) => set({ status: s })} />}
        {asksDoneDate(w) && <DateField label={doneDateLabel} value={doneDate} precision={donePrecision} today={today} allowDateUnknown onChange={(v, p) => { setDoneDate(v); setDonePrecision(p); }} />}
        {w.medium !== "channel" && <SegRow label="作品" value={w.workState} choices={workStateChoices(w.medium).map((v) => ({ value: v, label: workStateWord(w.medium, v) }))} onChange={(v) => set({ workState: v })} />}
        {(w.medium === "anime" || w.medium === "drama") && <CoursEditor cours={w.cours} today={today} onChange={(cours) => set({ cours })} />}
      </div>

      {/* 続き：数字は横に並べる */}
      {kind === "episode" && !showEpisodes && (
        <button type="button" className="link-row" onClick={() => setEpisodesOpen(true)}>
          <span>話数</span>
          <Icon name="chevron-down" size={18} />
        </button>
      )}
      {(kind === "volume" || (kind === "episode" && showEpisodes)) && (
        <div className="form card compact">
          <div className={kind === "episode" && scheduleOn ? "two-col" : "three-col"}>
            <label className="field">
              <span className="field-label">{kind === "episode" ? "見た話" : "読んだ巻"}</span>
              <input className="text-input" inputMode="numeric" value={progressText} onChange={(e) => setProgressText(e.target.value)} placeholder="0" />
            </label>
            {(kind === "volume" || !scheduleOn) && (
              <label className="field">
                <span className="field-label">{kind === "episode" ? "放送" : "既刊"}</span>
                <input ref={latestRef} className="text-input" inputMode="numeric" value={latestText} onChange={(e) => setLatestText(e.target.value)} placeholder="−" />
              </label>
            )}
            <label className="field">
              <span className="field-label">{kind === "episode" ? "全話数" : "全巻数"}</span>
              <input className="text-input" inputMode="numeric" value={totalText} onChange={(e) => setTotalText(e.target.value)} placeholder="−" />
            </label>
          </div>
          {kind === "episode" && (
            <label className="toggle-row">
                <span>毎週の放送日から、あと何話かを数える（入れると「現在」に並ぶ）</span>
              <input type="checkbox" checked={scheduleOn} onChange={(e) => toggleSchedule(e.target.checked)} />
            </label>
          )}
        </div>
      )}

      {/* 毎週の放送・発売 */}
      {(kind === "issue" || (kind === "episode" && scheduleOn && showEpisodes)) && w.schedule && (
        <div className="form card compact">
          <div className="two-col">
            <label className="field">
              <span className="field-label">{kind === "issue" ? "数え始める号の発売日" : "数え始める回の放送日"}</span>
              <DateInput value={w.schedule.firstDate} onChange={(e) => set({ schedule: { ...w.schedule!, firstDate: e.target.value } })} aria-label={kind === "issue" ? "数え始める号の発売日" : "数え始める回の放送日"} />
            </label>
            {kind === "episode" ? (
              <label className="field">
                <span className="field-label">その回は第何話</span>
                <input className="text-input" inputMode="numeric" value={firstNumberText} onChange={(e) => setFirstNumberText(e.target.value)} />
              </label>
            ) : (
              <label className="field">
                <span className="field-label">最後に読んだ号の発売日</span>
                <DateInput value={w.readThrough ?? ""} onChange={(e) => set({ readThrough: e.target.value || null })} aria-label="最後に読んだ号の発売日" />
              </label>
            )}
          </div>
          {isDateKey(w.schedule.firstDate) && <p className="field-hint">毎週{WEEKDAY_LABEL[weekdayOf(w.schedule.firstDate)]}曜日に1{kind === "issue" ? "冊" : "話"}ずつ増えます。</p>}
          <div className="field">
            <span className="field-label">{kind === "issue" ? "休みの週（合併号の翌週など）" : "休止した週"}</span>
            {w.schedule.skipDates.length > 0 && (
              <div className="chips">
                {[...w.schedule.skipDates].sort().map((d) => (
                  <button key={d} type="button" className="chip on" aria-label={`${formatDate(d, today)}の休みを外す`} onClick={() => set({ schedule: { ...w.schedule!, skipDates: w.schedule!.skipDates.filter((x) => x !== d) } })}>
                    {formatDateShort(d)} <Icon name="close" size={14} />
                  </button>
                ))}
              </div>
            )}
            <div className="inline-add">
              <DateInput value={skipDraft} onChange={(e) => setSkipDraft(e.target.value)} aria-label="休みの日" />
              <button
                type="button"
                className="secondary-btn add-btn skip-date-add"
                aria-label="休みの週を追加"
                disabled={!isDateKey(skipDraft)}
                onClick={() => {
                  if (!w.schedule!.skipDates.includes(skipDraft)) set({ schedule: { ...w.schedule!, skipDates: [...w.schedule!.skipDates, skipDraft] } });
                  setSkipDraft("");
                }}
              >
                <Icon name="plus" size={18} />
              </button>
            </div>
          </div>
        </div>
      )}
      {kind === "issue" && !w.schedule && (
        <div className="card">
          <button type="button" className="secondary-btn" onClick={() => toggleSchedule(true)}>
            発売曜日
          </button>
        </div>
      )}

      {/* ゲーム：ハード・どこまで */}
      {w.medium === "game" && (
        <div className="form card compact">
          <label className="field">
            <span className="field-label">ハード</span>
            <input maxLength={TEXT_MAX.name} className="text-input" list="platform-list" value={w.platform} onChange={(e) => set({ platform: e.target.value })} placeholder="Switch・スマホなど" />
            <datalist id="platform-list">
              {PLATFORMS.map((x) => <option key={x} value={x} />)}
            </datalist>
          </label>
          {(w.status === "done" || w.status === "paused") && <SegRow label="どこまで" value={w.clearLevel} choices={CLEAR_CHOICES} onChange={(v) => set({ clearLevel: v })} clearValue={null} />}
        </div>
      )}

      {/* 小説：巻・編（シリーズは親作品で） */}
      {w.medium === "novel" && (
        <div className="form card compact">
          <label className="field">
            <span className="field-label">巻・編</span>
            <input maxLength={TEXT_MAX.short} className="text-input" value={w.partLabel} onChange={(e) => set({ partLabel: e.target.value })} placeholder="例：上巻、第一集" />
          </label>
        </div>
      )}

      {/* 放送枠（アニメ・ドラマ。v0.20.0）。AniListとつながっていれば自動で入る */}
      {(w.medium === "anime" || w.medium === "drama") && (
        <div className="form card compact">
          <div className="two-col">
            <label className="field">
              <span className="field-label">放送の曜日</span>
              <select className="text-input" value={slotDay} onChange={(e) => setSlotDay(e.target.value)}>
                <option value="">なし</option>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <option key={d} value={String(d)}>{WEEKDAY_LABEL[d]}曜</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">放送の時刻</span>
              <input className="text-input" inputMode="numeric" value={slotTime} onChange={(e) => setSlotTime(e.target.value)} placeholder="例 25:30" />
            </label>
          </div>
          <p className="field-hint">深夜0時〜4時台は前の日の24〜28時として入れます（土曜の深夜1時半＝土曜 25:30）。{w.airSlot?.source === "anilist" ? "今はAniListから自動で入れた枠です。直すと、以後は自動で変えません。" : ""}</p>
        </div>
      )}

      {/* 購入：段階・形（種類ごと）・マンガは巻の範囲ごとの紙／Kindle・予約済の巻・版 */}
      {hasPurchase(w) && (
        <div className="form card compact">
          {w.owned && (
            <label className="toggle-row">
              <span className="toggle-text">
                新刊の購入
                <span className="field-hint">購入タブに未購入の巻を出します（続きの並びには影響しません）</span>
              </span>
              <input type="checkbox" checked={w.buying} onChange={(e) => set({ buying: e.target.checked })} />
            </label>
          )}
          <SegRow label="購入" value={w.purchase.stage} choices={STAGE_CHOICES} onChange={(st) => set({ purchase: { ...w.purchase, stage: st } })} />
          {w.purchase.stage !== "none" && w.medium === "manga" && (
            <>
              <SegRow label="形" value={w.purchase.format} choices={[{ value: "paper" as PurchaseFormat, label: "紙" }, { value: "digital" as PurchaseFormat, label: "電子" }]} onChange={(f) => set({ purchase: { ...w.purchase, format: f, store: f === "digital" ? w.purchase.store : null } })} clearValue={null} />
              {w.purchase.format === "digital" && (
                <StoreField value={w.purchase.store} candidates={storeChoices} onChange={(x) => set({ purchase: { ...w.purchase, store: x } })} />
              )}
            </>
          )}
          {w.purchase.stage !== "none" && w.medium !== "manga" && purchaseFormatChoices(w.medium).length > 0 && (
            <label className="field">
              <span className="field-label">形</span>
              <select className="text-input" value={w.purchase.format ?? ""} onChange={(e) => set({ purchase: { ...w.purchase, format: (e.target.value || null) as PurchaseFormat | null } })}>
                <option value="">未設定</option>
                {purchaseFormatChoices(w.medium).map((f) => <option key={f} value={f}>{PURCHASE_FORMAT_LABEL[f]}</option>)}
              </select>
            </label>
          )}
          {w.purchase.stage !== "none" && w.medium !== "manga" && (
            <YenField label={w.purchase.stage === "owned" ? "買った価格" : "予定の価格"} value={w.price} onChange={(v) => set({ price: v })} />
          )}
          {w.owned && <YenField label="1冊の目安" value={w.pricePerVolume} onChange={(v) => set({ pricePerVolume: v })} hint="未購入の巻の合計（約）に使います" />}
          {w.owned && <RangeRows label="所持の巻" rows={rangeRows} candidates={storeChoices} onChange={setRangeRows} />}
          {w.owned && <RangeRows label="予約の巻" rows={reservedRows} candidates={storeChoices} onChange={setReservedRows} />}
          {w.owned && <VolumeDateRows rows={volDateRows} today={today} onChange={setVolDateRows} />}
          {w.owned && w.purchase.stage === "owned" && (w.purchase.format === "paper" || rangeRows.some((r) => r.medium === "paper")) && (
            <SegRow label="置き場所" value={w.owned.place} choices={PLACES} onChange={(v) => set({ owned: { ...w.owned!, place: v } })} />
          )}
          {w.medium === "novel" && w.purchase.stage === "owned" && w.purchase.format !== "ebook" && w.purchase.format !== null && (
            <SegRow label="置き場所" value={w.shelfPlace} choices={PLACES} onChange={(v) => set({ shelfPlace: v })} />
          )}
          {w.medium !== "game" && (
            <label className="field">
              <span className="field-label">版</span>
              <input maxLength={TEXT_MAX.short} className="text-input" list="edition-list" value={w.edition} onChange={(e) => set({ edition: e.target.value })} placeholder="例：限定版・通常版" />
              <datalist id="edition-list">
                {EDITION_CANDIDATES.map((x) => <option key={x} value={x} />)}
              </datalist>
            </label>
          )}
          {accessChoices(w.medium) && !accessUp && <AccessFields w={w} set={set} />}
        </div>
      )}
      {!hasPurchase(w) && accessChoices(w.medium) && !accessUp && (
        <div className="form card compact">
          <AccessFields w={w} set={set} />
        </div>
      )}

      {/* 楽しみの日（発売日・公開日・開催日・放送開始日）。アニメ・ドラマで放送予定があるときは、放送予定の初回を使う */}
      {w.medium !== "channel" && w.medium !== "magazine" && (
        <div className="form card compact">
          {(w.medium === "anime" || w.medium === "drama") && scheduleOn ? (
            <p className="field-hint">{expectLabel(w.medium)}は、放送予定の「数え始める回の放送日」を使います。</p>
          ) : (
            <DateField label={w.medium === "manga" ? "楽しみの日（作品全体）" : expectLabel(w.medium)} value={expectText} precision={expectPrecision} today={today} allowUnknown allowFuture noneLabel="なし" onChange={(v, p) => { setExpectText(v); setExpectPrecision(p); }} />
          )}
          {w.medium === "manga" && <p className="field-hint">新刊の発売日は、購入の欄の「巻ごとの発売日」に入れます。</p>}
          {w.medium === "live" && <YenField label="価格（チケット代など）" value={w.price} onChange={(v) => set({ price: v })} />}
        </div>
      )}

      {/* 新規：2周目から登録する */}
      {isNew && !isListeningOrChannel(w.medium) && w.medium !== "live" && w.medium !== "magazine" && (
        <div className="form card compact">
          <label className="toggle-row">
            <span className="toggle-text">
              2周目から
              <span className="field-hint">1周目を「日付不明」で残して、2周目から始めます（進み具合は0から）</span>
            </span>
            <input type="checkbox" checked={seenBefore} onChange={(e) => setSeenBefore(e.target.checked)} />
          </label>
        </div>
      )}

      {/* 新規の単発もの：その場で見た記録（昔の作品は年だけ・不明でもよい） */}
      {isNew && kind === "none" && w.status === "done" && (
        <div className="form card compact">
          <div className={isListeningOrChannel(w.medium) ? undefined : "two-col"}>
            <DateField label={`${doneWord(w.medium)}日`} value={viewDate} precision={viewPrecision} today={today} allowDateUnknown onChange={(v, p) => { setViewDate(v); setViewPrecision(p); }} />
            {w.medium !== "movie" ? <PlaceField medium={w.medium} value={viewPlace} onChange={setViewPlace} /> : <span />}
          </div>
          <EntryTitle work={w} logs={data.logs} value={entryTitle} onChange={setEntryTitle} />
          {isListeningOrChannel(w.medium) && <RecordPeople field={recordPeople} people={data.people} />}
          {w.medium === "movie" && <PlaceField medium="movie" value={viewPlace} onChange={setViewPlace} />}
          <div className="inline-row">
            <span className="field-label">星</span>
            <Stars value={viewRating} onChange={setViewRating} />
          </div>
          <AutoGrowTextarea className="text-input note-input" rows={3} value={viewNote} onChange={(e) => setViewNote(e.target.value)} placeholder="感想（任意）" aria-label="感想" />
        </div>
      )}

      {/* つながり：親作品・人物（LIVEは映像・セットリストも） */}
      <div className="form card compact">
        <div className="two-col">
          <label className="field">
            <span className="field-label">親作品・シリーズ</span>
            <input maxLength={TEXT_MAX.name} className="text-input" list="franchise-list" value={franchiseText} onChange={(e) => setFranchiseText(e.target.value)} placeholder="シリーズ名" />
            <datalist id="franchise-list">
              {data.franchises.filter((f) => f.deletedAt === null).map((f) => <option key={f.id} value={f.title} />)}
            </datalist>
          </label>
          <div className="field">
            <span className="field-label">{workPeopleLabel(w)}</span>
            <div className="inline-add">
              <input
                maxLength={TEXT_MAX.name}
                className="text-input"
                list="person-list"
                value={personDraft}
                onChange={(e) => setPersonDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPerson(); } }}
                placeholder="名前"
                aria-label={`${workPeopleLabel(w)}の名前`}
              />
              <button type="button" className="secondary-btn add-btn" aria-label="追加" disabled={!personDraft.trim()} onClick={addPerson}>
                <Icon name="plus" size={18} />
              </button>
            </div>
            {isListeningOrChannel(w.medium) && <span className="field-hint">ここに登録した人物には、この作品の記録がすべて表示されます。</span>}
            <datalist id="person-list">
              {data.people.filter((p) => p.deletedAt === null).map((p) => <option key={p.id} value={p.name} />)}
            </datalist>
          </div>
        </div>
        {franchiseText.trim() && (
          <label className="toggle-row">
            <span className="toggle-text">
              原作
              <span className="field-hint">このシリーズの原作にあたる作品（小説・マンガなど）</span>
            </span>
            <input type="checkbox" checked={w.isOriginal} onChange={(e) => set({ isOriginal: e.target.checked })} />
          </label>
        )}
        {people.length > 0 && (
          <div className="chips">
            {people.map((n) => (
              <button key={n} type="button" className="chip on" aria-label={`${n}を外す`} onClick={() => removePerson(n)}>
                {n} <Icon name="close" size={14} />
              </button>
            ))}
          </div>
        )}
        {(isStageEvent(w) || w.medium === "video" || w.medium === "music") && (
          <>
            <AutoGrowTextarea className="text-input note-input" rows={3} value={w.setlist} onChange={(e) => set({ setlist: e.target.value })} placeholder={w.medium === "music" ? "収録曲（1曲ずつ改行）" : "セットリスト（1曲ずつ改行）"} aria-label={w.medium === "music" ? "収録曲" : "セットリスト"} />
          </>
        )}
        {w.medium === "video" && (
          <div className="field">
            <span className="field-label">関連LIVE（この円盤に入っている公演。複数可）</span>
            {w.relatedLiveIds.length > 0 && (
              <div className="chips">
                {w.relatedLiveIds.map((id) => {
                  const live = data.works.find((x) => x.id === id);
                  const name = live ? live.title + (live.partLabel ? ` ${live.partLabel}` : "") : "（消したイベント）";
                  return (
                    <button key={id} type="button" className="chip on" aria-label={`${name}を外す`} onClick={() => set({ relatedLiveIds: w.relatedLiveIds.filter((x) => x !== id) })}>
                      {name} <Icon name="close" size={14} />
                    </button>
                  );
                })}
              </div>
            )}
            <div className="inline-add">
              <select className="text-input" value={liveDraft} onChange={(e) => setLiveDraft(e.target.value)} aria-label="関連LIVEを選ぶ">
                <option value="">イベントから選ぶ</option>
                {liveChoices.filter((x) => !w.relatedLiveIds.includes(x.id)).map((x) => (
                  <option key={x.id} value={x.id}>{x.title}{x.partLabel ? ` ${x.partLabel}` : ""}</option>
                ))}
              </select>
              <button type="button" className="secondary-btn add-btn" aria-label="関連LIVEに追加" disabled={!liveDraft} onClick={() => { set({ relatedLiveIds: [...w.relatedLiveIds, liveDraft] }); setLiveDraft(""); }}>
                <Icon name="plus" size={18} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* そのほか */}
      <div className="form card compact">
        <div className="two-col">
          <label className="field">
            <span className="field-label">読み仮名</span>
            <input maxLength={TEXT_MAX.name} className="text-input" value={w.kana} onChange={(e) => set({ kana: e.target.value })} placeholder="並べ替えに使う" />
          </label>
          <label className="field">
            <span className="field-label">画像のURL</span>
            <input className="text-input" inputMode="url" value={w.coverUrl ?? ""} onChange={(e) => set({ coverUrl: e.target.value.trim() || null })} placeholder="https://…" />
          </label>
        </div>
        <AutoGrowTextarea maxLength={TEXT_MAX.memo} className="text-input note-input" rows={2} value={w.memo} onChange={(e) => set({ memo: e.target.value })} placeholder="メモ（任意）" aria-label="メモ" />
        {w.legacyNote && <p className="field-hint">移行したときのメモ：{w.legacyNote}</p>}
      </div>
      {error && <p ref={errorRef} className="field-error center" role="alert">{error}</p>}
    </Screen>
    {leaveFor && <ConfirmSheet title="入力を破棄" message={`入力した内容を破棄して、登録済みの「${leaveFor.title}」を開きますか？`} confirmLabel="開く" cancelLabel="キャンセル" danger onConfirm={() => onOpenExisting?.(leaveFor)} onClose={() => setLeaveFor(null)} />}
    {discardOpen && <ConfirmSheet title="入力を破棄" message="保存していない入力があります。破棄しますか？" confirmLabel="破棄" cancelLabel="キャンセル" danger onConfirm={onCancel} onClose={() => setDiscardOpen(false)} />}
    </>
  );
}
