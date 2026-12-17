import { useListState } from "./navigation";
import { showsCompletionRow } from "./viewLogic";
import { useMemo, useState } from "react";
import { currentCourList, currentCourName, latestViaMap, subLabel, viaPlaceText } from "./courLogic";
import { CoverImg } from "./CoverImg";
import { MEDIUM_LABEL, doneWord, mediumTag, workStatusWord } from "./constants";
import { formatDate, formatDateShort, formatLogDate, isoToDateKey } from "./dateUtils";
import { Icon } from "./Icon";
import { Screen, Stars } from "./Screen";
import { summarize, weekLine } from "./summaryLogic";
import type { DataSet, Log, Medium, Work } from "./types";
import { MEDIA } from "./types";
import { WorkCard } from "./WorkCard";
import { visibleFilterMedia, visibleMedia } from "./mediaPrefs";
import { MediumChips } from "./SummaryView";
import { continueGroup, hasNext, homeTsundoku, continueChipWorks, isLoanManga, isTsundoku, isWeeklyManga, ownedGapSummary, unconsumedCount } from "./progressLogic";
import { upcomingByMedium } from "./expectLogic";
import type { UpcomingItem } from "./expectLogic";
import { countdownText, formatFuzzy, workExpect } from "./expectLogic";
import { SortControl, useSortPref } from "./SortControl";
import { ScrollHideBar } from "./ScrollHideBar";
import { ChoiceSheet } from "./BottomSheet";
import { NoWrap } from "./InlineUnits";
import { RATING_FILTERS, RATING_FILTER_LABEL, RECORD_ORDERS, RECORD_ORDER_LABEL, defaultSortPref, recordOrderOf, recordOrderPref, effectivePref, lastLoggedMap, matchRatingFilter, sortByRating, sortItems, sortWorks } from "./sortLogic";
import type { RatingFilter, RecordOrder } from "./sortLogic";
import { matchesRecordYear, recordYears } from "./searchLogic";

interface CardHandlers {
  today: string;
  onFinish: (work: Work) => void;
  onOpen: (work: Work) => void;
  onStep: (work: Work) => void;
  onStepWithDate: (work: Work) => void;
}

/** 記録タブ・ホームの下段に出す1件（見た記録、または記録へ移った作品） */
export interface RecordItem {
  key: string;
  date: string;
  work: Work;
  log: Log | null;
}

export function buildRecordItems(data: DataSet): RecordItem[] {
  const works = new Map(data.works.filter((w) => w.deletedAt === null).map((w) => [w.id, w]));
  const items: RecordItem[] = [];
  for (const l of data.logs) {
    if (l.deletedAt !== null || l.kind !== "view") continue;
    const w = works.get(l.workId);
    if (w) items.push({ key: `log-${l.id}`, date: l.date, work: w, log: l });
  }
  const withView = new Set(items.map((i) => i.work.id));
  for (const w of works.values()) {
    // 映画・小説のように見た記録があるものは記録の方で出す。続きもの（アニメ・マンガ）は完了した日で1件
    if (showsCompletionRow(w) && w.completedAt && !withView.has(w.id)) items.push({ key: `done-${w.id}`, date: w.completedPrecision ? w.completedAt.slice(0, 10) : isoToDateKey(w.completedAt), work: w, log: null });
  }
  return items.sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key));
}

function Empty({ text, onAdd }: { text: string; onAdd?: () => void }) {
  return (
    <div className="empty">
      <p>{text}</p>
      {onAdd && (
        <button type="button" className="secondary-btn" onClick={onAdd}>
          <Icon name="plus" size={18} /> 作品を登録する
        </button>
      )}
    </div>
  );
}

