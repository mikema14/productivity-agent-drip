"""Whole Drip C2: agenda_links joins a card to what happened for it (a focus session now). `link` adds one row and never
a second for the same (card, kind, ref); the only schema change is the new table; a card carries its focus of today;
/api/link refuses nonsense and calls the CLI once. Made-up data only, a temp DB, never the real one.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, threading, unittest, urllib.request, urllib.error
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402
import server  # noqa: E402

TASK = 704221
NOW = "2026-11-27T12:00:00Z"
SESSIONS = """CREATE TABLE pomodoro_sessions (id TEXT PRIMARY KEY, start_at DATETIME NOT NULL, end_at DATETIME,
  duration_minutes INTEGER NOT NULL DEFAULT 25, task_id TEXT, source TEXT DEFAULT 'pomodoro', comment TEXT,
  logged INTEGER DEFAULT 0, log_sent_at DATETIME, server_entry_id INTEGER, billable INTEGER DEFAULT 1);
CREATE TABLE adhoc_entries (id TEXT PRIMARY KEY, date TEXT, duration_minutes INTEGER, task_id TEXT, is_todo INTEGER DEFAULT 0)"""


def issue(i, subject):
    return {"issue": {"id": i, "subject": subject, "author": {"id": 5, "name": "Petra Vymyšlená"},
                      "assigned_to": {"id": 28668, "name": "Marek Mikesz"}, "project": {"id": 1, "name": "Vymyšlený projekt"},
                      "tracker": {"name": "Task"}, "created_on": "2026-11-27T08:00:00Z"},
            "journals": [{"id": 9100 + i % 100, "user": {"id": 5, "name": "Petra Vymyšlená"},
                          "created_on": "2026-11-27T08:30:00Z", "notes": "<p>Marku, prosím zkontroluj export.</p>", "details": []}]}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_NOW": NOW, "DRIP_V2_WORK_ROOT": str(self.tmp), "DRIP_AGENDA_STEP_AGENT": "0"}
        self.cli("init")

    def cli(self, *args, stdin=None, env=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin, capture_output=True,
                           text=True, env=env or self.env)
        return json.loads(p.stdout)

    def sql(self, q, *a):
        c = sqlite3.connect(self.db)
        c.row_factory = sqlite3.Row
        try:
            r = c.execute(q, a).fetchall()
            c.commit()
            return r
        finally:
            c.close()

    def two_cards(self):
        self.cli("ingest", stdin=json.dumps({"fetched_at": NOW, "easy8_issues": [issue(TASK, "Export of orders fails"), issue(704222, "Second export")]}))
        return sorted(c["id"] for c in self.cli("now")["cards"])


class Links(Base):
    def test_link_adds_one_row_and_the_same_link_again_adds_nothing(self):
        a, _ = self.two_cards()
        first = self.cli("link", "--item", str(a), "--kind", "focus_session", "--ref", "s1")
        self.assertEqual((first["ok"], first["added"]), (True, True), first)
        again = self.cli("link", "--item", str(a), "--kind", "focus_session", "--ref", "s1")
        self.assertEqual((again["ok"], again["added"]), (True, False), again)
        rows = self.sql("SELECT item_id, kind, ref, detail FROM agenda_links")
        self.assertEqual([tuple(r) for r in rows], [(a, "focus_session", "s1", "{}")])
        self.cli("link", "--item", str(a), "--kind", "focus_session", "--ref", "s2")  # another ref is another row
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM agenda_links")[0]["n"], 2)

    def test_link_refuses_a_wrong_kind_a_missing_card_and_a_database_that_is_not_the_servers(self):
        a, _ = self.two_cards()
        self.assertFalse(self.cli("link", "--item", str(a), "--kind", "banana", "--ref", "s1")["ok"])
        self.assertFalse(self.cli("link", "--item", "999999", "--kind", "focus_session", "--ref", "s1")["ok"])
        other = self.tmp / "other.db"
        sqlite3.connect(other).close()
        out = self.cli("link", "--item", str(a), "--kind", "focus_session", "--ref", "s1", "--db", str(other))
        self.assertFalse(out["ok"], out)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM agenda_links")[0]["n"], 0)

    def test_the_only_schema_change_is_the_new_table(self):
        c = sqlite3.connect(self.db)
        names = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        cols = [r[1] for r in c.execute("PRAGMA table_info(agenda_links)")]
        c.close()
        self.assertEqual(names, {"agenda_items", "agenda_events", "agenda_meta", "agenda_links", "agenda_notes"})
        self.assertEqual(cols, ["id", "item_id", "kind", "ref", "detail", "at"])
        # the three C1 tables are exactly as before: init on a database that has them adds only agenda_links
        old = self.tmp / "c1.db"
        c = sqlite3.connect(old)
        for name in ("agenda_items", "agenda_events", "agenda_meta"):
            c.execute(d.SCHEMA[name])
        c.commit()
        c.close()
        conn = d.connect(old)
        self.assertEqual(d.ensure_schema(conn), ["agenda_links", "agenda_notes"])
        conn.close()

    def test_a_card_carries_its_focus_of_today(self):
        a, b = self.two_cards()
        c = sqlite3.connect(self.db)
        c.executescript(SESSIONS)
        c.executemany("INSERT INTO pomodoro_sessions(id, start_at, duration_minutes, task_id, source) VALUES (?,?,?,?,?)",
                      [("s1", "2026-11-27T09:00:00Z", 25, str(TASK), "pomodoro"),
                       ("s2", "2026-11-27T10:00:00Z", 15, str(TASK), "pomodoro"),
                       ("s3", "2026-11-27T10:30:00Z", 5, None, "break"),
                       ("s4", "2026-11-26T09:00:00Z", 50, str(TASK), "pomodoro"),   # yesterday
                       ("s5", "2026-11-27T11:00:00Z", 30, str(TASK), "pomodoro")])  # not linked to any card
        c.commit()
        c.close()
        for ref in ("s1", "s2", "s3", "s4"):
            self.cli("link", "--item", str(a), "--kind", "focus_session", "--ref", ref)
        cards = {x["id"]: x for x in self.cli("now")["cards"]}
        self.assertEqual((cards[a]["focus_minutes_today"], cards[a]["focus_sessions_today"]), (40, 2))
        self.assertEqual((cards[b]["focus_minutes_today"], cards[b]["focus_sessions_today"]), (0, 0))

    def test_a_card_has_zero_focus_when_the_database_has_no_sessions_table(self):
        a, _ = self.two_cards()
        self.assertEqual(self.card(a)["focus_minutes_today"], 0)

    def card(self, i):
        return next(c for c in self.cli("now")["cards"] if c["id"] == i)


class LinkRoute(unittest.TestCase):
    """POST /api/link: checked at the door, then exactly one `link` call of the CLI."""

    @classmethod
    def setUpClass(cls):
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def post(self, body):
        req = urllib.request.Request(self.base + "/api/link", json.dumps(body).encode(), {"X-Drip": "1"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_a_good_link_calls_the_cli_once_and_bad_ones_never(self):
        with mock.patch.object(server, "drip", return_value={"ok": True, "added": True}) as m:
            code, out = self.post({"id": 41, "kind": "focus_session", "ref": "s1"})
            self.assertEqual((code, out["ok"]), (200, True))
            m.assert_called_once_with(["link", "--item", "41", "--kind", "focus_session", "--ref", "s1"])
            for bad in ({"id": 41, "kind": "banana", "ref": "s1"}, {"id": 41, "kind": "focus_session"},
                        {"id": 41, "kind": "focus_session", "ref": "x" * 81}, {"kind": "focus_session", "ref": "s1"}):
                self.assertEqual(self.post(bad)[0], 400, bad)
            self.assertEqual(m.call_count, 1)


if __name__ == "__main__":
    unittest.main()
