#!/usr/bin/env python3
"""Drip Agenda (Drip v2, R38): data and logic for the Agenda page. The page only draws and calls this CLI.
Copied from drip-v2-web/drip_v2.py (MVP v2); tables renamed agenda_* so the parked micro MVP's drip_v2_* stay apart.

Every command takes --db (default: env DRIP_V2_DB, else Drip's real DB) and prints exactly one JSON object.
Errors print {"ok": false, "error": "..."} and exit non-zero.

  init                                   create agenda_items / agenda_events / agenda_meta / agenda_links if missing
  ingest [--dry-run] < payload.json      filter Easy8 + Teams, create or update items
  now                                    cards, info rows, counts, source freshness
  act --item ID --action dismiss|snooze|start|running|done|notime|promote|stuck|retry|waiting|seen|notmine|feedback
      [--session-id S] [--text T] [--check]   (--check: only say whether it is allowed now)        (feedback without --item = panel-level note)
  link --item ID --kind plan_item|focus_session|time_entry --ref R [--detail JSON]   one row in agenda_links, never twice
  notes                                  the feedback notes with their state (new, batched, built, installed)
  note-state --id N --state new|batched|built|installed [--batch NAME]   move a note along
  finish --item ID [--minutes M] [--comment C] [--by session|drip]   close the card; with minutes one Review row on its task, never two
  act --action later --to today|this_week|backlog [--list-id L]   Whole Drip C3: the card becomes a plan item (via drip_plan.py)
  act --action unlater                   Undo of the latest Later: the card is back, the item it made is removed / moved back
  draft --item ID --text-file F [--assignee-id N --assignee-name S] [--status-id N --status-name S]
  approve --item ID --draft-hash H       post the draft to Easy8 exactly once (marker + read-back)
  time --item ID --minutes N --comment T [--task ID] [--billable 0|1]   via drip-plan/drip_log.py apply
  suggest --item ID < answer.json        R53: the step agent's answer (server only); logged, shown while pending
  lock --owner X [--release]             collector lock, stale after 20 min

Only the four agenda_* tables are written. Existing Drip tables are read only; time goes in only
through drip_log.py. Nothing is ever posted to Easy8 except by `approve`.
"""
import argparse
import hashlib
import html
import json
import os
import re
import sqlite3
import subprocess
import sys
import unicodedata
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import shadow as sh  # the pure part of the shadow (pre-work): allow-list, governor, scanner

HERE = Path(__file__).resolve().parent
DB_PATH = Path.home() / "Library/Application Support/drip/productivity.db"
WORK_ROOT = Path("/Users/marekmikesz/Documents/Claude workplace/Work")
# Drip's Agenda: data (config, server key, items-db pin) lives in Drip's userData, outside the app bundle. The
# defaults matter: a background session runs this script without the server's environment.
DATA = Path(os.environ.get("DRIP_AGENDA_DATA") or Path.home() / "Library/Application Support/drip/agenda")
# Drafts sit under Work/ because a session may only be given (--add-dir) a folder Marek trusts.
DRAFTS = Path(os.environ.get("DRIP_AGENDA_DRAFTS") or WORK_ROOT / "Drip/productivity-agent-drip/agenda/data/drafts")
FEEDBACK_FILE = WORK_ROOT / "Drip/Drip v2 - zpětná vazba.md"
SHOTS_DIR = WORK_ROOT / "Drip/Drip v2 - feedback screenshots"
DRIP_LOG = Path(os.environ.get("DRIP_V2_DRIP_LOG") or WORK_ROOT / "Drip/productivity-agent-drip/drip-plan/drip_log.py")
# Whole Drip C3: Later writes to Drip's plan only through drip_plan.py (like the idea of R57); Drip.app ships only agenda/
DRIP_PLAN = WORK_ROOT / "Drip/productivity-agent-drip/drip-plan/drip_plan.py"
PLAN_COLUMNS = ("today", "this_week", "backlog")
EASY8_URL = "https://es.easy8.com/issues/"
# The step rules (R49: names and commands from Marek's Process Map, English prompts R50), versioned in the repo.
# Drip packages only *.py from agenda/, so the installed app reads the repo copy. One file, swappable.
STEP_RULES = HERE / "step-rules.json" if (HERE / "step-rules.json").exists() \
    else WORK_ROOT / "Drip/productivity-agent-drip/agenda/step-rules.json"

MAREK_ID = 28668
# A fake test task Marek creates for himself (28 Nov, Marek: test only on fake tasks, then delete them) has
# Marek as its author, so the filter would drop it. Only a subject starting with this text counts as a new task
# for him from someone else; nothing real starts with it.
TEST_TASK_PREFIX = "TEST Drip Agenda – smazat:"
# Made-up test tasks run in their own test project (R54), never in a real client's folder; relative to Work/.
TEST_FOLDER = "Drip/Drip Agenda test"
MAREK_NAME = "Marek Mikesz"
MAREK_LOGIN = "marek.mikesz"
LOCK_STALE_MIN = 20
APPROVE_STALE_MIN = 2
FOLDER_CACHE_MIN = 60

OPEN_STATES = ("new", "info", "running", "waiting", "snoozed", "approve_failed", "stuck")
CARD_STATES = ("new", "running", "waiting", "approving", "approve_failed", "stuck")
WAITING_STATES = ("new", "waiting")  # the header count: cards that wait on Marek
TIME_STATES = ("approved", "answered", "done")  # finished cards that still ask "how long did it take?"
ALL_STATES = ("new", "info", "running", "waiting", "approving", "approved", "approve_failed",
              "answered", "dismissed", "snoozed", "done", "stuck")

SCHEMA = {
    "agenda_items": """CREATE TABLE agenda_items (
        id INTEGER PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL,
        thread_key TEXT,
        state TEXT NOT NULL,
        title TEXT, who TEXT, snippet TEXT, url TEXT,
        issue_id INTEGER, parent_id INTEGER, project_id INTEGER, chat_id TEXT,
        folder TEXT, client INTEGER NOT NULL DEFAULT 0, urgency INTEGER NOT NULL DEFAULT 0,
        trigger TEXT, suggested_step TEXT, alt_step TEXT,
        session_id TEXT, draft_text TEXT, draft_hash TEXT,
        draft_assignee_id INTEGER, draft_assignee_name TEXT, draft_status_id INTEGER, draft_status_name TEXT,
        approve_marker TEXT, reason TEXT, snooze_until TEXT,
        merged_keys TEXT NOT NULL DEFAULT '[]',
        event_at TEXT, last_event_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""",
    "agenda_events": """CREATE TABLE agenda_events (
        id INTEGER PRIMARY KEY,
        item_id INTEGER,
        kind TEXT NOT NULL DEFAULT 'state',
        from_state TEXT, to_state TEXT,
        at TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '{}')""",
    "agenda_meta": """CREATE TABLE agenda_meta (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL)""",
    # Whole Drip C2: what a card is joined to (a focus session now, a plan item and a time entry later). Additive.
    "agenda_links": """CREATE TABLE agenda_links (
        id INTEGER PRIMARY KEY,
        item_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '{}',
        at TEXT NOT NULL,
        UNIQUE(item_id, kind, ref))""",
    # Batch 1 (30 Nov): Marek's feedback notes about Drip, one row each, with where they stand. They are no longer cards;
    # the sidebar's Feedback button opens the list. Additive.
    "agenda_notes": """CREATE TABLE agenda_notes (
        id INTEGER PRIMARY KEY,
        note_key TEXT NOT NULL UNIQUE,
        at TEXT NOT NULL,
        about TEXT NOT NULL DEFAULT 'panel',
        text TEXT NOT NULL,
        files TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'new',
        batch TEXT,
        updated_at TEXT NOT NULL)""",
}
INDEXES = [
    "CREATE INDEX IF NOT EXISTS idx_agenda_items_thread ON agenda_items(thread_key, state)",
    "CREATE INDEX IF NOT EXISTS idx_agenda_events_item ON agenda_events(item_id)",
    "CREATE INDEX IF NOT EXISTS idx_agenda_links_item ON agenda_links(item_id)",
]


class Fail(Exception):
    def __init__(self, msg: str, code: int = 2, **extra):
        super().__init__(msg)
        self.code = code
        self.extra = extra


# ---------- time, config, db ----------

def now_utc() -> datetime:
    fake = os.environ.get("DRIP_V2_NOW")
    if fake:
        return parse_time(fake)
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(text) -> datetime | None:
    """Easy8 MCP '2026-11-27 13:57:59 UTC', CLI '2026-11-23T14:03:26Z', Teams '...000Z'."""
    if not text:
        return None
    t = str(text).strip().replace(" UTC", "Z")
    if " " in t and "T" not in t:
        t = t.replace(" ", "T", 1)
    t = t.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(t)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def local_today() -> date:
    return now_utc().astimezone().date()


def load_config() -> dict:
    path = Path(os.environ.get("DRIP_V2_CONFIG", DATA / "config.json"))
    cfg = {"approve_issue_ids": [], "max_age_days": 3, "info_days": 3, "thread_days": 30,
           "easy8_bot_user_ids": [], "teams_bot_names": ["n8n chatbot", "Workflows"],
           "internal_project_ids": [], "routines": [], "test_task_prefix": TEST_TASK_PREFIX,
           "test_folder": TEST_FOLDER, "closed_status_ids": list(CLOSED_STATUS_IDS)}
    if path.exists():
        cfg.update(json.loads(path.read_text(encoding="utf-8")))
    return cfg


def work_root() -> Path:
    return Path(os.environ.get("DRIP_V2_WORK_ROOT", WORK_ROOT))


