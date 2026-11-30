"""Sender allowlist by Outlook flag: a mail Marek flags in Outlook adds its sender (address + name) so every later mail from
it becomes a card in Waiting on you; the same address with another name stays automated. Made-up mails, scratch DB, the flag
read stubbed (never the real Outlook).

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402
import server  # noqa: E402

CFG = {"test_task_prefix": d.TEST_TASK_PREFIX, "routines": [], "easy8_bot_user_ids": [], "max_age_days": 3}


def mail(i, sender="help@easysoftware.com", name="Alfred v2 alert", subject="Alfred v2 - B7 - 1 problem(s)", **extra):
    return {"id": f"AAMk{i}", "uri": f"mail:///messages/AAMk{i}", "sender": sender, "senderName": name, "subject": subject,
            "summary": "Volume: B7", "receivedDateTime": "2026-11-27T09:00:00.000Z", "webLink": f"https://outlook.test/{i}", **extra}


class Parsing(unittest.TestCase):
    def test_flag_status_reads_flagged_and_notflagged_from_read_resource(self):
        self.assertEqual(d.flag_status({"id": "x", "flag": {"flagStatus": "flagged"}}), "flagged")
        self.assertEqual(d.flag_status({"id": "x", "flag": {"flagStatus": "notFlagged"}}), "notFlagged")
        self.assertEqual(d.flag_status({"id": "x", "flag": {"flagStatus": "complete"}}), "complete")
        self.assertIsNone(d.flag_status({"id": "x"}))
        self.assertIsNone(d.flag_status("not an object"))

    def test_the_flag_pass_marks_only_flagged_and_reads_every_automated_mail(self):
        tmp = Path(tempfile.mkdtemp())
        db = tmp / "t.db"
        sqlite3.connect(db).close()
        msgs = [mail(i, sender="help@easysoftware.com", name=f"Alert {i}", subject=f"Alfred v2 - B{i} - 1 problem(s)") for i in range(1, 13)]
        asked = []

        def fake_read(uris, rd):
            asked.extend(uris)
            return [{"id": u.rsplit("/", 1)[1], "flag": {"flagStatus": "flagged" if u.endswith("AAMk11") else
                                                         "complete" if u.endswith("AAMk12") else "notFlagged"}} for u in uris]
        with mock.patch.dict(os.environ, {"DRIP_V2_CONFIG": str(tmp / "none.json")}), mock.patch.object(server, "ITEMS_DB", db), \
                mock.patch.object(server, "read_uris", fake_read):
            n = server.mail_flags(msgs, tmp)
        self.assertEqual(n, 1)
        self.assertEqual(len(asked), 12)  # the 11th and 12th mail are read although the detail cap is 10
        self.assertEqual([m.get("outlook_flagged") for m in msgs].count(True), 1)
        self.assertTrue(msgs[10].get("outlook_flagged"))
        self.assertFalse(msgs[11].get("outlook_flagged"))  # "complete" never counts


class Allowlist(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data = self.tmp / "t.db", self.tmp / "data"
        self.data.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.tmp),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_SERVER_KEY": "k", "DRIP_V2_NOW": "2026-11-27T12:00:00Z"}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin, capture_output=True,
                           text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, msgs):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", "mail_messages": msgs}))

    def allow(self):
        r = sqlite3.connect(self.db).execute("SELECT value FROM agenda_meta WHERE key = 'sender_allowlist'").fetchone()
        return json.loads(r[0]) if r else []

    def cards(self):
        return [c for c in self.cli("now")["cards"] if c["source"] == "mail"]

    def test_unflagged_alert_is_skipped_as_automated(self):
        self.assertEqual(d.classify(d.mail_event(mail(1), CFG), CFG), (None, "automated sender"))
        self.ingest([mail(1)])
        self.assertEqual(self.cards(), [])
        self.assertEqual(self.allow(), [])

    def test_a_flagged_mail_becomes_a_card_and_adds_its_sender_then_unflagged_mail_from_it_is_a_card(self):
        out = self.ingest([mail(2, outlook_flagged=True)])
        self.assertTrue(out["ok"], out)
        cards = self.cards()
        self.assertEqual([c["title"] for c in cards], ["Alfred v2 - B7 - 1 problem(s)"])
        self.assertEqual(cards[0]["state"], "new")  # a card in Waiting on you, not info
        self.assertEqual(self.allow(), ["help@easysoftware.com|alfred v2 alert"])
        # later scan: a new mail from the same sender and name, not flagged
        self.ingest([mail(3, subject="Alfred v2 - B8 - 2 problem(s)")])
        self.assertEqual(sorted(c["title"] for c in self.cards()),
                         ["Alfred v2 - B7 - 1 problem(s)", "Alfred v2 - B8 - 2 problem(s)"])
        self.assertEqual(len(self.cli("now")["info"]), 0)

    def test_same_address_with_another_name_is_still_automated(self):
        self.ingest([mail(4, outlook_flagged=True)])
        self.ingest([mail(5, name="Alfred - AI Sales Agent", subject="Reminder failed for Ionik")])
        self.assertEqual([c["title"] for c in self.cards()], ["Alfred v2 - B7 - 1 problem(s)"])
        ev = d.mail_event(mail(6, name="Someone else"), dict(CFG, sender_allowlist=self.allow()))
        self.assertEqual(d.classify(ev, CFG), (None, "automated sender"))

    def test_complete_or_not_flagged_never_adds_a_sender(self):
        self.ingest([mail(7)])  # the flag pass sets outlook_flagged only for "flagged"; anything else leaves it unset
        self.assertEqual(self.allow(), [])

    def test_the_flagged_mail_beyond_the_tenth_still_gets_through(self):
        tmp = Path(tempfile.mkdtemp())
        msgs = [mail(i, name=f"Alert {i}", subject=f"Alfred v2 - B{i} - 1 problem(s)") for i in range(20, 31)]
        with mock.patch.dict(os.environ, {"DRIP_V2_CONFIG": str(self.data / "config.json")}), mock.patch.object(server, "ITEMS_DB", self.db), \
                mock.patch.object(server, "read_uris", lambda uris, rd: [
                    {"id": u.rsplit("/", 1)[1], "flag": {"flagStatus": "flagged" if u.endswith("AAMk30") else "notFlagged"}} for u in uris]):
            server.mail_flags(msgs, tmp)
        self.ingest(msgs)
        self.assertEqual([c["who"] for c in self.cards()], ["Alert 30 <help@easysoftware.com>"])
        self.assertEqual(self.allow(), ["help@easysoftware.com|alert 30"])


if __name__ == "__main__":
    unittest.main()
