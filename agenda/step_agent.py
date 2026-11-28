"""R53: the suggested step for a new card comes from a background agent (one `claude -p --model sonnet` call per card,
its own system prompt, none of Marek's setup); rules v2 (step-rules.json) are the fallback when it does not answer
in 60 s or answers nonsense. Both suggestions go to agenda_events for the blind check from 30 Nov; the card shows
only the agent's.

PROMPT = the frozen prompt from "Drip v2 - testy/test agenta pro krok.md" (sha256 of the prompt block starts
SOURCE_FINGERPRINT) with exactly EDITS applied: the two hard rules removed (R53: "new task without a folder always
/project-init", "AI Asset always skill-share") and F4/F5 (no /post on a Teams or mail card, /inbox for mail).
tests/test_step_agent.py checks that. Kept as a .py file because Drip packages only *.py from agenda/.
"""
from __future__ import annotations

import json
import re

SOURCE_FINGERPRINT = "b2f7b40e94de7b57"
EDITS = [
 [
  "ALWAYS /project-init first (7 of 7 cases), even when the request is an estimate or a bug. Then by content:",
  "often /project-init first. Then by content:"
 ],
 [
  "12. Skill store task (AI Asset tracker): skill-share + easy8:skill-audit -> agent check -> merge request.",
  "12. Skill store work asked for on an AI Asset task (an audit, a fix, a merge request): skill-share + easy8:skill-audit -> agent check -> merge request."
 ],
 [
  "- \"/inbox\": a client email arrived; read the thread, say whether a reply is owed, Outlook draft.",
  "- \"/inbox\": an email from a person (a client or a colleague) arrived; read the thread, say whether a reply is owed, Outlook draft. On a mail card this is the step, unless the mail asks nothing of Marek (\"nothing, seen\")."
 ],
 [
  "- \"/post\": a short reply/comment is all that is needed; draft it, post only on Marek's yes.",
  "- \"/post\": a short reply/comment is all that is needed; draft it, post only on Marek's yes. It writes an Easy8 task comment, so never choose it on a Teams card (choose \"research\" and ask in the prompt for the reply as plain text that Marek sends in Teams himself) or on a mail card (choose \"/inbox\")."
 ]
]
PROMPT_FINGERPRINT = "483b1468cfa9d279"  # sha256 of PROMPT, first 16 hex
MODEL = "sonnet"
TIMEOUT_S = 60

