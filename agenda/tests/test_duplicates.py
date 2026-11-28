"""R55: no second card for the same task. A mail or Teams message from a person that names exactly one task whose card
exists (or is made in the same run) updates that card; es@easy8.com notifications never make a mail card.
Made-up data only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASK = 704299
ISSUE = {"issue": {"id": TASK, "subject": "Vymyšlený úkol: export do Excelu", "author": {"id": 5, "name": "Petra Vymyšlená"},
                   "assigned_to": {"id": 28668, "name": "Marek Mikesz"}, "project": {"id": 1, "name": "Vymyšlený projekt"},
                   "tracker": {"name": "Task"}, "created_on": "2026-11-27T08:00:00Z"},
         "journals": [{"id": 9001, "user": {"id": 5, "name": "Petra Vymyšlená"}, "created_on": "2026-11-27T08:30:00Z",
                       "notes": "<p>Marku, můžeš prosím zkontrolovat ten export?</p>", "details": []}]}
MAIL = {"id": "AAMkDUP1", "sender": "jana.vymyslena@acme-vymysleno.cz", "senderName": "Jana Vymyšlená",
        "subject": f"Re: export #{TASK}", "summary": "Dobrý den, posílám ještě data k exportu, můžete se podívat?",
        "receivedDateTime": "2026-11-27T10:00:00Z", "webLink": "https://outlook.office365.com/owa/?ItemID=AAMkDUP1",
        "to": ["marek.mikesz@easy8.com"], "cc": []}
TEAMS = {"id": "t1", "chatId": "19:dup@unq.gbl.spaces", "createdDateTime": "2026-11-27T10:30:00Z",
         "from": {"displayName": "David Vymyšlený"}, "text": f"Ahoj, kouknul bys dnes na #{TASK}? Je to urgent."}
NOTIF = {"id": "AAMkNOTIF", "sender": "es@easy8.com", "senderName": "Easy8",
         "subject": f"[Vymyšlený projekt - Task #{TASK}] Vymyšlený úkol", "summary": f"https://es.easy8.com/issues/{TASK}",
         "receivedDateTime": "2026-11-27T10:40:00Z"}


class Duplicates(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_NOW": "2026-11-27T12:00:00Z", "DRIP_V2_WORK_ROOT": str(self.tmp)}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, **payload):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", **payload}))

    def task_card(self):
        cards = self.cli("now")["cards"]
        self.assertEqual(len(cards), 1, [c["title"] for c in cards])
        self.assertEqual(cards[0]["source"], "easy8")
        return cards[0]

    def merged(self, card_id):
        c = sqlite3.connect(self.db)
        m = json.loads(c.execute("SELECT merged_keys FROM agenda_items WHERE id = ?", (card_id,)).fetchone()[0])
        c.close()
        return m

    def test_a_mail_naming_the_task_updates_its_card(self):
        self.ingest(easy8_issues=[ISSUE])
        before = self.task_card()
        out = self.ingest(mail_messages=[MAIL])
        self.assertEqual(out["added"], 0, out)
        card = self.task_card()
        self.assertEqual(card["id"], before["id"])
        self.assertIn("Jana Vymyšlená", card["who"])
        self.assertIn("posílám ještě data", card["snippet"])
        self.assertIn("mail:AAMkDUP1", self.merged(card["id"]))
        self.assertTrue(card["url"].startswith("https://es.easy8.com/issues/"))  # Schválit stays an Easy8 comment
        self.assertIsNone(card["mail_id"])

    def test_a_mail_in_the_same_run_as_the_task(self):
        out = self.ingest(easy8_issues=[ISSUE], mail_messages=[MAIL])
        self.assertEqual(out["added"], 1, out)
        self.task_card()

    def test_b_teams_message_naming_the_task_updates_its_card(self):
        self.ingest(easy8_issues=[ISSUE])
        out = self.ingest(teams_messages=[TEAMS])
        self.assertEqual(out["added"], 0, out)
        card = self.task_card()
        self.assertEqual(card["who"], "David Vymyšlený")
        self.assertEqual(card["urgency"], 2)  # "urgent" in the message: the higher urgency wins
        self.assertIn(f"teams:{TEAMS['chatId']}:t1", self.merged(card["id"]))

    def test_two_task_numbers_keep_a_separate_card(self):
        self.ingest(easy8_issues=[ISSUE])
        two = dict(MAIL, id="AAMkDUP2", subject=f"#{TASK} a #704300", summary="Můžete se podívat na oba?")
        self.ingest(mail_messages=[two])
        self.assertEqual(len(self.cli("now")["cards"]), 2)

    def test_c_easy8_notification_never_makes_a_mail_card(self):
        self.ingest(easy8_issues=[ISSUE])
        out = self.ingest(mail_messages=[NOTIF])
        self.assertEqual(out["added"], 0, out)
        self.task_card()


if __name__ == "__main__":
    unittest.main()
