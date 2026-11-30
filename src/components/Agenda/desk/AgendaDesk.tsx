import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../../../theme/agendaTokens.css';
import { useAgendaStore } from './agendaStore';
import { buildGroups, ensureSelection, findItem, flatItems, stepSelection } from './deskLogic';
import { useDeskKeys } from './useDeskKeys';
import CardList from './CardList';
import CardDetail from './CardDetail';
import LaunchPanel from './LaunchPanel';
import FeedbackField from './FeedbackField';
import Toast from './Toast';
import { LABEL, LATER_CHOICES, newCardButtons } from './deskActions';
import { KEY_LENGTH, canLog } from './deskTime';
import { logClick } from './agendaApi';
import { canApprove, hasOpenDraft, isQuestion } from './deskLogic';
import { useDeskActions } from './useDeskActions';
import StepRulesPanel from './StepRulesPanel';
import { useWindowFocus } from '../../../hooks/useWindowFocus';
import { watchFocusLink } from './focusLink';
import TodayView from './TodayView';
import { FocusDetail, MeetingDetail, PlanItemDetail } from './PlanItemDetail';
import { ensureToday, stepToday } from './todayLogic';
import { useDayStore, useToday } from './useTodayData';
import { isRowView, type CardView } from './agendaStore';
import LaterView from './LaterView';
import OverviewView, { OverviewHeader } from './OverviewView';
import OverviewBoard from './OverviewBoard';
import HistoryView from './HistoryView';
import { SleepingDetail, type DetailHome } from './PlanItemDetail';
import { todayDate, useLater, useOverview, useWeekMinutes } from './useRowViews';
import { useListsStore } from '../../../stores/listsStore';
import type { ViewId } from '../../Layout/views';

interface Props {
  /** Open Drip's Review on today (the logged time is there). */
  onReview?: () => void;
  /** Overview's Board is Plan's board: its Start on goes to Now, its new list opens the window. */
  onNavigate?: (view: ViewId) => void;
  onCreateList?: () => void;
}

/**
 * The Agenda desk (variant B, the work desk): views, grouped list, detail, and (M3) the actions of a new card, Undo, the launch panel, the idea line and Refresh. Three panels while the
 * container is wider than 760 px, one panel (list or detail with a back button) below. Data and polling come from
 * the Agenda store; every write goes through `useDeskActions` (one click line per action, key or mouse).
 */
