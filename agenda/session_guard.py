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

ADVICE = (" Ze session Dripu nic neodchází ven: připrav koncept pro Schválit na kartě (příkaz draft) nebo se zeptej "
          "Marka (příkaz act --action waiting).")


def decide(tool: str, args: dict) -> str | None:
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
            return f"{tool}: nástroj, který odesílá nebo mění data mimo počítač."
        if first is None:
            return f"{tool}: není jasné, že jen čte (není v seznamu povolených výjimek)."
        return None
    if tool == "Bash":
        cmd = str(args.get("command") or "")
        if own_report(cmd):
            return None
        for why, rx in t.BASH_DENY:
            if re.search(rx, cmd, re.I):
                return f"Příkaz zakázán ({why})."
        return None
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit", "Read", "Grep", "Glob"):
        path = str(args.get("file_path") or args.get("notebook_path") or args.get("path") or "")
        if tool in ("Grep", "Glob"):
            path += " " + str(args.get("pattern") or "") + " " + str(args.get("glob") or "")
        if ".server-key" in path:
            return "Klíč serveru Dripu není pro session."
        for why, rx in t.SECRET_FILES:
            if re.search(rx, path, re.I):
                return f"Soubor zakázán ({why})."
        code = path.startswith(str(HERE) + "/") or "/productivity-agent-drip/agenda/" in path or "/Drip.app/" in path
        if tool != "Read" and code and "/agenda/data/drafts/" not in path:
            return "Kód Agendy session neupravuje."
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
        why = decide(str(data.get("tool_name") or ""), data.get("tool_input") or {})
    except Exception as e:  # fail closed
        why = f"Pojistka Dripu selhala ({type(e).__name__}), nástroj se proto nespustil."
    if why:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                                 "permissionDecisionReason": why + ADVICE}}, ensure_ascii=False))
    sys.exit(0)


if __name__ == "__main__":
    main()
