import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../../../theme/agendaTokens.css';
import { useAgendaStore } from './agendaStore';
import { buildGroups, ensureSelection, findItem, flatItems, stepSelection } from './deskLogic';
import { useDeskKeys } from './useDeskKeys';
import CardList from './CardList';
import CardDetail from './CardDetail';
import LaunchPanel from './LaunchPanel';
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
import { useToday } from './useTodayData';
import type { CardView } from './agendaStore';

interface Props {
  /** Open Drip's Review on today (the logged time is there). */
  onReview?: () => void;
}

/**
 * The Agenda desk (variant B, the work desk): views, grouped list, detail, and (M3) the actions of a new card, Undo, the launch panel, the idea line and Refresh. Three panels while the
 * container is wider than 760 px, one panel (list or detail with a back button) below. Data and polling come from
 * the Agenda store; every write goes through `useDeskActions` (one click line per action, key or mouse).
 */
export default function AgendaDesk({ onReview }: Props) {
  const now = useAgendaStore(s => s.now);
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

  const inToday = view === 'today';
  const todayKey = useAgendaStore(s => s.todayKey);
  const today = useToday();
  const todayRowsRef = useRef(today.rows);
  const prevRows = useRef(today.rows);
  todayRowsRef.current = today.rows;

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
    if (!inToday || !today.loaded) return;
    const prev = prevRows.current;
    prevRows.current = today.rows;
    if (today.rows.length === 0) return;
    if (todayKey !== null && today.rows.some(r => r.key === todayKey)) return;
    const at = todayKey === null ? -1 : prev.findIndex(r => r.key === todayKey);
    const next = at < 0 ? today.rows[0].key : today.rows[Math.min(at, today.rows.length - 1)].key;
    useAgendaStore.getState().selectToday(next);
  }, [inToday, today.loaded, today.rows, todayKey]);

  const move = useCallback((dir: 1 | -1) => {
    const st = useAgendaStore.getState();
    if (st.view === 'today') {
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
    if (st.view === 'today') st.selectToday(ensureToday(todayRowsRef.current, st.todayKey));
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

  const todayRow = inToday ? today.rows.find(r => r.key === todayKey) ?? null : null;
  const item = findItem(now, todayRow && todayRow.kind !== 'card' ? null : selectedId);
  const card = item?.kind === 'card' ? item.card : null;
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
      seen: btn.seen && card ? () => void actions.act(card, 'seen') : undefined,
      later: btn.later && card ? () => actions.toggleLater(card.id) : undefined,
      laterTo: btn.later && card && actions.laterFor === card.id ? n => void actions.later(card, LATER_CHOICES[n - 1].to) : undefined,
      dismiss: btn.dismiss && card ? () => void actions.act(card, 'dismiss') : undefined,
      feedback: card ? () => actions.openFeedback(card.id) : undefined,
      // never while the card is in Edit, and only when its detail is on screen (narrow window on the list: it is not)
      approve: live && canApprove(live) && actions.mode[live.id] !== 'edit' ? () => { if (detailVisible()) void actions.approve(live); } : undefined,
      edit: live && draftOpen && actions.mode[live.id] !== 'edit' ? () => actions.setMode(live.id, 'edit') : undefined,
      reply: live && draftOpen ? () => actions.setMode(live.id, actions.mode[live.id] === 'reply' ? undefined : 'reply') : undefined,
      chat: chatOk && live ? () => void actions.openChat(live) : undefined,
    },
    back: () => {
      if (actions.laterFor !== null) { actions.closeLater(); return true; }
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
      <div className="ad-app" data-pane={pane}>
        {inToday ? (
          <TodayView
            groups={today.groups}
            selectedKey={todayKey}
            capacity={today.capacity}
            loaded={today.loaded}
            onSelect={key => { useAgendaStore.getState().selectToday(key); setPane('detail'); }}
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
            feedback={actions.feedback?.id === null ? { onSave: t => actions.sendFeedback(null, t), onClose: actions.closeFeedback } : null}
          />
        )}
        {todayRow?.kind === 'plan' ? (
          <PlanItemDetail
            row={todayRow}
            onBack={() => setPane('list')}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            actions={{ busy: false, onFocusItem: r => void actions.focusItem(r), onFocusCard: c => void actions.focus(c), onMove: (r, to) => void actions.moveItem(r, to), onDone: r => void actions.doneItem(r) }}
          />
        ) : todayRow?.kind === 'focus' ? (
          <FocusDetail row={todayRow} onBack={() => setPane('list')} onPrev={() => move(-1)} onNext={() => move(1)} />
        ) : todayRow?.kind === 'meeting' ? (
          <MeetingDetail row={todayRow} onBack={() => setPane('list')} onPrev={() => move(-1)} onNext={() => move(1)} onReview={() => openReview(null)} />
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
            onFeedback: c => actions.openFeedback(c.id),
            onFocus: c => void actions.focus(c),
            feedbackOpenFor: actions.feedback?.id ?? null,
            onFeedbackSave: (c, text) => actions.sendFeedback(c.id, text),
            onFeedbackClose: actions.closeFeedback,
            onTryAgain: c => void actions.openLaunch(c, false, LABEL.tryAgain),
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
      {actions.launch ? (
        <LaunchPanel
          key={actions.launch.card.id}
          card={actions.launch.card}
          preview={actions.launch.preview}
          busy={actions.busyIds.includes(actions.launch.card.id)}
          onClose={actions.closeLaunch}
          onRun={(text, folder) => void actions.startRun(text, folder)}
        />
      ) : null}
      {rulesOpen && rules ? <StepRulesPanel rules={rules} onClose={() => setRulesOpen(false)} /> : null}
      <Toast toast={actions.toast} onUndo={(id, a) => void actions.undo(id, a)} onReview={() => openReview(null)} />
    </div>
  );
}
