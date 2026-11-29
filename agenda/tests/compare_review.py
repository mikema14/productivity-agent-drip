#!/usr/bin/env python3
"""History's day totals against Review's tracked figure, day by day, on a COPY of Drip's database (never the real file):
  sqlite3 -readonly "$HOME/Library/Application Support/drip/productivity.db" ".backup /tmp/copy.db"
  python3 agenda/tests/compare_review.py /tmp/copy.db 2026-11-16 2026-11-23
Review's figure is computed with the queries of src/services/db.ts that logStore.loadDay uses (getSessions: date(start_at) = date(?),
getAdhocEntries: date = ?, getCalendarProposals: dismissed = 0) and reviewLogic.logSummary (everything but breaks). Prints one line per
day and exits 1 on any difference."""
import sqlite3, sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import drip_v2 as d  # noqa: E402


def review_tracked(conn, day: str) -> int:
    q = lambda sql: conn.execute(sql, (day,)).fetchone()[0]
    return (q("SELECT COALESCE(SUM(duration_minutes), 0) FROM pomodoro_sessions WHERE date(start_at) = date(?) AND COALESCE(source, 'pomodoro') != 'break'")
            + q("SELECT COALESCE(SUM(duration_minutes), 0) FROM adhoc_entries WHERE date = ?")
            + q("SELECT COALESCE(SUM(duration_minutes), 0) FROM calendar_proposals WHERE date = ? AND dismissed = 0"))


def main(db: str, weeks: list[str]) -> int:
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    bad = 0
    for week in weeks:
        h = d.history_view(conn, week)
        for day in h["days"]:
            r = review_tracked(conn, day["date"])
            bad += r != day["minutes"]
            print(f"{day['date']}  History {day['minutes']:4d}  Review {r:4d}  {'ok' if r == day['minutes'] else 'DIFF'}")
        print(f"week {week}: History {h['totals']['logged_minutes']} min, Review {sum(review_tracked(conn, x['date']) for x in h['days'])} min")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2:]))
