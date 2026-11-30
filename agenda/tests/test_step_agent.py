"""R53: the step agent suggests the step, rules v2 are the fallback, both are logged before Marek's first click;
„nothing, seen“ removes a card with no work. Made-up data only; the agent is never called for real here.

  python3 -m unittest discover -s agenda/tests
"""
import hashlib, json, os, re, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import step_agent as sa  # noqa: E402

DOC = Path("/Users/marekmikesz/Documents/Claude workplace/Work/Drip/Drip v2 - testy/test agenta pro krok.md")


def answer(**kw):
    a = {"first_step": "/quick-estimate", "backup_step": "double check", "chain": ["/quick-estimate", "/finish"],
         "prompt": "Estimate the change on the made-up task in Czech; post nothing without my yes.", "reason": "estimate"}
    a.update(kw)
    return json.dumps({"type": "result", "is_error": False, "result": json.dumps(a)})


class Prompt(unittest.TestCase):
    @unittest.skipUnless(DOC.exists(), "test document not on this machine")
    def test_prompt_is_the_frozen_one_with_exactly_the_listed_edits(self):
        orig = re.search(r"```text\n(.*?)```", DOC.read_text(encoding="utf-8"), re.S).group(1)
        self.assertTrue(hashlib.sha256(orig.encode()).hexdigest().startswith(sa.SOURCE_FINGERPRINT))
        p = orig
        for old, new in sa.EDITS:
            self.assertEqual(p.count(old), 1, old)
            p = p.replace(old, new)
        self.assertEqual(p, sa.PROMPT)
        self.assertTrue(hashlib.sha256(sa.PROMPT.encode()).hexdigest().startswith(sa.PROMPT_FINGERPRINT))

    def test_two_hard_rules_are_gone(self):
        self.assertNotIn("ALWAYS /project-init", sa.PROMPT)
        self.assertNotIn("7 of 7 cases", sa.PROMPT)
        self.assertNotIn("Skill store task (AI Asset tracker): skill-share", sa.PROMPT)

    def test_runs_without_marek_setup(self):
        args = sa.command_line("claude", {"source": "teams"})
        for flag in ("--system-prompt", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources"):
            self.assertIn(flag, args)
        self.assertEqual(args[args.index("--model") + 1], "sonnet")
        self.assertEqual(args[args.index("--tools") + 1], "")


class Parse(unittest.TestCase):
    def test_good_answer(self):
        r = sa.parse(answer(), "easy8")
        self.assertTrue(r["ok"], r)
        st = sa.to_step(r["first_step"], r["prompt"], r["reason"])
        self.assertEqual(st["label"], "/quick-estimate")
        self.assertTrue(st["prompt"].startswith("/quick-estimate "))  # the session really runs the command (R49 b)

    def test_nonsense_goes_to_rules(self):
        for bad in ("", "not json", json.dumps({"result": "hello"}), answer(first_step="/deploy-everything"),
                    answer(prompt=""), json.dumps({"is_error": True, "result": "rate limited"})):
            self.assertFalse(sa.parse(bad, "easy8")["ok"], bad)

    def test_nothing_seen_needs_no_prompt(self):
        r = sa.parse(answer(first_step="nothing, seen", prompt=""), "teams")
        self.assertTrue(r["ok"], r)
        self.assertEqual(sa.to_step(r["first_step"], r["prompt"])["label"], "nothing, seen")

    def test_no_post_on_teams_or_mail(self):
        self.assertEqual(sa.parse(answer(first_step="/post"), "teams")["first_step"], "research")
        self.assertEqual(sa.parse(answer(first_step="/post"), "mail")["first_step"], "/inbox")


TEAMS = {"id": "m1", "chatId": "19:abc@unq.gbl.spaces", "createdDateTime": "2026-11-27T11:00:00Z",
         "from": {"displayName": "Daniel Vymyšlený"}, "text": "Díky, projdeme to v úterý na callu, ok?"}
TEAMS2 = dict(TEAMS, id="m2", chatId="19:def@unq.gbl.spaces", text="Můžeš se prosím podívat, proč workflow nejde?")


class Flow(unittest.TestCase):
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
                    "DRIP_V2_SERVER_KEY": "k", "DRIP_V2_NOW": "2026-11-27T12:00:00Z",
                    "DRIP_V2_WORK_ROOT": str(self.tmp)}
        self.cli("init")

    def cli(self, *args, stdin=None, **extra):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env={**self.env, **extra})
        return json.loads(p.stdout)

    def ingest(self, msgs, **extra):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", "teams_messages": msgs}),
                        **extra)

    def events(self, item, kind):
        c = sqlite3.connect(self.db)
        rows = c.execute("SELECT at, detail FROM agenda_events WHERE item_id = ? AND kind = ? ORDER BY id",
                         (item, kind)).fetchall()
        c.close()
        return [(at, json.loads(d)) for at, d in rows]

    def test_agent_answer_is_shown_both_are_logged(self):
        self.ingest([TEAMS])
        card = self.cli("now")["cards"][0]
        self.assertEqual(card["step_source"], "pending")
        self.assertEqual(card["facts"]["chat"], "1:1")
        logged = self.events(card["id"], "suggest")
        self.assertEqual([d["method"] for _, d in logged], ["rules_v2"])
        self.assertTrue(logged[0][1]["first_step"])
        res = sa.parse(answer(first_step="nothing, seen", backup_step="research", prompt=""), "teams")
        out = self.cli("suggest", "--item", str(card["id"]), stdin=json.dumps(dict(res, seconds=7.1)))
        self.assertEqual(out["used"], "agent", out)
        card = self.cli("now")["cards"][0]
        self.assertEqual((card["step_source"], card["suggested_step"]["label"]), ("agent", "nothing, seen"))
        methods = [d["method"] for _, d in self.events(card["id"], "suggest")]
        self.assertEqual(methods, ["rules_v2", "agent"])
        self.assertEqual(self.events(card["id"], "click"), [])  # both before Marek's first click
        # „nothing, seen“: the card goes away with no work, the click is logged
        out = self.cli("act", "--item", str(card["id"]), "--action", "seen", "--db", str(self.db))
        self.assertEqual(out["state"], "dismissed")
        self.assertEqual(self.cli("now")["cards"], [])
        self.assertTrue(any(d.get("seen") for _, d in self.events(card["id"], "state")))

    def test_failure_keeps_rules_v2(self):
        self.ingest([TEAMS2])
        card = self.cli("now")["cards"][0]
        rules_label = card["suggested_step"]["label"]
        self.cli("suggest", "--item", str(card["id"]), stdin=json.dumps({"ok": False, "error": "no answer in 60 s"}))
        card = self.cli("now")["cards"][0]
        self.assertEqual((card["step_source"], card["suggested_step"]["label"]), ("rules", rules_label))
        self.assertEqual([d.get("error") for _, d in self.events(card["id"], "suggest")][-1], "no answer in 60 s")

    def test_agent_off_gives_rules_v2_at_once(self):
        self.ingest([TEAMS2], DRIP_AGENDA_STEP_AGENT="0")
        card = self.cli("now")["cards"][0]
        self.assertEqual(card["step_source"], "rules")
        self.assertTrue(card["suggested_step"]["label"])
        self.assertEqual([d["method"] for _, d in self.events(card["id"], "suggest")], ["rules_v2", "agent"])

    def test_suggest_only_from_the_server(self):
        self.ingest([TEAMS2])
        card = self.cli("now")["cards"][0]
        out = self.cli("suggest", "--item", str(card["id"]), stdin="{}", DRIP_V2_SERVER_KEY="wrong")
        self.assertFalse(out["ok"])


