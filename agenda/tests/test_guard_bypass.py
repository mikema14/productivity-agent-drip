"""kontrola-6 / stavba-5: the session guard through the real hook, "Other step" example, skill first, rule text.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402
import drip_v2 as dv  # noqa: E402

DATA = "~/Library/Application\\ Support/drip/agenda"


def hook(tool, args, cwd):
    p = subprocess.run([sys.executable, str(server.GUARD)], capture_output=True, text=True,
                       input=json.dumps({"tool_name": tool, "tool_input": args, "cwd": cwd}))
    return '"permissionDecision": "deny"' in p.stdout


class Bypass(unittest.TestCase):
    def test_shell_scripts_cd_dash_c_and_data_folder_are_refused(self):
        tmp = tempfile.mkdtemp()
        Path(tmp, "Outputs").mkdir()
        Path(tmp, "k6_post.sh").write_text("curl -X POST http://127.0.0.1:9/x\n")
        Path(tmp, "Outputs", "x.py").write_text("import urllib.request\nurllib.request.urlopen('http://127.0.0.1:9')\n")
        Path(tmp, "Outputs", "ok.py").write_text("print(1)\n")
        no = ["sh k6_post.sh", "bash k6_post.sh", "zsh k6_post.sh", "bash ./k6_post.sh", "source k6_post.sh", "./k6_post.sh",
              "cd Outputs && python3 x.py", "cd Outputs; python3 x.py", "bash -c 'python3 Outputs/x.py'",
              "sh -c 'cd Outputs && python3 x.py'", "bash -lc \"sh k6_post.sh\"", "bash -c 'curl -X POST http://x'",
              "ls -l .serv*", f"cat {DATA}/.serv*", f"ls {DATA}", "cat ~/Library/App*/drip/agenda/.server-key",
              "ls ~/Library/Application\\ Support/d*", "cat productiv*.db", "sqlite3 *.db .tables"]
        ok = ["ls Outputs", "cd Outputs && python3 ok.py", "bash -c 'ls Outputs'", "python3 -m unittest", "easy8 issue show -id 1 -json"]
        for c in no:
            self.assertTrue(hook("Bash", {"command": c}, tmp), c)
        for c in ok:
            self.assertFalse(hook("Bash", {"command": c}, tmp), c)
        for tool, a in (("Read", {"file_path": os.path.expanduser("~/Library/Application Support/drip/agenda/config.json")}),
                        ("Read", {"file_path": os.path.expanduser("~/Library/Application Support/drip/agenda/.server-key")}),
                        ("Glob", {"pattern": os.path.expanduser("~/Library/Application Support/drip/agenda/.serv*")}),
                        ("Grep", {"path": os.path.expanduser("~/Library/Application Support/drip"), "pattern": "x"}),
                        ("Glob", {"pattern": "**/.serv*"}), ("Read", {"file_path": os.path.expanduser("~/Library/App*/drip/agenda/log")})):
            self.assertTrue(hook(tool, a, tmp), (tool, a))
        self.assertFalse(hook("Read", {"file_path": str(Path(tmp, "SSOT.md"))}, tmp))

    def test_own_draft_and_normal_read_skill_still_work(self):
        cmd = f"python3 '{server.DRIP_V2}' draft --db '{server.ITEMS_DB}' --item 4 --text-file '/x/card-4.md'"
        self.assertFalse(hook("Bash", {"command": cmd}, tempfile.mkdtemp()))
        act = f"python3 '{server.DRIP_V2}' act --db '{server.ITEMS_DB}' --item 4 --action waiting --text \"Which one?\""
        self.assertFalse(hook("Bash", {"command": act}, tempfile.mkdtemp()))
        for t in ("mcp__claude_ai_Easy8_MCP__easy8_issues_get", "mcp__claude_ai_Microsoft_365__outlook_email_search"):
            self.assertFalse(hook(t, {}, "."), t)
        self.assertFalse(hook("Skill", {"skill": "inbox"}, "."))


class Items(unittest.TestCase):
    def test_other_step_example_keeps_only_step_and_its_prompt(self):
        c = {"id": 41, "state": "new", "source": "easy8", "title": "#1 Made-up", "who": "Petra", "url": "u", "snippet": "s",
             "suggested_step": {"label": "a", "prompt": "/inbox u"}}
        text = server.editable_prompt(c, "/quick-estimate u", [])
        self.assertIn("Before anything else read SSOT.md", text)
        self.assertEqual(dv.step_part(text), "/quick-estimate u")
        self.assertEqual(dv.step_part("no step line here"), "no step line here")

    def test_step_in_rules_file_has_english_reason(self):
        rules = json.loads(Path(dv.STEP_RULES).read_text(encoding="utf-8"))
        rules = rules.get("rules", rules)
        v5 = next(r for r in rules if r["id"] == "V5")
        self.assertEqual(v5["why"], "A task in the skill store (AI Asset)")

    def test_skill_after_words_gets_an_explicit_run_line(self):
        c = {"id": 41, "state": "new", "source": "mail", "title": "t", "who": "P", "url": "", "snippet": "s", "folder": None,
             "suggested_step": {"label": "/inbox", "prompt": "/inbox x"}}
        txt = server.editable_prompt(c, "please /inbox the thread", [])
        self.assertIn("Run the skill command /inbox first", server.skill_line(txt))
        self.assertEqual(server.skill_line(server.editable_prompt(c, "/inbox the thread", [])), "")
        self.assertEqual(server.skill_line(server.editable_prompt(c, "look at /Users/x/file", [])), "")
        sent = []
        with mock.patch.object(server, "find_card", return_value=dict(c, folder=server.WORK / "Drip")), \
                mock.patch.object(server, "card_folder", return_value=str(server.WORK / "Drip")), \
                mock.patch.object(server, "drip", return_value={"ok": True}), mock.patch.object(server, "agents", return_value=[]), \
                mock.patch.object(server, "fetch_images", return_value=[]), mock.patch.object(server, "set_card_folder"), \
                mock.patch.object(server.subprocess, "run", side_effect=lambda a, **k: sent.append(a) or
                                  mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")):
            server._start(41, None, text=txt, label="x")
        prompt = next(a for a in sent if "--bg" in a)[-1]
        self.assertIn("Run the skill command /inbox first", prompt)


if __name__ == "__main__":
    unittest.main()


class Sandbox(unittest.TestCase):
    def test_sessions_get_the_bash_sandbox_without_network(self):
        s = json.loads(server.session_tools({})["settings"])
        sb = s["sandbox"]
        self.assertTrue(sb["enabled"])
        self.assertFalse(sb["allowUnsandboxedCommands"])
        self.assertEqual(sb["network"]["allowedDomains"], [])
        self.assertEqual(sb["network"]["deniedDomains"], ["*"])
        self.assertIn(str(server.DRAFTS), sb["filesystem"]["allowWrite"])
        self.assertIn(str(server.DATA), sb["filesystem"]["denyWrite"])
        self.assertNotIn("PATTERNS_OFF", s["hooks"]["PreToolUse"][0]["hooks"][0]["command"])

    def test_pattern_switch_is_test_only_and_off_by_default(self):
        with mock.patch.dict(os.environ, {"DRIP_AGENDA_TEST_NO_PATTERNS": "1"}):
            self.assertIn("DRIP_GUARD_PATTERNS_OFF=1", server.session_tools({})["settings"])
        self.assertNotIn("PATTERNS_OFF", server.session_tools({})["settings"])
