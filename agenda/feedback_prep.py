"""Daily prep of Marek's Drip feedback notes (the Backlog items in list "Drip feedback"): one read-only `claude -p` run per
note diagnoses it in the Drip repo and proposes the smallest fix; the result becomes a card in Waiting on you that Marek
starts himself. Nothing here edits a file or changes Drip.

Pure helpers only (command line, prompt, parsing, card text); the database side is in drip_v2.py `feedback_prep`.
"""
from __future__ import annotations

import json
import re

MODEL = "sonnet"
TIMEOUT_S = 15 * 60
MAX_PER_DAY = 5   # notes prepared per local day
WORKERS = 2       # runs at once
TRIES = 2         # a note whose prep failed twice gets a "prep failed" card
TOOLS = "Read,Grep,Glob"

SYSTEM = (
    "You prepare one feedback note about Drip, Marek's macOS Electron app, for him to decide on. The current folder is "
    "the Drip repository; read CLAUDE.md and DESIGN.md first. You may only Read, Grep and Glob: you never edit a file, "
    "run a command or reach anything outside the repository and the screenshot files named in the note (Read them, "
    "they show what Marek saw). Find what is wrong, where it comes from, and the smallest fix. Answer with JSON only: "
    "{\"problem\": \"what is wrong, in plain words\", \"cause\": \"the likely cause with file:line\", "
    "\"plan\": [\"smallest fix, step by step\"], \"done_when\": [\"2-5 checks someone else can run\"], "
    "\"size\": \"S, M or L\"}. If the note is not a defect or the code does not show a cause, say so in `problem` and "
    "keep `cause` honest (\"unknown\")."
)


def message(note: str, files: list[str]) -> str:
    shots = ("\n\nScreenshots (Read these files):\n" + "\n".join(files)) if files else ""
    return f"Marek's feedback note:\n{note}{shots}"


def command_line(claude: str, note: str, files: list[str], shots_dir: str | None = None) -> list[str]:
    """Tools Read, Grep and Glob only, no MCP, no slash commands, no settings of Marek's; the screenshot folder is the
    one extra place that may be read."""
    cmd = [claude, "-p", message(note, files), "--model", MODEL, "--system-prompt", SYSTEM, "--tools", TOOLS,
           "--allowedTools", TOOLS, "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "",
           "--output-format", "json", "--no-session-persistence"]
    if shots_dir:
        cmd += ["--add-dir", shots_dir]
    return cmd


def _lines(v, n: int = 8) -> list[str]:
    return [" ".join(str(x).split())[:400] for x in (v if isinstance(v, list) else [v] if v else []) if str(x).strip()][:n]


def parse(stdout: str) -> dict | None:
    """The run's diagnosis, or None for anything that is not the expected JSON (the caller counts it as a failed try)."""
    try:
        outer = json.loads(stdout or "")
        text = outer.get("result") if isinstance(outer, dict) else None
        if not isinstance(text, str) or outer.get("is_error"):
            return None
        m = re.search(r"\{.*\}", text, re.S)
        ans = json.loads(m.group(0)) if m else None
    except (ValueError, AttributeError):
        return None
    if not isinstance(ans, dict) or not str(ans.get("problem") or "").strip():
        return None
    size = str(ans.get("size") or "").strip().upper()[:1]
    return {"problem": " ".join(str(ans["problem"]).split())[:600], "cause": " ".join(str(ans.get("cause") or "unknown").split())[:400],
            "plan": _lines(ans.get("plan")), "done_when": _lines(ans.get("done_when")), "size": size if size in "SML" and size else "M"}


def body(note: str, diag: dict | None, error: str = "") -> str:
    """The card text (plain: the card shows it as written): the note, then the prepared diagnosis and plan; a failed prep says so."""
    out = [f"Your note: {note}", ""]
    if diag is None:
        out += [f"Prep failed twice ({error or 'no usable answer'}). Nothing was prepared; the note is still in your Backlog.", ""]
        return "\n".join(out)
    out += [f"What is wrong: {diag['problem']}", "", f"Likely cause: {diag['cause']}", "", "Smallest fix", ""]
    out += [f"{i}. {s}" for i, s in enumerate(diag["plan"], 1)]
    out += ["", "Done when", ""] + [f"{i}. {s}" for i, s in enumerate(diag["done_when"], 1)]
    out += ["", f"Size: {diag['size']}"]
    return "\n".join(out)


def build_prompt(note: str, diag: dict | None) -> str:
    """The ready prompt of the card's build step."""
    head = ("Build this fix for Drip on its own branch, in a git worktree of the Drip repository "
            "(Work/Drip/productivity-agent-drip), following Work/Drip/CLAUDE.md (read it first, especially the safety "
            "rules, the gates and the design rules). Never touch Marek's real database. All gates must be green "
            "(npm test, the Python tests, typecheck not above its baseline, npx vite build). Before you report, a "
            "separate agent must check the result independently against the Done-when below. Never push, merge or "
            "install without Marek's yes.\n\n")
    if diag is None:
        return head + f"Marek's feedback note (not diagnosed yet; diagnose it first, then fix the smallest thing):\n{note}\n"
    plan = "\n".join(f"{i}. {s}" for i, s in enumerate(diag["plan"], 1))
    done = "\n".join(f"{i}. {s}" for i, s in enumerate(diag["done_when"], 1))
    return (head + f"Marek's feedback note:\n{note}\n\nWhat is wrong: {diag['problem']}\nLikely cause: {diag['cause']}\n\n"
            f"Smallest fix:\n{plan}\n\nDone when:\n{done}\n\nSize: {diag['size']}\n")


def split_description(desc: str, title: str = "") -> tuple[str, list[str]]:
    """A Backlog item made by the sidebar note: `From Drip feedback (<stamp>): <note>` and, with screenshots,
    `Screenshots (n):` followed by one path per line. -> (the note, the screenshot paths)."""
    text = desc or ""
    note_part, _, shots = text.partition("\nScreenshots (")
    m = re.match(r"From Drip feedback \([^)]*\):\s*(.*)", note_part, re.S)
    note = (m.group(1) if m else note_part).strip()
    files = [ln.strip() for ln in shots.split("\n")[1:] if ln.strip()] if shots else []
    return (note if note and note != "(screenshot only)" else title or note), files