def connect(db: Path) -> sqlite3.Connection:
    if not Path(db).exists():
        raise Fail(f"database not found: {db}")
    conn = sqlite3.connect(str(db), timeout=5.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    return conn


def existing_tables(conn) -> set[str]:
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def ensure_schema(conn) -> list[str]:
    have = existing_tables(conn)
    created = []
    for name, ddl in SCHEMA.items():
        if name not in have:
            conn.execute(ddl)
            created.append(name)
    have_cols = {r[1] for r in conn.execute("PRAGMA table_info(agenda_items)")}
    # mail_id, out_link: 28 Nov mail cards (R46); step_source, card_facts: R53 step agent. Additive, agenda_items only.
    for col in ("mail_id", "out_link", "step_source", "card_facts"):
        if col not in have_cols:
            conn.execute(f"ALTER TABLE agenda_items ADD COLUMN {col} TEXT")
    for ddl in INDEXES:
        conn.execute(ddl)
    return created


def meta_get(conn, key, default=None):
    row = conn.execute("SELECT value FROM agenda_meta WHERE key = ?", (key,)).fetchone()
    return json.loads(row["value"]) if row and row["value"] is not None else default


def meta_set(conn, key, value):
    conn.execute("INSERT INTO agenda_meta(key, value, updated_at) VALUES (?, ?, ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                 (key, json.dumps(value, ensure_ascii=False), iso(now_utc())))


def add_event(conn, item_id, from_state, to_state, detail=None, kind="state"):
    conn.execute("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?,?,?,?,?,?)",
                 (item_id, kind, from_state, to_state, iso(now_utc()), json.dumps(detail or {}, ensure_ascii=False)))


def set_state(conn, item, to_state, detail=None, **fields):
    fields["state"] = to_state
    fields["updated_at"] = iso(now_utc())
    cols = ", ".join(f"{k} = ?" for k in fields)
    conn.execute(f"UPDATE agenda_items SET {cols} WHERE id = ?", (*fields.values(), item["id"]))
    add_event(conn, item["id"], item["state"], to_state, detail)


def get_item(conn, item_id) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM agenda_items WHERE id = ?", (item_id,)).fetchone()
    if not row:
        raise Fail(f"no item {item_id}")
    return row


# ---------- text helpers ----------

def strip_html(text: str | None) -> str:
    text = re.sub(r"<!--.*?-->", " ", text or "", flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def snippet(text: str, n: int = 200) -> str:
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


ASK_RE = re.compile(
    r"\?|\bpros[ií]m|\bpls\b|\bplease\b|\bcould you\b|\bcan you\b|\bwould you\b|\bm[ůu][žz]e[šs]\b|"
    r"\bmohl[a]? bys|\bpot[řr]ebuj|\bneed\b|\bdej(te)? v[ěe]d[ěe]t|\blet me know|\bpřevezmi|\bprevezmi|"
    r"\bvezmi\b|\bzkontroluj|\bpod[ií]vej|\bcheck\b|\breview\b|\bodhad|\bestimat", re.I)
URGENT_RE = re.compile(r"\burgent|\basap\b|\bhned\b|\bdnes\b|\btoday\b|\brychl|\bquick|\bdeadline|\bterm[ií]n", re.I)
PROBLEM_RE = re.compile(
    r"needs a look|still open|\bHIGH\b|\bCRITICAL\b|\bFAIL(ED)?\b|\bnot green\b|"
    r"\b[1-9]\d* (new )?(blockers?|problems?|problem\(s\)|findings?|errors?)\b", re.I)
OTHER_MAREKS = ("lochman", "rubik")
MAREK_VOCATIVE = re.compile(r"\bmarku\b|@marek\b|\b(hi|hello|dear|hey|ahoj)\s+marek\b(?!\s+(?:lochman|rubik))|\bmarek\s*[,:]\s*\S|"
                            r"\bmarek\s+(can|could|would|will|please|may|need)\b|\bahoj marku\b", re.I)


QUOTE_START = re.compile(r"-{3,}\s*(original|původní)|\b(from|od|von|sent|odesláno)\s*:\s|\b(cc|kopie)\s*:\s|\bon .{3,80} wrote\s*:", re.I)
CONTACT_RE = re.compile(r"marek\s+mikesz|marek\.mikesz@(easy8\.com|easysoftware\.com)", re.I)


def named_contact(text: str) -> bool:
    """Marek's full name or address in the mail's own text, before any quoted header or earlier message ("obrátit se na mě:
    Marek Mikesz, marek.mikesz@easy8.com"). A quoted "Cc: Marek Mikesz" header does not count."""
    m = QUOTE_START.search(text or "")
    return bool(CONTACT_RE.search((text or "")[: m.start()] if m else text or ""))


def asks(text: str) -> bool:
    return bool(ASK_RE.search(text or ""))


def names_marek(text: str, mentions=()) -> bool:
    """True only for Marek Mikesz, never Marek Lochman / Marek Rubik."""
    for m in mentions or ():
        name = (m if isinstance(m, str) else (m.get("name") or m.get("displayName") or "")).lower()
        if "mikesz" in name:
            return True
    low = (text or "").lower()
    return "mikesz" in low or f"@{MAREK_LOGIN}" in low


# ---------- the filter (one place, unit-tested) ----------

def classify(ev: dict, cfg: dict) -> tuple[str | None, str]:
    """Decide card / info / None for one normalised event from someone other than Marek
    (or a routine report Marek's own automation posts). Rules: test filtru part 1 + part 7
    adjustments; things that ask Marek nothing go to info (blind-test decision)."""
    text = ev.get("text") or ""
    if ev["source"] == "easy8":
        if ev.get("routine"):
            return ("card", "routine report flags a problem") if PROBLEM_RE.search(text) \
                else ("info", "routine report, green")
        if ev.get("bot"):
            return None, "bot"
        if ev.get("mentions_marek"):
            return "card", "mention"
        if ev.get("assigned_to_marek"):
            return ("card", "assigned to you with a note") if (text or ev.get("sibling_note")) \
                else ("info", "assigned to you")
        if ev.get("issue_is_marek"):
            if text:
                return ("card", "question or request on your task") if asks(text) \
                    else ("info", "comment on your task")
            return "info", "change on your task"
        if ev.get("marek_in_thread") and text:
            return ("card", "question in a thread you wrote in") if asks(text) \
                else ("info", "comment in a thread you wrote in")
        return None, "not for Marek"
    if ev["source"] == "mail":
        if ev.get("automated"):
            return None, ev["automated"]
        if ev.get("allowlisted"):  # a sender Marek flagged once: always a card in Waiting on you, never info
            return "card", "sender on your allowlist"
        # Marek only in Cc or on a list (kontrola-4: Valeri's VARS check-in asks the client): for info, unless the
        # mail speaks to him by name ("Marku, ...").
        if ev.get("to_marek") is False and not MAREK_VOCATIVE.search(text):
            if named_contact(text):  # batch 2: the mail names him as the person to turn to
                return "card", "mail names you as the contact"
            return "info", "mail, you are in copy"
        if ev.get("to_marek") and ev.get("forwarded"):
            return "card", "mail forwarded to you"
        return ("card", "mail from a person that asks you") if asks(f"{ev.get('title') or ''} {text}") \
            else ("info", "mail from a person")
    # teams
    if not text:
        return None, "empty"
    if ev.get("bot"):
        return ("info", "bot in 1:1") if ev.get("chat_type") == "oneOnOne" else (None, "bot")
    if ev.get("chat_type") == "oneOnOne":
        return ("card", "question or request in 1:1") if asks(text) else ("info", "1:1 message")
    if ev.get("mentions_marek"):
        return "card", "mention"
    return None, "group without your name"


def urgency_of(ev: dict, kind: str) -> int:
    if URGENT_RE.search(ev.get("text") or ""):
        return 2
    due = ev.get("due_date")
    if due and due <= local_today().isoformat():
        return 2
    return 1 if kind == "card" else 0


def load_rules_file() -> dict:
    path = Path(os.environ.get("DRIP_V2_STEP_RULES", STEP_RULES))
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {"rules": data}


def load_step_rules() -> list | None:
    return load_rules_file().get("rules")


def norm_text(text: str) -> str:
    """Lower case, no diacritics (step rules v2: 'Text ... malá písmena, bez diakritiky')."""
    return unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()


def has_keyword(hay: str, k: str) -> bool:
    """Substring; a keyword of up to 3 letters only as a whole word, a number before it is fine (1MD)."""
    k = norm_text(str(k))
    if len(k.strip()) <= 3 and k.strip().isalpha():
        return bool(re.search(rf"(?<![a-z]){re.escape(k.strip())}(?![a-z])", hay))
    return k in hay


def author_is_person(ev: dict) -> bool:
    return not (ev.get("bot") or ev.get("automated") or ev.get("routine"))


def rule_source(ev: dict) -> str:
    """mail_client = a mail from outside Easy8 (step rules v2 / the step agent); easy8, teams, mail as they are."""
    if ev["source"] == "mail" and (ev.get("sender_domain") or "") not in ("easy8.com", "easysoftware.com"):
        return "mail_client"
    return ev["source"]


def rule_matches(when: dict, ev: dict, folder: str | None) -> bool:
    """All present conditions must hold; missing keys = don't care. Understands the R49 rules (step-rules-r49.json)
    and rules v2 (step-rules.json)."""
    hay = norm_text(f"{ev.get('title') or ''} {ev.get('text') or ''} {ev.get('tracker') or ''}")
    lst = lambda v: v if isinstance(v, list) else [v]
    contains = lambda field, v: any(norm_text(str(x)) in norm_text(ev.get(field) or "") for x in lst(v))
    checks = {
        "source": lambda v: ev["source"] == v,
        "source_any": lambda v: ev["source"] in lst(v) or rule_source(ev) in lst(v),
        "assignee_me": lambda v: bool(ev.get("issue_is_marek")) == bool(v),
        "mentioned": lambda v: bool(ev.get("mentions_marek")) == bool(v),
        "author_is_person": lambda v: author_is_person(ev) == bool(v),
        "newly_assigned_or_new_project": lambda v: bool(ev.get("assigned_to_marek")) == bool(v),
        # a list means any of them (the rules file writes lists; str(list) never matched before 28 Nov)
        "tracker_contains": lambda v: contains("tracker", v),
        "tracker_not_contains": lambda v: not contains("tracker", v),
        "project_contains": lambda v: contains("project_name", v),
        "project_not_contains": lambda v: not contains("project_name", v),
        "text_any_keywords": lambda v: any(has_keyword(hay, k) for k in (v or [])),
        "has_client_folder": lambda v: is_client_folder(folder) == bool(v),
        "has_project_folder": lambda v: bool(ev.get("has_project_folder")) == bool(v),
    }
    return all(checks[k](v) for k, v in (when or {}).items() if k in checks)


def fill(step: dict | None, ev: dict) -> dict | None:
    if not step:
        return None
    out = {k: v for k, v in step.items() if k not in ("kind",)}
    text = ev.get("text") or ""
    values = {"url": ev.get("url"), "title": ev.get("title"), "who": ev.get("who"),
              "item": f"{ev.get('title') or ''} ({ev.get('url')})" if ev.get("url") else ev.get("title"),
              "client": ev.get("client_name") or ev.get("who"),
              "first line of the request": snippet(text.split(". ")[0], 200)}
    for k in ("label", "prompt"):
        if isinstance(out.get(k), str):
            for ph, val in values.items():
                out[k] = out[k].replace("{" + ph + "}", str(val or ""))
            # the step rules write {text} (28 Nov: it reached sessions as a literal "{text}")
            for ph in ("{snippet}", "{text}"):
                out[k] = out[k].replace(ph, snippet(text, 600))
    out.setdefault("minutes_hint", None)
    return out


ESTIMATE_WORDS = ("odhad", "estimat", "md", "man-day", "nacen", "kolik by", "quote", "rozpocet")


def suggest_step(ev: dict, folder: str | None, cfg: dict) -> tuple[dict | None, dict]:
    """Suggested step from the step-rules file: its first matching rule wins (the rules hold all the logic, so the
    file can be swapped for a new rule set). No rule fits -> the file's fallback step, else no step; the alternative
    is then Marek's own prompt on the card's content."""
    url, title = ev.get("url") or "", ev.get("title") or ""
    context = f"{title}\n{url}\n{ev.get('who') or ''}: {snippet(ev.get('text') or '', 600)}".strip()
    alt = {"label": "other prompt", "prompt": context, "minutes_hint": None}
    data = load_rules_file()
    hay = norm_text(f"{title} {ev.get('text') or ''}")
    words = data.get("estimate_words") or ESTIMATE_WORDS
    step = alt_step = None
    for r in data.get("rules") or []:
        if rule_matches(r.get("when") or {}, ev, folder):
            step = fill(r.get("step"), ev)
            if step:  # the launch preview names the rule that chose the step (R47)
                step.update(rule=r.get("id"), why=r.get("why"))
            use_est = r.get("alt_if_estimate_words") and any(has_keyword(hay, w) for w in words)
            alt_step = fill(r.get("alt_if_estimate_words") if use_est else r.get("alt"), ev)
            break
    else:
        fb = data.get("fallback") or {}
        if fb.get("step"):
            step = fill(fb["step"], ev)
            step.update(rule="fallback", why="no rule fits")
            alt_step = fill(fb.get("alt"), ev)
    # F4: /post writes an Easy8 comment; on a Teams card the reply is text Marek sends in Teams himself
    if ev["source"] == "teams" and data.get("teams_reply"):
        tr = fill(data["teams_reply"], ev)
        if step and step.get("label") == "/post":
            step = dict(tr, rule=step.get("rule"), why=step.get("why"))
        if alt_step and alt_step.get("label") == "/post":
            alt_step = tr
    return step, alt_step or alt


# ---------- folders (Connections blocks) ----------

SKIP_DIRS = {"Archive", "node_modules", ".git", "dist", "dist-electron", "release", "build", "repo"}


def parse_connections(text: str) -> dict:
    """The task and project ids a CLAUDE.md names. A `## Connections` block is the strict source (billable too); without
    one, the same `key: value` lines anywhere in the file still count as ids ("loose": e.g. under `## Easy8 Sync`),
    so a project need not be edited for Drip to find its folder."""
    m = re.search(r"^## Connections\s*$(.*?)(?=^## |\Z)", text, re.M | re.S)
    block = m.group(1) if m else text
    out = {"issue_ids": [], "project_ids": [], "billable": None, "loose": not m}
    for key, val in re.findall(r"^\s*(issue_id|issue_ids|project_id|billable)\s*:\s*([^#\n]+)", block, re.M):
        val = val.strip()
        if key == "billable":
            if m:
                out["billable"] = val.lower().startswith("true") or val == "1"
        else:
            nums = [int(n) for n in re.findall(r"\d{3,}", val)]
            out["project_ids" if key == "project_id" else "issue_ids"].extend(nums)
    if not m and not (out["issue_ids"] or out["project_ids"]):
        return {}
    return out


_task_cache: dict = {}


def picked_task(conn, folder: str | None) -> str | None:
    """The Easy8 task Marek last logged time on for this folder when its CLAUDE.md names none (a Drip card, a new project): Drip
    fills it in next time. Marek 30 Nov: Drip work "does not even offer" a task to log on."""
    if not folder:
        return None
    try:
        t = (meta_get(conn, "task_picks", {}) or {}).get(folder)
    except sqlite3.Error:
        return None
    return str(t) if t and str(t).isdigit() else None


def folder_task(folder: str | None) -> str | None:
    """The Easy8 task a project folder's own CLAUDE.md names in its `## Connections` block (`issue_id: 704233`), or None
    ("per-session", no block, no file). Only the strict block counts here: this fills a task field Marek then sees. Cached
    by file time, so every poll can ask."""
    if not folder:
        return None
    f = Path(folder) / "CLAUDE.md"
    try:
        mt = f.stat().st_mtime
        hit = _task_cache.get(str(f))
        if hit and hit[0] == mt:
            return hit[1]
        conn = parse_connections(f.read_text(encoding="utf-8"))
    except OSError:
        return None
    ids = [] if not conn or conn.get("loose") else conn["issue_ids"]
    _task_cache[str(f)] = (mt, str(ids[0]) if ids else None)
    return _task_cache[str(f)][1]


def scan_folders(root: Path) -> dict:
    issues, projects, billable = {}, {}, {}
    issues_loose, projects_loose = {}, {}
    issue_dirs: dict[str, list[str]] = {}    # every folder that names the id anywhere in its CLAUDE.md: "sure" needs exactly one
    project_dirs: dict[str, list[str]] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith("."))
        if "CLAUDE.md" not in filenames:
            continue
        try:
            conn_block = parse_connections((Path(dirpath) / "CLAUDE.md").read_text(encoding="utf-8"))
        except OSError:
            continue
        if not conn_block:
            continue
        for i in conn_block["issue_ids"]:
            if dirpath not in issue_dirs.setdefault(str(i), []):
                issue_dirs[str(i)].append(dirpath)
            (issues_loose if conn_block.get("loose") else issues).setdefault(str(i), dirpath)
        for p in conn_block["project_ids"]:
            if dirpath not in project_dirs.setdefault(str(p), []):
                project_dirs[str(p)].append(dirpath)
            (projects_loose if conn_block.get("loose") else projects).setdefault(str(p), dirpath)
        if conn_block["billable"] is not None:
            billable[dirpath] = conn_block["billable"]
    return {"root": str(root), "scanned_at": iso(now_utc()), "issues": issues, "projects": projects,
            "issues_loose": issues_loose, "projects_loose": projects_loose, "billable": billable, "folders": project_folders(root),
            "issue_dirs": issue_dirs, "project_dirs": project_dirs}


# Category levels hold no project (Claude workplace/CLAUDE.md "Structure"); a session never runs there (R48).
CATEGORY_DIRS = {"", "Consulting", "Consulting/Clients", "Consulting/Clients/Presales", "Consulting/Internal"}


def project_folders(root: Path) -> list[str]:
    """Every project folder under Work/ = a folder with its own CLAUDE.md, minus Work/ and the category levels."""
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith("."))
        rel = os.path.relpath(dirpath, root)
        if "CLAUDE.md" in filenames and (rel if rel != "." else "") not in CATEGORY_DIRS:
            out.append(dirpath)
    return out


def _words(text: str) -> str:
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return " " + re.sub(r"[^a-z0-9]+", " ", t).strip() + " "


def client_by_name(fmap: dict, hay: str) -> str | None:
    """A client or presales folder whose name appears as whole words in the project, title or sender domain."""
    words = _words(hay)
    for f in fmap.get("folders") or []:
        if "/Consulting/Clients/" not in f + "/":
            continue
        key = _words(Path(f).name).strip()
        if len(key.replace(" ", "")) >= 3 and f" {key} " in words:
            return f
    return None


def folders_by_name(fmap: dict, hay: str) -> list[str]:
    """Every project root under Work/ whose name appears as whole words (3+ letters) in the text. Folders nested inside
    another project (Workflow catalogue/Workflows/Level 2) and names with a digit are too loose to guess from a title."""
    words = _words(hay)
    out = []
    every = fmap.get("folders") or []
    for f in every:
        if any(f.startswith(o + "/") for o in every) or re.search(r"\d", Path(f).name):
            continue
        key = _words(Path(f).name).strip()
        if len(key.replace(" ", "")) >= 3 and f" {key} " in words:
            out.append(f)
    return out


def name_text(ev: dict) -> str:
    return " ".join(str(ev.get(k) or "") for k in ("project_name", "title", "sender_domain"))


def folder_map(conn, force: bool = False) -> dict:
    """The scan of Work/ (cached) plus Marek's remembered picks (Easy8 project id -> folder; not cached, they change often)."""
    root = work_root()
    cached = meta_get(conn, "folders")
    if cached and not force and cached.get("root") == str(root) and "folders" in cached:
        age = now_utc() - parse_time(cached["scanned_at"])
        if age < timedelta(minutes=FOLDER_CACHE_MIN):
            return dict(cached, picks=meta_get(conn, "folder_picks", {}))
    fresh = scan_folders(root)
    meta_set(conn, "folders", fresh)
    return dict(fresh, picks=meta_get(conn, "folder_picks", {}))


def remember_pick(conn, project_id, folder: str):
    """Marek chose this folder for a card of this Easy8 project (or sender key, see pick_keys): the next card of it starts
    there (a later pick overwrites)."""
    if project_id and folder:
        picks = meta_get(conn, "folder_picks", {}) or {}
        picks[str(project_id)] = folder
        meta_set(conn, "folder_picks", picks)


def connections_folder(fmap: dict, ev: dict) -> str | None:
    """A project folder whose CLAUDE.md Connections names this task (or its parent, a linked task) or its project."""
    for i in (ev.get("issue_id"), ev.get("parent_id"), *ev.get("linked_issue_ids", [])):
        if i and str(i) in fmap["issues"]:
            return fmap["issues"][str(i)]
    pid = ev.get("project_id")
    if pid and str(pid) in fmap["projects"]:
        return fmap["projects"][str(pid)]
    return None


def loose_folder(fmap: dict, ev: dict) -> str | None:
    """A project folder whose CLAUDE.md names the task or its project outside a Connections block."""
    for i in (ev.get("issue_id"), ev.get("parent_id"), *ev.get("linked_issue_ids", [])):
        if i and str(i) in fmap.get("issues_loose", {}):
            return fmap["issues_loose"][str(i)]
    pid = ev.get("project_id")
    if pid and str(pid) in fmap.get("projects_loose", {}):
        return fmap["projects_loose"][str(pid)]
    return None


def picked_folder(fmap: dict, ev: dict) -> str | None:
    """The folder Marek last chose for cards of this Easy8 project (while it still exists)."""
    pid = ev.get("project_id")
    f = (fmap.get("picks") or {}).get(str(pid)) if pid else None
    return f if f and Path(f).is_dir() else None


def resolve_folder(fmap: dict, ev: dict, cfg: dict) -> str | None:
    """The project folder a session for this event runs in (R48: folders by type of work). None = Marek picks one
    in the launch preview; never Work/ itself. Order: Connections, Marek's earlier pick for the Easy8 project, ids
    named anywhere in a project CLAUDE.md, client name, a single folder whose name the text contains."""
    found = connections_folder(fmap, ev) or picked_folder(fmap, ev) or loose_folder(fmap, ev)
    if found:
        return found
    pid = ev.get("project_id")
    if ev.get("test_task"):  # made-up test tasks run in the test project (R54), never in Work/ (R48)
        return test_folder(cfg, Path(fmap["root"]))
    named = client_by_name(fmap, name_text(ev))
    if named:
        return named
    matches = folders_by_name(fmap, name_text(ev))
    if len(matches) == 1:  # two folders with the name = ambiguous: Marek picks (they come back as suggestions)
        return matches[0]
    if ev["source"] == "internal" or (pid and pid in cfg.get("internal_project_ids", [])):
        return str(Path(fmap["root"]) / "Drip")
    return None


def pick_keys(ev: dict) -> list[str]:
    """What Marek's folder pick is remembered for besides the Easy8 project: the sender (a Teams chat, a mail domain)."""
    keys = []
    if ev.get("project_id"):
        keys.append(str(ev["project_id"]))
    if ev.get("source") == "teams" and ev.get("chat_id"):
        keys.append(f"chat:{ev['chat_id']}")
    if ev.get("source") == "mail" and ev.get("sender_domain"):
        keys.append(f"domain:{ev['sender_domain']}")
    return keys


def sure_folder(fmap: dict, ev: dict, cfg: dict) -> tuple[str | None, str]:
    """Batch 1 (Marek 30 Nov: "if the agent is not 100% sure which project it belongs to, add a manual step for me"). The
    project is SURE when the card's task id (or its parent, a linked task) is written in exactly one folder's CLAUDE.md, else its
    Easy8 project id in exactly one folder, or Marek already picked a folder for that Easy8 project or sender. Anything else
    (a name that matches, two folders naming the id, nothing) is not sure: (None, why). A made-up test task has the test
    project; an internal item the Drip folder."""
    if ev.get("test_task"):
        f = test_folder(cfg, Path(fmap["root"]))
        return (f, "test project") if f else (None, "no test project")
    ids = [str(i) for i in (ev.get("issue_id"), ev.get("parent_id"), *ev.get("linked_issue_ids", [])) if i]
    found = {d for i in ids for d in (fmap.get("issue_dirs") or {}).get(i, [])}
    if not found and ev.get("project_id"):
        found = set((fmap.get("project_dirs") or {}).get(str(ev["project_id"]), []))
    if len(found) == 1:
        return next(iter(found)), "ids"
    if len(found) > 1:
        return None, "several folders name it"
    picks = fmap.get("picks") or {}
    for k in pick_keys(ev):
        f = picks.get(k)
        if f and Path(f).is_dir():
            return f, "picked before"
    if ev["source"] == "internal" or (ev.get("project_id") and ev["project_id"] in cfg.get("internal_project_ids", [])):
        return str(Path(fmap["root"]) / "Drip"), "internal"
    return None, "no match"


def test_folder(cfg: dict, root: Path | None = None) -> str | None:
    """The test project for made-up tasks (config test_folder, relative to Work/); None when it doesn't exist."""
    f = (root or work_root()) / str(cfg.get("test_folder") or TEST_FOLDER)
    return str(f) if f.is_dir() and (f / "CLAUDE.md").exists() else None


def is_client_folder(folder: str | None) -> bool:
    return bool(folder) and "/Consulting/Clients/" in folder + "/"


# ---------- normalising raw connector shapes ----------

def unwrap_issue(raw: dict) -> tuple[dict, list]:
    """Accepts easy8_issues_get output {issue, journals}, the CLI envelope {ok, data:{issue}},
    or a flat issue with journals inside."""
    if "data" in raw and isinstance(raw["data"], dict):
        raw = raw["data"]
    issue = raw.get("issue", raw)
    journals = raw.get("journals") or issue.get("journals") or []
    return issue, journals


def journal_author(j: dict, names: dict) -> tuple[int | None, str | None]:
    u = j.get("user") or j.get("author") or {}
    uid = u.get("id", j.get("author_id"))
    uid = int(uid) if uid is not None else None
    return uid, u.get("name") or names.get(uid) or (f"user {uid}" if uid else None)


def known_names(issue: dict, journals: list) -> dict:
    names = {}
    for k in ("author", "assigned_to"):
        u = issue.get(k) or {}
        if u.get("id"):
            names[int(u["id"])] = u.get("name")
    for j in journals:
        for d in j.get("details") or []:
            if d.get("name") == "assigned_to_id":
                for raw_k, name_k in (("old_value_raw", "old_value"), ("new_value_raw", "new_value")):
                    if d.get(raw_k) and str(d[raw_k]).isdigit():
                        names[int(d[raw_k])] = d.get(name_k)
        u = j.get("user") or {}
        if u.get("id"):
            names[int(u["id"])] = u.get("name")
    return names


def routine_match(text: str, cfg: dict) -> dict | None:
    for r in cfg.get("routines", []):
        if re.search(r["match"], text, re.I):
            return r
    return None


# Easy8 statuses with is_closed = true, read from the Easy8 status list (lookups issue_statuses, 28 Nov 2026):
# 5 Done, 6 Canceled, 29 To backlog. The CLI/collector sends only {"id", "name"}, never is_closed, so the id decides.
CLOSED_STATUS_IDS = (5, 6, 29)
# A closing task ends quietly only a card with no work on it; running, draft, stuck, posting, posted stay as they are.
IDLE_STATES = ("new", "info", "snoozed")


def issue_closed(raw: dict, cfg: dict | None = None) -> bool:
    """The Easy8 task is closed: is_closed when present, else its status id is in closed_status_ids."""
    issue, _ = unwrap_issue(raw)
    st = issue.get("status") or {}
    if "is_closed" in st:
        return st["is_closed"] is True
    ids = (cfg or {}).get("closed_status_ids", CLOSED_STATUS_IDS)
    return st.get("id") in ids


def easy8_events(raw: dict, cfg: dict, users: dict | None = None) -> list[dict]:
    """users: id -> name learned on earlier runs (MCP journals carry only author_id); updated in place."""
    issue, journals = unwrap_issue(raw)
    iid = int(issue["id"])
    names = known_names(issue, journals)
    if users is not None:
        users.update({str(k): v for k, v in names.items() if v})
        names = {**{int(k): v for k, v in users.items()}, **names}
    assignee = (issue.get("assigned_to") or {}).get("id")
    parent = issue.get("parent_id") or (issue.get("parent") or {}).get("id")
    project = issue.get("project") or {}
    url = issue.get("html_url") or issue.get("url") or f"{EASY8_URL}{iid}"
    prefix = cfg.get("test_task_prefix") or ""
    test_task = bool(prefix) and str(issue.get("subject") or "").startswith(prefix)
    base = {"source": "easy8", "issue_id": iid, "parent_id": parent, "project_id": project.get("id"),
            "title": f"#{iid} {issue.get('subject', '')}".strip(), "thread_key": f"easy8:{iid}",
            "tracker": (issue.get("tracker") or {}).get("name"), "project_name": project.get("name"),
            "issue_is_marek": assignee == MAREK_ID, "due_date": issue.get("due_date"), "test_task": test_task}
    marek_times = [parse_time(j.get("created_on")) for j in journals
                   if journal_author(j, names)[0] == MAREK_ID]
    events = []
    for j in journals:
        uid, who = journal_author(j, names)
        notes = j.get("notes") or ""
        text = strip_html(notes)
        at = parse_time(j.get("created_on"))
        details = j.get("details") or []
        assigned = any(d.get("name") == "assigned_to_id" and str(d.get("new_value_raw")) == str(MAREK_ID)
                       for d in details)
        routine = routine_match(text, cfg) if uid == MAREK_ID else None
        ev = dict(base, key=f"easy8:{iid}:{j['id']}", at=at, who=who, text=text,
                  url=f"{url}#change-{j['id']}", from_marek=(uid == MAREK_ID and not routine and not test_task),
                  drip_marker=bool(re.search(r"(<|&lt;)!--\s*drip:", notes)), notes=notes, author_id=uid,
                  routine=bool(routine), routine_skill=(routine or {}).get("skill"),
                  bot=uid in cfg.get("easy8_bot_user_ids", []),
                  mentions_marek=f"@{MAREK_LOGIN}" in notes.lower(),
                  assigned_to_marek=assigned)
        if assigned and not text:
            ev["sibling_note"] = any(
                journal_author(o, names)[0] == uid and strip_html(o.get("notes")) and at and
                parse_time(o.get("created_on")) and abs((parse_time(o.get("created_on")) - at).total_seconds()) <= 120
                for o in journals if o is not j)
        window = timedelta(days=cfg.get("thread_days", 30))
        ev["marek_in_thread"] = any(t and at and t < at and at - t <= window for t in marek_times)
        events.append(ev)
    # a made-up test task is built with Marek's own account (task, attachment, comment), so it keeps its creation
    # event beside the journals and Marek's own journals on it are test data, not his answer
    if (not journals or test_task) and assignee == MAREK_ID and ((issue.get("author") or {}).get("id") != MAREK_ID or test_task):
        at = parse_time(issue.get("created_on")) or now_utc()
        text = strip_html(issue.get("description"))
        events.append(dict(base, key=f"easy8:{iid}:assigned:{at.date().isoformat()}", at=at,
                           who=(issue.get("author") or {}).get("name"), text=text, url=url,
                           from_marek=False, routine=False, bot=False,
                           mentions_marek=f"@{MAREK_LOGIN}" in (issue.get("description") or "").lower(),
                           assigned_to_marek=True, sibling_note=bool(text)))
    return events


def chat_type_of(chat_id: str, chats: dict) -> str:
    if chat_id in chats and chats[chat_id].get("chatType"):
        return chats[chat_id]["chatType"]
    if chat_id.endswith("@unq.gbl.spaces"):
        return "oneOnOne"
    if chat_id.startswith("19:meeting_"):
        return "meeting"
    if chat_id.endswith("@thread.tacv2"):
        return "channel"
    return "group"


def teams_event(m: dict, chats: dict, cfg: dict) -> dict | None:
    if not m.get("id") or not m.get("chatId"):
        return None
    chat_id = m["chatId"]
    frm = m.get("from") or {}
    who = frm.get("displayName") or frm.get("name") or ""
    email = (frm.get("email") or "").lower()
    body = m.get("text") or (m.get("body") or {}).get("content") or m.get("summary") or ""
    text = strip_html(body)
    ctype = m.get("chatType") or chat_type_of(chat_id, chats)
    topic = (chats.get(chat_id) or {}).get("topic") or m.get("topic")
    title = f"Teams · {topic}" if topic else (f"Teams: {who}" if ctype == "oneOnOne" else f"Teams: {who} ({ctype})")
    linked = [int(x) for x in re.findall(r"(?:issues/|#)(\d{6})\b", text)]
    return {"source": "teams", "key": f"teams:{chat_id}:{m['id']}", "thread_key": f"teams:{chat_id}",
            "chat_id": chat_id, "chat_type": ctype, "at": parse_time(m.get("createdDateTime")),
            "who": who, "text": text, "url": m.get("webUrl") or m.get("uri"), "title": title,
            "from_marek": who == MAREK_NAME or email.startswith(f"{MAREK_LOGIN}@"),
            "bot": who in cfg.get("teams_bot_names", []),
            "mentions_marek": names_marek(text, m.get("mentions")), "linked_issue_ids": linked,
            "drip_marker": False}


MAREK_MAILS = ("marek.mikesz@easysoftware.com", "marek.mikesz@easy8.com")
# Mail that is not from a person (R46): newsletters, automations, notifications, calendar answers. Easy8's own
# notifications (es@easy8.com) keep serving task changes only, through the Easy8 path.
AUTO_LOCAL = re.compile(r"^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|mailer(-daemon)?|postmaster|"
                        r"bounces?|newsletters?|news|marketing|info|hello|team|updates?|alerts?|help|support|"
                        r"assistant|calendar|bot|digest|gitlab|github|jira|es)([._+-].*)?$", re.I)
AUTO_DOMAIN = re.compile(r"(^|\.)(mail|email|e|em|news|newsletter|info|marketing|notify|notifications|bounce|go|"
                         r"mailer|campaign|mc|sendgrid|mailchimp)\.|(^|\.)(leexi\.ai|github\.com|linkedin\.com|"
                         r"atlassian\.net|google\.com|microsoft\.com|teams\.mail\.microsoft|bitwarden\.com)$", re.I)
AUTO_NAME = re.compile(r"\bbot\b|\balert\b|\(@|no-?reply|newsletter|notification", re.I)
AUTO_SUBJECT = re.compile(r"^(accepted|declined|tentative|canceled|cancelled|updated invitation|invitation|"
                          r"notification|automatic reply|out of office|undeliverable|delivery status|přijato|odmítnuto|"
                          r"automatická odpověď|you have been added to)\b|^\[test - would go to", re.I)
AUTO_BODY = re.compile(r"unsubscribe|odhlásit|odhlášení|view (it )?in (your )?browser|you('|’)re receiving this|"
                       r"manage (your )?preferences", re.I)
REPLY_PREFIX = re.compile(r"^\s*((re|fw|fwd|aw|wg|odp|tr|sv|vs)\s*(\[\d+\])?\s*:\s*)+", re.I)


# A meeting invitation mail (batch 2, note 11): the Teams join block, not a sentence that mentions a Teams link.
INVITE_HEAD = re.compile(r"microsoft teams (meeting|need help)|join (the meeting now|on your computer|with a video)", re.I)
INVITE_JOIN = re.compile(r"meeting id\s*:|passcode\s*:|for organizers\s*:|teams\.microsoft\.com/(meet|l/meetup-join)", re.I)


def is_invitation(subject: str, text: str) -> bool:
    return bool(INVITE_HEAD.search(text or "") and INVITE_JOIN.search(text or ""))


def mail_thread(subject: str) -> str:
    return "mail:" + " ".join(REPLY_PREFIX.sub("", subject or "").lower().split())


def sender_key(sender: str, name: str) -> str:
    """The allowlist key: address and sender name together (help@easysoftware.com is shared by other automated mail)."""
    return f"{(sender or '').strip().lower()}|{' '.join((name or '').lower().split())}"


def flag_status(obj) -> str | None:
    """The Outlook flag of a mail read with read_resource: "flagged", "complete" or "notFlagged" (None when absent).
    The search results carry no flag; only read_resource does."""
    flag = obj.get("flag") if isinstance(obj, dict) else None
    return flag.get("flagStatus") if isinstance(flag, dict) else None


def mail_event(m: dict, cfg: dict) -> dict | None:
    """One Outlook message (outlook_email_search result) as an event. Marek's own sent mail closes the thread."""
    if not m.get("id") or not (m.get("sender") or "").strip():
        return None
    sender = (m.get("sender") or "").strip().lower()
    name = m.get("senderName") or ""
    subject = m.get("subject") or ""
    # the whole body when the collector read the mail (to / cc / body), else the search summary
    text = " ".join(str(m.get("body") or m.get("summary") or "").split())
    local, _, domain = sender.partition("@")
    from_marek = sender in MAREK_MAILS or sender.startswith("/o=")
    prefix = cfg.get("test_task_prefix") or ""
    if from_marek and prefix and subject.startswith(prefix):
        from_marek = False  # Marek's made-up test mail to himself waits on him (a "Re:" reply stays his)
    auto = None
    if not from_marek:
        if sender in [s.lower() for s in cfg.get("mail_ignore_senders", [])] or AUTO_LOCAL.match(local) \
                or AUTO_DOMAIN.search(domain):
            auto = "automated sender"
        elif AUTO_NAME.search(name):
            auto = "automated sender name"
        elif AUTO_SUBJECT.search(subject):
            auto = "calendar or automatic mail"
        elif cfg.get("ignore_invitations", True) is not False and is_invitation(subject, text):
            auto = "calendar invitation"
        elif AUTO_BODY.search(text):
            auto = "newsletter"
    # Marek's own allowlist: a sender he flagged in Outlook once (the collector read flagStatus "flagged") gets through
    # every later scan, flagged or not, and always as a card. Only the exact address + name pair counts.
    skey = sender_key(sender, name)
    on_list = skey in set(cfg.get("sender_allowlist") or [])
    flagged = bool(m.get("outlook_flagged"))
    allowlisted = not from_marek and (on_list or flagged)
    if allowlisted:
        auto = None
    linked = [int(x) for x in re.findall(r"(?:issues/|#)(\d{6})\b", f"{subject} {text}")]
    who = f"{name} <{sender}>" if name and name.lower() != sender else sender
    return {"source": "mail", "key": f"mail:{m['id']}", "thread_key": mail_thread(subject), "mail_id": m["id"],
            "at": parse_time(m.get("receivedDateTime") or m.get("sentDateTime")), "who": who, "text": text,
            "title": subject or "(no subject)", "url": m.get("webLink"), "from_marek": from_marek,
            "automated": auto, "allowlisted": allowlisted, "sender_key": skey,
            "newly_allowed": allowlisted and flagged and not on_list, "sender_domain": domain, "linked_issue_ids": linked, "drip_marker": False,
            "mentions_marek": False, "forwarded": bool(re.match(r"\s*(fw|fwd|wg|tr)\s*:", subject, re.I)),
            # None = recipients unknown (only the search summary); True/False = Marek is / is not in To
            "to_marek": (any(a in MAREK_MAILS for a in m["to"]) if isinstance(m.get("to"), list) else None)}


def normalise(payload: dict, cfg: dict, users: dict | None = None) -> list[dict]:
    chats = {c["id"]: c for c in payload.get("teams_chats") or [] if isinstance(c, dict) and c.get("id")}
    for u in payload.get("easy8_users") or []:
        if users is not None and u.get("id") and u.get("name"):
            users[str(u["id"])] = u["name"]
    raws = payload.get("easy8_issues") or payload.get("easy8") or []
    if users is not None:  # learn every name in the payload before naming anyone
        for raw in raws:
            users.update({str(k): v for k, v in known_names(*unwrap_issue(raw)).items() if v})
    events = []
    for raw in raws:
        if issue_closed(raw, cfg):
            continue
        events.extend(easy8_events(raw, cfg, users))
    for m in payload.get("teams_messages") or payload.get("teams") or []:
        ev = teams_event(m, chats, cfg) if isinstance(m, dict) else None
        if ev:
            events.append(ev)
    seen_mail = set()
    for m in (payload.get("mail_messages") or []) + (payload.get("mail_sent") or []):
        ev = mail_event(m, cfg) if isinstance(m, dict) else None
        if ev and ev["key"] not in seen_mail:
            seen_mail.add(ev["key"])
            events.append(ev)
    far_past = datetime(1970, 1, 1, tzinfo=timezone.utc)
    events.sort(key=lambda e: e["at"] or far_past)
    return events


# ---------- ingest ----------

def item_out(row) -> dict:
    return {"id": row["id"], "key": row["key"], "source": row["source"], "state": row["state"],
            "title": row["title"], "who": row["who"], "snippet": row["snippet"]}


def card_facts(ev: dict, at_s: str) -> dict:
    """What the step agent sees (the fields of the test's point 5.2): never what Marek did with it."""
    f = {"date": at_s[:10], "source": rule_source(ev), "sender": ev.get("who"), "sender_is_person": author_is_person(ev),
         "title": ev.get("title"), "url": ev.get("url"), "latest_text": snippet(ev.get("text") or "", 2000),
         "project_folder_exists": bool(ev.get("has_project_folder"))}
    if ev["source"] == "easy8":
        subj = re.sub(r"^#\d+\s*", "", ev.get("title") or "")
        f.update(task={"id": ev.get("issue_id"), "subject": subj, "tracker": ev.get("tracker"),
                       "project": ev.get("project_name")},
                 assigned_to_marek=bool(ev.get("issue_is_marek")), just_assigned_to_marek=bool(ev.get("assigned_to_marek")))
    if ev["source"] == "teams":
        f["chat"] = "1:1" if ev.get("chat_type") == "oneOnOne" else ev.get("chat_type")
    if ev["source"] == "mail":
        f["subject"] = ev.get("title")
    return f


def facts_fp(facts: dict | None) -> str:
    """Which card content a step-agent answer was for (a message may join the card while the agent works)."""
    blob = json.dumps(facts or {}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def joined_facts(item, ev: dict, at_s: str) -> dict:
    """kontrola-5: the card's facts after a message joined it. The newest message leads (latest_text, sender); the
    earlier ones stay for context, so the agent sees the whole card."""
    old = json.loads(item["card_facts"] or "{}") or {
        "date": (item["event_at"] or at_s)[:10], "source": item["source"], "sender": item["who"],
        "title": item["title"], "url": item["url"], "latest_text": item["snippet"]}
    earlier = list(old.get("earlier_messages") or [])
    if old.get("latest_text"):
        earlier.append({"sender": old.get("sender"), "text": snippet(old["latest_text"], 600)})
    f = dict(old, date=at_s[:10], sender=ev.get("who"), sender_is_person=author_is_person(ev),
             latest_text=snippet(ev.get("text") or "", 2000), earlier_messages=earlier[-3:])
    f.pop("latest_via", None)
    if rule_source(ev) != old.get("source"):
        f["latest_via"] = rule_source(ev)
    return f


def joined_rules_event(item, ev: dict, facts: dict, linked: bool) -> dict:
    """What rules v2 see for a card a message joined: the new message's text and author on the card's own context
    (a mail joined to a task card stays a task card, R55)."""
    rev = dict(ev, has_project_folder=bool(facts.get("project_folder_exists")),
               client_name=Path(item["folder"]).name if is_client_folder(item["folder"]) else None)
    if linked:
        task = facts.get("task") or {}
        rev.update(source=item["source"], title=item["title"], url=item["url"], issue_id=item["issue_id"],
                   project_id=item["project_id"], tracker=task.get("tracker"), project_name=task.get("project"),
                   issue_is_marek=facts.get("assigned_to_marek"),
                   assigned_to_marek=facts.get("just_assigned_to_marek"))
    return rev


def rules_fingerprint() -> str:
    path = Path(os.environ.get("DRIP_V2_STEP_RULES", STEP_RULES))
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()[:16]
    except OSError:
        return ""


def log_rules_suggestion(conn, item_id, step, alt):
    """R53 shadow log: rules v2's suggestion for every card, written when the card is made (before any click)."""
    add_event(conn, item_id, None, None, {
        "method": "rules_v2", "rules_file": Path(os.environ.get("DRIP_V2_STEP_RULES", STEP_RULES)).name,
        "rules_sha": rules_fingerprint(), "first_step": (step or {}).get("label"), "rule": (step or {}).get("rule"),
        "backup_step": (alt or {}).get("label"), "prompt": (step or {}).get("prompt")}, kind="suggest")


def needs_agent(conn, item) -> bool:
    """An item that becomes a card and has no agent suggestion yet gets one (R53)."""
    cfg = load_config()
    if not cfg.get("step_agent", True) or os.environ.get("DRIP_AGENDA_STEP_AGENT", "1") == "0":
        return False
    return not conn.execute("SELECT 1 FROM agenda_events WHERE item_id = ? AND kind = 'suggest' AND "
                            "detail LIKE '%\"method\": \"agent\"%'", (item["id"],)).fetchone()


def take_suggestion(conn, item_id, res: dict) -> dict:
    """R53: the step agent's answer (or its failure) for one card. Always logged; shown on the card only while the
    card still waits for it (step_source pending). A failure leaves rules v2's step on the card."""
    import step_agent as sa
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        detail = {"method": "agent", "model": sa.MODEL, "prompt_fp": sa.PROMPT_FINGERPRINT,
                  **{k: res.get(k) for k in ("ok", "error", "first_step", "backup_step", "chain", "prompt", "reason",
                                             "seconds", "prompt_version", "examples", "project_extract")}}
        # a message joined the card while the agent worked: the answer is logged, not shown; the server asks again
        stale = bool(res.get("facts_fp")) and res["facts_fp"] != facts_fp(json.loads(item["card_facts"] or "{}"))
        if stale:
            detail.update(stale=True, facts_fp=res["facts_fp"])
        add_event(conn, item_id, None, None, detail, kind="suggest")
        used = None
        if (item["step_source"] or "") == "pending" and not stale:
            if res.get("ok"):
                facts = json.loads(item["card_facts"] or "{}")
                step = sa.to_step(res["first_step"], res.get("prompt") or "", res.get("reason") or "", res.get("chain"))
                alt = sa.to_step(res["backup_step"], sa.backup_prompt(res["backup_step"], facts))
                conn.execute("UPDATE agenda_items SET suggested_step = ?, alt_step = ?, step_source = 'agent', "
                             "updated_at = ? WHERE id = ?", (json.dumps(step, ensure_ascii=False),
                                                             json.dumps(alt, ensure_ascii=False), iso(now_utc()), item_id))
                used = "agent"
            else:
                conn.execute("UPDATE agenda_items SET step_source = 'rules' WHERE id = ?", (item_id,))
                used = "rules"
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "used": used, **({"stale": True} if stale else {})}


SKIP_REASONS = {"bot": "bot author", "not for Marek": "not assigned to Marek, not mentioned, not in the thread",
                "empty": "empty Teams message", "group without your name": "group chat, Marek not named"}
SKIP_CAP = 100


def skip_reason(why: str, ev: dict) -> str:
    if ev["source"] == "mail" and ev.get("automated"):
        return why if why == "automated sender" else f"automated mail: {why}"
    return SKIP_REASONS.get(why, why)


NOTIF_PREFIX = re.compile(r"^(Task updated|Your task has been updated|You were mentioned|Task added|New task|"
                          r"Your task has been created|Task assigned|You were assigned|Task reminder)\s*:\s*", re.I)


def notification_ref(subject: str):
    """The task subject and project that an Easy8 notification mail subject carries, e.g.
    "Task updated: RFQ | Easy8, project: 01 P4 - Customer" -> ("RFQ | Easy8", "01 P4 - Customer").
    None for a reaction or a subject in a shape we do not know."""
    subject = (subject or "").strip()
    if "reaction has been added" in subject.lower():
        return None
    m = NOTIF_PREFIX.match(subject)
    if not m:
        return None
    rest = subject[m.end():]
    i = rest.lower().rfind(", project:")
    if i < 0:
        return (rest.strip(), "") if rest.strip() else None
    return rest[:i].strip(), rest[i + len(", project:"):].strip()


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s or "")).strip().casefold()


