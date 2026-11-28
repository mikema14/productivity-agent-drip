#!/usr/bin/env python3
"""Fake `easy8` CLI for approve tests: journals live in $FAKE_EASY8_STATE; posted notes come back as HTML
(as the real Easy8 renders Markdown: <p>, <strong>, <a>, <ol>/<ul>, <code>) and without the hidden
<!-- drip --> marker (seen on #704237, 28 Nov).

$FAKE_EASY8_FAIL_POSTS = n: the first n updates fail (nothing posted), and while each fails Marek writes an
unrelated comment into the same task (the concurrent-comment case, kontrola-3 5a)."""
import json, os, re, sys
from datetime import datetime, timezone
state = os.environ["FAKE_EASY8_STATE"]
st = json.load(open(state)) if os.path.exists(state) else {"journals": [], "posts": 0}
st.setdefault("calls", 0)
a = sys.argv[1:]
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def inline(s):
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"[*][*](.+?)[*][*]", r"<strong>\1</strong>", s)
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", s)


def render(md):
    out, lst = [], None
    for ln in md.strip().splitlines():
        m = re.match(r"\s*(\d+\.|[-*])\s+(.*)", ln)
        kind = ("ol" if m and m.group(1)[0].isdigit() else "ul") if m else None
        if lst and kind != lst:
            out.append(f"</{lst}>"); lst = None
        if kind:
            if not lst:
                out.append(f"<{kind}>"); lst = kind
            out.append(f"<li>{inline(m.group(2))}</li>")
        elif ln.strip():
            out.append(f"<p>{inline(ln)}</p>")
    if lst:
        out.append(f"</{lst}>")
    return "\n".join(out) + "\n"


if a[:2] == ["issue", "show"]:
    print(json.dumps({"ok": True, "data": {"issue": {"id": int(a[a.index("-id") + 1]), "assigned_to": {"id": 1},
                                                     "status": {"id": 2}, "journals": st["journals"]}}}))
elif a[:2] == ["issue", "update"]:
    st["calls"] += 1
    if st["calls"] <= int(os.environ.get("FAKE_EASY8_FAIL_POSTS") or 0):
        st["journals"].append({"id": 900 + st["calls"], "user": {"id": 28668},
                               "notes": "<p>Ahoj Davide, ten export pošlu zítra ráno.</p>\n", "created_on": now})
        json.dump(st, open(state, "w"))
        print(json.dumps({"ok": False, "error": "HTTP 502"}))
        sys.exit(1)
    notes = re.sub(r"<!--.*?-->", "", a[a.index("-notes") + 1], flags=re.S)
    st["posts"] += 1
    st["journals"].append({"id": 1000 + st["posts"], "user": {"id": 28668}, "notes": render(notes), "created_on": now})
    json.dump(st, open(state, "w"))
    print(json.dumps({"ok": True}))
