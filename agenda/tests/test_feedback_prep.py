"""Daily prep of the Drip feedback notes: every open Backlog item in list "Drip feedback" gets one read-only claude run and a
card in Waiting on you, joined to its item. Made-up notes, scratch DB, claude stubbed (never the real one).

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402
import feedback_prep as fp  # noqa: E402
import server  # noqa: E402
from test_feedback_loop import Base  # noqa: E402

FAKE_PREP = """#!PY
import json, os, sys
args = sys.argv[1:]
open(os.environ["FAKE_PREP_LOG"], "a").write(json.dumps({"args": args, "cwd": os.getcwd()}) + "\\n")
if os.path.exists(os.environ["FAKE_PREP_MODE"]) and open(os.environ["FAKE_PREP_MODE"]).read().strip() == "fail":
    sys.stderr.write("boom")
    sys.exit(1)
diag = {"problem": "The Later key is hidden when the list is long", "cause": "src/components/Agenda/desk/CardDetail.tsx:120",
        "plan": ["Show the key in the row", "Add a test"], "done_when": ["The key is visible at 800x600", "npm test green"], "size": "S"}
print(json.dumps({"result": json.dumps(diag)}))
"""


class Prep(Base):
    def setUp(self):
        super().setUp()
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        self.log, self.mode = self.tmp / "prep.log", self.tmp / "mode"
        fake = self.tmp / "prep_claude"
        fake.write_text(FAKE_PREP.replace("#!PY", "#!" + sys.executable))
        fake.chmod(0o755)
        patch = mock.patch.dict(os.environ, {"DRIP_V2_CLAUDE_BIN": str(fake), "FAKE_PREP_LOG": str(self.log),
                                             "FAKE_PREP_MODE": str(self.mode), "DRIP_V2_REPO_DIR": str(self.repo)})
        patch.start()
        self.addCleanup(patch.stop)
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO lists (id, name, \"order\", billable) VALUES ('LF', 'Drip feedback', 9, 0)")
        c.commit()
        c.close()
        self.ids = []

    def note(self, text, shots=None):
        i = f"fb-{len(self.ids) + 1}"
        desc = f"From Drip feedback (2026-11-28 08:0{len(self.ids)}): {text}"
        if shots:
            desc += f"\nScreenshots ({len(shots)}):\n" + "\n".join(shots)
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO list_items (id, list_id, title, \"column\", \"order\", description) VALUES (?, 'LF', ?, 'backlog', ?, ?)",
                  (i, text[:80], len(self.ids), desc))
        c.commit()
        c.close()
        self.ids.append(i)
        return i

    def runs(self):
        return [json.loads(ln) for ln in self.log.read_text().splitlines()] if self.log.exists() else []

    def drip_cards(self):
        return [c for c in self.cli("now")["cards"] if c["source"] == "drip"]

    def links(self):
        return dict(self.q("SELECT k.ref, a.id FROM agenda_links k JOIN agenda_items a ON a.id = k.item_id "
                           "WHERE k.kind = 'plan_item' AND a.source = 'drip'"))

    def test_by_default_notes_become_no_cards_the_prep_is_off_until_the_config_says_true(self):
        # batch 1 (30 Nov): "feedback notes no longer become Drip fix cards" (the morning job is switched off)
        self.cfg.write_text(json.dumps({"approve_issue_ids": "all"}))
        self.note("The Later key is hard to find")
        server.daily_tick()
        self.assertEqual((self.runs(), self.drip_cards()), ([], []))
        out = self.cli("feedback-prep", "--now")
        self.assertEqual((out["prepared"], out["why"]), (0, "off"))
        self.assertEqual(self.runs(), [])

    def test_three_notes_three_runs_three_cards_joined_and_a_second_tick_does_nothing(self):
        for t in ("The Later key is hard to find", "Feedback field is too small", "Toast hides the Undo button"):
            self.note(t)
        server.daily_tick()
        self.assertEqual(len(self.runs()), 3)
        cards = self.drip_cards()
        self.assertEqual(len(cards), 3)
        self.assertEqual({c["state"] for c in cards}, {"new"})
        self.assertEqual(sorted(self.links()), sorted(self.ids))
        c = [c for c in cards if c["title"] == "Drip fix: The Later key is hard to find"][0]
        self.assertIn("src/components/Agenda/desk/CardDetail.tsx:120", c["facts"]["latest_text"])
        self.assertEqual(c["suggested_step"]["label"], "build fix")
        self.assertIn("own branch", c["suggested_step"]["prompt"])
        self.assertIn("Never push, merge or install without Marek's yes", c["suggested_step"]["prompt"])
        self.assertTrue(c["folder"].endswith("/Drip"))
        server.daily_tick()
        self.assertEqual(len(self.runs()), 3)  # a second tick the same day: nothing new
        self.assertEqual(len(self.drip_cards()), 3)

    def test_the_prep_command_is_read_only_in_the_repo_with_the_note_and_screenshots(self):
        shot = str(self.tmp / "shots" / "2026-11-28_080000-1.png")
        self.note("Thumbnails overlap the field", [shot])
        server.daily_tick()
        run = self.runs()[0]
        a = run["args"]
        self.assertEqual(a[a.index("--tools") + 1], "Read,Grep,Glob")
        self.assertEqual(a[a.index("--allowedTools") + 1], "Read,Grep,Glob")
        for flag in ("--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"):
            self.assertIn(flag, a)
        self.assertEqual(a[a.index("--setting-sources") + 1], "")
        prompt = a[a.index("-p") + 1]
        self.assertIn("Thumbnails overlap the field", prompt)
        self.assertIn(shot, prompt)
        self.assertEqual(os.path.realpath(run["cwd"]), os.path.realpath(self.repo))
        self.assertEqual(fp.TOOLS, "Read,Grep,Glob")
        self.assertEqual((fp.TIMEOUT_S, fp.MAX_PER_DAY, fp.WORKERS), (900, 5, 2))
        with mock.patch.dict(os.environ):
            os.environ.pop("DRIP_V2_REPO_DIR")
            self.assertEqual(d.drip_repo(), d.WORK_ROOT / "Drip/productivity-agent-drip")

    def test_card_done_marks_the_item_done_and_a_removed_item_removes_the_card(self):
        a, b = self.note("First note"), self.note("Second note")
        server.daily_tick()
        cards = {c["title"]: c["id"] for c in self.drip_cards()}
        out = self.cli("act", "--db", str(self.db), "--item", str(cards["Drip fix: First note"]), "--action", "done")
        self.assertTrue(out["ok"], out)
        self.assertEqual(self.q("SELECT completed FROM list_items WHERE id = ?", a)[0][0], 1)
        self.assertEqual(self.q("SELECT completed FROM list_items WHERE id = ?", b)[0][0], 0)
        c = sqlite3.connect(self.db)
        c.execute("DELETE FROM list_items WHERE id = ?", (b,))
        c.commit()
        c.close()
        self.assertEqual([x["title"] for x in self.drip_cards()], [])  # done card leaves Waiting on you, the gone item's card too
        self.assertEqual(self.q("SELECT state FROM agenda_items WHERE id = ?", cards["Drip fix: Second note"])[0][0], "dismissed")

    def test_item_done_in_the_plan_makes_the_card_done(self):
        a = self.note("Plan side")
        server.daily_tick()
        c = sqlite3.connect(self.db)
        c.execute("UPDATE list_items SET completed = 1 WHERE id = ?", (a,))
        c.commit()
        c.close()
        self.cli("now")
        self.assertEqual(self.q("SELECT state FROM agenda_items WHERE source = 'drip'")[0][0], "done")

    def test_a_failing_prep_retries_next_day_and_after_two_failures_a_prep_failed_card_carries_the_note(self):
        self.mode.write_text("fail")
        self.note("Export button does nothing")
        server.daily_tick()
        self.assertEqual((len(self.runs()), len(self.drip_cards())), (1, 0))
        server.daily_tick()
        self.assertEqual(len(self.runs()), 1)  # tried today: the item waits for tomorrow
        os.environ["DRIP_V2_NOW"] = "2026-11-29T14:00:00Z"
        server.daily_tick()
        self.assertEqual(len(self.runs()), 2)
        cards = self.drip_cards()
        self.assertEqual(len(cards), 1)
        self.assertIn("prep failed", cards[0]["title"])
        self.assertIn("Export button does nothing", cards[0]["facts"]["latest_text"])
        self.assertIn("boom", cards[0]["facts"]["latest_text"] + json.dumps(self.q("SELECT detail FROM agenda_events WHERE item_id = ?", cards[0]["id"])))
        os.environ["DRIP_V2_NOW"] = "2026-11-30T14:00:00Z"
        server.daily_tick()
        self.assertEqual(len(self.runs()), 2)  # nothing is retried a third time

    def test_a_sixth_note_on_one_day_waits_for_the_next_day(self):
        for i in range(6):
            self.note(f"Note number {i + 1}")
        server.daily_tick()
        self.assertEqual((len(self.runs()), len(self.drip_cards())), (5, 5))
        server.daily_tick()
        self.assertEqual(len(self.runs()), 5)
        os.environ["DRIP_V2_NOW"] = "2026-11-29T14:00:00Z"
        server.daily_tick()
        self.assertEqual((len(self.runs()), len(self.drip_cards())), (6, 6))

    def test_feedback_prep_now_ignores_the_07_00_gate_and_the_daily_date(self):
        for i in range(3):
            self.note(f"Today note {i + 1}")
        os.environ["DRIP_V2_NOW"] = "2026-11-28T03:00:00Z"  # 04:00 in Prague: before the gate
        out = self.cli("feedback-prep")
        self.assertEqual((out["prepared"], len(self.runs())), (0, 0))
        out = self.cli("feedback-prep", "--now")
        self.assertEqual((out["prepared"], len(self.drip_cards())), (3, 3))
        # the daily date: notes that failed today are tried again by --now, a plain run leaves them
        self.mode.write_text("fail")
        self.note("Another note")
        os.environ["DRIP_V2_NOW"] = "2026-11-28T14:00:00Z"
        self.assertEqual(self.cli("feedback-prep")["prepared"], 1)
        self.assertEqual(self.cli("feedback-prep")["prepared"], 0)
        self.mode.write_text("ok")
        self.assertEqual(self.cli("feedback-prep", "--now")["prepared"], 1)
        self.assertEqual(len(self.drip_cards()), 4)

    def test_only_the_server_may_run_it_and_the_switch_turns_it_off(self):
        self.note("Switch test")
        self.assertFalse(self.cli("feedback-prep", DRIP_V2_SERVER_KEY="wrong").get("ok"))
        self.cfg.write_text(json.dumps({"approve_issue_ids": "all", "feedback_prep": False}))
        self.assertEqual(self.cli("feedback-prep", "--now")["prepared"], 0)
        self.assertEqual(self.runs(), [])

    def test_shadow_events_are_not_counted_and_the_note_parser_reads_the_item_description(self):
        note, files = fp.split_description("From Drip feedback (2026-11-28 08:00): Long note here\nScreenshots (2):\n/a/1.png\n/a/2.png", "t")
        self.assertEqual((note, files), ("Long note here", ["/a/1.png", "/a/2.png"]))
        self.assertEqual(fp.split_description("From Drip feedback (2026-11-28 08:00): (screenshot only)", "Screenshot feedback 2026-11-28")[0],
                         "Screenshot feedback 2026-11-28")
        self.assertIsNone(fp.parse("garbage"))
        self.assertIsNone(fp.parse(json.dumps({"result": json.dumps({"cause": "x"})})))


if __name__ == "__main__":
    unittest.main()
