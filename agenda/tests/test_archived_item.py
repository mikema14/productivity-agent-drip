"""A Backlog item archived in the plan (drip_plan.py remove) closes its card: dismissed when it was new, snoozed or waiting,
done when it was running or stuck; its session is never stopped; un-archiving does not reopen it. Scratch DB only.

  python3 -m unittest discover -s agenda/tests
"""
import os, sqlite3, subprocess, sys, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from test_feedback_loop import Base  # noqa: E402

PLAN = HERE.parent.parent / "drip-plan" / "drip_plan.py"
SPY = """#!PY
import os, sys
open(os.environ["SPY_LOG"], "a").write(" ".join(sys.argv[1:]) + "\\n")
"""


class ArchivedItem(Base):
    def setUp(self):
        super().setUp()
        self.spy_log = self.tmp / "claude-calls.log"
        spy = self.tmp / "spy_claude"
        spy.write_text(SPY.replace("#!PY", "#!" + sys.executable))
        spy.chmod(0o755)
        patch = mock.patch.dict(os.environ, {"DRIP_V2_CLAUDE_BIN": str(spy), "SPY_LOG": str(self.spy_log)})
        patch.start()
        self.addCleanup(patch.stop)
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO lists (id, name, \"order\") VALUES ('LX', 'Work list', 5)")
        c.commit()
        c.close()

    def make(self, key, state, session=None):
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO list_items (id, list_id, title, \"column\", \"order\") VALUES (?, 'LX', ?, 'backlog', 0)", (f"item-{key}", f"Item {key}"))
        cur = c.execute("INSERT INTO agenda_items (key, source, thread_key, state, title, session_id, created_at, updated_at) "
                        "VALUES (?, 'plan', ?, ?, ?, ?, 'z', 'z')", (key, key, state, f"Card {key}", session))
        c.execute("INSERT INTO agenda_links (item_id, kind, ref, at) VALUES (?, 'plan_item', ?, 'z')", (cur.lastrowid, f"item-{key}"))
        c.commit()
        cid = cur.lastrowid
        c.close()
        return cid, f"item-{key}"

    def plan(self, *args):
        p = subprocess.run([sys.executable, str(PLAN), "--db", str(self.db), *args], capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)

    def state(self, cid):
        return self.q("SELECT state, session_id FROM agenda_items WHERE id = ?", cid)[0]

    def test_archived_item_dismisses_a_new_snoozed_or_waiting_card_and_finishes_a_running_one_without_stopping_it(self):
        cards = {s: self.make(s, s, "bg:abc12345" if s in ("running", "stuck") else None) for s in ("snoozed", "new", "waiting", "running", "stuck")}
        self.cli("now")
        self.assertEqual({s: self.state(c)[0] for s, (c, _) in cards.items()},
                         {"snoozed": "snoozed", "new": "new", "waiting": "waiting", "running": "running", "stuck": "stuck"})  # items open: nothing moves
        for _, item in cards.values():
            self.plan("remove", item)
        self.cli("now")
        got = {s: self.state(c) for s, (c, _) in cards.items()}
        self.assertEqual({s: v[0] for s, v in got.items()},
                         {"snoozed": "dismissed", "new": "dismissed", "waiting": "dismissed", "running": "done", "stuck": "done"})
        self.assertEqual(got["running"][1], "bg:abc12345")  # the session is still recorded and nothing stopped it
        self.assertFalse(self.spy_log.exists())  # no claude call at all (no `stop`)

    def test_reopening_the_item_does_not_reopen_the_closed_card(self):
        cid, item = self.make("snz", "snoozed")
        self.plan("remove", item)
        self.cli("now")
        self.assertEqual(self.state(cid)[0], "dismissed")
        self.plan("reopen", item)
        self.cli("now")
        self.cli("now")
        self.assertEqual(self.state(cid)[0], "dismissed")
        self.assertEqual([c["id"] for c in self.cli("now")["cards"]], [])

    def test_a_deleted_item_is_still_left_to_sync_plan(self):
        cid, item = self.make("del", "snoozed")
        c = sqlite3.connect(self.db)
        c.execute("DELETE FROM list_items WHERE id = ?", (item,))
        c.commit()
        c.close()
        self.cli("now")
        self.assertEqual(self.state(cid)[0], "new")  # as before: the card comes back so nothing deferred is lost


if __name__ == "__main__":
    unittest.main()
