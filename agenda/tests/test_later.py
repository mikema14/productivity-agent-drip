"""Whole Drip C3: Later (Today / This week / Backlog) makes or moves the card's plan item through drip_plan.py, on a scratch copy
of Drip's list tables (never the real database); the card sleeps without a date and is joined to the item in agenda_links;
every /api/now brings card and plan back in line (done in plan, item gone, new message); unlater is Undo. Made-up data only.

  python3 -m unittest discover -s agenda/tests
"""
import json, sqlite3, subprocess, sys, threading, unittest, urllib.request, urllib.error
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402
from test_links import Base, issue, TASK, NOW  # noqa: E402

PLAN_SCRIPT = HERE.parent.parent / "drip-plan" / "drip_plan.py"
PLAN_SCHEMA = """
CREATE TABLE lists (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#10b981', icon_path TEXT,
  task_id TEXT, "order" INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  archived INTEGER DEFAULT 0, billable INTEGER NOT NULL DEFAULT 1);
CREATE TABLE list_items (
  id TEXT PRIMARY KEY, list_id TEXT NOT NULL, title TEXT NOT NULL, task_id TEXT,
  "column" TEXT NOT NULL DEFAULT 'backlog' CHECK("column" IN ('backlog','this_week','today')),
  "order" INTEGER NOT NULL DEFAULT 0, completed INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, archived INTEGER DEFAULT 0, completed_at DATETIME,
  description TEXT, subtasks TEXT DEFAULT '[]', billable INTEGER NOT NULL DEFAULT 1, today_since TEXT,
  FOREIGN KEY (list_id) REFERENCES lists(id) ON DELETE CASCADE);
"""


class LaterBase(Base):
    def setUp(self):
        super().setUp()
        c = sqlite3.connect(self.db)
        c.executescript(PLAN_SCHEMA)
        c.executemany('INSERT INTO lists (id, name, task_id, "order") VALUES (?,?,?,?)',
                      [("L-bound", "Other client", "667776", 0), ("L-free", "Folder", None, 1)])
        c.commit()
        c.close()
        self.env = {**self.env, "DRIP_AGENDA_PLAN": str(PLAN_SCRIPT)}
        (self.data / ".server-key").write_text("k")

    def later(self, item, to, **kw):
        return self.cli("act", "--item", str(item), "--action", "later", "--to", to)

    def items(self):
        return [dict(r) for r in self.sql('SELECT id, title, task_id, "column" AS col, archived, completed FROM list_items')]

    def links(self):
        return [dict(r) for r in self.sql("SELECT item_id, kind, ref FROM agenda_links WHERE kind = 'plan_item'")]

    def card(self, i):
        return dict(self.sql("SELECT * FROM agenda_items WHERE id = ?", i)[0])

    def now_card(self, i):
        return next((c for c in self.cli("now")["cards"] if c["id"] == i), None)

    def idea_card(self):
        out = self.cli("idea", "--text", "Sketch the onboarding mail", env={**self.env, "DRIP_V2_SERVER_KEY": "k"})
        return out["item"]


