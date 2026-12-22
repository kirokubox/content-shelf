import { useEffect, useState } from "react";
import { ConfirmSheet } from "./BottomSheet";
import { CoverImg } from "./CoverImg";
import { CoverSetSheet } from "./CoverSheets";
import type { CoverChange } from "./CoverSheets";
import { CLEAR_LABEL, PURCHASE_STAGE_LABEL, UNIT_LABEL, accessText, expectLabel, purchaseFormatText, WEEKDAY_LABEL, doneWord, hasOngoingStatus, isReading, mediumTag, workPeopleLabel, workStateWord, workStatusWord } from "./constants";
import { canAddCurrentRerun, formatCour, subLabel, viaPlaceText } from "./courLogic";
import { formatDate, formatDateShort, formatLogDate, weekdayOf } from "./dateUtils";
import { Icon } from "./Icon";
import { LogPhotos } from "./LogPhotos";
import { availableCount, canStepNow, isTsundoku, isWaitingForNewVolume, latestLabel, isWeeklyManga, ownedGapSummary, ownedVolumesText, progressKindOf, roundsLabel, unconsumedCount } from "./progressLogic";
import { formatFuzzy, workExpect } from "./expectLogic";
import { InlineUnits, NoWrap } from "./InlineUnits";
import { unboughtVolumes, volumesText } from "./purchaseLogic";
import type { EffectiveCompletion } from "./completionLogic";
import { finishText } from "./recordItems";
import { MoreMenu, Screen, Stars } from "./Screen";
import type { Franchise, Log, Person, Work, WorkStatus } from "./types";
import { rangesDetailText, rangesText } from "./WorkEditor";
import { SortControl, useSortPref } from "./SortControl";
import { formatAirSlot } from "./airSlot";

const PLACE_LABEL = { home: "自宅", parents_home: "実家", both: "自宅と実家", unknown: "場所不明" } as const;

interface Props {
  work: Work;
  logs: Log[];
  /** 最後まで見た・読んだ1回ずつ（映画・小説などは記録そのもの） */
  completions: EffectiveCompletion[];
  franchise: Franchise | null;
  people: Person[];
  onOpenFranchise: (f: Franchise) => void;
  onOpenPerson: (p: Person) => void;
  /** 映像作品の関連LIVE・イベントの円盤（v0.20.0） */
  linkedWorks: { label: string; works: Work[] } | null;
  onOpenWork: (w: Work) => void;
  today: string;
  onBack: () => void;
  onEdit: () => void;
  onStep: (work: Work) => void;
  /** finish=true は「読み終えた」：保存したら作品を読了にする（読書中の小説） */
  onAddLog: (kind: Log["kind"], finish?: boolean) => void;
  onEditLog: (log: Log) => void;
  onSetStatus: (status: WorkStatus) => void;
  /** 直近の完走だけを取り消して、進行中へ戻す */
  onCancelDone: () => void;
  onDelete: () => void;
  /** マンガの巻を選んで「買った」「予約した」 */
  onPickVolumes: (mode: "buy" | "reserve") => void;
  /** ホームに出す積読にする（1冊だけ）／外す */
  onToggleHomePick: () => void;
  onNewVolume: () => void;
  onStartAgain: () => void;
  /** 今期の再放送のクールを足す（アニメ・ドラマ） */
  onAddRerun: () => void;
  /** 表紙の登録・変更・取り外し（保存できたら true） */
  onSetCover: (change: CoverChange) => Promise<boolean>;
}

type FactItem = { label: string; value: string | null | undefined };

/** 項目名を上、値を下に置く2列の並び（v0.21.0）。長い値だけ横いっぱいに使う */
function Facts({ items }: { items: FactItem[] }) {
  const shown = items.filter((x): x is { label: string; value: string } => Boolean(x.value));
  if (shown.length === 0) return null;
  return (
    <dl className="facts">
      {shown.map((x) => (
        <div key={x.label} className={`fact${x.value.length > 12 ? " wide" : ""}`}>
          <dt>{x.label}</dt>
          <dd>{x.label === "放送枠" ? <NoWrap>{x.value}</NoWrap> : <InlineUnits text={x.value} />}</dd>
        </div>
      ))}
    </dl>
  );
}

