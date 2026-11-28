"""R57 „Nápad z hlavy“: Now makes a card (source idea) that gets its step like any card (R53); Backlog adds one item to
Drip's Backlog through drip_plan.py, in Plan's default list. Made-up data only; never the real DB.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, re, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402

IDEA = "připrav odhad na export do CSV pro testovací projekt"
PLAN_SCHEMA = """
CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#10b981', icon_path TEXT,
  task_id TEXT, "order" INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  archived INTEGER DEFAULT 0, billable INTEGER NOT NULL DEFAULT 1);
CREATE TABLE list_items (id TEXT PRIMARY KEY, list_id TEXT NOT NULL, title TEXT NOT NULL, task_id TEXT,
  "column" TEXT NOT NULL DEFAULT 'backlog', "order" INTEGER NOT NULL DEFAULT 0, completed INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, archived INTEGER DEFAULT 0, completed_at DATETIME,
  description TEXT, subtasks TEXT DEFAULT '[]', billable INTEGER NOT NULL DEFAULT 1, today_since TEXT);
INSERT INTO lists (id, name, "order") VALUES ('11111111-1111-4111-8111-111111111111', 'First', 0),
  ('22222222-2222-4222-8222-222222222222', 'Last added to', 1);
"""


class Idea(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        c = sqlite3.connect(self.db); c.executescript(PLAN_SCHEMA); c.close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_SERVER_KEY": "k", "DRIP_V2_WORK_ROOT": str(self.tmp)}
        self.cli("init")

    def cli(self, *args, **extra):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], capture_output=True, text=True,
                           env={**self.env, **extra})
        return json.loads(p.stdout)

    def test_now_makes_a_card_with_a_suggested_step(self):
        out = self.cli("idea", "--text", IDEA)
        self.assertTrue(out["ok"], out)
        card = self.cli("now")["cards"][0]
        self.assertEqual((card["source"], card["state"], card["step_source"]), ("idea", "new", "pending"))
        self.assertRegex(out["key"], r"^idea:[0-9a-f-]{36}$")
        self.assertEqual(card["suggested_step"]["label"], "/quick-estimate")  # rules v2 until the agent answers
        self.assertIsNone(card["folder"])  # Spustit asks for the folder (R48)
        self.assertEqual(card["facts"]["source"], "idea")
        c = sqlite3.connect(self.db)
        kinds = [json.loads(d)["method"] for (d,) in c.execute(
            "SELECT detail FROM agenda_events WHERE item_id = ? AND kind = 'suggest'", (card["id"],))]
        c.close()
        self.assertEqual(kinds, ["rules_v2"])

    def test_only_the_server_makes_ideas_and_an_idea_is_never_posted(self):
        self.assertFalse(self.cli("idea", "--text", IDEA, DRIP_V2_SERVER_KEY="wrong")["ok"])
        item = self.cli("idea", "--text", IDEA)["item"]
        f = self.tmp / "card.md"; f.write_text("Odhad: 1 MD.")
        self.cli("draft", "--db", str(self.db), "--item", str(item), "--text-file", str(f))
        h = self.cli("now")["cards"][0]["draft"]["hash"]
        out = self.cli("approve", "--item", str(item), "--draft-hash", h)
        self.assertFalse(out["ok"], out)
        self.assertEqual(self.cli("act", "--db", str(self.db), "--item", str(item), "--action", "done")["state"], "done")

    def test_backlog_adds_one_item_to_the_last_list_added_to(self):
        ls = self.tmp / "leveldb"; ls.mkdir()
        (ls / "000005.ldb").write_bytes(b"x_file://\x00\x01plan_addTaskList%\x0111111111-1111-4111-8111-111111111111y")
        (ls / "000047.log").write_bytes(b"plan_addTaskList%\x0111111111-1111-4111-8111-111111111111..."
                                        b"plan_addTaskList%\x0122222222-2222-4222-8222-222222222222\x00")
        count = lambda: sqlite3.connect(self.db).execute(
            "SELECT COUNT(*) FROM list_items WHERE \"column\" = 'backlog' AND archived = 0").fetchone()[0]
        with mock.patch.object(server, "ITEMS_DB", self.db), mock.patch.object(server, "LOCAL_STORAGE", ls):
            self.assertEqual(server.stored_add_list(), "22222222-2222-4222-8222-222222222222")
            before = count()
            out = server.add_idea(IDEA, "backlog")
        self.assertTrue(out["ok"], out)
        self.assertEqual((count(), out["list"]), (before + 1, "Last added to"))
        row = sqlite3.connect(self.db).execute("SELECT title, task_id FROM list_items WHERE id = ?", (out["item"],)).fetchone()
        self.assertEqual(row, (IDEA, None))
        with mock.patch.object(server, "LOCAL_STORAGE", self.tmp / "none"):
            self.assertIsNone(server.stored_add_list())
        self.assertFalse(server.add_idea("   ", "now")["ok"])

    def test_session_cannot_make_ideas(self):
        import session_guard as g
        self.assertIsNotNone(g.decide("Bash", {"command": f"python3 '{server.DRIP_V2}' idea --text x"}))
        rules = server.fixed_rules({"id": 5, "source": "idea"})
        self.assertIn("result for Marek", rules)
        self.assertNotIn("--assignee-id", rules)


if __name__ == "__main__":
    unittest.main()
