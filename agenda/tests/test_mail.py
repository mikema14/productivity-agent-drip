"""Mail that waits on Marek becomes a card; newsletters and automations don't; Schválit on a mail card creates one
Outlook reply draft (through a stubbed claude, never the real connector) and nothing else (R46).

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import drip_v2 as d  # noqa: E402

CFG = {"test_task_prefix": d.TEST_TASK_PREFIX, "routines": [], "easy8_bot_user_ids": [], "max_age_days": 3}


def mail(i, sender, subject, summary, name=None, at="2026-11-27T09:00:00.000Z"):
    return {"id": f"AAMk{i}", "sender": sender, "senderName": name, "subject": subject, "summary": summary,
            "receivedDateTime": at, "webLink": f"https://outlook.office365.com/owa/?ItemID=AAMk{i}"}


# shapes as outlook_email_search returned them on 28 Nov (automations), plus made-up people
NOISE = [mail(1, "es@easy8.com", "A reaction has been added: X, Project: Y", "Jan reacted"),
         mail(2, "assistant@leexi.ai", "Notification: EWOK - Knowledge sharing", "his AI assistant will join", "Leexi"),
         mail(3, "help@easysoftware.com", "Alfred v2 - B7 - 1 problem(s)", "Volume: B7", "Alfred v2 alert"),
         mail(4, "gitlab@git.easy8.com", "Re: claude-plugins | feat (!40)", "commented", "skill-store-bot (@project_2449_bot)"),
         mail(5, "marketing@bitwarden.com", "Keep every holiday login in one place", "A quick read", "The Bitwarden Team"),
         mail(6, "petra@acme-logistics.cz", "Accepted: Workshop", "", "Petra"),
         mail(7, "novinky@shop.cz", "Black Friday", "Odhlásit odběr", "Shop")]
ASKING = mail(10, "tomas.kral@coolpeople.cz", "Export z n8n", "Dobrý den, můžete prosím poslat export? Díky", "Tomáš Král")


class MailFilter(unittest.TestCase):
    def test_noise_drops_person_becomes_card(self):
        evs = d.normalise({"mail_messages": NOISE + [ASKING]}, CFG)
        kinds = {e["key"]: d.classify(e, CFG)[0] for e in evs}
        self.assertEqual([k for k, v in kinds.items() if v], ["mail:AAMk10"])
        ev = [e for e in evs if e["key"] == "mail:AAMk10"][0]
        self.assertEqual(d.classify(ev, CFG), ("card", "mail from a person that asks you"))
        self.assertEqual(ev["who"], "Tomáš Král <tomas.kral@coolpeople.cz>")

    def test_fyi_mail_is_info(self):
        ev = d.mail_event(mail(11, "jana@firma.cz", "Zápis ze schůzky", "Posílám zápis ze schůzky.", "Jana"), CFG)
        self.assertEqual(d.classify(ev, CFG)[0], "info")


class MailIngestApprove(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data, self.drafts = self.tmp / "t.db", self.tmp / "data", self.tmp / "drafts"
        self.data.mkdir(); self.drafts.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.state = self.tmp / "claude.json"
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.drafts),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_SERVER_KEY": "k", "DRIP_V2_CLAUDE_BIN": str(HERE / "fake_claude.py"),
                    "FAKE_CLAUDE_STATE": str(self.state), "DRIP_V2_NOW": "2026-11-27T12:00:00Z",
                    "DRIP_V2_EASY8_BIN": str(HERE / "fake_easy8.py"), "FAKE_EASY8_STATE": str(self.tmp / "e.json")}
        self.cli("init")

    def cli(self, *args, stdin=None):
        p = subprocess.run([sys.executable, str(HERE.parent / "drip_v2.py"), *args], input=stdin,
                           capture_output=True, text=True, env=self.env)
        return json.loads(p.stdout)

    def ingest(self, payload):
        return self.cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T12:00:00Z", **payload}))

    def test_card_from_mail_and_reply_closes_it(self):
        self.ingest({"mail_messages": NOISE + [ASKING]})
        now = self.cli("now")
        self.assertEqual(len(now["cards"]), 1, now["cards"])
        c = now["cards"][0]
        self.assertEqual((c["source"], c["title"], c["mail_id"]), ("mail", "Export z n8n", "AAMk10"))
        self.assertTrue(c["client"])  # coolpeople.cz → the CoolPeople client folder: clients on top
        self.assertTrue(c["suggested_step"]["label"])
        reply = mail(20, "marek.mikesz@easy8.com", "RE: Export z n8n", "Posílám.", "Marek Mikesz", "2026-11-27T10:00:00Z")
        self.ingest({"mail_messages": [], "mail_sent": [reply]})
        self.assertEqual(self.cli("now")["cards"], [])

    def test_schvalit_creates_one_outlook_draft_also_on_double_click(self):
        self.ingest({"mail_messages": [ASKING]})
        item = self.cli("now")["cards"][0]["id"]
        f = self.drafts / f"card-{item}.md"
        f.write_text("Dobrý den,\n\nexport posílám v příloze.\n\n- formát JSON\n\nS pozdravem\nMarek Mikesz\n")
        h = self.cli("draft", "--item", str(item), "--text-file", str(f))["hash"]
        out = self.cli("approve", "--item", str(item), "--draft-hash", h)
        self.assertEqual(out["state"], "approved", out)
        self.assertTrue(out["link"].startswith("https://outlook.office365.com/"))
        self.assertTrue(out["exact"])
        again = self.cli("approve", "--item", str(item), "--draft-hash", h)
        self.assertTrue(again.get("already"), again)
        st = json.loads(self.state.read_text())
        self.assertEqual(st["runs"], 1)
        self.assertEqual(st["drafts"][0]["messageId"], "AAMk10")
        self.assertIn("<ul><li>formát JSON</li></ul>", st["drafts"][0]["body"])
        to_log = self.cli("now")["to_log"]
        self.assertEqual(to_log[0]["out_link"], out["link"])
        self.assertFalse((self.tmp / "e.json").exists())  # Easy8 was never called


if __name__ == "__main__":
    unittest.main()