export function WorkDetail({ work, logs, completions, franchise, people, onOpenFranchise, onOpenPerson, linkedWorks, onOpenWork, today, onBack, onEdit, onStep, onAddLog, onEditLog, onSetStatus, onCancelDone, onDelete, onPickVolumes, onToggleHomePick, onNewVolume, onStartAgain, onAddRerun, onSetCover }: Props) {
  const unbought = unboughtVolumes(work);
  const gaps = ownedGapSummary(work);
  const [menu, setMenu] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverSheet, setCoverSheet] = useState<"set" | "clear" | null>(null);
  const [showAllPhotos, setShowAllPhotos] = useState(false);
  const hasCover = Boolean(work.coverPhotoId || work.coverUrl);
  useEffect(() => {
    if (!coverOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCoverOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [coverOpen]);
  const kind = progressKindOf(work);
  const unconsumed = unconsumedCount(work, today);
  // 読書中・中断の小説：記録を書くと読了になる入口を主ボタンにする
  const readingNovel = work.medium === "novel" && (work.status === "active" || work.status === "paused");
  // 週刊誌で追っているマンガ：巻は数えず、読み終えたら記録を書いて読了（v1.0.0）
  const weekly = isWeeklyManga(work);
  // 記録の並び（v0.19.0）：新しい順・古い順を切り替えられる（端末に記憶）
  const [logSort, setLogSort] = useSortPref("work-logs");
  const newestFirst = [...logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const sorted = logSort.dir === "asc" ? [...newestFirst].reverse() : newestFirst;
  const photoEntries = newestFirst.flatMap((log) => (log.photoIds ?? []).map((id) => ({ id, log })));
  const statusItems: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (kind !== "none") {
    if (work.status === "done") {
      statusItems.push({ label: isReading(work.medium) ? "再読" : "再視聴", onClick: onStartAgain });
      statusItems.push({ label: isReading(work.medium) ? "読了を取り消す" : "視聴済みを取り消す", onClick: onCancelDone });
    } else if (work.status !== "active") statusItems.push({ label: "進行中", onClick: () => onSetStatus("active") });
    if (work.status === "active") statusItems.push({ label: "中断", onClick: () => onSetStatus("paused") });
    if (work.status !== "done") statusItems.push({ label: isReading(work.medium) ? "読了" : "視聴済", onClick: () => onSetStatus("done") });
  } else if (hasOngoingStatus(work.medium)) {
    // ゲーム・小説は続きを数えないが、途中（プレイ中・読書中）と中断を持つ
    for (const s of ["active", "paused", "done", "wish"] as const) {
      if (work.status === s) continue;
      if (work.status === "done" && s === "active") {
        statusItems.push({ label: work.medium === "novel" ? "再読" : "再プレイ", onClick: onStartAgain });
        statusItems.push({ label: work.medium === "novel" ? "読了を取り消す" : "クリア済みを取り消す", onClick: onCancelDone });
        continue;
      }
      // 小説を読み終えたら、状態だけ変えずに記録（読んだ日・星・感想）の入力を開く
      if (s === "done" && work.medium === "novel") statusItems.push({ label: "読了", onClick: () => onAddLog("view", true) });
      else statusItems.push({ label: workStatusWord(work, s), onClick: () => onSetStatus(s) });
    }
  } else if (work.medium !== "channel") {
    if (work.status === "wish") statusItems.push({ label: workStatusWord(work, "done"), onClick: () => work.medium === "music" ? onAddLog("view") : onSetStatus("done") });
    else statusItems.push({ label: `${workStatusWord(work, "wish")}に戻す`, onClick: () => onSetStatus("wish") });
  }
  if (work.status !== "wish" && kind !== "none") statusItems.push({ label: workStatusWord(work, "wish"), onClick: () => onSetStatus("wish") });
  if (isTsundoku(work)) statusItems.push({ label: work.homePick ? "ホームから外す" : "ホームに表示", onClick: onToggleHomePick });
  // まれな操作は「…」へ（v0.21.0。以前は作品ページのボタンの並びにあった）
  if ((work.medium === "anime" || work.medium === "drama") && canAddCurrentRerun(work, today)) statusItems.push({ label: "今期の再放送を追加", onClick: onAddRerun });
  statusItems.push({ label: "作品を削除", danger: true, onClick: onDelete });

  const schedule = work.schedule;
  const available = availableCount(work, today);
  const unit = UNIT_LABEL[kind];
  // 続きの位置：最後まで見た作品で位置が分からないとき（出演作の取り込みなど）は出さない
  const showProgress = (kind === "episode" || kind === "volume") && !(work.status === "done" && work.progress === null);
  const pct = available ? Math.min(100, Math.round(((work.progress ?? 0) / available) * 100)) : 0;
  const placeText = work.owned?.place ? PLACE_LABEL[work.owned.place] : null;
  const formatText = purchaseFormatText(work.purchase.format, work.purchase.store);
  const purchaseText = work.purchase.stage === "none" ? null : PURCHASE_STAGE_LABEL[work.purchase.stage] + (formatText ? `（${formatText}）` : "") + (work.shelfPlace ? `（${PLACE_LABEL[work.shelfPlace]}）` : "");
  const expect = workExpect(work);
  const volumeDates = work.owned?.volumeDates ?? [];
  const showCours = work.cours.length > 0;
  // 週刊誌：記録の並びを年ごとに区切る（データは変えない）
  const yearOf = (l: Log) => l.datePrecision === "unknown" ? "日付不明" : l.date.slice(0, 4);
  const doneAt = [...new Set(completions.map((c) => c.precision === "unknown" ? "日付不明" : formatLogDate(c.date, c.precision, today)))].join("、");
  const finishedBy = new Map(completions.filter((c) => c.logId !== null).map((c) => [c.logId, c]));
  const hasWorkFacts = Boolean(schedule || work.airSlot || work.workState || expect || work.partLabel || showCours || work.access || work.edition || work.platform || work.clearLevel || doneAt || (work.medium === "live" && work.price !== null));
  const priceText = work.price !== null ? `${work.price.toLocaleString("ja-JP")}円` : null;
  const priceLabel = work.purchase.stage === "owned" ? "買った価格" : work.purchase.stage === "none" ? "価格" : "予定の価格";
  const perVolumeText = work.pricePerVolume !== null ? `${work.pricePerVolume.toLocaleString("ja-JP")}円` : null;
  const hasBuyFacts = Boolean(purchaseText || (work.medium !== "live" && priceText) || perVolumeText || work.owned?.ranges.length || work.buying || work.owned?.reserved.length || gaps.count > 0 || placeText || volumeDates.length);
  const hasInfoCard = hasWorkFacts || hasBuyFacts || work.medium === "manga" || people.length > 0 || Boolean(linkedWorks && linkedWorks.works.length > 0) || Boolean(work.memo);
  const heroFlags = [
    isWaitingForNewVolume(work, today) ? "新刊待ち" : "",
    isTsundoku(work) ? (work.homePick ? "積み（ホーム）" : "積み") : "",
    work.rounds >= 2 ? roundsLabel(work) : "",
    work.isOriginal ? "原作" : "",
    // 完結したマンガは持っている巻を上のカードにも（v1.0.0）
    ownedVolumesText(work),
  ].filter(Boolean);
  return (
    <Screen
      title={work.title}
      onBack={onBack}
      actions={
        <>
          <button type="button" className="icon-btn" aria-label="編集" onClick={onEdit}>
            <Icon name="pencil" size={20} />
          </button>
          <MoreMenu open={menu} onToggle={() => setMenu(!menu)} items={statusItems} />
        </>
      }
    >
      <section className="card">
        <div className="hero">
          {/* 表紙が無いときは枠を出さず、題名と種類のカードだけにする（v1.7.0） */}
          {hasCover && (
            <button type="button" className="hero-cover-button" aria-label="表紙を拡大" onClick={() => setCoverOpen(true)}>
              <CoverImg work={work} className="hero-cover" lazy={false} size="full" />
            </button>
          )}
          <div className="hero-body">
            <h2 className="hero-title">{work.title}</h2>
            {subLabel(work) && <p className="hero-sub">{subLabel(work)}</p>}
            <div className="hero-tags">
              <span className="medium-tag">{mediumTag(work)}</span>
              <span className={`status-pill s-${work.status}`}>{workStatusWord(work, work.status)}</span>
            </div>
            {/* 状態以外の目印は札にせず、1行の文字で（v0.21.0） */}
            {heroFlags.length > 0 && <p className="hero-flags"><InlineUnits text={heroFlags.join("・")} /></p>}
            {!hasCover && (
              <button type="button" className="hero-link" onClick={() => setCoverSheet("set")}>
                <Icon name="plus" size={14} /> 表紙を追加
              </button>
            )}
            {franchise && (
              <button type="button" className="hero-link" onClick={() => onOpenFranchise(franchise)}>
                シリーズ：{franchise.title} <Icon name="chevron-right" size={14} />
              </button>
            )}
          </div>
        </div>

        {showProgress && (
          <div className="progress-box">
            <div className="progress-line">
              <span className="progress-now">
                {work.progress ? <><strong>{work.progress}</strong>{kind === "episode" ? "話まで見た" : "巻まで読んだ"}</> : kind === "episode" ? "未視聴" : "未読"}
              </span>
              {unconsumed !== null && unconsumed > 0 && <span className="progress-left">あと{unconsumed}{unit}</span>}
            </div>
            {available !== null && available > 0 && (
              <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={available} aria-valuenow={work.progress ?? 0}>
                <span style={{ width: `${pct}%` }} />
              </div>
            )}
            {latestLabel(work, today) && <p className="progress-note">{latestLabel(work, today)}</p>}
          </div>
        )}
        {kind === "issue" && (
          <div className="progress-box">
            <div className="progress-line">
              <span className="progress-now">{work.readThrough ? `${formatDate(work.readThrough, today)}発売の号まで読んだ` : "未読"}</span>
              {unconsumed !== null && unconsumed > 0 && <span className="progress-left">あと{unconsumed}号</span>}
            </div>
          </div>
        )}

        {/* 操作（v0.21.0）：主な操作を1つだけ横いっぱいに。ほかは2つまで横に並べ、まれな操作は右上の「…」へ */}
        <div className="detail-actions">
          {weekly ? (
            <button type="button" className="primary-btn wide-btn" onClick={() => onAddLog("view", true)}>
              読了（記録を書く）
            </button>
          ) : canStepNow(work, today) ? (
            <button type="button" className="primary-btn wide-btn" onClick={() => onStep(work)}>
              <Icon name="plus" size={18} /> 次の{unit}を記録
            </button>
          ) : kind !== "none" && work.status !== "done" ? (
            <p className="muted small step-wait">{work.workState === "upcoming" ? expect ? `${expectLabel(work.medium)}は ${formatFuzzy(expect, today)}です` : "発売・放送を待っています" : kind === "issue" ? "次の号が出たら、ここから記録できます" : `新しい${unit}が出たら、ここから記録できます`}</p>
          ) : readingNovel ? (
            <button type="button" className="primary-btn wide-btn" onClick={() => onAddLog("view", true)}>
              読了（記録を書く）
            </button>
          ) : kind === "none" ? (
            <button type="button" className="primary-btn wide-btn" onClick={() => onAddLog("view")}>
              {doneWord(work.medium)}記録を追加
            </button>
          ) : null}
          {kind !== "none" && (
            <div className="sub-actions">
              {work.status !== "done" && !weekly && (
                <button type="button" className="secondary-btn" onClick={() => onAddLog("progress")}>
                  日付指定で記録
                </button>
              )}
              {!readingNovel && (
                <button type="button" className={work.status === "done" ? "primary-btn" : "secondary-btn"} onClick={() => onAddLog("view")}>
                  感想を追加
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 情報は1枚のカードにまとめる（v0.21.2）。節ごとに小見出しと細い線で区切り、カードは増やさない */}
      {hasInfoCard && (
      <section className="card info-card">
      {hasWorkFacts && (
        <div className="info-block">
          <h3 className="info-head">作品</h3>
          <Facts
            items={[
              { label: kind === "issue" ? "発売" : "放送", value: schedule ? `毎週${WEEKDAY_LABEL[weekdayOf(schedule.firstDate)]}曜日` : null },
              { label: "放送枠", value: work.airSlot ? `${formatAirSlot(work.airSlot)}${work.airSlot.source === "anilist" ? "（AniList）" : ""}` : null },
              { label: "作品", value: work.workState ? workStateWord(work.medium, work.workState) : null },
              { label: expectLabel(work.medium), value: expect ? formatFuzzy(expect, today) : null },
              { label: "価格", value: work.medium === "live" ? priceText : null },
              { label: "期・編・巻", value: work.partLabel },
              { label: "クール", value: showCours ? work.cours.map(formatCour).join("、") : null },
              { label: "休みの週", value: schedule && schedule.skipDates.length > 0 ? [...schedule.skipDates].sort().map((x) => formatDateShort(x)).join("、") : null },
              { label: work.medium === "manga" ? "読む手段" : "見る手段", value: work.access ? accessText(work.access, work.accessStore) : null },
              { label: "版", value: work.edition },
              { label: "ハード", value: work.platform },
              { label: "どこまで", value: work.clearLevel ? CLEAR_LABEL[work.clearLevel] : null },
              { label: isReading(work.medium) ? "読み終えた日" : work.medium === "game" ? "クリアした日" : "見終えた日", value: doneAt },
            ]}
          />
        </div>
      )}

      {(hasBuyFacts || work.medium === "manga") && (
        <div className="info-block">
          <h3 className="info-head">購入・所持</h3>
          <Facts
            items={[
              { label: "購入", value: purchaseText },
              { label: priceLabel, value: work.medium !== "live" ? priceText : null },
              { label: "1冊の目安", value: perVolumeText },
              { label: "所持の巻", value: work.owned?.ranges.length ? `${rangesDetailText(work.owned.ranges)}巻` : null },
              { label: "新刊の購入", value: work.buying ? (unbought.length > 0 ? `未購入 ${volumesText(unbought)}巻` : "未購入なし") : null },
              { label: "予約の巻", value: work.owned?.reserved.length ? `${rangesText(work.owned.reserved)}巻` : null },
              { label: "抜け", value: gaps.count > 0 ? `${gaps.count}巻（${gaps.text}）` : null },
              { label: "置き場所", value: placeText },
              { label: "巻ごとの発売日", value: volumeDates.length ? volumeDates.map((v) => `${v.volume}巻 ${formatFuzzy(v.date, today)}`).join("、") : null },
            ]}
          />
          {work.medium === "manga" && (
            <div className="sub-actions">
              {work.buying && <button type="button" className="secondary-btn" onClick={onNewVolume}>新刊が出た</button>}
              <button type="button" className="secondary-btn" onClick={() => onPickVolumes("buy")}>買った巻</button>
              <button type="button" className="secondary-btn" onClick={() => onPickVolumes("reserve")}>予約した巻</button>
            </div>
          )}
        </div>
      )}

      {(people.length > 0 || (linkedWorks && linkedWorks.works.length > 0)) && (
        <div className="info-block">
          {people.length > 0 && (
            <div className="chip-block">
              <h3 className="info-head">{workPeopleLabel(work)}</h3>
              <div className="chips">
                {people.map((p) => (
                  <button key={p.id} type="button" className="chip mini" onClick={() => onOpenPerson(p)}>{p.name}</button>
                ))}
              </div>
            </div>
          )}
          {linkedWorks && linkedWorks.works.length > 0 && (
            <div className="chip-block">
              <h3 className="info-head">{linkedWorks.label}</h3>
              <div className="chips">
                {linkedWorks.works.map((x) => (
                  <button key={x.id} type="button" className="chip mini" onClick={() => onOpenWork(x)}>{x.title}{x.partLabel ? ` ${x.partLabel}` : ""}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {work.memo && (
        <div className="info-block">
          <h3 className="info-head">メモ</h3>
          <p className="memo-text">{work.memo}</p>
        </div>
      )}
      </section>
      )}

      {work.setlist && (
        <section className="card">
          <h2 className="card-title">{work.medium === "music" ? "収録曲" : "セットリスト"}</h2>
          <ol className="setlist">{work.setlist.split(/\n+/).filter((x) => x.trim()).map((x, i) => <li key={i}>{x}</li>)}</ol>
        </section>
      )}

      {photoEntries.length > 0 && <section className="card"><h2>写真</h2>
        <LogPhotos ids={(showAllPhotos ? photoEntries : photoEntries.slice(0, 3)).map((entry) => entry.id)} onOpenPhoto={(id) => { const entry = photoEntries.find((item) => item.id === id); if (entry) onEditLog(entry.log); }} />
        {photoEntries.length > 3 && <button type="button" className="secondary-btn" onClick={() => setShowAllPhotos((value) => !value)}>{showAllPhotos ? "閉じる" : `すべて（${photoEntries.length}枚）`}</button>}
      </section>}
      <section className="card list-card">
        <div className="list-head">
          <h2>記録</h2>
          <span className="muted small">{sorted.length}件</span>
          {sorted.length > 1 && <SortControl scope="work-logs" value={logSort} onChange={setLogSort} />}
        </div>
        {sorted.length === 0 ? (
          <p className="muted pad">まだ記録はありません。</p>
        ) : (
          <ul className="list">
            {sorted.map((l, i) => (
              <li key={l.id}>
                {work.medium === "magazine" && (i === 0 || yearOf(sorted[i - 1]) !== yearOf(l)) && <p className="year-head">{yearOf(l)}{yearOf(l) === "日付不明" ? "" : "年"}</p>}
                <button type="button" className="list-row" onClick={() => onEditLog(l)}>
                  <span className="list-main">
                    <span className="list-name">
                      {formatLogDate(l.date, l.datePrecision, today)}
                      {l.position ? `　第${l.position}${unit || "回"}` : ""}
                      {l.issueDate ? `　${formatDateShort(l.issueDate)}発売の号` : ""}
                    </span>
                    {(l.impression || finishedBy.has(l.id)) && <span className="list-sub">{[l.impression ? "感想" : "", finishedBy.has(l.id) ? finishText(work, finishedBy.get(l.id)!) : ""].filter(Boolean).join("・")}</span>}
                    {l.entryTitle && <span className="list-sub wrap">{l.entryTitle}</span>}
                    {viaPlaceText(l) && <span className="list-sub">{viaPlaceText(l)}</span>}
                    {l.note && <span className="list-sub wrap note-excerpt">{l.note}</span>}
                  </span>
                  {l.rating ? <Stars value={l.rating} /> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {coverOpen && (
        <div className="cover-viewer" role="dialog" aria-modal="true" aria-label={`${work.title}の表紙`} onClick={() => setCoverOpen(false)}>
          <CoverImg work={work} className="cover-viewer-image" lazy={false} size="full" />
          <div className="cover-viewer-actions" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => { setCoverOpen(false); setCoverSheet("set"); }}>表紙を変更</button>
            <button type="button" onClick={() => { setCoverOpen(false); setCoverSheet("clear"); }}>表紙を外す</button>
          </div>
          <button type="button" className="cover-viewer-close" aria-label="表紙を閉じる" onClick={() => setCoverOpen(false)}>
            <Icon name="close" size={24} />
          </button>
        </div>
      )}
      {coverSheet === "set" && <CoverSetSheet title={hasCover ? "表紙を変更" : "表紙を追加"} workId={work.id} onApply={onSetCover} onClose={() => setCoverSheet(null)} />}
      {coverSheet === "clear" && (
        <ConfirmSheet
          title="表紙を外す"
          message="この作品の表紙を外します。作品や記録は残ります。"
          confirmLabel="外す"
          danger
          onConfirm={() => { void onSetCover({ kind: "clear" }).then(() => setCoverSheet(null)); }}
          onClose={() => setCoverSheet(null)}
        />
      )}
    </Screen>
  );
}
