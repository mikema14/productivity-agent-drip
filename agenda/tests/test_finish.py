"""Batch 1, part B (30 Nov): one close for a card from either side ("/finish, log 2h").

The session's `finish` command and Drip's Finish button end in the same function: the card is done and, with minutes, exactly one
Review row (at most 120 min) sits on the card's task, joined to the card by agenda_links. The second call, from the other side or
the same one, changes nothing. A row the session's own /log already wrote is taken over, never doubled. Nothing reaches Easy8.
Made-up data and a temp DB only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402

NOW = "2026-11-30T12:00:00Z"
TASK = "704233"
SCHEMA = """
CREATE TABLE pomodoro_sessions (id TEXT PRIMARY KEY, start_at DATETIME NOT NULL, end_at DATETIME,
  duration_minutes INTEGER NOT NULL DEFAULT 25, task_id TEXT, source TEXT DEFAULT 'pomodoro',
  comment TEXT, logged INTEGER DEFAULT 0, log_sent_at DATETIME, server_entry_id INTEGER, billable INTEGER DEFAULT 1);
CREATE TABLE adhoc_entries (id TEXT PRIMARY KEY, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  date TEXT NOT NULL, duration_minutes INTEGER NOT NULL, title TEXT NOT NULL, task_id TEXT,
  is_todo INTEGER DEFAULT 0, due_date TEXT, completed INTEGER DEFAULT 0,
  marked_to_log INTEGER DEFAULT 0, logged INTEGER DEFAULT 0, comment TEXT, billable INTEGER DEFAULT 1, start_time TEXT);
