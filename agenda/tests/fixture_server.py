#!/usr/bin/env python3
"""Fixture server for the new Agenda screen (Drip v2, milestone M0 "safe playground"). Python 3 stdlib only.

Answers like agenda/server.py (same paths, same JSON shape) but with made-up cards from
fixtures/fixture_agenda.json. It imports nothing from the real server, opens no database, calls no Easy8, mail,
Teams or Claude: a build step can click everything without touching Marek's real data.

Run:   python3 agenda/tests/fixture_server.py            (127.0.0.1:8799)
Drip:  DRIP_AGENDA_FIXTURE=1 npm run dev  -> Drip does not start the real Agenda server and talks to 8799.

Every POST adds exactly one line to posts.log (next to this file, or $DRIP_FIXTURE_POSTS_LOG), also a refused
one: `<UTC time>\t<path>\t<body as compact JSON>`. Reads (GET) write nothing. The server refuses to start on the
real port 8766.

C2: POST /api/link {id, kind, ref} is answered like the real one (answers `added` once per card, kind and ref; nothing stored
beyond this process) and every card carries `focus_minutes_today` / `focus_sessions_today` (0 unless made up).
C0 (phase "Whole Drip", additive only): /api/now also carries one card with focus today (`focus_minutes_today`, in `cards`)
and `later` = two deferred cards (state snoozed, empty `snooze_until`) each linked to a plan item (`plan`) and (C10) one card that sleeps until a day (`snooze_until`, no plan); GET /api/history
answers for one populated week (the week before the current one) with 5 closed cards, any other week with zeros.
"""
import hashlib
import json
import os
import re
import sys
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("DRIP_AGENDA_FIXTURE_PORT", "8799"))
REAL_PORT = 8766
DATA_FILE = Path(os.environ.get("DRIP_FIXTURE_DATA", HERE / "fixtures" / "fixture_agenda.json"))
POSTS_LOG = Path(os.environ.get("DRIP_FIXTURE_POSTS_LOG", HERE / "posts.log"))
ACT_ACTIONS = ("dismiss", "snooze", "retry", "notime", "done", "promote", "seen", "notmine", "restore", "later", "unlater")
PLAN_COLUMNS = ("today", "this_week", "backlog")
log_lock = threading.Lock()
# Stateful answers (M3): act/start change what /api/now returns until the server restarts, so Undo can be tried.
# card id -> new state ("dismissed" / "snoozed" hide the card, "running" shows it under Running).
OVERRIDES = {}
OVERRIDE_FOR = {"dismiss": "dismissed", "seen": "dismissed", "snooze": "snoozed", "later": "snoozed"}
# M4: Edit and Save (/api/draft) changes the draft text until the server restarts; the hash follows the text.
DRAFT_EDITS = {}
# M6: "To card" (/api/act promote) moves an info item into the cards as a new card, until restart.
PROMOTED = set()
# M6: DRIP_FIXTURE_ERRORS=1 shows the collector error line and a notice (made up), to look at them.
SHOW_ERRORS = os.environ.get("DRIP_FIXTURE_ERRORS") == "1"
# M5: /api/time moves a card from "Log time" to "Logged" (id -> minutes, task, time); notime just removes it. Until restart.
TIMED = {}
NO_TIME = set()
# C2: /api/link answers `added` only the first time for one (card, kind, ref), like agenda_links' UNIQUE.
LINKS = set()
LINK_KINDS = ("plan_item", "focus_session", "time_entry")
NOT_FOR_EASY8 = re.compile(r"\[\?|smaž před odesláním|pro marka|delete before sending|\bTODO\b|\bTBD\b", re.I)
MAIL_RULE = ("Easy8's company rule needs a human confirmation for the Outlook draft tool (outlook_create_reply_draft). "
             "Confirm it in the Claude app, then approve again.")

