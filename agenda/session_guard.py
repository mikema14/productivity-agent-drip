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
        for why, rx in t.BASH_DENY:
            if re.search(rx, cmd, re.I):
                return f"Příkaz zakázán ({why})."
        return None
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit", "Read"):
        path = str(args.get("file_path") or args.get("notebook_path") or "")
        if ".server-key" in path:
            return "Klíč serveru Dripu není pro session."
        if tool != "Read" and (path.startswith(str(HERE) + "/") and "/data/drafts/" not in path or "/Drip.app/" in path):
            return "Kód Agendy session neupravuje."
    return None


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
