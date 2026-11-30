"""R58 backend (partial): scores for the step agent's suggestion and similar -1 cards as examples for the agent.
Made-up data only. The server wiring (score on Spustit, examples and project extract in run_step_agent, the header
line) is not built yet.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import step_agent as sa  # noqa: E402


def teams(i, text):
    return {"id": f"m{i}", "chatId": f"19:s{i}@unq.gbl.spaces", "createdDateTime": "2026-11-27T11:00:00Z",
            "from": {"displayName": "Daniel Vymyšlený"}, "text": text}


class Score(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all", "project_first": False}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_SERVER_KEY": "k", "DRIP_V2_WORK_ROOT": str(self.tmp)}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def card(self, i, text, step="research"):
        self.cli("ingest", stdin=json.dumps({"teams_messages": [teams(i, text)]}))
        cid = max(c["id"] for c in self.cli("now")["cards"])
        res = sa.parse(json.dumps({"result": json.dumps({"first_step": step, "backup_step": "/grill-me",
                                                         "prompt": "Look into the export problem, post nothing.",
                                                         "reason": "r"})}), "teams")
        self.cli("suggest", "--item", str(cid), stdin=json.dumps(dict(res, prompt_version=sa.prompt_version())))
        return cid

    def scores(self):
        c = sqlite3.connect(self.db)
        rows = [(i, json.loads(d)) for i, d in c.execute("SELECT item_id, detail FROM agenda_events WHERE kind = 'score'")]
        c.close()
        return rows

    def test_three_cards_plus_minus_minus_and_examples(self):
        a = self.card(1, "Můžeš se podívat, proč export do Excelu padá?")
        b = self.card(2, "Můžeš prosím zkontrolovat export do Excelu, zase padá?")
        c = self.card(3, "Prosím, export do Excelu padá, kouknul bys?")
        orig = "Look into the export problem, post nothing."
        self.cli("score", "--item", str(a), stdin=json.dumps({"label": "průzkum", "orig": orig, "text": orig}))
        self.cli("score", "--item", str(b), stdin=json.dumps({"alt": True, "label": "/grill-me", "text": "/grill-me x"}))
        self.cli("score", "--item", str(c), stdin=json.dumps({"label": "průzkum", "orig": orig,
                                                              "text": orig + " Check the n8n executions first."}))
        self.cli("score", "--item", str(a), stdin=json.dumps({"label": "x", "orig": "", "text": "y"}))  # one per card
        got = {i: d for i, d in self.scores()}
        self.assertEqual([got[a]["score"], got[b]["score"], got[c]["score"]], [1, -1, -1])
        self.assertEqual((got[b]["chose"], got[c]["chose"], got[c]["how"]), ("/grill-me", "průzkum", "edited"))
        self.assertIn("Check the n8n executions first.", got[c]["prompt_diff"])
        self.assertEqual(got[a]["prompt_version"], sa.prompt_version())
        self.assertEqual(self.cli("now")["scores"]["total"], 3)
        self.assertEqual(self.cli("now")["scores"]["good"], 1)
        # a next similar card: its agent input carries the -1 examples
        d = self.card(4, "Export do Excelu padá i dnes, můžeš se podívat?")
        ex = self.cli("examples", "--item", str(d))["examples"]
        self.assertEqual(len(ex), 2, ex)
        self.assertTrue(any("/grill-me" in e for e in ex))
        self.assertIn("/grill-me", sa.card_message({"source": "teams"}, ex))

    def test_seen_scores(self):
        a = self.card(5, "Díky, projdeme to v úterý, ok?", step="nothing, seen")
        self.cli("act", "--db", str(self.db), "--item", str(a), "--action", "seen")
        self.assertEqual(self.scores()[0][1]["score"], 1)
        b = self.card(6, "Můžeš se podívat na export?")
        self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "seen")
        self.assertEqual((self.scores()[1][1]["score"], self.scores()[1][1]["chose"]), (-1, "nothing, seen"))

    def test_undo_of_seen_takes_back_its_score(self):
        b = self.card(7, "Můžeš se podívat na export?")
        self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "seen")
        self.assertEqual(len(self.scores()), 1)
        self.assertEqual(self.cli("now")["scores"]["total"], 1)
        self.assertTrue(self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "restore")["ok"])
        self.assertEqual(self.scores(), [])
        self.assertEqual(self.cli("now")["scores"]["total"], 0)
        # Not for me never scored: its Undo leaves other scores alone
        a = self.card(8, "Můžeš se podívat na export 2?")
        orig = "Look into the export problem, post nothing."
        self.cli("score", "--item", str(a), stdin=json.dumps({"label": "průzkum", "orig": orig, "text": orig}))
        c = self.card(9, "Můžeš se podívat na export 3?")
        self.cli("act", "--db", str(self.db), "--item", str(c), "--action", "dismiss")
        self.cli("act", "--db", str(self.db), "--item", str(c), "--action", "restore")
        self.assertEqual(len(self.scores()), 1)

    def test_undo_of_a_later_seen_keeps_an_earlier_valid_score(self):
        b = self.card(10, "Můžeš se podívat na export?")
        self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "seen")
        self.assertEqual(len(self.scores()), 1)
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET state = 'new' WHERE id = ?", (b,))  # the card came back by another way
        c.commit(); c.close()
        self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "seen")  # no second score (one per card)
        self.assertEqual(len(self.scores()), 1)
        self.assertTrue(self.cli("act", "--db", str(self.db), "--item", str(b), "--action", "restore")["ok"])
        self.assertEqual(len(self.scores()), 1)  # the first, valid score stays

    def test_project_extract(self):
        root = self.tmp / "proj"; (root / "Inputs").mkdir(parents=True); (root / "Outputs").mkdir()
        (root / "SSOT.md").write_text("# P\n\nKlient chce jen CSV.\n\n## Register\nx\n")
        (root / "PROJECT_STATE.md").write_text("# S\n" + "".join(f"- 2026-11-{d:02d} entry {d}\n" for d in range(1, 9)))
        (root / "Inputs" / "brief.pdf").write_text("x")
        ext = sa.project_extract(str(root))
        self.assertIn("jen CSV", ext["ssot"]); self.assertNotIn("Register", ext["ssot"])
        self.assertEqual(len(ext["state"]), 5); self.assertIn("entry 8", ext["state"][-1])
        self.assertEqual(ext["inputs"], ["brief.pdf"])
        self.assertIsNone(sa.project_extract(None))
        self.assertIn("jen CSV", sa.card_message({}, None, ext))


if __name__ == "__main__":
    unittest.main()