CREATE TABLE task_cache (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id INTEGER NOT NULL, project_name TEXT, last_seen_at DATETIME);
"""


class Finish(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        self.proj = self.tmp / "Consulting/Clients/Delcap"
        self.proj.mkdir(parents=True)
        (self.proj / "CLAUDE.md").write_text(f"# Delcap\n\n## Connections\n\neasy8:\n  enabled: true\n  issue_id: {TASK}\n  billable: true\n")
        c = sqlite3.connect(self.db)
        c.executescript(SCHEMA)
        c.close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_NOW": NOW, "DRIP_V2_WORK_ROOT": str(self.tmp), "DRIP_AGENDA_STEP_AGENT": "0",
                    "DRIP_V2_DRIP_LOG": str(HERE.parent.parent / "drip-plan/drip_log.py")}
        self.cli("init")
        self.sql("INSERT INTO agenda_items (key, source, title, state, folder, created_at, updated_at, session_id) VALUES "
                 "('k1', 'teams', 'Teams: Elen Dess', 'running', ?, ?, ?, 'bg:abc12345')", str(self.proj), NOW, NOW)
        self.card = self.sql("SELECT id FROM agenda_items")[0]["id"]

    def cli(self, *args, env=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], capture_output=True, text=True, env=env or self.env)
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

    def finish(self, *extra):
        return self.cli("finish", "--db", str(self.db), "--item", str(self.card), *extra)

    def rows(self):
        return [tuple(r) for r in self.sql("SELECT duration_minutes, task_id, marked_to_log, logged, comment FROM adhoc_entries")]

    def test_finish_with_two_hours_closes_the_card_and_writes_one_row_on_the_folder_task_joined_to_the_card(self):
        out = self.finish("--minutes", "120", "--comment", "Cleaned up the Teams reply flow")
        self.assertTrue(out["ok"], out)
        self.assertEqual((out["state"], out["minutes"], out["task"], out["already_logged"]), ("done", 120, TASK, False))
        self.assertEqual(self.sql("SELECT state FROM agenda_items")[0]["state"], "done")
        self.assertEqual(self.rows(), [(120, TASK, 1, 0, "Cleaned up the Teams reply flow")])
        entry = self.sql("SELECT id FROM adhoc_entries")[0]["id"]
        self.assertEqual([tuple(r) for r in self.sql("SELECT item_id, kind, ref FROM agenda_links")], [(self.card, "time_entry", entry)])

    def test_the_second_finish_from_the_other_side_writes_no_second_row(self):
        self.finish("--minutes", "120", "--by", "drip")
        again = self.finish("--minutes", "120")
        self.assertTrue(again["ok"], again)
        self.assertTrue(again["already_logged"])
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM agenda_links")[0]["n"], 1)

    def test_two_hours_is_one_row_and_five_hours_stays_rows_of_at_most_two_hours(self):
        self.finish("--minutes", "120")
        self.assertEqual([r[0] for r in self.rows()], [120])
        self.sql("DELETE FROM adhoc_entries")
        self.sql("DELETE FROM agenda_events WHERE kind = 'time'")
        self.sql("DELETE FROM agenda_links")
        self.finish("--minutes", "300")
        self.assertEqual(sorted(r[0] for r in self.rows()), [60, 120, 120])

    def test_a_row_the_session_wrote_with_its_own_log_is_taken_over_not_doubled(self):
        day = d.local_today().isoformat()
        self.sql("INSERT INTO adhoc_entries (id, date, duration_minutes, title, task_id, is_todo, marked_to_log, logged, comment, start_time) "
                 "VALUES ('own-log-1', ?, 120, 'Delcap', ?, 0, 1, 0, 'Fixed the export', '2026-11-30T10:00:00.000Z')", day, TASK)
        out = self.finish("--minutes", "120")
        self.assertTrue(out["ok"], out)
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual([tuple(r) for r in self.sql("SELECT ref FROM agenda_links")], [("own-log-1",)])
        # a different length is not the same row
        self.sql("UPDATE agenda_items SET state = 'running'")
        self.sql("DELETE FROM agenda_events WHERE kind = 'time'")
        self.sql("DELETE FROM agenda_links")
        self.sql("UPDATE adhoc_entries SET duration_minutes = 45")
        self.finish("--minutes", "120")
        self.assertEqual(sorted(r[0] for r in self.rows()), [45, 120])

    def test_finish_without_minutes_only_closes_the_card_and_it_waits_in_log_time(self):
        out = self.finish()
        self.assertTrue(out["ok"], out)
        self.assertEqual((self.sql("SELECT state FROM agenda_items")[0]["state"], self.rows()), ("done", []))
        view = self.cli("now")
        self.assertEqual([c["id"] for c in view["to_log"]], [self.card])  # Marek still says how long there
        self.assertTrue(self.finish()["ok"])  # again: nothing changes

    def test_a_card_without_any_task_is_closed_and_says_it_needs_one(self):
        self.sql("UPDATE agenda_items SET folder = ?", str(self.tmp))
        out = self.finish("--minutes", "60")
        self.assertTrue(out["ok"], out)
        self.assertTrue(out.get("needs_task"), out)
        self.assertEqual((self.sql("SELECT state FROM agenda_items")[0]["state"], self.rows()), ("done", []))

    def test_a_card_being_posted_cannot_be_finished(self):
        self.sql("UPDATE agenda_items SET state = 'approving'")
        out = self.finish("--minutes", "60")
        self.assertFalse(out["ok"], out)
        self.assertEqual(self.rows(), [])

    def test_a_wrong_length_is_refused(self):
        for m in ("0", "601"):
            self.assertFalse(self.finish("--minutes", m)["ok"], m)

    def test_it_never_writes_to_another_database(self):
        other = self.tmp / "other.db"
        sqlite3.connect(other).close()
        out = self.cli("finish", "--db", str(other), "--item", str(self.card), "--minutes", "60")
        self.assertFalse(out["ok"], out)

    def test_the_time_view_log_joins_its_row_to_the_card_too(self):
        d_conn = sqlite3.connect(self.db)
        d_conn.row_factory = sqlite3.Row
        res = d.log_time(d_conn, self.db, self.card, 45, "Checked the flow", task=TASK)
        self.assertEqual(res["minutes"], 45)
        entry = self.sql("SELECT id FROM adhoc_entries")[0]["id"]
        self.assertEqual([tuple(r) for r in self.sql("SELECT kind, ref FROM agenda_links")], [("time_entry", entry)])


if __name__ == "__main__":
    unittest.main()
