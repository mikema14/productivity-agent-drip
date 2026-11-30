# Drip: how to use it (the one-app version)

Drip is one app with one sidebar. The loop is the same as before, **decide what to do, do it, log it**, but the first step now starts from your cards and your plan together instead of from two separate screens. Colours follow the Mac: light or dark, switching with System Settings, no restart.

## The sidebar

- **Agenda**: Today (with `N waiting`), Running, Later, Log time, For info, Overview, History. Each has a number (History has none). There is no separate Waiting on you view: its cards are a group of Today.
- **Time**: Now (shows the running clock while a focus runs) and Review (shows how many entries are still to log).
- **Bottom**: how fresh Easy8, Teams and mail are, the weekly score of suggestions, Step rules, Refresh, Feedback, Classic (the old Agenda page, one click away), Settings.
- Below 1,000 px wide the sidebar hides; the button at the top left opens it over the content.

## Start the day: Today

1. Open **Today**. One list for the day in three groups: **Meetings** (from your calendar, read only), **Waiting on you** (the cards waiting on you, client first) and **Planned for today** (your Today column of the plan). The header says how much of your 6 h is free after meetings and the focus already done, the running session included.
2. Press **Focus** on a card or a plan item. The timer starts at once on that task, the session note is the card's title, and the length is the one you used last. When the session is saved it is joined to the card, so the card shows `Focus today` and History counts the time on it. Focus is off while a focus or a break is running, with the reason on the button.
3. Not a card day? **Now** works as before: pick a task (recent or planned), choose 15 / 25 / 50 / 90, press Enter. **Kickoff 2m** is the gentle start that rolls into a full session.

## Work through the cards

- The **Waiting on you** group of Today lists what needs you, from Easy8, Teams and mail. A card has one row: **Run step**, **Other step**, **Close** (1 Nothing to do, 2 Not mine) and **More** (Later on **H**, Focus). When Drip is not sure which project a card belongs to it asks **Which project?**: type to search the folder, Enter picks, and the step is proposed after that.
- **Later** (H, then 1 Today, 2 This week, 3 Backlog) puts the card into your plan as an item and puts the card to sleep. It comes back if the item is deleted, or if a new message arrives. Done in the plan = the card is done. Undo is in the toast.
- **Running** shows steps the agent is working on, with the live time.
- **Log time** is cards that are finished and want a time: 30 / 45 / 60 / your own, or **No time**.

## See everything: Overview and Later

- **Later** is what you put off: This week, Backlog and the cards asleep for a day.
- **Overview** is every open thing once, by list. **List** shows each with its Easy8 task, where it is, the time this week and its last move. **Board** is the plan board you know: Today · This week · Backlog, lists on the left, **Add a task**, **Start on <task>** (it only preselects the task on Now), drag between columns.
- Both work when the Agenda server is off: you see the plan items and one line that the cards are missing.

## During the day

- **During a session**: one calm card with the task, the countdown, an **Intent** line you can edit, Pause, Finish (saves what you did), Cancel (saves nothing; asks after 5 minutes) and +5 min. **Up next** under it starts the next Today task.
- **Session ends**: the pop-up card. Write a note, then start a break or the next focus.
- **Drifting**: after **10 min** with nothing running (and no meeting, screen unlocked) a red nudge appears. Snooze it 15 min, 1 h or the rest of the day, or pause nudges from the menu-bar icon. Ignore it **15 more minutes** and Drip starts a 2-minute kickoff that rolls into a full session. **Esc** stops it without saving anything.

## End of the day: Review

Press **Review day →** at the bottom of Now, or open Review. It always opens on today.

1. **Log time.** The bar shows what is **to log**, what **needs a task**, and what is **logged**. Edit in place (a duration like `45m`, `1h10`, `1:10`; the comment is exactly what Easy8 receives; **Yes / No** is billable). An entry without a task needs **+ Assign task** first. Press **Log N to Easy8** or Enter. N counts only ticked entries that have a task; a failure shows on that row.
2. **N** or **+ Add entry** adds a manual entry; **Templates** keeps your repeating ones; Esc closes both windows.
3. **Today** in the right panel: **Done**, **Carry**, **Week**, **Drop** (Drop goes to Backlog, nothing is deleted). It only shows for today, and for a day that was locked earlier.

There is no End day step any more: nothing blocks logging, and no reflection or tomorrow's intentions are asked for. The old data is still in the database.

## Look back: History

**History** is one week at a time: tracked time by day (focus, manual entries, meetings), the cards you closed and how each ended, and the share of suggested steps you ran unchanged. The arrows `‹ Week 23–27 Nov ›` step through weeks, never into the future. Time here is **tracked**, not necessarily **logged to Easy8**; Review is where it gets logged.

## Changed compared with before

- One sidebar replaces the icon rail, the Agenda's own list of views and the Plan item. The Plan board is Overview → Board.
- Insights is gone; History replaces its weekly numbers. The month calendar, the AI comment, goals and milestones, and task tracking are retired (their data is kept).
- End day, the daily intention and the Intention row on Now are retired; the session note stays.
- Subtasks and four unused Settings fields (breaks, session count, rounding) are retired.
- Everything else works as before: posting to Easy8 only from Review, the pop-ups, Templates, Group by task, Move entries to another day, the calendar sync and Settings.
- Not built: a weekly-review button, ⌘K outside the Agenda, triage shortcuts.
