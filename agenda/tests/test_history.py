"""Whole Drip C11: History, one week of time from every source and of closed cards. Time = focus sessions (not breaks) + Review's
own entries + meetings that are not dismissed (accepted or not, as Review counts them), per day and per source, the same total; closed cards = went into done / approved / answered /
dismissed in the week, each once, outcome in words; Steps run unchanged = the sidebar's weekly score; the route and the command
only read. Made-up data on a temp DB, never the real one.

  python3 -m unittest discover -s agenda/tests
"""
import json, sqlite3, sys, threading, unittest, urllib.request, urllib.error
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402
from test_links import Base, issue, SESSIONS, NOW  # noqa: E402

WEEK = "2026-11-23"          # the Monday of NOW (Fri 27 Nov 2026)
PROPOSALS = """CREATE TABLE calendar_proposals (id TEXT PRIMARY KEY, event_uid TEXT, title TEXT, start_at TEXT, end_at TEXT,
  duration_minutes INTEGER, date TEXT, accepted INTEGER DEFAULT 0, dismissed INTEGER DEFAULT 0, task_id TEXT)"""


class History(Base):
    def setUp(self):
        super().setUp()
        c = sqlite3.connect(self.db)
        c.executescript(SESSIONS + ";" + PROPOSALS)
        c.commit()
        c.close()

    def hist(self, week=WEEK):
        return self.cli("history", "--week", week) if week else self.cli("history")

    def counts(self):
        c = sqlite3.connect(self.db)
        try:
            return {t: c.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
                    for (t,) in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()}
        finally:
            c.close()

    def put_time(self):
        c = sqlite3.connect(self.db)
        c.executemany("INSERT INTO pomodoro_sessions(id, start_at, duration_minutes, task_id, source) VALUES (?,?,?,?,?)",
                      [("s1", "2026-11-23T12:00:00Z", 25, "1", "pomodoro"), ("s2", "2026-11-23T13:00:00Z", 45, "1", "pomodoro"),
                       ("b1", "2026-11-23T13:50:00Z", 5, None, "break"),               # a break is not time
                       ("s3", "2026-11-25T12:00:00Z", 50, "2", "manual"),
                       ("s4", "2026-11-26T12:00:00Z", 30, "2", "calendar"),
                       ("o1", "2026-11-20T12:00:00Z", 99, "2", "pomodoro"),            # the week before
                       ("o2", "2026-11-30T12:00:00Z", 99, "2", "pomodoro")])           # the week after
        c.executemany("INSERT INTO adhoc_entries(id, date, duration_minutes, task_id, is_todo) VALUES (?,?,?,?,?)",
                      [("a1", "2026-11-24", 60, "3", 0), ("a2", "2026-11-27", 20, None, 0),
                       ("a3", "2026-11-24", 40, None, 1),                              # a to-do, not time
                       ("a4", "2026-11-22", 15, None, 0)])                              # Sunday before
        c.executemany("INSERT INTO calendar_proposals(id, event_uid, title, start_at, end_at, duration_minutes, date, accepted, dismissed) VALUES (?,?,?,?,?,?,?,?,?)",
                      [("m1", "u1", "Stand-up", "x", "x", 30, "2026-11-25", 1, 0), ("m2", "u2", "Skipped", "x", "x", 60, "2026-11-25", 0, 0),
                       ("m3", "u3", "Declined", "x", "x", 60, "2026-11-26", 1, 1), ("m4", "u4", "Weekend", "x", "x", 90, "2026-11-29", 1, 0)])
        c.commit()
        c.close()

    def test_1_logged_is_the_three_sources_and_the_days_give_the_same_total(self):
        self.put_time()
        h = self.hist()
        # sessions 25+45+50+30, entries 60+20, meetings 30+60+90 (the unaccepted one counts as in Review; the dismissed one not), no breaks, no to-do, nothing from other weeks
        expected = (25 + 45 + 50 + 30) + (60 + 20) + (30 + 60 + 90)
        self.assertEqual(h["totals"]["logged_minutes"], expected)
        self.assertEqual(sum(d["minutes"] for d in h["days"]), expected)
        self.assertEqual(sum(h["sources"].values()), expected)
        for d in h["days"]:                                                   # each day is split by source, the split adds up
            self.assertEqual(d["minutes"], d["focus"] + d["manual"] + d["meetings"])
        self.assertEqual({k: sum(d[k] for d in h["days"]) for k in ("focus", "manual", "meetings")}, h["sources"])
        self.assertEqual([d["date"] for d in h["days"]], [f"2026-11-{n}" for n in range(23, 30)])
        # Mon 25+45, Tue 60, Wed 50+30+60 (unaccepted meeting), Thu 30, Fri 20, Sat 0, Sun 90
        self.assertEqual([d["minutes"] for d in h["days"]], [70, 60, 140, 30, 20, 0, 90])
        self.assertEqual(h["sources"], {"focus": 70, "manual": 50 + 60 + 20, "meetings": 30 + 30 + 60 + 90})
        # the same number from the raw tables, as the check says
        raw = self.sql("""SELECT (SELECT COALESCE(SUM(duration_minutes), 0) FROM pomodoro_sessions WHERE source != 'break'
                            AND date(start_at, 'localtime') BETWEEN '2026-11-23' AND '2026-11-29')
                         + (SELECT COALESCE(SUM(duration_minutes), 0) FROM adhoc_entries WHERE is_todo = 0 AND date BETWEEN '2026-11-23' AND '2026-11-29')
                         + (SELECT COALESCE(SUM(duration_minutes), 0) FROM calendar_proposals WHERE dismissed = 0
                            AND date BETWEEN '2026-11-23' AND '2026-11-29') AS m""")[0]["m"]
        self.assertEqual(h["totals"]["logged_minutes"] - raw, 0)

    def test_2_an_empty_week_and_a_database_without_the_tables_are_zeros_not_errors(self):
        for week in ("2026-11-02", None):
            h = self.hist(week)
            self.assertTrue(h["ok"], h)
            self.assertEqual((h["totals"]["logged_minutes"], h["totals"]["cards_closed"], h["closed"]), (0, 0, []))
            self.assertEqual(h["totals"]["steps_run_unchanged"], {"good": 0, "total": 0})
            self.assertEqual(len(h["days"]), 7)
        bare = self.tmp / "bare.db"
        sqlite3.connect(bare).close()
        out = self.cli("history", "--week", WEEK, "--db", str(bare))
        self.assertEqual((out["ok"], out["totals"]["logged_minutes"]), (True, 0), out)
        c = sqlite3.connect(bare)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()[0], 0, "reading must not create tables")
        c.close()

    def test_2b_a_database_without_the_links_table_still_answers(self):
        i = self.seed_cards()
        self.close(i["A"], "done", "2026-11-24T14:00:00Z", frm="running")
        self.sql("DROP TABLE agenda_links")
        h = self.hist()
        self.assertTrue(h["ok"], h)
        self.assertEqual([(c["id"], c["outcome"]) for c in h["closed"]], [(i["A"], "Done, no time logged")])

    def test_3_weeks_navigate_and_the_future_has_no_next(self):
        self.assertEqual((self.hist()["week"], self.hist()["next"]), (WEEK, None))        # this week: nothing after it
        past = self.hist("2026-11-16")
        self.assertEqual((past["prev"], past["next"]), ("2026-11-09", "2026-11-23"))
        self.assertIsNone(self.hist("2026-12-07")["next"])
        for bad in ("2026-11-24", "2026-13-40", "x"):
            out = self.cli("history", "--week", bad)
            self.assertFalse(out["ok"], bad)

    def seed_cards(self):
        """Cards in the states of the week; returns their ids by name."""
        ids = {}
        titles = {n: issue(710000 + i, f"Card {n}") for i, n in enumerate("ABCDEFGHI")}
        self.cli("ingest", stdin=json.dumps({"fetched_at": NOW, "easy8_issues": list(titles.values())}))
        by_title = {r["title"]: r["id"] for r in self.sql("SELECT id, title FROM agenda_items")}
        for n in titles:
            ids[n] = next(i for t, i in by_title.items() if t.endswith(f"Card {n}"))
        return ids

    def close(self, item, to, at, frm="waiting", state_on_item=None, detail=None):
        self.sql("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?,?,?,?,?,?)",
                 item, "state", frm, to, at, json.dumps(detail or {}))
        self.sql("UPDATE agenda_items SET state = ? WHERE id = ?", state_on_item or to, item)

    def test_4_closed_cards_are_counted_once_each_with_an_outcome_and_a_time(self):
        i = self.seed_cards()
        # A: focus (3 sessions of 20 min) then done, Tuesday
        for k in range(3):
            self.sql("INSERT INTO pomodoro_sessions(id, start_at, duration_minutes, task_id, source) VALUES (?,?,?,?,?)",
                     f"f{k}", "2026-11-24T10:00:00Z", 20, "710000", "pomodoro")
            self.cli("link", "--item", str(i["A"]), "--kind", "focus_session", "--ref", f"f{k}")
        self.close(i["A"], "done", "2026-11-24T14:00:00Z", frm="running")
        # B: dismissed Wednesday
        self.close(i["B"], "dismissed", "2026-11-25T14:00:00Z")
        # C: approved Thursday, then 30 min logged (state done): one card, outcome Approved, 30 min
        self.close(i["C"], "approved", "2026-11-26T09:00:00Z", frm="approving")
        self.close(i["C"], "done", "2026-11-26T15:00:00Z", frm="approved", detail={"time": {"minutes": 30}})
        self.sql("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?,?,?,?,?,?)",
                 i["C"], "time", "done", "done", "2026-11-26T15:00:00Z", json.dumps({"time": {"task": "710002", "minutes": 30}}))
        # D: answered Friday
        self.close(i["D"], "answered", "2026-11-27T09:00:00Z")
        # E: closed last week, F: next week (not here); G: an info item answered (never a card); H: closed then restored; I: still open
        self.close(i["E"], "done", "2026-11-20T09:00:00Z")
        self.close(i["F"], "done", "2026-11-30T09:00:00Z")
        self.close(i["G"], "answered", "2026-11-25T09:00:00Z", frm="info")
        self.close(i["H"], "dismissed", "2026-11-24T09:00:00Z")
        self.close(i["H"], "new", "2026-11-25T09:00:00Z", frm="dismissed")
        h = self.hist()
        got = {c["id"]: c for c in h["closed"]}
        self.assertEqual(sorted(got), sorted([i["A"], i["B"], i["C"], i["D"]]))
        self.assertEqual(h["totals"]["cards_closed"], len(h["closed"]), 4)
        self.assertEqual(len(h["closed"]), len({c["id"] for c in h["closed"]}), "each card once")
        self.assertEqual((got[i["A"]]["outcome"], got[i["A"]]["minutes"]), ("Focus, 3 sessions", 60))
        self.assertEqual((got[i["B"]]["outcome"], got[i["B"]]["minutes"]), ("Not for me", 0))
        self.assertEqual((got[i["C"]]["outcome"], got[i["C"]]["minutes"], got[i["C"]]["closed_at"]), ("Approved, posted to Easy8", 30, "2026-11-26T09:00:00Z"))
        self.assertEqual(got[i["D"]]["outcome"], "Answered in Easy8")
        self.assertEqual([c["closed_at"] for c in h["closed"]], sorted((c["closed_at"] for c in h["closed"]), reverse=True))
        self.assertEqual(self.hist("2026-11-16")["totals"]["cards_closed"], 1)     # E, in its own week
        self.assertEqual(self.hist("2026-11-30")["totals"]["cards_closed"], 1)     # F

    def test_5_steps_run_unchanged_is_the_sidebars_score_and_waited_counts_workdays(self):
        i = self.seed_cards()
        for k, (good, at) in enumerate([(1, NOW), (1, NOW), (-1, NOW), (1, "2026-11-20T10:00:00Z")]):   # last one: the week before
            self.sql("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?,?,?,?,?,?)",
                     i["A"], "score", "new", "new", at, json.dumps({"score": good}))
        scores = self.cli("now")["scores"]
        h = self.hist()
        self.assertEqual(h["totals"]["steps_run_unchanged"], scores)
        self.assertEqual(scores, {"good": 2, "total": 3})
        self.assertEqual(self.hist("2026-11-16")["totals"]["steps_run_unchanged"], {"good": 1, "total": 1})
        # waited: Wed noon -> Thu afternoon is over a working day; Fri afternoon -> Mon morning is not (the weekend does not count)
        for n, created, acted in (("A", "2026-11-18T12:00:00Z", "2026-11-19T15:00:00Z"), ("B", "2026-11-20T15:00:00Z", "2026-11-23T09:00:00Z"),
                                  ("C", "2026-11-24T10:00:00Z", "2026-11-24T11:00:00Z")):
            self.sql("UPDATE agenda_items SET created_at = ? WHERE id = ?", created, i[n])
            self.sql("DELETE FROM agenda_events WHERE item_id = ? AND kind = 'state'", i[n])
            self.sql("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?,?,?,?,?,?)",
                     i[n], "state", "waiting", "running", acted, "{}")
            self.close(i[n], "done", "2026-11-26T09:00:00Z", frm="running")
        got = {c["id"]: c["waited"] for c in self.hist()["closed"]}
        self.assertEqual((got[i["A"]], got[i["B"]], got[i["C"]]), (True, False, False))
        self.assertEqual(self.hist()["totals"]["waited_over_day"], 1)

    def test_6_reading_history_writes_nothing(self):
        self.put_time()
        i = self.seed_cards()
        self.close(i["A"], "done", "2026-11-24T14:00:00Z", frm="running")
        before, raw = self.counts(), self.db.read_bytes()
        for _ in range(2):
            self.hist()
            self.hist("2026-11-16")
        self.assertEqual(self.counts(), before)
        self.assertEqual(self.db.read_bytes(), raw, "the database file is byte for byte the same")


class HistoryRoute(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_the_route_calls_the_read_only_command_and_refuses_a_bad_week_at_the_door(self):
        with mock.patch.object(server, "drip", return_value={"ok": True, "week": WEEK}) as m:
            self.assertEqual(self.get("/api/history")[0], 200)
            self.assertEqual(self.get("/api/history?week=" + WEEK)[0], 200)
            self.assertEqual([c.args[0] for c in m.call_args_list], [["history"], ["history", "--week", WEEK]])
            for bad in ("week=x", "week=2026-1-1", "week=2026-11-23;rm"):
                self.assertEqual(self.get("/api/history?" + bad)[0], 400, bad)
            self.assertEqual(m.call_count, 2)
        with mock.patch.object(server, "drip", return_value={"ok": False, "error": "week must be a Monday"}):
            self.assertEqual(self.get("/api/history?week=2026-11-24")[0], 400)


if __name__ == "__main__":
    unittest.main()
