import TodaysThree from './TodaysThree';

export interface CloseDayAsideProps {
  /**
   * Whether the selected date is today. Plan's Today column is not date-specific,
   * so the Today triage renders only for today's review.
   */
  isToday: boolean;
  /** A day locked by an earlier End day: shown as `Day ended` with its saved line, read-only. */
  locked: boolean;
  savedReflection: string | null;
}

/**
 * The Review aside: `Close the day · Optional`. Today's triage only (C1 removed
 * the tomorrow line, the reflection draft and End day). A day locked earlier
 * keeps its `Day ended` state and saved reflection; nothing here gates logging.
 * A past day that was not locked renders nothing.
 */
export default function CloseDayAside({ isToday, locked, savedReflection }: CloseDayAsideProps) {
  // A past day that was never locked has nothing to show here (only the heading would be left)
  if (!isToday && !locked) return null;
  return (
    <aside
      aria-label="Close the day"
      className="w-[280px] wide:w-[300px] shrink-0 px-5 py-6 border-l border-drip-elevated flex flex-col gap-3 overflow-y-auto"
    >
      <div className="flex items-center gap-2.5 now-label text-txt-muted">
        <h2 className="now-label">Close the day</h2>
        <span aria-hidden className="flex-1 border-t border-drip-elevated" />
        Optional
      </div>

      {isToday && <TodaysThree />}

      {locked && (
        <div className="flex flex-col gap-1.5 mt-2.5">
          <span className="now-label text-txt-muted">One line on today</span>
          <p data-testid="saved-reflection" className="font-display text-[13.5px] text-txt-secondary whitespace-pre-wrap min-h-[40px]">
            {savedReflection || <span className="text-txt-dim">No reflection saved</span>}
          </p>
        </div>
      )}

      <div className="flex-1" />

      {locked && (
        <div className="h-[44px] shrink-0 flex items-center justify-center border border-drip-elevated rounded-md font-display text-[13px] text-txt-muted">
          Day ended
        </div>
      )}
    </aside>
  );
}
