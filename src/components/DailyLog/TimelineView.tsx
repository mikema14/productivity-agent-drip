import { useEffect, useRef, useMemo, useState } from 'react';
import { useTimerStore } from '../../stores/timerStore';
import { useLogStore } from '../../stores/logStore';
import type { LogEntry } from '../../stores/logStore';

interface TimelineViewProps {
  entries: LogEntry[];
}

const HOUR_HEIGHT = 80;

/** Nearest ancestor that actually scrolls vertically, or null. */
function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

export default function TimelineView({ entries }: TimelineViewProps) {
  const { status, sessionStartTime, currentTaskId, intention, remainingSeconds } = useTimerStore();
  const { selectedDate } = useLogStore();
  const timelineRef = useRef<HTMLDivElement>(null);
  const [currentTime, setCurrentTime] = useState(new Date());

  const selectedDateObj = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    return new Date(y, m - 1, d);
  }, [selectedDate]);

  const isToday = useMemo(() => isSameDay(selectedDateObj, new Date()), [selectedDateObj]);

  // Update current time — faster during active session
  useEffect(() => {
    const intervalMs = (status === 'focus' || status === 'break') ? 10000 : 60000;
    const interval = setInterval(() => setCurrentTime(new Date()), intervalMs);
    return () => clearInterval(interval);
  }, [status]);

  // Split entries into scheduled and unscheduled
  const allScheduledEntries = useMemo(() => entries.filter(e => e.startTime), [entries]);

  // Exclude any scheduled entry that overlaps with the current active session/break block.
  // This prevents double-rendering when a just-completed session/break is in the DB
  // while simultaneously being shown as the "live" active block.
  const scheduledEntries = useMemo(() => {
    if ((status === 'focus' || status === 'break') && sessionStartTime) {
      const activeStart = new Date(sessionStartTime).getTime();
      return allScheduledEntries.filter(e =>
        !e.startTime || new Date(e.startTime).getTime() < activeStart
      );
    }
    return allScheduledEntries;
  }, [allScheduledEntries, status, sessionStartTime]);

  const unscheduledEntries = useMemo(() => entries.filter(e => !e.startTime), [entries]);

  // Dynamic hour range
  const { startHour, endHour } = useMemo(() => {
    let minHour = 8;
    let maxHour = 20;

    scheduledEntries.forEach(e => {
      const start = new Date(e.startTime!);
      const h = start.getHours();
      if (h < minHour) minHour = h;
      const endH = h + Math.ceil(e.durationMinutes / 60);
      if (endH > maxHour) maxHour = endH;
    });

    if (isToday) {
      const nowH = new Date().getHours();
      if (nowH < minHour) minHour = nowH;
      if (nowH + 1 > maxHour) maxHour = nowH + 2;
    }

    return {
      startHour: Math.max(0, minHour - 1),
      endHour: Math.min(24, maxHour + 1),
    };
  }, [scheduledEntries, isToday]);

  const totalHours = endHour - startHour;

  // Position helpers
  const getTop = (date: Date) => {
    const h = date.getHours() + date.getMinutes() / 60;
    return (h - startHour) * HOUR_HEIGHT;
  };

  const getHeight = (minutes: number) => {
    return (minutes / 60) * HOUR_HEIGHT;
  };

  // Auto-scroll to current time on mount. The grid sits at its natural height
  // inside the scrolling Review column, so the scroll goes to the nearest
  // scrolling ancestor (the grid itself when it is the one constrained).
  useEffect(() => {
    const grid = timelineRef.current;
    if (!grid || !isToday) return;
    const now = new Date();
    const nowOffset = (now.getHours() - startHour + now.getMinutes() / 60) * HOUR_HEIGHT;
    const target = Math.max(0, nowOffset - 200);
    const scroller = findScrollParent(grid);
    if (!scroller) {
      grid.scrollTop = target;
      return;
    }
    const gridTop = grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = gridTop + target;
  }, [startHour, isToday]);

  const currentTimeTop = getTop(currentTime);

  // Block styling based on entry type/source
  const getBlockClasses = (entry: LogEntry) => {
    const isBreak = entry.source === 'break';
    if (isBreak) return 'bg-break/5 border-break/40';
    if (entry.type === 'calendar') {
      if (entry.isProposal) return 'bg-transparent border-txt-dim border-dashed';
      return 'bg-drip-elevated border-txt-dim';
    }
    if (entry.type === 'adhoc') return 'bg-accent/5 border-accent/30 border-dashed';
    if (entry.logged) return 'bg-accent/15 border-accent/40';
    return 'bg-accent/10 border-accent/30';
  };

  // Text color for duration label
  const getDurationColor = (entry: LogEntry) => {
    if (entry.source === 'break') return 'text-break';
    if (entry.type === 'calendar') return 'text-txt-secondary';
    return 'text-accent-tx';
  };

  return (
    <div className="flex flex-col">
      {/* HOUR TIMELINE — natural height; the Review main column scrolls */}
      <div ref={timelineRef} className="relative">
        <div className="relative" style={{ height: totalHours * HOUR_HEIGHT }}>
          {/* Hour labels + dashed lines */}
          {Array.from({ length: totalHours + 1 }, (_, i) => {
            const hour = startHour + i;
            const top = i * HOUR_HEIGHT;
            return (
              <div key={hour} className="absolute left-0 right-0" style={{ top }}>
                <div className="flex items-start">
                  <span className="w-12 text-right pr-2 text-xs text-txt-dim font-mono -mt-2">
                    {hour.toString().padStart(2, '0')}:00
                  </span>
                  <div className="flex-1 border-t border-dashed border-drip-border" />
                </div>
              </div>
            );
          })}

          {/* Scheduled entry blocks with overlap resolution */}
          {(() => {
            const OVERLAP_GAP = 3;
            const blocks = scheduledEntries.map((entry) => ({
              id: entry.id,
              top: getTop(new Date(entry.startTime!)),
              height: Math.max(getHeight(entry.durationMinutes), 20),
              entry,
            }));

            blocks.sort((a, b) => a.top - b.top);

            // Resolve overlaps
            const adjustedTops: Map<string, number> = new Map();
            for (let i = 0; i < blocks.length; i++) {
              let adjustedTop = blocks[i].top;
              for (let j = 0; j < i; j++) {
                const prevTop = adjustedTops.get(blocks[j].id)!;
                const prevBottom = prevTop + blocks[j].height;
                if (adjustedTop < prevBottom && adjustedTop + blocks[i].height > prevTop) {
                  adjustedTop = Math.max(adjustedTop, prevBottom + OVERLAP_GAP);
                }
              }
              adjustedTops.set(blocks[i].id, adjustedTop);
            }

            return blocks.map(({ id, height, entry }) => {
              const top = adjustedTops.get(id)!;
              const isBreak = entry.source === 'break';

              return (
                <div
                  key={id}
                  className={`absolute left-14 right-4 rounded-md border transition-colors overflow-hidden ${getBlockClasses(entry)}`}
                  style={{ top, height }}
                >
                  <div className="px-2 py-1 flex items-center gap-2 h-full">
                    <span className={`text-xs font-mono font-medium truncate ${getDurationColor(entry)}`}>
                      {entry.durationMinutes}m
                    </span>
                    {isBreak && (
                      <span className="text-xs text-break">Break</span>
                    )}
                    {!isBreak && entry.taskId && (
                      <span data-task-id={entry.taskId} className="text-xs font-mono text-txt-muted">{entry.taskId}</span>
                    )}
                    {!isBreak && entry.type === 'calendar' && (
                      <span className="text-xs text-txt-secondary truncate">{entry.title}</span>
                    )}
                    {!isBreak && entry.type !== 'calendar' && entry.comment && height > 30 && (
                      <span className="text-xs text-txt-secondary truncate">{entry.comment}</span>
                    )}
                    {!isBreak && entry.logged && (
                      <span className="text-xs text-accent-tx ml-auto">&#10003;</span>
                    )}
                  </div>
                </div>
              );
            });
          })()}

          {/* Active session hatched block */}
          {status === 'focus' && isToday && sessionStartTime && (() => {
            const startDate = new Date(sessionStartTime);
            const totalDurationMin = Math.ceil((Date.now() - startDate.getTime()) / 60000 + remainingSeconds / 60);
            const top = getTop(startDate);
            const height = Math.max(getHeight(totalDurationMin), 24);
            const elapsedMin = Math.floor((Date.now() - startDate.getTime()) / 60000);

            return (
              <div
                className="absolute left-14 right-4 rounded-md border border-focus/40 hatched-pattern bg-focus/5 overflow-hidden"
                style={{ top: Math.max(0, top), height }}
              >
                <div className="px-2 py-1 flex items-center gap-2 h-full">
                  <span className="text-xs font-mono text-focus font-medium">
                    {elapsedMin}m
                  </span>
                  {currentTaskId && (
                    <span data-task-id={currentTaskId} className="text-xs font-mono text-txt-muted">{currentTaskId}</span>
                  )}
                  {intention && height > 30 && (
                    <span className="text-xs text-txt-secondary truncate">{intention}</span>
                  )}
                  <span className="text-xs text-focus ml-auto font-mono animate-pulse-subtle">
                    In progress...
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Active break hatched block */}
          {status === 'break' && isToday && sessionStartTime && (() => {
            const startDate = new Date(sessionStartTime);
            const totalDurationMin = Math.ceil((Date.now() - startDate.getTime()) / 60000 + remainingSeconds / 60);
            const top = getTop(startDate);
            const height = Math.max(getHeight(totalDurationMin), 24);
            const elapsedMin = Math.floor((Date.now() - startDate.getTime()) / 60000);

            return (
              <div
                className="absolute left-14 right-4 rounded-md border border-break/40 hatched-pattern-break bg-break/5 overflow-hidden"
                style={{ top: Math.max(0, top), height }}
              >
                <div className="px-2 py-1 flex items-center gap-2 h-full">
                  <span className="text-xs font-mono text-break font-medium">{elapsedMin}m</span>
                  <span className="text-xs text-break">Break</span>
                  <span className="text-xs text-break ml-auto font-mono animate-pulse-subtle">
                    On break...
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Current time: amber NOW tag (Phase 1 pattern) */}
          {isToday && currentTimeTop >= 0 && currentTimeTop <= totalHours * HOUR_HEIGHT && (
            <div className="absolute left-12 right-4 pointer-events-none" style={{ top: currentTimeTop }}>
              <div className="flex items-center gap-1.5 -translate-y-1/2">
                <span className="w-[7px] h-[7px] bg-accent -ml-[3px]" />
                <span className="flex-1 border-t border-accent" />
                <span className="font-mono text-[10px] font-semibold tracking-[0.5px] text-on bg-accent rounded px-1.5 leading-4">
                  NOW {currentTime.getHours().toString().padStart(2, '0')}:{currentTime.getMinutes().toString().padStart(2, '0')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Unscheduled entries */}
      {unscheduledEntries.length > 0 && (
        <div className="flex-none border-t border-drip-elevated p-4">
          <h3 className="now-label text-txt-muted mb-2">
            Unscheduled
          </h3>
          <div className="space-y-2">
            {unscheduledEntries.map((entry) => (
              <div
                key={entry.id}
                className={`rounded-md border px-2 py-1.5 text-xs ${getBlockClasses(entry)}`}
              >
                <div className="flex items-center gap-2">
                  <span className={`font-mono font-medium ${getDurationColor(entry)}`}>
                    {entry.durationMinutes}m
                  </span>
                  {entry.taskId && (
                    <span data-task-id={entry.taskId} className="font-mono text-txt-muted">{entry.taskId}</span>
                  )}
                  <span className="text-txt-primary truncate">{entry.title}</span>
                  {entry.logged && (
                    <span className="text-accent-tx ml-auto">&#10003;</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
