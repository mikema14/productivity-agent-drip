import { useState } from 'react';
import type { ListItem } from '../../types';
import BillableToggle from '../shared/BillableToggle';
import LogTimeModal, { type LogTimeMode } from './LogTimeModal';
import { useTimerStore } from '../../stores/timerStore';
import { useLogStore } from '../../stores/logStore';
import { useAgendaStore } from '../Agenda/desk/agendaStore';

interface TaskDetailInlineProps {
  item: ListItem;
  isFolderList: boolean;
  /** The parent list's own task ID, which wins over the item's (same rule as TimerTaskList). */
  listTaskId?: string | null;
  onUpdate: (id: string, updates: Partial<ListItem>) => Promise<void>;
  onClose: () => void;
}

export default function TaskDetailInline({ item, listTaskId, onUpdate, onClose }: TaskDetailInlineProps) {
  const [title, setTitle] = useState(item.title);
  const [taskId, setTaskId] = useState(item.task_id || '');
  const [description, setDescription] = useState(item.description || '');
  const [showLogModal, setShowLogModal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const sessionReady = useAgendaStore(s => s.sessionReady);
  const timerStatus = useTimerStore(s => s.status);
  const startFocus = useTimerStore(s => s.startFocus);
  const setIntention = useTimerStore(s => s.setIntention);
  const setDurationMinutes = useTimerStore(s => s.setDurationMinutes);

  // The list's task ID wins over the item's, matching TimerTaskList's resolution.
  // Use the live field values so an unsaved edit is still what gets acted on.
  const resolvedTaskId = listTaskId || taskId.trim() || null;
  const resolvedTitle = title.trim() || item.title;
  const isBillable = item.billable !== 0;
  const sessionRunning = timerStatus !== 'idle';

  const handleStartSession = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setActionError(null);

    // startFocus has no guard of its own — starting over a live session would
    // silently discard its elapsed time.
    if (useTimerStore.getState().status !== 'idle') return;

    // Use the configured focus length. The store's own durationMinutes is just
    // whatever the Timer's picker was last left at, so it can't be trusted here.
    let focusMinutes = 25;
    try {
      focusMinutes = parseInt(await window.timerAPI.getSettings('pomodoroFocus') || '25', 10) || 25;
    } catch {
      // keep the 25 fallback
    }

    // Re-check after the await.
    if (useTimerStore.getState().status !== 'idle') return;

    // startFocus reads durationMinutes off the store, so set it first — this also
    // keeps the Timer view's ring and picker in agreement with the real timer.
    if (useTimerStore.getState().durationMinutes !== focusMinutes) {
      setDurationMinutes(focusMinutes);
    }

    // The intention becomes the session's comment, and it persists between
    // sessions — so always set it rather than inheriting a stale one.
    setIntention(resolvedTitle);
    await startFocus(resolvedTaskId || undefined, isBillable);

    if (useTimerStore.getState().status === 'focus') {
      window.timerAPI.showNotification('Focus session started', `${focusMinutes}m · ${resolvedTitle}`);
    } else {
      setActionError('Could not start the timer');
    }
  };

  const handleLogSubmit = async (
    mode: LogTimeMode,
    values: { durationMinutes: number; date: string; comment: string | null }
  ) => {
    const payload = {
      date: values.date,
      durationMinutes: values.durationMinutes,
      title: resolvedTitle,
      taskId: resolvedTaskId,
      comment: values.comment,
      billable: isBillable,
    };

    if (mode === 'local') {
      await useLogStore.getState().addManualEntry(payload);
      window.timerAPI.showNotification('Added to Daily Log', `${values.durationMinutes}m · ${resolvedTitle}`);
      return;
    }

    const result = await useLogStore.getState().logEntryNow(payload);
    if (!result.success) {
      throw new Error(`Saved to Daily Log, but not sent to Easy Project: ${result.error}`);
    }
    window.timerAPI.showNotification('Time logged', `${values.durationMinutes}m · task ${resolvedTaskId}`);
  };

  const saveTitle = () => {
    if (title.trim() && title !== item.title) {
      onUpdate(item.id, { title: title.trim() });
    }
  };

  const saveTaskId = () => {
    const val = taskId.trim() || null;
    if (val !== (item.task_id || null)) {
      onUpdate(item.id, { task_id: val });
    }
  };

  const saveDescription = () => {
    if (description !== (item.description || '')) {
      onUpdate(item.id, { description: description || null });
    }
  };

  return (
    <div className="mx-1 mb-2 p-3 rounded-md bg-drip-surface border border-drip-border space-y-3 animate-fade-in">
      {/* Title */}
      <div className="flex items-center gap-2">
        <input
          value={title}
          onChange={e => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={e => e.key === 'Enter' && saveTitle()}
          className="flex-1 bg-transparent text-sm font-medium text-txt-primary border-b border-transparent focus:border-accent/50 outline-none transition-colors"
        />
        <button onClick={onClose} className="text-txt-muted hover:text-txt-secondary p-0.5">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M4 10l6-6M10 10L4 4" />
          </svg>
        </button>
      </div>

      {/* Task ID */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-txt-muted font-medium w-16 shrink-0">Task ID</span>
        <input
          value={taskId}
          onChange={e => setTaskId(e.target.value)}
          onBlur={saveTaskId}
          onKeyDown={e => e.key === 'Enter' && saveTaskId()}
          placeholder="e.g. 673129"
          className="flex-1 bg-transparent border border-drip-border rounded-lg px-2 py-1 text-xs font-mono text-txt-primary placeholder-txt-dim outline-none focus:ring-1 focus:ring-accent/30 transition-all"
        />
      </div>

      {/* Description */}
      <div>
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          onBlur={saveDescription}
          placeholder="Add a description..."
          rows={3}
          className="w-full bg-transparent border border-drip-border rounded-lg px-3 py-2 text-sm text-txt-primary placeholder-txt-dim resize-y outline-none focus:ring-1 focus:ring-accent/30 transition-all"
        />
      </div>

      {/* Actions + Billable — wraps rather than overflowing a narrow column */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={handleStartSession}
            disabled={sessionRunning}
            title={sessionRunning ? 'A session is already running — open Timer to manage it' : 'Start a focus session for this task'}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-accent/10 text-accent-tx rounded-lg hover:bg-accent/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
              <path d="M2 1l7 4-7 4z" />
            </svg>
            {sessionRunning ? 'Running' : 'Start'}
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setActionError(null); setShowLogModal(true); }}
            title="Log time spent on this task"
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-transparent border border-drip-border text-txt-secondary rounded-lg hover:bg-drip-elevated transition-colors"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="5" cy="5" r="4" />
              <path d="M5 3v2.2l1.5 1" />
            </svg>
            Log
          </button>
          {sessionReady ? (
            <button
              onClick={(e) => { e.stopPropagation(); useAgendaStore.getState().requestSession(item.id); }}
              title="Start a Claude session on this item (plan mode by default)"
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-transparent border border-drip-border text-txt-secondary rounded-lg hover:bg-drip-elevated transition-colors"
            >
              Session
            </button>
          ) : null}
        </div>
        <BillableToggle
          checked={isBillable}
          onChange={(v) => onUpdate(item.id, { billable: v ? 1 : 0 })}
          size="sm"
        />
      </div>

      {actionError && (
        <div className="px-3 py-2 text-xs bg-alert/10 border border-alert/20 text-alert rounded-lg">
          {actionError}
        </div>
      )}

      {showLogModal && (
        <LogTimeModal
          taskTitle={resolvedTitle}
          taskId={resolvedTaskId}
          billable={isBillable}
          onClose={() => setShowLogModal(false)}
          onSubmit={handleLogSubmit}
        />
      )}
    </div>
  );
}
