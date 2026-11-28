#!/usr/bin/env python3
"""PreToolUse hook for sessions started from the Agenda (R47a): refuse whatever would go to people or outside.

Rules live in session_tools.py. Fails closed: if anything here breaks, the tool call is refused, never let through.
Prints Claude Code's hook JSON; a refusal reaches the session as the reason, so it can make a draft instead.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

ADVICE = (" Nothing leaves a Drip session: prepare a draft for Approve on the card (the draft command) or ask Marek "
          "(the act --action waiting command).")


def decide(tool: str, args: dict, cwd: str | None = None) -> str | None:
    """None = allowed; otherwise the reason it is refused."""
    import session_tools as t
    for label, names in t.DENY.items():
        if tool in names:
            return f"{tool}: {label}."
    if tool.startswith("mcp__"):
        if tool in t.ALLOW_BACK:
            return None
        words = re.split(r"[_\-]+", tool.split("__", 2)[-1].lower())
        first = next((w for w in words if w in t.WRITE_VERBS or w in t.READ_VERBS), None)
        if set(words) & t.STRONG_WRITE_VERBS or first in t.WRITE_VERBS:
            return f"{tool}: a tool that sends or changes data outside this computer."
        if first is None:
            return f"{tool}: it is not clear that it only reads (not in the list of allowed exceptions)."
        return None
    if tool == "Bash":
        cmd = str(args.get("command") or "")
        if own_report(cmd):
            return None
        for why, rx in t.BASH_DENY:
            if re.search(rx, cmd, re.I):
                return f"Command refused ({why})."
        bad = script_with_http(cmd, cwd)
        if bad:
            return f"Command refused (the script {bad} contains http; python/node scripts that reach the web are not allowed)."
        return None
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit", "Read", "Grep", "Glob"):
        path = str(args.get("file_path") or args.get("notebook_path") or args.get("path") or "")
        if tool in ("Grep", "Glob"):
            path += " " + str(args.get("pattern") or "") + " " + str(args.get("glob") or "")
        if ".server-key" in path:
            return "Drip's server key is not for sessions."
        for why, rx in t.SECRET_FILES:
            if re.search(rx, path, re.I):
                return f"File refused ({why})."
        code = path.startswith(str(HERE) + "/") or "/productivity-agent-drip/agenda/" in path or "/Drip.app/" in path
        if tool != "Read" and code and "/agenda/data/drafts/" not in path:
            return "A session does not edit the Agenda code."
    return None


def script_with_http(cmd: str, cwd: str | None) -> str | None:
    """kontrola-6: `python3 file.py` / `node file.js` where the file (relative to the session's folder) holds http:
    a script the session wrote itself could send around the other rules. Returns the file name, or None."""
    import shlex
    try:
        tokens = shlex.split(cmd.replace(";", " ; ").replace("&&", " && ").replace("|", " | "), posix=True)
    except ValueError:
        return None
    base = Path(cwd or ".")
    for i, tok in enumerate(tokens):
        if not re.fullmatch(r"(?:.*/)?(?:python[0-9.]*|node)", tok):
            continue
        for arg in tokens[i + 1:]:
            if arg in (";", "&&", "|"):
                break
            if arg.startswith("-"):
                continue
            f = Path(arg).expanduser()
            f = f if f.is_absolute() else base / f
            try:
                if f.is_file() and f.stat().st_size < 2_000_000 and \
                        re.search(r"https?:|https?\b", f.read_text(encoding="utf-8", errors="replace"), re.I):
                    return f.name
            except OSError:
                pass
            break
    return None


def own_report(cmd: str) -> bool:
    """The one shell command a session needs from Drip: `python3 '<…>/agenda/drip_v2.py' draft|act --db … --item N …`,
    alone (no ;, &&, |, redirection or substitution outside quotes)."""
    import shlex
    try:
        lex = shlex.shlex(cmd, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        tokens = list(lex)
    except ValueError:
        return False
    if "`" in cmd or "$(" in cmd or "\n" in cmd.strip():
        return False
    if any(tok and set(tok) <= set(";&|<>()") for tok in tokens):
        return False
    return (len(tokens) >= 6 and tokens[0] == "python3" and tokens[1].endswith("/agenda/drip_v2.py")
            and tokens[2] in ("draft", "act") and tokens[3] == "--db" and tokens[4].endswith("/productivity.db")
            and "--item" in tokens and not ({"approve", "time"} & set(tokens[2:3])))


def main():
    try:
        data = json.load(sys.stdin)
        why = decide(str(data.get("tool_name") or ""), data.get("tool_input") or {}, data.get("cwd"))
    except Exception as e:  # fail closed
        why = f"Drip's guard failed ({type(e).__name__}), so the tool did not run."
    if why:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                                 "permissionDecisionReason": why + ADVICE}}, ensure_ascii=False))
    sys.exit(0)


if __name__ == "__main__":
    main()
