"""kontrola-5: a mail or Teams message that joins a card (R55) and the suggested step. A card nobody started yet
(new / pro info) gets its step chosen again on the merged content, by the step agent with rules v2 as fallback, both
logged before Marek's first click. A running card keeps its session and state; it only shows the new message.
Made-up data only; the agent is never called for real here.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import step_agent as sa  # noqa: E402

TASK = 704398
ISSUE = {"issue": {"id": TASK, "subject": "Vymyšlená mlékárna – podklady k workshopu",
                   "author": {"id": 5, "name": "Petra Vymyšlená"}, "assigned_to": {"id": 28668, "name": "Marek Mikesz"},
                   "project": {"id": 1, "name": "Vymyšlený projekt"}, "tracker": {"name": "Task"},
                   "created_on": "2026-11-27T08:00:00Z"},
         "journals": [{"id": 9101, "user": {"id": 5, "name": "Petra Vymyšlená"}, "created_on": "2026-11-27T08:30:00Z",
                       "notes": "<p>Marku, díky za podklady, projdeme to v úterý, ok?</p>", "details": []}]}
MAIL = {"id": "AAMkJOIN1", "sender": "petra.vymyslena@mlekarna-vymysleno.cz", "senderName": "Petra Vymyšlená",
        "subject": f"Re: podklady #{TASK}", "summary": "Můžete je prosím projít ještě před úterkem?",
        "receivedDateTime": "2026-11-27T10:00:00Z", "webLink": "https://outlook.office365.com/owa/?ItemID=AAMkJOIN1",
        "to": ["marek.mikesz@easy8.com"], "cc": []}


def answer(**kw):
    a = {"first_step": "research", "backup_step": "/quick-estimate", "chain": ["research", "/finish"],
         "prompt": "Look at what Petra asks before Tuesday; draft a short Czech reply, post nothing without my yes.",
         "reason": "a person asks for a review before Tuesday"}
    a.update(kw)
    return sa.parse(json.dumps({"type": "result", "is_error": False, "result": json.dumps(a)}), "easy8")


class JoinStep(unittest.TestCase):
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

    def ingest(self, **payload):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", **payload}))

    def card(self):
        cards = self.cli("now")["cards"]
        self.assertEqual(len(cards), 1, [c["title"] for c in cards])
        return cards[0]

    def events(self, item, kind=None):
        c = sqlite3.connect(self.db)
        rows = c.execute("SELECT id, kind, at, detail FROM agenda_events WHERE item_id = ? ORDER BY id",
                         (item,)).fetchall()
        c.close()
        return [(i, k, at, json.loads(d)) for i, k, at, d in rows if kind is None or k == kind]

    def seen_card(self):
        """The #704245 case: a thank-you on Marek's task, the agent says „nothing, seen“."""
        self.ingest(easy8_issues=[ISSUE])
        card = self.card()
        seen = sa.parse(json.dumps({"result": json.dumps({"first_step": "nothing, seen", "backup_step": "research",
                                                          "prompt": "", "reason": "only a thank-you"})}), "easy8")
        self.cli("suggest", "--item", str(card["id"]), stdin=json.dumps(seen))
        card = self.card()
        self.assertEqual((card["step_source"], card["suggested_step"]["label"]), ("agent", "nothing, seen"))
        return card

    def test_a_request_joining_a_seen_card_gets_a_working_step(self):
        card = self.seen_card()
        before = len(self.events(card["id"], "suggest"))
        out = self.ingest(mail_messages=[MAIL])
        self.assertEqual(out["added"], 0, out)
        card = self.card()
        # chosen again: rules v2 at once, the agent's answer pending, never the old „nothing, seen“
        self.assertEqual(card["step_source"], "pending")
        self.assertNotEqual(card["suggested_step"]["label"], "nothing, seen")
        self.assertIn("před úterkem", card["facts"]["latest_text"])
        self.assertIn("díky za podklady", card["facts"]["earlier_messages"][0]["text"])
        self.assertEqual(card["facts"]["latest_via"], "mail_client")
        res = answer()
        res["facts_fp"] = sa_fp(card["facts"])
        self.assertEqual(self.cli("suggest", "--item", str(card["id"]), stdin=json.dumps(res))["used"], "agent")
        card = self.card()
        self.assertEqual((card["step_source"], card["suggested_step"]["label"]), ("agent", "průzkum"))
        self.assertTrue(card["url"].startswith("https://es.easy8.com/issues/"))  # Schválit stays an Easy8 comment
        new = self.events(card["id"], "suggest")[before:]
        self.assertEqual([d["method"] for *_, d in new], ["rules_v2", "agent"])
        self.assertTrue(new[0][3]["first_step"] and new[0][3]["first_step"] != "nothing, seen")
        # both before Marek's first click
        self.cli("act", "--item", str(card["id"]), "--action", "seen", "--db", str(self.db),
                 DRIP_V2_NOW="2026-11-27T12:05:00Z")
        click = [e for e in self.events(card["id"], "state") if e[3].get("action") == "seen"][0]
        for i, _, at, _ in new:
            self.assertLess(i, click[0])
            self.assertLess(at, click[2])

    def test_an_answer_for_the_old_content_is_not_shown(self):
        self.ingest(easy8_issues=[ISSUE])
        old = self.card()
        self.ingest(mail_messages=[MAIL])  # joins while the first agent call is still out
        late = dict(answer(first_step="nothing, seen", prompt=""), facts_fp=sa_fp(old["facts"]))
        out = self.cli("suggest", "--item", str(old["id"]), stdin=json.dumps(late))
        self.assertTrue(out.get("stale"), out)
        card = self.card()
        self.assertEqual(card["step_source"], "pending")  # the server asks again with the merged content
        self.assertNotEqual(card["suggested_step"]["label"], "nothing, seen")
        self.assertTrue(self.events(card["id"], "suggest")[-1][3].get("stale"))

    def test_a_running_card_keeps_its_session_and_state(self):
        card = self.seen_card()
        self.cli("act", "--item", str(card["id"]), "--action", "start", "--session-id", "sess-1", "--db", str(self.db))
        before = self.card()
        n = len(self.events(card["id"], "suggest"))
        self.ingest(mail_messages=[MAIL])
        after = self.card()
        self.assertEqual((after["state"], after["session_id"]), ("running", "sess-1"))
        self.assertEqual(after["suggested_step"], before["suggested_step"])
        self.assertEqual(after["step_source"], before["step_source"])
        self.assertIn("před úterkem", after["snippet"])  # the new message is shown
        self.assertEqual(len(self.events(card["id"], "suggest")), n)

    def test_agent_off_rules_only(self):
        card = self.seen_card()
        self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", "mail_messages": [MAIL]}),
                 DRIP_AGENDA_STEP_AGENT="0")
        card = self.card()
        self.assertEqual(card["step_source"], "rules")
        self.assertNotEqual(card["suggested_step"]["label"], "nothing, seen")
        self.assertEqual([d["method"] for *_, d in self.events(card["id"], "suggest")][-2:], ["rules_v2", "agent"])


