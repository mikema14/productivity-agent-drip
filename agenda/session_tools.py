"""What a session started from the Agenda may not do (R47a): the one place for it, shown in the launch preview.

A session from the Agenda has the same tools, skills, connectors and settings as a session Marek starts himself
in that folder (his settings, permission mode bypassPermissions, his CLAUDE.md files, skills, Easy8, Outlook,
Teams, Leexi, n8n, writing files in the project folder). The one difference: nothing goes to people or outside
on its own (Easy8 comment or task change, mail, Teams message, time entry, change to an n8n workflow). It
prepares a draft for Schválit on the card, or asks in the chat.

Enforced twice: DENY goes to --disallowedTools, and session_guard.py (a PreToolUse hook) refuses
  - any connector tool (mcp__…) whose name has a sending or changing verb (WRITE_VERBS), or no reading verb
    at all, unless it is in ALLOW_BACK; this also catches sending tools nobody listed;
  - shell commands in BASH_DENY (Easy8 CLI writes, HTTP writes, `python3 -c` / `node -e` with http, Drip's
    approve/time, its key and database, files with keys);
  - Read, Grep, Glob, Write and Edit on SECRET_FILES (keys of Marek's tools, Drip's server key and database).
Nothing waits for a permission prompt: allowed tools run, refused ones fail at once with the reason.
Kept as a .py file because Drip packages only *.py, index.html and config.default.json from agenda/.
"""

# Named sending tools (claude.ai connectors; names from `claude mcp list` / the tools, 28 Nov).
DENY = {
    "Easy8: komentář, změna úkolu, čas": [
        "mcp__claude_ai_Easy8_MCP__easy8_issues_comments_create", "mcp__claude_ai_Easy8_MCP__easy8_issues_update",
        "mcp__claude_ai_Easy8_MCP__easy8_issues_create", "mcp__claude_ai_Easy8_MCP__easy8_time_entries_create",
        "mcp__claude_ai_Easy8_MCP__easy8_time_entries_update"],
    "Outlook: odeslání a koncepty mimo Schválit": [
        "mcp__claude_ai_Microsoft_365__outlook_create_draft", "mcp__claude_ai_Microsoft_365__outlook_create_reply_draft",
        "mcp__claude_ai_Microsoft_365__outlook_create_reply_all_draft", "mcp__claude_ai_Microsoft_365__outlook_update_draft",
        "mcp__claude_ai_Microsoft_365__outlook_send_draft", "mcp__claude_ai_Microsoft_365__outlook_create_event",
        "mcp__claude_ai_Microsoft_365__outlook_update_event"],
    "n8n: změna, publikace, spuštění": [
        "mcp__claude_ai_n8n__update_workflow", "mcp__claude_ai_n8n__publish_workflow",
        "mcp__claude_ai_n8n__execute_workflow", "mcp__claude_ai_n8n__create_workflow_from_code",
        "mcp__n8n-vars__update_workflow", "mcp__n8n-vars__publish_workflow", "mcp__n8n-vars__execute_workflow"],
}

# Tokens of a connector tool's name (split on _ and -) that mean it sends or changes something.
WRITE_VERBS = {
    "send", "create", "update", "delete", "remove", "publish", "unpublish", "execute", "run", "post", "comment",
    "comments", "archive", "unarchive", "restore", "upload", "set", "add", "move", "mutate", "merge", "approve",
    "unapprove", "close", "start", "stop", "write", "edit", "patch", "push", "reply", "forward", "invite", "accept",
    "reject", "respond", "share", "unshare", "install", "deploy", "certify", "uncertify", "revert", "test", "save",
    "upsert", "fill", "call", "bulk", "rename", "import", "initiate", "remix", "enable", "disable", "mark", "link",
    "fork", "draft", "drafts", "transfer", "submit", "book", "cancel", "assign", "resolve", "click", "navigate",
    "form", "computer", "javascript",
}
# Of these, a word that means "sends or changes" wherever it stands in the name (fetch_call_transcript reads,
# but anything with update or send in it does not); otherwise the first verb in the name decides.
STRONG_WRITE_VERBS = {"send", "create", "update", "delete", "remove", "publish", "execute", "post", "comment",
                      "comments", "upload", "push", "merge", "reply", "forward", "draft", "drafts", "submit"}