def pick_task(candidates: list, subject: str, project: str):
    """From the tasks a free-text search returned, the one a notification means: subject equal (ignoring case) and,
    when the mail names a project, that exact project (never an equal subject in another project); of several
    the most recently updated. None when nothing fits."""
    same = [c for c in candidates if isinstance(c, dict) and c.get("id") and _norm(c.get("subject")) == _norm(subject)]
    if project:
        same = [c for c in same if _norm((c.get("project") or {}).get("name")) == _norm(project)]
    if not same:
        return None
    same.sort(key=lambda c: str(c.get("updated_on") or ""), reverse=True)
    return int(same[0]["id"])


def resolve_notifications(notif: list, read: list, search, max_lookups: int = 40, workers: int = 8,
                          info: dict = None) -> dict:
    """Task id per notification mail id, found without opening the mail: the mail's subject names the task, `search`
    (subject -> list of Easy8 task dicts, read only) finds it. Mails that already show an "/issues/<n>" link (in
    the summary or the opened mail) are left out; one search serves every mail about the same task."""
    opened = {o["id"]: json.dumps(o, ensure_ascii=False) for o in read if isinstance(o, dict) and o.get("id")}
    refs = {}  # (task subject, project) -> the mails about that task
    for m in notif:
        if re.search(r"/issues/\d+", json.dumps(m, ensure_ascii=False)) or \
                re.search(r"/issues/\d+", opened.get(m.get("id"), "")):
            continue
        ref = notification_ref(m.get("subject"))
        if ref:
            refs.setdefault(ref, []).append(m.get("id"))
    todo = list(refs)[:max_lookups]

    info = info if info is not None else {}
    info["searched"], info["failed"] = {}, set()  # searched: mail id -> project it was looked up in, no match
    info["failed"].update(mid for ref in list(refs)[max_lookups:] for mid in refs[ref])  # over the limit: retry

    def one(ref):
        try:
            return pick_task(search(ref[0]) or [], *ref), True
        except Exception:
            return None, False
    # one Easy8 call takes ~15 s, so the searches run side by side
    with ThreadPoolExecutor(max_workers=workers) as pool:
        found = list(pool.map(one, todo))
    out = {}
    for ref, (tid, ok) in zip(todo, found):
        for mid in refs[ref]:
            if tid:
                out[mid] = tid
            elif ok:
                info["searched"][mid] = ref[1]
            else:
                info["failed"].add(mid)
    return out


def notification_skips(notif: list, read: list, resolved: dict = None, searched: dict = None) -> list:
    """Easy8 notification mails (es@easy8.com) are only a pointer to a task: the task id comes from a "/issues/<n>"
    link in the summary or in the mail the collector opened, or from a search by the subject (`resolved`, mail id ->
    task id). Says why a notification gave no task: it was a reaction, the task was not found by its subject and the
    mail was never opened (the collector opens at most 10 per run), or the opened mail has no task link."""
    opened = {o["id"]: json.dumps(o, ensure_ascii=False) for o in read if isinstance(o, dict) and o.get("id")}
    resolved, searched = resolved or {}, searched or {}
    out = []
    for m in notif:
        subject = m.get("subject") or "(no subject)"
        if "reaction has been added" in subject.lower():
            reason = "reaction notification, no task to follow"
        elif re.search(r"/issues/\d+", json.dumps(m, ensure_ascii=False)) or m.get("id") in resolved:
            continue
        elif m.get("id") in opened:
            if re.search(r"/issues/\d+", opened[m["id"]]):
                continue
            reason = "notification opened, but it has no task link"
        elif searched.get(m.get("id")):
            reason = f"no task with this subject in project {searched[m['id']]}"
        else:
            reason = "task notification not opened (collector opens at most 10 per run), task not found by its subject"
        out.append({"key": "es-mail:" + subject, "title": subject, "reason": reason})
    return out


def posted_by_approve(conn, thread_key: str, notes: str) -> bool:
    """True when `notes` shows the draft of a card in this thread that Approve posted, in whatever state the card is in
    now (approved, done, or reopened; older cards have no stored id)."""
    for r in conn.execute("SELECT draft_text FROM agenda_items WHERE thread_key = ? AND state != 'approving' "
                          "AND draft_text IS NOT NULL AND approve_marker IS NOT NULL", (thread_key,)):
        if same_comment(r["draft_text"], notes):
            return True
    return False


MAIL_FP_DAYS = 60


def mail_fp(ev: dict) -> str | None:
    """A mail is also known by its thread (subject without Re:/Fw:) and received time: moving it to another Outlook
    folder gives it a new id but changes neither."""
    return f"{ev['thread_key']}|{iso(ev['at'])}" if ev["source"] == "mail" and ev.get("at") else None


def known_mail_fps(conn) -> dict:
    """Every mail fingerprint Drip has handled: the stored ones plus the first and latest mail of every mail card, in any state."""
    fps = dict(meta_get(conn, "mail_fps", {}) or {})
    for r in conn.execute("SELECT thread_key, event_at, last_event_at FROM agenda_items WHERE source = 'mail'"):
        for at in (r["event_at"], r["last_event_at"]):
            if r["thread_key"] and at:
                fps.setdefault(f"{r['thread_key']}|{at}", at)
    return fps


def ingest(conn, payload: dict, cfg: dict, rescan: bool = False) -> dict:
    fetched = parse_time(payload.get("fetched_at")) or now_utc()
    cutoff = fetched - timedelta(days=cfg.get("max_age_days", 3))
    fmap = folder_map(conn, force=rescan)
    muted_noise = set(meta_get(conn, "noise_muted", []) or [])
    seen = set()
    for r in conn.execute("SELECT key, merged_keys FROM agenda_items"):
        seen.add(r["key"])
        seen.update(json.loads(r["merged_keys"] or "[]"))
    res = {"added": [], "updated": [], "answered": [], "info": [], "skipped": 0, "closed": []}
    fps = known_mail_fps(conn)
    skips = []  # why the collector passed an item by: {key, title, reason}, written to the collect event

    def skip(key, title, reason, thread=None):
        skips.append({"key": thread or key, "title": snippet(title or "", 90), "reason": reason})
    for x in payload.get("collector_skipped") or []:  # what the collector itself passed by (server.py collect)
        if isinstance(x, dict) and x.get("reason"):
            skip(str(x.get("key") or x.get("title")), x.get("title"), str(x["reason"]))
    stamp = iso(now_utc())
    # a task closed in Easy8 ends its idle card (new, info, snoozed; state done, event "closed in Easy8", no time asked: a notime event)
    for raw in payload.get("easy8_issues") or payload.get("easy8") or []:
        if not issue_closed(raw, cfg):
            continue
        cid = int(unwrap_issue(raw)[0]["id"])
        skip(f"easy8:{cid}", f"#{cid} {unwrap_issue(raw)[0].get('subject', '')}".strip(), "closed in Easy8")
        for it in conn.execute(f"SELECT * FROM agenda_items WHERE thread_key = ? AND state IN "
                               f"({','.join('?' * len(IDLE_STATES))})", (f"easy8:{cid}", *IDLE_STATES)).fetchall():
            set_state(conn, it, "done", {"closed_in_easy8": True, "note": "closed in Easy8", "issue_id": cid})
            add_event(conn, it["id"], "done", "done", {"action": "closed", "note": "closed in Easy8"}, kind="notime")
            res["closed"].append(it["id"])
    users = meta_get(conn, "users", {})
    allow = list(meta_get(conn, "sender_allowlist", []) or [])
    cfg = {**cfg, "sender_allowlist": allow}
    events = normalise(payload, cfg, users)
    for ev in events:  # a mail Marek flagged in Outlook adds its sender (address + name) for every later scan
        if ev.get("newly_allowed") and ev["sender_key"] not in allow:
            allow.append(ev["sender_key"])
            add_event(conn, None, None, None, {"sender_allowlist_added": ev["sender_key"], "mail": ev["title"]}, kind="allowlist")
    meta_set(conn, "sender_allowlist", allow)
    meta_set(conn, "users", users)
    # R55: Easy8 events first, so a task's card made in this same run is there for a mail / Teams message that names it
    # (threads never mix sources, so the order inside each thread stays by time)
    far_past = datetime(1970, 1, 1, tzinfo=timezone.utc)
    events.sort(key=lambda e: (e["source"] != "easy8", e["at"] or far_past))
    open_q = f"SELECT * FROM agenda_items WHERE thread_key = ? AND state IN ({','.join('?' * len(OPEN_STATES))}) " \
             "ORDER BY id DESC LIMIT 1"
    with_events = {ev["issue_id"] for ev in events if ev["source"] == "easy8"}
    for raw in payload.get("easy8_issues") or payload.get("easy8") or []:
        issue = unwrap_issue(raw)[0]
        if not issue_closed(raw, cfg) and int(issue["id"]) not in with_events:
            skip(f"easy8:{issue['id']}", f"#{issue['id']} {issue.get('subject', '')}",
                 "no comments and not newly assigned to Marek")
    for ev in events:
        fp = mail_fp(ev)
        moved = fp in fps and ev["key"] not in seen  # same mail under a new Outlook id (moved to another folder)
        if moved or ev["key"] in seen or ev.get("drip_marker") or (ev["at"] and ev["at"] < cutoff):
            res["skipped"] += 1
            if moved:
                seen.add(ev["key"])
                skip(ev["key"], ev["title"], "already known (mail moved to another folder)", ev["thread_key"])
            elif ev["key"] in seen:
                skip(ev["key"], ev["title"], "already known", ev["thread_key"])
            elif ev.get("drip_marker"):
                skip(ev["key"], ev["title"], "Drip's own comment", ev["thread_key"])
            else:
                skip(ev["key"], ev["title"], f"older than {cfg.get('max_age_days', 3)} days", ev["thread_key"])
            continue
        if ev["source"] == "easy8" and ev.get("author_id") == MAREK_ID and ev.get("notes") and \
                posted_by_approve(conn, ev["thread_key"], ev["notes"]):
            # Easy8 strips the hidden marker, so a comment Drip posted on Approve is recognised by its text instead
            res["skipped"] += 1
            seen.add(ev["key"])
            skip(ev["key"], ev["title"], "Drip's own comment", ev["thread_key"])
            continue
        open_item = conn.execute(open_q, (ev["thread_key"], *OPEN_STATES)).fetchone()
        linked = None
        task_ids = set(ev.get("linked_issue_ids") or [])
        if ev["source"] in ("mail", "teams") and not ev["from_marek"] and len(task_ids) == 1:
            # R55: a mail or Teams message about exactly one task whose card exists updates that card, no second card
            linked = conn.execute(open_q, (f"easy8:{task_ids.pop()}", *OPEN_STATES)).fetchone()
            if linked:
                open_item = linked
        at_s = iso(ev["at"]) if ev["at"] else stamp
        if ev["from_marek"]:
            if open_item and (open_item["last_event_at"] or "") < at_s:
                set_state(conn, open_item, "answered", {"by": "marek", "key": ev["key"]})
                res["answered"].append(open_item["id"])
            else:
                skip(ev["key"], ev["title"], "Marek's own message, no open card to answer"
                     if not open_item else "Marek's own message, card already newer", ev["thread_key"])
            seen.add(ev["key"])
            if fp:
                fps[fp] = iso(ev["at"])
            continue
        kind, why = classify(ev, cfg)
        if not kind:
            res["skipped"] += 1
            skip(ev["key"], ev["title"], skip_reason(why, ev), ev["thread_key"])
            continue
        if kind == "card" and not open_item and muted_event(muted_noise, ev, why):  # a rule Marek switched on with a click
            res["skipped"] += 1
            skip(ev["key"], ev["title"], "muted: you said Not mine to this sender or kind", ev["thread_key"])
            continue
        seen.add(ev["key"])
        if fp:
            fps[fp] = iso(ev["at"])
        urg = urgency_of(ev, kind)
        if open_item:
            merged = json.loads(open_item["merged_keys"] or "[]") + [ev["key"]]
            fields = {"who": ev["who"], "snippet": snippet(ev["text"]), "url": ev["url"],
                      "urgency": max(urg, open_item["urgency"]), "merged_keys": json.dumps(merged),
                      "last_event_at": at_s, "updated_at": stamp}
            if ev.get("mail_id") and not linked:  # a newer mail in the thread: the reply goes to the newest one
                fields["mail_id"] = ev["mail_id"]
            if linked:  # the task card keeps its Easy8 link; Schválit there stays an Easy8 comment (R55)
                fields.pop("url")
            to_state = open_item["state"]
            if kind == "card" and open_item["state"] in ("info", "snoozed"):
                to_state = "new"
                fields["trigger"] = why
                if needs_agent(conn, open_item):
                    fields["step_source"] = "needs_folder" if (open_item["step_source"] or "") == "needs_folder" else "pending"
            # kontrola-5: a card nobody started yet gets its step chosen again on the merged content (a thank-you
            # card with „nothing, seen“ must not keep it when a request joins); a running card keeps its session
            waits_folder = (open_item["step_source"] or "") == "needs_folder"
            if waits_folder:  # the card keeps its place; the new message joins what the step agent will read after the pick
                fields["card_facts"] = json.dumps(joined_facts(open_item, ev, at_s), ensure_ascii=False)
            resuggest = open_item["state"] in ("new", "info") and not waits_folder
            if resuggest:
                facts = joined_facts(open_item, ev, at_s)
                step, alt = suggest_step(joined_rules_event(open_item, ev, facts, bool(linked)), open_item["folder"], cfg)
                agent_on = cfg.get("step_agent", True) and os.environ.get("DRIP_AGENDA_STEP_AGENT", "1") != "0"
                fields.update(card_facts=json.dumps(facts, ensure_ascii=False),
                              suggested_step=json.dumps(step, ensure_ascii=False) if step else None,
                              alt_step=json.dumps(alt, ensure_ascii=False),
                              step_source="pending" if to_state == "new" and agent_on else "rules")
            set_state(conn, open_item, to_state, {"merged": ev["key"], "reason": why,
                                                  **({"linked_from": ev["source"]} if linked else {})}, **fields)
            if resuggest:
                log_rules_suggestion(conn, open_item["id"], step, alt)
                if to_state == "new" and not agent_on:
                    add_event(conn, open_item["id"], None, None,
                              {"method": "agent", "ok": False, "error": "agent off"}, kind="suggest")
            res["updated"].append(open_item["id"])
            continue
        # batch 1: the project is settled first. Sure = a folder, and the step agent works from it; not sure = no folder, no step
        # and no agent call until Marek picks the folder ("Which project?"). An info card asks nothing, so it just gets the best guess.
        folder, sure_how = sure_folder(fmap, ev, cfg)
        asks_folder = (cfg.get("project_first", True) is not False and kind == "card" and folder is None
                       and ev["source"] in ("easy8", "teams", "mail"))
        if folder is None and not asks_folder:
            folder = resolve_folder(fmap, ev, cfg)
        # step rules v2: a project folder = one whose Connections names the task or project (a name match is not
        # enough); a made-up test task has the test project (R54)
        ev["has_project_folder"] = bool(connections_folder(fmap, ev) or (ev.get("test_task") and folder))
        ev["client_name"] = Path(folder).name if is_client_folder(folder) else None
        step, alt = suggest_step(ev, folder, cfg)
        state = "new" if kind == "card" else "info"
        # R53: a new card waits for the step agent (the page shows "navrhuji krok"); rules v2 are stored as the fallback
        agent_on = cfg.get("step_agent", True) and os.environ.get("DRIP_AGENDA_STEP_AGENT", "1") != "0"
        source_of_step = "pending" if state == "new" and agent_on else "rules"
        facts = card_facts(ev, at_s)
        if asks_folder:
            source_of_step = "needs_folder"
            facts.update(rules_step=step, rules_alt=alt, pick_keys=pick_keys(ev), folder_why=sure_how)
            step = alt = None
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, url,
               issue_id, parent_id, project_id, chat_id, folder, client, urgency, trigger,
               suggested_step, alt_step, event_at, last_event_at, created_at, updated_at, mail_id,
               step_source, card_facts)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (ev["key"], ev["source"], ev["thread_key"], state, ev["title"], ev["who"], snippet(ev["text"]),
             ev.get("url"), ev.get("issue_id"), ev.get("parent_id"), ev.get("project_id"), ev.get("chat_id"),
             folder, int(is_client_folder(folder)), urg, why, json.dumps(step, ensure_ascii=False) if step else None,
             json.dumps(alt, ensure_ascii=False) if alt else None, at_s, at_s, stamp, stamp, ev.get("mail_id"),
             source_of_step, json.dumps(facts, ensure_ascii=False)))
        add_event(conn, cur.lastrowid, None, state, {"key": ev["key"], "reason": why, "folder": sure_how})
        if not asks_folder:
            log_rules_suggestion(conn, cur.lastrowid, step, alt)
        if state == "new" and not agent_on and not asks_folder:
            add_event(conn, cur.lastrowid, None, None, {"method": "agent", "ok": False, "error": "agent off"},
                      kind="suggest")
        res["added" if state == "new" else "info"].append(cur.lastrowid)
    ok = payload.get("sources_ok")
    sources = meta_get(conn, "sources", {})
    for src, present in (("easy8", "easy8_issues" in payload or "easy8" in payload),
                         ("teams", "teams_messages" in payload or "teams" in payload),
                         ("mail", "mail_messages" in payload)):
        flag = ok.get(src) if isinstance(ok, dict) else present
        if flag:
            sources[src] = {"fetched_at": iso(fetched)}
    meta_set(conn, "sources", sources)
    old = iso(fetched - timedelta(days=MAIL_FP_DAYS))
    meta_set(conn, "mail_fps", {k: v for k, v in fps.items() if v >= old})
    if payload.get("cursor"):
        meta_set(conn, "cursor", payload["cursor"])
    # the reasons that repeat on every run go last, so the news-worthy ones survive the cap
    # one entry per thread and reason (a task with 40 old comments is one line, "n": 40)
    grouped = {}
    for x in skips:
        g = grouped.setdefault((x["key"], x["reason"]), dict(x, n=0))
        g["n"] += 1
    quiet = ("already known", "already known (mail moved to another folder)", "not updated since the last load")
    skips = sorted(grouped.values(), key=lambda x: x["reason"] in quiet)
    add_event(conn, None, None, None, {"fetched_at": iso(fetched),
                                       "counts": {k: (len(v) if isinstance(v, list) else v) for k, v in res.items()},
                                       "sources_ok": ok, "skipped_items": skips[:SKIP_CAP],
                                       "skipped_total": len(skips)}, kind="collect")
    return res


def add_idea(conn, text: str, cfg: dict) -> dict:
    """R57 „Nápad z hlavy“ → Teď: Marek's own idea becomes a card (source idea, key idea:<uuid>). It gets its step
    like any new card (rules v2 at once, the step agent in the background, both logged, R53); Spustit goes through
    the launch preview, where Marek must pick the project folder (R48)."""
    text = (text or "").strip()
    if not text:
        raise Fail("idea needs --text", 1)
    key, at_s = f"idea:{uuid.uuid4()}", iso(now_utc())
    title = snippet(" ".join(text.split()), 90)
    # the session runs in the folder Marek picks at Spustit, so the card is treated as having a project folder
    ev = {"source": "idea", "key": key, "thread_key": key, "title": title, "who": "Marek", "text": text, "url": None,
          "has_project_folder": True, "client_name": None}
    step, alt = suggest_step(ev, None, cfg)
    facts = {"date": at_s[:10], "source": "idea", "sender": "Marek", "sender_is_person": True, "title": title,
             "url": None, "latest_text": snippet(text, 2000), "project_folder_exists": True,
             "note": "Marek's own idea, typed into the Drip Agenda. He picks the project folder when he starts it."}
    agent_on = cfg.get("step_agent", True) and os.environ.get("DRIP_AGENDA_STEP_AGENT", "1") != "0"
    conn.execute("BEGIN IMMEDIATE")
    try:
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, url, urgency, trigger,
               suggested_step, alt_step, event_at, last_event_at, created_at, updated_at, step_source, card_facts)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, "idea", key, "new", title, "Marek", snippet(text, 600), None, 1, "your idea",
             json.dumps(step, ensure_ascii=False) if step else None, json.dumps(alt, ensure_ascii=False),
             at_s, at_s, at_s, at_s, "pending" if agent_on else "rules", json.dumps(facts, ensure_ascii=False)))
        add_event(conn, cur.lastrowid, None, "new", {"key": key, "reason": "your idea"})
        log_rules_suggestion(conn, cur.lastrowid, step, alt)
        if not agent_on:
            add_event(conn, cur.lastrowid, None, None, {"method": "agent", "ok": False, "error": "agent off"},
                      kind="suggest")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": cur.lastrowid, "key": key, "step": (step or {}).get("label")}


