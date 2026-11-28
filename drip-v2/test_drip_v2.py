"""Tests for drip_v2.py. Run: python3 -m unittest drip-v2/test_drip_v2.py (from productivity-agent-drip/).

Every test uses a temp DB with Drip's own table shapes, a temp Work tree, a temp feedback file and a
fake `easy8` executable. Nothing touches the real DB, the real Work folder or real Easy8.
"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import drip_v2 as d  # noqa: E402

SCRIPT = HERE / "drip_v2.py"
FIXTURE = HERE / "fixtures" / "ingest_sample.json"
MAREK = 28668

DRIP_SCHEMA = """
CREATE TABLE task_cache (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id INTEGER NOT NULL,
  project_name TEXT, last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE adhoc_entries (id TEXT PRIMARY KEY, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL, title TEXT NOT NULL, task_id TEXT, is_todo INTEGER DEFAULT 0, due_date TEXT,
  completed INTEGER DEFAULT 0, marked_to_log INTEGER DEFAULT 0, logged INTEGER DEFAULT 0, comment TEXT,
  billable INTEGER DEFAULT 1, start_time TEXT);
CREATE TABLE pomodoro_sessions (id TEXT PRIMARY KEY, start_at DATETIME NOT NULL, end_at DATETIME,
  duration_minutes INTEGER NOT NULL DEFAULT 25, task_id TEXT,
  source TEXT CHECK(source IN ('pomodoro', 'manual', 'calendar', 'break')) DEFAULT 'pomodoro', comment TEXT,
  logged INTEGER DEFAULT 0, log_sent_at DATETIME, server_entry_id INTEGER, billable INTEGER DEFAULT 1);
CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#10b981', icon_path TEXT,
  task_id TEXT, "order" INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  archived INTEGER DEFAULT 0, billable INTEGER NOT NULL DEFAULT 1);
CREATE TABLE list_items (id TEXT PRIMARY KEY, list_id TEXT NOT NULL, title TEXT NOT NULL, task_id TEXT,
  "column" TEXT NOT NULL DEFAULT 'backlog', "order" INTEGER NOT NULL DEFAULT 0, completed INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, archived INTEGER DEFAULT 0, completed_at DATETIME,
  description TEXT, subtasks TEXT DEFAULT '[]', billable INTEGER NOT NULL DEFAULT 1, today_since TEXT);
