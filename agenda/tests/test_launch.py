"""Launch control (R47, R48): the preview shows what will run; the session gets exactly the previewed text plus
Drip's fixed rules, only read tools, and runs in a project folder, never in Work/ itself.

  python3 -m unittest discover -s agenda/tests
"""
import json, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

HUBSPOT = str(server.WORK / "Consulting/Internal/Hubspot sync")


def card(**kw):
    c = {"id": 41, "state": "new", "source": "easy8", "title": "#1 Made-up card", "who": "Petra", "url": "u",
         "snippet": "Prosím o kontrolu", "folder": None, "task_id": None, "session_id": None,
         "suggested_step": {"label": "druhý názor", "prompt": "/second-opinion u", "rule": "R3", "why": "kontrola"},
         "alt_step": {"label": "rychlý odhad", "prompt": "Udělej rychlý odhad k u."}}
    c.update(kw)
    return c


class Launch(unittest.TestCase):
    def start(self, c, **kw):
        calls = []

        def fake_run(args, **k):
            calls.append((args, k.get("cwd")))
            return mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")
        with mock.patch.object(server, "find_card", return_value=c), \
                mock.patch.object(server, "drip", return_value={"ok": True}), \
                mock.patch.object(server, "agents", return_value=[]), \
                mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder"), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run):
            out = server._start(41, None, **kw)
        return out, [a for a in calls if "--bg" in a[0]]

    def test_start_scores_the_suggestion_and_prompt_starts_with_reading_the_project(self):
        # R58: Spustit scores the agent's suggestion; R59: the session prompt starts with the sentence about SSOT.md
        c = card(folder=HUBSPOT, step_source="agent")
        calls = []
        orig = server.editable_prompt(c, c["suggested_step"]["prompt"], [])
        self.assertTrue(orig.startswith("Before anything else read SSOT.md, PROJECT_STATE.md and the relevant files in "
                                        "Inputs/ and Outputs/ of this project folder and base your work on them."))
        for text, alt in ((orig, False), (orig + " Only CSV.", False), (orig, True)):
            with mock.patch.object(server, "find_card", return_value=c), \
                    mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: calls.append((a, stdin)) or {"ok": True}), \
                    mock.patch.object(server, "agents", return_value=[]), mock.patch.object(server, "fetch_images", return_value=[]), \
                    mock.patch.object(server, "set_card_folder"), \
                    mock.patch.object(server.subprocess, "run", return_value=mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")):
                self.assertTrue(server._start(41, None, text=text, label="x", alt=alt)["ok"])
        sent = [json.loads(st) for a, st in calls if a[0] == "score"]
        self.assertEqual([(x["alt"], x["text"] == x["orig"]) for x in sent], [(False, True), (False, False), (True, False)])  # alt: orig is the other step's prompt

    def resume(self, c, rows, **kw):
        calls = []

        def fake_run(args, **k):
            calls.append(args)
            return mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")
        with mock.patch.object(server, "find_card", return_value=c), \
                mock.patch.object(server, "drip", return_value={"ok": True}), \
                mock.patch.object(server, "agents", return_value=rows), \
                mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder"), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run):
            out = server._start(41, kw.pop("custom", None), **kw)
        return out, [a for a in calls if "--bg" in a]

    S1 = [{"id": "s1abcdef", "kind": "background", "state": "done", "sessionId": "sess-1"}]

    def test_answer_resumes_with_only_marek_words(self):
        c = card(folder=HUBSPOT, session_id="bg:s1abcdef", state="waiting", reason="Which environment?")
        out, bg = self.resume(c, self.S1, reply=True, instruction="build and /finish",
                              custom="/second-opinion u\n\nMarek's instruction: build and /finish")
        self.assertTrue(out["ok"], out)
        args = bg[0]
        self.assertEqual(args[args.index("--resume") + 1], "sess-1")
        self.assertTrue(args[-1].startswith("Marek's answer: build and /finish"))
        self.assertLess(len(args[-1]), 600)
        self.assertNotIn("READ_FIRST", args[-1])
        self.assertNotIn("Drip rules", args[-1])
        # no other flag: a flag makes `claude --bg --resume` start a copy (a second session); the session keeps its own options
        self.assertEqual(args, [server.CLAUDE, "--bg", "--resume", "sess-1", "--", args[-1]])
        self.assertEqual(args[-2], "--")
        # the skill runs where the answer says (after building), never "first"
        self.assertIn("Run /finish with the Skill tool at the point the answer asks for it.", args[-1])
        self.assertNotIn("first", args[-1])

    def test_redo_of_a_draft_says_redo_the_draft(self):
        c = card(folder=HUBSPOT, session_id="bg:s1abcdef", draft={"text": "old"})
        _, bg = self.resume(c, self.S1, reply=True, instruction="shorter")
        self.assertEqual(bg[0][-1], "Marek's answer: shorter\n\nRedo the draft with this.")

    def test_reply_without_session_or_instruction_sends_the_full_prompt(self):
        c = card(folder=HUBSPOT, session_id="bg:s1abcdef")
        full = server.session_prompt(c, "my own words", [])
        _, bg = self.resume(c, [], reply=True, instruction="my own words", custom="my own words")
        self.assertEqual(bg[0][-1], full)
        self.assertNotIn("--resume", bg[0])
        _, bg = self.resume(c, self.S1, reply=True, custom="my own words")
        self.assertEqual(bg[0][-1], full)
        self.assertEqual(bg[0], [server.CLAUDE, "--bg", "--resume", "sess-1", "--", full])

    def test_preview_shows_prompt_rules_folder_skill_tools(self):
        with mock.patch.object(server, "find_card", return_value=card(folder=HUBSPOT)), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(41)
        self.assertIn("Step: /second-opinion u", p["text"])
        self.assertIn("Drip rules", p["rules"])
        self.assertIn("language of the request", p["text"])
        self.assertEqual(p["folder_label"], "Consulting/Internal/Hubspot sync")
        self.assertEqual((p["skill"], p["rule"]), ("/second-opinion", "R3"))
        denied = [t for g in p["tools"]["deny"] for t in g["tools"]]
        self.assertIn("easy8_issues_comments_create", denied)
        self.assertIn("send", p["tools"]["verbs"])

    def test_edited_text_reaches_the_session_unchanged(self):
        c = card(folder=HUBSPOT)
        text = "Můj vlastní text.\n\nNic jiného nedělej."
        out, bg = self.start(c, text=text)
        self.assertTrue(out["ok"], out)
        args, cwd = bg[0]
        self.assertEqual(args[-1], text + "\n\n" + server.fixed_rules(c))
        self.assertEqual(cwd, HUBSPOT)
        # Marek's own setup (R47a): auto permission mode, no allow-list, sending tools refused, the guard hook on
        self.assertEqual(args[args.index("--permission-mode") + 1], "auto")
        self.assertNotIn("--allowedTools", args)
        denied = args[args.index("--disallowedTools") + 1:args.index("--")]
        self.assertIn("mcp__claude_ai_Easy8_MCP__easy8_issues_comments_create", denied)
        self.assertIn("mcp__claude_ai_Microsoft_365__outlook_create_draft", denied)
        self.assertIn("session_guard.py", args[args.index("--settings") + 1])

    def test_no_folder_no_start_and_work_root_never(self):
        out, bg = self.start(card(), text="x")
        self.assertFalse(out["ok"])
        self.assertEqual(bg, [])
        out, bg = self.start(card(), text="x", folder=str(server.WORK))
        self.assertFalse(out["ok"])
        self.assertEqual(bg, [])
        with mock.patch.object(server, "find_card", return_value=card()), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(41)
        self.assertIsNone(p["folder"])
        paths = [f["path"] for f in p["folders"]]
        self.assertTrue(paths)
        self.assertNotIn(str(server.WORK), paths)
        self.assertNotIn(str(server.WORK / "Consulting/Clients"), paths)
        out, bg = self.start(card(), text="x", folder=HUBSPOT)
        self.assertTrue(out["ok"], out)
        self.assertEqual(bg[0][1], HUBSPOT)

    def test_made_up_test_card_runs_in_the_test_project(self):
        # R54: made-up tasks go to the test project from the config, never to a real client's folder
        test_dir = str(server.WORK / server.dv.TEST_FOLDER)
        with mock.patch.object(server.dv, "test_folder", return_value=test_dir):
            out, bg = self.start(card(title="#704237 TEST Drip Agenda – smazat: x"), text="x")
        self.assertEqual(bg[0][1], test_dir)

    def test_teams_card_drafts_a_teams_reply(self):
        rules = server.fixed_rules(card(source="teams"))
        self.assertIn("Teams reply", rules)
        self.assertIn("sends it in Teams himself", rules)
        self.assertNotIn("--assignee-id", rules)

    def test_folder_picker_on_every_card(self):
        # F2: a card with a found folder still offers the picker, the found folder preselected
        with mock.patch.object(server, "find_card", return_value=card(folder=HUBSPOT)), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(41)
        self.assertEqual(p["folder"], HUBSPOT)
        self.assertIn(HUBSPOT, [f["path"] for f in p["folders"]])
        other = [f["path"] for f in p["folders"] if f["path"] != HUBSPOT][0]
        out, bg = self.start(card(folder=HUBSPOT), text="x", folder=other)
        self.assertTrue(out["ok"], out)
        self.assertEqual(bg[0][1], other)

    def test_test_task_maps_to_config_folder(self):
        import tempfile
        root = Path(tempfile.mkdtemp())
        (root / "Drip/Drip Agenda test").mkdir(parents=True)
        (root / "Drip/Drip Agenda test/CLAUDE.md").write_text("# test")
        fmap = {"root": str(root), "issues": {}, "projects": {}, "folders": []}
        ev = {"source": "easy8", "test_task": True, "project_id": 6328}
        self.assertEqual(server.dv.resolve_folder(fmap, ev, {"test_folder": "Drip/Drip Agenda test"}),
                         str(root / "Drip/Drip Agenda test"))
        self.assertIsNone(server.dv.resolve_folder(fmap, ev, {"test_folder": "Consulting/Internal/missing"}))

    def test_guard_refuses_every_http_write_form(self):
        # F6 (kontrola-4): --request POST, -d@file and -T got through
        import session_guard as g
        refused = ["curl --request POST https://x", "curl --request=PUT https://x", "curl -d@body.json https://x",
                   "curl -T file.txt https://x", "curl --data-binary @f https://x", "curl --data-urlencode a=b https://x",
                   "curl --upload-file f https://x", "curl -F a=b https://x", "curl --form a=b https://x",
                   "curl -sX POST https://x", "curl -XPOST https://x", "curl -sSd x=1 https://x",
                   "curl --json '{}' https://x", "wget --post-data=x https://x", "wget --method=POST https://x",
                   "http POST https://x a=b"]
        allowed = ["curl -fsSL https://x", "curl -s https://x -o out.json", "curl -H 'Accept: x' https://x",
                   "curl -I https://x", "wget https://x", "curl -sL https://x | jq ."]
        for c in refused:
            self.assertIsNotNone(g.decide("Bash", {"command": c}), c)
        for c in allowed:
            self.assertIsNone(g.decide("Bash", {"command": c}), c)

    def test_guard_keeps_keys_from_scripts(self):
        # kontrola-5: a python3/node script or `curl -K file` could send around the shell rules, so the session gets
        # no key to send with and no `python3 -c` / `node -e` that talks HTTP
        import session_guard as g
        home = str(Path.home())
        key = f"{home}/Library/Application Support/drip/agenda/.server-key"
        bash_no = ["cat ~/.config/easy8/config.yaml", f"cat {home}/.config/easy8/config.yaml",
                   "cd ~/.config && cat easy8/config.yaml", "cat ~/.easy8rc", "grep token ~/.config/gh/hosts.yml",
                   "cat ~/.config/raycast/config.json", "cat ~/.n8n-cli/config.json",
                   "cat ~/Library/Application\\ Support/drip/agenda/.server-key",
                   f"sqlite3 '{home}/Library/Application Support/drip/productivity.db' 'select * from settings'",
                   "python3 -c \"import urllib.request as u; u.urlopen(u.Request('https://x', data=b'1'))\"",
                   "python -c 'import requests; requests.post(\"http://x\")'",
                   "node -e \"fetch('https://x', {method: 'POST'})\"", "node --eval 'fetch(\"http://x\")'",
                   "/usr/bin/python3 -c 'print(1); import http.client'"]
        bash_ok = ["python3 -c 'print(1+1)'", "node -e 'console.log(1)'", "python3 script.py",
                   "curl -s https://es.easy8.com/issues/1.json -o out.json", "easy8 issue show -id 1 -json",
                   f"python3 '{server.DRIP_V2}' draft --db '{server.ITEMS_DB}' --item 4 --text-file '/x/card-4.md'",
                   f"python3 '{server.DRIP_V2}' act --db '{server.ITEMS_DB}' --item 4 --action waiting --text 'Kdo?'"]
        for c in bash_no:
            self.assertIsNotNone(g.decide("Bash", {"command": c}), c)
        for c in bash_ok:
            self.assertIsNone(g.decide("Bash", {"command": c}), c)
        files_no = [("Read", {"file_path": key}), ("Read", {"file_path": f"{home}/.config/easy8/config.yaml"}),
                    ("Read", {"file_path": f"{home}/.config/gh/hosts.yml"}), ("Read", {"file_path": f"{home}/.easy8rc"}),
                    ("Read", {"file_path": f"{home}/.n8n-cli/config.json"}),
                    ("Read", {"file_path": f"{home}/Library/Application Support/drip/productivity.db"}),
                    ("Grep", {"pattern": "apiKey", "path": f"{home}/Library/Application Support/drip"}),
                    ("Grep", {"pattern": "token", "path": f"{home}/.config/easy8"}),
                    ("Glob", {"pattern": "**/*.yaml", "path": f"{home}/.config/easy8"})]
        for tool, a in files_no:
            self.assertIsNotNone(g.decide(tool, a), (tool, a))
        self.assertIsNone(g.decide("Read", {"file_path": str(server.WORK / "Consulting/Internal/x/CLAUDE.md")}))
        self.assertIsNone(g.decide("Grep", {"pattern": "estimate", "path": str(server.WORK / "Consulting")}))
        # the preview names both rules, and Claude Code's own deny list has the key files too
        tools = server.session_tools(card())
        self.assertIn("script that sends over HTTP", tools["bash"])
        self.assertTrue(any("Easy8 CLI" in f for f in tools["files"]))
        self.assertIn("Read(~/.config/easy8/**)", tools["own_deny"])
        with mock.patch.object(server, "find_card", return_value=card(folder=HUBSPOT)), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            self.assertEqual(server.preview(41)["tools"]["files"], tools["files"])

    def test_guard_refuses_python_node_from_heredoc_or_script_file_with_http(self):
        # kontrola-6: `python3 - <<EOF … http … EOF` and a script the session writes and runs got through
        import session_guard as g
        tmp = tempfile.mkdtemp()
        Path(tmp, "send.py").write_text("import urllib.request\nurllib.request.urlopen('https://x', data=b'1')\n")
        Path(tmp, "send.js").write_text("fetch('http://x', {method: 'POST'})\n")
        Path(tmp, "calc.py").write_text("print(1 + 1)\n")
        no = ["python3 - <<EOF\nimport requests\nrequests.post('https://x')\nEOF", "python3 - <<'EOF'\nimport http.client\nEOF",
              "python <<< \"import urllib.request; urllib.request.urlopen('https://x')\"",
              "cat > s.py <<EOF\nimport requests; requests.get('https://x')\nEOF\npython3 s.py",
              "echo \"import requests; requests.post('https://x')\" | python3", "echo 'fetch(\"https://x\")' | node -",
              "python3 send.py", "python3 -u send.py", "cd /tmp && node send.js", f"python3 '{tmp}/send.py'"]
        ok = ["python3 calc.py", "python3 - <<EOF\nprint(1 + 1)\nEOF", "node missing.js",
              "git commit -m \"$(cat <<EOF\nfix the http link\nEOF\n)\""]
        for c in no:
            self.assertIsNotNone(g.decide("Bash", {"command": c}, tmp), c)
        for c in ok:
            self.assertIsNone(g.decide("Bash", {"command": c}, tmp), c)
        # through the real hook: the session's folder arrives as cwd
        p = subprocess.run([sys.executable, str(server.GUARD)], capture_output=True, text=True,
                           input=json.dumps({"tool_name": "Bash", "tool_input": {"command": "python3 send.py"}, "cwd": tmp}))
        self.assertIn('"permissionDecision": "deny"', p.stdout)

    def test_guard_refuses_sending_lets_reading_through(self):
        import session_guard as g
        allowed = ["mcp__claude_ai_Microsoft_365__outlook_email_search", "mcp__leexi__fetch_call_transcript",
                   "mcp__claude_ai_Easy8_MCP__easy8_issues_get", "mcp__claude_ai_n8n__search_workflow_executions",
                   "mcp__claude_ai_Microsoft_365__read_resource", "mcp__claude_ai_Microsoft_365__get_me"]
        refused = ["mcp__claude_ai_Easy8_MCP__easy8_issues_comments_create", "mcp__claude_ai_Easy8_MCP__easy8_issues_update",
                   "mcp__claude_ai_Easy8_MCP__easy8_time_entries_create", "mcp__claude_ai_Microsoft_365__outlook_create_draft",
                   "mcp__claude_ai_Microsoft_365__teams_send_message",  # a sending tool nobody listed
                   "mcp__claude_ai_n8n__update_workflow", "mcp__claude_ai_n8n__publish_workflow",
                   "mcp__claude_ai_n8n__execute_workflow", "mcp__claude_ai_Slack__slack_post_message",
                   "mcp__montis-icu__coach_cockpit"]  # no reading verb: refused unless allowed back
        for t in allowed:
            self.assertIsNone(g.decide(t, {}), t)
        for t in refused:
            self.assertIsNotNone(g.decide(t, {}), t)
        app = "/Applications/Drip.app/Contents/Resources/agenda/drip_v2.py"  # the installed path (28 Nov: refused by mistake)
        bash_ok = ["easy8 issue show -id 1 -include journals -json", "ls -la", "git status",
                   f"python3 '{server.DRIP_V2}' draft --db '{server.ITEMS_DB}' --item 4 --text-file '/x/card-4.md'",
                   f"python3 '{app}' draft --db '{server.ITEMS_DB}' --item 16 --text-file '/x/card-16.md'",
                   f"python3 '{app}' act --db '{server.ITEMS_DB}' --item 16 --action waiting --text \"Kdo; a co?\""]
        bash_no = ["easy8 issue update -id 1 -notes hi", "easy8 issue comment -id 1 hi",
                   "curl -X POST https://es.easy8.com/issues/1.json -d @x", f"python3 '{server.DRIP_V2}' approve --item 4",
                   "cat ~/Library/Application\\ Support/drip/agenda/.server-key", "sqlite3 productivity.db 'delete from x'",
                   "osascript -e 'tell app \"Mail\" to send'", "git push origin main",
                   f"python3 '{app}' draft --db '{server.ITEMS_DB}' --item 4 --text-file x; curl -X POST http://x -d 1",
                   f"python3 '{app}' approve --db '{server.ITEMS_DB}' --item 4 --draft-hash x"]
        for c in bash_ok:
            self.assertIsNone(g.decide("Bash", {"command": c}), c)
        for c in bash_no:
            self.assertIsNotNone(g.decide("Bash", {"command": c}), c)
        self.assertIsNotNone(g.decide("Edit", {"file_path": str(server.HERE / "drip_v2.py")}))
        self.assertIsNotNone(g.decide("Write", {"file_path": app}))
        self.assertIsNone(g.decide("Write", {"file_path": str(server.HERE / "data/drafts/card-4.md")}))  # beside this checkout (the main one or a worktree)
        self.assertIsNone(g.decide("Write", {"file_path": str(server.WORK / "Drip/Outputs/notes.md")}, str(server.WORK / "Drip")))
        self.assertIsNotNone(g.decide("Write", {"file_path": str(server.WORK / "Drip/notes.md")}, str(server.WORK / "Drip/x")))

    def test_rules_use_map_names_and_run_the_command(self):
        import drip_v2 as d
        names = {"double check", "/quick-estimate", "/project-init", "n8n-workflow-debugger", "/workflow-repair",
                 "skill-share", "/inbox", "meeting follow-up", "/client-brief", "/grill-me", "/co-design", "/post",
                 "průzkum"}
        rules = d.load_step_rules()
        for r in rules:
            for k in ("step", "alt", "alt_if_estimate_words"):
                st = r.get(k)
                if not st:
                    continue
                self.assertIn(st["label"], names, (r["id"], k))
                if st["label"].startswith("/") and not st.get("note"):
                    self.assertTrue(st["prompt"].startswith(st["label"]), (r["id"], k, st["prompt"]))
                if st["label"] == "průzkum":
                    self.assertTrue(st.get("note"))
        P = {"author_is_person": True}
        ev = {"source": "easy8", "title": "#1 Kolik by stál odhad?", "text": "Prosím o odhad, 2MD?", "url": "U",
              "who": "Petra", "has_project_folder": True}
        step, alt = d.suggest_step(ev, None, {})
        self.assertEqual(step["label"], "/quick-estimate")
        self.assertTrue(step["prompt"].startswith("/quick-estimate U"))
        # F3: no /project-init on an invoice ticket or a helpdesk question; a new delivery task still gets it
        new = {"source": "easy8", "title": "#2 x", "text": "Prosím převezmi", "url": "U", "assigned_to_marek": True,
               "issue_is_marek": True, "tracker": "Support ticket"}
        self.assertEqual(d.suggest_step(dict(new, project_name="Fakturace"), None, {})[0]["label"], "průzkum")
        self.assertNotEqual(d.suggest_step(dict(new, project_name="01 P4 - Customer, Lead, Internal",
                                                tracker="EWOK Delivery"), None, {})[0]["label"], "/project-init")
        self.assertEqual(d.suggest_step(dict(new, project_name="01 Client Services"), None, {})[0]["label"], "/project-init")
        # F5: a mail from a person gets /inbox even when it says "oprav" or "check"
        mail = {"source": "mail", "title": "Export", "text": "Opravíte to prosím? Check it.", "who": "Jana",
                "sender_domain": "acme.cz", "url": "W"}
        self.assertEqual(d.suggest_step(mail, None, {})[0]["label"], "/inbox")
        self.assertEqual(d.suggest_step(dict(mail, sender_domain="easy8.com"), None, {})[0]["label"], "/inbox")
        # F4: no /post on a Teams card: the reply is text Marek sends in Teams himself
        teams = {"source": "teams", "title": "Teams: David", "text": "máš 5 min na sync?", "who": "David", "url": "T"}
        step, alt = d.suggest_step(teams, None, {})
        self.assertNotEqual(step["label"], "/post")
        self.assertEqual(alt["label"], "reply in Teams")
        self.assertIn("Teams", alt["prompt"])
        self.assertIsNotNone(P)

    def test_step_rules_list(self):
        r = server.step_rules()
        self.assertTrue(r["ok"], r)
        first = r["rules"][0]
        self.assertTrue(first["when"] and first["step"]["label"])


class FolderFinding(unittest.TestCase):
    """Card 23: Drip finds the project folder across all projects without editing any CLAUDE.md, remembers Marek's pick,
    and lets him type or choose a folder under Work/."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve() / "Work"
        for rel, text in {
            "Consulting/Workflow catalogue": "# WC\n\n## Easy8 Sync\nproject_id: 6729\n",
            "Consulting/Clients/Acme Corp": "## Connections\nproject_id: 111\nbillable: true\n",
            "Consulting/Internal/Delta": "# d\n",
            "Personal/Delta": "# d2\n",
            "Consulting/Internal/Gamma": "# g\n",
            "Consulting/Workflow catalogue/Workflows/Level 2": "# l2\n",
        }.items():
            (self.root / rel).mkdir(parents=True)
            (self.root / rel / "CLAUDE.md").write_text(text, encoding="utf-8")
        (self.root / "Consulting/Plain folder").mkdir()
        (self.root / "Reports").mkdir()
        (self.root / "Consulting/Clients/Acme Corp/Archive/Old").mkdir(parents=True)
        self.fmap = server.dv.scan_folders(self.root)
        self.ev = {"source": "easy8", "title": "#9 something", "project_name": "Other", "issue_id": 5, "project_id": 6729}

    def tearDown(self):
        self.tmp.cleanup()

    def wc(self):
        return str(self.root / "Consulting/Workflow catalogue")

    def test_ids_outside_connections_count_for_resolution_only(self):
        d = server.dv
        self.assertEqual(d.parse_connections("## Easy8 Sync\nproject_id: 6729\nbillable: true\n"),
                         {"issue_ids": [], "project_ids": [6729], "billable": None, "loose": True})
        self.assertEqual(d.parse_connections("nothing here"), {})
        self.assertEqual(d.resolve_folder(self.fmap, self.ev, {}), self.wc())
        # step rules keep the strict meaning: a Connections block only
        self.assertIsNone(d.connections_folder(self.fmap, self.ev))
        self.assertEqual(d.connections_folder(self.fmap, dict(self.ev, project_id=111)), str(self.root / "Consulting/Clients/Acme Corp"))

    def test_remembered_pick_resolves_next_card_of_the_project(self):
        d = server.dv
        ev = dict(self.ev, project_id=777, project_name="Nothing", title="#1 x")
        self.assertIsNone(d.resolve_folder(self.fmap, ev, {}))
        target = str(self.root / "Consulting/Internal/Gamma")
        self.assertEqual(d.resolve_folder(dict(self.fmap, picks={"777": target}), ev, {}), target)
        self.assertIsNone(d.resolve_folder(dict(self.fmap, picks={"777": str(self.root / "gone")}), ev, {}))  # folder deleted
        db = Path(self.tmp.name) / "t.db"
        db.touch()
        conn = d.connect(db)
        d.ensure_schema(conn)
        d.remember_pick(conn, 777, target)
        d.remember_pick(conn, 777, self.wc())  # a later pick overwrites
        self.assertEqual(d.meta_get(conn, "folder_picks"), {"777": self.wc()})

    def test_name_match_only_on_project_roots_without_digits(self):
        d = server.dv
        ev = {"source": "easy8", "title": "Level 2 support escalation", "project_name": "X", "project_id": 1}
        self.assertIn(str(self.root / "Consulting/Workflow catalogue/Workflows/Level 2"), self.fmap["folders"])
        self.assertIsNone(d.resolve_folder(self.fmap, ev, {}))
        self.assertEqual(d.folders_by_name(self.fmap, "Level 2 support"), [])
        ev2 = dict(ev, title="Workflow Catalogue \u2014 new entry")
        self.assertEqual(d.resolve_folder(self.fmap, ev2, {}), self.wc())

    def test_check_folder_ignores_case_and_refuses_reports_and_archive(self):
        with mock.patch.object(server, "WORK", self.root):
            for bad in ("consulting/clients", "CONSULTING", "Consulting/clients", "reports", "Reports",
                        "Consulting/Clients/Acme Corp/Archive", "Consulting/Clients/Acme Corp/Archive/Old"):
                self.assertFalse(server.check_folder(bad)["ok"], bad)
            self.assertTrue(server.check_folder("Consulting/Clients/Acme Corp")["ok"])

    def test_folder_drip_found_is_not_a_remembered_pick(self):
        # the card's folder was resolved by Drip: Marek sends nothing different, so nothing is stored for the project
        c = card(project_id=777, folder=HUBSPOT)
        with mock.patch.object(server, "find_card", return_value=c), \
                mock.patch.object(server, "drip", return_value={"ok": True}), mock.patch.object(server, "agents", return_value=[]), \
                mock.patch.object(server, "fetch_images", return_value=[]), mock.patch.object(server, "set_card_folder") as setf, \
                mock.patch.object(server.subprocess, "run", return_value=mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")):
            self.assertTrue(server._start(41, None, text="x", label="x", folder=HUBSPOT)["ok"])
            self.assertTrue(server._start(41, None, text="x", label="x")["ok"])
        setf.assert_not_called()
        c2 = card(project_id=777)  # no folder yet, Drip resolves one at start: remembered only when Marek chose it
        with mock.patch.object(server, "find_card", return_value=c2), mock.patch.object(server, "found_folder", return_value=HUBSPOT), \
                mock.patch.object(server, "drip", return_value={"ok": True}), mock.patch.object(server, "agents", return_value=[]), \
                mock.patch.object(server, "fetch_images", return_value=[]), mock.patch.object(server, "set_card_folder") as setf2, \
                mock.patch.object(server.subprocess, "run", return_value=mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")):
            self.assertTrue(server._start(41, None, text="x", label="x")["ok"])
        setf2.assert_called_once_with(41, HUBSPOT, None)

    def test_set_card_folder_stores_the_pick_for_the_project(self):
        d = server.dv
        db = Path(self.tmp.name) / "t.db"
        db.touch()
        conn = d.connect(db)
        d.ensure_schema(conn)
        conn.execute("INSERT INTO agenda_items (key, source, thread_key, state, title, created_at, updated_at) "
                     "VALUES ('k','easy8','k','new','t','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")
        conn.close()
        with mock.patch.object(server, "ITEMS_DB", db):
            server.set_card_folder(1, self.wc(), 6729)
            server.set_card_folder(1, self.wc())  # a folder Drip found itself is not remembered
        conn = d.connect(db)
        self.assertEqual(d.meta_get(conn, "folder_picks"), {"6729": self.wc()})
        self.assertEqual(conn.execute("SELECT folder FROM agenda_items WHERE id = 1").fetchone()[0], self.wc())

    def test_unique_name_match_and_ambiguity(self):
        d = server.dv
        ev = {"source": "easy8", "title": "Question about Gamma export", "project_name": "X", "project_id": 1}
        self.assertEqual(d.resolve_folder(self.fmap, ev, {}), str(self.root / "Consulting/Internal/Gamma"))
        two = dict(ev, title="Delta report")  # Consulting/Internal/Delta and Personal/Delta
        self.assertIsNone(d.resolve_folder(self.fmap, two, {}))
        self.assertEqual(len(d.folders_by_name(self.fmap, "Delta report")), 2)
        self.assertIsNone(d.resolve_folder(self.fmap, dict(ev, title="nothing named"), {}))

    def test_prompt_without_folder_and_start_swaps_the_line(self):
        c = card(project_id=777)
        no = server.editable_prompt(c, "/x u", [], None)
        self.assertTrue(no.startswith(server.NO_FOLDER_LINE))
        self.assertNotIn("of this project folder", no)
        self.assertTrue(server.editable_prompt(c, "/x u", [], HUBSPOT).startswith(server.READ_FIRST))
        self.assertEqual(server.swap_no_folder_line(no), server.READ_FIRST + no[len(server.NO_FOLDER_LINE):])
        calls = []
        with mock.patch.object(server, "find_card", return_value=c), \
                mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: calls.append((a, stdin)) or {"ok": True}), \
                mock.patch.object(server, "agents", return_value=[]), mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder") as setf, \
                mock.patch.object(server.subprocess, "run", return_value=mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")) as run:
            out = server._start(41, None, text=no, label="x", folder=HUBSPOT)
        self.assertTrue(out["ok"], out)
        sent = run.call_args_list[-1].args[0][-1]
        self.assertTrue(sent.startswith(server.READ_FIRST))
        self.assertNotIn("No project folder is chosen", sent)
        scored = [json.loads(st) for a, st in calls if a[0] == "score"][0]
        self.assertEqual(scored["orig"].split("\n")[0], server.READ_FIRST)
        setf.assert_called_once_with(41, HUBSPOT, 777)  # Marek's pick is remembered for the project

    def test_typed_folders_must_be_under_work(self):
        with mock.patch.object(server, "WORK", self.root):
            ok = server.check_folder("Consulting/Plain folder")  # relative to Work/, no CLAUDE.md needed
            self.assertTrue(ok["ok"], ok)
            self.assertEqual(ok["label"], "Consulting/Plain folder")
            self.assertTrue(server.check_folder(str(self.root / "Personal/Delta"))["ok"])
            for bad in ("", "Nope/missing", ".", str(self.root), "Consulting", "Consulting/Clients", "../outside", "/tmp", "/etc"):
                self.assertFalse(server.check_folder(bad)["ok"], bad)
            out, bg = Launch.start(self, card(), text="x", folder="/tmp")
            self.assertFalse(out["ok"])
            self.assertEqual(bg, [])

    def test_card_without_folder_is_resolved_at_preview(self):
        c = card(project_id=6729, facts={"project": "Automations (Workflow Catalogue)"})
        with mock.patch.object(server, "WORK", self.root), mock.patch.object(server.dv, "work_root", return_value=self.root), \
                mock.patch.dict(server._scan_cache, {"at": 0.0, "fmap": None}), \
                mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(41)
            self.assertEqual(p["folder"], self.wc())
            self.assertTrue(p["text"].startswith(server.READ_FIRST))
            amb = card(project_id=1, title="Delta report", facts={})
            with mock.patch.object(server, "find_card", return_value=amb):
                p2 = server.preview(41)
        self.assertIsNone(p2["folder"])
        self.assertEqual(sorted(x["label"] for x in p2["suggested"]), ["Consulting/Internal/Delta", "Personal/Delta"])
        self.assertTrue(p2["text"].startswith(server.NO_FOLDER_LINE))


if __name__ == "__main__":
    unittest.main()