# Tokens that mean it only reads.
READ_VERBS = {"get", "list", "search", "query", "fetch", "read", "find", "explore", "discover", "describe", "count",
              "aggregate", "whoami", "health", "analysis", "analyze", "me", "lookups", "validate"}
# Connector tools allowed although their name has no reading verb or has a word from WRITE_VERBS (reads only).
ALLOW_BACK = [
    "mcp__claude_ai_Easy8_MCP__easy8_crm_personal_contacts_list",  # "personal" is not a verb, listed for clarity
    "mcp__claude_ai_n8n__get_node_types",
    "mcp__claude_ai_n8n__expand_instance_activity",
]

# Files with keys a script could use to send around the guard (kontrola-5: `python3 -c` / `node -e` / `curl -K`):
# (why, regex on a path). Read, Grep, Glob, Write and Edit refuse them; the shell refuses them too (BASH_DENY).
# Drip's own draft/act command keeps working: it is let through before these rules (session_guard.own_report).
SECRET_FILES = [
    ("soubory s klíči nástrojů (Easy8 CLI, gh, Raycast, n8n CLI)",
     r"\.config/(?:easy8|gh|raycast)\b|/\.easy8|~/\.easy8|\beasy8/config\.ya?ml|\bgh/hosts\.yml|\.n8n-cli\b"),
    ("klíč a databáze Dripu", r"\.server-key|productivity\.db|Application[\\ ]+Support/drip\b"),
]

# Shell commands a session may not run: (why, regex on the whole command).
BASH_DENY = [
    SECRET_FILES[0],
    ("skript, který posílá přes HTTP", r"\b(?:python[0-9.]*|node)\b[^|;&]*?\s(?:-c|-e|--eval|-p|--print)\b[\s\S]*?https?"),
    ("zápis do Easy8 přes CLI", r"\beasy8\b[^|;&]*\b(create|update|delete|comment|post|upload|close|assign|log|time)\b"),
    # curl: a method other than GET (-X POST, -XPOST, -sX POST, --request POST, --request=POST), a body (-d, -d@file,
    # --data*, --json), a form (-F, --form*) or an upload (-T, --upload-file); short flags are case-sensitive (-f is
    # fail, -F is form). kontrola-4: --request POST, -d@file and -T got through.
    ("odeslání přes HTTP", r"\bcurl\b[^|;&]*(?:(?-i:\s-[a-zA-Z]*X)\s*['\"]?(?:POST|PUT|PATCH|DELETE)|"
                          r"--request[\s=]+['\"]?(?:POST|PUT|PATCH|DELETE)|--data|--json|--form|--upload-file|"
                          r"(?-i:\s-[a-zA-Z]*[dFT]))"),
    ("odeslání přes HTTP", r"\b(?:wget|http|httpie|xh)\b[^|;&]*(?:--post-data|--post-file|--body-data|--body-file|"
                          r"--method[\s=]+['\"]?(?:POST|PUT|PATCH|DELETE)|(?-i:\s(?:POST|PUT|PATCH|DELETE)\b)|--form)"),
    ("Schválit a čas jsou jen Markovy kliky", r"drip_v2\.py['\"]?\s+(approve|time|ingest|init|lock|suggest|idea)\b"),
    ("čas jde jen přes Review v Dripu", r"drip_log\.py|drip_plan\.py"),
    ("klíč a kód Dripu", r"\.server-key|DRIP_V2_SERVER_KEY|server\.py|session_guard\.py|session_tools\.py|Drip\.app"),
    ("databáze Dripu jen přes draft/act", r"productivity\.db(?!['\"]?\s+--item)"),
    ("pošta a zprávy z Macu", r"\bosascript\b|\bsendmail\b|\bmail\s+-s\b"),
    ("push a příspěvky do Gitu", r"\bgit\s+push\b|\bgh\s+(pr|issue|api)\b[^|;&]*(create|comment|merge|-X|--method)|\bglab\b"),
]