function RecordRow({ item, onOpen }: { item: RecordItem; onOpen: (item: RecordItem) => void }) {
  const { work, log } = item;
  return (
    <li>
      <button type="button" className="list-row" onClick={() => onOpen(item)}>
        <CoverImg work={work} className="cover-thumb record-cover" fallback="icon" />
        <span className="list-main">
          <span className="list-name">
            {work.title}
            {subLabel(work) && <span className="work-season"> {subLabel(work)}</span>}
          </span>
          <span className="list-sub">
            <span className="medium-tag">{mediumTag(work)}</span>
            {log ? [log.entryTitle, viaPlaceText(log), log.position ? `${log.position}巻` : ""].filter(Boolean).join("　") || doneWord(work.medium) : workStatusWord(work, "done")}
          </span>
          {log?.note && <span className="list-sub wrap note-excerpt">{log.note}</span>}
        </span>
        <span className="record-side">
          <span className="list-sub">{formatLogDate(item.date, item.log ? item.log.datePrecision : item.work.completedPrecision, undefined, true)}</span>
          {log?.rating ? <Stars value={log.rating} /> : null}
        </span>
      </button>
    </li>
  );
}

/** 楽しみの予定の1行（例：マンガ　12巻　発売 12月20日（土）） */
function UpcomingRow({ item, today, onOpen }: { item: UpcomingItem; today: string; onOpen: (work: Work) => void }) {
  const { work } = item;
  return (
    <li>
      <button type="button" className="list-row" onClick={() => onOpen(work)}>
        <CoverImg work={work} className="cover-thumb record-cover" fallback="icon" />
        <span className="list-main">
          <span className="list-name">
            {work.title}
            {item.volume !== null && <span className="work-season nw"> {item.volume}巻</span>}
          </span>
          <span className="list-sub">
            <span className="medium-tag">{mediumTag(work)}</span>
            {item.label} <NoWrap>{formatFuzzy(item.date, today)}</NoWrap>
          </span>
        </span>
        <span className="badge countdown">{countdownText(item.date, today)}</span>
      </button>
    </li>
  );
}