def batch_card(conn, title: str, text: str, prompt: str) -> dict:
    """Batch 2 (decision 9): a scheduled run tells Marek on a card that a batch is finished: one waiting card with the given
    title and text and a step whose prompt is the given text. Same title = same card, in any state (a second run adds nothing)."""
    title, text, prompt = (title or "").strip(), (text or "").strip(), (prompt or "").strip()
    if not title or not text or not prompt:
        raise Fail("batch-card needs a title, a text and a prompt", 1)
    key = "batch:" + hashlib.sha1(" ".join(title.lower().split()).encode("utf-8")).hexdigest()[:16]
    at_s = iso(now_utc())
    conn.execute("BEGIN IMMEDIATE")
    try:
        row = conn.execute("SELECT id FROM agenda_items WHERE key = ?", (key,)).fetchone()
        if row:
            conn.execute("COMMIT")
            return {"ok": True, "item": row["id"], "key": key, "existed": True}
        step = {"label": "next step", "prompt": prompt, "minutes_hint": None, "rule": "batch",
                "why": "written by the run that made this card"}
        facts = {"date": at_s[:10], "source": "idea", "sender": "Drip", "sender_is_person": False, "title": title,
                 "url": None, "latest_text": snippet(text, 2000), "project_folder_exists": True,
                 "note": "A card a scheduled Drip run made to tell Marek a batch is finished. He picks the project folder when he starts it."}
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, url, urgency, trigger,
               suggested_step, alt_step, event_at, last_event_at, created_at, updated_at, step_source, card_facts)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, "idea", key, "new", snippet(title, 120), "Drip", snippet(text, 600), None, 1, "a batch is finished",
             json.dumps(step, ensure_ascii=False), None, at_s, at_s, at_s, at_s, "rules", json.dumps(facts, ensure_ascii=False)))
        add_event(conn, cur.lastrowid, None, "new", {"key": key, "reason": "a batch is finished"})
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": cur.lastrowid, "key": key, "existed": False}


CLOSED_STATES = ("approved", "answered", "dismissed", "done")


def reopen(conn, item_id: int) -> dict:
    """Batch 2 (decision 1): a closed card (posted, answered, not for me, done) goes back to new. Refused for any other state."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] not in CLOSED_STATES:
            raise Fail(f"cannot reopen an item in state {item['state']}", 1, state=item["state"],
                       message=f"The card is '{STATE_CS.get(item['state'], item['state'])}', not closed.")
        set_state(conn, item, "new", {"action": "reopen"}, reason=None, snooze_until=None,
                  last_event_at=item["last_event_at"])
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "state": "new", "from": item["state"]}


# ---------- R58: does the step agent's suggestion hold? ----------

SEEN_LABEL = "nothing, seen"


def has_score(conn, item_id) -> bool:
    return bool(conn.execute("SELECT 1 FROM agenda_events WHERE item_id = ? AND kind = 'score'", (item_id,)).fetchone())


def last_agent_suggestion(conn, item_id) -> dict:
    row = conn.execute("SELECT detail FROM agenda_events WHERE item_id = ? AND kind = 'suggest' AND "
                       "detail LIKE '%\"method\": \"agent\"%' AND detail LIKE '%\"ok\": true%' ORDER BY id DESC LIMIT 1",
                       (item_id,)).fetchone()
    return json.loads(row["detail"]) if row else {}


def prompt_diff(orig: str, text: str) -> str:
    import difflib
    d = difflib.unified_diff((orig or "").splitlines(), (text or "").splitlines(), "suggested", "Marek", lineterm="", n=0)
    return "\n".join(d)[:4000]


def step_part(text: str) -> str:
    """The step's own prompt inside the launch preview text ("Step: …" up to the blank line); the whole text if the
    preview has no such line. For "Other step" only this is kept as Marek's example (kontrola-6)."""
    m = re.search(r"^Step: (.*?)(?:\n[ \t]*\n|\Z)", text or "", re.M | re.S)
    return m.group(1).strip() if m else (text or "").strip()


def record_score(conn, item, how: str, chose: str | None = None, orig: str = "", text: str = "") -> dict | None:
    """R58: one score per card, on Marek's first decision about the step agent's suggestion. +1 = Spustit with the
    suggested step and an unchanged prompt, or „nothing, seen“ the agent suggested; -1 = Jiný krok, an edited prompt,
    or „nothing, seen“ against the suggestion (then what he chose and the prompt diff are stored)."""
    if (item["step_source"] or "") != "agent" or has_score(conn, item["id"]):
        return None
    step = json.loads(item["suggested_step"] or "{}")
    suggested = step.get("label")
    if how == "seen":
        score, chose = (1, SEEN_LABEL) if step.get("agent_step") == "nothing, seen" else (-1, SEEN_LABEL)
    elif how == "alt":
        score = -1
    else:
        edited = (text or "").strip() != (orig or "").strip()
        score, how = (-1, "edited") if edited else (1, "start")
        chose = chose or suggested
    detail = {"score": score, "how": how, "suggested": suggested, "agent_step": step.get("agent_step"),
              "prompt_version": last_agent_suggestion(conn, item["id"]).get("prompt_version")}
    if score < 0:
        detail["chose"] = chose
        if how in ("edited", "alt") and text:
            detail["prompt_diff"] = prompt_diff(orig, text) if how == "edited" else \
                prompt_diff(step.get("prompt") or "", step_part(text))
    add_event(conn, item["id"], item["state"], item["state"], detail, kind="score")
    return detail


def score_start(conn, item_id, info: dict) -> dict:
    """Called by the server when Spustit launched a session from the preview (Marek's click)."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        d = record_score(conn, item, "alt" if info.get("alt") else "start", info.get("label"),
                         str(info.get("orig") or ""), str(info.get("text") or ""))
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "score": d}


def week_start_utc() -> str:
    today = local_today()
    monday = today - timedelta(days=today.weekday())
    return iso(datetime.combine(monday, datetime.min.time()).astimezone().astimezone(timezone.utc))


def week_scores(conn, monday: date | None = None) -> dict:
    """Steps the agent suggested that Marek ran unchanged (good) of all he decided on, for the week of `monday` (default: this week,
    open-ended as before, so the sidebar line and History's number are one function)."""
    if monday is None:
        sql, args = "SELECT detail FROM agenda_events WHERE kind = 'score' AND at >= ?", (week_start_utc(),)
    else:
        sql, args = ("SELECT detail FROM agenda_events WHERE kind = 'score' AND at >= ? AND at < ?",
                     (local_day_utc(monday), local_day_utc(monday + timedelta(days=7))))
    rows = [json.loads(r["detail"]) for r in conn.execute(sql, args)]
    return {"good": sum(1 for d in rows if d.get("score", 0) > 0), "total": len(rows)}


def local_day_utc(d: date) -> str:
    """UTC instant of local midnight at the start of `d`, as the iso strings in agenda_events."""
    return iso(datetime.combine(d, datetime.min.time()).astimezone().astimezone(timezone.utc))


# ---------- history (Whole Drip C11) ----------

CLOSED_STATES = ("done", "approved", "answered", "dismissed")
SOURCE_OF = {"pomodoro": "focus", "manual": "manual", "calendar": "meetings"}


def history_monday(week: str | None) -> date:
    if not week:
        t = local_today()
        return t - timedelta(days=t.weekday())
    try:
        d = date.fromisoformat(week)
    except ValueError:
        raise Fail("week must be a date YYYY-MM-DD", 1)
    if d.weekday() != 0:
        raise Fail("week must be a Monday", 1)
    return d


def connect_ro(db: Path) -> sqlite3.Connection:
    """A connection that cannot write (History reads only)."""
    if not Path(db).exists():
        raise Fail(f"database not found: {db}")
    conn = sqlite3.connect(Path(db).resolve().as_uri() + "?mode=ro", uri=True, timeout=5.0)
    conn.row_factory = sqlite3.Row
    return conn


def history_time(conn, monday: date) -> tuple[list[dict], dict]:
    """Minutes per day (Mon..Sun, each split by source) and per source for the week, from the three places time lives: focus and manual sessions
    (breaks are not time), Review's own entries (not to-dos), and calendar meetings that are not dismissed, accepted or not: the rule of Review's tracked
    figure (src/stores/logStore.ts loadDay keeps every proposal with dismissed = 0; reviewLogic.logSummary sums them all)."""
    days = [{"focus": 0, "manual": 0, "meetings": 0} for _ in range(7)]
    src = {"focus": 0, "manual": 0, "meetings": 0}
    have = existing_tables(conn)
    first, last = monday.isoformat(), (monday + timedelta(days=6)).isoformat()

    def add(day, minutes, source):
        i = (date.fromisoformat(day) - monday).days
        if 0 <= i < 7 and minutes:
            days[i][source] += int(minutes)
            src[source] += int(minutes)

    if "pomodoro_sessions" in have:
        for r in conn.execute("""SELECT date(start_at, 'localtime') AS d, duration_minutes AS m, COALESCE(source, 'pomodoro') AS s
                                 FROM pomodoro_sessions WHERE COALESCE(source, 'pomodoro') != 'break'
                                 AND date(start_at, 'localtime') BETWEEN ? AND ?""", (first, last)):
            add(r["d"], r["m"], SOURCE_OF.get(r["s"], "focus"))
    if "adhoc_entries" in have:
        for r in conn.execute("SELECT date AS d, duration_minutes AS m FROM adhoc_entries WHERE COALESCE(is_todo, 0) = 0 "
                              "AND date BETWEEN ? AND ?", (first, last)):
            add(r["d"], r["m"], "manual")
    if "calendar_proposals" in have:
        for r in conn.execute("SELECT date AS d, duration_minutes AS m FROM calendar_proposals "
                              "WHERE COALESCE(dismissed, 0) = 0 AND date BETWEEN ? AND ?", (first, last)):
            add(r["d"], r["m"], "meetings")
    return days, src


def workday_seconds(a: datetime, b: datetime) -> float:
    """Seconds between two instants that fall on a Monday to Friday (local time): a card that came on Friday evening has not
    waited over the weekend."""
    a, b = a.astimezone(), b.astimezone()
    total, day = 0.0, a.date()
    while day <= b.date():
        if day.weekday() < 5:
            lo = max(a, datetime.combine(day, datetime.min.time()).astimezone())
            hi = min(b, datetime.combine(day + timedelta(days=1), datetime.min.time()).astimezone())
            if hi > lo:
                total += (hi - lo).total_seconds()
        day += timedelta(days=1)
    return total


def closure_of(events: list) -> tuple[str | None, str | None]:
    """(when, from_state) the card last went into done / approved / answered / dismissed and stayed there. A card that came back
    (Undo, a new message) has no closure until it closes again; an info item that was answered was never a card."""
    at, frm = None, None
    for e in events:
        if e["to_state"] in CLOSED_STATES:
            if e["from_state"] not in CLOSED_STATES:
                at, frm = (None, None) if e["from_state"] == "info" else (e["at"], e["from_state"])
        else:
            at, frm = None, None
    return at, frm


def card_time(conn, item_id) -> tuple[int, int]:
    """(minutes, focus sessions) of the card: focus sessions joined by agenda_links plus the time Marek logged on it (its 'time'
    events; a time_entry link counts only when no such event says it already)."""
    have = existing_tables(conn)
    focus_m = sessions = 0
    if "agenda_links" not in have:  # a database before C2: no links yet, only the time events count
        have = have - {"pomodoro_sessions", "adhoc_entries"}
    if "pomodoro_sessions" in have:
        r = conn.execute("""SELECT COALESCE(SUM(s.duration_minutes), 0) AS m, COUNT(s.id) AS n FROM agenda_links l
                            JOIN pomodoro_sessions s ON s.id = l.ref WHERE l.item_id = ? AND l.kind = 'focus_session'
                            AND COALESCE(s.source, 'pomodoro') != 'break'""", (item_id,)).fetchone()
        focus_m, sessions = int(r["m"]), int(r["n"])
    logged, have_event = 0, False
    for r in conn.execute("SELECT detail FROM agenda_events WHERE item_id = ? AND kind = 'time'", (item_id,)):
        have_event = True
        logged += int(((json.loads(r["detail"] or "{}") or {}).get("time") or {}).get("minutes") or 0)
    if not have_event and "adhoc_entries" in have:
        r = conn.execute("""SELECT COALESCE(SUM(a.duration_minutes), 0) AS m FROM agenda_links l JOIN adhoc_entries a ON a.id = l.ref
                            WHERE l.item_id = ? AND l.kind = 'time_entry'""", (item_id,)).fetchone()
        logged = int(r["m"])
    return focus_m + logged, sessions


def outcome_words(item, final: str, frm: str | None, had_approved: bool, sessions: int, minutes: int) -> str:
    src = item["source"]
    if had_approved or final == "approved":
        return {"easy8": "Approved, posted to Easy8", "mail": "Approved, Outlook draft made"}.get(src, "Approved")
    if sessions:
        return f"Focus, {sessions} session{'s' if sessions != 1 else ''}"
    if final == "answered":
        if item["session_id"]:
            return "Answered in the session"
        return {"teams": "Answered in Teams", "mail": "Answered by mail", "easy8": "Answered in Easy8"}.get(src, "Answered")
    if final == "dismissed":
        return "Dropped from Later" if frm == "snoozed" else "Not for me"
    return f"Done, {fmt_minutes(minutes)} logged" if minutes else "Done, no time logged"


def history_closed(conn, monday: date) -> list[dict]:
    """The cards that closed in the week, newest first, each once, with the outcome in words."""
    lo, hi = local_day_utc(monday), local_day_utc(monday + timedelta(days=7))
    out = []
    q = ",".join("?" * len(CLOSED_STATES))
    for item in conn.execute(f"SELECT * FROM agenda_items WHERE state IN ({q})", CLOSED_STATES).fetchall():
        events = conn.execute("SELECT from_state, to_state, at FROM agenda_events WHERE item_id = ? AND kind = 'state' "
                              "AND to_state IS NOT NULL ORDER BY id", (item["id"],)).fetchall()
        at, frm = closure_of(events)
        if not at or not (lo <= at < hi):
            continue
        minutes, sessions = card_time(conn, item["id"])
        first = next((e["at"] for e in events if e["from_state"] in ("new", "waiting") and e["to_state"] != e["from_state"]), at)
        start, acted = parse_time(item["created_at"]), parse_time(first)
        out.append({"id": item["id"], "title": item["title"], "source": item["source"], "task_id": item["issue_id"],
                    "state": item["state"], "outcome": outcome_words(item, item["state"], frm, any(e["to_state"] == "approved" for e in events), sessions, minutes),
                    "minutes": minutes, "closed_at": at,
                    "waited": bool(start and acted and workday_seconds(start, acted) > 86400)})
    out.sort(key=lambda c: (c["closed_at"], c["id"]), reverse=True)
    return out


def history_view(conn, week: str | None = None) -> dict:
    """GET /api/history: one week, read only. Logged = tracked time from every source (the same rows Review lists); closed =
    cards that went into done, approved, answered or dismissed in the week."""
    monday = history_monday(week)
    this_monday = local_today() - timedelta(days=local_today().weekday())
    days, sources = history_time(conn, monday)
    closed = history_closed(conn, monday) if "agenda_items" in existing_tables(conn) and "agenda_events" in existing_tables(conn) else []
    scores = week_scores(conn, monday) if "agenda_events" in existing_tables(conn) else {"good": 0, "total": 0}
    return {"ok": True, "week": monday.isoformat(), "prev": (monday - timedelta(days=7)).isoformat(),
            "next": (monday + timedelta(days=7)).isoformat() if monday < this_monday else None,
            "totals": {"logged_minutes": sum(sum(d.values()) for d in days), "cards_closed": len(closed), "steps_run_unchanged": scores,
                       "waited_over_day": sum(c["waited"] for c in closed)},
            "days": [{"date": (monday + timedelta(days=i)).isoformat(), "minutes": sum(d.values()), **d} for i, d in enumerate(days)],
            "sources": sources, "closed": closed}


KEYWORD = re.compile(r"[a-z0-9]{4,}")


def card_words(facts: dict) -> set:
    task = facts.get("task") or {}
    return set(KEYWORD.findall(norm_text(f"{facts.get('title') or ''} {task.get('subject') or ''} "
                                         f"{facts.get('latest_text') or ''}")))


def similarity(a: dict, b: dict) -> float:
    """R58: how alike two cards are: source, tracker, keywords, sender."""
    ta, tb = (a.get("task") or {}).get("tracker"), (b.get("task") or {}).get("tracker")
    wa, wb = card_words(a), card_words(b)
    return (2.0 * (a.get("source") == b.get("source")) + 1.5 * bool(ta and ta == tb)
            + 3.0 * (len(wa & wb) / len(wa | wb) if wa and wb else 0.0)
            + 1.0 * bool(a.get("sender") and a.get("sender") == b.get("sender")))


def agent_examples(conn, item_id, limit: int = 5, days: int = 60) -> list[str]:
    """R58: the 5 most similar recent -1 cards, each as „card → suggested → Marek chose“, for the agent's input."""
    item = get_item(conn, item_id)
    facts = json.loads(item["card_facts"] or "{}")
    since = iso(now_utc() - timedelta(days=days))
    cand = []
    for r in conn.execute("""SELECT e.detail, i.card_facts FROM agenda_events e JOIN agenda_items i ON i.id = e.item_id
                             WHERE e.kind = 'score' AND e.at >= ? AND e.item_id != ? ORDER BY e.id DESC""",
                          (since, item_id)).fetchall():
        d = json.loads(r["detail"])
        if d.get("score", 0) >= 0:
            continue
        f = json.loads(r["card_facts"] or "{}")
        sim = similarity(facts, f)
        if sim <= 2.0:  # the same source alone is not similar enough
            continue
        task = f.get("task") or {}
        what = f"{f.get('source')}{' ' + str(task.get('tracker')) if task.get('tracker') else ''}, " \
               f"{f.get('sender') or '?'}: \"{snippet(f.get('title') or '', 90)}\" – \"{snippet(f.get('latest_text') or '', 220)}\""
        how = {"alt": "chose another step", "edited": "kept the step but edited the prompt",
               "seen": "marked it „nothing, seen“"}.get(d.get("how"), d.get("how"))
        ex = f"{what} → suggested {d.get('suggested')} → Marek {how}: {d.get('chose')}"
        if d.get("reason"):
            ex += f" because: \"{snippet(d['reason'], 300)}\""
        if d.get("prompt_diff"):
            added = [ln[1:].strip() for ln in d["prompt_diff"].splitlines() if ln.startswith("+") and not ln.startswith("+++")]
            if added:
                ex += f" (his prompt: \"{snippet(' '.join(added), 300)}\")"
        cand.append((sim, ex))
    cand.sort(key=lambda x: -x[0])
    return [ex for _, ex in cand[:limit]]


# ---------- R58: lessons for the agent (prepared; off unless config agent_lessons is true) ----------

def lessons_file() -> Path:
    return DATA / "agent-lessons.json"


def load_lessons() -> dict:
    try:
        return json.loads(lessons_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def lessons_on(cfg: dict) -> bool:
    return bool(cfg.get("agent_lessons", False))


def week_minus_cards(conn, days: int = 7) -> list[dict]:
    since = iso(now_utc() - timedelta(days=days))
    out = []
    for r in conn.execute("""SELECT e.detail, i.card_facts FROM agenda_events e JOIN agenda_items i ON i.id = e.item_id
                             WHERE e.kind = 'score' AND e.at >= ?""", (since,)):
        d = json.loads(r["detail"])
        if d.get("score", 0) < 0:
            out.append({"card": json.loads(r["card_facts"] or "{}"), **d})
    return out


def propose_lessons(conn, lessons, cfg: dict) -> dict:
    """A weekly session proposed (at most 3) lessons: they wait on a card "Lessons for the agent"; Schválit = Marek's ok."""
    if not lessons_on(cfg):
        raise Fail("agent lessons are off (config agent_lessons)", 1)
    from_cards = []
    if isinstance(lessons, dict):  # the daily run: {"lessons": [...], "cards": [item ids the rules came from]}
        from_cards = [int(x) for x in lessons.get("cards") or [] if str(x).isdigit()][:20]
        lessons = lessons.get("lessons") or []
    lessons = [" ".join(str(x).split()) for x in lessons if str(x).strip()][:3]
    if not lessons:
        return {"ok": True, "item": None}
    key, at_s = f"lesson:{local_today().isoformat()}", iso(now_utc())
    text = "\n".join(f"- {x}" for x in lessons)
    conn.execute("BEGIN IMMEDIATE")
    try:
        if conn.execute("SELECT 1 FROM agenda_items WHERE key = ?", (key,)).fetchone():
            conn.execute("ROLLBACK")
            return {"ok": True, "item": None, "already": True}
        h = draft_hash(text)
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, urgency, trigger,
               draft_text, draft_hash, event_at, last_event_at, created_at, updated_at, step_source)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, "lesson", key, "waiting", "Lessons for the agent", "Drip", f"{len(lessons)} lessons from this week's -1 cards",
             0, "weekly lessons", text, h, at_s, at_s, at_s, at_s, "rules"))
        add_event(conn, cur.lastrowid, None, "waiting", {"lessons": lessons, "cards": from_cards})
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": cur.lastrowid, "hash": h}


DAILY_HOUR = 7


def daily_gather(conn, cfg: dict) -> dict:
    """The daily lessons run, step one (the server calls it on a poll): due once per local day, from 07:00, only
    while config agent_lessons is on. Returns what is new since the last run (-1 cards with a reason, card notes); the
    day is marked done at once, with or without anything new, so a day never runs twice."""
    if not lessons_on(cfg):
        return {"ok": True, "due": False, "why": "agent lessons are off"}
    now = now_utc()
    today = local_today().isoformat()
    if now.astimezone().hour < DAILY_HOUR or meta_get(conn, "daily_lessons_day") == today:
        return {"ok": True, "due": False}
    since = meta_get(conn, "daily_lessons_at") or iso(now - timedelta(days=1))
    cards, notes, noise = [], [], []
    for r in conn.execute("""SELECT e.kind, e.item_id, e.detail, i.title, i.card_facts FROM agenda_events e JOIN agenda_items i ON i.id = e.item_id
                             WHERE e.at > ? AND e.kind IN ('score', 'state') ORDER BY e.id""", (since,)):
        d = json.loads(r["detail"] or "{}")
        if r["kind"] == "score" and d.get("score", 0) < 0 and d.get("reason"):
            f = json.loads(r["card_facts"] or "{}")
            cards.append({"id": r["item_id"], "card": f"{f.get('source')}, {f.get('sender') or '?'}: \"{snippet(f.get('title') or '', 120)}\" - "
                                  f"\"{snippet(f.get('latest_text') or '', 300)}\"",
                          "suggested": d.get("suggested"), "chose": d.get("chose"), "reason": d["reason"]})
        elif r["kind"] == "state" and d.get("feedback") and not d.get("reason"):
            notes.append(f"{snippet(r['title'] or '', 80)}: {snippet(d['feedback'], 300)}")
        elif r["kind"] == "state" and d.get("notmine"):  # batch 1: "Not mine" is an example of noise for the lessons run
            f = json.loads(r["card_facts"] or "{}")
            noise.append(f"{f.get('source')}, {f.get('sender') or '?'}: \"{snippet(f.get('title') or '', 120)}\" - "
                         f"\"{snippet(f.get('latest_text') or '', 300)}\"")
    conn.execute("BEGIN IMMEDIATE")
    meta_set(conn, "daily_lessons_day", today)
    meta_set(conn, "daily_lessons_at", iso(now))
    conn.execute("COMMIT")
    return {"ok": True, "due": bool(cards or notes or noise), "cards": cards, "feedback": notes, "noise": noise}


# ---------- Drip feedback notes: the daily prep ----------

FEEDBACK_LIST = "Drip feedback"


def drip_repo() -> Path:
    """The Drip checkout the prep runs read (cwd of the claude call); a test points it at a scratch folder."""
    return Path(os.environ.get("DRIP_V2_REPO_DIR") or WORK_ROOT / "Drip/productivity-agent-drip")


def feedback_items(conn) -> list:
    """Open Backlog items of list "Drip feedback" that have no prepared card yet (a card of source drip joined by a
    plan_item link, in any state: a card Marek dropped is not prepared again), oldest first."""
    try:
        rows = conn.execute("""SELECT i.id, i.title, i.description FROM list_items i JOIN lists l ON l.id = i.list_id
                               WHERE lower(l.name) = lower(?) AND COALESCE(l.archived, 0) = 0 AND COALESCE(i.archived, 0) = 0
                               AND COALESCE(i.completed, 0) = 0 ORDER BY i.created_at, i.rowid""", (FEEDBACK_LIST,)).fetchall()
    except sqlite3.OperationalError:  # a scratch DB without Drip's list tables
        return []
    return [r for r in rows if not conn.execute(
        "SELECT 1 FROM agenda_links k JOIN agenda_items a ON a.id = k.item_id WHERE k.kind = 'plan_item' AND k.ref = ? "
        "AND a.source = 'drip'", (r["id"],)).fetchone()]


def feedback_card(conn, plan_item: str, note: str, files: list[str], diag: dict | None, error: str = "") -> int:
    """One card in Waiting on you for a feedback note: its prepared diagnosis and plan (or "prep failed" with the note),
    a build step with the ready prompt, joined to the Backlog item. Nothing runs until Marek's Run step."""
    import feedback_prep as fp
    at_s = iso(now_utc())
    key = f"drip-fix:{plan_item}"
    title = (f"Drip fix: {note[:70]}" if diag else f"Drip fix: prep failed, {note[:55]}").strip()
    text = fp.body(note, diag, error)
    step = {"label": "build fix", "prompt": fp.build_prompt(note, diag), "minutes_hint": None, "rule": "feedback",
            "why": "prepared from your feedback note" if diag else "prep failed; the note is still yours to fix"}
    alt = {"label": "other prompt", "prompt": f"Drip feedback note:\n{note}", "minutes_hint": None}
    facts = {"date": at_s[:10], "source": "drip", "sender": "Drip feedback", "sender_is_person": False, "title": title,
             "url": None, "latest_text": text[:6000], "project_folder_exists": True,
             "note": "Prepared from a feedback note (read only); Marek starts the build himself.",
             "screenshots": files}
    conn.execute("BEGIN IMMEDIATE")
    try:
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, url, folder, client, urgency,
               trigger, suggested_step, alt_step, event_at, last_event_at, created_at, updated_at, step_source, card_facts)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, "drip", key, "new", title, "Drip feedback", snippet(text, 600), None, str(WORK_ROOT / "Drip"), 0, 1,
             "your feedback note", json.dumps(step, ensure_ascii=False), json.dumps(alt, ensure_ascii=False),
             at_s, at_s, at_s, at_s, "rules", json.dumps(facts, ensure_ascii=False)))
        add_event(conn, cur.lastrowid, None, "new", {"key": key, "reason": "feedback note prepared" if diag else "prep failed",
                                                     **({"error": error} if error else {})})
        conn.execute("INSERT OR IGNORE INTO agenda_links(item_id, kind, ref, detail, at) VALUES (?,?,?,?,?)",
                     (cur.lastrowid, "plan_item", plan_item, "{}", at_s))
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return cur.lastrowid


