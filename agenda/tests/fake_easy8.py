#!/usr/bin/env python3
"""Fake `easy8` CLI for approve tests: journals live in $FAKE_EASY8_STATE; posted notes come back as HTML
(as the real Easy8 does with Markdown) and without the hidden <!-- drip --> marker."""
import json, os, re, sys
from datetime import datetime, timezone
state = os.environ["FAKE_EASY8_STATE"]
st = json.load(open(state)) if os.path.exists(state) else {"journals": [], "posts": 0}
a = sys.argv[1:]
if a[:2] == ["issue", "show"]:
    print(json.dumps({"ok": True, "data": {"issue": {"id": int(a[a.index("-id") + 1]), "assigned_to": {"id": 1},
                                                     "status": {"id": 2}, "journals": st["journals"]}}}))
elif a[:2] == ["issue", "update"]:
    notes = a[a.index("-notes") + 1]
    notes = re.sub(r"<!--.*?-->", "", notes, flags=re.S)
    html = "".join(f"<p>{re.sub(r'[*][*](.+?)[*][*]', r'<strong>\1</strong>', ln)}</p>\n" for ln in notes.strip().splitlines() if ln.strip())
    st["posts"] += 1
    st["journals"].append({"id": 1000 + st["posts"], "user": {"id": 28668}, "notes": html,
                           "created_on": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    json.dump(st, open(state, "w"))
    print(json.dumps({"ok": True}))
