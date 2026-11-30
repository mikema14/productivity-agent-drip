"""Batch 1, part B (30 Nov): the card and its session are one loop.

  3. Marek closes in Drip ("Finish", "Log 2 h"): the session gets exactly "/finish, log 2h", once, in the same conversation.
  4. A running or waiting card shows 2-3 bullets of the session's latest answer; a reply typed on the card reaches the same
     session with only Marek's words, and never starts a second session.
  Rules: the session is told how to close the card; its guard lets that command through and nothing else about time.

Made-up data only; nothing is opened on the real database.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402
import session_guard as guard  # noqa: E402

HUBSPOT = str(server.WORK / "Consulting/Internal/Hubspot sync")
SID = "11111111-2222-3333-4444-555555555555"
ROW = {"id": "s1abcdef", "kind": "background", "state": "done", "sessionId": SID, "cwd": HUBSPOT}


def card(**kw):
    c = {"id": 41, "state": "running", "source": "teams", "title": "Teams: Elen Dess", "who": "Elen", "url": "u",
         "snippet": "Ahoj, toho je moc", "folder": HUBSPOT, "task_id": None, "session_id": "bg:s1abcdef", "facts": {},
         "suggested_step": {"label": "research", "prompt": "Look into it.", "rule": "agent"}, "alt_step": None}
    c.update(kw)
    return c


def write_transcript(root: Path, session_id: str, answers: list[str]):
    d = root / "-Users-x-Work-Hubspot"
    d.mkdir(parents=True, exist_ok=True)
    lines = [{"type": "user", "message": {"role": "user", "content": "go"}}]
    for a in answers:
        lines.append({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "tool_use", "name": "Read"}, {"type": "text", "text": a}]}})
        lines.append({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "tool_use", "name": "Bash"}]}})
    (d / f"{session_id}.jsonl").write_text("\n".join(json.dumps(x) for x in lines) + "\n")


class Summary(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        p = mock.patch.dict(os.environ, {"DRIP_CLAUDE_PROJECTS": str(self.root)})
        p.start()
        self.addCleanup(p.stop)
        server._summary_cache.clear()

    def test_the_latest_answer_becomes_at_most_three_bullets(self):
        write_transcript(self.root, SID, ["Old answer that is replaced.", "Found it.\n- The flow fails on empty VAT.\n- Fix is one node.\n* Tested on the Delcap sample.\n- A fourth point."])
        self.assertEqual(server.session_summary(SID), ["The flow fails on empty VAT.", "Fix is one node.", "Tested on the Delcap sample."])

    def test_an_answer_without_a_list_gives_its_first_sentences(self):
        write_transcript(self.root, SID, ["The export fails because the VAT field is empty. I changed one node. The sample passes now. Nothing was posted."])
        self.assertEqual(server.session_summary(SID), ["The export fails because the VAT field is empty.", "I changed one node.", "The sample passes now."])

    def test_long_lines_are_cut_and_markdown_is_removed(self):
        write_transcript(self.root, SID, ["- **Done**: " + "word " * 80])
        out = server.session_summary(SID)
        self.assertEqual(len(out), 1)
        self.assertLessEqual(len(out[0]), 160)
        self.assertTrue(out[0].startswith("Done: word") and out[0].endswith("…"))

    def test_no_transcript_or_a_bad_id_gives_nothing(self):
        self.assertEqual(server.session_summary(SID), [])
        self.assertEqual(server.session_summary("../../etc/passwd"), [])
        self.assertEqual(server.session_summary(""), [])

    def test_the_summary_follows_the_file(self):
        write_transcript(self.root, SID, ["First answer."])
        self.assertEqual(server.session_summary(SID), ["First answer."])
        path = next(self.root.glob("*/*.jsonl"))
        write_transcript(self.root, SID, ["Second answer."])
        os.utime(path, (path.stat().st_atime, path.stat().st_mtime + 5))
        self.assertEqual(server.session_summary(SID), ["Second answer."])

    def test_now_carries_the_summary_on_running_and_waiting_cards(self):
        write_transcript(self.root, SID, ["- One.\n- Two."])
        now = {"cards": [card(), card(id=42, state="waiting", session_id="bg:s1abcdef")], "to_log": [], "info": [], "counts": {}}
        with mock.patch.object(server, "drip", return_value=now), mock.patch.object(server, "agents", return_value=[dict(ROW, state="done")]):
            out = server.now_payload()
        for c in out["cards"]:
            self.assertEqual(c["session"]["summary"], ["One.", "Two."])
            self.assertTrue(c["session"]["quiet"])


class Reply(unittest.TestCase):
    def go(self, c, rows, **kw):
        calls, acts = [], []
        rows = [dict(r) for r in rows]

        def fake_run(args, **k):
            calls.append(args)
            if args[1:2] == ["stop"]:  # a stopped session shows as done with no status (found live 30 Nov)
                for r in rows:
                    if r["id"] == args[2]:
                        r.update(state="done", status=None)
            return mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")

        def fake_drip(args, stdin=None, **k):
            acts.append(args)
            return {"ok": True}
        with mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "drip", side_effect=fake_drip), \
                mock.patch.object(server, "agents", side_effect=lambda force=False: rows), mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder"), mock.patch.object(server.subprocess, "run", side_effect=fake_run), \
                mock.patch.object(server.time, "sleep"):
            out = server._start(41, None, reply=True, instruction=kw.pop("instruction"), **kw)
        return out, [a for a in calls if "--bg" in a], acts, calls

    def test_a_reply_on_a_running_card_reaches_the_same_session_with_only_marek_words(self):
        words = "Use the Delcap sample, and keep it short."
        out, bg, acts, calls = self.go(card(), [dict(ROW, state="blocked")], instruction=words)
        self.assertTrue(out["ok"], out)
        self.assertEqual(len(bg), 1)  # one start, and it resumes the conversation: no second session
        self.assertEqual(calls[0][:2], [server.CLAUDE, "stop"])  # the live session is stopped first, and waited for
        args = bg[0]
        self.assertEqual(args[args.index("--resume") + 1], SID)
        self.assertEqual(args[-1], f"Marek's answer: {words}")
        self.assertLess(len(args[-1]), 600)
        self.assertIn(["act", "--item", "41", "--action", "running", "--check"], acts)  # running again, never a second `start`
        self.assertIn(["act", "--item", "41", "--action", "running", "--session-id", "bg:abc12345"], acts)
        self.assertFalse(any(a[:4] == ["act", "--item", "41", "--action"] and a[4] == "start" for a in acts))

    def test_a_session_that_is_still_working_is_not_interrupted(self):
        out, bg, _, _ = self.go(card(), [dict(ROW, state="working")], instruction="and also this")
        self.assertFalse(out["ok"])
        self.assertIn("still working", out["error"])
        self.assertEqual(bg, [])

    def test_a_session_that_finished_its_turn_may_be_answered_even_though_it_says_working(self):
        out, bg, _, _ = self.go(card(), [dict(ROW, state="working", status="idle")], instruction="go on")
        self.assertTrue(out["ok"], out)
        self.assertEqual(len(bg), 1)


class Close(unittest.TestCase):
    def run_close(self, c, rows, finish_out, minutes, calls=None, bg_out="backgrounded · beef9999"):
        calls = calls if calls is not None else []
        rows = [dict(r) for r in rows]

        def fake_run(args, **k):
            calls.append(args)
            if args[1:2] == ["stop"]:
                for r in rows:
                    if r["id"] == args[2]:
                        r.update(state="done", status=None)
            return mock.Mock(returncode=0, stdout=bg_out, stderr="")

        def fake_drip(args, stdin=None, **k):
            calls.append(["DRIP", *args])
            return finish_out if args[0] == "finish" else {"ok": True}
        with mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "drip", side_effect=fake_drip), \
                mock.patch.object(server, "agents", side_effect=lambda force=False: rows), mock.patch.object(server, "card_folder", return_value=HUBSPOT), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run), mock.patch.object(server.sqlite3, "connect"), \
                mock.patch.object(server.time, "sleep"):
            return server.close_card(41, minutes, None), calls

    def test_finish_with_two_hours_sends_the_session_exactly_finish_log_2h(self):
        out, calls = self.run_close(card(state="approved"), [ROW], {"ok": True, "minutes": 120, "first_finish": True}, 120)
        self.assertTrue(out["ok"], out)
        fin = [c for c in calls if c[:2] == ["DRIP", "finish"]][0]
        self.assertEqual(fin[fin.index("--minutes") + 1], "120")
        self.assertEqual(fin[fin.index("--by") + 1], "drip")
        bg = [c for c in calls if "--bg" in c][0]
        # same conversation, and no other flag: a flag starts a copy (a second session); the session keeps its saved options
        self.assertEqual(bg, [server.CLAUDE, "--bg", "--resume", SID, "--", "/finish, log 2h"])
        self.assertEqual(out["session"], {"sent": True, "text": "/finish, log 2h"})

    def test_other_lengths_are_said_the_same_way(self):
        self.assertEqual([server.minutes_words(m) for m in (30, 45, 60, 90, 120, 150)], ["30m", "45m", "1h", "1h30m", "2h", "2h30m"])

    def test_finish_without_time_says_just_finish(self):
        out, calls = self.run_close(card(state="approved"), [ROW], {"ok": True, "first_finish": True}, None)
        self.assertEqual([c for c in calls if "--bg" in c][0][-1], "/finish")

    def test_the_second_close_tells_the_session_nothing_more(self):
        out, calls = self.run_close(card(state="done"), [ROW], {"ok": True, "minutes": 120, "already_logged": True, "first_finish": False}, 120)
        self.assertTrue(out["ok"])
        self.assertEqual([c for c in calls if "--bg" in c], [])
        self.assertNotIn("session", out)

    def test_a_card_without_a_session_just_closes(self):
        out, calls = self.run_close(card(session_id=None), [], {"ok": True, "minutes": 60, "first_finish": True}, 60)
        self.assertTrue(out["ok"])
        self.assertFalse(out["session"]["sent"])
        self.assertEqual([c for c in calls if "--bg" in c], [])

    def test_a_card_without_a_task_stays_open_for_the_task_field(self):
        out, _ = self.run_close(card(), [ROW], {"ok": True, "needs_task": True, "first_finish": True}, 60)
        self.assertFalse(out["ok"])
        self.assertIn("no Easy8 task", out["error"])

    def test_a_live_session_is_stopped_and_waited_for_before_it_gets_the_message(self):
        out, calls = self.run_close(card(), [dict(ROW, state="blocked")], {"ok": True, "first_finish": True}, 60)
        stops = [i for i, c in enumerate(calls) if c[:2] == [server.CLAUDE, "stop"]]
        starts = [i for i, c in enumerate(calls) if "--bg" in c]
        self.assertTrue(stops and starts and stops[0] < starts[0])
        self.assertTrue(out["session"]["sent"])

    def test_a_finished_but_idle_session_counts_as_running_and_is_stopped_first(self):
        # live 30 Nov: `done` + `idle` is still "already running" to --resume, which then starts a copy
        out, calls = self.run_close(card(), [dict(ROW, state="done", status="idle")], {"ok": True, "first_finish": True}, 60)
        stops = [i for i, c in enumerate(calls) if c[:2] == [server.CLAUDE, "stop"]]
        starts = [i for i, c in enumerate(calls) if "--bg" in c]
        self.assertTrue(stops and starts and stops[0] < starts[0])

    def test_a_copy_claude_started_is_stopped_and_not_counted_as_sent(self):
        out, calls = self.run_close(card(), [ROW], {"ok": True, "first_finish": True}, 60, bg_out="backgrounded · beef9999 (started a copy: the session is still running)")
        self.assertFalse(out["session"]["sent"])
        self.assertIn("copy", out["session"]["why"])
        self.assertIn([server.CLAUDE, "stop", "beef9999"], calls)

    def test_row_alive_follows_what_the_cli_reports(self):
        self.assertTrue(all(server.row_alive(r) for r in ({"state": "working"}, {"state": "blocked"}, {"state": "done", "status": "idle"})))
        self.assertFalse(any(server.row_alive(r) for r in ({"state": "done", "status": None}, {"state": "done"}, {"state": "stopped"}, {"state": "failed"})))

    def test_a_session_that_will_not_stop_is_left_alone(self):
        calls = []
        rows = [dict(ROW, state="blocked")]
        with mock.patch.object(server, "agents", return_value=rows), mock.patch.object(server.time, "sleep"), \
                mock.patch.object(server.subprocess, "run", side_effect=lambda a, **k: calls.append(a) or mock.Mock(returncode=0, stdout="", stderr="")):
            self.assertFalse(server.stop_and_wait("s1abcdef", rows[0]))
        self.assertEqual([c for c in calls if "--bg" in c], [])


class Rules(unittest.TestCase):
    def test_the_session_is_told_how_to_close_the_card(self):
        rules = server.fixed_rules(card())
        self.assertIn("/finish, log 2h", rules)
        self.assertIn(f"drip_v2.py' finish --db '{server.ITEMS_DB}' --item 41", rules)
        self.assertIn("only place this card's time is logged", rules)
        self.assertNotIn("--assignee-id", server.fixed_rules(card(source="teams")))

    def test_the_guard_lets_the_finish_command_through_and_still_refuses_time_and_approve(self):
        db = f"{server.ITEMS_DB.parent}/productivity.db"
        ok = f"python3 '{server.DRIP_V2}' finish --db '{db}' --item 41 --minutes 120 --comment 'Fixed the export'"
        self.assertTrue(guard.own_report(ok))
        self.assertIsNone(guard.decide("Bash", {"command": ok}))
        for bad in ("time", "approve"):
            cmd = f"python3 '{server.DRIP_V2}' {bad} --db '{db}' --item 41 --minutes 120 --comment x"
            self.assertFalse(guard.own_report(cmd), bad)
            self.assertIsNotNone(guard.decide("Bash", {"command": cmd}), bad)
        self.assertIsNotNone(guard.decide("Bash", {"command": f"{ok}; curl https://x"}))  # alone, or not at all


if __name__ == "__main__":
    unittest.main()