def feedback_run_one(note: str, files: list[str]) -> tuple[dict | None, str]:
    """One read-only claude run for one note (no database here, so two can run at once): (diagnosis, error)."""
    import feedback_prep as fp
    shots = str(shots_dir()) if files else None
    cwd = drip_repo()
    try:
        p = subprocess.run(fp.command_line(claude_bin(), note, files, shots), capture_output=True, text=True,
                           timeout=fp.TIMEOUT_S, cwd=str(cwd))
    except subprocess.TimeoutExpired:
        return None, f"no answer in {fp.TIMEOUT_S // 60} min"
    except OSError as e:
        return None, f"claude did not start: {e}"
    if p.returncode != 0:
        return None, f"claude exit {p.returncode}: {(p.stderr or p.stdout)[-160:]}"
    diag = fp.parse(p.stdout)
    return (diag, "") if diag else (None, "the answer was not the expected JSON")


def feedback_prep(conn, cfg: dict, force: bool = False) -> dict:
    """The daily prep (the server starts it on its first poll after 07:00; `feedback-prep --now` runs it at once, for the
    catch-up right after an install): every open "Drip feedback" item with no card gets one read-only run, at most 5 notes a
    local day and 2 runs at once. A failed run leaves the note for the next day; the second failure makes a "prep failed"
    card carrying the note, so nothing is lost. Never edits a file."""
    import feedback_prep as fp
    from concurrent.futures import ThreadPoolExecutor
    if cfg.get("feedback_prep") is not True:  # batch 1 (30 Nov): notes no longer become cards; switch on only by config
        return {"ok": True, "prepared": 0, "why": "off"}
    now = now_utc()
    if not force and now.astimezone().hour < DAILY_HOUR:
        return {"ok": True, "prepared": 0, "why": "before 07:00"}
    today = local_today().isoformat()
    st = meta_get(conn, "feedback_prep", {}) or {}
    if st.get("day") != today:
        st["day"], st["n"] = today, 0
    st.setdefault("items", {})
    room = fp.MAX_PER_DAY if force else max(0, fp.MAX_PER_DAY - int(st.get("n") or 0))
    todo = []
    for r in feedback_items(conn):
        seen = st["items"].get(r["id"]) or {}
        if seen.get("day") == today and not force:  # tried today and failed: the next day
            continue
        todo.append(r)
    todo = todo[:room]
    jobs = [(r, *fp.split_description(r["description"], r["title"])) for r in todo]
    with ThreadPoolExecutor(max_workers=fp.WORKERS) as pool:
        results = list(pool.map(lambda j: feedback_run_one(j[1], j[2]), jobs))
    made, failed = [], []
    for (r, note, files), (diag, err) in zip(jobs, results):
        if diag:
            made.append(feedback_card(conn, r["id"], note, files, diag))
            st["items"].pop(r["id"], None)
            continue
        tries = int((st["items"].get(r["id"]) or {}).get("tries") or 0) + 1
        st["items"][r["id"]] = {"tries": tries, "day": today, "error": err}
        failed.append(r["id"])
        if tries >= fp.TRIES:
            made.append(feedback_card(conn, r["id"], note, files, None, err))
            st["items"].pop(r["id"], None)
    st["n"] = int(st.get("n") or 0) + len(jobs)
    conn.execute("BEGIN IMMEDIATE")
    meta_set(conn, "feedback_prep", st)
    conn.execute("COMMIT")
    return {"ok": True, "prepared": len(jobs), "cards": made, "failed": failed}


def sync_feedback_cards(conn):
    """Every /api/now: a feedback card follows its Backlog item. Item done in the plan -> the card is done; item deleted
    or removed -> the card leaves Waiting on you (dismissed, event "plan item gone")."""
    try:
        for r in conn.execute("SELECT * FROM agenda_items WHERE source = 'drip' AND state IN ('new', 'waiting')").fetchall():
            st = plan_state(conn, r["id"])
            if st and st[0] == "open":
                continue
            if st:
                set_state(conn, r, "done", {"note": "done in plan", "plan_item": st[1]["id"]})
            else:
                set_state(conn, r, "dismissed", {"note": "plan item gone"})
    except sqlite3.OperationalError:
        return


