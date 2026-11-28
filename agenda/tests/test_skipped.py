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


class NotificationLookup(unittest.TestCase):
    """The task of an Easy8 notification mail is found from its subject (read-only search), not by opening the mail."""

    def test_subject_parts(self):
        self.assertEqual(d.notification_ref("Task updated: RFQ | A, B, project: 01 P4 - X, Y"), ("RFQ | A, B", "01 P4 - X, Y"))
        self.assertEqual(d.notification_ref("You were mentioned: Thing: part two, Project: P"), ("Thing: part two", "P"))
        self.assertIsNone(d.notification_ref("A reaction has been added: Thing, Project: P"))
        self.assertIsNone(d.notification_ref("Weekly digest"))

    def test_renewal_same_name_three_projects(self):
        c = [{"id": 515983, "subject": "Renewal", "project": {"name": "Cancelled"}, "updated_on": "2026-11-27T00:00:00Z"},
             {"id": 499486, "subject": "Renewal", "project": {"name": "P2"}, "updated_on": "2026-11-01T00:00:00Z"},
             {"id": 514930, "subject": "Renewal", "project": {"name": "P4"}, "updated_on": "2026-11-02T00:00:00Z"},
             {"id": 4, "subject": "Renewal and more", "project": {"name": "P2"}}]
        self.assertEqual(d.pick_task(c, "Renewal", "P2"), 499486)
        self.assertEqual(d.pick_task(c, "Renewal", "p4"), 514930)
        self.assertIsNone(d.pick_task(c, "Renewal", "P9"))  # never an equal name in another project
        self.assertIsNone(d.pick_task(c, "Nothing", "P2"))

    def test_project_without_match_is_skipped_with_reason(self):
        notif = [{"id": "a", "subject": "Task updated: Renewal, project: P9", "summary": ""}]
        c = [{"id": 1, "subject": "Renewal", "project": {"name": "P2"}}]
        info = {}
        res = d.resolve_notifications(notif, [], lambda s: c, info=info)
        self.assertEqual(res, {})
        self.assertEqual(info["failed"], set())
        sk = d.notification_skips(notif, [], res, info["searched"])
        self.assertEqual(sk[0]["reason"], "no task with this subject in project P9")

    def test_failed_and_over_limit_lookups_are_marked_for_retry(self):
        notif = [{"id": f"m{i}", "subject": f"Task updated: T{i}, project: P", "summary": ""} for i in range(3)]
        info = {}
        d.resolve_notifications(notif, [], lambda s: (_ for _ in ()).throw(TimeoutError()), max_lookups=2, info=info)
        self.assertEqual(info["failed"], {"m0", "m1", "m2"})

    def test_replay_28_nov_capture(self):
        fx = json.loads((HERE / "fixtures/notif_2026-11-28.json").read_text())
        opened = [{"id": i, "bodyPreview": "https://es.easy8.com/issues/704056"} for i in fx["opened_ids"]]
        res = d.resolve_notifications(fx["mails"], opened, lambda s: fx["tasks"])
        want = {703932, 702632, 703473}
        self.assertEqual(set(res.values()), want)
        skips = d.notification_skips(fx["mails"], opened, res)
        titles = " ".join(x["title"] for x in skips)
        for name in ("Stadt Z", "Automations for CRM", "Customer inquiry about HelpDesk"):
            self.assertNotIn(name, titles)

    def test_25_mails_12_tasks_within_time(self):
        import time
        notif = [{"id": f"m{i}", "subject": f"Task updated: Task {i % 12}, project: P", "summary": ""} for i in range(25)]
        calls = []

        def search(subject):
            calls.append(subject)
            time.sleep(0.2)  # a real search takes ~15 s; eight run side by side
            n = int(subject.split()[1])
            return [{"id": 1000 + n, "subject": subject, "project": {"name": "P"}}]
        t = time.time()
        res = d.resolve_notifications(notif, [], search)
        self.assertEqual(len(set(res.values())), 12)
        self.assertEqual(len(res), 25)
        self.assertEqual(len(calls), 12)  # one search per distinct task
        self.assertLess(time.time() - t, 12 * 0.2)  # side by side, not one after the other
        self.assertEqual(d.notification_skips(notif, [], res), [])

    def test_search_failure_leaves_the_mail_listed(self):
        def boom(s):
            raise TimeoutError("x")
        notif = [{"id": "a", "subject": "Task updated: T, project: P", "summary": ""}]
        res = d.resolve_notifications(notif, [], boom)
        self.assertEqual(res, {})
        self.assertIn("not found by its subject", d.notification_skips(notif, [], res)[0]["reason"])


if __name__ == "__main__":
    unittest.main()
