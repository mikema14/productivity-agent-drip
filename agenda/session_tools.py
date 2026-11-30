"""What a session started from the Agenda may not do (R47a): the one place for it, shown in the launch preview.

A session from the Agenda has the same tools, skills, connectors and settings as a session Marek starts himself
in that folder (his settings, permission mode bypassPermissions, his CLAUDE.md files, skills, Easy8, Outlook,
Teams, Leexi, n8n, writing files in the project folder). The one difference: nothing goes to people or outside
on its own (Easy8 comment or task change, mail, Teams message, time entry, change to an n8n workflow). It
prepares a draft for Approve on the card, or asks in the chat.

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
    "Easy8: comment, task change, time": [
        "mcp__claude_ai_Easy8_MCP__easy8_issues_comments_create", "mcp__claude_ai_Easy8_MCP__easy8_issues_update",
        "mcp__claude_ai_Easy8_MCP__easy8_issues_create", "mcp__claude_ai_Easy8_MCP__easy8_time_entries_create",
        "mcp__claude_ai_Easy8_MCP__easy8_time_entries_update"],
    "Outlook: sending and drafts outside Approve": [
        "mcp__claude_ai_Microsoft_365__outlook_create_draft", "mcp__claude_ai_Microsoft_365__outlook_create_reply_draft",
        "mcp__claude_ai_Microsoft_365__outlook_create_reply_all_draft", "mcp__claude_ai_Microsoft_365__outlook_update_draft",
        "mcp__claude_ai_Microsoft_365__outlook_send_draft", "mcp__claude_ai_Microsoft_365__outlook_create_event",
        "mcp__claude_ai_Microsoft_365__outlook_update_event"],
    "n8n: change, publish, run": [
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

# kontrola-6: the Agenda data folder (~/Library/Application Support/drip/agenda/: server key, config, log), Drip's
# database, and any wildcard that could reach them (`.serv*`, `Support/d*`, `Library/App*`, `productiv*`, `*.db`).
DATA_RX = (r"\.serv|\.server-key|productivity\.db|productiv[\w.-]*[*?\[]|[*?\[][\w.*?-]*\.db\b|"
           r"support[\\ ]*/+(?:drip\b|[\w.-]*[*?\[])|library/+[^/\s]*[*?\[]|application[^/\s]*[*?\[]|"
           r"\bsupp[\w]*[*?\[]|(?<![-\w])drip[\\ ]*/+agenda|agenda[\\ ]*/+[.*?\[]")

# Files with keys a script could use to send around the guard (kontrola-5: `python3 -c` / `node -e` / `curl -K`):
# (why, regex on a path). Read, Grep, Glob, Write and Edit refuse them; the shell refuses them too (BASH_DENY).
# Drip's own draft/act command keeps working: it is let through before these rules (session_guard.own_report).
SECRET_FILES = [
    ("files with tool keys (Easy8 CLI, gh, Raycast, n8n CLI)",
     r"\.config/(?:easy8|gh|raycast)\b|/\.easy8|~/\.easy8|\beasy8/config\.ya?ml|\bgh/hosts\.yml|\.n8n-cli\b"),
    ("Drip's data folder, key and database (wildcards included)", DATA_RX),
]

# Places where a written file later runs outside the sandbox and the guard (kontrola-7: a hook written into
# .claude/settings.local.json ran a real curl). Write, Edit, MultiEdit and NotebookEdit refuse these paths
# (normalised: ~ and .. resolved); the shell refuses a command that names one and writes (BASH_WRITE_DENY).
PROTECTED_PATHS = [
    ("Claude Code settings files (hooks run outside the sandbox)", r"/\.claude/settings[^/]*\.json$"),
    ("MCP server settings (.mcp.json)", r"(?:^|/)\.mcp\.json$"),
    # everything under ~/.claude except plain files directly in ~/.claude/plans/ (Plan mode's plan file)
    ("Claude Code home (~/.claude: hooks, skills, settings)", r"^{HOME}/\.claude(?:/(?!plans/[^/]+$)|$)"),
    ("project hooks and skills (.claude/hooks, .claude/skills)", r"/\.claude/(?:hooks|skills|commands|agents)(?:/|$)"),
    ("macOS launch agents", r"/Library/Launch(?:Agents|Daemons)(?:/|$)"),
    ("shell startup files", r"(?:^|/)\.(?:zshrc|zprofile|zshenv|zlogin|bashrc|bash_profile|bash_login|profile)$"),
    ("git hooks", r"/\.git/hooks(?:/|$)"),
]
# Inside the project folder (the only place a session writes, besides the drafts folder): these stay untouched;
# a change to them goes in a proposal file in Outputs/ instead. Matched on the path below the project folder.
PROJECT_PROTECTED = [
    ("the project's .claude folder", r"^\.claude(?:/|$)"),
    ("MCP server settings (.mcp.json)", r"(?:^|/)\.mcp\.json$"),
    ("the project's git data (.git)", r"(?:^|/)\.git(?:/|$)"),
    ("CLAUDE.md, SSOT.md and PROJECT_STATE.md", r"(?:^|/)(?:CLAUDE|SSOT|PROJECT_STATE)\.md$"),
]
_MENTION = (r"settings[\w.*?\[\]-]*\.json|\.mcp\.json|\.claude\b|Launch(?:Agents|Daemons)|\.git[\\ ]*/+hooks|"
            r"\.(?:zshrc|zprofile|zshenv|zlogin|bashrc|bash_profile|bash_login)\b|(?:~|\$HOME|\$\{HOME\})/\.profile\b|"
            r"/\.profile\b")
_WRITES = (r">(?!&)(?!\s*/dev/null\b)|\btee\b|\b(?:cp|mv|rm|ln|dd|install|touch|truncate|chmod|chown|sed|perl|awk|ed|ex|patch|rsync|ditto|"
           r"python[0-9.]*|node|ruby|osascript|sqlite3|git)\b")
BASH_WRITE_DENY = ("writing to settings, hooks, startup files or launch agents",
                   rf"(?=[\s\S]*(?:{_MENTION}))(?=[\s\S]*(?:{_WRITES}))")
# In dev (DRIP_AGENDA=1) the guard that runs is the repo's agenda/session_guard.py (server.py: GUARD = HERE / ...), so a
# shell command that names the guard or the code that starts it and writes is refused; reading stays allowed.
GUARD_CODE = r"server\.py|session_guard\.py|session_tools\.py"
BASH_GUARD_WRITE_DENY = ("writing to the Agenda server or guard code",
                         rf"(?=[\s\S]*(?:{GUARD_CODE}))(?=[\s\S]*(?:{_WRITES}))")

# Shell commands a session may not run: (why, regex on the whole command).
BASH_DENY = [
    SECRET_FILES[0],
    SECRET_FILES[1],
    ("script that sends over HTTP", r"\b(?:python[0-9.]*|node)\b[^|;&]*?\s(?:-c|-e|--eval|-p|--print)\b[\s\S]*?https?"),
    # kontrola-6: python/node fed from a heredoc or here-string (`python3 - <<EOF … http … EOF`, also when a file is
    # written and run in one command) or from a pipe; a script file that holds http is refused in session_guard.py
    ("script from a heredoc or a pipe with http", r"(?=[\s\S]*\b(?:python[0-9.]*|node)\b)[\s\S]*<<[\s\S]*https?|"
                                               r"https?[\s\S]*\|\s*(?:python[0-9.]*|node)\s*(?:-\s*)?(?:$|[;&|])"),
    ("writing to Easy8 through the CLI", r"\beasy8\b[^|;&]*\b(create|update|delete|comment|post|upload|close|assign|log|time)\b"),
    # curl: a method other than GET (-X POST, -XPOST, -sX POST, --request POST, --request=POST), a body (-d, -d@file,
    # --data*, --json), a form (-F, --form*) or an upload (-T, --upload-file); short flags are case-sensitive (-f is
    # fail, -F is form). kontrola-4: --request POST, -d@file and -T got through.
    ("sending over HTTP", r"\bcurl\b[^|;&]*(?:(?-i:\s-[a-zA-Z]*X)\s*['\"]?(?:POST|PUT|PATCH|DELETE)|"
                          r"--request[\s=]+['\"]?(?:POST|PUT|PATCH|DELETE)|--data|--json|--form|--upload-file|"
                          r"(?-i:\s-[a-zA-Z]*[dFT]))"),
    ("sending over HTTP", r"\b(?:wget|http|httpie|xh)\b[^|;&]*(?:--post-data|--post-file|--body-data|--body-file|"
                          r"--method[\s=]+['\"]?(?:POST|PUT|PATCH|DELETE)|(?-i:\s(?:POST|PUT|PATCH|DELETE)\b)|--form)"),
    ("Approve and time are only Marek's clicks", r"drip_v2\.py['\"]?\s+(approve|time|ingest|init|lock|suggest|idea)\b"),
    ("time goes only through Review in Drip", r"drip_log\.py|drip_plan\.py"),
    # Reading the repo's server.py / guard files is allowed (a "Drip fix" card works on them); the server key and the
    # installed app (its agenda/ copy is the guard that runs when packaged) stay refused.
    ("Drip's key and installed app", r"\.server-key|DRIP_V2_SERVER_KEY|Drip\.app"),
    ("mail and messages from the Mac", r"\bosascript\b|\bsendmail\b|\bmail\s+-s\b"),
    BASH_WRITE_DENY,
    BASH_GUARD_WRITE_DENY,
    ("git push and posts", r"\bgit\s+push\b|\bgh\s+(pr|issue|api)\b[^|;&]*(create|comment|merge|-X|--method)|\bglab\b"),
]
