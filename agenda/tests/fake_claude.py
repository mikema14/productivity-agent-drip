#!/usr/bin/env python3
"""Stub of `claude -p` for the mail Schválit test: never reaches Outlook. It records what the real run's capture hook
would record for one outlook_create_reply_draft call (input + a response with id and webLink) and counts runs."""
import json, os, re, sys, time
args = sys.argv[1:]
prompt = args[args.index("-p") + 1]
state = os.environ["FAKE_CLAUDE_STATE"]
st = json.load(open(state)) if os.path.exists(state) else {"runs": 0, "drafts": []}
st["runs"] += 1
mid = re.search(r'messageId "([^"]+)"', prompt).group(1)
body = prompt.split("BODY START\n", 1)[1].rsplit("\nBODY END", 1)[0]
draft_id = f"draft-{st['runs']}"
st["drafts"].append({"messageId": mid, "body": body})
json.dump(st, open(state, "w"))
cap = os.environ.get("DRIP_CAPTURE_DIR")
if cap:
    resp = [{"type": "text", "text": json.dumps({"id": draft_id, "webLink": f"https://outlook.office365.com/owa/?ItemID={draft_id}"})}]
    json.dump({"tool": "mcp__claude_ai_Microsoft_365__outlook_create_reply_draft",
               "input": {"messageId": mid, "bodyType": "html", "body": body}, "response": resp},
              open(os.path.join(cap, f"{time.time_ns()}_outlook_create_reply_draft.json"), "w"))
print(json.dumps({"result": "DONE"}))
