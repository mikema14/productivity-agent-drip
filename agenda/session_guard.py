#!/usr/bin/env python3
"""PreToolUse hook for sessions started from the Agenda (R47a): refuse whatever would go to people or outside.

Rules live in session_tools.py. Fails closed: if anything here breaks, the tool call is refused, never let through.
Prints Claude Code's hook JSON; a refusal reaches the session as the reason, so it can make a draft instead.
"""
from __future__ import annotations

import json
import os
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
        if os.environ.get("DRIP_GUARD_PATTERNS_OFF") == "1":  # test only (see server.session_tools); the sandbox is the barrier
            return None
        if own_report(cmd):
            return None
        for why, rx in t.BASH_DENY:
            if re.search(rx, cmd, re.I):
                return f"Command refused ({why})."
        bad = script_with_http(cmd, cwd)
        if bad:
            return f"Command refused (the script {bad} contains http; scripts that reach the web are not allowed)."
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
        if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit"):
            expand = os.path.expanduser(path)
            norm = os.path.normpath(os.path.join(cwd or "", expand)) if path else ""
            real = os.path.realpath(norm) if norm else ""
            home = os.path.normpath(os.path.expanduser("~"))
            for cand in dict.fromkeys([norm, real]):
                for why, rx in t.PROTECTED_PATHS:
                    if re.search(rx.replace("{HOME}", re.escape(home)), cand):
                        return f"{tool} refused: {why}. A session never writes files that run outside the sandbox."
            # a session writes only in its project folder and the drafts folder (R47a, product owner 28 Nov)
            project = os.path.realpath(os.environ.get("DRIP_PROJECT") or cwd or "")
            drafts = os.path.realpath(os.environ.get("DRIP_DRAFTS") or str(HERE / "data" / "drafts"))
            under = lambda root: bool(root) and (real == root or real.startswith(root.rstrip("/") + "/"))
            plans = os.path.join(os.path.realpath(os.path.join(home, ".claude")), "plans")
            if under(drafts):
                pass
            elif all(os.path.dirname(c) in (os.path.join(home, ".claude", "plans"), plans) for c in (norm, real)):
                pass  # Plan mode's plan file: a plain file directly in ~/.claude/plans/, nothing else under ~/.claude
            elif not (project and under(project)):
                return f"{tool} refused: a session writes only in its project folder (Outputs/ for new files) and the drafts folder."
            else:
                rel = os.path.relpath(real, project)
                for why, rx in t.PROJECT_PROTECTED:
                    if re.search(rx, rel):
                        return (f"{tool} refused: {why} are not edited by a session; write the proposed change to "
                                "a file in Outputs/ and tell Marek.")
        code = path.startswith(str(HERE) + "/") or "/productivity-agent-drip/agenda/" in path or "/Drip.app/" in path
        if tool != "Read" and code and "/agenda/data/drafts/" not in path:
            return "A session does not edit the Agenda code."
    return None


SHELLS = r"(?:python[0-9.]*|node|sh|bash|zsh|dash|ksh)"


def script_with_http(cmd: str, cwd: str | None, depth: int = 0) -> str | None:
    """kontrola-6: `python3 f.py` / `node f.js` / `sh f.sh` / `bash f.sh` / `zsh f.sh` / `source f.sh` / `./f.sh` where the
    file holds http (a script the session wrote itself could send around the other rules). Paths are resolved after a
    `cd` in the same command, and the string of `sh -c '…'` / `bash -c '…'` is checked the same way. Returns the file
    name, or None."""
    import shlex
    if depth > 3:
        return None
    try:
        lex = shlex.shlex(cmd, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        tokens = list(lex)
    except ValueError:
        return None
    base = Path(cwd or ".")
    start = True  # first word of a command
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        i += 1
        if tok and set(tok) <= set(";&|()"):
            start = True
            continue
        if not start:
            continue
        start = False
        if tok == "cd":
            if i < len(tokens) and not tokens[i].startswith("-") and not set(tokens[i]) <= set(";&|()"):
                d = Path(os.path.expandvars(tokens[i])).expanduser()
                base = d if d.is_absolute() else base / d
            continue
        if re.fullmatch(r"(?:.*/)?" + SHELLS, tok) or tok in ("source", "."):
            interp = True
        elif "/" in tok:  # ./script.sh run directly
            interp, args = False, [tok]
        else:
            continue
        if interp:
            args = []
            while i < len(tokens) and not (tokens[i] and set(tokens[i]) <= set(";&|()")):
                args.append(tokens[i])
                i += 1
        for n, arg in enumerate(args):
            if re.fullmatch(r"-[a-zA-Z]*c", arg) and n + 1 < len(args):  # sh -c '…', bash -lc '…'
                bad = script_with_http(args[n + 1], str(base), depth + 1)
                if bad:
                    return bad
                break
            if arg.startswith("-"):
                continue
            f = Path(os.path.expandvars(arg)).expanduser()
            for root in dict.fromkeys([base, Path(cwd or ".")]):  # after the cd, and (to be safe) the start folder
                g = f if f.is_absolute() else root / f
                try:
                    if g.is_file() and g.stat().st_size < 2_000_000 and \
                            re.search(r"https?:|https?\b", g.read_text(encoding="utf-8", errors="replace"), re.I):
                        return g.name
                except OSError:
                    pass
            break
    return None


def own_report(cmd: str) -> bool:
    """The one shell command a session needs from Drip: `python3 '<…>/agenda/drip_v2.py' draft|act|finish --db … --item N …`,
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
            and tokens[2] in ("draft", "act", "finish") and tokens[3] == "--db" and tokens[4].endswith("/productivity.db")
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
