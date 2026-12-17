import { useListState } from "./navigation";
// 購入画面（v0.17.0）：買う予定／予約済み／持ってる。マンガは巻を選んで「買った」「予約した」
import { ScrollChips } from "./ScrollChips";
import { useMemo, useState } from "react";
import { BottomSheet } from "./BottomSheet";
import { CoverImg } from "./CoverImg";
import { MEDIUM_LABEL, PURCHASE_STAGE_LABEL, expectLabel, mediumTag, purchaseFormatText } from "./constants";
import { subLabel } from "./courLogic";
import { formatFuzzy } from "./expectLogic";
import { InlineUnits, NoWrap } from "./InlineUnits";
import { SegRow, StoreField } from "./formParts";
import { visibleFilterMedia } from "./mediaPrefs";
import { defaultShape, purchaseList, purchaseOutlook, unboughtVolumes, volumeList, volumesText } from "./purchaseLogic";
import { SortControl, useSortPref } from "./SortControl";
import { ScrollHideBar } from "./ScrollHideBar";
import { authorKeyOf, effectivePref, releasedOf, sortItems } from "./sortLogic";
import type { SortScope } from "./sortLogic";
import type { OutlookEntry, OutlookGroup, PurchaseItem, PurchaseTab, Shape } from "./purchaseLogic";
import type { DataSet, Medium, RangeMedium, Work } from "./types";
import { MEDIA } from "./types";
import { parseRanges, rangesDetailText } from "./WorkEditor";

const TABS: { id: PurchaseTab; label: string }[] = [
  { id: "planned", label: PURCHASE_STAGE_LABEL.planned },
  { id: "reserved", label: PURCHASE_STAGE_LABEL.reserved },
  { id: "owned", label: PURCHASE_STAGE_LABEL.owned },
];

const EMPTY: Record<PurchaseTab, string> = {
  planned: "購入予定のものはありません。作品の編集で購入を「購入予定」にするか、マンガに「新刊の購入」の印を付けると、ここに並びます。",
  reserved: "予約しているものはありません。",
  owned: "持っているものはありません。",
};

export interface PurchaseHandlers {
  onOpen: (work: Work) => void;
  onEditVolumes: (work: Work) => void;
  /** マンガの巻を選ぶシートを開く */
  onPickVolumes: (work: Work, mode: "buy" | "reserve") => void;
  /** 単巻のものの段階を変える */
  onSetStage: (work: Work, stage: "reserved" | "owned") => void;
}

const yenText = (n: number) => `${n.toLocaleString("ja-JP")}円`;

function itemLine(item: PurchaseItem, tab: PurchaseTab): string {
  const w = item.work;
  if (w.medium === "manga") {
    // 1冊の目安があれば、巻の数に掛けた「約◯円」を添える（v1.5.0）
    const about = w.pricePerVolume !== null && item.volumes.length > 0 && tab !== "owned" ? `・約${yenText(w.pricePerVolume * item.volumes.length)}` : "";
    if (tab === "planned") {
      if (item.volumes.length === 0) return "既刊を入れると、未購入の巻が出ます";
      return `未購入 ${volumesText(item.volumes)}巻（${item.volumes.length}冊）${about}`;
    }
    if (tab === "reserved") return item.volumes.length > 0 ? `予約中：${volumesText(item.volumes)}巻${about}` : "予約（巻は未設定）";
    return w.owned?.ranges.length ? `${rangesDetailText(w.owned.ranges)}巻` : "所持（巻は未設定）";
  }
  return [purchaseFormatText(w.purchase.format, w.purchase.store), w.price !== null ? yenText(w.price) : ""].filter(Boolean).join("・");
}

const monthLabel = (month: string, today: string) => {
  const [y, m] = month.split("-").map(Number);
  return y === Number(today.slice(0, 4)) ? `${m}月` : `${y}年${m}月`;
};

