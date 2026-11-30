"""Batch 1, part D (30 Nov): intake and time.

  6. A new feedback note creates no card in Waiting on you and appears in the hidden notes list with the state "new"; the
     morning prep job that turned notes into "Drip fix" cards is off. A card about Drip offers Log time and remembers the task.

Made-up data and a temp DB only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402
from test_finish import SCHEMA, NOW  # noqa: E402

OLD_NOTES = """# Drip v2 – zpětná vazba

Jedna řádka = jedna poznámka z panelu (datum, položka, text).

- 2026-11-30 10:15 · panel: screenshot from conversiation missing [screenshots: /x/Drip v2 - feedback screenshots/a.png]
- 2026-11-30 12:14 · item 22 (Drip fix: not all the folders): Drip related tasks does not even offer to be in the "log time"
- 2026-11-30 12:15 · panel: second line with a colon: inside
- 2026-11-30 10:19 · item 14 (Teams: Elen Dess): why not the suggested step: I chose another prompt, the screenshot shows the project
- 2026-11-30 12:01 · item 3 (#697506 Workflow Catalogue — support OpenRouter (openRouterApi) credentials): why not the suggested step: initial analysis first [screenshots: /x/s.png]
"""


class Notes(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        self.notes = self.tmp / "notes.md"
        self.notes.write_text(OLD_NOTES)
        c = sqlite3.connect(self.db)
        c.executescript(SCHEMA)
        c.close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"), "DRIP_V2_NOW": NOW,
                    "DRIP_V2_WORK_ROOT": str(self.tmp), "DRIP_AGENDA_STEP_AGENT": "0", "DRIP_V2_FEEDBACK_FILE": str(self.notes),
                    "DRIP_V2_DRIP_LOG": str(HERE.parent.parent / "drip-plan/drip_log.py")}
        self.cli("init")

    def cli(self, *args):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], capture_output=True, text=True, env=self.env)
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

    def test_the_notes_already_in_the_file_come_in_once_as_in_a_batch(self):
        out = self.cli("notes")
        self.assertEqual([(n["state"], n["batch"]) for n in out["notes"]], [("batched", "batch 1")] * 5)
        self.assertEqual(out["counts"], {"new": 0, "batched": 5, "built": 0, "installed": 0})
        first = [n for n in out["notes"] if n["text"].startswith("screenshot from")][0]
        self.assertEqual((first["about"], first["files"]), ("panel", ["/x/Drip v2 - feedback screenshots/a.png"]))
        self.assertEqual(len(self.cli("notes")["notes"]), 5)  # asked again: nothing is added
        self.assertTrue(any("colon: inside" in n["text"] for n in out["notes"]))

    def test_a_card_title_with_a_colon_or_brackets_stays_whole_and_the_note_text_is_not_cut(self):
        teams = [n for n in self.cli("notes")["notes"] if "another prompt" in n["text"]][0]
        self.assertEqual(teams["about"], "item 14 (Teams: Elen Dess)")
        self.assertEqual(teams["text"], "why not the suggested step: I chose another prompt, the screenshot shows the project")
        wf = [n for n in self.cli("notes")["notes"] if "initial analysis" in n["text"]][0]
        self.assertEqual(wf["about"], "item 3 (#697506 Workflow Catalogue — support OpenRouter (openRouterApi) credentials)")
        self.assertEqual((wf["text"], wf["files"]), ("why not the suggested step: initial analysis first", ["/x/s.png"]))

    def test_a_new_note_is_a_row_with_the_state_new_and_no_card(self):
        self.cli("notes")
        out = self.cli("act", "--db", str(self.db), "--action", "feedback", "--text", "The Later key is hard to find")
        self.assertTrue(out["ok"], out)
        notes = self.cli("notes")["notes"]
        self.assertEqual(len(notes), 6)
        mine = [n for n in notes if n["text"] == "The Later key is hard to find"][0]
        self.assertEqual((mine["state"], mine["batch"], mine["about"]), ("new", None, "panel"))
        self.assertEqual(notes[0]["id"], mine["id"])  # newest first
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM agenda_items")[0]["n"], 0)
        self.assertIn("The Later key is hard to find", self.notes.read_text())

    def test_the_first_note_ever_is_new_not_in_a_batch_even_before_the_list_was_opened(self):
        # the older notes come in first, and the note written right now is not mistaken for one of them
        self.cli("act", "--db", str(self.db), "--action", "feedback", "--text", "Brand new note")
        notes = self.cli("notes")["notes"]
        self.assertEqual({n["text"]: n["state"] for n in notes}["Brand new note"], "new")
        self.assertEqual(sum(n["state"] == "batched" for n in notes), 5)

    def test_the_same_note_twice_in_one_minute_is_one_row(self):
        for _ in range(2):
            self.cli("act", "--db", str(self.db), "--action", "feedback", "--text", "Same words")
        self.assertEqual(sum(n["text"] == "Same words" for n in self.cli("notes")["notes"]), 1)

    def test_a_note_written_on_a_card_is_listed_too_with_its_card(self):
        self.sql("INSERT INTO agenda_items (key, source, title, state, created_at, updated_at) VALUES ('k', 'easy8', 'Export fails', 'new', ?, ?)", NOW, NOW)
        cid = self.sql("SELECT id FROM agenda_items")[0]["id"]
        self.cli("act", "--db", str(self.db), "--item", str(cid), "--action", "feedback", "--text", "Wrong client")
        mine = [n for n in self.cli("notes")["notes"] if n["text"] == "Wrong client"][0]
        self.assertEqual(mine["about"], f"item {cid} (Export fails)")

    def test_the_builder_moves_a_note_through_the_states(self):
        notes = self.cli("notes")["notes"]
        nid = notes[0]["id"]
        for state in ("built", "installed"):
            out = self.cli("note-state", "--db", str(self.db), "--id", str(nid), "--state", state)
            self.assertEqual((out["ok"], out["state"]), (True, state), out)
        got = [n for n in self.cli("notes")["notes"] if n["id"] == nid][0]
        self.assertEqual((got["state"], got["batch"]), ("installed", "batch 1"))
        self.assertFalse(self.cli("note-state", "--db", str(self.db), "--id", "999", "--state", "built")["ok"])
        self.assertFalse(self.cli("note-state", "--db", str(self.db), "--id", str(nid), "--state", "banana")["ok"])
        other = self.tmp / "other.db"
        sqlite3.connect(other).close()
        self.assertFalse(self.cli("note-state", "--db", str(other), "--id", str(nid), "--state", "built")["ok"])

    def test_the_morning_job_makes_no_card_from_a_note_unless_the_config_asks_for_it(self):
        self.sql("CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT, task_id TEXT, billable INTEGER, archived INTEGER, \"order\" INTEGER)")
        (self.data / ".server-key").write_text("k")
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), "feedback-prep", "--now"], capture_output=True, text=True,
                           env={**self.env, "DRIP_V2_SERVER_KEY": "k"})
        out = json.loads(p.stdout)
        self.assertEqual((out["prepared"], out["why"]), (0, "off"), out)


class DripCardTime(unittest.TestCase):
    """A card about Drip (source drip or plan) is a card like any other when it is done: Log time offers it, and the task Marek
    types once for the Drip folder is filled in next time."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        self.drip = self.tmp / "Drip"
        self.drip.mkdir()
        (self.drip / "CLAUDE.md").write_text("# Drip\n\nNo Connections block here.\n")
        c = sqlite3.connect(self.db)
        c.executescript(SCHEMA)
        c.close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"), "DRIP_V2_NOW": NOW,
                    "DRIP_V2_WORK_ROOT": str(self.tmp), "DRIP_AGENDA_STEP_AGENT": "0",
                    "DRIP_V2_DRIP_LOG": str(HERE.parent.parent / "drip-plan/drip_log.py")}
        self.cli("init")
        for i, (src, title) in enumerate((("drip", "Drip fix: folder pick"), ("plan", "Drip: session summary")), 1):
            self.sql("INSERT INTO agenda_items (key, source, title, state, folder, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?, ?)",
                     f"k{i}", src, title, str(self.drip), NOW, NOW)
        self.ids = [r["id"] for r in self.sql("SELECT id FROM agenda_items ORDER BY id")]

    def cli(self, *args, **extra):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], capture_output=True, text=True, env={**self.env, **extra})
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

    def test_a_done_drip_card_is_in_log_time_with_nothing_filled_in_yet(self):
        for i in self.ids:
            self.assertTrue(self.cli("act", "--db", str(self.db), "--item", str(i), "--action", "done")["ok"])
        view = self.cli("now")
        self.assertEqual(sorted(c["id"] for c in view["to_log"]), self.ids)
        self.assertTrue(all(c["connection_task"] is None for c in view["to_log"]))

    def test_the_task_typed_once_for_the_drip_folder_is_offered_on_the_next_drip_card(self):
        a, b = self.ids
        self.cli("act", "--db", str(self.db), "--item", str(a), "--action", "done")
        self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "done")
        out = self.cli("finish", "--db", str(self.db), "--item", str(a), "--minutes", "60", "--task", "704111", "--by", "drip", "--comment", "Fixed the folder pick")
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["task"], "704111")
        nxt = [c for c in self.cli("now")["to_log"] if c["id"] == b][0]
        self.assertEqual(nxt["connection_task"], "704111")
        # and Log without typing uses it
        out2 = self.cli("finish", "--db", str(self.db), "--item", str(b), "--minutes", "30", "--by", "drip", "--comment", "Fixed the summary")
        self.assertEqual((out2["ok"], out2["task"]), (True, "704111"), out2)
        self.assertEqual(sorted(r["task_id"] for r in self.sql("SELECT task_id FROM adhoc_entries")), ["704111", "704111"])

    def test_a_connections_block_wins_over_the_remembered_pick(self):
        (self.drip / "CLAUDE.md").write_text("# Drip\n\n## Connections\n\neasy8:\n  issue_id: 705000\n")
        d._task_cache.clear()
        a = self.ids[0]
        self.cli("act", "--db", str(self.db), "--item", str(a), "--action", "done")
        self.assertEqual([c for c in self.cli("now")["to_log"] if c["id"] == a][0]["connection_task"], "705000")


if __name__ == "__main__":
    unittest.main()