"""

FAKE_EASY8 = textwrap.dedent('''\
    #!/usr/bin/env python3
    """Fake easy8 CLI: issue show / issue update against a JSON state file. Never touches the network."""
    import json, os, sys
    path = os.environ["FAKE_EASY8_STATE"]
    st = json.load(open(path))
    a = sys.argv[1:]
    def arg(name):
        return a[a.index(name) + 1] if name in a else None
    iid = arg("-id")
    issue = st["issues"].setdefault(iid, {"id": int(iid), "assigned_to": {"id": 1}, "status": {"id": 1},
                                          "journals": []})
    if a[:2] == ["issue", "show"]:
        print(json.dumps({"ok": True, "data": {"issue": issue}}))
        sys.exit(0)
    if a[:2] == ["issue", "update"]:
        st["posts"] = st.get("posts", 0) + 1
        st.setdefault("calls", []).append(a)
        notes = arg("-notes")
        if st.get("strip_comments"):  # real Easy8 drops HTML comments and wraps text in <p>
            import re
            notes = "<p>" + re.sub(r"<!--.*?-->", "", notes, flags=re.S).strip() + "</p>\\n"
        issue["journals"].insert(0, {"id": 900 + st["posts"], "user": {"id": 28668, "name": "Marek Mikesz"},
                                     "notes": notes, "created_on": st.get("created_on", "2026-11-27T15:00:00Z")})
        if st.get("sleep"):
            import time; time.sleep(st["sleep"])
        if not st.get("ignore_fields"):
            if arg("-assigned-to-id"):
                issue["assigned_to"] = {"id": int(arg("-assigned-to-id"))}
            if arg("-status-id"):
                issue["status"] = {"id": int(arg("-status-id"))}
        json.dump(st, open(path, "w"))
        if st.get("fail_after_post"):
            print("connection reset", file=sys.stderr)
            sys.exit(1)
        print(json.dumps({"ok": True}))
        sys.exit(0)
    sys.exit(2)
''')


def jour(jid, uid, notes, at, details=None, name=None):
    j = {"id": jid, "author_id": uid, "notes": notes, "created_on": at, "private_notes": False}
    if details:
        j["details"] = details
    if name:
        j["user"] = {"id": uid, "name": name}
    return j


def issue(iid, journals, assignee=MAREK, subject="Task", project=(6652, "EWOK OPS"), tracker="Task", **kw):
    i = {"id": iid, "html_url": f"https://es.easy8.com/issues/{iid}", "subject": subject,
         "project": {"id": project[0], "name": project[1]}, "tracker": {"id": 7, "name": tracker},
         "assigned_to": {"id": assignee, "name": "X"}, "author": {"id": 155, "name": "Robo"},
         "created_on": "2026-11-01 10:00:00 UTC", **kw}
    return {"issue": i, "journals": journals}


def tmsg(mid, chat, who, text, at, email=None):
    return {"id": mid, "chatId": chat, "summary": text, "createdDateTime": at,
            "from": {"displayName": who, "email": email or f"{who.lower().replace(' ', '.')}@easy8.com"},
            "webUrl": f"https://teams/{chat}/{mid}"}


ONE = "19:aaa_bbb@unq.gbl.spaces"
GROUP = "19:groupchat@thread.v2"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db = self.tmp / "drip.db"
        c = sqlite3.connect(self.db)
        c.executescript(DRIP_SCHEMA)
        c.close()
        self.work = self.tmp / "Work"
        client = self.work / "Consulting/Clients/ACME"
        internal = self.work / "Consulting/Internal/Tool"
        for f in (client, internal, self.work / "Consulting/Clients/Archive/Old"):
            f.mkdir(parents=True)
        (client / "CLAUDE.md").write_text("# ACME\n\n## Connections\n\n```yaml\neasy8:\n  issue_id: 700001\n"
                                          "  project_id: 5555\n```\n\n## Other\nissue_id: 999999\n")
        (internal / "CLAUDE.md").write_text("## Connections\n\neasy8:\n  issue_id: 700002\n  billable: false\n")
        (self.work / "Consulting/Clients/Archive/Old/CLAUDE.md").write_text("## Connections\nissue_id: 700003\n")
        self.client_dir, self.internal_dir = str(client), str(internal)
        self.config = self.tmp / "config.json"
        self.write_config()
        self.state = self.tmp / "easy8.json"
        self.state.write_text(json.dumps({"issues": {}, "posts": 0}))
        fake = self.tmp / "easy8"
        fake.write_text(FAKE_EASY8)
        fake.chmod(0o755)
        self.feedback = self.tmp / "feedback.md"
        self.env = {**os.environ, "DRIP_V2_CONFIG": str(self.config), "DRIP_V2_WORK_ROOT": str(self.work),
                    "DRIP_V2_FEEDBACK_FILE": str(self.feedback), "DRIP_V2_EASY8_BIN": str(fake),
                    "FAKE_EASY8_STATE": str(self.state), "DRIP_V2_NOW": "2026-11-27T15:00:00Z",
                    "DRIP_V2_STEP_RULES": str(self.tmp / "no-rules.json")}
        self.env.pop("DRIP_V2_DB", None)
        self._saved = {k: os.environ.get(k) for k in self.env}
        os.environ.update({k: v for k, v in self.env.items() if k.startswith(("DRIP_V2", "FAKE"))})
        self.run_cli("init")

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def write_config(self, **over):
        cfg = json.loads((HERE / "config.json").read_text())
        cfg.update(over)
        self.config.write_text(json.dumps(cfg))

    def run_cli(self, *args, stdin=None, env=None, db=True, expect=0):
        cmd = [sys.executable, str(SCRIPT), *args] + (["--db", str(self.db)] if db else [])
        p = subprocess.run(cmd, input=stdin, capture_output=True, text=True, env=env or self.env, timeout=60)
        out = json.loads(p.stdout)
        if expect is not None:
            self.assertEqual(p.returncode, expect, p.stdout + p.stderr)
        return out

    def ingest(self, payload, *extra, expect=0):
        payload.setdefault("fetched_at", "2026-11-27T15:00:00Z")
        return self.run_cli("ingest", *extra, stdin=json.dumps(payload), expect=expect)

    def rows(self, sql, *args):
        c = sqlite3.connect(self.db)
        c.row_factory = sqlite3.Row
        r = c.execute(sql, args).fetchall()
        c.close()
        return r

    def item(self, key_like):
        return self.rows("SELECT * FROM drip_v2_items WHERE key LIKE ?", key_like)[0]

    def fake(self):
        return json.loads(self.state.read_text())

    def card_with_draft(self, iid=700001, text="Hi, done.", assignee=None, status=None):
        self.ingest({"easy8_issues": [issue(iid, [jour(1, 155, "@marek.mikesz please check?", "2026-11-27 10:00:00 UTC")])]})
        it = self.item(f"easy8:{iid}:1")
        f = self.tmp / "draft.txt"
        f.write_text(text)
        extra = []
        if assignee:
            extra += ["--assignee-id", str(assignee), "--assignee-name", "Valeri"]
        if status:
            extra += ["--status-id", str(status), "--status-name", "Estimated"]
        out = self.run_cli("draft", "--item", str(it["id"]), "--text-file", str(f), *extra)
        return it["id"], out["hash"]


# ---------- init ----------

class InitTests(Base):
    def test_init_adds_exactly_three_tables_and_is_idempotent(self):
        names = {r[0] for r in self.rows("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertEqual(names - {"task_cache", "adhoc_entries", "pomodoro_sessions", "lists", "list_items"},
                         {"drip_v2_items", "drip_v2_events", "drip_v2_meta"})
        out = self.run_cli("init")
        self.assertEqual(out["created"], [])

    def test_init_leaves_existing_schema_identical(self):
        db2 = self.tmp / "fresh.db"
        c = sqlite3.connect(db2)
        c.executescript(DRIP_SCHEMA)
        before = c.execute("SELECT sql FROM sqlite_master ORDER BY name").fetchall()
        c.close()
        self.run_cli("init", "--db", str(db2), db=False)
        c = sqlite3.connect(db2)
        after = c.execute("SELECT sql FROM sqlite_master WHERE tbl_name NOT LIKE 'drip_v2%' ORDER BY name").fetchall()
        c.close()
        self.assertEqual(before, after)


# ---------- filter rules ----------

class FilterTests(unittest.TestCase):
    cfg = d.load_config()

    def e8(self, **kw):
        return {"source": "easy8", "text": "", **kw}

    def test_mention_is_card(self):
        self.assertEqual(d.classify(self.e8(mentions_marek=True, text="fyi"), self.cfg)[0], "card")

    def test_assignment_with_and_without_note(self):
        self.assertEqual(d.classify(self.e8(assigned_to_marek=True, text="take this"), self.cfg)[0], "card")
        self.assertEqual(d.classify(self.e8(assigned_to_marek=True, sibling_note=True), self.cfg)[0], "card")
        self.assertEqual(d.classify(self.e8(assigned_to_marek=True), self.cfg)[0], "info")

    def test_own_task_question_vs_statement(self):
        self.assertEqual(d.classify(self.e8(issue_is_marek=True, text="Can you fix it?"), self.cfg)[0], "card")
        self.assertEqual(d.classify(self.e8(issue_is_marek=True, text="Deployed, thanks."), self.cfg)[0], "info")
        self.assertEqual(d.classify(self.e8(issue_is_marek=True), self.cfg)[0], "info")

    def test_thread_marek_wrote_in(self):
        self.assertEqual(d.classify(self.e8(marek_in_thread=True, text="budu ready převzít. Potřebuji email."),
                                    self.cfg)[0], "card")
        self.assertEqual(d.classify(self.e8(marek_in_thread=True, text="Done."), self.cfg)[0], "info")
        self.assertEqual(d.classify(self.e8(text="Unrelated comment?"), self.cfg)[0], None)

    def test_routine_report_problem_vs_green(self):
        bad = "Skill store screening — 2026-11-23 0 new blockers. Needs a look: !36 merged"
        self.assertEqual(d.classify(self.e8(routine=True, text=bad), self.cfg)[0], "card")
        self.assertEqual(d.classify(self.e8(routine=True, text="0 new blockers, 0 new fix items"), self.cfg)[0], "info")

    def test_teams_rules(self):
        t = lambda **kw: d.classify({"source": "teams", **kw}, self.cfg)[0]  # noqa: E731
        self.assertEqual(t(chat_type="oneOnOne", text="Bude dostupný aj v pondelok?"), "card")
        self.assertEqual(t(chat_type="oneOnOne", text="Ok, díky"), "info")
        self.assertEqual(t(chat_type="meeting", text="Hi everyone, report is ready"), None)
        self.assertEqual(t(chat_type="group", text="x", mentions_marek=True), "card")
        self.assertEqual(t(chat_type="channel", text="deploy done", bot=True), None)
        self.assertEqual(t(chat_type="oneOnOne", text="", mentions_marek=True), None)

    def test_other_mareks_never_match(self):
        self.assertFalse(d.names_marek("Marek Lochman can you check?"))
        self.assertFalse(d.names_marek("thanks Marek Rubik", ["Marek Rubik"]))
        self.assertTrue(d.names_marek("Marek Mikesz can you check?"))
        self.assertTrue(d.names_marek("x", [{"name": "Marek Mikesz"}]))

    def test_chat_type_from_id(self):
        self.assertEqual(d.chat_type_of("19:a_b@unq.gbl.spaces", {}), "oneOnOne")
        self.assertEqual(d.chat_type_of("19:meeting_xyz@thread.v2", {}), "meeting")
        self.assertEqual(d.chat_type_of("19:abc@thread.tacv2", {}), "channel")
        self.assertEqual(d.chat_type_of("19:abc@thread.v2", {}), "group")
        self.assertEqual(d.chat_type_of("19:abc@thread.v2", {"19:abc@thread.v2": {"chatType": "meeting"}}), "meeting")

    def test_time_formats(self):
        a = d.parse_time("2026-11-27 13:57:59 UTC")
        self.assertEqual(a, d.parse_time("2026-11-27T13:57:59Z"))
        self.assertEqual(a, d.parse_time("2026-11-27T13:57:59.000Z"))


# ---------- ingest ----------

class IngestTests(Base):
    def test_real_fixture_ingests(self):
        if not FIXTURE.exists():
            self.skipTest("fixtures/ingest_sample.json not present (gitignored)")
        out = self.run_cli("ingest", "--input", str(FIXTURE))
        self.assertGreater(out["added"], 0)
        self.assertGreater(out["info"], 0)
        keys = [r["key"] for r in self.rows("SELECT key FROM drip_v2_items")]
        self.assertTrue(all(k.startswith(("easy8:", "teams:")) for k in keys))
        again = self.run_cli("ingest", "--input", str(FIXTURE))
        self.assertEqual(again["added"] + again["info"] + again["updated"], 0)

    def test_keys_and_assignment_without_journal(self):
        raw = issue(700050, [], subject="New ask")
        raw["issue"]["created_on"] = "2026-11-27 08:00:00 UTC"
        raw["issue"]["description"] = "<p>Please estimate</p>"
        self.ingest({"easy8_issues": [raw]})
        self.assertEqual(self.item("easy8:700050:%")["key"], "easy8:700050:assigned:2026-11-27")

    def test_thread_merge_updates_open_item(self):
        self.ingest({"teams_messages": [tmsg("1", ONE, "Elen Dess", "Ok", "2026-11-27T10:00:00Z")]})
        self.ingest({"teams_messages": [tmsg("2", ONE, "Elen Dess", "Can you look at it?", "2026-11-27T11:00:00Z")]})
        items = self.rows("SELECT * FROM drip_v2_items")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["state"], "new")  # info upgraded to card
        self.assertIn(f"teams:{ONE}:2", items[0]["merged_keys"])
        self.assertEqual(items[0]["snippet"], "Can you look at it?")

    def test_marek_reply_marks_answered(self):
        self.ingest({"teams_messages": [tmsg("1", ONE, "Martin Krupa", "Bude dostupný v pondelok?", "2026-11-27T15:22:32Z")]})
        out = self.ingest({"teams_messages": [tmsg("2", ONE, "Marek Mikesz", "jasně", "2026-11-27T15:29:13Z")]})
        self.assertEqual(out["answered"], 1)
        it = self.item(f"teams:{ONE}:1")
        self.assertEqual(it["state"], "answered")
        ev = self.rows("SELECT * FROM drip_v2_events WHERE item_id = ? ORDER BY id", it["id"])
        self.assertEqual([(e["from_state"], e["to_state"]) for e in ev], [(None, "new"), ("new", "answered")])

    def test_older_marek_message_does_not_answer_and_easy8_reply_answers(self):
        js = [jour(2, 28762, "@marek.mikesz prosím o check?", "2026-11-26 09:00:10 UTC"),
              jour(1, MAREK, "earlier note", "2026-11-25 09:00:00 UTC")]
        self.ingest({"easy8_issues": [issue(702632, js, assignee=28762)]})
        self.assertEqual(self.item("easy8:702632:2")["state"], "new")
        js.insert(0, jour(3, MAREK, "Fine by me", "2026-11-27 13:57:59 UTC"))
        self.ingest({"easy8_issues": [issue(702632, js, assignee=28762)]})
        self.assertEqual(self.item("easy8:702632:2")["state"], "answered")

    def test_marek_routine_report_is_not_an_answer(self):
        js = [jour(5, MAREK, "<h3>Skill store screening — 2026-11-23</h3><p>Needs a look: !36</p>",
                   "2026-11-27 07:22:17 UTC")]
        self.ingest({"easy8_issues": [issue(701709, js)]})
        it = self.item("easy8:701709:5")
        self.assertEqual(it["state"], "new")
        self.assertIn("skill-audit", json.loads(it["suggested_step"])["label"])

    def test_dry_run_writes_nothing(self):
        out = self.ingest({"teams_messages": [tmsg("1", ONE, "Elen Dess", "Can you?", "2026-11-27T10:00:00Z")]},
                          "--dry-run")
        self.assertEqual(len(out["would"]["cards"]), 1)
        self.assertEqual(self.rows("SELECT COUNT(*) AS n FROM drip_v2_items")[0]["n"], 0)
        self.assertEqual(self.rows("SELECT COUNT(*) AS n FROM drip_v2_events")[0]["n"], 0)

    def test_sources_ok_cursor_and_collect_event(self):
        self.ingest({"easy8_issues": [], "teams_messages": [], "cursor": "2026-11-27T14:45:00Z",
                     "sources_ok": {"easy8": True, "teams": False}})
        now = self.run_cli("now")
        self.assertEqual(now["sources"]["easy8"]["fetched_at"], "2026-11-27T15:00:00Z")
        self.assertIsNone(now["sources"]["teams"]["fetched_at"])
        self.assertEqual(now["cursor"], "2026-11-27T14:45:00Z")
        ev = self.rows("SELECT * FROM drip_v2_events WHERE kind = 'collect'")
        self.assertEqual(len(ev), 1)
        self.assertIsNone(ev[0]["item_id"])
        self.assertEqual(json.loads(ev[0]["detail"])["sources_ok"], {"easy8": True, "teams": False})

    def test_old_events_and_drip_marker_skipped(self):
        js = [jour(1, 155, "@marek.mikesz old?", "2026-11-01 10:00:00 UTC"),
              jour(2, 155, "x <!-- drip:abc --> ?", "2026-11-27 10:00:00 UTC")]
        out = self.ingest({"easy8_issues": [issue(700001, js)]})
        self.assertEqual(out["added"] + out["info"], 0)


# ---------- folders, now ----------

class FolderAndNowTests(Base):
    def test_folder_scan_maps_issue_parent_project_skips_archive(self):
        fm = d.scan_folders(self.work)
        self.assertEqual(fm["issues"]["700001"], self.client_dir)
        self.assertEqual(fm["projects"]["5555"], self.client_dir)
        self.assertNotIn("999999", fm["issues"])  # outside the Connections block
        self.assertNotIn("700003", fm["issues"])  # Archive skipped
        self.assertFalse(fm["billable"][self.internal_dir])
        self.assertEqual(d.resolve_folder(fm, {"source": "easy8", "parent_id": 700002}, {}), self.internal_dir)
        self.assertIsNone(d.resolve_folder(fm, {"source": "teams"}, {}))
        self.assertTrue(str(d.resolve_folder(fm, {"source": "internal"}, {})).endswith("/Drip"))

    def test_now_orders_client_then_urgency_then_age_and_fills_fields(self):
        self.ingest({"easy8_issues": [
            issue(700002, [jour(1, 155, "Can you check?", "2026-11-27 08:00:00 UTC")]),
            issue(700009, [jour(2, 155, "Urgent: dnes please?", "2026-11-27 09:00:00 UTC")], project=(1, "P")),
            issue(700001, [jour(3, 155, "Could you look?", "2026-11-27 10:00:00 UTC")], project=(5555, "ACME")),
        ]})
        now = self.run_cli("now")
        ids = [c["task_id"] for c in now["cards"]]
        self.assertEqual(ids, [700001, 700009, 700002])
        c = now["cards"][0]
        self.assertTrue(c["client"])
        self.assertEqual(c["folder_label"], "ACME")
        for k in ("id", "source", "title", "who", "snippet", "url", "folder", "urgency", "suggested_step",
                  "alt_step", "state", "session_id", "draft", "created_at", "reason", "task_id", "last_time"):
            self.assertIn(k, c)
        self.assertEqual(now["counts"], {"waiting": 3, "cards": 3, "info": 0, "to_log": 0})  # 3 new cards wait
        self.assertIsNone(now["cards"][1]["folder"])
        self.assertIn("project-init", now["cards"][1]["suggested_step"]["prompt"])

    def test_last_time_text(self):
        c = sqlite3.connect(self.db)
        c.execute("INSERT INTO adhoc_entries (id, date, duration_minutes, title, task_id) VALUES ('a','2026-11-25',90,'t','700001')")
        c.execute("INSERT INTO pomodoro_sessions (id, start_at, duration_minutes, task_id, source) VALUES "
                  "('p','2026-11-20T09:00:00.000Z',45,'700001','pomodoro'), ('b','2026-11-26T09:00:00.000Z',10,'700001','break')")
        c.commit()
        c.close()
        conn = d.connect(self.db)
        self.assertEqual(d.last_time(conn, 700001), "2 h 15 min, naposledy 25. 11.")
        self.assertIsNone(d.last_time(conn, 123))

    def test_step_rules_file_first_match_wins(self):
        rules = [{"when": {"source": "easy8", "tracker_contains": "Delivery", "text_any_keywords": ["estimate"]},
                  "step": {"label": "Odhad", "prompt": "/estimate {url}", "minutes_hint": 30}},
                 {"when": {"source": "easy8"}, "step": {"label": "Obecně", "prompt": "x"},
                  "alt": {"label": "Alt", "prompt": "{title}"}}]
        f = self.tmp / "rules.json"
        f.write_text(json.dumps(rules))
        env = {**self.env, "DRIP_V2_STEP_RULES": str(f)}
        self.run_cli("ingest", stdin=json.dumps({"fetched_at": "2026-11-27T15:00:00Z", "easy8_issues": [
            issue(700011, [jour(1, 155, "please estimate?", "2026-11-27 10:00:00 UTC")], tracker="EWOK Delivery"),
            issue(700012, [jour(2, 155, "please look?", "2026-11-27 10:00:00 UTC")])]}), env=env)
        a, b = self.item("easy8:700011:1"), self.item("easy8:700012:2")
        self.assertEqual(json.loads(a["suggested_step"]), {"label": "Odhad", "prompt": "/estimate https://es.easy8.com/issues/700011#change-1", "minutes_hint": 30})
        self.assertEqual(json.loads(b["suggested_step"])["label"], "Obecně")
        self.assertEqual(json.loads(b["alt_step"])["prompt"], "#700012 Task")


# ---------- act / draft ----------

class ActTests(Base):
    def make(self, text="Can you?"):
        self.ingest({"teams_messages": [tmsg("1", ONE, "Elen Dess", text, "2026-11-27T10:00:00Z")]})
        return self.item(f"teams:{ONE}:1")["id"]

    def test_dismiss_start_running_done_and_refusal(self):
        i = self.make()
        self.assertEqual(self.run_cli("act", "--item", str(i), "--action", "start", "--session-id", "")["state"], "running")
        self.assertEqual(self.item(f"teams:{ONE}:1")["session_id"], "")
        self.run_cli("act", "--item", str(i), "--action", "running", "--session-id", "s1")
        self.assertEqual(self.run_cli("act", "--item", str(i), "--action", "done")["state"], "done")
        out = self.run_cli("act", "--item", str(i), "--action", "promote", expect=1)
        self.assertIn("cannot promote", out["error"])
        self.ingest({"teams_messages": [tmsg("9", "19:x_y@unq.gbl.spaces", "Lucie", "Can you?", "2026-11-27T10:00:00Z")]})
        k = self.item("teams:19:x_y@unq.gbl.spaces:9")["id"]
        self.assertEqual(self.run_cli("act", "--item", str(k), "--action", "dismiss")["state"], "dismissed")

    def test_promote_info_to_card(self):
        i = self.make("Ok, díky")
        self.assertEqual(self.item(f"teams:{ONE}:1")["state"], "info")
        self.assertEqual(self.run_cli("act", "--item", str(i), "--action", "promote")["state"], "new")

    def test_snooze_wakes_next_local_day(self):
        i = self.make()
        self.run_cli("act", "--item", str(i), "--action", "snooze")
        self.assertEqual(self.run_cli("now")["counts"]["cards"], 0)
        env = {**self.env, "DRIP_V2_NOW": "2026-11-28T09:00:00Z"}
        now = self.run_cli("now", env=env)
        self.assertEqual([c["state"] for c in now["cards"]], ["new"])

    def test_stuck_retry_waiting(self):
        i = self.make()
        self.run_cli("act", "--item", str(i), "--action", "start", "--session-id", "s")
        self.run_cli("act", "--item", str(i), "--action", "stuck", "--text", "MCP down")
        card = self.run_cli("now")["cards"][0]
        self.assertEqual((card["state"], card["reason"]), ("stuck", "MCP down"))
        self.assertEqual(self.run_cli("act", "--item", str(i), "--action", "retry")["state"], "running")
        self.run_cli("act", "--item", str(i), "--action", "waiting", "--text", "Which client?")
        card = self.run_cli("now")["cards"][0]
        self.assertEqual((card["state"], card["reason"], card["draft"]), ("waiting", "Which client?", None))
        self.run_cli("act", "--item", str(i), "--action", "stuck", expect=2)  # needs --text

    def test_feedback_with_and_without_item(self):
        i = self.make()
        self.run_cli("act", "--item", str(i), "--action", "feedback", "--text", "noise")
        self.run_cli("act", "--action", "feedback", "--text", "panel note")
        lines = [ln for ln in self.feedback.read_text().splitlines() if ln.startswith("- ")]
        self.assertEqual(len(lines), 2)
        self.assertIn(f"položka {i}", lines[0])
        self.assertIn("panel: panel note", lines[1])
        ev = self.rows("SELECT * FROM drip_v2_events WHERE detail LIKE '%feedback%'")
        self.assertEqual(len(ev), 1)

    def test_draft_sets_waiting_and_hash_covers_assignee_status(self):
        i, h = self.card_with_draft(assignee=28762, status=17)
        self.assertEqual(h, d.draft_hash("Hi, done.", 28762, 17))
        self.assertNotEqual(h, d.draft_hash("Hi, done."))
        card = self.run_cli("now")["cards"][0]
        self.assertEqual(card["state"], "waiting")
        self.assertEqual(card["draft"], {"text": "Hi, done.", "hash": h, "assignee_id": 28762,
                                         "assignee_name": "Valeri", "status_id": 17, "status_name": "Estimated"})
        self.assertEqual(self.run_cli("now")["counts"]["waiting"], 1)


    def test_header_count_is_new_plus_waiting_cards(self):  # fix 1
        self.ingest({"teams_messages": [tmsg("1", ONE, "Elen Dess", "Can you?", "2026-11-27T10:00:00Z"),
                                        tmsg("2", "19:x_y@unq.gbl.spaces", "Lucie", "Can you?", "2026-11-27T10:00:00Z"),
                                        tmsg("3", "19:z_w@unq.gbl.spaces", "Jan", "Can you?", "2026-11-27T10:00:00Z")]})
        self.card_with_draft()
        run = self.item("teams:19:z_w@unq.gbl.spaces:3")["id"]
        self.run_cli("act", "--item", str(run), "--action", "start", "--session-id", "bg:1")
        now = self.run_cli("now")
        self.assertEqual(sorted(c["state"] for c in now["cards"]), ["new", "new", "running", "waiting"])
        self.assertEqual(now["counts"]["waiting"], 3)

    def test_start_refused_on_running_card_and_check_writes_nothing(self):  # fix 8
        i = self.make()
        ok = self.run_cli("act", "--item", str(i), "--action", "start", "--check")
        self.assertEqual((ok["allowed"], ok["state"]), ("start", "new"))
        self.assertEqual(self.item(f"teams:{ONE}:1")["state"], "new")
        n_events = len(self.rows("SELECT * FROM drip_v2_events"))
        self.run_cli("act", "--item", str(i), "--action", "start", "--session-id", "bg:aaa")
        out = self.run_cli("act", "--item", str(i), "--action", "start", "--session-id", "bg:bbb", expect=1)
        self.assertIn("cannot start", out["error"])
        self.assertEqual(out["state"], "running")
        self.assertIn("už běží", out["message"])
        self.run_cli("act", "--item", str(i), "--action", "start", "--check", expect=1)
        self.assertEqual(self.item(f"teams:{ONE}:1")["session_id"], "bg:aaa")
        self.assertEqual(len(self.rows("SELECT * FROM drip_v2_events")), n_events + 1)
        self.run_cli("act", "--item", str(i), "--action", "stuck", "--text", "x")
        self.run_cli("act", "--item", str(i), "--action", "start", "--check", expect=1)  # stuck: retry, not a new session


# ---------- approve ----------

class ApproveTests(Base):
    def setUp(self):
        super().setUp()
        self.write_config(approve_issue_ids=[700001])

    def test_approve_posts_once_with_marker_assignee_status(self):
        i, h = self.card_with_draft(assignee=28762, status=17)
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual((out["state"], out["posted"]), ("approved", True))
        st = self.fake()
        self.assertEqual(st["posts"], 1)
        call = st["calls"][0]
        self.assertIn("-assigned-to-id", call)
        self.assertIn("17", call)
        notes = st["issues"]["700001"]["journals"][0]["notes"]
        self.assertTrue(notes.startswith("Hi, done.\n\n<!-- drip:"))

    def test_double_call_posts_once(self):
        i, h = self.card_with_draft()
        self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual((out["state"], out["posted"]), ("approved", False))
        self.assertEqual(self.fake()["posts"], 1)

    def test_two_simultaneous_approvals_post_once(self):
        i, h = self.card_with_draft()
        st = self.fake()
        st["sleep"] = 1.0
        self.state.write_text(json.dumps(st))
        cmd = [sys.executable, str(SCRIPT), "approve", "--item", str(i), "--draft-hash", h, "--db", str(self.db)]
        procs = [subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True, env=self.env) for _ in range(2)]
        outs = [json.loads(p.communicate(timeout=60)[0]) for p in procs]
        self.assertEqual(self.fake()["posts"], 1)
        self.assertIn("approved", [o["state"] for o in outs])
        self.assertEqual(self.item("easy8:700001:1")["state"], "approved")

    def test_changed_draft_refused(self):
        i, h = self.card_with_draft()
        f = self.tmp / "d2.txt"
        f.write_text("Changed text")
        self.run_cli("draft", "--item", str(i), "--text-file", str(f))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h, expect=1)
        self.assertEqual(out["error"], "draft changed")
        self.assertEqual(self.fake()["posts"], 0)

    def test_allow_list_refused_and_all(self):
        i, h = self.card_with_draft(iid=700009)
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h, expect=1)
        self.assertIn("not in approve_issue_ids", out["error"])
        self.assertEqual(self.fake()["posts"], 0)
        self.write_config(approve_issue_ids="all")
        self.assertEqual(self.run_cli("approve", "--item", str(i), "--draft-hash", h)["state"], "approved")

    def test_crash_after_post_recovers_without_second_post(self):
        i, h = self.card_with_draft()
        marker = "deadbeef"
        c = sqlite3.connect(self.db)  # state as left by a crash right after the post
        c.execute("UPDATE drip_v2_items SET state='approving', approve_marker=? WHERE id=?", (marker, i))
        c.commit()
        c.close()
        st = self.fake()
        st["issues"]["700001"] = {"id": 700001, "assigned_to": {"id": 1}, "status": {"id": 1}, "journals": [
            {"id": 5, "notes": f"Hi, done.\n\n<!-- drip:{marker} -->"}]}
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual((out["state"], out["posted"], out["recovered"]), ("approved", False, True))
        self.assertEqual(self.fake()["posts"], 0)

    def test_marker_stripped_by_easy8_still_approved_once(self):
        i, h = self.card_with_draft()
        st = self.fake()
        st["strip_comments"] = True
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual((out["state"], out["posted"]), ("approved", True))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual(out["state"], "approved")
        self.assertEqual(self.fake()["posts"], 1)

    def test_retry_after_stripped_marker_failure_does_not_post_again(self):
        i, h = self.card_with_draft()
        c = sqlite3.connect(self.db)  # what the old read-back left: posted, marker not found
        c.execute("UPDATE drip_v2_items SET state='approve_failed', approve_marker='abc' WHERE id=?", (i,))
        c.execute("INSERT INTO drip_v2_events(item_id, kind, from_state, to_state, at, detail) VALUES "
                  "(?, 'state', 'waiting', 'approving', '2026-11-27T14:30:00Z', ?)",
                  (i, json.dumps({"intent": "post", "marker": "abc", "draft_hash": h})))
        c.commit()
        c.close()
        st = self.fake()
        st["issues"]["700001"] = {"id": 700001, "assigned_to": {"id": 1}, "status": {"id": 1}, "journals": [
            {"id": 5, "notes": "<p>Hi, done.</p>\n", "created_on": "2026-11-27T14:30:01Z"}]}
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual(self.fake()["posts"], 0)
        self.assertEqual((out["state"], out["posted"]), ("approved", False))

    def test_same_text_before_approval_is_not_ours(self):
        i, h = self.card_with_draft()
        st = self.fake()
        st["strip_comments"] = True
        st["issues"]["700001"] = {"id": 700001, "assigned_to": {"id": 1}, "status": {"id": 1}, "journals": [
            {"id": 4, "notes": "<p>Hi, done.</p>", "created_on": "2026-11-20T10:00:00Z"}]}
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual((out["state"], out["posted"]), ("approved", True))
        self.assertEqual(self.fake()["posts"], 1)

    def test_post_error_but_comment_landed_is_approved(self):
        i, h = self.card_with_draft()
        st = self.fake()
        st["fail_after_post"] = True
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h)
        self.assertEqual(out["state"], "approved")
        self.assertEqual(self.fake()["posts"], 1)

    def test_assignee_not_applied_is_approve_failed_then_retry_to_waiting(self):
        i, h = self.card_with_draft(assignee=28762)
        st = self.fake()
        st["ignore_fields"] = True
        self.state.write_text(json.dumps(st))
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h, expect=1)
        self.assertEqual(out["state"], "approve_failed")
        self.assertIn("assignee", out["reason"])
        self.assertEqual(self.run_cli("now")["cards"][0]["reason"], out["reason"])
        self.assertEqual(self.run_cli("act", "--item", str(i), "--action", "retry")["state"], "waiting")

    def test_approval_in_progress_does_not_post(self):
        i, h = self.card_with_draft()
        conn = d.connect(self.db)
        conn.execute("BEGIN")
        d.set_state(conn, d.get_item(conn, i), "approving", {"intent": "post"}, approve_marker="m1")
        conn.execute("COMMIT")
        out = self.run_cli("approve", "--item", str(i), "--draft-hash", h, expect=1)
        self.assertEqual((out["state"], out["error"]), ("approving", "approval in progress"))
        self.assertEqual(self.fake()["posts"], 0)


# ---------- lock, time, cli ----------

class LockTimeCliTests(Base):
    def test_lock_single_owner_takeover_release(self):
        self.assertTrue(self.run_cli("lock", "--owner", "A")["held"])
        self.assertFalse(self.run_cli("lock", "--owner", "B")["held"])
        self.assertTrue(self.run_cli("lock", "--owner", "A")["held"])  # heartbeat
        later = {**self.env, "DRIP_V2_NOW": "2026-11-27T15:21:00Z"}
        out = self.run_cli("lock", "--owner", "B", env=later)
        self.assertEqual((out["held"], out["taken_over"], out["previous_owner"]), (True, True, "A"))
        self.assertFalse(self.run_cli("lock", "--owner", "A", env=later)["held"])
        self.assertTrue(self.run_cli("lock", "--owner", "B", "--release", env=later)["released"])
        self.assertTrue(self.run_cli("lock", "--owner", "A", env=later)["held"])

    def test_time_writes_review_entry_via_drip_log_and_sets_done(self):
        self.ingest({"easy8_issues": [issue(700001, [jour(1, 155, "Can you?", "2026-11-27 10:00:00 UTC")],
                                            project=(5555, "ACME"))]})
        i = self.item("easy8:700001:1")["id"]
        out = self.run_cli("time", "--item", str(i), "--minutes", "150", "--comment", "Reviewed the estimate")
        self.assertEqual((out["task"], out["billable"], out["state"]), ("700001", 1, "done"))
        rows = self.rows("SELECT * FROM adhoc_entries ORDER BY duration_minutes DESC")
        self.assertEqual([(r["task_id"], r["duration_minutes"], r["comment"], r["marked_to_log"], r["logged"])
                          for r in rows],
                         [("700001", 120, "Reviewed the estimate", 1, 0), ("700001", 30, "Reviewed the estimate", 1, 0)])
        self.assertEqual(self.item("easy8:700001:1")["state"], "done")

    def test_approved_card_offers_time_until_logged(self):  # fix 2: approve -> to_log -> time -> gone
        self.write_config(approve_issue_ids=[700001])
        i, h = self.card_with_draft()
        self.assertEqual(self.run_cli("approve", "--item", str(i), "--draft-hash", h)["state"], "approved")
        now = self.run_cli("now")
        self.assertEqual([c["id"] for c in now["cards"]], [])
        self.assertEqual([(c["id"], c["state"]) for c in now["to_log"]], [(i, "approved")])
        self.assertEqual(now["counts"]["to_log"], 1)
        self.run_cli("time", "--item", str(i), "--minutes", "45", "--comment", "Reviewed")
        self.assertEqual(self.run_cli("now")["to_log"], [])
        self.assertEqual([(r["task_id"], r["duration_minutes"]) for r in self.rows("SELECT * FROM adhoc_entries")],
                         [("700001", 45)])

    def test_done_and_answered_cards_offer_time_bez_casu_clears(self):  # fix 2
        self.ingest({"teams_messages": [tmsg("1", ONE, "Elen Dess", "Can you?", "2026-11-27T10:00:00Z"),
                                        tmsg("2", "19:x_y@unq.gbl.spaces", "Lucie", "Ok díky", "2026-11-27T10:00:00Z")]})
        a = self.item(f"teams:{ONE}:1")["id"]
        self.run_cli("act", "--item", str(a), "--action", "done")
        self.ingest({"teams_messages": [tmsg("3", "19:x_y@unq.gbl.spaces", "Marek Mikesz", "jo", "2026-11-27T11:00:00Z")]})
        self.assertEqual(self.item("teams:19:x_y@unq.gbl.spaces:2")["state"], "answered")  # was only info
        now = self.run_cli("now")
        self.assertEqual([c["id"] for c in now["to_log"]], [a])
        self.assertEqual(self.run_cli("act", "--item", str(a), "--action", "notime")["state"], "done")
        self.assertEqual(self.run_cli("now")["to_log"], [])
        later = {**self.env, "DRIP_V2_NOW": "2026-12-05T10:00:00Z"}
        self.run_cli("act", "--item", str(a), "--action", "notime", expect=0)
        self.assertEqual(self.run_cli("now", env=later)["to_log"], [])

    def test_time_billable_from_connections_and_task_override(self):
        self.ingest({"easy8_issues": [issue(700002, [jour(1, 155, "Can you?", "2026-11-27 10:00:00 UTC")])]})
        i = self.item("easy8:700002:1")["id"]
        out = self.run_cli("time", "--item", str(i), "--minutes", "30", "--comment", "Fix", "--task", "645001")
        self.assertEqual((out["task"], out["billable"]), ("645001", 0))

    def test_env_db_default_and_errors_are_json(self):
        env = {**self.env, "DRIP_V2_DB": str(self.db)}
        self.assertTrue(self.run_cli("now", env=env, db=False)["ok"])
        out = self.run_cli("act", "--item", "999", "--action", "done", expect=2)
        self.assertEqual(out["error"], "no item 999")
        p = subprocess.run([sys.executable, str(SCRIPT), "ingest", "--db", str(self.db)], input="not json",
                           capture_output=True, text=True, env=self.env)
        self.assertIn("error", json.loads(p.stdout))
        self.assertNotEqual(p.returncode, 0)


if __name__ == "__main__":
    unittest.main()