def plan_session(conn, plan_item: str, cfg: dict) -> dict:
    """Session on a Backlog item (Marek's click on the item): the item gets an Agenda card to launch from, joined by a
    plan_item link, put aside the way Later does (state snoozed, no date), so it shows only as the item's row until
    the session runs. A second call reuses the item's open card (a card the feedback prep made, or the one made before).
    Folder: list "Drip feedback" -> Work/Drip; else the folder Drip resolves for the item (its task, its list or its
    title); else none, and Marek picks in the launch panel (R48)."""
    row = conn.execute("""SELECT i.id, i.title, i.description, i.task_id AS item_task, COALESCE(i.completed, 0) AS completed,
                          COALESCE(i.archived, 0) AS archived, l.name AS list_name, l.task_id AS list_task
                          FROM list_items i JOIN lists l ON l.id = i.list_id WHERE i.id = ?""", (plan_item,)).fetchone()
    if not row or row["completed"] or row["archived"]:
        raise Fail("The Backlog item is gone or already done.", 1)
    q = ",".join("?" * len(OPEN_STATES))
    old = conn.execute(f"""SELECT a.id FROM agenda_links k JOIN agenda_items a ON a.id = k.item_id WHERE k.kind = 'plan_item'
                           AND k.ref = ? AND a.state IN ({q}) ORDER BY a.id DESC LIMIT 1""", (plan_item, *OPEN_STATES)).fetchone()
    if old:
        return {"ok": True, "card": old["id"], "created": False}
    root = work_root()
    task = row["list_task"] or row["item_task"]
    if (row["list_name"] or "").lower() == FEEDBACK_LIST.lower():
        f = root / "Drip"
        folder = str(f) if f.is_dir() else None
    else:
        ev = {"issue_id": int(task) if task and str(task).isdigit() else None, "source": "plan",
              "title": f"{row['list_name'] or ''} {row['title'] or ''}"}
        folder = resolve_folder(folder_map(conn), ev, cfg)
    title = " ".join((row["title"] or "").split())[:90] or "Backlog item"
    desc = (row["description"] or "").strip()
    text = f"{title}\n\n{desc}" if desc else title
    at_s = iso(now_utc())
    key = f"plan-session:{plan_item}:{uuid.uuid4().hex[:6]}"
    step = {"label": "session", "prompt": text, "minutes_hint": None, "rule": "backlog",
            "why": "started from a Backlog item"}
    alt = {"label": "other prompt", "prompt": text, "minutes_hint": None}
    facts = {"date": at_s[:10], "source": "plan", "sender": row["list_name"], "sender_is_person": False, "title": title,
             "url": None, "latest_text": snippet(text, 2000), "project_folder_exists": bool(folder),
             "note": "A Backlog item Marek started a session on."}
    conn.execute("BEGIN IMMEDIATE")
    try:
        cur = conn.execute(
            """INSERT INTO agenda_items (key, source, thread_key, state, title, who, snippet, url, folder, client, urgency,
               trigger, suggested_step, alt_step, event_at, last_event_at, created_at, updated_at, step_source, card_facts,
               snooze_until) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, "plan", key, "snoozed", title, row["list_name"] or "Backlog", snippet(desc or title, 600), None, folder,
             int(is_client_folder(folder)), 0, "your Backlog item", json.dumps(step, ensure_ascii=False),
             json.dumps(alt, ensure_ascii=False), at_s, at_s, at_s, at_s, "rules", json.dumps(facts, ensure_ascii=False), None))
        add_event(conn, cur.lastrowid, None, "snoozed", {"key": key, "reason": "session from a Backlog item"})
        conn.execute("INSERT OR IGNORE INTO agenda_links(item_id, kind, ref, detail, at) VALUES (?,?,?,?,?)",
                     (cur.lastrowid, "plan_item", plan_item, "{}", at_s))
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "card": cur.lastrowid, "created": True, "folder": folder}


def feedback_item_done(conn, card_id: int):
    """A feedback card Marek marked done: its Backlog item is done too (through drip_plan.py, the one writer)."""
    st = plan_state(conn, card_id)
    if st and st[0] == "open":
        try:
            plan_run(conn, ["done", st[1]["id"]])
        except Fail:
            pass


def apply_lessons(conn, item_id, given_hash) -> dict:
    """Marek's ok on "Lessons for the agent": the lessons go into the agent's prompt as a new version; the version
    before is kept for a rollback."""
    import step_agent as sa
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] != "waiting" or item["draft_hash"] != given_hash:
            raise Fail("the lessons changed or are already applied; reload the page", 1)
        new = [ln[2:].strip() for ln in (item["draft_text"] or "").splitlines() if ln.startswith("- ")]
        cur = load_lessons()
        nxt = {"version": int(cur.get("version") or 0) + 1, "lessons": (cur.get("lessons") or []) + new,
               "since": iso(now_utc()), "previous": {k: cur.get(k) for k in ("version", "lessons", "since")} if cur else None}
        nxt["prompt_version"] = sa.prompt_version(nxt)
        lessons_file().write_text(json.dumps(nxt, ensure_ascii=False, indent=1), encoding="utf-8")
        set_state(conn, item, "done", {"lessons_version": nxt["version"], "prompt_version": nxt["prompt_version"]})
        add_event(conn, item_id, "done", "done", {"action": "lessons applied"}, kind="notime")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "state": "done", "version": nxt["version"]}


def success_rate(conn, prompt_version: str | None, since: str, until: str | None = None) -> tuple[int, int]:
    rows = [json.loads(r["detail"]) for r in conn.execute(
        "SELECT detail FROM agenda_events WHERE kind = 'score' AND at >= ? AND at < ?", (since, until or "9999"))]
    rows = [d for d in rows if d.get("prompt_version") == prompt_version]
    return sum(1 for d in rows if d.get("score", 0) > 0), len(rows)


def check_rollback(conn, cfg: dict, min_cards: int = 5) -> dict:
    """Weekly: if the current lessons version's success (last 7 days) is lower than the previous version's in its
    last week, the previous version comes back."""
    import step_agent as sa
    cur = load_lessons()
    prev = cur.get("previous")
    if not lessons_on(cfg) or not prev or not cur.get("since"):
        return {"ok": True, "rolled_back": False}
    now = now_utc()
    g1, n1 = success_rate(conn, sa.prompt_version(cur), iso(now - timedelta(days=7)))
    since = parse_time(cur["since"])
    g0, n0 = success_rate(conn, sa.prompt_version(prev), iso(since - timedelta(days=7)), cur["since"])
    if n1 < min_cards or n0 < min_cards or g1 / n1 >= g0 / n0:
        return {"ok": True, "rolled_back": False, "current": [g1, n1], "previous": [g0, n0]}
    back = dict(prev, since=iso(now), previous=None, rolled_back_from=cur.get("version"))
    back["prompt_version"] = sa.prompt_version(back)
    lessons_file().write_text(json.dumps(back, ensure_ascii=False, indent=1), encoding="utf-8")
    add_event(conn, None, None, None, {"rolled_back_from": cur.get("version"), "to": prev.get("version"),
                                       "current": [g1, n1], "previous": [g0, n0]}, kind="lessons")
    return {"ok": True, "rolled_back": True, "current": [g1, n1], "previous": [g0, n0]}


# ---------- now ----------

def fmt_minutes(m: int) -> str:
    h, mm = divmod(int(m), 60)
    return " ".join(p for p in (f"{h} h" if h else "", f"{mm} min" if mm or not h else "") if p)


def last_time(conn, task_id) -> str | None:
    """Time already in Drip on this Easy8 task (sessions + entries), e.g. '2 h 15 min, naposledy 25. 11.'"""
    real = os.environ.get("DRIP_V2_LOG_DB")  # MVP v2: read Drip's real DB (read-only), not the stale copy
    if real and Path(real).exists():
        conn = sqlite3.connect(f"file:{real}?mode=ro", uri=True, timeout=5.0)
        conn.row_factory = sqlite3.Row
    if not task_id or not {"pomodoro_sessions", "adhoc_entries"} <= existing_tables(conn):
        return None
    t = str(task_id)
    row = conn.execute(
        """SELECT SUM(m) AS total, MAX(d) AS last FROM (
             SELECT duration_minutes AS m, date(start_at, 'localtime') AS d FROM pomodoro_sessions
               WHERE task_id = ? AND COALESCE(source, 'pomodoro') != 'break'
             UNION ALL
             SELECT duration_minutes, date FROM adhoc_entries WHERE task_id = ? AND COALESCE(is_todo, 0) = 0)""",
        (t, t)).fetchone()
    if not row or not row["total"]:
        return None
    d = date.fromisoformat(row["last"][:10])
    return f"{fmt_minutes(row['total'])}, naposledy {d.day}. {d.month}."


def focus_today(conn, item_id) -> tuple[int, int]:
    """Minutes and sessions of focus saved today on this card (agenda_links 'focus_session' → pomodoro_sessions)."""
    try:
        row = conn.execute(
            """SELECT COALESCE(SUM(s.duration_minutes), 0) AS m, COUNT(s.id) AS n FROM agenda_links l
               JOIN pomodoro_sessions s ON s.id = l.ref
               WHERE l.item_id = ? AND l.kind = 'focus_session' AND COALESCE(s.source, 'pomodoro') != 'break'
                 AND date(s.start_at, 'localtime') = ?""", (item_id, local_today().isoformat())).fetchone()
    except sqlite3.OperationalError:  # a scratch DB without Drip's tables, or before the first init
        return 0, 0
    return int(row["m"]), int(row["n"])


def state_since(conn, r) -> str:
    """When the card last changed state (a real transition, not a merged message or a note); creation time if none."""
    e = conn.execute("SELECT at FROM agenda_events WHERE item_id = ? AND kind = 'state' AND to_state IS NOT NULL "
                     "AND from_state IS NOT to_state ORDER BY id DESC LIMIT 1", (r["id"],)).fetchone()
    return e["at"] if e else r["created_at"]


def draft_version(conn, item_id) -> int:
    """How many drafts the card has had (the agent's first one is 1, each of Marek's edits adds one)."""
    return conn.execute("SELECT COUNT(*) FROM agenda_events WHERE item_id = ? AND kind = 'state' "
                        "AND detail LIKE '%\"draft_hash\"%'", (item_id,)).fetchone()[0]


def card_out(conn, r) -> dict:
    folder = r["folder"]
    out = {"id": r["id"], "source": r["source"], "title": r["title"], "who": r["who"], "snippet": r["snippet"],
           "url": r["url"], "folder": folder, "folder_label": Path(folder).name if folder else None,
           "client": bool(r["client"]), "urgency": r["urgency"], "trigger": r["trigger"],
           "suggested_step": json.loads(r["suggested_step"]) if r["suggested_step"] else None,
           "alt_step": json.loads(r["alt_step"]) if r["alt_step"] else None,
           "state": r["state"], "session_id": r["session_id"], "task_id": r["issue_id"],
           "parent_id": r["parent_id"], "project_id": r["project_id"],
           "reason": r["reason"], "draft": None, "created_at": r["event_at"] or r["created_at"],
           "collected_at": r["created_at"],
           "mail_id": r["mail_id"] if "mail_id" in r.keys() else None,
           "out_link": r["out_link"] if "out_link" in r.keys() else None,
           "step_source": r["step_source"] if "step_source" in r.keys() else None,
           "facts": json.loads(r["card_facts"]) if "card_facts" in r.keys() and r["card_facts"] else None,
           "last_time": last_time(conn, r["issue_id"]),
           "connection_task": None if r["issue_id"] else (folder_task(folder) or picked_task(conn, folder)),
           "state_since": state_since(conn, r)}
    out["focus_minutes_today"], out["focus_sessions_today"] = focus_today(conn, r["id"])
    out["plan"] = plan_of(conn, r["id"])
    out["snooze_until"] = r["snooze_until"] if "snooze_until" in r.keys() else None
    if r["state"] == "approved" and r["draft_text"] is not None:  # the finish screen says what the post changed
        out["posted"] = {"assignee_name": r["draft_assignee_name"], "status_name": r["draft_status_name"]}
    out["shadow"] = shadow_of(conn, r)
    if r["draft_text"] is not None and r["state"] in ("waiting", "approving", "approve_failed"):
        out["draft"] = {"text": r["draft_text"], "hash": r["draft_hash"],
                        "assignee_id": r["draft_assignee_id"], "assignee_name": r["draft_assignee_name"],
                        "status_id": r["draft_status_id"], "status_name": r["draft_status_name"],
                        "version": draft_version(conn, r["id"])}
        if r["source"] in ("teams", "idea"):  # „Kopírovat text“ copies this: Teams shows Markdown as ** (kontrola-5)
            out["draft"]["plain"] = md_to_plain(r["draft_text"])
    if r["source"] == "lesson":  # the cards the rules came from (the daily run stores their ids)
        ev = conn.execute("SELECT detail FROM agenda_events WHERE item_id = ? AND kind = 'state' ORDER BY id LIMIT 1",
                          (r["id"],)).fetchone()
        ids = [int(x) for x in (json.loads(ev["detail"]).get("cards") or [])] if ev else []
        out["lesson_cards"] = [{"id": x["id"], "title": x["title"]} for x in (conn.execute(
            f"SELECT id, title FROM agenda_items WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall() if ids else [])]
    return out


def wake_snoozed(conn):
    today = local_today().isoformat()
    for r in conn.execute("SELECT * FROM agenda_items WHERE state = 'snoozed' AND COALESCE(snooze_until, '') != '' "
                          "AND snooze_until <= ?", (today,)).fetchall():
        back = "waiting" if r["draft_text"] is not None else "new"
        set_state(conn, r, back, {"woke": today})


def shadow_lines(conn, cards: list[dict]) -> None:
    """`shadow_line` on every waiting card while the shadow is on: what it does with this card (from the same decide()
    and run state the server's governor uses). Off: the key is absent and the screen draws nothing."""
    if not meta_get(conn, "shadow_on", False):
        return
    st = {"on": True}
    since = meta_get(conn, "shadow_since")
    sm = sh.summarize(shadow_events(conn, 30), now_utc(), meta_get(conn, "shadow_hold_until"))
    for c in cards:
        seen = c.get("shadow") or {}
        line = sh.status_line(c, st, sm, since, "draft" in seen, "flag" in seen)
        if line:
            c["shadow_line"] = line


def now_view(conn, cfg: dict) -> dict:
    wake_snoozed(conn)
    sync_archived_cards(conn)
    sync_plan(conn)
    sync_feedback_cards(conn)
    q = ",".join("?" * len(CARD_STATES))
    cards = [card_out(conn, r) for r in conn.execute(
        f"SELECT * FROM agenda_items WHERE state IN ({q})", CARD_STATES).fetchall()]
    cards.sort(key=lambda c: (not c["client"], -c["urgency"], c["created_at"] or ""))
    since = iso(now_utc() - timedelta(days=cfg.get("info_days", 3)))
    info = [card_out(conn, r) for r in conn.execute(
        "SELECT * FROM agenda_items WHERE state = 'info' AND last_event_at >= ? ORDER BY last_event_at DESC",
        (since,)).fetchall()]
    # Finished cards (approved, answered by Marek, Hotovo) wait for a time entry or "Bez času" for info_days.
    # An item answered while it was only "pro info" was never a card and asks nothing.
    t = ",".join("?" * len(TIME_STATES))
    to_log = [card_out(conn, r) for r in conn.execute(
        f"""SELECT * FROM agenda_items i WHERE state IN ({t}) AND updated_at >= ?
            AND NOT EXISTS (SELECT 1 FROM agenda_events e WHERE e.item_id = i.id AND e.kind IN ('time', 'notime'))
            AND NOT EXISTS (SELECT 1 FROM agenda_events e WHERE e.item_id = i.id AND e.to_state = 'answered'
                            AND e.from_state = 'info')
            ORDER BY updated_at DESC""", (*TIME_STATES, since)).fetchall()]
    # Logged today: the card stays as one line „Zapsáno N min → Review“ (Marek, deník ř. 49: „klikl jsem na 30 min a
    # rovnou to zmizelo“) until a history view exists.
    midnight = datetime.combine(local_today(), datetime.min.time()).astimezone().astimezone(timezone.utc)
    logged = []
    for r in conn.execute(
            """SELECT i.id, i.title, i.source, e.at, e.detail FROM agenda_events e JOIN agenda_items i ON i.id = e.item_id
               WHERE e.kind = 'time' AND e.at >= ? ORDER BY e.at DESC""", (iso(midnight),)).fetchall():
        t = (json.loads(r["detail"] or "{}") or {}).get("time") or {}
        logged.append({"id": r["id"], "title": r["title"], "source": r["source"], "at": r["at"],
                       "minutes": t.get("minutes"), "task": t.get("task")})
    # Whole Drip C10: cards that sleep (Later put them in the plan, or Snooze until a day), for the Later and Overview views
    later = [card_out(conn, r) for r in conn.execute(
        "SELECT * FROM agenda_items WHERE state = 'snoozed' ORDER BY last_event_at DESC, id DESC").fetchall()]
    sources = meta_get(conn, "sources", {})
    shadow_lines(conn, cards)
    return {"cards": cards, "info": info, "to_log": to_log, "logged": logged, "later": later,
            "counts": {"waiting": sum(c["state"] in WAITING_STATES for c in cards), "cards": len(cards),
                       "info": len(info), "to_log": len(to_log)},
            "sources": {"easy8": sources.get("easy8", {"fetched_at": None}),
                        "teams": sources.get("teams", {"fetched_at": None}),
                        "mail": sources.get("mail", {"fetched_at": None})},
            "cursor": meta_get(conn, "cursor"), "scores": week_scores(conn), "shadow": shadow_summary(conn),
            "noise_suggestions": noise_suggestions(conn), "notes_open": notes_open(conn)}


# ---------- the project of a card: Marek's pick (batch 1) ----------

def pick_folder(conn, item_id: int, folder: str, cfg: dict) -> dict:
    """Marek picked the project folder of a card that asked "Which project?": the card gets it, the pick is remembered for the
    card's Easy8 project and sender (the next card of them starts there), and the step agent is asked for the step (the rules'
    step stands in until it answers). Only a card still waiting for a folder, or one without any, takes a pick."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] not in OPEN_STATES:
            raise Fail(f"cannot pick a folder for an item in state {item['state']}", 1)
        facts = json.loads(item["card_facts"] or "{}")
        waiting = (item["step_source"] or "") == "needs_folder"
        agent_on = cfg.get("step_agent", True) and os.environ.get("DRIP_AGENDA_STEP_AGENT", "1") != "0"
        fields = {"folder": folder, "client": int(is_client_folder(folder))}
        if waiting:
            facts["project_folder_exists"] = True
            fields["card_facts"] = json.dumps(facts, ensure_ascii=False)
            fields["suggested_step"] = json.dumps(facts.get("rules_step"), ensure_ascii=False) if facts.get("rules_step") else None
            fields["alt_step"] = json.dumps(facts.get("rules_alt"), ensure_ascii=False) if facts.get("rules_alt") else None
            fields["step_source"] = "pending" if agent_on else "rules"
        set_state(conn, item, item["state"], {"folder_picked": folder, "was_waiting": waiting}, **fields)
        keys = list(facts.get("pick_keys") or [])
        if item["project_id"] and str(item["project_id"]) not in keys:
            keys.append(str(item["project_id"]))
        if keys:
            picks = meta_get(conn, "folder_picks", {}) or {}
            for k in keys:
                picks[k] = folder
            meta_set(conn, "folder_picks", picks)
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "folder": folder, "step_source": fields.get("step_source", item["step_source"])}


# ---------- links (Whole Drip C2) ----------

LINK_KINDS = ("plan_item", "focus_session", "time_entry")


def add_link(conn, item_id, kind, ref, detail=None) -> dict:
    """One row per (card, kind, ref); the same call again adds nothing. Only agenda_links is written."""
    if kind not in LINK_KINDS:
        raise Fail(f"unknown link kind {kind}")
    ref = str(ref or "").strip()
    if not ref or len(ref) > 80:
        raise Fail("link needs a ref of 1 to 80 characters")
    get_item(conn, item_id)
    cur = conn.execute("INSERT OR IGNORE INTO agenda_links(item_id, kind, ref, detail, at) VALUES (?,?,?,?,?)",
                       (item_id, kind, ref, json.dumps(detail or {}, ensure_ascii=False), iso(now_utc())))
    return {"ok": True, "item": item_id, "kind": kind, "ref": ref, "added": cur.rowcount == 1}


# ---------- plan (Whole Drip C3) ----------

PLAN_SQL = """SELECT i.id, i.title, i.task_id AS item_task, i."column" AS col, COALESCE(i.completed, 0) AS completed,
              COALESCE(i.archived, 0) AS archived, l.id AS list_id, l.name AS list_name, l.task_id AS list_task,
              COALESCE(l.archived, 0) AS list_archived
              FROM list_items i JOIN lists l ON l.id = i.list_id"""


def plan_script() -> Path:
    return Path(os.environ.get("DRIP_AGENDA_PLAN") or DRIP_PLAN)


def plan_state(conn, item_id):
    """Where the card's plan item stands, newest link first: ("open", row) | ("done", row) | None (every linked item is gone:
    deleted, removed, or in an archived list). Reads Drip's list tables, never writes them."""
    for l in conn.execute("SELECT ref FROM agenda_links WHERE item_id = ? AND kind = 'plan_item' ORDER BY id DESC",
                          (item_id,)).fetchall():
        row = conn.execute(PLAN_SQL + " WHERE i.id = ?", (l["ref"],)).fetchone()
        if not row:
            continue
        if row["completed"]:
            return "done", row
        if not row["archived"] and not row["list_archived"]:
            return "open", row
    return None


def plan_of(conn, item_id) -> dict | None:
    """The card's open plan item for /api/now: {item_id, column, title, task_id, list}, else None."""
    try:
        st = plan_state(conn, item_id)
    except sqlite3.OperationalError:  # a scratch DB without Drip's list tables, or before the first init
        return None
    if not st or st[0] != "open":
        return None
    r = st[1]
    return {"item_id": r["id"], "column": r["col"], "title": r["title"], "list": r["list_name"],
            "task_id": int(t) if (t := r["list_task"] or r["item_task"]) and str(t).isdigit() else None}


def sync_archived_cards(conn):
    """Every /api/now, before sync_plan: a card whose Backlog item was archived in the plan (drip_plan.py remove) is closed:
    dismissed when it was new, snoozed or waiting (only cards that are the item's own: made by Session or the feedback prep;
    a card Later put aside from a mail or task comes back as before), done when it was running or stuck (any card). Its background session is Marek's
    work and is never stopped here. A deleted item (no row at all) is left to sync_plan; un-archiving the item never
    reopens a closed card."""
    try:
        q = ",".join("?" * 5)
        for r in conn.execute(f"""SELECT * FROM agenda_items WHERE state IN ({q}) AND id IN
                                  (SELECT item_id FROM agenda_links WHERE kind = 'plan_item')""",
                              ("new", "snoozed", "waiting", "running", "stuck")).fetchall():
            if plan_state(conn, r["id"]):  # an open or a done item: sync_plan and the card's own actions handle it
                continue
            rows = [conn.execute(PLAN_SQL + " WHERE i.id = ?", (l["ref"],)).fetchone() for l in conn.execute(
                "SELECT ref FROM agenda_links WHERE item_id = ? AND kind = 'plan_item'", (r["id"],)).fetchall()]
            if not any(x is not None for x in rows):  # every linked item is deleted
                continue
            running = r["state"] in ("running", "stuck")
            if not running and r["source"] not in ("plan", "drip"):
                continue  # a card Later put aside from real work (mail, Easy8, ...) comes back via sync_plan: nothing deferred is lost
            to = "done" if running else "dismissed"
            set_state(conn, r, to, {"note": "plan item archived"}, **({"snooze_until": None} if r["state"] == "snoozed" else {}))
    except sqlite3.OperationalError:
        return


def sync_plan(conn):
    """Every /api/now: a card Later put in the plan follows its item. Done in the plan -> the card is done (event "done in
    plan", it asks for time like any done card); item deleted or removed -> the card is back (new, or waiting with a draft),
    so nothing deferred is ever lost."""
    try:
        cards = conn.execute("SELECT * FROM agenda_items WHERE state = 'snoozed' AND COALESCE(snooze_until, '') = ''").fetchall()
        for r in cards:
            st = plan_state(conn, r["id"])
            if st and st[0] == "open":
                continue
            if st:
                set_state(conn, r, "done", {"note": "done in plan", "plan_item": st[1]["id"]}, snooze_until=None)
            else:
                set_state(conn, r, "waiting" if r["draft_text"] is not None else "new",
                          {"note": "plan item gone", "woke": "plan"}, snooze_until=None)
    except sqlite3.OperationalError:
        return


def plan_run(conn, args: list[str]) -> str:
    db = conn.execute("PRAGMA database_list").fetchone()["file"]
    try:
        p = subprocess.run([sys.executable, str(plan_script()), "--db", db, *args], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise Fail(f"Plan was not changed: drip_plan.py did not run ({e})", 1)
    if p.returncode != 0:
        raise Fail("Plan was not changed: " + (p.stderr or p.stdout).strip()[-300:], 1)
    return p.stdout


def plan_target_list(conn, task, list_id) -> sqlite3.Row:
    """The list a new item goes in: the one bound to the task; else Plan's default list (the one last added to, else the
    first) when it is not bound to another task (drip_plan.py add refuses that); else the first free list."""
    lists = conn.execute('SELECT id, name, task_id FROM lists WHERE COALESCE(archived, 0) = 0 '
                         'ORDER BY "order" ASC, created_at ASC').fetchall()
    if not lists:
        raise Fail("Plan was not changed: Drip has no active list", 1)
    if task is not None:
        bound = [l for l in lists if l["task_id"] == str(task)]
        if bound:
            return bound[0]
    free = [l for l in lists if not l["task_id"]]
    first = next((l for l in free if l["id"] == list_id), None)
    if first or free:
        return first or free[0]
    if task is None:  # an idea has no task: add-idea puts it in any list
        return next((l for l in lists if l["id"] == list_id), lists[0])
    raise Fail("Plan was not changed: every list logs to another task; make a list without a task first", 1)


def later_check(item, action):
    if item["state"] not in ACT_FROM[action]:
        raise Fail(f"cannot {action} an item in state {item['state']}", 1, state=item["state"],
                   message=f"The card is '{STATE_CS.get(item['state'], item['state'])}'; that is not possible with it now.")


def plan_put(conn, item, to, list_id) -> dict:
    """Make sure the card has exactly one open plan item in column `to`; returns {item, created, moved_from, list}."""
    st = plan_state(conn, item["id"])
    row = st[1] if st and st[0] == "open" else None
    task = item["issue_id"]
    if row is None and task is not None:  # an open item of the same task already is the card's item (risk 1)
        rows = conn.execute(PLAN_SQL + " WHERE COALESCE(i.completed, 0) = 0 AND COALESCE(i.archived, 0) = 0 "
                            "AND COALESCE(l.archived, 0) = 0 ORDER BY CASE i.\"column\" WHEN 'today' THEN 0 "
                            "WHEN 'this_week' THEN 1 ELSE 2 END, i.\"order\"").fetchall()
        row = next((r for r in rows if (r["list_task"] or r["item_task"]) == str(task)), None)
    if row is not None:
        moved = None
        if row["col"] != to:
            plan_run(conn, ["move", row["id"], to])
            moved = row["col"]
        return {"item": row["id"], "created": False, "moved_from": moved, "list": row["list_name"]}
    title = " ".join((item["title"] or "").split())[:2000]
    if task is not None:  # Plan shows the task id as its own pill: "#704221 Export fails" becomes "Export fails"
        title = re.sub(rf"^#?{task}\s*[:\-–—]?\s*", "", title) or title
    title = title or (f"Task {task}" if task else "Card")
    lst = plan_target_list(conn, task, list_id)
    if task is not None:
        out = plan_run(conn, ["add", str(task), "--list", lst["name"], "--column", to, "--title", title])
    else:
        out = plan_run(conn, ["add-idea", "--title", title, "--list-id", lst["id"], "--column", to])
    m = re.search(r"ADDED (\S+) ", out)
    # Two active lists can share a name (Drip lets you make them) and drip_plan.py picks the first, so look for the new item
    # by its id in every list, not only in the one this function chose.
    made = conn.execute("SELECT i.id, l.name AS list_name FROM list_items i JOIN lists l ON l.id = i.list_id "
                        "WHERE i.id LIKE ? ORDER BY i.created_at DESC", ((m.group(1) if m else "") + "%",)).fetchone() if m else None
    if not m or not made:
        raise Fail("Plan was not changed: the new item was not found after drip_plan.py added it", 1)
    return {"item": made["id"], "created": True, "moved_from": None, "list": made["list_name"]}


def later_act(conn, item_id, action, to=None, list_id=None, check=False) -> dict:
    """Later (Today / This week / Backlog): the plan item is made or moved through drip_plan.py FIRST (it writes the same
    file, so no card transaction may be open), then the card sleeps without a date and is joined to the item in one
    transaction. unlater is Undo of the latest Later."""
    item = get_item(conn, item_id)
    later_check(item, action)
    if action == "later" and to not in PLAN_COLUMNS:
        raise Fail("later needs --to today|this_week|backlog")
    if check:
        return {"ok": True, "item": item_id, "state": item["state"], "allowed": action}
    if action == "unlater":
        ev = conn.execute("SELECT * FROM agenda_events WHERE item_id = ? AND kind = 'state' AND to_state = 'snoozed' "
                          "ORDER BY id DESC LIMIT 1", (item_id,)).fetchone()
        d = json.loads(ev["detail"] or "{}") if ev else {}
        if d.get("action") != "later":
            raise Fail("the card was not put in the plan by Later", 1)
        ref = d.get("plan_item")
        if ref and conn.execute(PLAN_SQL + " WHERE i.id = ? AND COALESCE(i.completed, 0) = 0 AND COALESCE(i.archived, 0) = 0",
                                (ref,)).fetchone():
            if d.get("created"):
                plan_run(conn, ["remove", ref])  # archived, never deleted (drip_plan.py reopen brings it back)
            elif d.get("moved_from"):
                plan_run(conn, ["move", ref, d["moved_from"]])
        back = ev["from_state"]
        again = None
        if back == "snoozed" and d.get("undone") == "second":
            # Undo of the restored first Later (see below): now the item Later made is taken back too, and the card goes
            # back to the state it had before the first Later
            back = "waiting" if item["draft_text"] is not None else "new"
            for older in conn.execute("SELECT * FROM agenda_events WHERE item_id = ? AND kind = 'state' AND to_state = 'snoozed' "
                                      "AND id < ? ORDER BY id DESC", (item_id, ev["id"])).fetchall():
                if json.loads(older["detail"] or "{}").get("action") == "later" and older["from_state"] != "snoozed":
                    back = older["from_state"]
                    break
        elif back == "snoozed":
            # Undo of a second Later: the card was already put off, so it stays in the column it was in (the item is moved
            # back above). The first Later stays the one an Undo after this takes back, so its created / moved_from carry on.
            first = None
            for older in conn.execute("SELECT * FROM agenda_events WHERE item_id = ? AND kind = 'state' AND to_state = 'snoozed' "
                                      "AND id < ? ORDER BY id DESC", (item_id, ev["id"])).fetchall():
                od = json.loads(older["detail"] or "{}")
                if od.get("action") == "later":
                    first = od
                    break
            if first:
                again = {"action": "later", "to": d.get("moved_from") or first.get("to"), "plan_item": first.get("plan_item"),
                         "created": first.get("created"), "moved_from": first.get("moved_from"), "undone": "second"}
            else:
                back = "waiting" if item["draft_text"] is not None else "new"
        conn.execute("BEGIN IMMEDIATE")
        try:
            if again:
                set_state(conn, get_item(conn, item_id), "snoozed", again, snooze_until=None)
                conn.execute("COMMIT")
                return {"ok": True, "item": item_id, "state": "snoozed", "from": "snoozed"}
            if d.get("created") and ref:
                conn.execute("DELETE FROM agenda_links WHERE item_id = ? AND kind = 'plan_item' AND ref = ?", (item_id, ref))
            set_state(conn, get_item(conn, item_id), back, {"action": "unlater", "plan_item": ref}, snooze_until=None)
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        return {"ok": True, "item": item_id, "state": back, "from": "snoozed"}
    put = plan_put(conn, item, to, list_id)
    conn.execute("BEGIN IMMEDIATE")
    try:
        fresh = get_item(conn, item_id)
        later_check(fresh, action)
        conn.execute("INSERT OR IGNORE INTO agenda_links(item_id, kind, ref, detail, at) VALUES (?,?,?,?,?)",
                     (item_id, "plan_item", put["item"],
                      json.dumps({"column": to, "list": put["list"]}, ensure_ascii=False), iso(now_utc())))
        set_state(conn, fresh, "snoozed", {"action": "later", "to": to, "plan_item": put["item"],
                                           "created": put["created"], "moved_from": put["moved_from"]}, snooze_until=None)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        if put["created"]:  # the card did not take it: leave no orphan item in the plan
            try:
                plan_run(conn, ["remove", put["item"]])
            except Fail:
                pass
        raise
    return {"ok": True, "item": item_id, "state": "snoozed", "from": item["state"], "to": to, "plan_item": put["item"],
            "created": put["created"]}


# ---------- act / draft ----------

def feedback_file() -> Path:
    return Path(os.environ.get("DRIP_V2_FEEDBACK_FILE", FEEDBACK_FILE))


def shots_dir() -> Path:
    return Path(os.environ.get("DRIP_V2_SHOTS_DIR", SHOTS_DIR))


NOTE_STATES = ("new", "batched", "built", "installed")  # shown as: new, in a batch, built, installed
# "about" is `panel` or `item N (card title)`; a card title may hold a colon ("Teams: Elen Dess") or brackets, so it ends at the first ")" that is followed by ": "
NOTE_LINE = re.compile(r"^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · (panel|item \d+ \(.*?\)|[^:]+?): (.*?)(?: \[screenshots: ([^\]]*)\])?\s*$")


def note_key(at: str, text: str) -> str:
    return hashlib.sha256(f"{at}\x00{' '.join(text.split())}".encode("utf-8")).hexdigest()[:20]


def note_add(conn, at: str, about: str, text: str, files: list[str] | None = None, state: str = "new", batch: str | None = None) -> bool:
    """One note, once (the same minute and words again adds nothing). True when a row was added."""
    now = iso(now_utc())
    cur = conn.execute("INSERT OR IGNORE INTO agenda_notes (note_key, at, about, text, files, state, batch, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                       (note_key(at, text), at, about, " ".join(text.split()), json.dumps(files or [], ensure_ascii=False), state, batch, now))
    return cur.rowcount == 1


def import_notes(conn) -> int:
    """The first time the list is asked for, the notes already in the notes file come in as "in a batch": they were written
    before this list existed and went into batch 1 (Marek, 30 Nov). Never again after that (an empty table only)."""
    if conn.execute("SELECT 1 FROM agenda_notes LIMIT 1").fetchone():
        return 0
    path = feedback_file()
    if not path.exists():
        return 0
    n = 0
    conn.execute("BEGIN IMMEDIATE")
    for ln in path.read_text(encoding="utf-8").splitlines():
        m = NOTE_LINE.match(ln)
        if m:
            files = [x.strip() for x in (m.group(4) or "").split(";") if x.strip()]
            n += note_add(conn, m.group(1), m.group(2), m.group(3), files, "batched", "batch 1")
    conn.execute("COMMIT")
    return n


def notes_view(conn) -> dict:
    import_notes(conn)
    rows = conn.execute("SELECT * FROM agenda_notes ORDER BY at DESC, id DESC").fetchall()
    notes = [{"id": r["id"], "at": r["at"], "about": r["about"], "text": r["text"], "files": json.loads(r["files"] or "[]"),
              "state": r["state"], "batch": r["batch"]} for r in rows]
    return {"ok": True, "notes": notes, "counts": {st: sum(n["state"] == st for n in notes) for st in NOTE_STATES}}


def notes_open(conn) -> int:
    """Notes about Drip that are not installed yet: the number next to "Drip backlog" in the sidebar."""
    if "agenda_notes" not in existing_tables(conn):
        return 0
    return conn.execute("SELECT COUNT(*) FROM agenda_notes WHERE state != 'installed'").fetchone()[0]


def note_state(conn, note_id: int, state: str, batch: str | None = None) -> dict:
    """The builder moves a note along: new, in a batch, built, installed (nothing else changes)."""
    if state not in NOTE_STATES:
        raise Fail(f"state must be one of {', '.join(NOTE_STATES)}")
    conn.execute("BEGIN IMMEDIATE")
    cur = conn.execute("UPDATE agenda_notes SET state = ?, batch = COALESCE(?, batch), updated_at = ? WHERE id = ?",
                       (state, batch, iso(now_utc()), note_id))
    conn.execute("COMMIT")
    if cur.rowcount != 1:
        raise Fail(f"no note {note_id}", 1)
    return {"ok": True, "note": note_id, "state": state}


def append_feedback(text: str, item=None, files: list[str] | None = None, conn=None):
    if conn is not None and "agenda_notes" in existing_tables(conn):
        import_notes(conn)  # first the older notes (an empty list takes them in), so this new one is never mistaken for one of them
    path = feedback_file()
    if not path.exists():
        path.write_text("# Drip v2 – zpětná vazba\n\nJedna řádka = jedna poznámka z panelu (datum, položka, text).\n\n",
                        encoding="utf-8")
    stamp = now_utc().astimezone().strftime("%Y-%m-%d %H:%M")
    where = f"item {item['id']} ({item['title']})" if item else "panel"
    with path.open("a", encoding="utf-8") as f:
        shots = f" [screenshots: {'; '.join(files)}]" if files else ""
        f.write(f"- {stamp} · {where}: {text.strip()}{shots}\n")
    if conn is not None and "agenda_notes" in existing_tables(conn):
        conn.execute("BEGIN IMMEDIATE")
        note_add(conn, stamp, where, text.strip(), files)
        conn.execute("COMMIT")


ACT_FROM = {
    "dismiss": set(ALL_STATES) - {"approving", "approved", "dismissed"},
    "snooze": set(OPEN_STATES),
    "start": {"new", "info", "snoozed", "approve_failed", "waiting"},  # never "running": no second session
    "running": {"new", "info", "snoozed", "running", "waiting", "approve_failed"},
    "done": set(ALL_STATES) - {"approving", "done"},
    "notime": set(TIME_STATES),
    "promote": {"info", "snoozed"},
    "stuck": {"new", "running", "waiting", "approve_failed", "stuck"},
    "retry": {"stuck", "approve_failed"},
    "waiting": {"new", "info", "snoozed", "running", "waiting", "stuck", "approve_failed"},
    # R53 „nothing, seen“: the card goes away with no work; the click is logged (state event + the page's click event)
    "seen": {"new", "info", "snoozed", "waiting", "stuck", "approve_failed"},
    # batch 1: Close asks "Nothing to do" (= seen, scored) or "Not mine" (the item is noise: it feeds the morning lessons and, after
    # three from one sender or kind, a rule Marek may switch on with a click)
    "notmine": {"new", "info", "snoozed", "waiting", "stuck", "approve_failed"},
    # Undo of "not for me" / "seen, nothing": only a dismissed card comes back
    "restore": {"dismissed"},
    # Whole Drip C3: Later puts the card in the plan; unlater (Undo) only takes back a card that Later put there
    # (only the states the screen offers it in: a new card, or one already put off, whose column it moves; never a running, waiting or stuck one)
    "later": {"new", "snoozed"},
    "unlater": {"snoozed"},
}
ACT_TO = {"dismiss": "dismissed", "snooze": "snoozed", "start": "running", "running": "running",
          "done": "done", "notime": "done", "promote": "new", "stuck": "stuck", "retry": "running", "waiting": "waiting",
          "seen": "dismissed", "notmine": "dismissed", "restore": "new", "later": "snoozed", "unlater": "new"}


STATE_CS = {"new": "new", "info": "for info", "running": "running", "waiting": "waiting on you",
            "approving": "posting", "approved": "posted", "approve_failed": "not posted",
            "answered": "answered", "dismissed": "not for me", "snoozed": "snoozed", "done": "done",
            "stuck": "stuck"}


# ---------- Close: "Not mine" (batch 1, decisions 15 and 16) ----------

NOISE_AFTER = 3


def kind_key(source, why, project_id=None, chat_id=None) -> str | None:
    """The kind of item: its source, the reason it became a card, and where (an Easy8 project, a Teams chat), so one rule never
    silences every question on Marek's tasks."""
    if not why:
        return None
    where = f"project {project_id}" if project_id else f"chat {chat_id}" if chat_id else "anywhere"
    return f"kind:{source}:{str(why).lower()} @ {where}"


def noise_keys(item) -> list[str]:
    """What "Not mine" is counted by: the sender, and the kind of item."""
    who = " ".join(str(item["who"] or "").lower().split())
    keys = []
    if who:
        keys.append(f"sender:{item['source']}:{who}")
    k = kind_key(item["source"], item["trigger"], item["project_id"], item["chat_id"])
    if k:
        keys.append(k)
    return keys


def noise_names(item) -> dict:
    """The sender as written (case kept) for the key `noise_keys` lowercases, so the question says "Tyrkys Bot", not "tyrkys bot"."""
    who = " ".join(str(item["who"] or "").split())
    return {f"sender:{item['source']}:{who.lower()}": who} if who else {}


def noise_label(key: str, name: str | None = None) -> str:
    kind, source, rest = key.split(":", 2)
    src = {"easy8": "Easy8", "teams": "Teams", "mail": "mail"}.get(source, source)
    return f"Stop making cards from {name or rest}?" if kind == "sender" else f"Stop making {src} cards of this kind ({rest})?"


def noise_suggestions(conn) -> list[dict]:
    """A sender (or kind of item) Marek said "Not mine" to three times, and has neither switched on nor declined: Drip asks. The
    sender comes first; a kind is counted only from items whose sender is not already covered. Nothing is filtered until Marek
    clicks (decision 16)."""
    try:
        rows = conn.execute("SELECT detail FROM agenda_events WHERE kind = 'state' AND detail LIKE '%\"notmine\"%'").fetchall()
    except sqlite3.Error:
        return []
    details = [json.loads(r["detail"] or "{}") for r in rows]
    events = [list(x.get("notmine") or []) for x in details]
    names: dict[str, str] = {}
    for x in details:  # the newest spelling of a sender wins
        names.update(x.get("names") or {})
    done = set(meta_get(conn, "noise_muted", []) or []) | set(meta_get(conn, "noise_declined", []) or [])
    count = lambda keys: {k: sum(k in e for e in keys) for k in {k for e in keys for k in e}}
    senders = {k: n for k, n in count(events).items() if k.startswith("sender:") and n >= NOISE_AFTER}
    covered = set(senders) | {k for k in done if k.startswith("sender:")}
    rest = [[k for k in e if not k.startswith("sender:")] for e in events if not (set(e) & covered)]
    kinds = {k: n for k, n in count(rest).items() if n >= NOISE_AFTER}
    out = [{"key": k, "label": noise_label(k, names.get(k)), "count": n} for k, n in sorted(senders.items(), key=lambda x: (-x[1], x[0])) if k not in done]
    out += [{"key": k, "label": noise_label(k), "count": n} for k, n in sorted(kinds.items(), key=lambda x: (-x[1], x[0])) if k not in done]
    return out[:3]


def noise_choice(conn, key: str, choice: str) -> dict:
    """Marek's click on a suggestion: `mute` = from now on nothing of that sender or kind becomes a card; `keep` = stop asking."""
    if choice not in ("mute", "keep") or not re.fullmatch(r"(sender|kind):[a-z0-9]+:.{1,120}", key or ""):
        raise Fail("noise-rule needs --key and --choice mute|keep")
    name = "noise_muted" if choice == "mute" else "noise_declined"
    conn.execute("BEGIN IMMEDIATE")
    cur = meta_get(conn, name, []) or []
    if key not in cur:
        meta_set(conn, name, cur + [key])
    conn.execute("COMMIT")
    return {"ok": True, "key": key, "choice": choice}


def muted_event(muted: set, ev: dict, why: str) -> bool:
    who = " ".join(str(ev.get("who") or "").lower().split())
    return f"sender:{ev['source']}:{who}" in muted or kind_key(ev["source"], why, ev.get("project_id"), ev.get("chat_id")) in muted


def score_row(conn, item_id):
    return conn.execute("SELECT id, detail FROM agenda_events WHERE item_id = ? AND kind = 'score' ORDER BY id LIMIT 1",
                        (item_id,)).fetchone()


def set_reason(conn, item_id, reason: str, overwrite: bool) -> bool:
    """Why Marek did not take the suggested step: stored in that card's score record (-1 only). With overwrite False
    (a plain card note) it only fills an empty reason. True when the record changed."""
    reason = " ".join((reason or "").split())[:500]
    conn.execute("BEGIN IMMEDIATE")
    try:
        row = score_row(conn, item_id)
        d = json.loads(row["detail"]) if row else {}
        if not row or d.get("score", 0) >= 0 or (d.get("reason") and not overwrite):
            conn.execute("ROLLBACK")
            return False
        d["reason"] = reason
        conn.execute("UPDATE agenda_events SET detail = ? WHERE id = ?", (json.dumps(d, ensure_ascii=False), row["id"]))
        conn.execute("COMMIT")
        return True
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise


def act(conn, item_id, action, session_id=None, text=None, check=False, to=None, list_id=None, files=None) -> dict:
    if action == "reason":
        if not (text or "").strip() or item_id is None:
            raise Fail("reason needs --item and --text")
        item = get_item(conn, item_id)
        if not set_reason(conn, item_id, text, True):
            raise Fail("There is no step choice on this card to give a reason for.", 1)
        append_feedback(f"why not the suggested step: {text}", item, None, conn)
        add_event(conn, item["id"], item["state"], item["state"], {"feedback": text, "reason": True})
        return {"ok": True, "action": "reason", "item": item_id}
    if action == "feedback":
        if not (text or "").strip() and not files:
            raise Fail("feedback needs --text or a screenshot")
        text = (text or "").strip() or "(screenshot only)"
        item = get_item(conn, item_id) if item_id is not None else None
        append_feedback(text, item, files, conn)
        filled = False
        if item:
            add_event(conn, item["id"], item["state"], item["state"], {"feedback": text, **({"files": files} if files else {})})
            filled = set_reason(conn, item["id"], text, False)  # a card note on a -1 card with no reason is its reason
        return {"ok": True, "action": "feedback", "item": item_id, "reason_filled": filled, "files": files or []}
    if item_id is None:
        raise Fail(f"{action} needs --item")
    if action in ("later", "unlater"):
        return later_act(conn, item_id, action, to, list_id, check)
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] not in ACT_FROM[action]:
            raise Fail(f"cannot {action} an item in state {item['state']}", 1, state=item["state"],
                       message=f"The card is '{STATE_CS.get(item['state'], item['state'])}'; that is not possible with it now.")
        if check:  # the panel asks before it launches anything; nothing is written
            conn.execute("ROLLBACK")
            return {"ok": True, "item": item_id, "state": item["state"], "allowed": action}
        fields = {}
        to_state = ACT_TO[action]
        if action in ("stuck", "waiting"):
            if not (text or "").strip():
                raise Fail(f"{action} needs --text")
            fields["reason"] = text.strip()
        if action == "waiting":  # session needs Marek, no draft
            fields.update(draft_text=None, draft_hash=None, approve_marker=None)
        if action == "restore":  # same rule as waking a snoozed card: a card with a draft waits on Marek again
            to_state = "waiting" if item["draft_text"] is not None else "new"
            # Undo of "Seen, nothing": take back the score of that latest Seen click only (it sits right before its state event)
            last = conn.execute("SELECT id, detail, from_state FROM agenda_events WHERE item_id = ? AND kind = 'state' AND to_state = 'dismissed' "
                                "ORDER BY id DESC LIMIT 1", (item["id"],)).fetchone()
            if last and last["from_state"] == "snoozed":  # C10: Undo of Drop puts a sleeping card back to sleep, with the same date (none = it sleeps in the plan)
                to_state = "snoozed"
                fields["snooze_until"] = json.loads(last["detail"] or "{}").get("snooze_until") or None
            if last and json.loads(last["detail"] or "{}").get("seen"):
                sc = conn.execute("SELECT id FROM agenda_events WHERE item_id = ? AND kind = 'score' AND id < ? AND "
                                  "detail LIKE '%\"how\": \"seen\"%' ORDER BY id DESC LIMIT 1", (item["id"], last["id"])).fetchone()
                if sc and not conn.execute("SELECT 1 FROM agenda_events WHERE item_id = ? AND kind = 'state' AND id > ? AND id < ?",
                                           (item["id"], sc["id"], last["id"])).fetchone():
                    conn.execute("DELETE FROM agenda_events WHERE id = ?", (sc["id"],))
        if action == "retry":
            to_state = "waiting" if item["state"] == "approve_failed" else "running"
            fields["reason"] = None
        if action == "snooze":
            fields["snooze_until"] = (local_today() + timedelta(days=1)).isoformat()
        scored = None
        if action == "seen":  # R58: „nothing, seen“ scores the agent's suggestion
            scored = record_score(conn, item, "seen")
        if action == "promote" and needs_agent(conn, item):
            fields["step_source"] = "pending"
        if action in ("start", "running") and session_id is not None:
            fields["session_id"] = session_id
        if action == "notime":  # "Bez času": finished without a time entry
            if item["state"] != "done":
                set_state(conn, item, "done", {"action": action})
            add_event(conn, item["id"], item["state"], "done", {"action": action}, kind="notime")
        else:
            set_state(conn, item, to_state, {"action": action, "session_id": session_id, "text": text,
                                             **({"seen": True} if action == "seen" else {}),
                                             **({"notmine": noise_keys(item), "names": noise_names(item)} if action == "notmine" else {}),
                                             **({"snooze_until": item["snooze_until"]} if item["state"] == "snoozed" else {})}, **fields)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    if item["source"] in ("drip", "plan") and action in ("done", "notime"):
        feedback_item_done(conn, item_id)
    return {"ok": True, "item": item_id, "state": to_state, "from": item["state"], **({"score": scored} if scored else {})}


def draft_hash(text: str, assignee_id=None, status_id=None) -> str:
    """sha256 over the text plus the proposed assignee and status, so changing any of them is a new draft."""
    blob = f"{text}\x00assignee:{assignee_id or ''}\x00status:{status_id or ''}"
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def save_draft(conn, item_id, text_file: Path, assignee_id=None, assignee_name=None,
               status_id=None, status_name=None) -> dict:
    drafts = DRAFTS.resolve()  # a draft file only from the drafts folder
    if drafts not in Path(text_file).resolve().parents:
        raise Fail(f"draft file must be in {drafts}")
    text = Path(text_file).read_text(encoding="utf-8")
    if not text.strip():
        raise Fail("draft is empty")
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] in ("approving", "approved"):
            raise Fail(f"cannot change the draft of an item in state {item['state']}", 1)
        h = draft_hash(text, assignee_id, status_id)
        set_state(conn, item, "waiting", {"draft_hash": h, "assignee_id": assignee_id, "status_id": status_id},
                  draft_text=text, draft_hash=h, approve_marker=None, reason=None,
                  draft_assignee_id=assignee_id, draft_assignee_name=assignee_name,
                  draft_status_id=status_id, draft_status_name=status_name)
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "state": "waiting", "hash": h}