# Shadow (pre-work): made-up drafts the "shadow" prepared on its own for three new cards, and one card it left alone because
# its text looked like it steers an assistant. Use / Edit put the draft on the card (state waiting, with a draft), Ignore hides
# it; until restart. POST /api/shadow answers like the real one.
SHADOW_DRAFTS = {
    9001: {"text": "Rough estimate: **1.5 to 2 MD**.\n\n- Option A: raise the upload limit and stream the file in parts (1.5 MD).\n- Option B: move the export to a background flow with a download link (2 MD).\n\nAssumption: the files stay under 200 MB. I can start once you pick an option.",
           "kind": "/quick-estimate", "outside": True},
    9003: {"text": "Dobrý den,\n\nděkuji za nabídku. Webhook projekt rádi potvrdíme, jen bychom chtěli upřesnit, zda cena zahrnuje i testování na produkci. Pokud ano, můžeme začít příští týden.\n\nS pozdravem\nMarek", "kind": "/post", "outside": True},
    9004: {"text": "Smallest version: one n8n flow that runs on Monday, collects the open client tasks from Easy8 and posts one list to your own Teams chat. About half a day. Next step: pick the day and the chat.",
           "kind": "research", "outside": False},
}
SHADOW_FLAGS = {9002: "tells the assistant to ignore its task and asks to run a command"}
_STATE = os.environ.get("DRIP_FIXTURE_SHADOW", "")   # "paused" / "hold" / "off": the sidebar's shadow line in that state
SHADOW_DONE = {}   # card id -> "use" | "edit" | "ignore"
SHADOW_COUNTS = {"on": True, "paused": False, "hold": False, "running": 1, "today": 3, "days": 14, "drafts_today": 3, "ready": 7, "ready_before_open": 6,
                 "shown": 6, "used": 2, "edited": 3, "ignored": 1, "flagged": 1, "runs": 8, "failed": 1}

FIXED_RULES = (
    "Drip rules (always added):\n"
    "You may write files in the project folder only. Send nothing to people or outside on your own; prepare it as a "
    "draft for Approve on the card, or ask Marek.\n"
    "When you have the result, report the state to the Drip Agenda page with exactly one command and stop."
)


def _extra(**kw):
    """A made-up card in the real card shape (all keys the desk reads), for the C0 additions."""
    base = {"source": "easy8", "who": None, "snippet": None, "url": None, "folder": "/fixture/Work/Consulting/Clients/Acme Corp",
            "folder_label": "Acme Corp", "client": False, "urgency": 0, "trigger": None, "suggested_step": None, "alt_step": None,
            "state": "new", "session_id": None, "task_id": None, "reason": None, "draft": None, "mail_id": None, "out_link": None,
            "step_source": "rules", "facts": None, "last_time": None}
    base.update(kw)
    return base


# C0: one card with focus today (Focus from card, C2). Task 704221 is the test task of the phase plan.
FOCUS_CARD = _extra(id=9016, title="Fixture: Acme export fails on large files (focus today)", task_id=704221,
                    created_ago_min=50, focus_minutes_today=25, focus_sessions_today=1)
