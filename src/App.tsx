import { useNavigation, restoredTab } from "./navigation";
import { PeopleView } from "./PeopleView";
import { resolvePeople, personNames, unlinkPerson } from "./linkLogic";
import type { Person } from "./types";
import { afterView } from "./viewLogic";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyAnilist, fetchAnilistByIds } from "./anilist";
import type { AnilistMedia } from "./anilist";
import { ConfirmSheet } from "./BottomSheet";
import type { CoverChange } from "./CoverSheets";
import { MEDIUM_LABEL, PURCHASE_STAGE_LABEL, REFRESH_INTERVAL_MS, hasVia, workStatusWord } from "./constants";
import { defaultVia } from "./courLogic";
import { applyChanges, EMPTY_DATA } from "./dataOps";
import { nowIso, todayKey } from "./dateUtils";
import { Icon } from "./Icon";
import { LogDetail } from "./LogDetail";
import { LogSheet } from "./LogSheet";
import { ENABLED_MEDIA_KEY, parseEnabledMedia, toggleMedium, visibleMedia } from "./mediaPrefs";
import { addCurrentRerun, markNewVolume, progressKindOf, startAgain, stepForward, withAutoStatus } from "./progressLogic";
import { buyVolumes, reserveVolumes, setPurchaseStage, storeCandidates, volumesText } from "./purchaseLogic";
import type { Shape } from "./purchaseLogic";
import { PurchaseView, VolumePickSheet } from "./PurchaseView";
import { FranchiseView, PersonView } from "./RelationViews";
import { SearchView } from "./SearchView";
import { SettingsView } from "./SettingsView";
import { deletePhoto, getPhoto, loadAll, putPhotos, putRecords, replaceAll, requestPersist } from "./storage";
import { TabBar, TABS } from "./TabBar";
import type { TabId } from "./TabBar";
import { ContinueView, CourView, HomeView, RecordsView } from "./TabViews";
import { SummaryView } from "./SummaryView";
import { useToast } from "./Toast";
import { rememberPhoto } from "./useCover";
import { discsOfLive, splitLiveDiscs } from "./liveDisc";
import { convertMangaAccess } from "./mangaAccess";
import { mergeMangaInfo, needsMangaInfo } from "./mangaInfo";
import type { DataSet, Log, Medium, StoredPhoto, Work, WorkStatus } from "./types";
import { WorkDetail } from "./WorkDetail";
import { WorkEditor } from "./WorkEditor";
import { newLog } from "./workFactory";

type Overlay =
  | { kind: "search" }
  | { kind: "people" }
  | { kind: "settings" }
  | { kind: "cour" }
  | { kind: "detail"; workId: string }
  | { kind: "log"; workId: string; logId: string }
  | { kind: "editor"; workId: string | null; medium: Medium; pick?: AnilistMedia; focusLatest?: boolean }
  | { kind: "pickMedium" }
  | { kind: "franchise"; id: string }
  | { kind: "person"; id: string };

type SheetState = { workId: string; log: Log | null; newKind: Log["kind"]; finish?: boolean } | null;

