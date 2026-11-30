"""approve posts exactly once and recognises its own formatted comment (28 Nov #697512 regression).

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
DRIP_V2 = HERE.parent / "drip_v2.py"


class Approve(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db, self.data, self.drafts = self.tmp / "t.db", self.tmp / "data", self.tmp / "drafts"
        self.data.mkdir(); self.drafts.mkdir()
        sqlite3.connect(self.db).close()
        (self.data / "items-db").write_text(str(self.db))
        (self.data / ".server-key").write_text("k")
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all"}))
        self.state = self.tmp / "easy8.json"
        self.state.write_text(json.dumps({"journals": [{"id": 1, "user": {"id": 5}, "notes": "<p>older</p>",
                                                        "created_on": "2026-01-01T00:00:00Z"}], "posts": 0}))
        self.env = {**os.environ, "DRIP_AGENDA_DATA": str(self.data), "DRIP_AGENDA_DRAFTS": str(self.drafts),
                    "DRIP_V2_DB": str(self.db), "DRIP_V2_CONFIG": str(self.data / "config.json"),
                    "DRIP_V2_SERVER_KEY": "k", "FAKE_EASY8_STATE": str(self.state),
                    "DRIP_V2_EASY8_BIN": str(HERE / "fake_easy8.py")}
        self.run_cli("init")
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO agenda_items (id, key, source, state, title, issue_id, created_at, updated_at) "
                  "VALUES (1, 'easy8:704221:x', 'easy8', 'new', 'Test', 704221, 'x', 'x')")
        c.commit(); c.close()

    def run_cli(self, *args, **extra):
        p = subprocess.run([sys.executable, str(DRIP_V2), *args], capture_output=True, text=True,
                           env={**self.env, **extra})
        return json.loads(p.stdout)

    def draft(self, text):
        f = self.drafts / "card-1.md"; f.write_text(text)
        return self.run_cli("draft", "--item", "1", "--text-file", str(f))["hash"]

    def posts(self):
        return json.loads(self.state.read_text())["posts"]

    def test_teams_card_is_never_approved_but_can_be_marked_sent(self):
        # F4: a Teams reply is copied from the card and sent by Marek; Drip posts nothing anywhere
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET source = 'teams', key = 'teams:c:1', issue_id = NULL WHERE id = 1")
        c.commit(); c.close()
        h = self.draft("Ahoj Davide, mrknu na to zítra.")
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertFalse(out["ok"])
        self.assertIn("Teams", out["error"])
        self.assertEqual(self.posts(), 0)
        self.assertEqual(self.run_cli("act", "--item", "1", "--action", "done", "--db", str(self.db))["state"], "done")

    def test_teams_copy_text_has_no_markdown(self):
        # kontrola-5: „Kopírovat text“ copied **Production URL** into Teams
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET source = 'teams', key = 'teams:c:1', issue_id = NULL WHERE id = 1")
        c.commit(); c.close()
        self.draft("## Shrnutí\n\nAhoj Davide,\n\n**Production URL** je v `config.json`, viz [návod](https://example.com/n).\n\n"
                   "* první _krok_\n* druhý ~~krok~~ krok\n1. jedna\n2. dvě\n\n> díky\n\n---\nsoubor_v2_final.json a 2*3*4")
        card = [c for c in self.run_cli("now")["cards"] if c["id"] == 1][0]
        plain = card["draft"]["plain"]
        for marker in ("**", "`", "##", "[", "](", "~~", "> ", "---", "_krok_", "* "):
            self.assertNotIn(marker, plain, plain)
        self.assertEqual(plain.splitlines(), [
            "Shrnutí", "", "Ahoj Davide,", "", "Production URL je v config.json, viz návod (https://example.com/n).", "",
            "- první krok", "- druhý krok krok", "1. jedna", "2. dvě", "", "díky", "", "", "soubor_v2_final.json a 2*3*4"])
        self.assertIn("**Production URL**", card["draft"]["text"])  # the card still shows the draft as written
        page = (HERE.parent / "index.html").read_text()
        self.assertIn("c?.draft?.plain ?? c?.draft?.text", page)  # the copy button takes the plain text

    def test_formatted_draft_is_found_and_not_posted_twice(self):
        h = self.draft("Dear Marcos,\n\n**How the workflow is started**\n\n- Automatically.\n")
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertEqual(out["state"], "approved", out)
        self.assertEqual(self.posts(), 1)
        again = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertTrue(again["ok"], again)
        self.assertEqual(self.posts(), 1)

    def test_an_approved_card_links_to_the_posted_comment_and_says_what_changed(self):
        # B check 5: the finish screen opens the comment Drip posted, not just "Posted to Easy8"
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET url = 'https://es.easy8.com/issues/704221#change-5' WHERE id = 1")
        c.commit(); c.close()
        h = self.draft("Dear Marcos,\n\nThe flow runs again.\n")
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertEqual(out["state"], "approved", out)
        card = [x for x in self.run_cli("now")["cards"] + self.run_cli("now")["to_log"] if x["id"] == 1][0]
        self.assertRegex(card["out_link"], r"^https://es\.easy8\.com/issues/704221#change-\d+$")
        self.assertEqual(card["posted"], {"assignee_name": None, "status_name": None})

    def test_rich_markdown_draft_is_found(self):
        # Easy8 renders links, numbered lists and code as HTML (#704237, 28 Nov): still the same comment
        h = self.draft("Dobrý den,\n\npodívejte se na [návod](https://example.com/n8n):\n\n1. otevřete **Executions**\n"
                       "2. klikněte na `Retry with currently saved workflow`\n\n- duplicity nehrozí\n")
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertEqual(out["state"], "approved", out)
        self.assertEqual(self.posts(), 1)

    def test_concurrent_marek_comment_is_not_the_draft(self):
        # the post fails while Marek writes another comment into the same task: the card must not say approved
        h = self.draft("Dear Marcos,\n\n**How the workflow is started**\n\n- Automatically.\n")
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h, FAKE_EASY8_FAIL_POSTS="1")
        self.assertNotEqual(out["state"], "approved", out)
        self.assertEqual(self.posts(), 0)
        # the retry posts the draft once, recognises it, and a third click adds nothing
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h, FAKE_EASY8_FAIL_POSTS="1")
        self.assertEqual(out["state"], "approved", out)
        again = self.run_cli("approve", "--item", "1", "--draft-hash", h, FAKE_EASY8_FAIL_POSTS="1")
        self.assertTrue(again["ok"], again)
        self.assertEqual(self.posts(), 1)

    def test_same_comment_unit(self):
        sys.path.insert(0, str(HERE.parent))
        import drip_v2 as d
        md = "Test **formátu** a [odkazu](https://example.com):\n\n1. první\n2. druhý\n\n- odrážka s `kódem`\n"
        easy8 = ('<p>Test <strong>formátu</strong> a <a href="https://example.com">odkazu</a>:</p>\n<ol>\n<li>první</li>\n'
                 '<li>druhý</li>\n</ol>\n<ul>\n<li>odrážka s <code>kódem</code>\n</li>\n</ul>\n')  # real, #704237
        self.assertTrue(d.same_comment(md, easy8))
        self.assertFalse(d.same_comment(md, "<p>Ahoj Davide, ten export pošlu zítra ráno.</p>"))
        self.assertFalse(d.same_comment(md, "<p>Test formátu a odkazu:</p>"))

    def test_draft_with_notes_for_marek_is_refused(self):
        for text in ("> **Pro Marka (smaž před odesláním):** doplň\n\nDear X", "Workflows start [? exact click path]"):
            h = self.draft(text)
            out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
            self.assertFalse(out["ok"], out)
            self.assertIn("Edit it", out["error"])
        self.assertEqual(self.posts(), 0)


class OwnCommentComesBack(unittest.TestCase):
    """29 Nov #704265: Easy8 strips Drip's hidden marker, so the comment Approve posted came back as a new card."""
    ASK = "Dobrý den, můžete prosím poslat export z n8n?\n"

    def setUp(self):
        Approve.setUp(self)
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET thread_key = 'easy8:704221', key = 'easy8:704221:assigned:2026-11-29'")
        c.commit(); c.close()
    run_cli, draft, posts = Approve.run_cli, Approve.draft, Approve.posts

    def collect(self, journals, subject=None):
        """Feed the task as the collector would: the issue with its journals as the fake Easy8 holds them."""
        marek = {"id": 28668, "name": "Marek Mikesz"}
        issue = {"id": 704221, "subject": subject or "TEST Drip Agenda \u2013 smazat: export", "author": marek,
                 "assigned_to": marek, "project": {"id": 1, "name": "P"}, "created_on": "2026-11-29T07:00:00Z"}
        payload = {"fetched_at": d_now(), "easy8_issues": [{"issue": issue, "journals": journals}]}
        f = self.tmp / "payload.json"; f.write_text(json.dumps(payload))
        out = self.run_cli("ingest", "--input", str(f))
        self.assertTrue(out["ok"], out)
        return out

    def journals(self):
        return json.loads(self.state.read_text())["journals"]

    def cards(self):
        c = sqlite3.connect(self.db)
        n = c.execute("SELECT COUNT(*) FROM agenda_items").fetchone()[0]
        c.close()
        return n

    def reasons(self):
        c = sqlite3.connect(self.db)
        rows = c.execute("SELECT detail FROM agenda_events WHERE kind = 'collect'").fetchall()
        c.close()
        return [x["reason"] for r in rows for x in json.loads(r[0]).get("skipped_items", [])]

    def approve(self):
        h = self.draft(self.ASK)
        out = self.run_cli("approve", "--item", "1", "--draft-hash", h)
        self.assertEqual(out["state"], "approved", out)
        return out

    def test_comment_posted_by_approve_does_not_become_a_card(self):
        self.approve()
        self.assertEqual(self.cards(), 1)
        c = sqlite3.connect(self.db)
        keys = json.loads(c.execute("SELECT merged_keys FROM agenda_items WHERE id = 1").fetchone()[0])
        c.close()
        self.assertEqual(keys, ["easy8:704221:1001"])
        out = self.collect(self.journals())
        self.assertEqual(out["ids"]["added"] + out["ids"]["info"], [], out)
        self.assertEqual(self.cards(), 1)
        self.assertTrue({"already known", "Drip's own comment"} & set(self.reasons()), self.reasons())

    def test_colleague_comment_in_the_same_minute_still_makes_a_card(self):
        self.approve()
        js = self.journals() + [{"id": 1002, "user": {"id": 5, "name": "Petra"}, "notes": "<p>Můžete to poslat ještě dnes?</p>",
                                 "created_on": d_now()}]
        out = self.collect(js)
        self.assertEqual(len(out["ids"]["added"]), 1, out)

    def test_marek_hand_written_comment_on_a_test_task_still_makes_a_card(self):
        self.approve()
        js = self.journals() + [{"id": 1002, "user": {"id": 28668, "name": "Marek Mikesz"},
                                 "notes": "<p>Je ten export hotový, nebo se má pustit znovu?</p>", "created_on": d_now()}]
        out = self.collect(js)
        self.assertEqual(len(out["ids"]["added"]), 1, out)

    def test_older_approved_card_without_a_stored_comment_id(self):
        self.approve()
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET merged_keys = '[]' WHERE id = 1")
        c.commit(); c.close()
        out = self.collect(self.journals())
        self.assertEqual(out["ids"]["added"] + out["ids"]["info"], [], out)
        self.assertEqual(self.cards(), 1)
        self.assertIn("Drip's own comment", self.reasons())


def d_now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


if __name__ == "__main__":
    unittest.main()