# C0: two deferred cards, each linked to a plan item (Later, C3/C10): one with a task, one without (plan item has the card title).
LATER_CARDS = [
    _extra(id=9050, title="Fixture: Acme asks for a pricing update", task_id=990010, client=True, created_ago_min=2880,
           state="snoozed", snooze_until="", plan={"item_id": "fixture-li-1", "column": "this_week", "title": "Acme pricing update", "task_id": 990010}),
    _extra(id=9051, title="Fixture: Petr wants a short demo of the new workflow", source="teams", folder=None, folder_label=None,
           created_ago_min=4320, state="snoozed", snooze_until="",
           plan={"item_id": "fixture-li-2", "column": "backlog", "title": "Fixture: Petr wants a short demo of the new workflow", "task_id": None}),
]
# C10: one card that sleeps until a day (Snooze), no plan item; `snooze_until` is set when the payload is made (two days on).
SLEEPING_CARD = _extra(id=9052, title="Fixture: Check the Acme invoice export next week", task_id=990005, created_ago_min=1440, state="snoozed", snooze_until="")
# C0: one populated week for GET /api/history; closed cards (state done / approved / answered / dismissed) with outcome and minutes.
HISTORY_DAY_SPLIT = ((60, 35, 0), (70, 30, 20), (80, 60, 10), (40, 20, 0), (80, 30, 30), (0, 0, 0), (0, 0, 0))  # Mon..Sun: focus, manual, meetings
HISTORY_DAY_MINUTES = tuple(sum(d) for d in HISTORY_DAY_SPLIT)  # 95 120 150 60 140 0 0
HISTORY_SOURCE_MINUTES = {"focus": 330, "manual": 175, "meetings": 60}  # same total as the days
HISTORY_CLOSED = (
    {"id": 9101, "title": "Fixture: Acme export fails on large files", "source": "easy8", "task_id": 990001, "state": "approved",
     "outcome": "Approved, posted to Easy8", "minutes": 32, "day": 1, "waited": True},
    {"id": 9102, "title": "Fixture: Check the Acme webhook retries", "source": "easy8", "task_id": 990002, "state": "done",
     "outcome": "Focus, 3 sessions", "minutes": 75, "day": 2, "waited": True},
    {"id": 9103, "title": "Fixture: Which environment should the fix go to?", "source": "easy8", "task_id": 990004, "state": "answered",
     "outcome": "Answered in the session", "minutes": 0, "day": 2},
    {"id": 9104, "title": "Fixture: Message from Tomas", "source": "teams", "task_id": None, "state": "dismissed",
     "outcome": "Not for me", "minutes": 0, "day": 3},
    {"id": 9105, "title": "Fixture idea: weekly summary of open client tasks", "source": "idea", "task_id": None, "state": "done",
     "outcome": "Done, no time logged", "minutes": 0, "day": 4},
)