export default function AgendaDesk({ onReview, onNavigate, onCreateList }: Props) {
  const now = useAgendaStore(s => s.now);
  const offline = useAgendaStore(s => s.now === null && s.error !== null);
  const rules = useAgendaStore(s => s.rules);
  const [rulesOpen, setRulesOpen] = useState(false);
  // key hints are only honest while the window has keyboard focus (look rule 6)
  const focused = useWindowFocus();
  const view = useAgendaStore(s => s.view);
  const search = useAgendaStore(s => s.search);
  const selectedId = useAgendaStore(s => s.selectedId);
  const [pane, setPane] = useState<'list' | 'detail'>('list');
  const searchRef = useRef<HTMLInputElement>(null);
  const ideaRef = useRef<HTMLInputElement>(null);

  useEffect(() => { void useAgendaStore.getState().connect(); }, []);
  // a card's focus that was saved while the desk was closed (Now) still gets its link
  useEffect(() => { watchFocusLink(); }, []);

  // Today, Later and Overview are lists of rows (cards, plan items, meetings); the selected row is its key
  const inRows = isRowView(view);
  const todayKey = useAgendaStore(s => s.todayKey);
  const today = useToday();
  const later = useLater();
  const overview = useOverview();
  const overviewMode = useAgendaStore(s => s.overviewMode);
  const collapsed = useAgendaStore(s => s.overviewCollapsed);
  const lists = useListsStore(s => s.lists);
  const week = useWeekMinutes();
  const loggedMinutes = Object.values(week).reduce((n, m) => n + m, 0);
  const groupByList = useAgendaStore(s => s.overviewGroupByList);
  const onlyWithTask = useAgendaStore(s => s.overviewOnlyWithTask);
  const inBoard = view === 'overview' && overviewMode === 'board';
  const inHistory = view === 'history';
  const rows = view === 'later' ? later.rows : view === 'overview' ? overview.rows : today.rows;
  const planLoaded = useDayStore(s => s.planLoaded);
  // the Overview shows the plan with the Agenda server off too (its cards come when it answers)
  const rowsLoaded = view === 'today' ? today.loaded : planLoaded && (view === 'overview' || now !== null || offline);
  const todayRowsRef = useRef(rows);
  const prevRows = useRef(rows);
  todayRowsRef.current = rows;

  const groups = useMemo(() => buildGroups(now, view, search), [now, view, search]);
  const items = useMemo(() => flatItems(groups), [groups]);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // First data: select the first row. Later the store keeps the selection by id (typing in the search never moves it).
  useEffect(() => {
    const st = useAgendaStore.getState();
    if (now && st.selectedId === null && items.length) st.select(items[0].id);
  }, [now, items]);

  // Today: the selected row by key. First data selects the first row; a row that left (Done, Move, a card that was answered) hands the selection to the row that took its place.
  useEffect(() => {
    if (!inRows || !rowsLoaded || inBoard) return;
    const prev = prevRows.current;
    prevRows.current = rows;
    if (rows.length === 0) return;
    if (todayKey !== null && rows.some(r => r.key === todayKey)) return;
    const at = todayKey === null ? -1 : prev.findIndex(r => r.key === todayKey);
    const next = at < 0 ? rows[0].key : rows[Math.min(at, rows.length - 1)].key;
    useAgendaStore.getState().selectToday(next);
  }, [inRows, rowsLoaded, inBoard, rows, todayKey]);

  const move = useCallback((dir: 1 | -1) => {
    const st = useAgendaStore.getState();
    if (st.view === 'history') return; // History is read, not stepped through
    if (isRowView(st.view)) {
      if (st.view === 'overview' && st.overviewMode === 'board') return;
      const key = stepToday(todayRowsRef.current, st.todayKey, dir);
      if (key !== st.todayKey) st.selectToday(key);
      return;
    }
    const id = stepSelection(itemsRef.current, st.selectedId, dir);
    if (id !== st.selectedId) st.select(id);
  }, []);

  // The views live in the sidebar now (it sets `view` in the store and sends a `view` command): a new view starts with an empty search, keeps the selected card when it is in the list, and shows the list.
  const showView = useCallback(() => {
    const st = useAgendaStore.getState();
    st.setSearch('');
    if (isRowView(st.view)) st.selectToday(ensureToday(todayRowsRef.current, st.todayKey));
    else st.select(ensureSelection(flatItems(buildGroups(st.now, st.view)), st.selectedId));
    setPane('list');
  }, []);

  // Undo brought a card back: show it again in Waiting on you, selected
  const onUndone = useCallback((id: number) => {
    const st = useAgendaStore.getState();
    st.setView('waiting');
    st.setSearch('');
    st.select(id);
  }, []);
  const actions = useDeskActions(onUndone);

  // The Board's opened item can start a session too: the desk is on screen (so the button shows), and answers the request.
  useEffect(() => {
    useAgendaStore.getState().setSessionReady(true);
    return () => useAgendaStore.getState().setSessionReady(false);
  }, []);
  const sessionRequest = useAgendaStore(s => s.sessionRequest);
  const sessionFromItem = actions.sessionFromItem;
  useEffect(() => {
    if (!sessionRequest) return;
    useAgendaStore.getState().clearSession();
    void sessionFromItem(sessionRequest.itemId);
  }, [sessionRequest, sessionFromItem]);

  // What the sidebar asks for (views, Feedback, Step rules): done once here, whichever screen the click came from.
  const command = useAgendaStore(s => s.command);
  const openFeedback = actions.openFeedback;
  useEffect(() => {
    if (!command || command.kind === 'classic') return;
    useAgendaStore.getState().clearCommand();
    if (command.kind === 'view') showView();
    else if (command.kind === 'feedback') openFeedback(null);
    else if (command.kind === 'rules') { void logClick(null, LABEL.stepRules); setRulesOpen(true); }
  }, [command, showView, openFeedback]);

  const todayRow = inRows && !inBoard ? rows.find(r => r.key === todayKey) ?? null : null;
  const home: DetailHome = view === 'later' ? 'Later' : view === 'overview' ? 'Overview' : 'Today';
  const item = findItem(now, inRows && (!todayRow || todayRow.kind !== 'card') ? null : selectedId);
  // a card that sleeps has no buttons of a new card (its detail is `SleepingDetail`)
  const card = item?.kind === 'card' && item.card.state !== 'snoozed' ? item.card : null;
  const idle = card !== null && !actions.busyIds.includes(card.id);
  const btn = newCardButtons(idle ? card : null);
  // draft, question and stuck keys (M4): only for an idle card, and E / R only outside Edit
  const live = idle && card ? card : null;
  const draftOpen = !!live && hasOpenDraft(live);
  const stuck = !!live && live.state === 'stuck';
  const chatOk = !!live && !!live.session_id && (draftOpen || stuck || isQuestion(live));

  // Log time (M5): only a card of the Log time view takes the time keys; 1 to 4 choose, 0 is No time, Enter logs, G R opens Review
  const inLog = view === 'log' && !!live && (now?.to_log ?? []).some(c => c.id === live.id);
  const logCard = inLog ? live : null;
  const draft = logCard ? actions.timeOf(logCard.id) : null;
  const openReview = useCallback((id: number | null) => {
    void logClick(id, LABEL.openReview);
    onReview?.();
  }, [onReview]);

  const rootRef = useRef<HTMLDivElement>(null);
  // No time by key (no Undo, the server closes the card for good): the first 0 arms it for 2 s, the second 0 sends it
  const [armedZero, setArmedZero] = useState<number | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (armTimer.current) clearTimeout(armTimer.current); }, []);
  const detailVisible = () => { const d = rootRef.current?.querySelector('.ad-detail'); return !!d && getComputedStyle(d).display !== 'none'; };
  // the card's detail is on screen (also when a view opened it by itself) and the window has focus: the shadow's "opened" mark, first time only
  const { cardOpened } = actions;
  useEffect(() => { if (card && focused && detailVisible()) cardOpened(card); }, [card?.id, focused, pane]); // eslint-disable-line react-hooks/exhaustive-deps
  const paneRef = useRef(pane);
  paneRef.current = pane;
  useDeskKeys({
    next: () => move(1),
    prev: () => move(-1),
    search: () => { searchRef.current?.focus(); searchRef.current?.select(); },
    refresh: () => { if (!useAgendaStore.getState().now?.server?.collecting) void actions.collect(); },
    idea: () => ideaRef.current?.focus(),
    review: view === 'log' ? () => openReview(logCard?.id ?? (item?.kind === 'logged' ? item.id : null))
      : todayRow?.kind === 'meeting' ? () => openReview(null) : undefined,
    card: {
      length: logCard ? n => {
        if (!detailVisible()) return;
        actions.setTime(logCard.id, { len: KEY_LENGTH[n] });
        if (n === 4) setTimeout(() => rootRef.current?.querySelector<HTMLInputElement>('[data-time-custom]')?.focus(), 0);
      } : undefined,
      noTime: logCard ? () => {
        if (!detailVisible()) return;
        if (armedZero === logCard.id) {
          if (armTimer.current) clearTimeout(armTimer.current);
          setArmedZero(null);
          void actions.act(logCard, 'notime');
          return;
        }
        setArmedZero(logCard.id);
        if (armTimer.current) clearTimeout(armTimer.current);
        armTimer.current = setTimeout(() => setArmedZero(null), 2000);
      } : undefined,
      log: logCard && draft && canLog(logCard, draft) ? () => { if (detailVisible()) void actions.logTime(logCard); } : undefined,
      run: btn.run && card ? () => void actions.openLaunch(card, false) : stuck && live ? () => void actions.openLaunch(live, false, LABEL.tryAgain) : undefined,
      other: btn.other && card ? () => void actions.openLaunch(card, true) : undefined,
      seen: btn.close && card ? () => actions.toggleClose(card.id) : undefined,
      closeTo: btn.close && card && actions.closeFor === card.id ? n => void actions.act(card, n === 1 ? 'seen' : 'notmine') : undefined,
      later: btn.later && card ? () => actions.toggleLater(card.id) : undefined,
      laterTo: btn.later && card && actions.laterFor === card.id ? n => void actions.later(card, LATER_CHOICES[n - 1].to) : undefined,
      // never while the card is in Edit, and only when its detail is on screen (narrow window on the list: it is not)
      approve: live && canApprove(live) && actions.mode[live.id] !== 'edit' ? () => { if (detailVisible()) void actions.approve(live); } : undefined,
      edit: live && draftOpen && actions.mode[live.id] !== 'edit' ? () => actions.setMode(live.id, 'edit') : undefined,
      reply: live && draftOpen ? () => actions.setMode(live.id, actions.mode[live.id] === 'reply' ? undefined : 'reply') : undefined,
      chat: chatOk && live ? () => void actions.openChat(live) : undefined,
    },
    back: () => {
      if (actions.laterFor !== null) { actions.closeLater(); return true; }
      if (actions.closeFor !== null) { actions.closeClose(); return true; }
      if (paneRef.current !== 'detail') return false;
      setPane('list');
      return true;
    },
  });

  return (
    <div
      className={`agenda-desk${focused ? '' : ' ad-nohints'}`}
      ref={rootRef}
      data-testid="agenda-desk"
      // a mouse click leaves no focus on a button (keys would stop); a keyboard press keeps it
      onClick={e => { const b = (e.target as HTMLElement).closest('button'); if (b && e.detail > 0) b.blur(); }}
    >
      {inHistory ? (
        <HistoryView />
      ) : inBoard ? (
        <OverviewBoard
          count={overview.count}
          waiting={overview.waiting}
          lists={lists.length}
          loggedMinutes={loggedMinutes}
          onMode={m => useAgendaStore.getState().setOverviewMode(m)}
          onNavigate={v => onNavigate?.(v)}
          onCreateList={() => onCreateList?.()}
        />
      ) : (
      <div className="ad-app" data-pane={pane} data-wide={view === 'overview' ? '' : undefined}>
        {view === 'today' ? (
          <TodayView
            groups={today.groups}
            selectedKey={todayKey}
            capacity={today.capacity}
            loaded={today.loaded}
            offline={offline}
            onSelect={key => { useAgendaStore.getState().selectToday(key); setPane('detail'); }}
          />
        ) : view === 'later' ? (
          <LaterView groups={later.groups} selectedKey={todayKey} loaded={now !== null} offline={offline} onSelect={key => { useAgendaStore.getState().selectToday(key); setPane('detail'); }} />
        ) : view === 'overview' ? (
          <OverviewView
            groups={overview.groups}
            collapsed={collapsed}
            selectedKey={todayKey}
            lists={lists}
            today={todayDate()}
            week={week}
            loaded={now !== null}
            offline={offline}
            header={<OverviewHeader count={overview.count} waiting={overview.waiting} lists={lists.length} loggedMinutes={loggedMinutes} mode={overviewMode} onMode={m => useAgendaStore.getState().setOverviewMode(m)} toolbar={{ groupByList, onlyWithTask, onGroupByList: () => useAgendaStore.getState().toggleOverviewGroupByList(), onOnlyWithTask: () => useAgendaStore.getState().toggleOverviewOnlyWithTask() }} />}
            onSelect={key => { useAgendaStore.getState().selectToday(key); setPane('detail'); }}
            onToggle={key => useAgendaStore.getState().toggleOverviewGroup(key)}
          />
        ) : (
          <CardList
            ref={searchRef}
            view={view as CardView}
            groups={groups}
            selectedId={selectedId}
            search={search}
            loaded={now !== null}
            onSelect={id => { useAgendaStore.getState().select(id); setPane('detail'); }}
            onSearch={text => useAgendaStore.getState().setSearch(text)}
            ideaRef={ideaRef}
            onIdea={actions.addIdea}
            feedback={actions.feedback?.id === null ? { onSave: (t, images) => actions.sendFeedback(null, t, images), onClose: actions.closeFeedback } : null}
          />
        )}
        {todayRow?.kind === 'plan' ? (
          <PlanItemDetail
            row={todayRow}
            onBack={() => setPane('list')}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            home={home}
            actions={{ busy: false, onFocusItem: r => void actions.focusItem(r), onFocusCard: c => void actions.focus(c), onMove: (r, to) => void actions.moveItem(r, to), onDone: r => void actions.doneItem(r), onSession: r => void actions.sessionFromItem(r.item.id), onRun: c => void actions.openLaunch(c, false), onDrop: (c, id) => void actions.dropCard(c, id) }}
          />
        ) : todayRow?.kind === 'focus' ? (
          <FocusDetail row={todayRow} onBack={() => setPane('list')} onPrev={() => move(-1)} onNext={() => move(1)} />
        ) : todayRow?.kind === 'meeting' ? (
          <MeetingDetail row={todayRow} onBack={() => setPane('list')} onPrev={() => move(-1)} onNext={() => move(1)} onReview={() => openReview(null)} />
        ) : todayRow?.kind === 'card' && todayRow.card.state === 'snoozed' ? (
          <SleepingDetail
            card={todayRow.card}
            home={home}
            onBack={() => setPane('list')}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            actions={{ busy: actions.busyIds.includes(todayRow.card.id), onFocusCard: c => void actions.focus(c), onRun: c => void actions.openLaunch(c, false), onToday: c => void actions.later(c, 'today'), onDrop: (c, id) => void actions.dropCard(c, id) }}
          />
        ) : <CardDetail
          item={item}
          view={view}
          now={now}
          onBack={() => setPane('list')}
          onPrev={() => move(-1)}
          onNext={() => move(1)}
          actions={{
            busy: card ? actions.busyIds.includes(card.id) : false,
            onRun: c => void actions.openLaunch(c, false),
            onOther: c => void actions.openLaunch(c, true),
            onAct: (c, kind) => void actions.act(c, kind),
            laterOpenFor: actions.laterFor,
            onLaterOpen: c => actions.toggleLater(c.id),
            onLater: (c, to) => void actions.later(c, to),
            onLaterClose: actions.closeLater,
            closeOpenFor: actions.closeFor,
            onCloseOpen: c => actions.toggleClose(c.id),
            onCloseClose: actions.closeClose,
            onPickFolder: actions.pickFolder,
            onFocus: c => void actions.focus(c),
            onTryAgain: c => void actions.openLaunch(c, false, LABEL.tryAgain),
            onShadow: (c, choice) => void actions.shadow(c, choice),
            onShadowShown: c => actions.shadowShown(c),
            onApprove: c => void actions.approve(c),
            onSave: (c, t) => void actions.saveDraft(c, t),
            onCancelEdit: actions.cancelEdit,
            onReply: (c, t, q) => void actions.reply(c, t, q),
            onChat: c => void actions.openChat(c),
            onCopy: c => void actions.copy(c),
            modeOf: id => actions.mode[id],
            setMode: actions.setMode,
            textOf: k => actions.texts[k],
            setText: actions.setText,
            noticeOf: id => actions.notices[id],
            timeOf: actions.timeOf,
            setTime: actions.setTime,
            onLog: c => void actions.logTime(c),
            onReview: openReview,
            noTimeArmed: armedZero,
          }}
        />}
      </div>
      )}
      {actions.launch ? (
        <LaunchPanel
          key={actions.launch.card.id}
          card={actions.launch.card}
          preview={actions.launch.preview}
          busy={actions.busyIds.includes(actions.launch.card.id)}
          onClose={actions.closeLaunch}
          defaultMode={actions.launch.mode}
          onRun={(text, folder, reason, mode) => void actions.startRun(text, folder, reason, mode)}
        />
      ) : null}
      {rulesOpen && rules ? <StepRulesPanel rules={rules} onClose={() => setRulesOpen(false)} /> : null}
      {actions.why ? (
        <div className="ad-why" role="group" aria-label="Why">
          <FeedbackField key={actions.why.id} variant="why" cardId={actions.why.id} onSave={t => actions.sendReason(actions.why!.id, t)} onClose={actions.closeWhy} />
        </div>
      ) : null}
      <Toast toast={actions.toast} onUndo={(id, a) => void actions.undo(id, a)} onReview={() => openReview(null)} />
    </div>
  );
}
