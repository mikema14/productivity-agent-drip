"""Batch 1, part C, the server side of Close (30 Nov, decisions 15 and 16).

  Close asks "Nothing to do" (the old "Seen, nothing": the card closes and the step agent's suggestion is scored) or "Not mine"
  (the card closes, the item goes into the morning lessons as noise). The third "Not mine" from one sender (or kind) makes Drip
  ask "Stop making cards from <sender>?"; nothing is filtered until Marek clicks, and a click filters only that sender or kind.

Made-up data and a temp DB only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import step_agent as sa  # noqa: E402

NOW = "2026-11-30T12:00:00Z"


def issue(i, subject, author="Petra Vymyšlená", project=1):
    return {"issue": {"id": i, "subject": subject, "author": {"id": 5, "name": author},
                      "assigned_to": {"id": 28668, "name": "Marek Mikesz"}, "project": {"id": project, "name": "Projekt"},
                      "tracker": {"name": "Task"}, "created_on": "2026-11-30T08:00:00Z"},
            "journals": [{"id": 9100 + i % 100, "user": {"id": 5, "name": author}, "created_on": "2026-11-30T08:30:00Z",
                          "notes": "<p>Marku, prosím zkontroluj export?</p>", "details": []}]}


class Close(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all", "agent_lessons": True, "project_first": False}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp), "DRIP_V2_DB": str(self.db),
                    "DRIP_V2_CONFIG": str(self.data / "config.json"), "DRIP_V2_NOW": NOW, "DRIP_V2_WORK_ROOT": str(self.tmp),
                    "DRIP_AGENDA_STEP_AGENT": "0", "DRIP_V2_SERVER_KEY": "k"}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin, capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def cards(self, *issues):
        self.cli("ingest", stdin=json.dumps({"fetched_at": NOW, "easy8_issues": list(issues)}))
        return {c["task_id"]: c["id"] for c in self.cli("now")["cards"]}

    def act(self, item, action):
        return self.cli("act", "--db", str(self.db), "--item", str(item), "--action", action)

    def test_nothing_to_do_is_the_old_seen_and_not_mine_closes_the_card_too(self):
        ids = self.cards(issue(710001, "One?"), issue(710002, "Two?"))
        a, b = ids[710001], ids[710002]
        self.assertEqual(self.act(a, "seen")["state"], "dismissed")
        out = self.act(b, "notmine")
        self.assertEqual((out["ok"], out["state"]), (True, "dismissed"), out)
        self.assertEqual([c["id"] for c in self.cli("now")["cards"]], [])
        self.assertTrue(self.act(b, "restore")["ok"])  # Undo works for both
        self.assertEqual([c["id"] for c in self.cli("now")["cards"]], [b])

    def test_not_mine_reaches_the_lessons_input_as_noise_and_nothing_to_do_does_not(self):
        ids = self.cards(issue(710001, "Newsletter-like question?", author="Spammer One"), issue(710002, "Real one?"))
        self.act(ids[710001], "notmine")
        self.act(ids[710002], "seen")
        got = self.cli("daily")
        self.assertTrue(got["due"], got)
        self.assertEqual(len(got["noise"]), 1)
        self.assertIn("Spammer One", got["noise"][0])
        msg = sa.daily_message([], [], got["noise"])
        self.assertIn("Not mine", msg)
        self.assertIn("Spammer One", msg)
        self.assertEqual(sa.daily_message([], ["x"], None).count("Not mine"), 0)

    def test_the_third_not_mine_from_one_sender_suggests_a_rule_and_nothing_is_filtered_without_a_click(self):
        ids = self.cards(*(issue(711000 + i, f"Ping {i}?", author="Noisy Sender") for i in range(3)))
        self.assertEqual(self.cli("now")["noise_suggestions"], [])
        for n, task in enumerate(sorted(ids)):
            self.act(ids[task], "notmine")
            sug = self.cli("now")["noise_suggestions"]
            self.assertEqual(len(sug), 1 if n == 2 else 0, (n, sug))
        self.assertEqual(sug[0]["label"], "Stop making cards from Noisy Sender?")  # the sender as written, case kept
        self.assertEqual(sug[0]["key"], "sender:easy8:noisy sender")                 # matched on the lowercased key
        self.assertEqual(sug[0]["count"], 3)
        # still no filter: a fourth item from that sender is a card
        self.assertEqual(len(self.cards(issue(711010, "Ping 10?", author="Noisy Sender"))), 1)

    def test_the_question_keeps_the_real_spelling_and_a_differently_cased_sender_counts_as_the_same(self):
        ids = self.cards(issue(715001, "A?", author="Tyrkys Bot"), issue(715002, "B?", author="TYRKYS BOT"), issue(715003, "C?", author="tyrkys bot"))
        for t in sorted(ids):
            self.act(ids[t], "notmine")
        sug = self.cli("now")["noise_suggestions"]
        self.assertEqual([(x["key"], x["count"]) for x in sug], [("sender:easy8:tyrkys bot", 3)])
        self.assertEqual(sug[0]["label"], "Stop making cards from tyrkys bot?")  # the newest spelling Marek closed

    def test_nothing_to_do_counts_for_no_rule(self):
        ids = self.cards(*(issue(712000 + i, f"Ping {i}?", author="Fine Sender") for i in range(3)))
        for t in ids:
            self.act(ids[t], "seen")
        self.assertEqual(self.cli("now")["noise_suggestions"], [])

    def test_the_click_mutes_only_that_sender_and_keep_stops_the_asking(self):
        ids = self.cards(*(issue(713000 + i, f"Ping {i}?", author="Noisy Sender") for i in range(3)))
        for t in ids:
            self.act(ids[t], "notmine")
        key = self.cli("now")["noise_suggestions"][0]["key"]
        self.assertTrue(self.cli("noise-rule", "--key", key, "--choice", "mute")["ok"])
        self.assertEqual(self.cli("now")["noise_suggestions"], [])
        after = self.cards(issue(713100, "Again from the noisy one?", author="Noisy Sender"), issue(713101, "From someone else?", author="Other Sender"))
        self.assertEqual(sorted(after), [713101])  # only the sender Marek said yes to is passed by
        # keep: asked once, never again
        ids2 = self.cards(*(issue(714000 + i, f"Q {i}?", author="Chatty Sender") for i in range(3)))
        for t in [t for t in ids2 if t >= 714000]:
            self.act(ids2[t], "notmine")
        key2 = [s for s in self.cli("now")["noise_suggestions"]][0]["key"]
        self.cli("noise-rule", "--key", key2, "--choice", "keep")
        self.assertEqual(self.cli("now")["noise_suggestions"], [])
        self.assertIn(714100, self.cards(issue(714100, "Q again?", author="Chatty Sender")))  # kept: still a card

    def test_only_the_server_may_switch_a_rule_on(self):
        env = dict(self.env, DRIP_V2_SERVER_KEY="wrong")
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), "noise-rule", "--key", "sender:easy8:x", "--choice", "mute"], capture_output=True, text=True, env=env)
        self.assertFalse(json.loads(p.stdout)["ok"])
        self.assertFalse(self.cli("noise-rule", "--key", "bad key", "--choice", "mute")["ok"])


if __name__ == "__main__":
    unittest.main()