export default function App() {
  const [data, setData] = useState<DataSet>(EMPTY_DATA);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<TabId>(() => restoredTab(["home", "continue", "purchase", "records", "summary"] as const, "home"));
  const [stack, setStack] = useState<Overlay[]>([]);
  const contentRef = useRef<HTMLElement>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  // マンガの巻を選ぶシート（買った・予約した）
  const [volSheet, setVolSheet] = useState<{ workId: string; mode: "buy" | "reserve" } | null>(null);
  // 使う種類（登録画面に出す種類）。この端末の表示の設定で、バックアップには入れない。null＝全部
  const [enabledMedia, setEnabledMedia] = useState<Medium[] | null>(() => {
    try {
      return parseEnabledMedia(JSON.parse(localStorage.getItem(ENABLED_MEDIA_KEY) ?? "null"));
    } catch {
      return null;
    }
  });
  const toggleEnabledMedium = (medium: Medium) => {
    const next = toggleMedium(enabledMedia, medium);
    setEnabledMedia(next);
    try {
      localStorage.setItem(ENABLED_MEDIA_KEY, JSON.stringify(next));
    } catch {
      // 表示の設定なので、保存できなくても登録は続けられる
    }
  };
  const [removePerson, setRemovePerson] = useState<Person | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Work | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [toast, showToast] = useToast();
  const today = todayKey();

  useEffect(() => {
    loadAll()
      .then((d) => {
        setData(d);
        setLoaded(true);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "データを読み込めませんでした"));
    requestPersist().then(setPersisted);
  }, []);

  /** AniListとつながった作品の表紙・話数・完結を確かめる（見た位置は変えない） */
  const refreshExternal = useCallback(async (works: Work[], force: boolean): Promise<number> => {
    const due = works.filter((w) => w.deletedAt === null && w.externalIds.anilist && w.status !== "done" &&
      (force || !w.infoCheckedAt || Date.now() - Date.parse(w.infoCheckedAt) > REFRESH_INTERVAL_MS));
    if (due.length === 0) return 0;
    const media = await fetchAnilistByIds(Array.from(new Set(due.map((w) => w.externalIds.anilist!))));
    const byId = new Map(media.map((m) => [m.id, m]));
    const now = nowIso();
    const changed = due
      .map((w) => {
        const m = byId.get(w.externalIds.anilist!);
        return m ? withAutoStatus(applyAnilist(w, m, now), now) : null;
      })
      .filter((w): w is Work => w !== null);
    if (changed.length > 0) {
      setData((cur) => applyChanges(cur, { works: changed }));
      await putRecords({ works: changed });
    }
    return changed.length;
  }, []);

  useEffect(() => {
    if (!loaded || !navigator.onLine) return;
    refreshExternal(data.works, false).catch(() => {});
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  /** 変更を画面と保存先の両方へ。保存できたら true（できなければ知らせて false） */
  const commit = useCallback(
    async (changes: Partial<DataSet>): Promise<boolean> => {
      // 人物を作成・削除するときは関連する記録と一緒に保存が確定してから表示する。
      const defer = !!changes.people?.length || changes.logs?.some(l => l.kind === "view") === true;
      if (!defer) setData(cur => applyChanges(cur, changes));
      try {
        await putRecords(changes);
        if (defer) setData(cur => applyChanges(cur, changes));
        return true;
      } catch (e) {
        showToast(`保存できませんでした：${e instanceof Error ? e.message : ""}`, 5000);
        return false;
      }
    },
    [showToast],
  );

  /** 詳細から表紙を登録・変更・外す（v1.7.0）。写真は保存してから作品を更新し、古い写真は消す。保存の形は編集画面と同じ */
  const setCover = useCallback(
    async (w: Work, change: CoverChange): Promise<boolean> => {
      const oldPhotoId = w.coverPhotoId;
      let next: Work = { ...w, updatedAt: nowIso() };
      try {
        if (change.kind === "photo") {
          await putPhotos([change.photo]);
          rememberPhoto(change.photo);
          next = { ...next, coverPhotoId: change.photo.id };
        } else if (change.kind === "url") {
          next = { ...next, coverPhotoId: null, coverUrl: change.url };
        } else {
          next = { ...next, coverPhotoId: null, coverUrl: null };
        }
      } catch {
        showToast("写真を保存できませんでした（端末の空きが足りないかもしれません）", 5000);
        return false;
      }
      const ok = await commit({ works: [next] });
      if (ok && oldPhotoId && oldPhotoId !== next.coverPhotoId) await deletePhoto(oldPhotoId).catch(() => undefined);
      if (ok) showToast(change.kind === "clear" ? "表紙を外しました" : "表紙を保存しました");
      return ok;
    },
    [commit, showToast],
  );

  /**
   * 購入の操作を保存する（v0.17.0）。保存できたら「取り消す」つきで知らせ、できなかったら画面も元に戻す。
   * 購入の操作は見る・読む進み具合を変えない（purchaseLogic の関数がそうなっている）
   */
  const savePurchase = async (prev: Work, next: Work, message: string) => {
    const ok = await commit({ works: [next] });
    if (!ok) {
      setData((cur) => applyChanges(cur, { works: [prev] }));
      return;
    }
    showToast(message, 5000, {
      label: "取り消す",
      onClick: () => {
        void commit({ works: [{ ...prev, updatedAt: nowIso() }] }).then((undone) => { if (undone) showToast("取り消しました"); });
      },
    });
  };
  const pickVolumes = (work: Work, mode: "buy" | "reserve") => setVolSheet({ workId: work.id, mode });
  const confirmVolumes = (work: Work, mode: "buy" | "reserve", nums: number[], shape: Shape) => {
    const r = mode === "buy" ? buyVolumes(work, nums, shape) : reserveVolumes(work, nums, shape);
    if ("error" in r) return showToast(r.error);
    setVolSheet(null);
    void savePurchase(work, r.work, `${work.title}：${volumesText(nums)}巻を${mode === "buy" ? "買った" : "予約した"}にしました`);
  };
  const setStage = (work: Work, stage: "reserved" | "owned") => {
    const arrived = stage === "owned" && work.purchase.stage === "reserved";
    void savePurchase(work, setPurchaseStage(work, stage), arrived ? `${work.title}：届いたので「${PURCHASE_STAGE_LABEL.owned}」にしました` : `${work.title}：「${PURCHASE_STAGE_LABEL[stage]}」にしました`);
  };
  /** ホームに出す積読（全体で1冊だけ） */
  const toggleHomePick = (work: Work) => {
    const now = nowIso();
    const on = !work.homePick;
    const others = data.works.filter((w) => w.homePick && w.id !== work.id).map((w) => ({ ...w, homePick: false, updatedAt: now }));
    void commit({ works: [...others, { ...work, homePick: on, updatedAt: now }] }).then((ok) => { if (ok) showToast(on ? "ホームに表示しました" : "ホームから外しました"); });
  };

  const push = (o: Overlay) => setStack((s) => [...s, o]);
  const reselect = useNavigation(tab, tab === "home" ? null : () => setTab("home"));
  const pop = () => setStack((s) => s.slice(0, -1));
  const [pendingTab, setPendingTab] = useState<TabId | null>(null);
  const showList = (next: TabId) => {
    setPendingTab(null);
    setStack([]);
    setSheet(null);
    setVolSheet(null);
    setRemovePerson(null);
    setConfirmDelete(null);
    setTab(next);
  };
  const top = stack[stack.length - 1] ?? null;
  const workById = (id: string) => data.works.find((w) => w.id === id) ?? null;

  const step = (work: Work, date: string = today) => {
    const r = stepForward(work, date, today);
    if ("error" in r) return showToast(r.error);
    const log = newLog({ ...r.log, via: hasVia(work.medium) ? defaultVia(work, data.logs, today) : null });
    commit({ works: [r.work], logs: [log] });
    const kind = progressKindOf(work);
    const what = kind === "issue" ? "1号読んだ" : kind === "episode" ? `第${r.log.position}話を見た` : `${r.log.position}巻を読んだ`;
    const doneText = r.work.status === "done" && work.status !== "done" ? "。最後まで見たので記録へ移しました" : "";
    showToast(`${work.title}：${what}${doneText}`, 4000, {
      label: "取り消す",
      onClick: () => commit({ works: [{ ...work, updatedAt: nowIso() }], logs: [{ ...log, deletedAt: nowIso() }] }),
    });
  };

  const saveLog = async (work: Work, log: Log, isNew: boolean, finish = false, photos: StoredPhoto[] = [], removedIds: string[] = [], created: Person[] = []): Promise<boolean> => {
    try {
      await putPhotos(photos);
    } catch {
      return false;
    }
    const kind = progressKindOf(work);
    let saved = false;
    if (isNew && log.kind === "progress" && kind === "issue") {
      // 週刊誌の長押し：選んだ日で次の号を読んだことにする
      const r = stepForward(work, log.date, today);
      if ("error" in r) { showToast(r.error); return false; }
      saved = await commit({ people: created, works: [r.work], logs: [{ ...log, issueDate: r.log.issueDate }] });
    } else if (log.kind === "progress" && log.position !== null && (kind === "episode" || kind === "volume") && log.position > (work.progress ?? 0)) {
      const now = nowIso();
      const updated = withAutoStatus({ ...work, progress: log.position, status: work.status === "wish" || work.status === "paused" ? "active" : work.status, touchedAt: now, updatedAt: now }, now);
      saved = await commit({ people: created, works: [updated], logs: [log] });
    } else {
      const now = nowIso();
      saved = await commit({ people: created, works: [{ ...afterView(work, data.logs, log, isNew, finish), touchedAt: now, updatedAt: now }], logs: [log] });
    }
    if (!saved) return false;
    for (const id of removedIds) await deletePhoto(id).catch(() => undefined);
    setSheet(null);
    showToast(isNew ? "記録しました" : "記録を直しました");
    return true;
  };

  const setStatus = (work: Work, status: WorkStatus) => {
    const now = nowIso();
    commit({ works: [{ ...work, status, completedAt: status === "done" ? work.completedAt ?? now : null, completedPrecision: status === "done" ? work.completedPrecision : undefined, touchedAt: now, updatedAt: now }] });
    showToast(`「${workStatusWord(work, status)}」にしました`);
  };

  const deleteWork = (work: Work) => {
    const now = nowIso();
    const logs = data.logs.filter((l) => l.workId === work.id && l.deletedAt === null).map((l) => ({ ...l, deletedAt: now }));
    commit({ works: [{ ...work, deletedAt: now, updatedAt: now }], logs });
    setConfirmDelete(null);
    setStack((s) => s.filter((o) => !((o.kind === "detail" || o.kind === "editor") && o.workId === work.id)));
    showToast("作品を削除しました", 5000, { label: "取り消す", onClick: () => commit({ works: [work], logs: logs.map((l) => ({ ...l, deletedAt: null })) }) });
  };

  const newVolume = (work: Work) => {
    const next = markNewVolume(work);
    commit({ works: [next] });
    showToast(`${work.title}：新刊（${next.latestKnown}巻）`, 4000, { label: "取り消す", onClick: () => commit({ works: [{ ...work, updatedAt: nowIso() }] }) });
  };

  const handlers = {
    today,
    onOpen: (w: Work) => push({ kind: "detail", workId: w.id }),
    onStep: (w: Work) => step(w),
    onStepWithDate: (w: Work) => setSheet({ workId: w.id, log: null, newKind: "progress" }),
    onFinish: (w: Work) => setSheet({ workId: w.id, log: null, newKind: "view", finish: true }),
  };
  const openRecord = (item: import("./TabViews").RecordItem) => {
    if (item.log) push({ kind: "log", workId: item.work.id, logId: item.log.id });
    else push({ kind: "detail", workId: item.work.id });
  };

  const defaultMedium: Medium = "anime";
  const openAdd = () => push({ kind: "pickMedium" });

  if (loadError) {
    return (
      <div className="app">
        <div className="content">
          <p className="notice danger">{loadError}</p>
        </div>
      </div>
    );
  }

  const sheetWork = sheet ? workById(sheet.workId) : null;
  const title = TABS.find((t) => t.id === tab)!.label;

  const keepTabs = !sheet && !volSheet && (top?.kind === "log" || top?.kind === "detail");
  return (
    <div className="app" data-keep-tabs={keepTabs || undefined} data-editing={!!sheet || !!volSheet || top?.kind === "editor" || undefined}>
      <header className="topbar">
        <h1 className="topbar-title">{tab === "home" ? "コンテンツ棚" : title}</h1>
        <button type="button" className="icon-btn" aria-label="検索" onClick={() => push({ kind: "search" })}>
          <Icon name="search" size={22} />
        </button>
        <button type="button" className="icon-btn" aria-label="設定" onClick={() => push({ kind: "settings" })}>
          <Icon name="settings" size={22} />
        </button>
      </header>
      <main className="content" key={tab} ref={contentRef}>
        {!loaded ? null : tab === "home" ? (
          <HomeView data={data} handlers={handlers} onAdd={openAdd} onGoContinue={() => setTab("continue")} onGoCour={() => push({ kind: "cour" })} onGoRecords={() => setTab("records")} onOpenRecord={openRecord} enabledMedia={enabledMedia} onToggleMedium={toggleEnabledMedium} />
        ) : tab === "continue" ? (
          <ContinueView data={data} handlers={handlers} onAdd={openAdd} enabledMedia={enabledMedia} />
        ) : tab === "purchase" ? (
          <PurchaseView data={data} today={today} enabledMedia={enabledMedia} handlers={{ onOpen: handlers.onOpen, onEditVolumes: (w) => push({ kind: "editor", workId: w.id, medium: w.medium, focusLatest: true }), onPickVolumes: pickVolumes, onSetStage: setStage }} />
        ) : tab === "records" ? (
          <RecordsView onPeople={() => push({kind:"people"})} data={data} onOpen={openRecord} enabledMedia={enabledMedia} />
        ) : (
          <SummaryView data={data} today={today} enabledMedia={enabledMedia} onOpen={handlers.onOpen} />
        )}
      </main>
      <button type="button" className="fab" aria-label="作品を登録" onClick={openAdd}>
        <Icon name="plus" size={26} />
      </button>
      <TabBar
        current={tab}
        onSelect={(id) => {
          if (pendingTab) return;
          if (stack.length || sheet || volSheet || removePerson || confirmDelete) {
            if (document.querySelector("[data-edited]")) setPendingTab(id);
            else showList(id);
          } else if (id === tab) reselect();
          else setTab(id);
        }}
      />

      {stack.map((o, i) => {
        const key = `${o.kind}-${i}`;
        if (o.kind === "people") return <PeopleView key={key} data={data} onBack={pop}
          onOpen={p => push({ kind: "person", id: p.id })}
          onRegister={async name => {
            const result = resolvePeople(data.people, [name], nowIso());
            if (result.created.length && !await commit({ people: result.created })) return false;
            push({ kind: "person", id: result.ids[0] });
            return true;
          }}
        />;
        if (o.kind === "search")
          return (
            <SearchView
              key={key}
              data={data}
              onBack={pop}
              onOpen={handlers.onOpen}
              onOpenPerson={(p) => push({ kind: "person", id: p.id })}
              onOpenFranchise={(f) => push({ kind: "franchise", id: f.id })}
              onPickExternal={(m) => {
                const existing = data.works.find((w) => w.deletedAt === null && w.externalIds.anilist === m.id);
                if (existing) {
                  showToast("登録済みの作品です");
                  push({ kind: "detail", workId: existing.id });
                } else push({ kind: "editor", workId: null, medium: m.type === "ANIME" ? "anime" : "manga", pick: m });
              }}
            />
          );
        if (o.kind === "cour") return <CourView key={key} data={data} handlers={handlers} onBack={pop} />;
        if (o.kind === "franchise") {
          const f = data.franchises.find((x) => x.id === o.id && x.deletedAt === null);
          if (!f) return null;
          return (
            <FranchiseView
              key={key}
              data={data}
              franchise={f}
              onBack={pop}
              onOpen={handlers.onOpen}
              onRename={(title) => commit({ franchises: [{ ...f, title, updatedAt: nowIso() }] })}
              onDelete={() => {
                const now = nowIso();
                const works = data.works.filter((w) => w.franchiseId === f.id).map((w) => ({ ...w, franchiseId: null, updatedAt: now }));
                commit({ franchises: [{ ...f, deletedAt: now, updatedAt: now }], works });
                pop();
                showToast("親作品を消しました（作品は残っています）");
              }}
            />
          );
        }
        if (o.kind === "person") {
          const p = data.people.find((x) => x.id === o.id && x.deletedAt === null);
          if (!p) return null;
          return (
            <PersonView
              key={key}
              data={data}
              person={p}
              onRecord={log => push({ kind: "log", workId: log.workId, logId: log.id })}
              onBack={pop}
              onOpen={handlers.onOpen}
              onRename={(name) => commit({ people: [{ ...p, name, updatedAt: nowIso() }] })}
              onSetImage={(imageUrl) => { void commit({ people: [{ ...p, imageUrl, updatedAt: nowIso() }] }).then((ok) => { if (ok) showToast(imageUrl ? "画像を入れました" : "画像を外しました"); }); }}
              onDelete={() => setRemovePerson(p)}
            />
          );
        }
        if (o.kind === "settings")
          return (
            <SettingsView
              key={key}
              data={data}
              today={today}
              persisted={persisted}
              enabledMedia={enabledMedia}
              onToggleMedium={toggleEnabledMedium}
              onBack={pop}
              onReplace={async (d) => {
                // 古いバックアップでLIVEに購入情報が付いていたら、映像作品へ移してから入れる（v0.20.0）
                const s = splitLiveDiscs(d.works, nowIso());
                const split = s.updated.length > 0 ? applyChanges(d, { works: [...s.created, ...s.updated] }) : d;
                // 古いバックアップのマンガの読む手段（紙・電子）も、今の選択肢にそろえる（v1.0.0）
                const access = convertMangaAccess(split.works, nowIso());
                const next = access.length > 0 ? applyChanges(split, { works: access }) : split;
                await replaceAll(next);
                setData(next);
              }}
              onAdd={async (d) => {
                const s = splitLiveDiscs(applyChanges(data, d).works, nowIso());
                const changes = s.updated.length > 0 ? { ...d, works: [...(d.works ?? []), ...s.created, ...s.updated] } : d;
                await putRecords(changes);
                setData((cur) => applyChanges(cur, changes));
              }}
              showToast={showToast}
              onFetchMangaInfo={async () => {
                const targets = data.works.filter(needsMangaInfo);
                if (targets.length === 0) return showToast("入れるものはありません");
                const media = await fetchAnilistByIds(Array.from(new Set(targets.map((w) => w.externalIds.anilist!))));
                const r = mergeMangaInfo(targets, data.people, media, nowIso());
                if (r.works.length === 0) return showToast("AniListに作者・完結した日がありませんでした");
                const ok = await commit({ works: r.works, people: r.created });
                if (ok) showToast(`${r.works.length}作品に作者・完結した日を入れました（人物を${r.created.length}人追加）`);
              }}
              onRefreshExternal={async () => {
                const n = await refreshExternal(data.works, true);
                showToast(n > 0 ? `${n}作品の情報を確かめました` : "AniListとつながった作品はありません");
              }}
            />
          );
        if (o.kind === "pickMedium")
          return (
            <div key={key} className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && pop()}>
              <div className="sheet" role="dialog" aria-label="何を登録しますか">
                <div className="sheet-head">
                  <button type="button" hidden data-dismiss onClick={pop} />
                  <h2>何を登録しますか</h2>
                </div>
                <div className="medium-grid">
                  {visibleMedia(enabledMedia).map((m) => (
                    <button key={m} type="button" className="medium-btn" onClick={() => setStack((s) => [...s.slice(0, -1), { kind: "editor", workId: null, medium: m }])}>
                      {MEDIUM_LABEL[m]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          );
        if (o.kind === "editor") {
          const w = o.workId ? workById(o.workId) : null;
          return (
            <WorkEditor
              key={key}
              work={w}
              initialMedium={o.medium ?? defaultMedium}
              today={today}
              data={data}
              pick={o.pick ?? null}
              focusLatest={o.focusLatest}
              media={visibleMedia(enabledMedia)}
              onCancel={pop}
              onDelete={w ? () => setConfirmDelete(w) : undefined}
              onSave={async (work, firstLogs, created) => {
                if (!await commit({ works: [work], logs: firstLogs, franchises: created.franchises, people: created.people })) return;
                pop();
                showToast(w ? "保存しました" : `${work.title}を登録しました`);
              }}
            />
          );
        }
        if (o.kind === "log") {
          const w = workById(o.workId);
          const log = data.logs.find((l) => l.id === o.logId && l.deletedAt === null);
          if (!w || w.deletedAt !== null || !log) return null;
          return (
            <LogDetail
              key={key}
              work={w}
              log={log}
              guests={personNames(data, log.personIds ?? [])}
              logs={data.logs}
              today={today}
              onBack={pop}
              onEdit={() => setSheet({ workId: w.id, log, newKind: log.kind })}
              onAddLog={() => setSheet({ workId: w.id, log: null, newKind: "view" })}
              onOpenWork={() => push({ kind: "detail", workId: w.id })}
              onOpenLog={(next) => setStack((current) => [...current.slice(0, -1), { kind: "log", workId: w.id, logId: next.id }])}
            />
          );
        }
        const w = workById(o.workId);
        if (!w || w.deletedAt !== null) return null;
        return (
          <WorkDetail
            key={key}
            work={w}
            logs={data.logs.filter((l) => l.workId === w.id && l.deletedAt === null)}
            franchise={w.franchiseId ? data.franchises.find((f) => f.id === w.franchiseId && f.deletedAt === null) ?? null : null}
            people={w.personIds.map((id) => data.people.find((p) => p.id === id && p.deletedAt === null)).filter((p): p is NonNullable<typeof p> => !!p)}
            onOpenFranchise={(f) => push({ kind: "franchise", id: f.id })}
            onOpenPerson={(p) => push({ kind: "person", id: p.id })}
            linkedWorks={
              w.medium === "video"
                ? { label: "関連LIVE", works: w.relatedLiveIds.map((id) => data.works.find((x) => x.id === id && x.deletedAt === null)).filter((x): x is Work => !!x) }
                : w.medium === "live"
                  ? { label: "円盤", works: discsOfLive(data.works, w.id) }
                  : null
            }
            onOpenWork={(x) => push({ kind: "detail", workId: x.id })}
            today={today}
            onBack={pop}
            onEdit={() => push({ kind: "editor", workId: w.id, medium: w.medium })}
            onStep={(x) => step(x)}
            onAddLog={(kind, finish) => setSheet({ workId: w.id, log: null, newKind: kind, finish })}
            onEditLog={(log) => push({ kind: "log", workId: w.id, logId: log.id })}
            onSetStatus={(s) => setStatus(w, s)}
            onDelete={() => setConfirmDelete(w)}
            onPickVolumes={(mode) => pickVolumes(w, mode)}
            onToggleHomePick={() => toggleHomePick(w)}
            onNewVolume={() => newVolume(w)}
            onAddRerun={() => {
              // 済の作品なら2周目以降として最初から。済でなければ1周目のまま（今期のアニメと「現在」に出す）
              const next = addCurrentRerun(w, today);
              void commit({ works: [next] }).then((ok) => {
                if (ok) showToast(next.rounds > w.rounds ? `今期の再放送を足しました（${next.rounds}周目）` : "今期の再放送を足しました", 5000, { label: "取り消す", onClick: () => commit({ works: [{ ...w, updatedAt: nowIso() }] }) });
              });
            }}
            onSetCover={(change) => setCover(w, change)}
            onStartAgain={() => {
              commit({ works: [startAgain(w)] });
              showToast(w.medium === "manga" ? "読みかけに戻しました（記録は残っています）" : "続きに戻しました（記録は残っています）", 4000, { label: "取り消す", onClick: () => commit({ works: [{ ...w, updatedAt: nowIso() }] }) });
            }}
          />
        );
      })}

      {sheet && sheetWork && (
        <LogSheet
          people={data.people}
          work={sheetWork}
          logs={data.logs}
          log={sheet.log}
          today={today}
          newKind={sheet.newKind}
          onClose={() => setSheet(null)}
          onSave={(log, photos, removedIds, created) => saveLog(sheetWork, log, sheet.log === null, sheet.finish === true, photos, removedIds, created)}
          onDelete={(log) => {
            void (async () => {
              const photos = (await Promise.all((log.photoIds ?? []).map((id) => getPhoto(id)))).filter((p): p is StoredPhoto => !!p);
              const removed = { ...log, deletedAt: nowIso() };
              const updated = afterView(sheetWork, data.logs, removed, false);
              if (!await commit({ works: [{ ...updated, updatedAt: nowIso() }], logs: [removed] })) return;
              for (const id of log.photoIds ?? []) await deletePhoto(id).catch(() => undefined);
              setSheet(null);
              if (top?.kind === "log" && top.logId === log.id) pop();
              showToast("記録を削除しました", 5000, { label: "取り消す", onClick: () => { void (async () => { await putPhotos(photos); await commit({ works: [{ ...sheetWork, updatedAt: nowIso() }], logs: [log] }); })(); } });
            })();
          }}
        />
      )}
      {volSheet && workById(volSheet.workId) && (
        <VolumePickSheet
          work={workById(volSheet.workId)!}
          mode={volSheet.mode}
          storeCandidates={storeCandidates(data.works)}
          onClose={() => setVolSheet(null)}
          onConfirm={(nums, shape) => confirmVolumes(workById(volSheet.workId)!, volSheet.mode, nums, shape)}
        />
      )}
      {pendingTab && <ConfirmSheet title="入力を破棄" message="保存していない入力を破棄して一覧に戻りますか？"
        confirmLabel="破棄" danger onConfirm={() => showList(pendingTab)} onClose={() => setPendingTab(null)} />}
      {removePerson && <ConfirmSheet
        title="人物を削除"
        message={`「${removePerson.name}」を人物一覧と関連付けから外します。作品・記録・写真は残ります。`}
        confirmLabel="削除する" danger onClose={() => setRemovePerson(null)}
        onConfirm={async () => {
          if (!await commit(unlinkPerson(data, removePerson.id, nowIso()))) return;
          setRemovePerson(null);
          pop();
          showToast("人物を削除しました");
        }}
      />}
      {confirmDelete && (
        <ConfirmSheet
          title="作品を削除"
          message={`「${confirmDelete.title}」と、その記録をすべて削除します。`}
          confirmLabel="削除する"
          danger
          onConfirm={() => deleteWork(confirmDelete)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
      {toast}
    </div>
  );
}