export function HomeView({ data, handlers, onAdd, onGoContinue, onGoCour, onGoRecords, onOpenRecord, enabledMedia, onToggleMedium }: { onGoCour: () => void; enabledMedia: Medium[] | null; onToggleMedium: (medium: Medium) => void; data: DataSet; handlers: CardHandlers; onAdd: () => void; onGoContinue: () => void; onGoRecords: () => void; onOpenRecord: (item: RecordItem) => void }) {
  const covers = useMemo(
    () => data.works.filter((w) => w.deletedAt === null).sort((a, b) => b.touchedAt.localeCompare(a.touchedAt)).slice(0, 12),
    [data.works],
  );
  const viaMap = useMemo(() => latestViaMap(data.logs), [data.logs]);
  // 今期のアニメ：最初から開いておく。未視聴が無い（追いついた）作品だけたたむ
  // 今期のアニメ：放送枠の順（月曜から。v0.20.0）
  const cour = useMemo(() => sortItems(currentCourList(data.works, data.logs, handlers.today).active, defaultSortPref("cour"), { work: (c) => c.work }), [data.works, data.logs, handlers.today]);
  const courMain = cour.filter((c) => unconsumedCount(c.work, handlers.today) !== 0);
  const courIds = useMemo(() => new Set(cour.map((c) => c.work.id)), [cour]);
  const upcoming = useMemo(() => upcomingByMedium(data.works, handlers.today), [data.works, handlers.today]);
  // ホームに出す積読：詳細画面で選んだ1冊。選んでいなければ積読の小説から日替わりで1冊（v0.22.0）
  const pickInfo = useMemo(() => homeTsundoku(data.works, handlers.today), [data.works, handlers.today]);
  const pick = pickInfo ? data.works.find((w) => w.id === pickInfo.id) ?? null : null;
  const waiting = useMemo(
    () => data.works
      .filter((w) => w.deletedAt === null && !courIds.has(w.id) && continueGroup(w, { today: handlers.today, latestVia: viaMap.get(w.id) ?? null }) === "current" && !isWeeklyManga(w) && hasNext(w, handlers.today))
      .sort((a, b) => (unconsumedCount(b, handlers.today) ?? 0) - (unconsumedCount(a, handlers.today) ?? 0) || b.touchedAt.localeCompare(a.touchedAt))
      .slice(0, 5),
    [data.works, handlers.today, viaMap, courIds],
  );
  const records = useMemo(() => buildRecordItems(data).slice(0, 5), [data]);
  // 今週の1行（v1.4.0。v0.21.0で集計タブへ移していたものを、1行の形でホームへ戻した）。数え方は集計の「週」と同じ（月曜始まり）
  const week = useMemo(() => weekLine(summarize(data, "week", handlers.today), (m) => MEDIUM_LABEL[m]), [data, handlers.today]);
  if (data.works.filter((w) => w.deletedAt === null).length === 0) {
    return (
      <section className="card welcome-card" aria-label="はじめに">
        <h2>はじめに</h2>
        <p className="muted">作品の「どこまで見たか」と「いつ見たか・感想」をためていく棚です。</p>
        <ol className="welcome-steps">
          <li>
            <p className="welcome-step"><span className="welcome-no" aria-hidden="true">①</span>使う種類を選ぶ</p>
            <div className="chips welcome-media">
              {MEDIA.map((m) => {
                const on = visibleMedia(enabledMedia).includes(m);
                return (
                  <button key={m} type="button" className={`chip mini${on ? " on" : ""}`} aria-pressed={on} onClick={() => onToggleMedium(m)}>
                    {MEDIUM_LABEL[m]}
                  </button>
                );
              })}
            </div>
            <p className="muted small">外した種類は、登録するときと種類で絞り込むときの候補に出なくなります。あとから設定の「使う種類」で変えられます。</p>
          </li>
          <li>
            <p className="welcome-step"><span className="welcome-no" aria-hidden="true">②</span>右下の＋から、作品を登録する</p>
          </li>
          <li>
            <p className="welcome-step"><span className="welcome-no" aria-hidden="true">③</span>「続き」で次の話や巻を記録し、「記録」で感想を読み返す</p>
          </li>
        </ol>
        <p className="muted small">データはこの端末の中だけに保存されます。設定からバックアップを保存できます。</p>
        <Empty text="" onAdd={onAdd} />
      </section>
    );
  }
  return (
    <>
      <section className="home-shelf" aria-label="最近の更新">
        <div className="cover-strip">
          {covers.map((work) => (
            <button key={work.id} type="button" className="shelf-cover" onClick={() => handlers.onOpen(work)} aria-label={work.title}>
              <CoverImg work={work} className="shelf-cover-image" />
              {ownedGapSummary(work).count > 0 && <span className="cover-gap-badge">抜け {ownedGapSummary(work).count}巻</span>}
            </button>
          ))}
        </div>
      </section>
      {week && (
        <p className="home-week">
          <span className="home-week-label">今週</span>
          <span>{week}</span>
        </p>
      )}
      {/* 進行中（v0.21.0）：今期のアニメで見るものがある作品（放送枠の順）→ ほかの続きで溜まっているもの。
          追いついた今期のアニメは今期の一覧と続きタブで見る */}
      <section className="card list-card">
        <button type="button" className="list-head link-head" onClick={onGoContinue}>
          <h2>進行中</h2>
          <Icon name="chevron-right" size={18} />
        </button>
        {courMain.length === 0 && waiting.length === 0 ? (
          <p className="muted pad">いま見る・読む続きはありません。</p>
        ) : (
          <ul className="work-list">
            {courMain.map((c) => <WorkCard key={c.work.id} work={c.work} rerun={c.rerun} {...handlers} />)}
            {waiting.map((w) => <WorkCard key={w.id} work={w} {...handlers} />)}
          </ul>
        )}
        {cour.length > 0 && (
          <button type="button" className="list-foot-link" onClick={onGoCour}>
            今期のアニメ（{currentCourName(handlers.today)}）{cour.length}作品をすべて見る
            <Icon name="chevron-right" size={16} />
          </button>
        )}
      </section>
      {(upcoming.length > 0 || pick) && (
        <section className="card list-card">
          <div className="list-head">
            <h2>楽しみの予定</h2>
          </div>
          <ul className="list">
            {upcoming.map((u) => <UpcomingRow key={`${u.work.id}-${u.volume ?? ""}`} item={u} today={handlers.today} onOpen={handlers.onOpen} />)}
            {pick && (
              <li>
                <button type="button" className="list-row" onClick={() => handlers.onOpen(pick)}>
                  <CoverImg work={pick} className="cover-thumb record-cover" fallback="icon" />
                  <span className="list-main">
                    <span className="list-name">{pick.title}</span>
                    <span className="list-sub"><span className="medium-tag">{mediumTag(pick)}</span>{pickInfo?.random ? "今日の1冊" : "積み"}</span>
                  </span>
                </button>
              </li>
            )}
          </ul>
        </section>
      )}
      <section className="card list-card">
        <button type="button" className="list-head link-head" onClick={onGoRecords}>
          <h2>直近の記録</h2>
          <Icon name="chevron-right" size={18} />
        </button>
        {records.length === 0 ? (
          <p className="muted pad">見た・読んだ記録はまだありません。</p>
        ) : (
          <ul className="list">
            {records.map((r) => (
              <RecordRow key={r.key} item={r} onOpen={onOpenRecord} />
            ))}
          </ul>
        )}
      </section>
      <div className="fab-space" />
    </>
  );
}

