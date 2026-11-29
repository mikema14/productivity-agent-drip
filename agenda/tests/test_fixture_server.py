"""M0: the fixture server answers in the real shape, covers every state/source, and logs every POST once."""
import json, os, sys, tempfile, threading, unittest, urllib.request, urllib.error
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
LOG = Path(tempfile.mkdtemp()) / "posts.log"
os.environ["DRIP_FIXTURE_POSTS_LOG"] = str(LOG)
import fixture_server as fs  # noqa: E402


class FixtureServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = fs.ThreadingHTTPServer(("127.0.0.1", 0), fs.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def get(self, path):
        with urllib.request.urlopen(self.base + path) as r:
            return json.load(r)

    def post(self, path, body, header=True):
        req = urllib.request.Request(self.base + path, json.dumps(body).encode(), {"X-Drip": "1"} if header else {})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def lines(self):
        return LOG.read_text().splitlines() if LOG.exists() else []

    def test_shadow_drafts_a_flag_and_the_three_choices(self):
        cards = {c["id"]: c for c in self.get("/api/now")["cards"]}
        self.assertEqual(sorted(i for i, c in cards.items() if (c.get("shadow") or {}).get("draft")), [9001, 9003, 9004])
        self.assertTrue(cards[9002]["shadow"]["flag"])
        self.assertIsNone(cards[9005]["shadow"])
        before = len(self.lines())
        try:
            self.assertEqual(self.post("/api/shadow", {"id": 9004, "choice": "ignore"})[1]["ok"], True)
            self.assertFalse(self.post("/api/shadow", {"id": 9004, "choice": "use"})[1]["ok"])      # already decided
            self.assertFalse(self.post("/api/shadow", {"id": 9005, "choice": "use"})[1]["ok"])      # no draft
            self.assertEqual(len(self.lines()) - before, 3)                                           # one line per POST
            self.assertIsNone({c["id"]: c for c in self.get("/api/now")["cards"]}[9004]["shadow"])
            self.assertEqual(self.post("/api/shadow", {"id": 9001, "choice": "use"})[1]["ok"], True)
            used = {c["id"]: c for c in self.get("/api/now")["cards"]}[9001]
            self.assertEqual((used["state"], used["shadow"], bool(used["draft"])), ("waiting", None, True))
        finally:
            fs.SHADOW_DONE.clear()

    def test_now_covers_states_and_sources(self):
        d = self.get("/api/now")
        cards = d["cards"]
        by = lambda **kw: [c for c in cards if all(c.get(k) == v for k, v in kw.items())]
        self.assertTrue(by(state="new", step_source="pending"))                       # agent suggesting
        self.assertTrue([c for c in by(state="new") if c["suggested_step"] is None and c["step_source"] != "pending"])
        self.assertTrue([c for c in by(state="new") if c["suggested_step"]])           # new with step
        for st in ("running", "stuck", "approve_failed", "approving"):
            self.assertTrue(by(state=st), st)
        self.assertTrue([c for c in by(state="waiting") if c["draft"]])                # draft
        self.assertTrue([c for c in by(state="waiting") if not c["draft"] and c["reason"]])  # session question
        for src in ("easy8", "teams", "mail", "idea"):
            self.assertTrue(by(source=src), src)
        self.assertEqual(len(d["to_log"]), 2)
        self.assertEqual(sorted(bool(c["task_id"]) for c in d["to_log"]), [False, True])
        self.assertEqual(len(d["logged"]), 1)
        for c in cards + d["to_log"]:  # like the real DB column issue_id (INTEGER): a number or nothing, never text
            self.assertTrue(c["task_id"] is None or type(c["task_id"]) is int, c["task_id"])
            self.assertIn("state_since", c)
        self.assertTrue([c for c in cards if c["facts"]])  # some cards carry facts in the real shape
        for c in cards:
            if c["facts"]:
                self.assertTrue({"date", "source", "sender", "title", "latest_text"} <= set(c["facts"]))
        self.assertEqual(len(d["info"]), 3)
        self.assertEqual(d["counts"]["waiting"], sum(c["state"] in ("new", "waiting") for c in cards))
        self.assertEqual(set(d["sources"]), {"easy8", "teams", "mail"})
        for c in cards:
            if c["draft"]:
                self.assertRegex(c["draft"]["hash"], r"^[0-9a-f]{64}$")

    def test_rules_and_preview_shape(self):
        r = self.get("/api/rules")
        self.assertTrue(r["ok"]); self.assertTrue(r["rules"][0]["when"])
        n = len(self.lines())
        _, p = self.post("/api/preview", {"id": 9001, "alt": False})
        for k in ("ok", "text", "rules", "label", "skill", "folder", "folder_label", "folders", "tools"):
            self.assertIn(k, p)
        self.assertEqual(len(self.lines()), n + 1)

    def test_every_post_one_line(self):
        n = len(self.lines())
        self.post("/api/click", {"id": 9001, "what": "open:drip"})
        self.post("/api/act", {"id": 9001, "action": "bogus"})          # refused, still one line
        self.post("/api/click", {"what": "x"}, header=False)             # forbidden, still one line
        self.post("/api/nowhere", {})
        self.assertEqual(len(self.lines()), n + 4)
        self.get("/api/now"); self.get("/api/rules")
        self.assertEqual(len(self.lines()), n + 4)                       # GET writes nothing

    def test_act_and_restore_are_stateful(self):
        fs.OVERRIDES.clear()
        ids = lambda: [c["id"] for c in self.get("/api/now")["cards"]]
        before = ids()
        self.post("/api/act", {"id": 9001, "action": "dismiss"})
        self.assertNotIn(9001, ids())
        self.post("/api/act", {"id": 9001, "action": "restore"})
        self.assertEqual(ids(), before)  # back in its place
        self.post("/api/start", {"id": 9001, "text": "t", "folder": "/f", "label": "l", "alt": False})
        self.assertEqual([c["state"] for c in self.get("/api/now")["cards"] if c["id"] == 9001], ["running"])
        fs.OVERRIDES.clear()

    def test_time_moves_card_to_logged_and_notime_removes_it(self):
        fs.TIMED.clear(); fs.NO_TIME.clear()
        to_log = lambda: [c["id"] for c in self.get("/api/now")["to_log"]]
        self.assertEqual(to_log(), [9020, 9021])
        self.assertEqual(self.post("/api/time", {"id": 9021, "minutes": 45, "task": "704233"})[0], 200)
        now = self.get("/api/now")
        self.assertEqual(to_log(), [9020])
        row = [r for r in now["logged"] if r["id"] == 9021][0]
        self.assertEqual((row["minutes"], row["task"]), (45, "704233"))
        self.assertEqual(self.post("/api/time", {"id": 9020, "minutes": 0})[0], 400)
        self.post("/api/act", {"id": 9020, "action": "notime"})
        self.assertEqual(to_log(), [])
        fs.TIMED.clear(); fs.NO_TIME.clear()

    def test_approve_edit_guard_and_mail(self):
        fs.OVERRIDES.clear(); fs.DRAFT_EDITS.clear()
        card = lambda i: next(c for c in self.get("/api/now")["cards"] if c["id"] == i)
        h = card(9006)["draft"]["hash"]
        self.assertTrue(self.post("/api/approve", {"id": 9006, "hash": h})[1]["ok"])
        self.assertFalse(self.post("/api/approve", {"id": 9006, "hash": "0" * 64})[1]["ok"])  # stale fingerprint
        _, r = self.post("/api/draft", {"id": 9006, "text": "Fixed [?] later"})
        self.assertEqual(card(9006)["draft"]["hash"], r["hash"])
        self.assertEqual(card(9006)["draft"]["version"], 2)
        _, g = self.post("/api/approve", {"id": 9006, "hash": r["hash"]})
        self.assertFalse(g["ok"]); self.assertIn("[?]", g["reason"])
        _, m = self.post("/api/approve", {"id": 9007, "hash": card(9007)["draft"]["hash"]})
        self.assertFalse(m["ok"]); self.assertIn("company rule", m["reason"])
        fs.DRAFT_EDITS.clear()

    def test_promote_moves_info_to_cards_and_only_info(self):
        before = self.get("/api/now")
        self.assertIn(9030, [c["id"] for c in before["info"]])
        code, r = self.post("/api/act", {"id": 9030, "action": "promote"})
        self.assertTrue(r["ok"])
        after = self.get("/api/now")
        self.assertNotIn(9030, [c["id"] for c in after["info"]])
        moved = [c for c in after["cards"] if c["id"] == 9030]
        self.assertEqual([c["state"] for c in moved], ["new"])
        self.assertEqual(after["counts"]["waiting"], before["counts"]["waiting"] + 1)
        code, r = self.post("/api/act", {"id": 9001, "action": "promote"})  # a card is not an info item
        self.assertEqual(code, 400)
        fs.PROMOTED.clear()

    def test_c3_later_and_unlater(self):
        code, _ = self.post("/api/act", {"id": 9001, "action": "later"})                  # a column is needed
        self.assertEqual(code, 400)
        code, r = self.post("/api/act", {"id": 9001, "action": "later", "to": "this_week"})
        self.assertEqual((code, r["ok"]), (200, True))
        self.assertNotIn(9001, [c["id"] for c in self.get("/api/now")["cards"]])
        code, r = self.post("/api/act", {"id": 9001, "action": "unlater"})
        self.assertEqual((code, r["ok"]), (200, True))
        self.assertIn(9001, [c["id"] for c in self.get("/api/now")["cards"]])
        self.assertFalse(self.post("/api/act", {"id": 9001, "action": "unlater"})[1]["ok"])  # nothing to take back

    def test_c0_later_focus_and_history_additions(self):
        d = self.get("/api/now")
        sleeping = [c for c in d["later"] if not c.get("plan")]             # C10: one card sleeps until a day, no plan item
        self.assertEqual([c["id"] for c in sleeping], [9052]); self.assertRegex(sleeping[0]["snooze_until"], r"^\d{4}-\d\d-\d\d$")
        later = [c for c in d["later"] if c.get("plan")]                    # 2 deferred cards, each with a plan item
        self.assertEqual(len(later), 2)
        for c in later:
            self.assertEqual(c["state"], "snoozed"); self.assertEqual(c["snooze_until"], "")
            self.assertTrue(c["plan"]["item_id"] and c["plan"]["column"] in ("today", "this_week", "backlog"))
            self.assertIn("state_since", c)
        self.assertEqual(sorted(bool(c["task_id"]) for c in later), [False, True])
        self.assertTrue({c["id"] for c in d["later"]}.isdisjoint(c["id"] for c in d["cards"]))
        focus = [c for c in d["cards"] if c.get("focus_minutes_today")]     # exactly 1 card with focus today
        self.assertEqual(len(focus), 1); self.assertEqual(focus[0]["task_id"], 704221)
        self.assertGreater(focus[0]["focus_minutes_today"], 0)
        n = len(self.lines())
        h = self.get("/api/history")                                        # one populated week, 5 closed cards
        self.assertEqual(self.get("/api/history?week=" + h["week"]), h)
        self.assertEqual(len(h["closed"]), 5); self.assertEqual(h["totals"]["cards_closed"], 5)
        self.assertEqual({c["state"] for c in h["closed"]} - {"done", "approved", "answered", "dismissed"}, set())
        self.assertEqual(h["totals"]["logged_minutes"], sum(x["minutes"] for x in h["days"]))
        self.assertEqual(h["totals"]["logged_minutes"], sum(h["sources"].values()))
        for c in h["closed"]:
            self.assertTrue(h["days"][0]["date"] <= c["closed_at"][:10] <= h["days"][6]["date"])
        self.assertIsNotNone(h["next"])                                     # the populated week is in the past
        empty = self.get("/api/history?week=" + h["prev"])                  # another week: zeros, not an error
        self.assertEqual((empty["totals"]["logged_minutes"], empty["closed"]), (0, []))
        for bad in ("week=2026-13-40", "week=2026-11-18", "week=x"):         # not a date / not a Monday
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.get("/api/history?" + bad)
            self.assertEqual(cm.exception.code, 400)
        self.assertEqual(len(self.lines()), n)                              # reads write nothing
        self.post("/api/click", {"id": 9050, "what": "Later"})              # a POST still adds exactly one line
        self.assertEqual(len(self.lines()), n + 1)

    def test_c2_link_is_answered_like_the_real_one_and_every_card_has_focus_fields(self):
        d = self.get("/api/now")
        for c in d["cards"] + d["to_log"]:
            self.assertIsInstance(c["focus_minutes_today"], int); self.assertIsInstance(c["focus_sessions_today"], int)
        n = len(self.lines())
        body = {"id": 9001, "kind": "focus_session", "ref": "s1"}
        code, out = self.post("/api/link", body)
        self.assertEqual((code, out["ok"], out["added"]), (200, True, True))
        self.assertFalse(self.post("/api/link", body)[1]["added"])             # the same link again adds nothing
        self.assertEqual(self.post("/api/link", {**body, "kind": "banana"})[0], 400)
        self.assertEqual(self.post("/api/link", {"id": 9001, "kind": "focus_session"})[0], 400)
        self.assertEqual(len(self.lines()), n + 4)                              # still exactly one line per POST

    def test_refuses_real_port(self):
        old = fs.PORT
        fs.PORT = 8766
        try:
            with self.assertRaises(SystemExit):
                fs.main()
        finally:
            fs.PORT = old


if __name__ == "__main__":
    unittest.main()
