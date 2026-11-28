"""Launch control (R47, R48): the preview shows what will run; the session gets exactly the previewed text plus
Drip's fixed rules, only read tools, and runs in a project folder, never in Work/ itself.

  python3 -m unittest discover -s agenda/tests
"""
import sys, unittest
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

    def test_preview_shows_prompt_rules_folder_skill_tools(self):
        with mock.patch.object(server, "find_card", return_value=card(folder=HUBSPOT)), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(41)
        self.assertIn("Krok: /second-opinion u", p["text"])
        self.assertIn("Pravidla Dripu", p["rules"])
        self.assertEqual(p["folder_label"], "Consulting/Internal/Hubspot sync")
        self.assertEqual((p["skill"], p["rule"]), ("/second-opinion", "R3"))
        labels = [g["label"] for g in p["tools"]["allow"]]
        self.assertIn("Leexi (čtení)", labels)
        self.assertIn("Easy8 zápis", p["tools"]["deny"])

    def test_edited_text_reaches_the_session_unchanged(self):
        c = card(folder=HUBSPOT)
        text = "Můj vlastní text.\n\nNic jiného nedělej."
        out, bg = self.start(c, text=text)
        self.assertTrue(out["ok"], out)
        args, cwd = bg[0]
        self.assertEqual(args[-1], text + "\n\n" + server.fixed_rules(c))
        self.assertEqual(cwd, HUBSPOT)
        allowed = args[args.index("--allowedTools") + 1:args.index("--disallowedTools")]
        denied = args[args.index("--disallowedTools") + 1:args.index("--")]
        self.assertIn("mcp__leexi__query_calls", allowed)
        self.assertIn("mcp__claude_ai_Microsoft_365__outlook_email_search", allowed)
        self.assertNotIn("mcp__claude_ai_Microsoft_365__outlook_create_reply_draft", allowed)
        self.assertIn("mcp__claude_ai_Easy8_MCP__easy8_issues_comments_create", denied)
        self.assertIn("mcp__claude_ai_Microsoft_365__outlook_create_draft", denied)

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

    def test_made_up_test_card_runs_in_drip(self):
        out, bg = self.start(card(title="#704237 TEST Drip Agenda – smazat: x"), text="x")
        self.assertEqual(bg[0][1], str(server.WORK / "Drip"))

    def test_mail_card_reads_only_mail(self):
        c = card(source="mail", folder=HUBSPOT, mail_id="AAMk")
        out, bg = self.start(c, text="x")
        args = bg[0][0]
        allowed = args[args.index("--allowedTools") + 1:args.index("--disallowedTools")]
        mcp = [t for t in allowed if t.startswith("mcp__")]
        self.assertEqual(sorted(mcp), ["mcp__claude_ai_Microsoft_365__outlook_email_search",
                                       "mcp__claude_ai_Microsoft_365__read_resource"])

    def test_step_rules_list(self):
        r = server.step_rules()
        self.assertTrue(r["ok"], r)
        first = r["rules"][0]
        self.assertTrue(first["when"] and first["step"]["label"])


if __name__ == "__main__":
    unittest.main()