class Server(unittest.TestCase):
    def test_agent_input_has_examples_and_project_extract_only_with_a_folder(self):
        # R58 + R59: the agent's input carries the similar -1 cards and the project folder's extract; no folder, no extract
        import server
        tmp = Path(tempfile.mkdtemp())
        (tmp / "SSOT.md").write_text("# SSOT\n\nThe client wants CSV only.\n\n## Register\nrow\n")
        (tmp / "PROJECT_STATE.md").write_text("## Log\n- 2026-11-27 asked for CSV\n")
        (tmp / "Inputs").mkdir(); (tmp / "Inputs" / "spec.pdf").write_text("x")
        runs = []

        def fake_run(args, **k):
            runs.append(args)
            return mock.Mock(returncode=0, stdout="", stderr="")
        for folder in (str(tmp), None):
            runs.clear()
            c = {"id": 6, "source": "easy8", "title": "TEST Drip Agenda – smazat: x", "folder": folder, "facts": {"title": "x"}}
            with mock.patch.object(server.subprocess, "run", side_effect=fake_run), \
                    mock.patch.object(server, "card_folder", return_value=folder), \
                    mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: {"examples": ["easy8, X: \"t\" → suggested /post → Marek chose another step: research"]}
                                      if a[0] == "examples" else {}):
                server.agent_inflight.add(6)
                server.run_step_agent(c)
            msg = runs[0][2]
            self.assertIn("Marek chose another step: research", msg)
            self.assertEqual("The client wants CSV only." in msg, folder is not None)
            self.assertEqual("spec.pdf" in msg, folder is not None)


    def test_timeout_goes_to_rules(self):
        import server
        sent = []
        with mock.patch.object(server.subprocess, "run",
                               side_effect=subprocess.TimeoutExpired("claude", sa.TIMEOUT_S)), \
                mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: sent.append((a, stdin)) or {}):
            server.agent_inflight.add(5)
            server.run_step_agent({"id": 5, "source": "teams", "facts": {}})
        args, stdin = next(x for x in sent if x[0][0] == "suggest")
        self.assertEqual(args, ["suggest", "--item", "5"])
        self.assertIn("no answer in 60 s", json.loads(stdin)["error"])
        self.assertNotIn(5, server.agent_inflight)


if __name__ == "__main__":
    unittest.main()