type ContinueTab = "current" | "partway" | "planned";
/** 続きタブの区分（v0.17.0：追っている→現在、これから→予定。中断は途中の一番下にたたむ） */
const CONTINUE_TABS: { id: ContinueTab; label: string }[] = [
  { id: "current", label: "現在" },
  { id: "partway", label: "途中" },
  { id: "planned", label: "予定" },
];
const EMPTY_TEXT: Record<ContinueTab, string> = {
  current: "現在の作品はありません。今期のクール（本放送・再放送）が付いたアニメ・ドラマ、雑誌、読書中で完結していないマンガ、プレイ中のゲームがここに並びます。",
  partway: "途中の作品はありません。完結した作品の続き、借り読みのマンガ、読書中の小説、再放送が終わった作品などがここに並びます。",
  planned: "予定の作品はありません。",
};

export function ContinueView({ data, handlers, onAdd, enabledMedia }: { data: DataSet; handlers: CardHandlers; onAdd: () => void; enabledMedia: Medium[] | null }) {
  const [tab, setTab] = useListState<ContinueTab>("TabViews.ContinueView.tab", "current");
  const [medium, setMedium] = useListState<Medium | null>("TabViews.ContinueView.medium", null);
  const [loanOnly, setLoanOnly] = useListState("TabViews.ContinueView.loanOnly", false);
  const [serialOnly, setSerialOnly] = useListState("TabViews.ContinueView.serialOnly", false);
  const [serialOpen, setSerialOpen] = useListState("TabViews.ContinueView.serialOpen", false);
  const [caughtUpOpen, setCaughtUpOpen] = useListState("TabViews.ContinueView.caughtUpOpen", false);
  const [stoppedOpen, setStoppedOpen] = useListState("TabViews.ContinueView.stoppedOpen", false);
  const live = data.works.filter((w) => w.deletedAt === null);
  const viaMap = useMemo(() => latestViaMap(data.logs), [data.logs]);
  const inTab = live.filter((w) => continueGroup(w, { today: handlers.today, latestVia: viaMap.get(w.id) ?? null }) === tab);
  // 現在では、読む手段が連載のマンガを「マンガ」の札に入れない。連載のマンガがあるときだけ「連載」の札を出す（v1.7.0）
  const { serial: serialInTab, forMedia: forChips } = continueChipWorks(inTab, tab);
  const availableMedia = MEDIA.filter((m) => forChips.some((w) => w.medium === m));
  const media = visibleFilterMedia(availableMedia, enabledMedia);
  const selectedMedium = medium !== null && media.includes(medium) ? medium : null;
  const serialActive = serialInTab.length > 0 && serialOnly;
  // 読む手段が借り読みのものだけに絞る（借り読みのマンガが1つでもあるときだけ出す）
  const hasLoan = inTab.some(isLoanManga);
  const base = serialActive ? serialInTab : selectedMedium === null ? inTab : forChips.filter((w) => w.medium === selectedMedium);
  const shown = base.filter((w) => !loanOnly || !hasLoan || isLoanManga(w));
  // 並び順（v0.19.0）：タブごとに記憶。枠（追いついている・やめたもの・積読を先に）は崩さず、枠の中だけ並べ替える
  const sortScope = tab === "current" ? "continue-current" : tab === "partway" ? "continue-partway" : "continue-planned";
  const [storedSortPref, setSortPref] = useSortPref(sortScope);
  // 種類で絞っていなくても、一覧が1種類だけならその種類として扱う（作者・完結/発売日を出すか）
  const sortMedium = selectedMedium ?? (availableMedia.length === 1 ? availableMedia[0] : null);
  const sortPref = effectivePref(sortScope, storedSortPref, sortMedium);
  const lastLogged = useMemo(() => lastLoggedMap(data.logs), [data.logs]);
  const peopleById = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data.people]);
  const sorted = sortWorks(shown, sortPref, { lastLogged, expectOf: workExpect, peopleById });
  let main: Work[];
  let caughtUp: Work[] = [];
  let stopped: Work[] = [];
  let serial: Work[] = [];
  if (tab === "current") {
    // 見る・読むものがある（未消化がある）ものを上に。最新まで読んだものはたたむ
    // 連載のマンガは巻を数えないので、「連載」のたたみにまとめる（v1.7.0）
    serial = sorted.filter(isWeeklyManga);
    const rest = sorted.filter((w) => !isWeeklyManga(w));
    main = rest.filter((w) => hasNext(w, handlers.today));
    caughtUp = rest.filter((w) => !hasNext(w, handlers.today));
  } else if (tab === "partway") {
    // 既定は題名（読み仮名）順（漫画喫茶で探しやすいよう）。中断は一番下に「中断」としてたたむ
    main = sorted.filter((w) => w.status !== "paused");
    stopped = sorted.filter((w) => w.status === "paused");
  } else {
    // 積読（予定＋所持）を先に
    main = [...sorted.filter(isTsundoku), ...sorted.filter((w) => !isTsundoku(w))];
  }
  const total = main.length + serial.length + caughtUp.length + stopped.length;
  const serialShown = serialActive || serialOpen;
  return (
    <>
      <ScrollHideBar>
      <div className="segmented" role="tablist">
        {CONTINUE_TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={`seg${t.id === tab ? " on" : ""}`} onClick={() => { setTab(t.id); setMedium(null); setSerialOnly(false); }}>
            {t.label}
          </button>
        ))}
      </div>
      <MediumChips
        media={media}
        value={selectedMedium}
        onChange={(m) => { setMedium(m); setSerialOnly(false); }}
        extra={serialInTab.length > 0 ? { label: "連載", on: serialActive, onToggle: () => { if (!serialActive) setSerialOpen(true); setSerialOnly(!serialActive); } } : undefined}
      />
      {hasLoan && (
        <div className="chips">
          <button type="button" className={`chip${loanOnly ? " on" : ""}`} aria-pressed={loanOnly} onClick={() => setLoanOnly(!loanOnly)}>
            借り読み
          </button>
        </div>
      )}
      </ScrollHideBar>
      {total === 0 ? (
        <Empty text={EMPTY_TEXT[tab]} onAdd={onAdd} />
      ) : (
        <>
          <div className="records-tools">
            <p className="muted small count-line">{total}作品</p>
            <SortControl scope={sortScope} value={sortPref} onChange={setSortPref} medium={sortMedium} />
          </div>
          {main.length > 0 && (
            <section className="card list-card">
              <ul className="work-list">
                {main.map((w) => (
                  <WorkCard key={w.id} work={w} {...handlers} />
                ))}
              </ul>
            </section>
          )}
          {main.length === 0 && tab === "current" && !serialActive && <p className="muted small center">いま見る・読むものはありません。</p>}
          {serial.length > 0 && (
            <section className="card list-card">
              <button type="button" className="list-head link-head" aria-expanded={serialShown} onClick={() => { if (serialActive) setSerialOnly(false); setSerialOpen(!serialShown); }}>
                <h2>連載（{serial.length}作品）</h2>
                <Icon name={serialShown ? "chevron-up" : "chevron-down"} size={18} />
              </button>
              {serialShown && (
                <ul className="work-list">
                  {serial.map((w) => (
                    <WorkCard key={w.id} work={w} {...handlers} />
                  ))}
                </ul>
              )}
            </section>
          )}
          {caughtUp.length > 0 && (
            <section className="card list-card">
              <button type="button" className="list-head link-head" aria-expanded={caughtUpOpen} onClick={() => setCaughtUpOpen(!caughtUpOpen)}>
                <h2>最新まで（{caughtUp.length}作品）</h2>
                <Icon name={caughtUpOpen ? "chevron-up" : "chevron-down"} size={18} />
              </button>
              {caughtUpOpen && (
                <ul className="work-list">
                  {caughtUp.map((w) => (
                    <WorkCard key={w.id} work={w} {...handlers} />
                  ))}
                </ul>
              )}
            </section>
          )}
          {stopped.length > 0 && (
            <section className="card list-card">
              <button type="button" className="list-head link-head" aria-expanded={stoppedOpen} onClick={() => setStoppedOpen(!stoppedOpen)}>
                <h2>中断（{stopped.length}作品）</h2>
                <Icon name={stoppedOpen ? "chevron-up" : "chevron-down"} size={18} />
              </button>
              {stoppedOpen && (
                <ul className="work-list">
                  {stopped.map((w) => (
                    <WorkCard key={w.id} work={w} {...handlers} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      <div className="fab-space" />
    </>
  );
}

export function RecordsView({ data, onOpen, enabledMedia, onPeople }: { onPeople: () => void; data: DataSet; onOpen: (item: RecordItem) => void; enabledMedia: Medium[] | null }) {
  const [mode, setMode] = useListState<"list" | "grid">("TabViews.RecordsView.mode", "list");
  const [medium, setMedium] = useListState<Medium | null>("TabViews.RecordsView.medium", null);
  const [year, setYear] = useListState<string | null>("TabViews.RecordsView.year", null);
  const [yearOpen, setYearOpen] = useState(false);
  const [rating, setRating] = useListState<RatingFilter>("TabViews.RecordsView.rating", "all");
  const [ratingOpen, setRatingOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const built = useMemo(() => buildRecordItems(data), [data]);
  // 並び順（v0.19.0）：記録日の新しい順・古い順。1行＝記録1回
  // v1.4.0：星が高い順（星が同じなら新しい順。星なしはいちばん下）。星は記録ごとの星
  const [sortPref, setSortPref] = useSortPref("records");
  const recordOrder = recordOrderOf(sortPref);
  const all = useMemo(() => {
    if (sortPref.key === "rating") return sortByRating(built, (i) => i.log?.rating ?? null, (i) => i.date);
    return sortPref.dir === "asc" ? [...built].reverse() : built;
  }, [built, sortPref.key, sortPref.dir]);
  const availableMedia = MEDIA.filter((m) => all.some((i) => i.work.medium === m));
  const media = visibleFilterMedia(availableMedia, enabledMedia);
  const selectedMedium = medium !== null && media.includes(medium) ? medium : null;
  const years = recordYears(all);
  const yearLabel = year === "unknown" ? "日付不明" : year ? `${year}年` : "すべての年";
  const items = all.filter((i) => (selectedMedium === null || i.work.medium === selectedMedium) && matchesRecordYear(i, year) && matchRatingFilter(i.log?.rating ?? null, rating));
  if (all.length === 0) return <>
    <button type="button" className="chip people-link" onClick={onPeople}>人物 〉</button>
    <Empty text="記録はまだありません。作品に記録を追加すると、ここにたまります。" />
  </>;
  return (
    <>
      <ScrollHideBar>
        <MediumChips onPeople={onPeople} media={media} value={selectedMedium} onChange={setMedium} />
      </ScrollHideBar>
      <div className="records-tools">
        <p className="muted small count-line">{items.length}件</p>
        <div className="records-right">
          {/* 並び順と向きを1つにまとめた（v1.4.1。本人「記録画面のソートがちょっと多くなっちゃったかな」）：新しい順／古い順／星が高い順 */}
          <button type="button" className="chip mini sort-pick" aria-label={`並び順：${RECORD_ORDER_LABEL[recordOrder]}（押すと選ぶ）`} onClick={() => setOrderOpen(true)}>
            {RECORD_ORDER_LABEL[recordOrder]}
            <Icon name="chevron-down" size={14} />
          </button>
          {orderOpen && (
            <ChoiceSheet<RecordOrder>
              title="並び順"
              options={RECORD_ORDERS.map((o) => ({ value: o, label: RECORD_ORDER_LABEL[o] }))}
              value={recordOrder}
              onSelect={(o) => setSortPref(recordOrderPref(o))}
              onClose={() => setOrderOpen(false)}
            />
          )}
          <button type="button" className={`chip mini sort-pick${rating !== "all" ? " on" : ""}`} aria-label={`星：${RATING_FILTER_LABEL[rating]}（押すと選ぶ）`} onClick={() => setRatingOpen(true)}>
            {rating === "all" ? "星" : RATING_FILTER_LABEL[rating]}
            <Icon name="chevron-down" size={14} />
          </button>
          {ratingOpen && (
            <ChoiceSheet<RatingFilter>
              title="星"
              options={RATING_FILTERS.map((f) => ({ value: f, label: f === "all" ? "すべて" : RATING_FILTER_LABEL[f] }))}
              value={rating}
              onSelect={setRating}
              onClose={() => setRatingOpen(false)}
            />
          )}
          {(years.length > 1 || year !== null) && (
            <button type="button" className="chip mini sort-pick" aria-label={`年：${yearLabel}（押すと選ぶ）`} onClick={() => setYearOpen(true)}>
              {year ? yearLabel : "年"}
              <Icon name="chevron-down" size={14} />
            </button>
          )}
          {yearOpen && (
            <ChoiceSheet<string>
              title="年"
              options={[{ value: "", label: "すべての年" }, ...years.map((y) => ({ value: y, label: y === "unknown" ? "日付不明" : `${y}年` }))]}
              value={year ?? ""}
              onSelect={(v) => setYear(v || null)}
              onClose={() => setYearOpen(false)}
            />
          )}
          <button type="button" className="icon-btn" aria-label={mode === "list" ? "並べて表示" : "一覧で表示"} onClick={() => setMode(mode === "list" ? "grid" : "list")}>
            <Icon name={mode === "list" ? "grid" : "list"} size={20} />
          </button>
        </div>
      </div>
      {mode === "list" ? (
        <section className="card list-card">
          <ul className="list">
            {items.map((r) => (
              <RecordRow key={r.key} item={r} onOpen={onOpen} />
            ))}
          </ul>
        </section>
      ) : (
        <ul className="record-grid">
          {items.map((r) => (
            <li key={r.key}>
              <button type="button" className="grid-tile" onClick={() => onOpen(r)}>
                <CoverImg work={r.work} />
                <span className="tile-date">{formatLogDate(r.date, r.log ? r.log.datePrecision : r.work.completedPrecision, undefined, true)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** 今期の一覧：今期のクールが付いた、進行中・予定の作品（最新の記録が配信のものは外す）。済になったものは下にたたむ */
export function CourView({ data, handlers, onBack }: { data: DataSet; handlers: CardHandlers; onBack: () => void }) {
  const [doneOpen, setDoneOpen] = useState(false);
  // 並び順（v0.20.0）：既定は放送枠（月曜から、同じ曜日は早い時刻から。枠の無い作品は最後に題名順）
  const [sortPref, setSortPref] = useSortPref("cour");
  const list = useMemo(() => currentCourList(data.works, data.logs, handlers.today), [data.works, data.logs, handlers.today]);
  const active = sortItems(list.active, sortPref, { work: (c) => c.work });
  const done = sortItems(list.done, sortPref, { work: (c) => c.work });
  return (
    <Screen title={`今期（${currentCourName(handlers.today)}）`} onBack={onBack}>
      {active.length === 0 && done.length === 0 ? (
        <Empty text="今期のクールが付いた作品はありません。作品の編集でクールを足すと、ここに並びます。" />
      ) : (
        <>
          {active.length > 0 && (
            <section className="card list-card">
              <div className="list-head">
                <h2>{active.length}作品</h2>
                <SortControl scope="cour" value={sortPref} onChange={setSortPref} />
              </div>
              <ul className="work-list">
                {active.map((c) => (
                  <WorkCard key={c.work.id} work={c.work} rerun={c.rerun} {...handlers} />
                ))}
              </ul>
            </section>
          )}
          {done.length > 0 && (
            <section className="card list-card">
              <button type="button" className="list-head link-head" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
                <h2>視聴済（{done.length}作品）</h2>
                <Icon name={doneOpen ? "chevron-up" : "chevron-down"} size={18} />
              </button>
              {doneOpen && (
                <ul className="work-list">
                  {done.map((c) => (
                    <WorkCard key={c.work.id} work={c.work} rerun={c.rerun} {...handlers} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </Screen>
  );
}
