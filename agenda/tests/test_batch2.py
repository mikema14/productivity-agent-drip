"""Batch 2 (30 Nov): moved mail adds nothing, invitations make no card, Cc-but-asked mail waits on Marek, Drip's own comment never
comes back, reopen, batch card, reply drafts are replies. Made-up data only, scratch databases, never the real one.

  python3 -m unittest discover -s agenda/tests
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import drip_v2 as d  # noqa: E402
import server  # noqa: E402
import step_agent as sa  # noqa: E402
import test_approve as ta  # noqa: E402
import test_mail as tm  # noqa: E402

mail = tm.mail
ASKING = tm.ASKING  # tomas.kral@coolpeople.cz, "Export z n8n", received 2026-11-27T09:00:00Z


def moved(m, new_id):
    """The same mail after Outlook moved it to another folder: a new id, the same subject and received time."""
    return dict(m, id=f"AAMk{new_id}", webLink=f"https://outlook.office365.com/owa/?ItemID=AAMk{new_id}")


class Base(unittest.TestCase):
    def setUp(self):
        tm.MailIngestApprove.setUp(self)
    cli, ingest = tm.MailIngestApprove.cli, tm.MailIngestApprove.ingest

    def cards(self):
        c = sqlite3.connect(self.db)
        n = c.execute("SELECT COUNT(*) FROM agenda_items").fetchone()[0]
        c.close()
        return n

    def set_cfg(self, **kw):
        (self.data / "config.json").write_text(json.dumps({"approve_issue_ids": "all", "project_first": False, **kw}))


class MovedMail(Base):
    def test_moved_mail_adds_nothing_while_its_card_is_open(self):
        self.ingest({"mail_messages": [ASKING]})
        self.assertEqual(self.cards(), 1)
        out = self.ingest({"mail_messages": [moved(ASKING, 910)]})
        self.assertEqual((out["added"], out["info"], out["updated"], self.cards()), (0, 0, 0, 1), out)

    def test_moved_mail_adds_nothing_after_its_card_is_closed(self):
        self.ingest({"mail_messages": [ASKING]})
        item = self.cli("now")["cards"][0]["id"]
        self.assertTrue(self.cli("act", "--item", str(item), "--action", "seen")["ok"])
        out = self.ingest({"mail_messages": [moved(ASKING, 911)]})
        self.assertEqual((out["added"], out["info"], out["updated"], self.cards()), (0, 0, 0, 1), out)
        self.assertEqual(self.cli("now")["cards"], [])

    def test_a_mail_merged_into_a_card_is_known_when_moved_too(self):
        self.ingest({"mail_messages": [ASKING]})
        later = mail(12, "tomas.kral@coolpeople.cz", "Re: Export z n8n", "Můžete prosím poslat i druhý export?", "Tomáš Král", "2026-11-27T10:00:00Z")
        self.assertEqual(self.ingest({"mail_messages": [later]})["updated"], 1)
        item = self.cli("now")["cards"][0]["id"]
        self.cli("act", "--item", str(item), "--action", "seen")
        out = self.ingest({"mail_messages": [moved(later, 912)]})
        self.assertEqual((out["added"], out["updated"], self.cards()), (0, 0, 1), out)

    def test_a_new_mail_in_the_same_thread_still_updates_or_makes_a_card(self):
        self.ingest({"mail_messages": [ASKING]})
        later = mail(13, "tomas.kral@coolpeople.cz", "Re: Export z n8n", "Můžete prosím poslat i druhý export?", "Tomáš Král", "2026-11-27T10:30:00Z")
        out = self.ingest({"mail_messages": [later]})
        self.assertEqual((out["updated"], out["added"], self.cards()), (1, 0, 1), out)
        item = self.cli("now")["cards"][0]["id"]
        self.cli("act", "--item", str(item), "--action", "seen")
        newer = mail(14, "tomas.kral@coolpeople.cz", "Re: Export z n8n", "Můžete prosím ještě poslat třetí export?", "Tomáš Král", "2026-11-27T11:30:00Z")
        out = self.ingest({"mail_messages": [newer]})
        self.assertEqual((out["added"], self.cards()), (1, 2), out)


INVITE = mail(40, "daniel.zach@easy8.com", "EWOK Weekly", "x", "Daniel Zach", "2026-11-27T09:10:00Z")
INVITE["body"] = ("________________ Microsoft Teams meeting Join: https://teams.microsoft.com/meet/358566015506556?p=PX9H "
                  "Meeting ID: 358 566 015 506 556 Passcode: 9bL7s2fm Need help? | System reference For organizers: Meeting options ________________")
SENTENCE = mail(41, "tomas.kral@coolpeople.cz", "Export z n8n", "x", "Tomáš Král", "2026-11-27T09:20:00Z")
SENTENCE["body"] = "Dobrý den, můžete prosím poslat export? Kdyby bylo potřeba, zavoláme si na Teams: https://teams.microsoft.com/meet/123456. Díky"


class Invitations(Base):
    def test_invitation_makes_no_card_but_a_mail_that_only_mentions_a_link_does(self):
        out = self.ingest({"mail_messages": [INVITE, SENTENCE]})
        self.assertEqual((out["added"], out["info"], self.cards()), (1, 0, 1), out)
        self.assertEqual([c["title"] for c in self.cli("now")["cards"]], ["Export z n8n"])

    def test_the_switch_ignore_invitations_false_lets_the_invitation_through(self):
        self.set_cfg(ignore_invitations=False)
        out = self.ingest({"mail_messages": [INVITE]})
        self.assertEqual((out["added"] + out["info"], self.cards()), (1, 1), out)

    def test_filter_unit(self):
        self.assertTrue(d.is_invitation("EWOK Weekly", INVITE["body"]))
        self.assertFalse(d.is_invitation("Export", SENTENCE["body"]))
        ev = d.mail_event(INVITE, {})
        self.assertEqual(d.classify(ev, {}), (None, "calendar invitation"))
        self.assertIsNone(d.mail_event(INVITE, {"ignore_invitations": False})["automated"])


class CopyButAsked(Base):
    def test_in_copy_but_asked_by_name_is_a_card_with_a_reply_step(self):
        m = mail(50, "jana@acme.cz", "Export for the audit", "x", "Jana")
        m.update(to=["boss@acme.cz"], cc=["marek.mikesz@easy8.com"], body="Marek, can you send the export by Friday? Thanks")
        out = self.ingest({"mail_messages": [m]})
        self.assertEqual((out["added"], out["info"]), (1, 0), out)
        now = self.cli("now")
        self.assertEqual(len(now["cards"]), 1)
        self.assertEqual(now["info"], [])
        c = now["cards"][0]
        self.assertEqual(c["state"], "new")
        self.assertIn("reply", c["suggested_step"]["prompt"].lower())

    def test_in_copy_and_not_named_or_asked_stays_for_info(self):
        m = mail(51, "jana@acme.cz", "Zápis ze schůzky", "x", "Jana")
        m.update(to=["boss@acme.cz"], cc=["marek.mikesz@easy8.com"], body="Posílám zápis ze schůzky, ať to máte.")
        out = self.ingest({"mail_messages": [m]})
        self.assertEqual((out["added"], out["info"]), (0, 1), out)
        self.assertEqual(self.cli("now")["cards"], [])

    def test_in_copy_with_a_question_to_someone_else_stays_for_info(self):
        m = mail(52, "jana@acme.cz", "Export", "x", "Jana")
        m.update(to=["boss@acme.cz"], cc=["marek.mikesz@easy8.com"], body="Petr, can you send the export by Friday? Thanks")
        self.assertEqual(d.classify(d.mail_event(m, {}), {}), ("info", "mail, you are in copy"))

    CARD27 = ("Dobrý den, pane Magrlo, doufám, že máte fajn týden. Píšu Vám s upozorněním k n8n, které by Vás mohlo zajímat. "
              "Začátkem prosince vychází n8n 3.0, nová hlavní verze n8n. Z n8n 3.0 se nedá vrátit zpět na verzi 2. "
              "Pokud tam něco má označení Upgrade blocked nebo Executions will fail, klikněte na Export CSV a pošlete nám soubor. "
              "S technickými dotazy se můžete obrátit přímo na mě: Marek Mikesz, marek.mikesz@easy8.com S pozdravem Valeri "
              "Valeri Moscovciuc Customer Success Consultant valeri.moscovciuc@easy8.com")

    def test_named_as_the_contact_is_a_waiting_card_with_a_reply_step(self):  # real card 27, 30 Nov
        m = mail(54, "valeri.moscovciuc@easy8.com", "n8n 3.0: jak se připravit a bezpečně aktualizovat", "x", "Valeri Moscovciuc")
        m.update(to=["magrla@client.cz"], cc=["marek.mikesz@easy8.com"], body=self.CARD27)
        out = self.ingest({"mail_messages": [m]})
        self.assertEqual((out["added"], out["info"]), (1, 0), out)
        c = self.cli("now")["cards"][0]
        self.assertEqual(c["state"], "new")
        self.assertTrue(c["suggested_step"]["prompt"])

    def test_a_quoted_cc_header_is_not_being_named(self):  # real card 30: only "Cc: Marek Mikesz" in the quoted mail
        m = mail(55, "tamas@focusaudit.hu", "Re: n8n 3.0", "x", "Fodor Tamás")
        m.update(to=["valeri.moscovciuc@easy8.com"], cc=["marek.mikesz@easy8.com"],
                 body="Dear Valeri, Thank you! No workflow issues were detected. Kind regards, Tamas From: Valeri Moscovciuc "
                      "Sent: Monday To: Fodor Tamás Cc: Marek Mikesz <marek.mikesz@easy8.com> Subject: n8n 3.0")
        self.assertEqual(d.classify(d.mail_event(m, {}), {}), ("info", "mail, you are in copy"))
        m.update(body="Dear Valeri, thanks. Cc: Marek Mikesz <marek.mikesz@easy8.com> Subject: n8n 3.0")
        self.assertEqual(d.classify(d.mail_event(m, {}), {})[0], "info")

    def test_other_mareks_are_not_Marek(self):
        for body in ("Marek Lochman, can you check the export?", "Dear Marek Rubik, can you check the export?"):
            m = mail(53, "jana@acme.cz", "Export", "x", "Jana")
            m.update(to=["boss@acme.cz"], cc=["marek.mikesz@easy8.com"], body=body)
            self.assertEqual(d.classify(d.mail_event(m, {}), {})[0], "info", body)


class OwnComment(unittest.TestCase):
    """Drip's own approved comment (Marek's account 28668) never becomes a card or a For info line, whatever state the card is in."""
    ASK = ta.OwnCommentComesBack.ASK

    def setUp(self):
        ta.OwnCommentComesBack.setUp(self)
    run_cli, draft, posts = ta.Approve.run_cli, ta.Approve.draft, ta.Approve.posts
    collect, journals, cards, reasons, approve = (ta.OwnCommentComesBack.collect, ta.OwnCommentComesBack.journals,
                                                  ta.OwnCommentComesBack.cards, ta.OwnCommentComesBack.reasons,
                                                  ta.OwnCommentComesBack.approve)

    def forget_ids(self):
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET merged_keys = '[]' WHERE id = 1")
        c.commit(); c.close()

    def views_empty(self):
        now = self.run_cli("now")
        self.assertEqual([c["id"] for c in now["cards"] if c["id"] != 1] + [c["id"] for c in now["info"] if c["id"] != 1], [])

    def test_closed_card_and_no_stored_comment_id(self):
        self.approve()
        self.assertTrue(self.run_cli("act", "--item", "1", "--action", "notime")["ok"])  # the card is done now
        self.forget_ids()
        out = self.collect(self.journals())
        self.assertEqual(out["ids"]["added"] + out["ids"]["info"] + out["ids"]["updated"], [], out)
        self.assertEqual(self.cards(), 1)
        self.views_empty()

    def test_reopened_card_is_not_fed_its_own_comment_either(self):
        self.approve()
        self.forget_ids()
        self.assertEqual(self.run_cli("reopen", "--item", "1")["state"], "new")
        out = self.collect(self.journals())
        self.assertEqual(out["ids"]["added"] + out["ids"]["info"] + out["ids"]["updated"], [], out)
        self.assertEqual(self.cards(), 1)
        self.assertIn("Drip's own comment", self.reasons())


class Reopen(Base):
    def test_reopen_puts_a_done_card_back_as_new(self):
        self.ingest({"mail_messages": [ASKING]})
        item = self.cli("now")["cards"][0]["id"]
        self.cli("act", "--item", str(item), "--action", "done")
        self.assertEqual(self.cli("now")["cards"], [])
        out = self.cli("reopen", "--item", str(item))
        self.assertEqual((out["ok"], out["state"], out["from"]), (True, "new", "done"), out)
        self.assertEqual([c["id"] for c in self.cli("now")["cards"]], [item])
        c = sqlite3.connect(self.db)
        ev = c.execute("SELECT from_state, to_state, detail FROM agenda_events WHERE item_id = ? ORDER BY id DESC LIMIT 1", (item,)).fetchone()
        c.close()
        self.assertEqual((ev[0], ev[1], json.loads(ev[2])["action"]), ("done", "new", "reopen"))

    def test_reopen_is_refused_for_a_card_that_is_not_closed(self):
        self.ingest({"mail_messages": [ASKING]})
        item = self.cli("now")["cards"][0]["id"]
        out = self.cli("reopen", "--item", str(item))
        self.assertFalse(out["ok"], out)
        self.assertEqual(out["state"], "new")

    def test_reopen_works_for_every_closed_state(self):
        for n, (action, state) in enumerate((("seen", "dismissed"), ("done", "done"))):
            self.ingest({"mail_messages": [mail(60 + n, "p@acme.cz", f"Export {action}", "Prosím pošlete export", "Petr", "2026-11-27T09:00:00Z")]})
            item = [c for c in self.cli("now")["cards"] if c["title"] == f"Export {action}"][0]["id"]
            self.cli("act", "--item", str(item), "--action", action)
            self.assertTrue(self.cli("reopen", "--item", str(item))["ok"], state)


class BatchCard(Base):
    def files(self, title="x"):
        t, p = self.tmp / "text.md", self.tmp / "prompt.md"
        t.write_text("Batch 2 is built: 7 fixes, all gates green.\nNext: install it.")
        p.write_text("Install Drip batch 2. Wait until no focus runs, then merge and build.")
        return t, p

    def test_one_waiting_card_with_the_text_and_a_step_made_of_the_prompt(self):
        t, p = self.files()
        out = self.cli("batch-card", "--title", "Batch 2 is ready", "--text-file", str(t), "--prompt-file", str(p))
        self.assertTrue(out["ok"], out)
        cards = self.cli("now")["cards"]
        self.assertEqual(len(cards), 1)
        c = cards[0]
        self.assertEqual((c["title"], c["state"]), ("Batch 2 is ready", "new"))
        self.assertIn("7 fixes", c["snippet"])
        self.assertEqual(c["suggested_step"]["prompt"], p.read_text().strip())

    def test_run_twice_with_the_same_title_makes_one_card(self):
        t, p = self.files()
        a = self.cli("batch-card", "--title", "Batch 2 is ready", "--text-file", str(t), "--prompt-file", str(p))
        b = self.cli("batch-card", "--title", "  batch 2 is   ready ", "--text-file", str(t), "--prompt-file", str(p))
        self.assertEqual((a["item"], b["item"], b["existed"], self.cards()), (a["item"], a["item"], True, 1))
        self.cli("act", "--item", str(a["item"]), "--action", "done")
        c = self.cli("batch-card", "--title", "Batch 2 is ready", "--text-file", str(t), "--prompt-file", str(p))
        self.assertEqual((c["item"], self.cards()), (a["item"], 1))  # also after Marek closed it

    def test_empty_files_are_refused(self):
        t, p = self.files()
        p.write_text("  ")
        out = self.cli("batch-card", "--title", "T", "--text-file", str(t), "--prompt-file", str(p))
        self.assertFalse(out["ok"], out)


class ReplyDrafts(unittest.TestCase):
    FACTS = {"date": "2026-11-30", "source": "teams", "sender": "David Pavlíček", "sender_is_person": True,
             "title": "Teams · Knowledge sharing weekly", "latest_text": "Marku, navrhuji sdílení znalostí každý týden, dáš k tomu svůj názor?",
             "chat": "group", "project_folder_exists": False}

    def test_the_agent_is_told_to_write_the_reply_itself_in_the_threads_language(self):
        args = sa.command_line("claude", self.FACTS)
        system = args[args.index("--system-prompt") + 1]
        self.assertIn("the prompt must ask for the reply itself", system)
        self.assertIn("in the language of the thread", system)
        self.assertIn("Never ask for a summary of the message", system)
        self.assertIn("Knowledge sharing weekly", args[2])  # the fixture message is what the agent reads

    def test_a_teams_reply_step_asks_for_the_reply_text_not_a_summary(self):
        r = sa.parse(json.dumps({"type": "result", "is_error": False, "result": json.dumps(
            {"first_step": "/post", "backup_step": "research", "chain": ["/post", "/finish"],
             "prompt": "Reply to David about the weekly.", "reason": "reply"})}), "teams")
        self.assertTrue(r["ok"], r)
        p = r["prompt"]
        self.assertIn("language of the thread", p)
        self.assertIn("the exact text Marek would send", p)
        self.assertNotIn("plain text for Teams", p)
        import re
        self.assertIsNone(re.search(r"(?i)\b(write|give|draft|make|produce)\b[^.]*summar", p), p)

    def test_the_session_rules_say_the_draft_is_the_reply_itself(self):
        for source in ("teams", "mail"):
            rules = server.fixed_rules({"id": 5, "source": source})
            self.assertIn("the reply itself, in the language of the thread", rules)
            self.assertIn("never a summary of the message", rules)
        self.assertNotIn("never a summary", server.fixed_rules({"id": 5, "source": "easy8"}))


if __name__ == "__main__":
    unittest.main()
