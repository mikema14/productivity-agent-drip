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

HERE = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("DRIP_AGENDA_FIXTURE_PORT", "8799"))
REAL_PORT = 8766
DATA_FILE = Path(os.environ.get("DRIP_FIXTURE_DATA", HERE / "fixtures" / "fixture_agenda.json"))
POSTS_LOG = Path(os.environ.get("DRIP_FIXTURE_POSTS_LOG", HERE / "posts.log"))
ACT_ACTIONS = ("dismiss", "snooze", "retry", "notime", "done", "promote", "seen", "restore")
log_lock = threading.Lock()
# Stateful answers (M3): act/start change what /api/now returns until the server restarts, so Undo can be tried.
# card id -> new state ("dismissed" / "snoozed" hide the card, "running" shows it under Running).
OVERRIDES = {}
OVERRIDE_FOR = {"dismiss": "dismissed", "seen": "dismissed", "snooze": "snoozed"}
# M4: Edit and Save (/api/draft) changes the draft text until the server restarts; the hash follows the text.
DRAFT_EDITS = {}
# M6: "To card" (/api/act promote) moves an info item into the cards as a new card, until restart.
PROMOTED = set()
# M6: DRIP_FIXTURE_ERRORS=1 shows the collector error line and a notice (made up), to look at them.
SHOW_ERRORS = os.environ.get("DRIP_FIXTURE_ERRORS") == "1"
# M5: /api/time moves a card from "Log time" to "Logged" (id -> minutes, task, time); notime just removes it. Until restart.
TIMED = {}
NO_TIME = set()
NOT_FOR_EASY8 = re.compile(r"\[\?|smaž před odesláním|pro marka|delete before sending|\bTODO\b|\bTBD\b", re.I)
MAIL_RULE = ("Easy8's company rule needs a human confirmation for the Outlook draft tool (outlook_create_reply_draft). "
             "Confirm it in the Claude app, then approve again.")

FIXED_RULES = (
    "Drip rules (always added):\n"
    "You may write files in the project folder only. Send nothing to people or outside on your own; prepare it as a "
    "draft for Approve on the card, or ask Marek.\n"
    "When you have the result, report the state to the Drip Agenda page with exactly one command and stop."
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
    d = c.get("draft")
    if d and c["id"] in DRAFT_EDITS:
        d["text"] = DRAFT_EDITS[c["id"]]["text"]
        d["version"] = DRAFT_EDITS[c["id"]]["version"]
        d.pop("plain", None)
    if d:
        d.setdefault("version", 1)
        d["hash"] = hashlib.sha256(d["text"].encode("utf-8")).hexdigest()
    return c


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
    return {"cards": cards, "info": info, "to_log": to_log, "logged": logged,
            "counts": {"waiting": sum(c["state"] in ("new", "waiting") for c in cards), "cards": len(cards),
                       "info": len(info), "to_log": len(to_log)},
            "sources": {s: {"fetched_at": stamp} for s in ("easy8", "teams", "mail")},
            "cursor": None, "scores": data["scores"],
            "server": {"collecting": False, "last_collect": stamp, "last_errors": ["Mail: Outlook did not answer"] if SHOW_ERRORS else [], "last_counts": None,
                       "next_collect": iso(now + timedelta(minutes=12)), "notice": "Made-up notice from the server" if SHOW_ERRORS else "",
                       "version": "fixture", "fixture": True}}


def rules_payload():
    return {"ok": True, "file": "step-rules.json", "rules": load()["rules"]}


def find(item):
    data, now = load(), utcnow()
    for c in data["cards"] + data["to_log"]:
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
            "folders": [{"path": f, "label": f.rsplit("/", 1)[-1]} for f in folders],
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
        if path == "/api/feedback":
            return self._json({"ok": True})
        if path not in ("/api/preview", "/api/start", "/api/open", "/api/act", "/api/approve", "/api/draft", "/api/time"):
            return self._json({"error": "not found"}, 404)
        if item is None:
            return self._json({"ok": False, "error": "card id missing"}, 400)
        if path == "/api/preview":
            return self._json(preview_payload(item, bool(body.get("alt"))))
        if path == "/api/act" and body.get("action") not in ACT_ACTIONS:
            return self._json({"ok": False, "error": "unknown action"}, 400)
        if path == "/api/act":
            action = body["action"]
            if action in OVERRIDE_FOR:
                OVERRIDES[item] = OVERRIDE_FOR[action]
            elif action == "restore":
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