# ---------- shadow (pre-work): events, drafts, choices ----------
# Rows live in agenda_events kind='shadow' (no new table): detail {"phase": start|end|flag|draft|choice|shown|switch|reset, ...}.
# Only the Agenda server writes them (key), and a session can never reach this command.

def shadow_since_days(days: int) -> str:
    return iso(now_utc() - timedelta(days=days))


def shadow_events(conn, days: int = 30) -> list[dict]:
    out = []
    for r in conn.execute("SELECT id, item_id, at, detail FROM agenda_events WHERE kind = 'shadow' AND at >= ? ORDER BY id",
                          (shadow_since_days(days),)).fetchall():
        d = json.loads(r["detail"] or "{}")
        out.append({"id": r["id"], "item": r["item_id"], "phase": d.get("phase"), "at": r["at"], "outcome": d.get("outcome"),
                    "run": d.get("run"), "kind": d.get("kind"), "choice": d.get("choice")})
    return out


def _shadow_insert(conn, item_id, detail: dict) -> int:
    conn.execute("INSERT INTO agenda_events(item_id, kind, from_state, to_state, at, detail) VALUES (?, 'shadow', NULL, NULL, ?, ?)",
                 (item_id, iso(now_utc()), json.dumps(detail, ensure_ascii=False)))
    return conn.execute("SELECT last_insert_rowid()").fetchone()[0]


def shadow_state(conn) -> dict:
    """Everything the server's governor needs, in one read."""
    return {"ok": True, "on": bool(meta_get(conn, "shadow_on", False)), "since": meta_get(conn, "shadow_since"),
            "hold_until": meta_get(conn, "shadow_hold_until"), "events": shadow_events(conn)}


def shadow_switch(conn, on: bool) -> dict:
    """The server saw the Settings switch (Drip's settings table). Turning it on starts the clock: only cards that
    arrive after it are pre-worked. Turning it off ends a failure streak (the way to resume after a pause)."""
    was = bool(meta_get(conn, "shadow_on", False))
    if on and not was:
        meta_set(conn, "shadow_since", iso(now_utc()))
        _shadow_insert(conn, None, {"phase": "switch", "on": True})
    if was and not on:
        _shadow_insert(conn, None, {"phase": "reset"})
    meta_set(conn, "shadow_on", bool(on))
    return {"ok": True, "on": bool(on), "changed": on != was}


def shadow_record(conn, item_id, phase: str, detail: dict) -> dict:
    """start / end / flag / draft, written by the server only. A usage-limit end also sets the hold."""
    if phase not in ("start", "end", "flag", "draft"):
        raise Fail(f"unknown shadow phase {phase}")
    get_item(conn, item_id)
    detail = {k: v for k, v in (detail or {}).items() if k in
              ("kind", "outside", "tools", "run", "outcome", "seconds", "error", "reasons", "text", "hold_until")}
    row_id = _shadow_insert(conn, item_id, {"phase": phase, **detail})
    if phase == "end" and detail.get("outcome") == "limit":
        meta_set(conn, "shadow_hold_until", detail.get("hold_until") or iso(now_utc() + timedelta(seconds=sh.HOLD_S)))
    return {"ok": True, "id": row_id}


def shadow_of(conn, r) -> dict | None:
    """What the card detail shows: the newest draft that Marek has not decided on yet, or the reason a card was not
    pre-worked. Only on a card that waits (state new); None otherwise (the section is then not drawn at all)."""
    if r["state"] != "new":
        return None
    rows = conn.execute("SELECT id, at, detail FROM agenda_events WHERE item_id = ? AND kind = 'shadow' ORDER BY id",
                        (r["id"],)).fetchall()
    draft, flag, decided = None, None, 0
    for e in rows:
        d = json.loads(e["detail"] or "{}")
        if d.get("phase") == "draft":
            draft, decided = (e, d), 0
        elif d.get("phase") == "choice":
            decided = e["id"]
        elif d.get("phase") == "flag":
            flag = d
    if draft and not decided:
        e, d = draft
        return {"draft": {"text": d.get("text") or "", "kind": d.get("kind"), "at": e["at"], "outside": bool(d.get("outside"))}}
    if flag and not draft:
        return {"flag": " and ".join(flag.get("reasons") or []) or "looks suspicious"}
    return None


SHADOW_CHOICES = ("use", "edit", "ignore", "shown")


def shadow_choice(conn, item_id, choice: str) -> dict:
    """Marek's click on a shadow draft: use / edit put the draft on the card (it still needs his Approve; nothing is sent),
    ignore hides it. Exactly one 'choice' event per click is the count behind the two-week verdict; 'shown' is logged
    once per draft, the first time the card detail drew it."""
    if choice not in SHADOW_CHOICES:
        raise Fail(f"unknown shadow choice {choice}")
    item = get_item(conn, item_id)
    seen = shadow_of(conn, item)
    if not seen or "draft" not in seen:
        raise Fail("The card has no shadow draft (it changed meanwhile). Reload the page.", 1)
    if choice == "shown":
        last_draft = max(e["id"] for e in shadow_events(conn) if e["item"] == item_id and e["phase"] == "draft")
        if any(e["item"] == item_id and e["phase"] == "shown" and e["id"] > last_draft for e in shadow_events(conn)):
            return {"ok": True, "item": item_id, "logged": False}
    if choice in ("use", "edit"):
        f = DRAFTS / f"card-{item_id}-shadow.md"
        f.write_text(seen["draft"]["text"], encoding="utf-8")
        save_draft(conn, item_id, f)  # the same path as an agent's draft: hash, state waiting, Approve needs Marek's click
    conn.execute("BEGIN IMMEDIATE")
    try:
        _shadow_insert(conn, item_id, {"phase": "shown" if choice == "shown" else "choice", "choice": choice})
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "choice": choice, "logged": True}


def shadow_opened(conn, item_id) -> dict:
    """The card's detail was on screen with the window focused: one 'opened' event per card, the first time only. It is
    what `ready_before_open` is measured against (written for every card, with or without a draft)."""
    get_item(conn, item_id)
    conn.execute("BEGIN IMMEDIATE")
    try:
        if conn.execute("SELECT 1 FROM agenda_events WHERE item_id = ? AND kind = 'shadow' AND detail LIKE '%\"opened\"%'",
                        (item_id,)).fetchone():
            conn.execute("COMMIT")
            return {"ok": True, "item": item_id, "logged": False}
        _shadow_insert(conn, item_id, {"phase": "opened"})
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return {"ok": True, "item": item_id, "logged": True}


def shadow_summary(conn, days: int = 14) -> dict:
    """The page's numbers and the verdict's: drafts ready, shown, used / edited / ignored, flagged, runs and failures,
    drafts that were ready before Marek first opened the card (its first 'opened' event, not a click), pause and hold."""
    ev = shadow_events(conn, days)
    now = now_utc()
    sm = sh.summarize(shadow_events(conn, 30), now, meta_get(conn, "shadow_hold_until"))
    drafts = [e for e in ev if e["phase"] == "draft"]
    first_open = {}
    for r in conn.execute("SELECT item_id, detail, at FROM agenda_events WHERE kind = 'shadow' AND item_id IS NOT NULL "
                          "AND detail LIKE '%\"opened\"%' ORDER BY id"):
        if json.loads(r["detail"] or "{}").get("phase") == "opened":
            first_open.setdefault(r["item_id"], r["at"])
    before = [d for d in drafts if not first_open.get(d["item"]) or first_open[d["item"]] >= d["at"]]
    chosen = lambda c: sum(1 for e in ev if e["phase"] == "choice" and e["choice"] == c)
    return {"on": bool(meta_get(conn, "shadow_on", False)), "paused": sm["paused"], "hold": sm["hold"],
            "running": len(sm["open"]), "today": sm["today"], "days": days,
            "ready": len(drafts), "ready_before_open": len(before),
            "drafts_today": sum(1 for d in drafts if sh.local_day(sh._t(d["at"])) == sh.local_day(now)),
            "shown": len({e["item"] for e in ev if e["phase"] == "shown"}),
            "used": chosen("use"), "edited": chosen("edit"), "ignored": chosen("ignore"),
            "flagged": sum(1 for e in ev if e["phase"] == "flag"),
            "runs": sum(1 for e in ev if e["phase"] == "start"),
            "failed": sum(1 for e in ev if e["phase"] == "end" and e["outcome"] in sh.FAIL_OUTCOMES)}


# ---------- approve ----------

def easy8_bin() -> str:
    return os.environ.get("DRIP_V2_EASY8_BIN", "easy8")


def easy8_call(args: list[str]) -> tuple[int, dict | None, str]:
    try:
        p = subprocess.run([easy8_bin(), *args], capture_output=True, text=True, timeout=90)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, None, str(e)
    try:
        data = json.loads(p.stdout) if p.stdout.strip() else None
    except json.JSONDecodeError:
        data = None
    return p.returncode, data, (p.stderr or "").strip()


def _plain(html: str) -> str:
    text = re.sub(r"<[^>]+>", " ", html or "")
    for a, b in (("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&#39;", "'"), ("&amp;", "&")):
        text = text.replace(a, b)
    return re.sub(r"\s+", " ", text).strip()


def _skeleton(text: str) -> str:
    """Letters and digits only, lower case: what survives Markdown -> Easy8 HTML unchanged."""
    return re.sub(r"[\W_]+", "", text or "").lower()


def md_skeleton(md: str) -> str:
    """The draft (Markdown) reduced to what Easy8 shows as text: no link targets, list numbers, fences, marker."""
    t = re.sub(r"<!--.*?-->", " ", md or "", flags=re.S)
    t = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", t)                 # images
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)             # [text](url) -> text
    t = re.sub(r"^\s*```.*$", " ", t, flags=re.M)              # code fences (with a language tag)
    t = re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+", " ", t, flags=re.M)  # list markers ("1." is not shown as text)
    return _skeleton(t)


def html_skeleton(notes: str) -> str:
    t = re.sub(r"<!--.*?-->", " ", notes or "", flags=re.S)
    return _skeleton(html.unescape(re.sub(r"<[^>]+>", " ", t)))


def same_comment(draft_md: str, journal_notes: str) -> bool:
    """True when an Easy8 journal shows the draft: equal text after normalising Markdown vs Easy8's HTML.

    A small tolerance (Easy8 may render a mention or an autolink a little differently) keeps a formatted draft
    recognisable; an unrelated comment is far below it.
    """
    a, b = md_skeleton(draft_md), html_skeleton(journal_notes)
    if not a or not b:
        return False
    if a == b:
        return True
    from difflib import SequenceMatcher
    return min(len(a), len(b)) / max(len(a), len(b)) >= 0.9 and SequenceMatcher(None, a, b).ratio() >= 0.92


def approve_started(conn, item_id) -> str | None:
    """When the first approval of the current draft started (a retry must still find the earlier post)."""
    item = get_item(conn, item_id)
    rows = conn.execute("SELECT at, detail FROM agenda_events WHERE item_id = ? AND to_state = 'approving' "
                        "ORDER BY at", (item_id,)).fetchall()
    for r in rows:
        try:
            if json.loads(r["detail"] or "{}").get("draft_hash") == item["draft_hash"]:
                return r["at"]
        except ValueError:
            continue
    return rows[-1]["at"] if rows else None


def read_back(issue_id: int, marker: str, draft_text: str | None = None, since: str | None = None,
              known: list | None = None) -> tuple[int, dict]:
    """How many journals carry this approval, plus the issue's current assignee and status ids.

    Easy8 strips HTML comments from notes, so the hidden marker does not survive posting. A journal also
    counts when it is new (not in `known`, written after the approval started, 2 min clock slack), written by
    Marek, and shows the draft's text (Markdown vs Easy8 HTML normalised). Another comment Marek writes at the
    same time does not count (kontrola-3, 5a); the CLI's update response does not name the journal.
    """
    code, data, err = easy8_call(["issue", "show", "-id", str(issue_id), "-include", "journals", "-json"])
    if code != 0 or data is None or data.get("ok") is False:
        raise Fail(f"read-back failed: {err or data}", 3)
    issue, journals = unwrap_issue(data)
    start = parse_time(since) if since else None
    floor = start - timedelta(minutes=2) if start else None

    def ours(j) -> bool:
        notes = j.get("notes") or ""
        if f"drip:{marker}" in notes:
            return True
        if not draft_text or floor is None or not j.get("created_on"):
            return False
        made = parse_time(j["created_on"])
        if made is None or made < floor:
            return False
        if known is not None and j.get("id") in known:
            return False
        author = (j.get("user") or {}).get("id", j.get("author_id"))
        return author is not None and int(author) == MAREK_ID and same_comment(draft_text, notes)

    mine = [j for j in journals if ours(j)]
    return len(mine), {"assignee_id": (issue.get("assigned_to") or {}).get("id"),
                       "status_id": (issue.get("status") or {}).get("id"),
                       "journal_id": mine[0].get("id") if len(mine) == 1 else None}


def journal_ids(issue_id: int) -> list:
    code, data, err = easy8_call(["issue", "show", "-id", str(issue_id), "-include", "journals", "-json"])
    if code != 0 or data is None or data.get("ok") is False:
        raise Fail(f"read-back failed: {err or data}", 3)
    return [j.get("id") for j in unwrap_issue(data)[1]]


def known_journals(conn, item_id) -> list | None:
    """Journal ids that existed before the first approval of the current draft (stored with that event)."""
    item = get_item(conn, item_id)
    for r in conn.execute("SELECT detail FROM agenda_events WHERE item_id = ? AND to_state = 'approving' ORDER BY at",
                          (item_id,)).fetchall():
        d = json.loads(r["detail"] or "{}")
        if d.get("draft_hash") == item["draft_hash"] and isinstance(d.get("known"), list):
            return d["known"]
    return None


# Notes meant for Marek, or gaps the session left, must never reach a customer (28 Nov #697512).
NOT_FOR_EASY8 = re.compile(r"\[\?|smaž před odesláním|pro marka|delete before sending|\bTODO\b|\bTBD\b", re.I)


def fields_mismatch(item, now_fields: dict) -> str | None:
    bad = []
    if item["draft_assignee_id"] and now_fields["assignee_id"] != item["draft_assignee_id"]:
        bad.append(f"assignee is {now_fields['assignee_id']}, expected {item['draft_assignee_id']}")
    if item["draft_status_id"] and now_fields["status_id"] != item["draft_status_id"]:
        bad.append(f"status is {now_fields['status_id']}, expected {item['draft_status_id']}")
    return "; ".join(bad) or None


def allowed(issue_id, cfg) -> bool:
    ids = cfg.get("approve_issue_ids", [])
    return ids == "all" or (isinstance(ids, list) and int(issue_id) in [int(i) for i in ids])


def finish_approve(conn, item_id, n: int, posted: bool, recovered: bool, now_fields=None) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    item = get_item(conn, item_id)
    if item["state"] == "approved":
        conn.execute("COMMIT")
        return {"ok": True, "item": item_id, "state": "approved", "posted": False, "recovered": False,
                "reason": None, "already": True}
    mismatch = fields_mismatch(item, now_fields) if n == 1 and now_fields else None
    if n == 1 and not mismatch:
        if item["state"] != "approved":
            extra = {}
            if (now_fields or {}).get("journal_id") is not None:
                # the comment Drip just posted must never come back as a new card (Easy8 strips the hidden marker)
                key = f"easy8:{item['issue_id']}:{now_fields['journal_id']}"
                merged = json.loads(item["merged_keys"] or "[]")
                extra["merged_keys"] = json.dumps(merged + ([key] if key not in merged else []))
            if (now_fields or {}).get("journal_id") is not None and item["url"] and "/issues/" in item["url"]:
                # B47: the card links to the comment Drip posted (Redmine puts the journal id in the anchor)
                extra["out_link"] = f"{re.sub(r'[#?].*$', '', item['url'])}#change-{now_fields['journal_id']}"
            set_state(conn, item, "approved", {"posted": posted, "recovered": recovered,
                                               **({"journal_id": now_fields["journal_id"]} if (now_fields or {}).get("journal_id") is not None else {})},
                      reason=None, **extra)
        state, reason = "approved", None
    else:
        reason = mismatch or (f"marker found {n} times" if n > 1 else
                              "comment not found after posting" if posted else "marker not found")
        if item["state"] in ("approving",):
            set_state(conn, item, "approve_failed", {"posted": posted, "reason": reason}, reason=reason)
        state = get_item(conn, item_id)["state"]
    conn.execute("COMMIT")
    return {"ok": state == "approved", "item": item_id, "state": state, "posted": posted,
            "recovered": recovered, "reason": reason}


# ---------- approve a mail card: a reply draft in Outlook, nothing sent (R46) ----------

M365 = "mcp__claude_ai_Microsoft_365__"
REPLY_TOOL = M365 + "outlook_create_reply_draft"


def claude_bin() -> str:
    return os.environ.get("DRIP_V2_CLAUDE_BIN") or str(Path.home() / ".local/bin/claude")


BULLET = re.compile(r"^\s*[-*+]\s+")
NUMBERED = re.compile(r"^\s*\d+[.)]\s+")


def md_to_plain(md: str) -> str:
    """kontrola-5: a Teams reply is pasted by Marek into Teams as plain text, so no Markdown markers (**, _, `, #, >,
    [text](url)); line breaks and lists stay ("* item" becomes "- item", numbered lists as they are)."""
    out = []
    for ln in (md or "").splitlines():
        if re.fullmatch(r"\s*```.*", ln):
            continue
        if re.fullmatch(r"\s*([-*_])(\s*\1){2,}\s*", ln):  # a horizontal rule
            ln = ""
        ln = re.sub(r"^\s{0,3}#{1,6}\s+", "", ln)
        ln = re.sub(r"^(\s*)>\s?", r"\1", ln)
        ln = re.sub(r"^(\s*)[*+]\s+", r"\1- ", ln)
        ln = re.sub(r"!?\[([^\]]+)\]\(([^)\s]+)\)", lambda m: m[1] if m[1] == m[2] else f"{m[1]} ({m[2]})", ln)
        ln = re.sub(r"(\*\*|__)(?=\S)(.+?)(?<=\S)\1", r"\2", ln)
        ln = re.sub(r"(?<![\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])", r"\1", ln)
        ln = re.sub(r"(?<![\w_])_(?=\S)([^_]+?)(?<=\S)_(?![\w_])", r"\1", ln)
        ln = re.sub(r"~~(?=\S)(.+?)(?<=\S)~~", r"\1", ln)
        ln = re.sub(r"`([^`]+)`", r"\1", ln)
        out.append(ln)
    return "\n".join(out)


def md_to_html(md: str) -> str:
    """The approved draft (Markdown) as the HTML Outlook's reply tool accepts (p, br, strong, em, code, a, ul/ol/li)."""
    def inline(t: str) -> str:
        t = html.escape(t, quote=False)
        t = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", lambda m: f'<a href="{html.escape(m.group(2))}">{m.group(1)}</a>', t)
        t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
        t = re.sub(r"(?<![*\w])\*(?!\s)(.+?)(?<!\s)\*(?![*\w])", r"<em>\1</em>", t)
        return re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    out = []
    for block in re.split(r"\n\s*\n", (md or "").strip()):
        lines = [ln for ln in block.splitlines() if ln.strip()]
        if lines and all(BULLET.match(ln) for ln in lines):
            out.append("<ul>" + "".join(f"<li>{inline(BULLET.sub('', ln))}</li>" for ln in lines) + "</ul>")
        elif lines and all(NUMBERED.match(ln) for ln in lines):
            out.append("<ol>" + "".join(f"<li>{inline(NUMBERED.sub('', ln))}</li>" for ln in lines) + "</ol>")
        elif lines:
            out.append("<p>" + "<br>".join(inline(ln) for ln in lines) + "</p>")
    return "".join(out)


def outlook_reply_draft(message_id: str, body_html: str) -> dict:
    """Create ONE reply draft in Marek's Outlook through Claude's Microsoft 365 connector (the server has no Graph
    token of its own). Only that tool is allowed; a hook records the call. Returns {ok, id, link, calls, exact}."""
    import tempfile
    cap = Path(tempfile.mkdtemp(prefix="reply-", dir=str(DATA)))
    settings = {"hooks": {"PostToolUse": [{"matcher": "mcp__.*", "hooks": [
        {"type": "command", "command": f"'{sys.executable}' '{HERE / 'capture_hook.py'}'"}]}]}}
    prompt = (f"Call {REPLY_TOOL} exactly once with messageId \"{message_id}\", bodyType \"html\" and as body the text "
              "between the lines BODY START and BODY END, copied character for character. Call no other tool, then "
              f"reply DONE.\nBODY START\n{body_html}\nBODY END")
    try:
        p = subprocess.run([claude_bin(), "-p", prompt, "--model", "sonnet", "--settings", json.dumps(settings),
                            "--allowedTools", REPLY_TOOL, "--tools", "", "--permission-mode", "dontAsk",
                            "--output-format", "json", "--no-session-persistence"],
                           capture_output=True, text=True, timeout=180, env={**os.environ, "DRIP_CAPTURE_DIR": str(cap)})
        err = "" if p.returncode == 0 else (p.stderr or p.stdout)[-200:]
    except (OSError, subprocess.TimeoutExpired) as e:
        err = str(e)
    calls = []
    for f in sorted(cap.glob("*.json")):
        try:
            c = json.loads(f.read_text())
        except ValueError:
            continue
        if c.get("tool") == REPLY_TOOL:
            calls.append(c)
    __import__("shutil").rmtree(cap, ignore_errors=True)  # what matters goes into the card's event
    out = {"ok": False, "calls": len(calls), "error": err or None}
    if calls:
        blob = json.dumps(calls[0].get("response"))
        link = re.search(r'webLink\\?"\s*:\s*\\?"(https://[^"\\]+)', blob)
        mid = re.search(r'"id\\?"\s*:\s*\\?"([A-Za-z0-9+/=_-]{6,})', blob)
        sent_body = (calls[0].get("input") or {}).get("body") or ""
        out.update(ok=bool(link or mid) and "error" not in blob.lower()[:200], link=link.group(1) if link else None,
                   id=mid.group(1) if mid else None, exact=sent_body.strip() == body_html.strip())
    return out