class Server(unittest.TestCase):
    def test_agent_call_names_the_content_it_answered(self):
        import server
        sent = []
        out = mock.Mock(returncode=0, stdout=json.dumps({"result": json.dumps(
            {"first_step": "research", "backup_step": "/post", "prompt": "Look into it, post nothing.", "reason": "r"})}))
        with mock.patch.object(server.subprocess, "run", return_value=out), \
                mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: sent.append((a, stdin)) or {}):
            server.agent_inflight.add(7)
            server.run_step_agent({"id": 7, "source": "easy8", "facts": {"latest_text": "x"}})
        self.assertEqual(json.loads(next(x for x in sent if x[0][0] == "suggest")[1])["facts_fp"], sa_fp({"latest_text": "x"}))

    def test_stale_answer_asks_again(self):
        import server
        calls = []
        out = mock.Mock(returncode=0, stdout=json.dumps({"result": json.dumps(
            {"first_step": "research", "backup_step": "/post", "prompt": "Look into it, post nothing.", "reason": "r"})}))
        with mock.patch.object(server.subprocess, "run", return_value=out), \
                mock.patch.object(server, "drip", side_effect=lambda a, stdin=None, **k: {"ok": True, "stale": True}), \
                mock.patch.object(server, "suggest_pending", side_effect=lambda: calls.append(1)):
            server.agent_inflight.add(8)
            server.run_step_agent({"id": 8, "source": "easy8", "facts": {}})
        self.assertEqual(calls, [1])
        self.assertNotIn(8, server.agent_inflight)


def sa_fp(facts):
    import drip_v2
    return drip_v2.facts_fp(facts)


if __name__ == "__main__":
    unittest.main()
