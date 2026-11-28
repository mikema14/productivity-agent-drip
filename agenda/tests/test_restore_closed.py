"""M1: `act restore` (Undo of not-for-me / seen), `state_since` and `draft.version` on cards, and a card whose Easy8 task
turns closed leaves the Agenda. Made-up data only, a temp DB, never the real one.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASK = 704398


def issue(status=None, journals=True):
    i = {"id": TASK, "subject": "Vymyšlený úkol: export", "author": {"id": 5, "name": "Petra Vymyšlená"},
         "assigned_to": {"id": 28668, "name": "Marek Mikesz"}, "project": {"id": 1, "name": "Vymyšlený projekt"},
         "tracker": {"name": "Task"}, "created_on": "2026-11-27T08:00:00Z"}
    if status:
        i["status"] = status
    return {"issue": i, "journals": [{"id": 9101, "user": {"id": 5, "name": "Petra Vymyšlená"},
                                      "created_on": "2026-11-27T08:30:00Z",
                                      "notes": "<p>Marku, můžeš prosím zkontrolovat ten export?</p>", "details": []}]}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data, self.drafts = self.tmp / "t.db", self.tmp / "data", self.tmp / "drafts"
        self.data.mkdir(); self.drafts.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.drafts),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_NOW": "2026-11-27T12:00:00Z", "DRIP_V2_WORK_ROOT": str(self.tmp)}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, *issues):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", "easy8_issues": list(issues)}))

    def sql(self, q, *a):
        c = sqlite3.connect(self.db)
        c.row_factory = sqlite3.Row
        try:
            return c.execute(q, a).fetchall()
        finally:
            c.close()

    def card(self, item_id):
        return next((c for c in self.cli("now")["cards"] if c["id"] == item_id), None)

    def made_card(self):
        self.ingest(issue())
        return self.cli("now")["cards"][0]["id"]

    def act(self, item_id, action):
        return self.cli("act", "--item", str(item_id), "--action", action)


class Restore(Base):
    def test_dismissed_without_draft_returns_to_new(self):
        i = self.made_card()
        self.assertTrue(self.act(i, "dismiss")["ok"])
        self.assertIsNone(self.card(i))
        out = self.act(i, "restore")
        self.assertEqual((out["ok"], out["state"], out["from"]), (True, "new", "dismissed"))
        self.assertEqual(self.card(i)["state"], "new")

    def test_seen_then_restore_works_too(self):
        i = self.made_card()
        self.act(i, "seen")
        self.assertEqual(self.act(i, "restore")["state"], "new")

    def test_dismissed_with_draft_returns_to_waiting_with_the_draft(self):
        i = self.made_card()
        f = self.drafts / "card.md"
        f.write_text("Hello, here is the answer.")
        self.assertTrue(self.cli("draft", "--item", str(i), "--text-file", str(f))["ok"])
        self.act(i, "dismiss")
        out = self.act(i, "restore")
        self.assertEqual(out["state"], "waiting")
        c = self.card(i)
        self.assertEqual(c["state"], "waiting")
        self.assertEqual(c["draft"]["text"], "Hello, here is the answer.")

    def test_refused_from_every_other_state(self):
        i = self.made_card()
        for state in ("new", "running", "waiting", "stuck", "snoozed", "done", "approving", "approved", "answered", "info"):
            c = sqlite3.connect(self.db)
            c.execute("UPDATE agenda_items SET state = ? WHERE id = ?", (state, i))
            c.commit(); c.close()
            out = self.act(i, "restore")
            self.assertFalse(out["ok"], state)
            self.assertEqual(self.sql("SELECT state FROM agenda_items WHERE id = ?", i)[0]["state"], state)


class StateSince(Base):
    def test_equals_the_last_state_transition_not_a_merged_message_or_a_note(self):
        i = self.made_card()
        self.assertEqual(self.card(i)["state_since"], self.sql("SELECT at FROM agenda_events WHERE item_id = ? "
                                                              "AND kind = 'state' ORDER BY id LIMIT 1", i)[0]["at"])
        self.act(i, "snooze")
        self.act(i, "promote")
        last = self.sql("SELECT at FROM agenda_events WHERE item_id = ? AND kind = 'state' AND from_state IS NOT to_state "
                        "ORDER BY id DESC LIMIT 1", i)[0]["at"]
        c = sqlite3.connect(self.db)  # a later non-transition event (like a feedback note) must not move it
        c.execute("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) "
                  "VALUES (?, 'state', 'new', 'new', '2099-01-01T00:00:00Z', '{}')", (i,))
        c.execute("UPDATE agenda_events SET at = '2026-11-27T11:00:00Z' WHERE item_id = ? AND to_state = 'new' "
                  "AND from_state = 'snoozed'", (i,))
        c.commit(); c.close()
        got = self.card(i)["state_since"]
        self.assertEqual(got, "2026-11-27T11:00:00Z")
        self.assertNotEqual(got, "2099-01-01T00:00:00Z")
        self.assertIsNotNone(last)

    def test_draft_version_counts_saved_drafts(self):
        i = self.made_card()
        for n, text in enumerate(("one", "two"), 1):
            f = self.drafts / f"c{n}.md"
            f.write_text(text)
            self.cli("draft", "--item", str(i), "--text-file", str(f))
            self.assertEqual(self.card(i)["draft"]["version"], n)


class ClosedTask(Base):
    def test_card_disappears_when_its_task_closes_and_no_time_is_asked(self):
        i = self.made_card()
        self.assertIsNotNone(self.card(i))
        out = self.ingest(issue({"id": 5, "name": "Closed", "is_closed": True}))
        self.assertEqual(out["closed"], 1, out)
        now = self.cli("now")
        self.assertNotIn(i, [c["id"] for c in now["cards"]])
        self.assertNotIn(i, [c["id"] for c in now["to_log"]])  # no "how long did it take?"
        self.assertEqual(self.sql("SELECT state FROM agenda_items WHERE id = ?", i)[0]["state"], "done")
        ev = self.sql("SELECT detail FROM agenda_events WHERE item_id = ? AND to_state = 'done' AND kind = 'state'", i)
        self.assertEqual(len(ev), 1)
        self.assertEqual(json.loads(ev[0]["detail"])["note"], "closed in Easy8")

    def test_real_shaped_status_without_is_closed_closes_a_new_card(self):
        i = self.made_card()
        out = self.ingest(issue({"id": 5, "name": "Done"}))
        self.assertEqual(out["closed"], 1, out)
        self.assertNotIn(i, [c["id"] for c in self.cli("now")["cards"]])
        self.assertNotIn(i, [c["id"] for c in self.cli("now")["to_log"]])
        self.assertEqual(self.sql("SELECT state FROM agenda_items WHERE id = ?", i)[0]["state"], "done")

    def test_canceled_and_to_backlog_close_too_and_open_ids_do_not(self):
        for sid, closed in ((6, 1), (29, 1), (15, 0)):
            self.setUp()
            self.made_card()
            self.assertEqual(self.ingest(issue({"id": sid, "name": "x"}))["closed"], closed, sid)

    def test_waiting_with_draft_and_running_cards_stay_as_they_are(self):
        i = self.made_card()
        f = self.drafts / "c.md"
        f.write_text("Draft text")
        self.cli("draft", "--item", str(i), "--text-file", str(f))
        out = self.ingest(issue({"id": 5, "name": "Done"}))
        self.assertEqual(out["closed"], 0, out)
        c = self.card(i)
        self.assertEqual((c["state"], c["draft"]["text"]), ("waiting", "Draft text"))
        self.assertEqual(self.sql("SELECT COUNT(*) n FROM agenda_events WHERE item_id = ? AND kind = 'notime'", i)[0]["n"], 0)
        for state in ("running", "stuck", "approve_failed", "approving", "approved", "answered"):
            c = sqlite3.connect(self.db)
            c.execute("UPDATE agenda_items SET state = ? WHERE id = ?", (state, i))
            c.commit(); c.close()
            self.ingest(issue({"id": 5, "name": "Done"}))
            self.assertEqual(self.sql("SELECT state FROM agenda_items WHERE id = ?", i)[0]["state"], state)

    def test_a_closed_task_makes_no_new_card(self):
        out = self.ingest(issue({"id": 5, "name": "Closed", "is_closed": True}))
        self.assertEqual((out["added"], out["closed"]), (0, 0), out)
        self.assertEqual(self.cli("now")["cards"], [])

    def test_open_status_keeps_the_card(self):
        i = self.made_card()
        out = self.ingest(issue({"id": 1, "name": "New", "is_closed": False}))
        self.assertEqual(out["closed"], 0)
        self.assertIsNotNone(self.card(i))


if __name__ == "__main__":
    unittest.main()