/** 購入タブの「これからの目安」（v1.5.0）。買う予定と予約済みを合わせた、見るための数字 */
function OutlookCard({ works, today, onOpen, onEditVolumes }: { works: readonly Work[]; today: string; onOpen: (w: Work) => void; onEditVolumes: (w: Work) => void }) {
  const o = useMemo(() => purchaseOutlook(works, today), [works, today]);
  const [open, setOpen] = useState<string | null>(null);
  if (!o.hasTarget) return null;
  const toggle = (key: string) => setOpen((cur) => (cur === key ? null : key));
  const nothing = o.months.length === 0 && o.later.total === 0 && o.undated.total === 0 && o.mangaRest.total === 0;
  const entryText = (e: OutlookEntry) => (e.volumes.length > 0 ? `${volumesText(e.volumes)}巻（${e.volumes.length}冊）・約${yenText(e.amount)}` : yenText(e.amount));
  const Row = ({ id, label, group, about, count }: { id: string; label: string; group: OutlookGroup; about?: boolean; count?: string }) =>
    group.entries.length === 0 ? null : (
      <li className="outlook-item">
        <button type="button" className="outlook-row" aria-expanded={open === id} onClick={() => toggle(id)}>
          <span className="outlook-label">{label}</span>
          <span className="outlook-value">{count ? `${count}・` : ""}{about ? "約" : ""}{yenText(group.total)}</span>
        </button>
        {open === id && (
          <ul className="outlook-detail">
            {group.entries.map((e, i) => (
              <li key={`${e.work.id}-${i}`}>
                <button type="button" className="outlook-entry" onClick={() => onOpen(e.work)}>
                  <span className="outlook-entry-title">{e.work.title}</span>
                  <span className="outlook-entry-value"><InlineUnits text={entryText(e)} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  return (
    <section className="card outlook-card" aria-label="これからの目安">
      <p className="outlook-head">これからの目安</p>
      {nothing ? (
        <p className="muted small">価格や既刊を入れると、ここに目安が出ます</p>
      ) : (
        <ul className="outlook-list">
          {o.months.map((m) => <Row key={m.month} id={m.month} label={monthLabel(m.month, today)} group={m} />)}
          <Row id="later" label="それより先" group={o.later} />
          <Row id="undated" label="日付なし" group={o.undated} />
          {o.mangaRest.entries.length > 0 && <li className="outlook-sep" aria-hidden="true" />}
          <Row id="rest" label="マンガの残りの巻" group={o.mangaRest} about count={`${o.mangaRest.volumeCount}冊`} />
        </ul>
      )}
      {o.missing.length > 0 && (
        <div className="outlook-missing">
          <button type="button" className="outlook-row muted-row" aria-expanded={open === "missing"} onClick={() => toggle("missing")}>
            <span className="outlook-label">価格が入っていないもの</span>
            <span className="outlook-value">{o.missing.length}件</span>
          </button>
          {open === "missing" && (
            <ul className="outlook-detail">
              {o.missing.map((w) => (
                <li key={w.id}>
                  <button type="button" className="outlook-entry" onClick={() => onOpen(w)}>
                    <span className="outlook-entry-title">{w.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {o.missingVolumes.length > 0 && (
        <div className="outlook-missing">
          <button type="button" className="outlook-row muted-row" aria-expanded={open === "missing-volumes"} onClick={() => toggle("missing-volumes")}>
            <span className="outlook-label">既刊が未入力</span>
            <span className="outlook-value">{o.missingVolumes.length}件</span>
          </button>
          {open === "missing-volumes" && (
            <ul className="outlook-detail">
              {o.missingVolumes.map((w) => (
                <li key={w.id}>
                  <button type="button" className="outlook-entry" onClick={() => onEditVolumes(w)}>
                    <span className="outlook-entry-title">{w.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function PurchaseRow({ item, tab, today, handlers }: { item: PurchaseItem; tab: PurchaseTab; today: string; handlers: PurchaseHandlers }) {
  const w = item.work;
  const manga = w.medium === "manga";
  const line = itemLine(item, tab);
  return (
    <li className={`work-card purchase-card${item.overdue ? " overdue" : ""}`}>
      <CoverImg work={w} className="cover-thumb card-cover" fallback="icon" onClick={() => handlers.onOpen(w)} />
      <div className="work-body">
        <button type="button" className="work-main" onClick={() => handlers.onOpen(w)}>
          <span className="work-title">
            {w.title}
            {subLabel(w) && <span className="work-season"> {subLabel(w)}</span>}
          </span>
          <span className="work-sub">
            <span className="purchase-line"><InlineUnits text={[mediumTag(w), line].filter(Boolean).join("・")} /></span>
          </span>
          {item.date && (
            <span className={`work-sub${item.overdue ? " overdue-note" : " dim"}`}>
              {expectLabel(w.medium)} <NoWrap>{formatFuzzy(item.date, today)}</NoWrap>
              {item.overdue && "（過ぎています。届いたら「届いた」に）"}
            </span>
          )}
        </button>
      </div>
      {/* 操作は行の右に縦に（v0.21.0）。主な操作（買った・届いた）を上に、予約したは文字だけのボタン */}
      {tab !== "owned" && (
        <div className="purchase-actions">
          <button type="button" className="step-btn" onClick={() => (manga ? handlers.onPickVolumes(w, "buy") : handlers.onSetStage(w, "owned"))}>
            {tab === "reserved" ? "受け取り" : "買った"}
          </button>
          {tab === "planned" && (
            <button type="button" className="text-btn" onClick={() => (manga ? handlers.onPickVolumes(w, "reserve") : handlers.onSetStage(w, "reserved"))}>
              予約した
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function PurchaseView({ data, today, handlers, enabledMedia }: { data: DataSet; today: string; handlers: PurchaseHandlers; enabledMedia: Medium[] | null }) {
  const [tab, setTab] = useState<PurchaseTab>("planned");
  const [medium, setMedium] = useListState<Medium | null>("PurchaseView.PurchaseView.medium", null);
  // 並び順（v0.19.0）：タブごとに記憶。「発売日を過ぎても予約済み」の枠は崩さず、枠の中だけ並べ替える
  const sortScope: SortScope = tab === "planned" ? "purchase-planned" : tab === "reserved" ? "purchase-reserved" : "purchase-owned";
  const [storedSortPref, setSortPref] = useSortPref(sortScope);
  const list = useMemo(() => purchaseList(data.works, tab, today), [data.works, tab, today]);
  const media = visibleFilterMedia(MEDIA.filter((m) => list.some((i) => i.work.medium === m)), enabledMedia);
  const selected = medium !== null && media.includes(medium) ? medium : null;
  // 作者・完結/発売日は、小説・マンガ・映像作品に絞ったときだけ（v1.0.0）
  const listMedia = MEDIA.filter((m) => list.some((i) => i.work.medium === m));
  const sortMedium = selected ?? (listMedia.length === 1 ? listMedia[0] : null);
  const sortPref = effectivePref(sortScope, storedSortPref, sortMedium);
  const peopleById = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data.people]);
  const all = useMemo(
    () => sortItems(list, sortPref, { work: (i) => i.work, expect: (i) => i.date, author: (i) => authorKeyOf(i.work, peopleById), released: (i) => releasedOf(i.work) }),
    [list, sortPref, peopleById],
  );
  const shown = all.filter((i) => selected === null || i.work.medium === selected);
  const overdue = shown.filter((i) => i.overdue);
  const rest = shown.filter((i) => !i.overdue);
  return (
    <>
      <ScrollHideBar>
      <div className="segmented" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={`seg${t.id === tab ? " on" : ""}`} onClick={() => { setTab(t.id); setMedium(null); }}>
            {t.label}
          </button>
        ))}
      </div>
      {media.length >= 2 && (
        <ScrollChips>
          <button type="button" className={`chip${selected === null ? " on" : ""}`} onClick={() => setMedium(null)}>すべて</button>
          {media.map((m) => (
            <button key={m} type="button" className={`chip${selected === m ? " on" : ""}`} onClick={() => setMedium(m)}>{MEDIUM_LABEL[m]}</button>
          ))}
        </ScrollChips>
      )}
      </ScrollHideBar>
      {tab !== "owned" && <OutlookCard works={data.works} today={today} onOpen={handlers.onOpen} onEditVolumes={handlers.onEditVolumes} />}
      {shown.length === 0 ? (
        <div className="empty"><p>{EMPTY[tab]}</p></div>
      ) : (
        <>
          <div className="records-tools">
            <p className="muted small count-line">{shown.length}件</p>
            <SortControl scope={sortScope} value={sortPref} onChange={setSortPref} medium={sortMedium} />
          </div>
          {overdue.length > 0 && (
            <section className="card list-card overdue-card">
              <p className="pad small overdue-head">発売日を過ぎた予約（{overdue.length}件）</p>
              <ul className="work-list">
                {overdue.map((i) => <PurchaseRow key={i.work.id} item={i} tab={tab} today={today} handlers={handlers} />)}
              </ul>
            </section>
          )}
          {rest.length > 0 && (
            <section className="card list-card">
              <ul className="work-list">
                {rest.map((i) => <PurchaseRow key={i.work.id} item={i} tab={tab} today={today} handlers={handlers} />)}
              </ul>
            </section>
          )}
        </>
      )}
      <div className="fab-space" />
    </>
  );
}

/** 形の選択（紙／電子 → 電子は名前を自由に入れる。候補は前に入れた名前だけ） */
export function ShapeFields({ shape, candidates, onChange }: { shape: Shape; candidates: readonly string[]; onChange: (s: Shape) => void }) {
  return (
    <>
      <SegRow label="形" value={shape.medium} choices={[{ value: "paper" as RangeMedium, label: "紙" }, { value: "digital" as RangeMedium, label: "電子" }]} onChange={(m) => onChange({ medium: m, store: m === "digital" ? shape.store : null })} clearValue={null} />
      {shape.medium === "digital" && (
        <StoreField value={shape.store} candidates={candidates} onChange={(x) => onChange({ ...shape, store: x })} />
      )}
    </>
  );
}

/**
 * マンガの巻を選んで「買った」「予約した」。
 * 買った：未購入の巻と予約中の巻から選ぶ（予約中の巻は予約から外れて持っている巻へ）。予約した：未購入の巻から選ぶ。
 * 持っている巻は出さないので、同じ巻を2回買えない。候補に無い巻は番号で入れられる
 */
export function VolumePickSheet({ work, mode, storeCandidates, onClose, onConfirm }: { work: Work; mode: "buy" | "reserve"; storeCandidates: readonly string[]; onClose: () => void; onConfirm: (nums: number[], shape: Shape) => void }) {
  const unbought = unboughtVolumes(work);
  const reserved = volumeList(work.owned?.reserved);
  const owned = new Set(volumeList(work.owned?.ranges));
  const reservedSet = new Set(reserved);
  const candidates = (mode === "buy" ? Array.from(new Set([...reserved, ...unbought])) : unbought).sort((a, b) => a - b);
  // 最初に選んでおく巻：買った＝予約中の巻があればそれ、無ければ次の1冊。予約した＝次の1冊
  const [picked, setPicked] = useState<Set<number>>(() => new Set(mode === "buy" && reserved.length > 0 ? reserved : candidates.slice(0, 1)));
  const [extra, setExtra] = useState("");
  const [shape, setShape] = useState<Shape>(() => defaultShape(work));
  const [error, setError] = useState("");
  const toggle = (n: number) => setPicked((cur) => {
    const next = new Set(cur);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    return next;
  });
  const confirm = () => {
    const nums = new Set(picked);
    if (extra.trim()) {
      const parsed = parseRanges(extra.normalize("NFKC"));
      if (!parsed) return setError("巻の番号は「12」「14-15」のように入れてください");
      for (const r of parsed) for (let n = r.from; n <= r.to && n - r.from < 5000; n += 1) nums.add(n);
    }
    const list = Array.from(nums).sort((a, b) => a - b);
    if (list.length === 0) return setError(mode === "buy" ? "買った巻を選んでください" : "予約した巻を選んでください");
    const dupOwned = list.filter((n) => owned.has(n));
    if (dupOwned.length > 0) return setError(`${volumesText(dupOwned)}巻はもう持っています`);
    if (mode === "reserve") {
      const dupRes = list.filter((n) => reservedSet.has(n));
      if (dupRes.length > 0) return setError(`${volumesText(dupRes)}巻はもう予約しています`);
    }
    onConfirm(list, shape);
  };
  return (
    <BottomSheet title={`${work.title}：${mode === "buy" ? "買った巻" : "予約した巻"}`} onClose={onClose}>
      <div className="form compact">
        {candidates.length > 0 ? (
          <div className="field">
            <span className="field-label">{mode === "buy" ? "未購入の巻・予約中の巻" : "未購入の巻"}</span>
            <div className="chips vol-chips">
              {candidates.map((n) => (
                <button key={n} type="button" className={`chip${picked.has(n) ? " on" : ""}`} aria-pressed={picked.has(n)} onClick={() => toggle(n)}>
                  {n}巻{reservedSet.has(n) ? "（予約中）" : ""}
                </button>
              ))}
            </div>
            {candidates.length > 1 && (
              <div className="vol-quick">
                <button type="button" className="text-btn" onClick={() => setPicked(new Set(candidates))}>すべて選ぶ</button>
                <button type="button" className="text-btn" onClick={() => setPicked(new Set())}>選択解除</button>
              </div>
            )}
          </div>
        ) : (
          <p className="muted small">候補の巻がありません（既刊が分からないか、全部持っています）。下に巻の番号を入れてください。</p>
        )}
        <label className="field">
          <span className="field-label">そのほかの巻（番号で）</span>
          <input className="text-input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="例：12, 14-15" />
        </label>
        <ShapeFields shape={shape} candidates={storeCandidates} onChange={setShape} />
        {error && <p className="field-error">{error}</p>}
        <div className="sheet-extra"><button type="button" className="text-btn" onClick={onClose}>キャンセル</button></div>
        <div className="sheet-actions save-only">
          <button type="button" className="primary-btn" onClick={confirm}>{mode === "buy" ? "購入" : "予約"}</button>
        </div>
      </div>
    </BottomSheet>
  );
}
