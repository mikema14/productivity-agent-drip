"""Batch 1, project first (30 Nov, check 8): the step agent settles the project before it proposes a step.

Sure = the task id is written in exactly one folder's CLAUDE.md, or the Easy8 project id is, or Marek already picked a folder for
that project or sender. Sure: the card gets its folder and its step at once, and the step agent reads that folder's CLAUDE.md,
SSOT.md summary and PROJECT_STATE.md. Not sure: no folder, no step, no agent call and no Shadow pre-work until Marek picks the
folder ("Which project?"); the pick is remembered. Made-up data and a temp DB only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402
import step_agent as sa  # noqa: E402

NOW = "2026-11-30T12:00:00Z"


def issue(i, subject, project=1):
    return {"issue": {"id": i, "subject": subject, "author": {"id": 5, "name": "Petra Vymyšlená"},
                      "assigned_to": {"id": 28668, "name": "Marek Mikesz"}, "project": {"id": project, "name": f"Projekt {project}"},
                      "tracker": {"name": "Task"}, "created_on": "2026-11-30T08:00:00Z"},
            "journals": [{"id": 9100 + i % 100, "user": {"id": 5, "name": "Petra Vymyšlená"}, "created_on": "2026-11-30T08:30:00Z",
                          "notes": "<p>Marku, prosím zkontroluj export.</p>", "details": []}]}


class ProjectFirst(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.clients = self.tmp / "Consulting/Clients"
        self.delcap, self.acme, self.other = (self.clients / n for n in ("Delcap", "Acme", "Other"))
        for f, body in ((self.delcap, "# Delcap\n\nHow we work: staging first.\n\n## Connections\n\neasy8:\n  issue_id: 704300\n"),
                        (self.acme, "# Acme\n\nissue_id: 704400\n"), (self.other, "# Other\n\nissue_id: 704400\n")):
            f.mkdir(parents=True)
            (f / "CLAUDE.md").write_text(body)
        (self.delcap / "SSOT.md").write_text("# Delcap\n\nWhy: the export must run nightly.\n\n## Decisions\n- D1\n")
        (self.delcap / "PROJECT_STATE.md").write_text("# State\n\n## Log\n- 2026-11-28 export fixed\n- 2026-11-29 client asked for CSV\n")
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp), "DRIP_V2_DB": str(self.db),
                    "DRIP_V2_CONFIG": str(self.data / "config.json"), "DRIP_V2_NOW": NOW, "DRIP_V2_WORK_ROOT": str(self.tmp),
                    "DRIP_AGENDA_STEP_AGENT": "1", "DRIP_V2_SERVER_KEY": "k"}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin, capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, *issues):
        self.cli("ingest", stdin=json.dumps({"fetched_at": NOW, "easy8_issues": list(issues)}))
        return {c["task_id"]: c for c in self.cli("now")["cards"]}

    def test_a_task_id_in_exactly_one_folder_gets_the_folder_and_a_step_at_once(self):
        c = self.ingest(issue(704300, "Export fails"))[704300]
        self.assertEqual((c["folder"], c["step_source"]), (str(self.delcap), "pending"))  # the agent is asked right away
        self.assertIsNotNone(c["suggested_step"])

    def test_the_step_agent_reads_the_claude_md_the_ssot_summary_and_the_state_entries_of_that_folder(self):
        extract = sa.project_extract(str(self.delcap))
        self.assertIn("staging first", extract["claude"])
        self.assertIn("nightly", extract["ssot"])
        self.assertTrue(any("export fixed" in e for e in extract["state"]))
        msg = sa.card_message({"source": "easy8"}, None, extract)
        for head in ("### CLAUDE.md", "### SSOT.md", "### PROJECT_STATE.md"):
            self.assertIn(head, msg)
        self.assertLess(msg.index("### CLAUDE.md"), msg.index("### SSOT.md"))
        # a long CLAUDE.md is cut
        (self.delcap / "CLAUDE.md").write_text("x" * 9000)
        self.assertLessEqual(len(sa.project_extract(str(self.delcap))["claude"]), 3000)

    def test_run_step_agent_sends_the_folders_claude_md_ssot_and_state_to_the_agent(self):
        c = self.ingest(issue(704300, "Export fails"))[704300]
        card = {"id": c["id"], "facts": {"source": "easy8"}, "source": "easy8", "folder": c["folder"]}
        seen = {}

        def fake_run(args, **k):
            seen["args"] = args
            return mock.Mock(returncode=0, stderr="", stdout=json.dumps({"type": "result", "is_error": False, "result": json.dumps(
                {"first_step": "research", "backup_step": "/grill-me", "chain": [], "prompt": "Look into the export please.", "reason": "r"})}))
        with mock.patch.object(server, "drip", return_value={}), mock.patch.object(server.subprocess, "run", side_effect=fake_run), \
                mock.patch.object(server, "card_folder", return_value=c["folder"]), mock.patch.object(server, "card_images", return_value=[]):
            server.agent_inflight.add(card["id"])
            server.run_step_agent(card)
        prompt = seen["args"][seen["args"].index("-p") + 1]
        for text in ("### CLAUDE.md", "staging first", "### SSOT.md", "nightly", "### PROJECT_STATE.md", "client asked for CSV"):
            self.assertIn(text, prompt)

    def test_a_card_with_no_match_asks_which_project_and_has_no_step_and_no_agent_call(self):
        c = self.ingest(issue(704500, "Something new", project=88))[704500]
        self.assertEqual((c["folder"], c["step_source"], c["suggested_step"], c["alt_step"]), (None, "needs_folder", None, None))
        events = [e for e in self.sqlite("SELECT kind FROM agenda_events WHERE item_id = ?", c["id"])]
        self.assertNotIn("suggest", events)  # not even the rules' suggestion is logged: nothing was proposed
        with mock.patch.object(server, "drip", return_value={"cards": [c]}), mock.patch.object(server.threading, "Thread") as thread:
            server.suggest_pending()
        thread.assert_not_called()

    def test_a_card_waiting_for_a_folder_starts_no_shadow_prework(self):
        c = self.ingest(issue(704500, "Something new", project=88))[704500]
        ran = []
        with mock.patch.object(server, "shadow_setting", return_value=True), mock.patch.object(server.sh, "decide", side_effect=lambda *a, **k: ran.append(a[0]["id"]) or ("wait", {})), \
                mock.patch.object(server, "drip", side_effect=lambda args, stdin=None, **k: {"ok": True, "on": True, "events": [], "since": NOW} if args[0] == "shadow" else {"cards": [c]}), \
                mock.patch.object(server, "shadow_notice"), mock.patch.object(server, "shadow_reap"):
            server.prework_pending()
        self.assertEqual(ran, [])

    def test_a_task_named_in_two_folders_is_not_sure(self):
        c = self.ingest(issue(704400, "Which of the two?", project=99))[704400]
        self.assertEqual((c["folder"], c["step_source"]), (None, "needs_folder"))

    def test_the_pick_sets_the_folder_remembers_it_and_asks_the_agent_for_the_step(self):
        c = self.ingest(issue(704500, "Something new", project=88))[704500]
        out = self.cli("pick-folder", "--item", str(c["id"]), "--folder", str(self.acme))
        self.assertTrue(out["ok"], out)
        got = [x for x in self.cli("now")["cards"] if x["id"] == c["id"]][0]
        self.assertEqual((got["folder"], got["step_source"], got["client"]), (str(self.acme), "pending", True))
        self.assertIsNotNone(got["suggested_step"])  # the rules' step stands in until the agent answers
        # the next card of the same Easy8 project starts in that folder, sure, without asking
        nxt = self.ingest(issue(704501, "Another one", project=88))[704501]
        self.assertEqual((nxt["folder"], nxt["step_source"]), (str(self.acme), "pending"))

    def test_the_project_pick_made_before_gives_a_step_at_once_for_a_new_task_of_that_project(self):
        first = self.ingest(issue(704600, "First of project 77", project=77))[704600]
        self.assertEqual(first["step_source"], "needs_folder")
        self.cli("pick-folder", "--item", str(first["id"]), "--folder", str(self.delcap))
        second = self.ingest(issue(704601, "Second of project 77", project=77))[704601]
        self.assertEqual((second["folder"], second["step_source"]), (str(self.delcap), "pending"))

    def test_only_the_server_may_pick_and_a_closed_card_takes_no_pick(self):
        c = self.ingest(issue(704500, "Something new", project=88))[704500]
        env = dict(self.env, DRIP_V2_SERVER_KEY="wrong")
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), "pick-folder", "--item", str(c["id"]), "--folder", str(self.acme)], capture_output=True, text=True, env=env)
        self.assertFalse(json.loads(p.stdout)["ok"])
        self.cli("act", "--db", str(self.db), "--item", str(c["id"]), "--action", "dismiss")
        self.assertFalse(self.cli("pick-folder", "--item", str(c["id"]), "--folder", str(self.acme))["ok"])

    def test_the_folder_list_for_the_picker_puts_name_matches_first(self):
        c = {"id": 5, "source": "easy8", "title": "#704500 Delcap export", "facts": {"project": "Delcap"}, "task_id": 704500, "parent_id": None, "project_id": 88}
        with mock.patch.object(server, "WORK", self.tmp), mock.patch.object(server, "fresh_folder_map", return_value=server.dv.scan_folders(self.tmp)):
            sug = server.folder_suggestions(c)
        self.assertEqual([s["label"] for s in sug], ["Consulting/Clients/Delcap"])

    def test_card_folder_never_guesses_for_a_card_that_asks(self):
        self.assertIsNone(server.card_folder({"id": 1, "title": "Delcap export", "step_source": "needs_folder", "folder": None}))

    def sqlite(self, q, *a):
        c = sqlite3.connect(self.db)
        try:
            return [r[0] for r in c.execute(q, a).fetchall()]
        finally:
            c.close()


if __name__ == "__main__":
    unittest.main()