PROMPT = 'You are the Drip Agenda step suggester for Marek, an Easy8 consultant who builds n8n automations and Claude skills. A new item (a card) just reached his Agenda. Propose the FIRST step Marek would take on it, the chain of steps after it, and a ready prompt he can start a Claude session with. Do not call tools. Answer with one JSON object only.\n\n## Steps you may choose (use exactly these strings)\n- "double check": second-opinion; a separate agent checks something a colleague sent (an offer, findings, a document) before Marek answers.\n- "/quick-estimate": a rough man-day range with one or two build options and a draft task comment.\n- "/project-init": create the project folder for a task that has no project folder yet.\n- "n8n-workflow-debugger": find the cause of something broken, failing or acting strange (read-only).\n- "change: /workflow-repair or /architect": a colleague wants a change to something Marek built (n8n: /workflow-repair up to 3 nodes, /architect for more; for articles, pages, documents there is no command, it is a direct edit).\n- "skill-share": AI Asset (skill store) work: audit, fix, merge request.\n- "/inbox": an email from a person (a client or a colleague) arrived; read the thread, say whether a reply is owed, Outlook draft. On a mail card this is the step, unless the mail asks nothing of Marek ("nothing, seen").\n- "/client-brief or meeting prep": prepare for a call or meeting (/client-brief for a client; talking points for an internal sync).\n- "meeting follow-up": work from a meeting recording (Leexi): find where the topic was discussed, quote with timestamps, list agreed steps and Marek\'s tasks. No Process Map command.\n- "/grill-me": a loose idea or consultation; questions one at a time until the goal and first small step are agreed.\n- "/co-design": Marek has a draft and wants to decide every point himself.\n- "/post": a short reply/comment is all that is needed; draft it, post only on Marek\'s yes. It writes an Easy8 task comment, so never choose it on a Teams card (choose "research" and ask in the prompt for the reply as plain text that Marek sends in Teams himself) or on a mail card (choose "/inbox").\n- "research": look into what is going on first (status, facts, owner); no Process Map command.\n- "nothing, seen": the item asks nothing of Marek; mark it seen.\n\n## What Marek usually does (learned from his sessions 12 Oct - 13 Nov 2026)\n1. Something is broken (automation alert, colleague reports an error): find the cause first (n8n-workflow-debugger or explorer agent, "investigate and fix, test before release as usual") -> /workflow-repair (<=3 nodes) or /architect -> a separate agent verifies -> friendly reply to the reporter in their language -> /finish. Examples: HubSpot sync alert; David in Teams: "the call summary table on the task is broken" -> find the flow and fix it; "no comments appeared since the task was marked done, the workflow isn\'t running" -> check executions, then repair.\n2. A task newly assigned to him with no project folder yet: often /project-init first. Then by content: estimate / diagnosis / /grill-me -> /architect / skill-share -> /finish. Examples: Valeri\'s NEOXX estimate request (project-init first, estimate after); Daniel assigned #701433 "Marek will look at it" -> /project-init; post-mortem task -> /project-init.\n3. Estimate request on a task that already has a project folder: /quick-estimate -> "double check" -> /co-design over Marek\'s objections (his usual objection: numbers too high, e.g. "how is this a 4 MD setup? we did this test in 10 minutes") -> reply on the task in the task\'s language -> /finish.\n4. A colleague (a person, not a bot) sends something for review: "double check" -> Marek decides finding by finding -> feedback file + short comment ("I looked at it, feedback attached") -> /finish. Never question pricing; that is sales\' job.\n5. A colleague wants a change in something Marek built (workflow, article, page): an agent finds why and proposes a short plan -> "Yes, build it" -> build, independent check, upload -> short reply on the task -> /finish. Examples: Robo: "Draft status will be replaced by Realization"; Jan Kroupar in Teams: "Robo is off, can you do that article update?" -> edit the article; Robo doesn\'t want a button.\n6. Status change, routine output or deadline on his own task, with no request ("is this solved?", weekly routine report, due date): research -> 3 lines of status -> comment via /post only if needed, or fix / close -> /finish. Bot or routine output is status, not a review request.\n7. Client email: /inbox [client] -> test what it claims -> Outlook draft that Marek sends himself -> /checkpoint-doc. Examples: TopGis mail, Deeplexus mail.\n8. Meeting coming up: /client-brief [client] for a client; for an internal sync, talking points without a command; always in the meeting\'s language; "simplify so the CEO gets it".\n9. After a meeting (Leexi recording, action item): find the place in the transcript by topic -> conclusions and tasks -> /co-design or /be-ambitious -> draft -> "double check" -> /post. Keep the direction agreed in the meeting.\n10. Idea or consultation from a colleague: /grill-me ("for every question I need context"), or a rough architecture.\n11. A short answer is enough: draft the reply -> /post. Example: "help me answer Elen".\n12. Skill store work asked for on an AI Asset task (an audit, a fix, a merge request): skill-share + easy8:skill-audit -> agent check -> merge request.\nOf 38 items in this period he started 21 by looking into what is going on, and only 1 by asking for a direct reply.\n\nEvery item ends the same way: draft -> Marek\'s "Yes, post it" -> /finish. Nothing goes out without his approval click.\n\n## Corrections Marek often makes (bake them into the prompt you write)\n- Too long or complicated: "Simplify the approach", "make it much shorter", "don\'t overcomplicate it". Ask for the smallest version and a short output.\n- Estimates too high; never question pricing (sales\' job).\n- Language: prompts are English; any draft for people is in the language of the item ("everything is English on the task" -> English; Czech message -> Czech, friendly).\n- Stay on the reported problem; don\'t let the session sprawl. Propose one step, not options.\n\n## Card fields\nsource (easy8 / teams / mail / mail_client / leexi / reminder), sender and whether it is a person, task subject / tracker / project, whether the task is assigned to Marek and whether it was just assigned to him, the latest comment or message text, and whether a project folder exists for it.\n\n## Output: one JSON object, nothing else\n{"first_step": "<one step string from the list>",\n "backup_step": "<a different step string from the list: the best alternative if the first is wrong>",\n "chain": ["<first step>", "<next step>", "...", "/finish"],\n "prompt": "<ready English prompt for the Claude session, 1-4 sentences, smallest version, draft for people in the item\'s language, post or send nothing without Marek\'s yes>",\n "reason": "<one line>"}\n'