class Later(LaterBase):
    def test_1_later_this_week_adds_one_item_and_one_link_and_the_card_sleeps_without_a_date(self):
        a, _ = self.two_cards()
        out = self.later(a, "this_week")
        self.assertTrue(out["ok"], out)
        items = self.items()
        self.assertEqual([(i["task_id"], i["col"]) for i in items], [(str(TASK), "this_week")], items)
        self.assertEqual(items[0]["title"], "Export of orders fails")
        self.assertEqual(self.links(), [{"item_id": a, "kind": "plan_item", "ref": items[0]["id"]}])
        row = self.card(a)
        self.assertEqual(row["state"], "snoozed")
        self.assertFalse(row["snooze_until"])
        self.assertIsNone(self.now_card(a), "a slept card is not on the desk")
        self.assertEqual(self.card(a)["state"], "snoozed", "the empty date must not wake it")
        # the free list got it, not the list bound to another client
        self.assertEqual(self.sql("SELECT list_id FROM list_items")[0]["list_id"], "L-free")

    def test_2_an_open_item_of_the_task_is_the_cards_item_and_a_second_later_adds_nothing(self):
        a, _ = self.two_cards()
        c = sqlite3.connect(self.db)
        c.execute('INSERT INTO list_items (id, list_id, title, task_id, "column") VALUES (?,?,?,?,?)',
                  ("li-old", "L-free", "Orders export", str(TASK), "backlog"))
        c.commit()
        c.close()
        self.assertTrue(self.later(a, "this_week")["ok"])
        self.assertEqual([(i["id"], i["col"]) for i in self.items()], [("li-old", "this_week")])
        self.assertEqual(len(self.links()), 1)
        self.assertEqual(self.links()[0]["ref"], "li-old")
        self.cli("act", "--item", str(a), "--action", "unlater")
        self.assertTrue(self.later(a, "today")["ok"])
        self.assertTrue(self.later(a, "today")["ok"])  # again, from snoozed
        self.assertEqual([(i["id"], i["col"]) for i in self.items()], [("li-old", "today")])
        self.assertEqual(len(self.links()), 1)

    def test_3_a_card_without_a_task_makes_an_item_with_its_title_and_is_joined_to_it(self):
        i = self.idea_card()
        self.assertTrue(self.later(i, "backlog")["ok"])
        items = self.items()
        self.assertEqual([(x["title"], x["task_id"], x["col"]) for x in items], [("Sketch the onboarding mail", None, "backlog")])
        self.assertEqual(self.links(), [{"item_id": i, "kind": "plan_item", "ref": items[0]["id"]}])
        self.assertTrue(self.later(i, "today")["ok"])  # again: moved, not doubled
        self.assertEqual([(x["col"]) for x in self.items()], ["today"])

    def test_a_task_bound_list_takes_the_cards_item(self):
        c = sqlite3.connect(self.db)
        c.execute("UPDATE lists SET task_id = ? WHERE id = 'L-bound'", (str(TASK),))
        c.commit()
        c.close()
        a, _ = self.two_cards()
        self.assertTrue(self.later(a, "today")["ok"])
        self.assertEqual(self.sql("SELECT list_id, \"column\" AS col FROM list_items")[0]["list_id"], "L-bound")

    def test_a_failed_plan_write_leaves_the_card_as_it_was(self):
        a, _ = self.two_cards()
        c = sqlite3.connect(self.db)
        c.execute("DELETE FROM lists")
        c.commit()
        c.close()
        out = self.later(a, "today")
        self.assertFalse(out["ok"], out)
        self.assertEqual(self.card(a)["state"], "new")
        self.assertEqual(self.links(), [])

    def test_later_needs_a_column_and_the_env_path_is_the_only_writer(self):
        a, _ = self.two_cards()
        self.assertFalse(self.cli("act", "--item", str(a), "--action", "later")["ok"])
        self.assertFalse(self.cli("act", "--item", str(a), "--action", "later", "--to", "someday")["ok"])
        self.assertEqual(self.items(), [])

    def test_4_a_new_message_wakes_the_card_the_item_stays_and_now_carries_plan_column(self):
        a, _ = self.two_cards()
        self.later(a, "this_week")
        item = self.items()[0]["id"]
        more = issue(TASK, "Export of orders fails")
        more["journals"].append({"id": 9777, "user": {"id": 5, "name": "Petra Vymyšlená"}, "created_on": "2026-11-27T11:00:00Z",
                                 "notes": "<p>Marku, prosím ještě jednou: export stále padá?</p>", "details": []})
        self.cli("ingest", stdin=json.dumps({"fetched_at": NOW, "easy8_issues": [more]}))
        c = self.now_card(a)
        self.assertIsNotNone(c, "the new message brings the card back")
        self.assertEqual(c["state"], "new")
        self.assertEqual(c["plan"]["column"], "this_week")
        self.assertEqual(c["plan"]["item_id"], item)
        self.assertEqual([(i["id"], i["col"]) for i in self.items()], [(item, "this_week")])
        self.assertEqual(len(self.links()), 1)

    def test_5_done_in_plan_closes_the_card_and_a_deleted_item_brings_it_back(self):
        a, b = self.two_cards()
        self.later(a, "today")
        self.later(b, "backlog")
        ia = next(i["id"] for i in self.items() if i["task_id"] == str(TASK))
        ib = next(i["id"] for i in self.items() if i["task_id"] == "704222")
        c = sqlite3.connect(self.db)
        c.execute("UPDATE list_items SET completed = 1, completed_at = '2026-11-27T10:00:00Z' WHERE id = ?", (ia,))
        c.execute("DELETE FROM list_items WHERE id = ?", (ib,))
        c.commit()
        c.close()
        self.cli("now")
        self.assertEqual(self.card(a)["state"], "done")
        ev = self.sql("SELECT detail FROM agenda_events WHERE item_id = ? AND to_state = 'done'", a)
        self.assertTrue(any("done in plan" in e["detail"] for e in ev), [e["detail"] for e in ev])
        self.assertEqual(self.card(b)["state"], "new")
        self.assertEqual(self.now_card(b)["state"], "new")
        self.assertIsNone(self.now_card(b)["plan"])

    def test_an_item_removed_from_plan_brings_the_card_back_too(self):
        a, _ = self.two_cards()
        self.later(a, "today")
        c = sqlite3.connect(self.db)
        c.execute("UPDATE list_items SET archived = 1")
        c.commit()
        c.close()
        self.assertEqual(self.now_card(a)["state"], "new")

    def test_unlater_takes_back_what_later_made(self):
        a, b = self.two_cards()
        self.later(a, "today")
        out = self.cli("act", "--item", str(a), "--action", "unlater")
        self.assertTrue(out["ok"], out)
        self.assertEqual(self.card(a)["state"], "new")
        self.assertEqual([i["archived"] for i in self.items()], [1], "the item Later made is removed from the plan, not deleted")
        self.assertEqual(self.links(), [])
        # a card Later never touched cannot be unlatered, and a moved item goes back where it was
        self.assertFalse(self.cli("act", "--item", str(b), "--action", "unlater")["ok"])
        c = sqlite3.connect(self.db)
        c.execute('INSERT INTO list_items (id, list_id, title, task_id, "column") VALUES (?,?,?,?,?)',
                  ("li-b", "L-free", "Second", "704222", "backlog"))
        c.commit()
        c.close()
        self.later(b, "today")
        self.cli("act", "--item", str(b), "--action", "unlater")
        self.assertEqual(self.sql("SELECT \"column\" AS col FROM list_items WHERE id = 'li-b'")[0]["col"], "backlog")
        self.assertEqual(self.card(b)["state"], "new")

    def test_undo_of_a_second_later_keeps_the_card_put_off_in_its_first_column_and_a_third_undo_takes_back_the_first(self):
        a, _ = self.two_cards()
        self.later(a, "this_week")
        self.later(a, "today")
        out = self.cli("act", "--item", str(a), "--action", "unlater")
        self.assertTrue(out["ok"], out)
        self.assertEqual(self.card(a)["state"], "snoozed", "Undo of the second Later does not wake the card")
        self.assertEqual([(i["col"], i["archived"]) for i in self.items()], [("this_week", 0)], "the item is back in the first column")
        self.assertEqual(len(self.links()), 1)
        out = self.cli("act", "--item", str(a), "--action", "unlater")  # now the first Later is taken back
        self.assertTrue(out["ok"], out)
        self.assertEqual(self.card(a)["state"], "new")
        self.assertEqual([i["archived"] for i in self.items()], [1])
        self.assertEqual(self.links(), [])

    def test_two_active_lists_with_one_name_still_find_the_item_that_was_made(self):
        c = sqlite3.connect(self.db)
        c.execute("DELETE FROM lists")
        c.executemany('INSERT INTO lists (id, name, task_id, "order") VALUES (?,?,?,?)', [("L-1", "Folder", None, 0), ("L-2", "Folder", None, 1)])
        c.commit()
        c.close()
        a, _ = self.two_cards()
        out = self.later(a, "today")
        self.assertTrue(out["ok"], out)
        self.assertEqual(len(self.items()), 1)
        self.assertEqual(self.links()[0]["ref"], self.items()[0]["id"], "the card is joined to the item that was made")

    def test_later_only_for_the_states_the_screen_offers_it_in(self):
        a, b = self.two_cards()
        for state in ("running", "stuck", "waiting", "approve_failed"):
            self.sql("UPDATE agenda_items SET state = ? WHERE id = ?", state, a)
            self.assertFalse(self.later(a, "today")["ok"], state)
        self.assertEqual(self.items(), [])

    def test_a_plain_snooze_with_a_date_still_wakes_and_the_date_free_one_does_not(self):
        a, b = self.two_cards()
        self.cli("act", "--item", str(a), "--action", "snooze")
        self.later(b, "today")
        c = sqlite3.connect(self.db)
        c.execute("UPDATE agenda_items SET snooze_until = '2026-11-26' WHERE id = ?", (a,))
        c.commit()
        c.close()
        self.cli("now")
        self.assertEqual((self.card(a)["state"], self.card(b)["state"]), ("new", "snoozed"))

    def test_c10_now_lists_the_sleeping_cards_with_their_plan_item_and_date(self):
        a, b = self.two_cards()
        self.later(a, "this_week")
        self.cli("act", "--item", str(b), "--action", "snooze")
        n = self.cli("now")
        later = {c["id"]: c for c in n["later"]}
        self.assertEqual(sorted(later), sorted([a, b]))
        self.assertEqual(later[a]["plan"]["column"], "this_week"); self.assertFalse(later[a]["snooze_until"])
        self.assertIsNone(later[b]["plan"]); self.assertTrue(later[b]["snooze_until"])
        self.assertEqual({c["id"] for c in n["cards"]} & set(later), set(), "a sleeping card is never also a card")

    def _real_drip(self):
        """server.drip runs the real CLI on this test's scratch copy (never the real database)."""
        return mock.patch.object(server, "drip", side_effect=lambda args, stdin=None, **k: self.cli(*args, stdin=stdin))

    def test_c10_run_a_step_works_on_a_card_set_aside_to_later(self):
        a, _ = self.two_cards()
        self.assertTrue(self.later(a, "this_week")["ok"])
        self.assertIsNone(self.now_card(a))
        plan_item = self.items()[0]["id"]

        real_run = subprocess.run  # server.subprocess is the global module: only the claude launch is faked

        def fake_run(args, **k):
            if "--bg" in args:
                return mock.Mock(returncode=0, stdout="backgrounded \u00b7 abc12345", stderr="")
            return real_run(args, **k)
        with self._real_drip(), \
                mock.patch.object(server, "card_folder", return_value=str(self.tmp)), \
                mock.patch.object(server, "set_card_folder"), \
                mock.patch.object(server, "agents", return_value=[]), \
                mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run):
            self.assertEqual(server.find_card(a)["id"], a, "Run's lookup finds a card in Later")
            prev = server.preview(a)
            self.assertTrue(prev["ok"], prev)  # the panel opens (was: Card not found.)
            out = server._start(a, "Check the export.")
        self.assertTrue(out["ok"], out)
        # the card runs once, in Running; it is no longer in Later
        now = self.cli("now")
        self.assertEqual([c["id"] for c in now["cards"] if c["state"] == "running"], [a])
        self.assertEqual([c["id"] for c in now["later"]], [])
        self.assertEqual(self.card(a)["state"], "running")
        # the plan item stays exactly once, still joined to the card (Overview = card once + item once)
        self.assertEqual([i["id"] for i in self.items()], [plan_item])
        self.assertEqual(self.links(), [{"item_id": a, "kind": "plan_item", "ref": plan_item}])
        self.assertEqual(sum(1 for c in now["cards"] if c["id"] == a), 1)

    def test_c10_find_card_in_later_for_every_caller(self):
        """find_card callers on a card in Later: preview / _start / open_chat / draft edit find it; time logging does not
        (a card in Later is not finished: the to_log check stays); retry only acts on stuck cards; the stuck-watcher only on running ones."""
        a, _ = self.two_cards()
        self.assertTrue(self.later(a, "today")["ok"])
        with self._real_drip():
            self.assertIsNotNone(server.find_card(a))
            self.assertEqual(server.open_chat(a)["error"], "The card has no session.")  # found, just no session yet
            self.assertNotIn(a, [c["id"] for c in server.drip(["now"]).get("to_log", [])])  # /api/time still refuses it

    def test_c10_undo_after_drop_puts_the_sleeping_card_back_as_it_was(self):
        """Drop = dismiss the card and archive its item; Undo = reopen the item, then restore the card."""
        a, b = self.two_cards()
        self.later(a, "this_week")                                   # deferred: sleeps with no date, joined to an item
        self.cli("act", "--item", str(b), "--action", "snooze")      # dated: sleeps until tomorrow
        until = self.card(b)["snooze_until"]
        self.assertTrue(until)
        item = self.items()[0]
        for card in (a, b):
            self.cli("act", "--item", str(card), "--action", "dismiss")
            self.assertEqual(self.card(card)["state"], "dismissed")
        self.sql('UPDATE list_items SET archived = 1 WHERE id = ?', item["id"])   # what the screen does on Drop
        self.sql('UPDATE list_items SET archived = 0 WHERE id = ?', item["id"])   # Undo: the item first ...
        for card in (a, b):
            self.cli("act", "--item", str(card), "--action", "restore")  # ... then the card
        self.cli("now")                                              # the plan comparison runs: the deferred card must stay asleep
        ra, rb = self.card(a), self.card(b)
        self.assertEqual((ra["state"], bool(ra["snooze_until"])), ("snoozed", False))
        self.assertEqual((rb["state"], rb["snooze_until"]), ("snoozed", until))
        after = self.items()[0]
        self.assertEqual((after["col"], after["archived"]), ("this_week", 0))
        self.assertEqual(self.links(), [{"item_id": a, "kind": "plan_item", "ref": item["id"]}])

    def test_the_list_item_columns_are_untouched(self):
        a, _ = self.two_cards()
        self.later(a, "today")
        cols = [r[1] for r in sqlite3.connect(self.db).execute("PRAGMA table_info(list_items)")]
        self.assertEqual(cols, ["id", "list_id", "title", "task_id", "column", "order", "completed", "created_at", "archived",
                                "completed_at", "description", "subtasks", "billable", "today_since"])


class LaterRoute(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def post(self, body):
        req = urllib.request.Request(self.base + "/api/act", json.dumps(body).encode(), {"X-Drip": "1"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_later_needs_a_column_and_calls_the_cli_once_with_the_plan_script(self):
        with mock.patch.object(server, "drip", return_value={"ok": True}) as m, \
                mock.patch.object(server, "stored_add_list", return_value="L1"):
            self.assertEqual(self.post({"id": 41, "action": "later"})[0], 400)
            self.assertEqual(self.post({"id": 41, "action": "later", "to": "someday"})[0], 400)
            self.assertEqual(m.call_count, 0)
            self.assertEqual(self.post({"id": 41, "action": "later", "to": "this_week"})[0], 200)
            m.assert_called_once_with(["act", "--item", "41", "--action", "later", "--to", "this_week", "--list-id", "L1"],
                                      DRIP_AGENDA_PLAN=server.DRIP_PLAN)
            self.assertEqual(self.post({"id": 41, "action": "unlater"})[0], 200)
            self.assertEqual(m.call_args.args[0], ["act", "--item", "41", "--action", "unlater"])


if __name__ == "__main__":
    unittest.main()