def approve_mail(conn, item_id, given_hash) -> dict:
    """Schválit on a mail card: one reply draft in Outlook, sent by nobody. A second click (or a click while the first
    still runs, serialised by the server's lock) finds the card approved and creates nothing."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] == "approved":
            conn.execute("COMMIT")
            return {"ok": True, "item": item_id, "state": "approved", "already": True, "link": item["out_link"]}
        if item["state"] == "approving":
            started = conn.execute("SELECT MAX(at) AS at FROM agenda_events WHERE item_id = ? AND to_state = 'approving'",
                                   (item_id,)).fetchone()["at"]
            if started and now_utc() - parse_time(started) < timedelta(minutes=APPROVE_STALE_MIN + 2):
                conn.execute("COMMIT")
                return {"ok": False, "item": item_id, "state": "approving", "error": "approval in progress"}
            reason = ("I am not sure the draft was created in Outlook. Look in Drafts in Outlook; "
                      "Approve again will create another draft.")
            set_state(conn, item, "approve_failed", {"reason": reason}, reason=reason)
            conn.execute("COMMIT")
            return {"ok": False, "item": item_id, "state": "approve_failed", "reason": reason}
        if item["state"] not in ("waiting", "approve_failed") or item["draft_text"] is None:
            raise Fail(f"nothing to approve (state {item['state']})", 1)
        if given_hash != item["draft_hash"] or draft_hash(item["draft_text"], item["draft_assignee_id"],
                                                          item["draft_status_id"]) != given_hash:
            raise Fail("draft changed", 1)
        if not item["mail_id"]:
            raise Fail("the card has no mail to reply to", 1)
        set_state(conn, item, "approving", {"intent": "outlook_reply_draft", "draft_hash": given_hash})
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    res = outlook_reply_draft(item["mail_id"], md_to_html(item["draft_text"]))
    conn.execute("BEGIN IMMEDIATE")
    item = get_item(conn, item_id)
    if res["ok"] and res["calls"] == 1:
        set_state(conn, item, "approved", {"outlook": res}, reason=None, out_link=res.get("link"))
        state, reason = "approved", None
    else:
        reason = ("The draft was not created in Outlook: " + (res.get("error") or "the connector returned no draft")) if not res["calls"] \
            else f"Outlook returned {res['calls']} attempts at a draft; check Drafts in Outlook."
        set_state(conn, item, "approve_failed", {"outlook": res}, reason=reason, out_link=res.get("link"))
        state = "approve_failed"
    conn.execute("COMMIT")
    return {"ok": state == "approved", "item": item_id, "state": state, "reason": reason, "link": res.get("link"),
            "exact": res.get("exact")}


def approve(conn, item_id, given_hash, cfg) -> dict:
    pre = get_item(conn, item_id)
    if pre["source"] == "lesson":  # R58: Marek's „ok“ on "Lessons for the agent"
        return apply_lessons(conn, item_id, given_hash)
    if pre["source"] == "mail":
        if pre["draft_text"] and pre["state"] in ("waiting", "approve_failed") and NOT_FOR_EASY8.search(pre["draft_text"]):
            raise Fail("The draft still has notes for you or gaps [?]. Edit it, then approve.", 1)
        return approve_mail(conn, item_id, given_hash)
    if pre["draft_text"] and pre["state"] in ("waiting", "approve_failed") and NOT_FOR_EASY8.search(pre["draft_text"]):
        raise Fail("The draft still has notes for you or gaps [?]. Edit it, then approve.", 1)
    known = known_journals(conn, item_id)
    if known is None and pre["state"] in ("waiting", "approve_failed") and pre["issue_id"]:
        known = journal_ids(pre["issue_id"])  # before posting: what is already there
    conn.execute("BEGIN IMMEDIATE")
    try:
        item = get_item(conn, item_id)
        if item["state"] in ("approving", "approved"):
            conn.execute("COMMIT")
            n, cur = read_back(item["issue_id"], item["approve_marker"], item["draft_text"],
                               approve_started(conn, item_id), known_journals(conn, item_id))
            if n == 1 or item["state"] == "approved":
                return finish_approve(conn, item_id, n, posted=False, recovered=item["state"] == "approving",
                                      now_fields=cur)
            # approving, marker not there: another call may be posting right now
            started = conn.execute("SELECT MAX(at) AS at FROM agenda_events WHERE item_id = ? AND to_state = "
                                   "'approving'", (item_id,)).fetchone()["at"]
            if started and now_utc() - parse_time(started) < timedelta(minutes=APPROVE_STALE_MIN):
                return {"ok": False, "item": item_id, "state": "approving", "posted": False,
                        "error": "approval in progress"}
            return finish_approve(conn, item_id, n, posted=False, recovered=False, now_fields=cur)
        if item["state"] not in ("waiting", "approve_failed") or item["draft_text"] is None:
            raise Fail(f"nothing to approve (state {item['state']})", 1)
        if given_hash != item["draft_hash"] or draft_hash(
                item["draft_text"], item["draft_assignee_id"], item["draft_status_id"]) != given_hash:
            raise Fail("draft changed", 1)
        if item["source"] == "teams":  # F4: nothing goes to Teams from Drip; the card offers copy + "Odesláno v Teams"
            raise Fail("Drip sends nothing to Teams: copy the reply from the card and send it in Teams yourself.", 1)
        if item["source"] == "idea":  # R57: an idea has no task to comment on; the result stays with Marek
            raise Fail("An idea has nowhere to post to: the result is on the card and in the project folder; mark it Done.", 1)
        if item["source"] != "easy8" or not item["issue_id"]:
            raise Fail("only Easy8 items can be approved", 1)
        if not allowed(item["issue_id"], cfg):
            raise Fail(f"issue {item['issue_id']} is not in approve_issue_ids", 1)
        marker = item["approve_marker"] or uuid.uuid4().hex
        set_state(conn, item, "approving", {"intent": "post", "marker": marker, "issue_id": item["issue_id"],
                                             "draft_hash": given_hash, "known": known}, approve_marker=marker)
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    since = approve_started(conn, item_id)
    known = known_journals(conn, item_id)
    n, cur = read_back(item["issue_id"], marker, item["draft_text"], since, known)
    if n >= 1:
        return finish_approve(conn, item_id, n, posted=False, recovered=True, now_fields=cur)
    text = f"{item['draft_text']}\n\n<!-- drip:{marker} -->"
    args = ["issue", "update", "-id", str(item["issue_id"]), "-notes", text]
    if item["draft_assignee_id"]:
        args += ["-assigned-to-id", str(item["draft_assignee_id"])]
    if item["draft_status_id"]:
        args += ["-status-id", str(item["draft_status_id"])]
    code, data, err = easy8_call(args + ["-json"])
    n, cur = read_back(item["issue_id"], marker, item["draft_text"], since, known)
    res = finish_approve(conn, item_id, n, posted=True, recovered=False, now_fields=cur)
    if code != 0 and res["state"] != "approved":
        res["reason"] = f"post failed: {err or data}"
        conn.execute("UPDATE agenda_items SET reason = ? WHERE id = ?", (res["reason"], item_id))
    return res


# ---------- time ----------

def billable_for(conn, folder: str | None, task: str, fmap: dict) -> int:
    """/log order: Connections billable -> client folder = 1 -> Drip list item / list -> 0."""
    if folder:
        f = Path(folder)
        for p in (f, *f.parents):
            if str(p) in fmap.get("billable", {}):
                return int(fmap["billable"][str(p)])
        if is_client_folder(folder):
            return 1
    have = existing_tables(conn)
    if "list_items" in have:
        r = conn.execute("SELECT billable FROM list_items WHERE task_id = ? AND COALESCE(archived,0) = 0 "
                         "LIMIT 1", (task,)).fetchone()
        if r:
            return int(r["billable"])
    if "lists" in have:
        r = conn.execute("SELECT billable FROM lists WHERE task_id = ? LIMIT 1", (task,)).fetchone()
        if r:
            return int(r["billable"])
    return 0


ENTRY_ID = re.compile(r"^(?:new entry|session)\s+(\S+?):")


def remember_task(conn, item, task: str, typed: bool):
    """Marek typed or picked the task for a card whose folder names none: remember it for that folder (inside the open write)."""
    folder = item["folder"]
    if typed and folder and not item["issue_id"] and not folder_task(folder) and str(task).isdigit():
        picks = meta_get(conn, "task_picks", {}) or {}
        picks[folder] = str(task)
        meta_set(conn, "task_picks", picks)


def adoptable_entry(conn, task: str, minutes: int, day: str) -> str | None:
    """A Review row that a session's own /log wrote for exactly this time, not yet joined to any card: the finish command takes
    it over instead of writing a second one ("never two rows", B check 3)."""
    if "adhoc_entries" not in existing_tables(conn):
        return None
    r = conn.execute(
        """SELECT e.id FROM adhoc_entries e WHERE e.task_id = ? AND e.date = ? AND e.duration_minutes = ?
             AND COALESCE(e.logged, 0) = 0 AND COALESCE(e.marked_to_log, 0) = 1 AND COALESCE(e.is_todo, 0) = 0
             AND TRIM(COALESCE(e.comment, '')) != ''
             AND NOT EXISTS (SELECT 1 FROM agenda_links l WHERE l.kind = 'time_entry' AND l.ref = e.id)
           ORDER BY e.start_time DESC LIMIT 1""", (task, day, minutes)).fetchone()
    return r["id"] if r else None


def log_time(conn, db: Path, item_id, minutes: int, comment: str, task=None, billable=None, adopt=False) -> dict:
    item = get_item(conn, item_id)
    fmap = folder_map(conn)
    conn.commit()  # a refreshed folder map is a write: let go of the lock before drip_log writes the same file
    typed = bool(task)
    if not task:
        task = item["issue_id"]
        if not task and item["folder"]:
            for k, v in fmap["issues"].items():
                if v == item["folder"]:
                    task = k
                    break
        if not task and item["folder"]:
            task = picked_task(conn, item["folder"])
    if not task or not str(task).isdigit():
        raise Fail("no Easy8 task for this item; pass --task")
    if not comment.strip():
        raise Fail("--comment must not be empty")
    task = str(task)
    if billable is None:
        billable = billable_for(conn, item["folder"], task, fmap)
    # MVP v2: items live on a copy of Drip's DB, the time entry goes to the DB named by DRIP_V2_LOG_DB
    # (Drip's real one), exactly as /log writes it. Without the variable it stays on --db.
    db = Path(os.environ.get("DRIP_V2_LOG_DB") or db)
    if adopt:
        taken = adoptable_entry(conn, task, minutes, local_today().isoformat())
        if taken:
            lines = [f"adopted entry {taken}: {minutes}m"]
            conn.execute("BEGIN IMMEDIATE")
            item = get_item(conn, item_id)
            detail = {"time": {"task": task, "minutes": minutes, "billable": billable, "comment": comment, "out": lines, "adopted": taken}}
            if item["state"] != "done":
                set_state(conn, item, "done", detail)
            add_event(conn, item_id, "done", "done", detail, kind="time")
            add_link(conn, item_id, "time_entry", taken)
            remember_task(conn, item, task, typed)
            conn.execute("COMMIT")
            return {"ok": True, "item": item_id, "task": task, "minutes": minutes, "billable": billable,
                    "comment": comment, "state": "done", "drip_log": lines}
    plan = subprocess.run([sys.executable, str(DRIP_LOG), "plan", "--task", task, "--minutes", str(minutes),
                           "--db", str(db)], capture_output=True, text=True, timeout=60)
    if plan.returncode != 0:
        raise Fail(f"drip_log plan: {plan.stderr.strip()}")
    chunks = len(json.loads(plan.stdout)["chunks"])
    args = [sys.executable, str(DRIP_LOG), "apply", "--task", task, "--minutes", str(minutes),
            "--billable", str(billable), "--db", str(db)]
    for _ in range(chunks):
        args += ["--comment", comment]
    p = subprocess.run(args, capture_output=True, text=True, timeout=60)
    if p.returncode != 0:
        raise Fail(f"drip_log apply: {p.stderr.strip()}")
    lines = [ln for ln in p.stdout.splitlines() if ln.strip()]
    conn.execute("BEGIN IMMEDIATE")
    item = get_item(conn, item_id)
    detail = {"time": {"task": task, "minutes": minutes, "billable": billable, "comment": comment, "out": lines}}
    if item["state"] != "done":
        set_state(conn, item, "done", detail)
    add_event(conn, item_id, "done", "done", detail, kind="time")
    for ln in lines:  # B check 3: every Review row this wrote is joined to the card
        m = ENTRY_ID.match(ln)
        if m:
            add_link(conn, item_id, "time_entry", m.group(1))
    remember_task(conn, item, task, typed)
    conn.execute("COMMIT")
    return {"ok": True, "item": item_id, "task": task, "minutes": minutes, "billable": billable,
            "comment": comment, "state": "done", "drip_log": lines}


def card_minutes(conn, item_id) -> int:
    """Minutes Marek already logged on the card (its 'time' events, as the History counts them)."""
    total = 0
    for r in conn.execute("SELECT detail FROM agenda_events WHERE item_id = ? AND kind = 'time'", (item_id,)):
        total += int(((json.loads(r["detail"] or "{}") or {}).get("time") or {}).get("minutes") or 0)
    return total


def finish_card(conn, db: Path, item_id, minutes: int | None = None, comment: str | None = None, by: str = "session",
                task: str | None = None) -> dict:
    """The one way a card is closed from either side (Marek 30 Nov, "/finish, log 2h"): the session's finish command
    and Drip's Finish button both end here. The card becomes done; with minutes one Review row (at most 120 min each) is
    written on the card's task and joined to the card. Asked again it changes nothing: a card that already has logged time
    answers `already_logged` and writes no second row, so the session and Drip can both say "log 2h" safely. Nothing
    reaches Easy8: Review's Log sends it."""
    item = get_item(conn, item_id)
    if item["state"] == "approving":
        raise Fail("The comment is still being posted; finish the card when it is posted.", 1)
    if minutes is not None and not 1 <= int(minutes) <= 600:
        raise Fail("minutes must be 1 to 600")
    prior = card_minutes(conn, item_id)
    first = not conn.execute("SELECT 1 FROM agenda_events WHERE item_id = ? AND kind = 'finish'", (item_id,)).fetchone()
    out = {"ok": True, "item": item_id, "state": "done", "minutes": prior or None, "already_logged": False, "first_finish": first}
    if minutes is not None and prior:
        out["already_logged"] = True
    elif minutes is not None:
        text = " ".join((comment or "").split())[:200] or " ".join((item["title"] or "Work on the card").split())[:200]
        try:
            res = log_time(conn, db, item_id, int(minutes), text, task=task, adopt=(by == "session"))
            out.update(minutes=int(minutes), task=res["task"], billable=res["billable"], comment=text, drip_log=res["drip_log"])
        except Fail as e:
            if "no Easy8 task" not in str(e):
                raise
            # no task to log on: the card is still closed; it waits in Log time until Marek types the task
            out["needs_task"] = True
            if item["state"] != "done":
                conn.execute("BEGIN IMMEDIATE")
                set_state(conn, get_item(conn, item_id), "done", {"action": "finish", "by": by, "needs_task": True})
                conn.execute("COMMIT")
    elif item["state"] != "done":
        conn.execute("BEGIN IMMEDIATE")
        try:
            set_state(conn, get_item(conn, item_id), "done", {"action": "finish", "by": by})
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
    conn.execute("BEGIN IMMEDIATE")
    add_event(conn, item_id, "done", "done", {"finish": {"by": by, "minutes": out["minutes"], "already_logged": out["already_logged"]}}, kind="finish")
    conn.execute("COMMIT")
    if item["source"] in ("drip", "plan"):
        feedback_item_done(conn, item_id)
    return out


# ---------- lock ----------

def lock(conn, owner: str, release: bool = False) -> dict:
    conn.execute("BEGIN IMMEDIATE")
    cur = meta_get(conn, "lock")
    now = now_utc()
    if release:
        if cur and cur.get("owner") == owner:
            conn.execute("DELETE FROM agenda_meta WHERE key = 'lock'")
        conn.execute("COMMIT")
        return {"ok": True, "held": False, "released": bool(cur and cur.get("owner") == owner)}
    stale = not cur or now - parse_time(cur["heartbeat_at"]) > timedelta(minutes=LOCK_STALE_MIN)
    if not cur or cur["owner"] == owner or stale:
        taken = bool(cur) and cur["owner"] != owner
        since = cur["since"] if cur and cur["owner"] == owner else iso(now)
        meta_set(conn, "lock", {"owner": owner, "since": since, "heartbeat_at": iso(now)})
        conn.execute("COMMIT")
        return {"ok": True, "held": True, "owner": owner, "since": since, "taken_over": taken,
                "previous_owner": cur["owner"] if taken else None}
    conn.execute("COMMIT")
    return {"ok": True, "held": False, "owner": cur["owner"], "heartbeat_at": cur["heartbeat_at"]}


# ---------- CLI ----------

def main(argv=None) -> int:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--db", type=Path, default=Path(os.environ.get("DRIP_V2_DB") or DB_PATH))
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init", parents=[common])
    s = sub.add_parser("ingest", parents=[common])
    s.add_argument("--dry-run", action="store_true")
    s.add_argument("--rescan-folders", action="store_true")
    s.add_argument("--input", type=Path, help="read the payload from a file instead of stdin")
    sub.add_parser("now", parents=[common])
    s = sub.add_parser("history", parents=[common])
    s.add_argument("--week", help="a Monday, YYYY-MM-DD (default: this week)")
    s = sub.add_parser("act", parents=[common])
    s.add_argument("--item", type=int)
    s.add_argument("--action", required=True, choices=list(ACT_TO) + ["feedback", "reason"])
    s.add_argument("--session-id")
    s.add_argument("--text")
    s.add_argument("--file", action="append", help="feedback: a saved screenshot path (repeatable)")
    s.add_argument("--check", action="store_true", help="only say whether the action is allowed now; write nothing")
    s.add_argument("--to", choices=list(PLAN_COLUMNS), help="later: the plan column")
    s.add_argument("--list-id", help="later: Plan's default list (the one last added to)")
    s = sub.add_parser("reopen", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s = sub.add_parser("batch-card", parents=[common])
    s.add_argument("--title", required=True)
    s.add_argument("--text-file", type=Path, required=True)
    s.add_argument("--prompt-file", type=Path, required=True)
    s = sub.add_parser("link", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--kind", required=True)
    s.add_argument("--ref", required=True)
    s.add_argument("--detail", default="{}")
    s = sub.add_parser("draft", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--text-file", type=Path, required=True)
    s.add_argument("--assignee-id", type=int)
    s.add_argument("--assignee-name")
    s.add_argument("--status-id", type=int)
    s.add_argument("--status-name")
    s = sub.add_parser("approve", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--draft-hash", required=True)
    s = sub.add_parser("time", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--minutes", type=int, required=True)
    s.add_argument("--comment", required=True)
    s.add_argument("--task")
    s.add_argument("--billable", type=int, choices=[0, 1])
    s = sub.add_parser("finish", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--minutes", type=int)
    s.add_argument("--comment")
    s.add_argument("--by", choices=["session", "drip"], default="session")
    s.add_argument("--task")
    s = sub.add_parser("noise-rule", parents=[common])
    s.add_argument("--key", required=True)
    s.add_argument("--choice", required=True, choices=["mute", "keep"])
    s = sub.add_parser("pick-folder", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s.add_argument("--folder", required=True)
    s = sub.add_parser("notes", parents=[common])
    s = sub.add_parser("note-state", parents=[common])
    s.add_argument("--id", type=int, required=True)
    s.add_argument("--state", required=True, choices=list(NOTE_STATES))
    s.add_argument("--batch")
    s = sub.add_parser("suggest", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s = sub.add_parser("score", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s = sub.add_parser("examples", parents=[common])
    s.add_argument("--item", type=int, required=True)
    s = sub.add_parser("lessons", parents=[common])
    s.add_argument("--rollback-check", action="store_true")
    s = sub.add_parser("daily", parents=[common])
    s = sub.add_parser("plan-session", parents=[common])
    s.add_argument("--item", required=True, help="the Backlog item's id")
    s = sub.add_parser("feedback-prep", parents=[common])
    s.add_argument("--now", action="store_true", help="run at once: no 07:00 gate, no daily date (catch-up after an install)")
    s = sub.add_parser("idea", parents=[common])
    s.add_argument("--text", required=True)
    s = sub.add_parser("shadow", parents=[common])
    s.add_argument("--phase", required=True, choices=["state", "switch", "start", "end", "flag", "draft", "use", "edit", "ignore", "shown", "opened"])
    s.add_argument("--item", type=int)
    s = sub.add_parser("lock", parents=[common])
    s.add_argument("--owner", required=True)
    s.add_argument("--release", action="store_true")

    try:
        a = p.parse_args(argv)
    except SystemExit as e:
        if e.code:
            print(json.dumps({"ok": False, "error": "bad arguments"}))
        return int(e.code or 0)
    try:
        cfg = load_config()
        if a.cmd in ("draft", "act", "link", "finish", "note-state", "shadow", "feedback-prep", "plan-session", "reopen", "batch-card"):
            # Cards and drafts go only into the database the Agenda server runs on (DATA/items-db) = Drip's
            # real DB in the installed app (R38), its agenda_* tables only. Any other --db is refused.
            pinned = DATA / "items-db"
            target = Path(pinned.read_text().strip()) if pinned.exists() else None
            if target is None or Path(a.db).resolve() != target.resolve():
                raise Fail("draft/act/link run only on the database of the Drip v2 page's server", 1)
        if a.cmd in ("approve", "time", "suggest", "idea", "score", "lessons", "shadow", "daily", "feedback-prep", "plan-session", "pick-folder", "noise-rule"):  # only the Agenda server
            key_file = DATA / ".server-key"
            given = os.environ.get("DRIP_V2_SERVER_KEY", "")
            if not given or not key_file.exists() or given != key_file.read_text().strip():
                raise Fail(f"{a.cmd} runs only from the Drip v2 page (Marek's click)", 1)
        if a.cmd == "history":  # reads only: a connection that cannot write, no schema repair
            print(json.dumps(history_view(connect_ro(a.db), a.week), ensure_ascii=False))
            return 0
        conn = connect(a.db)
        if a.cmd == "init":
            have = existing_tables(conn)
            created = ensure_schema(conn)
            out = {"ok": True, "created": created, "existing": sorted(set(SCHEMA) & have)}
        else:
            if a.cmd == "ingest" and a.dry_run:
                conn.execute("BEGIN IMMEDIATE")
            if set(SCHEMA) - existing_tables(conn):
                ensure_schema(conn)
            if a.cmd == "ingest":
                raw = a.input.read_text(encoding="utf-8") if a.input else sys.stdin.read()
                payload = json.loads(raw)
                if not a.dry_run:
                    conn.execute("BEGIN IMMEDIATE")
                try:
                    res = ingest(conn, payload, cfg, rescan=a.rescan_folders)
                    if a.dry_run:
                        ids = sorted(set(res["added"] + res["info"] + res["updated"] + res["answered"]))
                        rows = [conn.execute("SELECT * FROM agenda_items WHERE id = ?", (i,)).fetchone() for i in ids]
                        view = now_view(conn, cfg)
                        res["would"] = {"cards": view["cards"], "info": view["info"], "counts": view["counts"],
                                        "touched": [card_out(conn, r) for r in rows]}
                        conn.execute("ROLLBACK")
                    else:
                        conn.execute("COMMIT")
                except Exception:
                    if conn.in_transaction:
                        conn.execute("ROLLBACK")
                    raise
                out = {"ok": True, "dry_run": a.dry_run,
                       **{k: (len(v) if isinstance(v, list) and k != "would" else v) for k, v in res.items()},
                       "ids": {k: res[k] for k in ("added", "updated", "answered", "info")}}
            elif a.cmd == "now":
                conn.execute("BEGIN IMMEDIATE")
                out = {"ok": True, **now_view(conn, cfg)}
                conn.execute("COMMIT")
            elif a.cmd == "act":
                out = act(conn, a.item, a.action, a.session_id, a.text, a.check, a.to, a.list_id, a.file)
            elif a.cmd == "reopen":
                out = reopen(conn, a.item)
            elif a.cmd == "batch-card":
                out = batch_card(conn, a.title, a.text_file.read_text(encoding="utf-8"), a.prompt_file.read_text(encoding="utf-8"))
            elif a.cmd == "link":
                out = add_link(conn, a.item, a.kind, a.ref, json.loads(a.detail))
            elif a.cmd == "draft":
                out = save_draft(conn, a.item, a.text_file, a.assignee_id, a.assignee_name,
                                 a.status_id, a.status_name)
            elif a.cmd == "approve":
                out = approve(conn, a.item, a.draft_hash, cfg)
            elif a.cmd == "idea":
                out = add_idea(conn, a.text, cfg)
            elif a.cmd == "score":
                out = score_start(conn, a.item, json.loads(sys.stdin.read() or "{}"))
            elif a.cmd == "examples":
                out = {"ok": True, "examples": agent_examples(conn, a.item)}
            elif a.cmd == "lessons":
                if a.rollback_check:
                    out = check_rollback(conn, cfg)
                else:
                    out = propose_lessons(conn, json.loads(sys.stdin.read() or "[]"), cfg)
            elif a.cmd == "shadow":
                body = json.loads(sys.stdin.read() or "{}") if a.phase in ("switch", "start", "end", "flag", "draft") else {}
                if a.phase == "state":
                    out = shadow_state(conn)
                elif a.phase == "switch":
                    out = shadow_switch(conn, bool(body.get("on")))
                elif a.phase == "opened":
                    if a.item is None:
                        raise Fail("shadow opened needs --item")
                    out = shadow_opened(conn, a.item)
                elif a.phase in ("use", "edit", "ignore", "shown"):
                    if a.item is None:
                        raise Fail("shadow choice needs --item")
                    out = shadow_choice(conn, a.item, a.phase)
                else:
                    if a.item is None:
                        raise Fail("shadow needs --item")
                    out = shadow_record(conn, a.item, a.phase, body)
            elif a.cmd == "daily":
                out = daily_gather(conn, cfg)
            elif a.cmd == "plan-session":
                out = plan_session(conn, a.item, cfg)
            elif a.cmd == "feedback-prep":
                out = feedback_prep(conn, cfg, a.now)
            elif a.cmd == "noise-rule":
                out = noise_choice(conn, a.key, a.choice)
            elif a.cmd == "pick-folder":
                out = pick_folder(conn, a.item, a.folder, cfg)
            elif a.cmd == "notes":
                out = notes_view(conn)
            elif a.cmd == "note-state":
                out = note_state(conn, a.id, a.state, a.batch)
            elif a.cmd == "finish":
                out = finish_card(conn, a.db, a.item, a.minutes, a.comment, a.by, a.task)
            elif a.cmd == "time":
                out = log_time(conn, a.db, a.item, a.minutes, a.comment, a.task, a.billable)
            elif a.cmd == "suggest":
                out = take_suggestion(conn, a.item, json.loads(sys.stdin.read() or "{}"))
            else:
                out = lock(conn, a.owner, a.release)
        print(json.dumps(out, ensure_ascii=False))
        return 0 if out.get("ok", True) else 1
    except Fail as e:
        print(json.dumps({"ok": False, "error": str(e), **e.extra}, ensure_ascii=False))
        return e.code
    except (json.JSONDecodeError, sqlite3.Error, OSError, KeyError, ValueError, TypeError) as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    sys.exit(main())
