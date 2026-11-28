# drip-v2

Data and logic for the Drip v2 Now panel. The panel (a Claude desktop mod) only draws and calls
`drip_v2.py`; every command prints one JSON object. Python 3 stdlib only. Spec:
`Work/Drip/Drip v2 - stavba mikro MVP.md` (chapter 3).

- **DB:** `--db` (default env `DRIP_V2_DB`, else `~/Library/Application Support/drip/productivity.db`).
  Writes only the new tables `drip_v2_items`, `drip_v2_events`, `drip_v2_meta`. Existing Drip tables are
  read only; time goes in only through `../drip-plan/drip_log.py apply`. Test on a copy:
  `sqlite3 -readonly "<live db>" ".backup /tmp/copy.db"`.
- **Easy8 writes:** only `approve`, through the `easy8` CLI (`DRIP_V2_EASY8_BIN`, default `easy8`), and only
  for issue ids in `config.json` `approve_issue_ids` (list of ints, or `"all"`; default `[]`).
- **Errors:** `{"ok": false, "error": "..."}`, exit 1 = refused (e.g. `draft changed`), 2 = bad input, 3 = Easy8 read-back failed.

## Commands

| Command | What it does |
|---|---|
| `init` | Creates the three tables if missing. `{created, existing}` |
| `ingest [--dry-run] [--input F] [--rescan-folders]` | Reads the payload (stdin or F), applies the filter, creates / merges / auto-answers items, writes one `collect` event. `{added, updated, answered, info, skipped, ids}`; `--dry-run` writes nothing and adds `would {cards, info, counts, touched}` |
| `now` | `{cards, info, counts {waiting, cards, info}, sources {easy8, teams: {fetched_at}}, cursor}`. Wakes snoozed items whose day came. |
| `act --item ID --action A [--session-id S] [--text T]` | `dismiss`, `snooze` (until next local day), `start` / `running` (S may be ""), `done`, `promote` (info → card), `stuck --text REASON`, `retry` (stuck → running, approve_failed → waiting), `waiting --text NOTE` (session needs Marek, no draft), `feedback --text T` (with or without `--item`; appends a dated line to `Work/Drip/Drip v2 - zpětná vazba.md`) |
| `draft --item ID --text-file F [--assignee-id N --assignee-name S] [--status-id N --status-name S]` | Stores the draft; item → `waiting`. `hash` = sha256 of text + assignee id + status id |
| `approve --item ID --draft-hash H` | Refuses unless waiting/approve_failed, hash equal, issue allowed. Intent + `approving` + marker in one transaction → read-back (marker already there = crash recovery, no post) → `easy8 issue update -id X -notes "<text>\n\n<!-- drip:<marker> -->" [-assigned-to-id N] [-status-id N] -json` → read-back: marker exactly once and assignee/status as drafted → `approved`, else `approve_failed` with `reason`. A second call while approving/approved never posts. |
| `time --item ID --minutes N --comment T [--task ID] [--billable 0\|1]` | `drip_log.py plan` + `apply` on the same DB (≤ 2 h per entry, same comment on each). Task = item's issue, else its folder's Connections `issue_id`. Billable as `/log`: flag → Connections `billable:` → client folder = 1 → Drip list item / list → 0. Item → `done`. |
| `lock --owner X [--release]` | `{held}` for one owner; a lock without heartbeat for 20 min is taken over (`taken_over`, `previous_owner`). |

States: new, info, running, waiting, approving, approved, approve_failed, answered, dismissed, snoozed,
done, stuck. Every change writes a `drip_v2_events` row (`kind='state'`); each ingest one `kind='collect'` row.

## Ingest payload

```json
{"fetched_at": "2026-11-27T15:00:00Z", "cursor": "2026-11-27T14:45:00Z",
 "sources_ok": {"easy8": true, "teams": true},
 "easy8_issues": [ <easy8_issues_get output: {"issue": {...}, "journals": [...]}> ],
 "teams_messages": [ <chat_message_search result objects> ],
 "teams_chats": [ <teams_list_chats objects, optional> ],
 "easy8_users": [ {"id": 28632, "name": "Martina Holbová"} ]}
```

Also accepted: the `easy8` CLI envelope `{ok, data: {issue: {..., journals}}}`, flat issues with `journals`,
and normalised Teams messages `{id, chatId, chatType, from: {name}, createdDateTime, text, mentions}`.
`easy8_users` is optional: MCP journals carry only `author_id`, so names come from issue author /
assignee / assignment details, cached in `drip_v2_meta.users`; unknown ids show as `user <id>`.

Keys: `easy8:<issue>:<journal>` (`easy8:<issue>:assigned:<date>` for an assignment with no journal),
`teams:<chatId>:<messageId>`. A new event in a thread (`easy8:<issue>` / `teams:<chatId>`) with an open item
updates that item. Marek's own later message in the thread → `answered` (his routine reports and
drip-marker posts don't count). Events older than `max_age_days` (config, default 3) are skipped.

## Filter (one function, `classify`)

Card when it wants an answer or a step, else the collapsed info row:

- **Easy8:** @marek.mikesz mention → card; assigned to Marek with a note → card (without → info);
  comment on Marek's task: question/request → card, otherwise info; field change only → info;
  comment in a task Marek wrote in during the last 30 days: question/request → card, else info;
  Marek's routine report (`config.routines` regex) flagging a problem → card, green → info.
- **Teams:** 1:1 question/request → card, other 1:1 → info; group / meeting / channel only when it names
  Marek Mikesz (never Lochman / Rubik) → card; bots (`teams_bot_names`) skipped except in 1:1 (info).
  Chat type comes from `teams_chats` or the chat id (`@unq.gbl.spaces` 1:1, `19:meeting_` meeting,
  `@thread.tacv2` channel, other `@thread.v2` group).

Suggested step: if `Work/Drip/Drip v2 - testy/step-rules-0d.json` (or env `DRIP_V2_STEP_RULES`) exists,
its first matching rule wins (`when` keys: source, assignee_me, mentioned, tracker_contains,
project_contains, text_any_keywords, has_client_folder; `{url} {title} {who} {snippet}` fill prompts).
Otherwise built-in: routine → its skill; Easy8 task without folder → `/project-init`; SKILL task →
`skill-share`; review / estimate / offer → `/second-opinion`; nothing fits → no step. `alt_step` is always
"Jen otevřít session" with the context. `minutes_hint` stays null (no length suggestions).

Folder: `Work/**/CLAUDE.md` `## Connections` blocks (`issue_id`, `project_id`, `billable`; Archive skipped),
matched by issue → parent → project; cached in `drip_v2_meta.folders` for 60 min. `client` = folder under
`Consulting/Clients/`.

## Tests

```
cd productivity-agent-drip && python3 -m unittest drip-v2/test_drip_v2.py
```

Temp DB with Drip's table shapes, temp Work tree, temp feedback file, fake `easy8` executable. Real
connector samples live in `fixtures/` (gitignored); the fixture test skips when they are absent.
