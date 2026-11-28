"""Every item the collector passes by is written, with a short reason, into the collect event (skipped_items), so
"why is X not in the Agenda?" is answered from data. Temp databases only.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402


def mail(i, sender, subject, summary="", name=None, at="2026-11-27T09:00:00.000Z"):
    return {"id": f"AAMk{i}", "sender": sender, "senderName": name, "subject": subject, "summary": summary,
            "receivedDateTime": at}


def issue(iid, subject, closed=False, assignee=3, journals=()):
    return {"ok": True, "data": {"issue": {"id": iid, "subject": subject, "assigned_to": {"id": assignee},
            "status": {"id": 1, "is_closed": closed}, "created_on": "2026-11-27T08:00:00Z",
            "journals": list(journals)}}}


class SkippedItems(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / "config.json").write_text("{}")
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_NOW": "2026-11-27T12:00:00Z", "DRIP_V2_WORK_ROOT": str(self.tmp),
                    "DRIP_AGENDA_STEP_AGENT": "0"}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, **payload):
        out = self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", **payload}))
        c = sqlite3.connect(self.db)
        row = c.execute("SELECT detail FROM agenda_events WHERE kind = 'collect' ORDER BY id DESC").fetchone()
        c.close()
        return out, json.loads(row[0])

    def reasons(self, detail):
        return {x["title"]: x["reason"] for x in detail["skipped_items"]}

    def test_mail_and_old_and_known_reasons(self):
        mails = [mail(1, "marketing@bitwarden.com", "Black Friday", "x", "Bitwarden"),
                 mail(2, "petra@acme.cz", "Accepted: Workshop"),
                 mail(3, "tomas@coolpeople.cz", "Stará věc", "Prosím pošlete export?", at="2026-11-20T09:00:00Z"),
                 mail(4, "tomas@coolpeople.cz", "Nová věc", "Prosím pošlete export?")]
        _, det = self.ingest(mail_messages=mails)
        r = self.reasons(det)
        self.assertEqual(r["Black Friday"], "automated sender")
        self.assertEqual(r["Accepted: Workshop"], "automated mail: calendar or automatic mail")
        self.assertEqual(r["Stará věc"], "older than 3 days")
        self.assertNotIn("Nová věc", r)
        _, det = self.ingest(mail_messages=mails)  # the second run: the card's mail is already known
        self.assertEqual(self.reasons(det)["Nová věc"], "already known")
        self.assertEqual(det["skipped_total"], len(det["skipped_items"]))

    def test_easy8_closed_and_quiet_tasks(self):
        _, det = self.ingest(easy8_issues=[issue(700001, "Closed one", closed=True),
                                           issue(700002, "Not mine", assignee=99)])
        r = self.reasons(det)
        self.assertEqual(r["#700001 Closed one"], "closed in Easy8")
        self.assertEqual(r["#700002 Not mine"], "no comments and not newly assigned to Marek")

    def test_collector_skips_are_merged_and_capped(self):
        extra = [{"key": f"easy8:{i}", "title": f"#{i} t", "reason": "task not read"} for i in range(150)]
        _, det = self.ingest(collector_skipped=extra + [{"key": "easy8:9", "title": "q", "reason": "already known"}])
        self.assertEqual(len(det["skipped_items"]), 100)
        self.assertEqual(det["skipped_total"], 151)
        self.assertEqual(det["skipped_items"][0]["reason"], "task not read")
        self.assertNotIn("already known", {x["reason"] for x in det["skipped_items"]})

    def test_notification_reasons(self):
        notif = [{"id": "a", "subject": "A reaction has been added: X, Project: Y", "summary": ""},
                 {"id": "b", "subject": "Task updated: Stadt Zürich", "summary": "no link"},
                 {"id": "c", "subject": "Task updated: Opened", "summary": "no link"},
                 {"id": "d", "subject": "Task updated: Linked", "summary": "see /issues/704056"},
                 {"id": "e", "subject": "Task updated: Opened empty", "summary": ""}]
        read = [{"id": "c", "bodyPreview": "https://es.easy8.com/issues/700123"}, {"id": "e", "bodyPreview": "nothing"}]
        r = {x["title"]: x["reason"] for x in d.notification_skips(notif, read)}
        self.assertIn("reaction", r["A reaction has been added: X, Project: Y"])
        self.assertIn("not opened", r["Task updated: Stadt Zürich"])
        self.assertIn("no task link", r["Task updated: Opened empty"])
        self.assertEqual(len(r), 3)


if __name__ == "__main__":
    unittest.main()