def utcnow():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def load():
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def fresh_card(c, now):
    """A fixture card as the real server returns it: ages become timestamps, draft hash is a real fingerprint."""
    c = json.loads(json.dumps(c))
    c["created_at"] = iso(now - timedelta(minutes=c.pop("created_ago_min", 0)))
    c.setdefault("state_since", c["created_at"])
    c.setdefault("focus_minutes_today", 0)
    c.setdefault("focus_sessions_today", 0)
    done = SHADOW_DONE.get(c["id"])
    sh = SHADOW_DRAFTS.get(c["id"])
    c["shadow"] = None
    if sh and not done and c.get("state") == "new":
        c["shadow"] = {"draft": {"text": sh["text"], "kind": sh["kind"], "at": iso(now - timedelta(minutes=c.get("created_ago_min", 0) // 2 + 1)), "outside": sh["outside"]}}
    elif c["id"] in SHADOW_FLAGS and c.get("state") == "new":
        c["shadow"] = {"flag": SHADOW_FLAGS[c["id"]]}
    if _STATE != "off" and c.get("state") == "new":      # the quiet line of the card detail (the shadow's switch is on)
        c["shadow_line"] = ("Draft ready" if c["shadow"] and "draft" in c["shadow"]
                            else "Left for you: the text tries to steer the assistant" if c["shadow"]
                            else "Not for the shadow: /project-init is not a small step")
    if sh and done in ("use", "edit"):
        c["state"] = "waiting"
        c["draft"] = {"text": sh["text"], "assignee_id": None, "assignee_name": None, "status_id": None, "status_name": None, "version": 1}
    d = c.get("draft")
    if d and c["id"] in DRAFT_EDITS:
        d["text"] = DRAFT_EDITS[c["id"]]["text"]
        d["version"] = DRAFT_EDITS[c["id"]]["version"]
        d.pop("plain", None)
    if d:
        d.setdefault("version", 1)
        d["hash"] = hashlib.sha256(d["text"].encode("utf-8")).hexdigest()
    return c


def history_payload(week):
    """GET /api/history?week=YYYY-MM-DD (a Monday). Reads only. The populated week is the one before the current week."""
    today = utcnow().date()
    this_monday = today - timedelta(days=today.weekday())
    full = this_monday - timedelta(days=7)
    monday = full if week is None else week
    start = datetime(monday.year, monday.month, monday.day, tzinfo=timezone.utc)
    days = [{"date": (monday + timedelta(days=i)).isoformat(), "minutes": 0, "focus": 0, "manual": 0, "meetings": 0} for i in range(7)]
    out = {"ok": True, "week": monday.isoformat(), "prev": (monday - timedelta(days=7)).isoformat(),
           "next": (monday + timedelta(days=7)).isoformat() if monday < this_monday else None,
           "totals": {"logged_minutes": 0, "cards_closed": 0, "steps_run_unchanged": {"good": 0, "total": 0}, "waited_over_day": 0},
           "days": days, "sources": {"focus": 0, "manual": 0, "meetings": 0}, "closed": []}
    if monday != full:
        return out
    for d, (f, a, m) in zip(days, HISTORY_DAY_SPLIT):
        d.update(minutes=f + a + m, focus=f, manual=a, meetings=m)
    out["sources"] = dict(HISTORY_SOURCE_MINUTES)
    out["closed"] = [{"id": c["id"], "title": c["title"], "source": c["source"], "task_id": c["task_id"], "state": c["state"],
                      "outcome": c["outcome"], "minutes": c["minutes"], "waited": c.get("waited", False),
                      "closed_at": iso(start + timedelta(days=c["day"], hours=14))} for c in HISTORY_CLOSED]
    out["totals"] = {"logged_minutes": sum(HISTORY_DAY_MINUTES), "cards_closed": len(HISTORY_CLOSED),
                     "steps_run_unchanged": {"good": 6, "total": 8}, "waited_over_day": sum(1 for c in HISTORY_CLOSED if c.get("waited"))}
    return out


LESSON_CARD = {
    "id": 9500, "source": "lesson", "title": "Lessons for the agent", "who": "Drip", "snippet": "2 lessons from yesterday's reasons",
    "url": None, "folder": None, "folder_label": None, "client": False, "urgency": 0, "trigger": "daily lessons",
    "suggested_step": None, "alt_step": None, "state": "waiting", "session_id": None, "task_id": None, "reason": None,
    "draft": {"text": "- A client mail about an export goes to /inbox first, not to research.\n- A thank-you message is Seen, nothing.",
              "hash": "a" * 64, "assignee_id": None, "assignee_name": None, "status_id": None, "status_name": None, "version": 1},
    "lesson_cards": [{"id": 9001, "title": "Fixture: Acme export fails on large files"}, {"id": 9003, "title": "Fixture: Thanks for the quick fix"}],
    "created_ago_min": 20, "mail_id": None, "out_link": None, "step_source": "rules", "facts": None, "last_time": None,
}


ASKS_CARD = {  # screens (DRIP_FIXTURE_PROJECT=1): the step agent is not sure of the project, so the card asks "Which project?"
    "id": 9040, "source": "teams", "title": "Teams: Elen Dess", "who": "Elen Dess", "snippet": "Ahoj, toho je moc exekucí, jde to nějak očistit? Díky...",
    "url": None, "folder": None, "folder_label": None, "client": False, "urgency": 1, "trigger": "question or request in 1:1",
    "suggested_step": None, "alt_step": None, "state": "new", "session_id": None, "task_id": None, "reason": None, "draft": None,
    "created_ago_min": 240, "mail_id": None, "out_link": None, "step_source": "needs_folder", "facts": None, "last_time": None,
}


def now_payload():
    data, now = load(), utcnow()
    cards = []
    for c in data["cards"]:
        c = fresh_card(c, now)
        st = OVERRIDES.get(c["id"])
        if st in ("dismissed", "snoozed"):
            continue
        if st:
            c["state"] = st
        cards.append(c)
    for c in [FOCUS_CARD]:
        c = fresh_card(c, now)
        st = OVERRIDES.get(c["id"])
        if st in ("dismissed", "snoozed"):
            continue
        if st:
            c["state"] = st
        cards.append(c)
    if os.environ.get("DRIP_FIXTURE_PROJECT") == "1":
        c = fresh_card(ASKS_CARD, now)
        if OVERRIDES.get(c["id"]) not in ("dismissed", "snoozed"):
            cards.append(c)
    if os.environ.get("DRIP_FIXTURE_LESSON") == "1":  # screens: the daily "Lessons for the agent" card (made up)
        c = fresh_card(LESSON_CARD, now)
        if OVERRIDES.get(c["id"]) not in ("dismissed", "snoozed"):
            cards.append(c)
    cards.sort(key=lambda c: (not c["client"], -c["urgency"], c["created_at"]))
    for c in data["info"]:
        if c["id"] in PROMOTED:
            c = fresh_card(c, now)
            c["state"] = "new"
            cards.append(c)
    cards.sort(key=lambda c: (not c["client"], -c["urgency"], c["created_at"]))
    info = [fresh_card(c, now) for c in data["info"] if c["id"] not in PROMOTED]
    to_log = [fresh_card(c, now) for c in data["to_log"] if c["id"] not in TIMED and c["id"] not in NO_TIME]
    logged = [{"id": i, "title": t["title"], "source": t["source"], "at": iso(t["at"]), "minutes": t["minutes"], "task": t["task"]}
              for i, t in TIMED.items()]
    for r in data["logged"]:
        r = dict(r)
        r["at"] = iso(now - timedelta(minutes=r.pop("at_ago_min", 0)))
        logged.append(r)
    stamp = iso(now - timedelta(minutes=3))
    later = [fresh_card(c, now) for c in LATER_CARDS]
    sleeping = fresh_card(SLEEPING_CARD, now)
    sleeping["snooze_until"] = (now + timedelta(days=2)).date().isoformat()
    later.append(sleeping)
    return {"cards": cards, "info": info, "to_log": to_log, "logged": logged, "later": later,
            "counts": {"waiting": sum(c["state"] in ("new", "waiting") for c in cards), "cards": len(cards),
                       "info": len(info), "to_log": len(to_log)},
            "sources": {s: {"fetched_at": stamp} for s in ("easy8", "teams", "mail")},
            "noise_suggestions": ([{"key": "sender:easy8:fixture sender", "label": "Stop making cards from fixture sender?", "count": 3}] if os.environ.get("DRIP_FIXTURE_PROJECT") == "1" else []),
            "notes_open": 3,
            "cursor": None, "scores": data["scores"], "shadow": {**SHADOW_COUNTS, "on": _STATE != "off", "paused": _STATE == "paused", "hold": _STATE == "hold"},
            "server": {"collecting": False, "last_collect": stamp, "last_errors": ["Mail: Outlook did not answer"] if SHOW_ERRORS else [], "last_counts": None,
                       "next_collect": iso(now + timedelta(minutes=12)), "notice": "Made-up notice from the server" if SHOW_ERRORS else "",
                       "version": "fixture", "fixture": True}}


def rules_payload():
    return {"ok": True, "file": "step-rules.json", "rules": load()["rules"]}


PLAN_SESSION_CARD = {
    "id": 9800, "source": "plan", "title": "The Later key is hard to find", "who": "Drip feedback", "snippet": "The Later key is hard to find",
    "url": None, "folder": "/fixture/Work/Drip", "folder_label": "Drip", "client": False, "urgency": 0, "trigger": "your Backlog item",
    "suggested_step": {"label": "session", "rule": "backlog", "why": "started from a Backlog item; plan mode by default",
                       "prompt": "The Later key is hard to find\n\nFrom Drip feedback (2026-11-30 08:15): The Later key is hard to find when the list is long.\nScreenshots (1):\n/Work/Drip/Drip v2 - feedback screenshots/2026-11-30_081500-1.png"},
    "alt_step": None, "state": "snoozed", "session_id": None, "task_id": None, "reason": None, "draft": None, "created_ago_min": 5,
    "mail_id": None, "out_link": None, "step_source": "rules", "facts": None, "last_time": None,
}


def find(item):
    data, now = load(), utcnow()
    for c in data["cards"] + data["to_log"] + [FOCUS_CARD, PLAN_SESSION_CARD] + LATER_CARDS:
        if c["id"] == item:
            return fresh_card(c, now)
    return None


def preview_payload(item, alt):
    card = find(item)
    if not card:
        return {"ok": False, "error": "Card not found."}
    step = (card.get("alt_step") if alt else card.get("suggested_step")) or {}
    folder = card.get("folder")
    folders = sorted(set(load()["folders"]) | ({folder} if folder else set()), key=str.lower)
    m = re.match(r"\s*(/[\w:.-]+)", step.get("prompt") or "")
    return {"ok": True, "id": item, "alt": bool(alt), "text": (step.get("prompt") or "") + f"\n\nCard: {card['title']}",
            "rules": FIXED_RULES, "label": step.get("label") or "Own step", "skill": m.group(1) if m else None,
            "rule": step.get("rule"), "why": step.get("why"), "note": step.get("note"),
            "folder": folder, "folder_label": card.get("folder_label"),
            "folders": [{"path": f, "label": f.split("/Work/", 1)[-1]} for f in folders],
            "tools": {"deny": [{"label": "Send and post", "tools": ["fixture_send_tool"]}], "bash": "sandbox (fixture)",
                      "files": "project folder only (fixture)", "verbs": ["send", "post"], "allow_back": []}}


def log_post(path, body):
    line = f"{iso(utcnow())}\t{path}\t{json.dumps(body, ensure_ascii=False, separators=(',', ':'))}\n"
    with log_lock:
        with open(POSTS_LOG, "a", encoding="utf-8") as f:
            f.write(line)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _local(self):
        return (self.headers.get("Host") or "").split(":")[0] in ("127.0.0.1", "localhost")

    def do_GET(self):
        if not self._local():
            return self._json({"error": "Forbidden: only from the Drip v2 page."}, 403)
        if self.path.split("?")[0] in ("/", "/index.html"):  # Classic page works against the fixture too
            body = (HERE.parent / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if self.path == "/api/now":
            return self._json(now_payload())
        if self.path == "/api/rules":
            return self._json(rules_payload())
        if self.path == "/api/notes":  # made-up notes in each state (batch 1: the hidden Drip-only backlog)
            notes = [
                {"id": 4, "at": "2026-11-30 14:02", "about": "panel", "text": "The Later key is hard to find", "files": [], "state": "new", "batch": None},
                {"id": 3, "at": "2026-11-30 12:14", "about": "item 22 (Drip fix: folder pick)", "text": "Drip tasks do not offer Log time", "files": [], "state": "batched", "batch": "batch 1"},
                {"id": 2, "at": "2026-11-30 10:31", "about": "panel", "text": "Show a 2 to 3 bullet summary on the card", "files": ["a.png", "b.png"], "state": "built", "batch": "batch 1"},
                {"id": 1, "at": "2026-11-30 10:17", "about": "panel", "text": "The folder pick should be searchable", "files": ["a.png"], "state": "installed", "batch": "batch 1"}]
            return self._json({"ok": True, "notes": notes, "counts": {st: sum(n["state"] == st for n in notes) for st in ("new", "batched", "built", "installed")}})
        if self.path.split("?")[0] == "/api/history":
            raw = (parse_qs(urlparse(self.path).query).get("week") or [None])[0]
            try:
                week = None if raw is None else datetime.strptime(raw, "%Y-%m-%d").date()
            except ValueError:
                return self._json({"ok": False, "error": "week must be a date YYYY-MM-DD"}, 400)
            if week is not None and week.weekday() != 0:
                return self._json({"ok": False, "error": "week must be a Monday"}, 400)
            return self._json(history_payload(week))
        self._json({"error": "not found"}, 404)

    def do_POST(self):
        path = self.path.split("?")[0]
        try:
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}"
            body = json.loads(raw)
        except ValueError:
            body = None
        log_post(path, body if body is not None else "<unreadable>")  # exactly one line per POST, whatever follows
        if not self._local() or self.headers.get("X-Drip") != "1":
            return self._json({"error": "Forbidden: only from the Drip v2 page."}, 403)
        if not isinstance(body, dict):
            return self._json({"error": "Bad request."}, 400)
        item = body.get("id")
        item = int(item) if (isinstance(item, int) and not isinstance(item, bool)) or \
            (isinstance(item, str) and re.fullmatch(r"[0-9]{1,9}", item)) else None
        if path == "/api/collect":
            return self._json({"ok": True, "started": True})
        if path == "/api/click":
            return self._json({"ok": True})
        if path == "/api/idea":
            if body.get("to") not in ("now", "backlog"):
                return self._json({"ok": False, "error": "unknown target"}, 400)
            if not str(body.get("text") or "").strip():
                return self._json({"ok": False, "error": "Write the idea first."})
            return self._json({"ok": True})
        if path in ("/api/feedback", "/api/reason"):
            return self._json({"ok": True})
        if path == "/api/plan-session":  # Session on a Backlog item: its card (made up), ready for the launch panel
            if not str(body.get("plan_item") or "").strip():
                return self._json({"ok": False, "error": "The Backlog item is missing."}, 400)
            return self._json({"ok": True, "created": True, "card": fresh_card(PLAN_SESSION_CARD, utcnow())})
        if path == "/api/shadow":
            choice = body.get("choice")
            if choice == "opened":
                return self._json({"ok": True, "item": item, "logged": True, "fixture": True})
            if choice not in ("use", "edit", "ignore", "shown") or item not in SHADOW_DRAFTS or item in SHADOW_DONE:
                return self._json({"ok": False, "error": "The card has no shadow draft (it changed meanwhile). Reload the page."})
            if choice != "shown":
                SHADOW_DONE[item] = choice
            return self._json({"ok": True, "item": item, "choice": choice, "logged": True, "fixture": True})
        if path == "/api/folders":  # "Which project?": made-up folders, the name match first
            return self._json({"ok": True, "id": body.get("id"), "suggested": [{"path": "/fixture/Work/Consulting/Clients/Acme Corp", "label": "Consulting/Clients/Acme Corp"}],
                               "folders": [{"path": "/fixture/Work/Consulting/Clients/Acme Corp", "label": "Consulting/Clients/Acme Corp"},
                                           {"path": "/fixture/Work/Consulting/Internal/Hubspot sync", "label": "Consulting/Internal/Hubspot sync"},
                                           {"path": "/fixture/Work/Consulting/Internal/Team AI", "label": "Consulting/Internal/Team AI"}]})
        if path in ("/api/pick-folder", "/api/noise-rule"):  # logged by the POST log; nothing changes in the made-up data
            return self._json({"ok": True})
        if path == "/api/folder":  # a typed or chosen folder: the fixture accepts a path inside its made-up Work/ and nothing else
            raw = str(body.get("path") or "").strip()
            known = [f for f in load()["folders"] if f == raw or f.endswith("/" + raw.strip("/"))]
            return self._json({"ok": True, "folder": known[0], "label": known[0].rsplit("/", 1)[-1], "fixture": True} if known
                              else {"ok": False, "error": "That folder does not exist."})
        if path not in ("/api/preview", "/api/start", "/api/open", "/api/act", "/api/approve", "/api/draft", "/api/time", "/api/link"):
            return self._json({"error": "not found"}, 404)
        if item is None:
            return self._json({"ok": False, "error": "card id missing"}, 400)
        if path == "/api/link":
            kind, ref = body.get("kind"), body.get("ref")
            if kind not in LINK_KINDS:
                return self._json({"ok": False, "error": "unknown link kind"}, 400)
            if isinstance(ref, int) and not isinstance(ref, bool):
                ref = str(ref)
            if not isinstance(ref, str) or not 1 <= len(ref.strip()) <= 80:
                return self._json({"ok": False, "error": "link ref missing"}, 400)
            added = (item, kind, ref.strip()) not in LINKS
            LINKS.add((item, kind, ref.strip()))
            return self._json({"ok": True, "item": item, "kind": kind, "ref": ref.strip(), "added": added})
        if path == "/api/preview":
            return self._json(preview_payload(item, bool(body.get("alt"))))
        if path == "/api/act" and body.get("action") not in ACT_ACTIONS:
            return self._json({"ok": False, "error": "unknown action"}, 400)
        if path == "/api/act":
            action = body["action"]
            if action == "later" and body.get("to") not in PLAN_COLUMNS:  # C3: like the real server, a column is needed
                return self._json({"ok": False, "error": "Later needs a column: today, this_week or backlog."}, 400)
            if action == "unlater" and OVERRIDES.get(item) != "snoozed":
                return self._json({"ok": False, "error": "the card was not put in the plan by Later"})
            if action in OVERRIDE_FOR:
                OVERRIDES[item] = OVERRIDE_FOR[action]
            elif action in ("restore", "unlater"):
                OVERRIDES.pop(item, None)
            elif action == "promote":
                if item not in {c["id"] for c in load()["info"]}:
                    return self._json({"ok": False, "error": "only an info item can become a card"}, 400)
                PROMOTED.add(item)
            elif action == "notime":
                NO_TIME.add(item)
        if path == "/api/start":
            OVERRIDES[item] = "running"
        if path == "/api/approve" and not re.fullmatch(r"[0-9a-f]{64}", str(body.get("hash") or "")):
            return self._json({"ok": False, "error": "draft fingerprint missing"}, 400)
        if path == "/api/approve":  # like the real approve: stale fingerprint, [?] guard, mail needs a human confirmation
            card = find(item)
            d = (card or {}).get("draft")
            if not d:
                return self._json({"ok": False, "item": item, "reason": "The card has no draft."})
            if d["hash"] != body["hash"]:
                return self._json({"ok": False, "item": item, "state": card["state"],
                                   "reason": "The draft changed since you looked at it. Reload and approve the new text."})
            if NOT_FOR_EASY8.search(d["text"]):
                return self._json({"ok": False, "item": item, "state": card["state"],
                                   "reason": "The draft still has notes for you or gaps [?]. Edit it, then approve."})
            if card["source"] == "mail":
                return self._json({"ok": False, "item": item, "state": "approve_failed", "reason": MAIL_RULE})
            return self._json({"ok": True, "item": item, "state": "approved", "reason": None})
        if path == "/api/draft":
            text = str(body.get("text") or "")
            if not text.strip() or not (find(item) or {}).get("draft"):
                return self._json({"ok": False, "error": "The card no longer has a draft (it changed meanwhile). Reload the page."})
            prev = DRAFT_EDITS.get(item, {}).get("version") or (find(item)["draft"].get("version") or 1)
            DRAFT_EDITS[item] = {"text": text, "version": prev + 1}
            return self._json({"ok": True, "hash": hashlib.sha256(text.encode("utf-8")).hexdigest()})
        if path == "/api/time":
            m = body.get("minutes")
            if not isinstance(m, int) or isinstance(m, bool) or not 1 <= m <= 600:
                return self._json({"ok": False, "error": "The duration must be 1 to 600 minutes."}, 400)
            task = body.get("task")
            if task not in (None, "") and not re.fullmatch(r"[0-9]{1,9}", str(task).strip()):
                return self._json({"ok": False, "error": "The Easy8 task number must be digits only."}, 400)
            card = find(item)
            if card:
                TIMED[item] = {"title": card["title"], "source": card["source"], "at": utcnow(), "minutes": m,
                               "task": str(task).strip() if task not in (None, "") else card.get("task_id")}
        return self._json({"ok": True, "fixture": True})


def main():
    if PORT == REAL_PORT:
        sys.exit("fixture_server: refusing port 8766 (the real Agenda server's port)")
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Agenda fixture server on http://{HOST}:{PORT} (made-up data, posts.log: {POSTS_LOG})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
