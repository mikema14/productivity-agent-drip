"""Tools a session started from the Agenda may use (R47): the one place for them.

The launch preview shows exactly these lists; server.py builds --allowedTools / --disallowedTools from them.
Read only: anything not allowed here is refused outright (permission mode dontAsk), and DENY also wins over a
skill's own allowed-tools. Only Schválit writes outside Drip. Prefixes: {E} Easy8 MCP, {M} Microsoft 365,
{L} Leexi, {N} n8n (claude.ai connectors and Marek's Leexi server; names from `claude mcp list`, 28 Nov).
Kept as a .py file because Drip packages only *.py, index.html and config.default.json from agenda/.
"""

READ = {
    "Soubory (čtení)": [
        "Read",
        "Grep",
        "Glob"
    ],
    "Skilly, které jen čtou a připravují": [
        "Skill"
    ],
    "Easy8 (čtení)": [
        "{E}easy8_issues_get",
        "{E}easy8_issues_list",
        "{E}easy8_issue_attachments_read",
        "{E}easy8_projects_get",
        "{E}easy8_users_search"
    ],
    "Outlook pošta (čtení)": [
        "{M}outlook_email_search",
        "{M}read_resource"
    ],
    "Outlook kalendář a lidé (čtení)": [
        "{M}outlook_calendar_search",
        "{M}search_people",
        "{M}get_me"
    ],
    "Teams (čtení)": [
        "{M}chat_message_search",
        "{M}teams_list_chats",
        "{M}teams_list_teams",
        "{M}teams_list_channels",
        "{M}teams_list_channel_messages"
    ],
    "Leexi (čtení)": [
        "{L}query_calls",
        "{L}fetch_call_details",
        "{L}fetch_call_transcript",
        "{L}query_tasks",
        "{L}query_resources",
        "{L}fetch_resource_details"
    ],
    "n8n (čtení)": [
        "{N}search_workflows",
        "{N}get_workflow_details",
        "{N}search_workflow_executions",
        "{N}get_workflow_execution",
        "{N}get_workflow_history",
        "{N}get_workflow_version",
        "{N}search_projects",
        "{N}search_folders"
    ]
}

MAIL_CARD = [
    "Soubory (čtení)",
    "Outlook pošta (čtení)"
]

DENY = {
    "Easy8 zápis": [
        "{E}easy8_issues_update",
        "{E}easy8_issues_comments_create",
        "{E}easy8_issues_create",
        "{E}easy8_time_entries_create",
        "{E}easy8_time_entries_update",
        "{E}easy8_issue_attachments_upload",
        "{E}easy8_attendances_create",
        "{E}easy8_attendances_update",
        "{E}easy8_crm_sales_activities_create",
        "{E}easy8_crm_cases_update",
        "{E}easy8_crm_accounts_update",
        "{E}easy8_checklists_create",
        "{E}easy8_checklist_items_create",
        "{E}easy8_checklist_items_update",
        "{E}easy8_projects_create",
        "{E}easy8_projects_update",
        "Bash(easy8 *)",
        "Bash(*/easy8 *)"
    ],
    "Pošta, kalendář a soubory zápis": [
        "{M}outlook_create_draft",
        "{M}outlook_create_reply_draft",
        "{M}outlook_create_reply_all_draft",
        "{M}outlook_update_draft",
        "{M}outlook_send_draft",
        "{M}outlook_create_event",
        "{M}outlook_update_event",
        "{M}outlook_set_vacation",
        "{M}sharepoint_upload_file"
    ],
    "Leexi zápis": [
        "{L}create_task",
        "{L}update_task"
    ],
    "n8n zápis a spouštění": [
        "{N}create_workflow_from_code",
        "{N}update_workflow",
        "{N}publish_workflow",
        "{N}unpublish_workflow",
        "{N}archive_workflow",
        "{N}execute_workflow",
        "{N}test_workflow",
        "{N}restore_workflow_version",
        "{N}add_data_table_rows",
        "{N}create_data_table"
    ],
    "Čas a web": [
        "Bash(*drip_log.py*)",
        "Bash(*drip_plan.py*)",
        "Bash(curl *)",
        "Bash(wget *)",
        "WebFetch"
    ]
}