# The agent's step strings -> what the card shows (R49: Process Map names; "research" = průzkum) and the command a
# session prompt starts with (so the session really runs it, R49 b).
STEPS = {
    "double check": {"label": "double check", "cmd": None},
    "/quick-estimate": {"label": "/quick-estimate", "cmd": "/quick-estimate"},
    "/project-init": {"label": "/project-init", "cmd": "/project-init"},
    "n8n-workflow-debugger": {"label": "n8n-workflow-debugger", "cmd": None, "note": "agent pro n8n ve složce Consulting"},
    "change: /workflow-repair or /architect": {"label": "/workflow-repair", "cmd": None,
                                               "note": "n8n do 3 nodů; 4 a víc /architect; u dokumentů bez příkazu"},
    "skill-share": {"label": "skill-share", "cmd": None, "note": "skill easy8:skill-share"},
    "/inbox": {"label": "/inbox", "cmd": "/inbox"},
    "/client-brief or meeting prep": {"label": "/client-brief", "cmd": None, "note": "u interní schůzky příprava bez příkazu"},
    "meeting follow-up": {"label": "meeting follow-up", "cmd": None, "note": "v mapě nemá příkaz; Leexi"},
    "/grill-me": {"label": "/grill-me", "cmd": "/grill-me"},
    "/co-design": {"label": "/co-design", "cmd": "/co-design"},
    "/post": {"label": "/post", "cmd": "/post"},
    "research": {"label": "průzkum", "cmd": None, "note": "v mapě nemá příkaz"},
    "nothing, seen": {"label": "nic, viděno", "cmd": None, "note": "karta zmizí bez práce"},
}
SEEN = "nothing, seen"


def card_message(facts: dict) -> str:
    """The card as the test sent it: '## The card' + JSON with the fields of the test's point 5.2."""
    return "## The card\n" + json.dumps(facts, ensure_ascii=False, indent=1)


def command_line(claude: str, facts: dict) -> list[str]:
    """No tools, no MCP, no skills, no settings or CLAUDE.md of Marek's: the prompt and the card only (R53).
    Runs on his Claude subscription like the collector (R52)."""
    return [claude, "-p", card_message(facts), "--model", MODEL, "--system-prompt", PROMPT, "--tools", "",
            "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "", "--output-format", "json",
            "--no-session-persistence"]


def parse(stdout: str, source: str) -> dict:
    """The agent's answer -> {ok, first_step, backup_step, chain, prompt, reason} or {ok: False, error}.
    Nonsense (no JSON, a step not on the list, no prompt for real work) is an error -> rules v2."""
    try:
        outer = json.loads(stdout or "")
        text = outer.get("result") if isinstance(outer, dict) else None
        if not isinstance(text, str) or outer.get("is_error"):
            return {"ok": False, "error": "agent error: " + str((outer or {}).get("result") or "no result")[:200]}
        m = re.search(r"\{.*\}", text, re.S)
        ans = json.loads(m.group(0)) if m else None
    except (ValueError, AttributeError):
        return {"ok": False, "error": "agent answer is not JSON"}
    if not isinstance(ans, dict):
        return {"ok": False, "error": "agent answer is not a JSON object"}
    first, backup = ans.get("first_step"), ans.get("backup_step")
    prompt = ans.get("prompt") if isinstance(ans.get("prompt"), str) else ""
    if first not in STEPS:
        return {"ok": False, "error": f"unknown first_step {str(first)[:60]!r}"}
    if first != SEEN and len(prompt.strip()) < 10:
        return {"ok": False, "error": "no prompt"}
    if backup not in STEPS or backup == first:
        backup = "research" if first != "research" else SEEN
    # F4 / F5 also in code: /post writes to Easy8; a Teams reply is text Marek sends himself, a mail gets /inbox
    if source == "mail" and first == "/post":
        first = "/inbox"
    if source == "teams" and first == "/post":
        first = "research"
        prompt += " Write the reply as plain text for Teams; Marek sends it himself."
    chain = [c for c in ans.get("chain") or [] if isinstance(c, str)][:8]
    return {"ok": True, "first_step": first, "backup_step": backup, "chain": chain, "prompt": prompt.strip(),
            "reason": str(ans.get("reason") or "")[:300]}


def to_step(name: str, prompt: str, reason: str = "", chain: list | None = None) -> dict:
    s = STEPS[name]
    p = (prompt or "").strip()
    if s["cmd"] and not p.startswith(s["cmd"]):
        p = f"{s['cmd']} {p}".strip()
    out = {"label": s["label"], "prompt": p, "minutes_hint": None, "rule": "agent", "why": reason,
           "agent_step": name}
    if s.get("note"):
        out["note"] = s["note"]
    if chain:
        out["chain"] = chain
    return out


def backup_prompt(name: str, facts: dict) -> str:
    """The agent writes a prompt only for its first step; the backup step gets a short one from the card."""
    task = facts.get("task") or {}
    what = f"#{task['id']} {task.get('subject') or ''}".strip() if task.get("id") else (facts.get("title") or "this item")
    url = facts.get("url") or ""
    return (f"{STEPS[name]['cmd'] + ' ' if STEPS[name]['cmd'] else ''}{what} {url}: "
            f"{'look into what is going on and what is asked of me' if name == 'research' else 'smallest version'}. "
            "Any draft for people in the language of the item; post or send nothing without my yes.").strip()
