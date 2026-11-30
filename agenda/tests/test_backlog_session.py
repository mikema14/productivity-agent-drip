"""Session on a Backlog item: its card (made once, reused), the folder rules, plan mode by default and the mode choice that
never reaches bypassPermissions. Made-up items, scratch DB, claude stubbed.

  python3 -m unittest discover -s agenda/tests
"""
import json, sqlite3, sys, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402
from test_feedback_loop import Base  # noqa: E402
from test_launch import card as launch_card  # noqa: E402


class PlanSession(Base):
    def setUp(self):
        super().setUp()
        (self.tmp / "Drip").mkdir()
        acme = self.tmp / "Consulting" / "Clients" / "Acme Corp"
        acme.mkdir(parents=True)
        (acme / "CLAUDE.md").write_text("# Acme\n")
        c = sqlite3.connect(self.db)
        c.executescript("""INSERT INTO lists (id, name, "order") VALUES ('LF', 'Drip feedback', 9), ('LA', 'Acme Corp', 10), ('LM', 'Misc', 11);
          INSERT INTO list_items (id, list_id, title, "column", "order", description) VALUES
            ('i-fb', 'LF', 'The Later key is hard to find', 'backlog', 0,
             'From Drip feedback (2026-11-30 08:00): The Later key is hard to find.
Screenshots (1):
/shots/2026-11-30_080000-1.png'),
            ('i-acme', 'LA', 'Export fails on large files', 'backlog', 1, NULL),
            ('i-misc', 'LM', 'Think about pricing', 'backlog', 2, NULL);""")
        c.commit()
        c.close()

    def session(self, item):
        out = self.cli("plan-session", "--item", item)
        self.assertTrue(out["ok"], out)
        return out

    def card_row(self, cid):
        c = sqlite3.connect(self.db)
        c.row_factory = sqlite3.Row
        try:
            return c.execute("SELECT * FROM agenda_items WHERE id = ?", (cid,)).fetchone()
        finally:
            c.close()

    def test_feedback_item_opens_in_the_drip_folder_with_note_and_screenshot_in_the_prompt(self):
        out = self.session("i-fb")
        self.assertTrue(out["created"])
        r = self.card_row(out["card"])
        self.assertEqual(r["folder"], str(self.tmp / "Drip"))
        step = json.loads(r["suggested_step"])
        self.assertIn("The Later key is hard to find.", step["prompt"])
        self.assertIn("/shots/2026-11-30_080000-1.png", step["prompt"])
        self.assertEqual((r["source"], r["state"]), ("plan", "snoozed"))  # put aside like Later: only the item's row shows
        later = self.cli("now")["later"]
        self.assertEqual([c["id"] for c in later], [out["card"]])
        self.assertEqual(self.cli("now")["cards"], [])

    def test_other_list_gets_its_project_folder_or_none(self):
        self.assertEqual(self.card_row(self.session("i-acme")["card"])["folder"], str(self.tmp / "Consulting/Clients/Acme Corp"))
        self.assertIsNone(self.card_row(self.session("i-misc")["card"])["folder"])
        p = None
        with mock.patch.object(server, "find_card", return_value=dict(launch_card(id=5, folder=None), source="plan")), \
                mock.patch.object(server, "fetch_images", return_value=[]):
            p = server.preview(5)
        self.assertIsNone(p["folder"])  # empty: the panel asks Marek to pick one before Run

    def test_one_card_per_item_reused_and_done_card_closes_the_item(self):
        a = self.session("i-misc")
        b = self.session("i-misc")
        self.assertEqual((a["card"], b["card"], b["created"]), (a["card"], a["card"], False))
        self.assertEqual(self.q("SELECT COUNT(*) FROM agenda_items WHERE source = 'plan'")[0][0], 1)
        self.assertEqual(self.q("SELECT COUNT(*) FROM agenda_links WHERE kind = 'plan_item' AND ref = 'i-misc'")[0][0], 1)
        out = self.cli("act", "--db", str(self.db), "--item", str(a["card"]), "--action", "done")
        self.assertTrue(out["ok"], out)
        self.assertEqual(self.q("SELECT completed FROM list_items WHERE id = 'i-misc'")[0][0], 1)
        self.assertFalse(self.cli("plan-session", "--item", "i-misc")["ok"])  # a done item gets no new session
        # the other direction: the item done in the plan -> its put-aside card is done
        c = self.session("i-acme")["card"]
        con = sqlite3.connect(self.db)
        con.execute("UPDATE list_items SET completed = 1 WHERE id = 'i-acme'")
        con.commit()
        con.close()
        self.cli("now")
        self.assertEqual(self.card_row(c)["state"], "done")

    def test_the_item_card_is_found_by_the_server_for_the_launch_panel(self):
        out = server.drip(["plan-session", "--item", "i-fb"])
        found = server.find_card(out["card"])
        self.assertEqual((found["id"], found["source"]), (out["card"], "plan"))

    def test_a_feedback_prep_card_is_reused_by_session(self):
        con = sqlite3.connect(self.db)
        con.execute("INSERT INTO agenda_items (key, source, thread_key, state, title, created_at, updated_at) "
                    "VALUES ('drip-fix:i-fb', 'drip', 'drip-fix:i-fb', 'new', 'Drip fix: x', 'z', 'z')")
        cid = con.execute("SELECT id FROM agenda_items WHERE key = 'drip-fix:i-fb'").fetchone()[0]
        con.execute("INSERT INTO agenda_links (item_id, kind, ref, at) VALUES (?, 'plan_item', 'i-fb', 'z')", (cid,))
        con.commit()
        con.close()
        out = self.session("i-fb")
        self.assertEqual((out["card"], out["created"]), (cid, False))


class Mode(unittest.TestCase):
    def run_start(self, mode):
        calls = []

        def fake_run(args, **k):
            calls.append(args)
            return mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")
        c = launch_card(folder=str(server.WORK / "Consulting/Internal/Hubspot sync"))
        with mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "drip", return_value={"ok": True}), \
                mock.patch.object(server, "agents", return_value=[]), mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder"), mock.patch.object(server.subprocess, "run", side_effect=fake_run):
            out = server._start(41, None, text="Do it.", mode=mode) if mode is not None else server._start(41, None, text="Do it.")
        return out, [a for a in calls if "--bg" in a]

    def test_plan_and_auto_build_their_command_line_and_nothing_else_changes(self):
        (_, plan), (_, auto), (_, default) = self.run_start("plan"), self.run_start("auto"), self.run_start(None)
        self.assertEqual(plan[0][plan[0].index("--permission-mode") + 1], "plan")
        self.assertEqual(auto[0][auto[0].index("--permission-mode") + 1], "auto")
        self.assertEqual(default[0][default[0].index("--permission-mode") + 1], "auto")  # cards keep today's default
        self.assertIn("--disallowedTools", plan[0])
        self.assertEqual(plan[0][plan[0].index("--settings") + 1], auto[0][auto[0].index("--settings") + 1])
        self.assertEqual(plan[0][plan[0].index("--disallowedTools"):], auto[0][auto[0].index("--disallowedTools"):])

    def test_any_other_mode_is_refused_and_nothing_starts(self):
        for bad in ("bypassPermissions", "acceptEdits", "", "PLAN", "plan --dangerously-skip-permissions"):
            out, bg = self.run_start(bad)
            self.assertFalse(out["ok"], bad)
            self.assertEqual(bg, [], bad)
        self.assertEqual(server.PERMISSION_MODES, ("auto", "plan"))


if __name__ == "__main__":
    unittest.main()
