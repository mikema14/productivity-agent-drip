# Celý Drip: tabulka parity a výchozí čísla (C0)

Fáze „Celý Drip“ (plán: `Work/Drip/Drip v2 - přehled PRD/plán implementace - Celý Drip.md`). Postaveno v milníku C0 na větvi `cely-drip` (základ `19d7740`). Žádná změna chování aplikace.

**Jak číst.** Stav je jeden ze tří: **zůstává**, **stěhuje se do …** (nové místo a milník), **ruší R65** (rozhodnutí Marka 28. 11.: uzavření dne a reflexe, denní záměr, cíle a milníky, sledování úkolů, Insights kromě týdenních čísel, položka Plan v panelu; data zůstanou). Sloupec „Hlídá test“ jmenuje test, který při regresi spadne (`soubor › název`). „Dluh Dn“ = funkce, kterou dnes žádný automatický test nehlídá; dluhy jsou vypsané dole a každý má milník, který ho zavře. C12 odškrtl každý řádek: sloupec `C12` říká PASS (zelený test nebo snímek, jméno je ve sloupci vedle) nebo ZRUŠENO (R65 / R66 a, potvrzeno).

Zdroje: `Work/Drip/CLAUDE.md` §2 (část A), plán „Pracovní stůl“ (část B: 20 řádků z návrhu „Každá funkce v obou variantách“ + 14 doplněných z částí B a C plánu), `FEATURE_INVENTORY.md` jen pro kontrolu.

## A. Funkce dnešního Dripu (`CLAUDE.md` §2)

### Now

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| N1 | Hlavička: štítek Ready / Focusing / Paused / Break / Kickoff | zůstává (C6 jen vzhled) | `Timer.test › running: … header FOCUS + id + ENDS, pill + digits`; `paused: Resume …`; `kickoff warmup: … the pill says Kickoff` | PASS |
| N2 | `01 Focus` (připraveno, přestávka): odpočet, `TickRuler`, čtverečky session n/8 | zůstává (C6) | `Timer.test › ready: digits show the selected duration`; `TickRuler.test` (5) | PASS |
| N3 | Délky 15 / 25 / 50 / 90 | zůstává (C6) | `Timer.test › ready-selected: … duration strip inside the card` | PASS |
| N4 | Karta úkolu s výběrem, poznámka, `BillableToggle` | zůstává (C6) | `TaskCardWithPicker.test` (4); `Timer.test › ready-selected: Begin Focus enabled, billable switch, note input` | PASS |
| N5 | Klávesy `Begin focus ↵` a `Kickoff 2m` | zůstává (C6) | `Timer.test › Enter begins focus only when a task is selected…`; `Kickoff 2m with a selected task starts a 120 s kickoff` | PASS |
| N6 | Běžící: Pause, Finish, Cancel, +5 min; pauza: Resume | zůstává (C6) | `Timer.test › running: key set and variants`; `paused: Resume (light) present`; `+5 min extends the main timer by 300 s` | PASS |
| N7 | Přestávka: stejný sloupec jako ready, `Skip break`, start z přestávky uloží přestávku ≥ 1 min | zůstává (C6) | `Timer.test › break: Begin Focus saves the break so far`; `break under a minute: Enter starts the focus and saves no break row`; `timerStore.test › skip break` | PASS |
| N8 | Po dokončeném fokusu: štítek `Break due`, `Start break Nm`, dlouhá přestávka každá 3. session | zůstává (C6) | `Timer.test › ready after a finished focus: Start break Nm`; `timerStore.test › pending break` (2) | PASS |
| N9 | Běžící karta `ActiveFocus`: meta řádek, název, řádek `Intent`, velké číslice + pravítko, `FocusReadouts` | zůstává (C6) | `Timer.test › running: calm block`; `running: readouts count today`; `running: the INTENT line edits the session note`; `nowLogic.test › focusReadouts` | PASS |
| N10 | `Up next` pod kartou (klik = `finishEarly` + `startFocus`), `All today →` | zůstává (C6) | `Timer.test › Timer — Up next (running)` (4); `nowLogic.test › upNextRows` | PASS |
| N11 | Řádek `Nudges paused until HH:MM · Resume` | zůstává (C6) | `NowHeader.test` (4); `useNudgePause.test` (3) | PASS |
| N12 | `02 Tasks`: `TaskPicker` (`/`, ↑↓ Enter, číslo úkolu + Enter, `Recent` / `Planned`) | zůstává (C6) | `TaskPicker.test` (16); `Timer.test › Planned picker` (2); `break: / focuses the task search` | PASS |
| N13 | Řádek denního záměru (`IntentionRow`, `SetIntentionModal`) | hotovo C1 (R65; tabulka `daily_intentions` zůstala, 18 řádků) | zrušeno C1: `Timer.test` 4 testy (IntentionRow s EDIT, skrytý řádek při běhu, Set intention → Done, přestávka s EDIT) a `SetIntentionModal.test` (5); nové: `Timer.test › ready-empty … no Set intention key` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| N14 | Poznámka k session (`Intent`, `intention=` v odkazu `/log`) | zůstává | `Timer.test › running: the INTENT line edits the session note`; `timerStore.test › drip://start-focus duration` | PASS |
| N15 | Slot „Continue previous“ 44 px | zůstává (C6) | `Timer.test › shows the continue-previous CTA in the reserved slot`; `break with a previous session` | PASS |
| N16 | Postranní den: `Timeline | Tasks`, souhrn, `+ Entry`, `Review day →` | zůstává (C6) | `NowAside.test` (3); `Timer.test › aside summary counts sessions…` | PASS |
| N17 | Časová osa dne (110 px/h, slučování sousedních session) | zůstává (C6) | `TimerDayTimeline.test` (6); `timelineLogic.test` (3) | PASS |
| N18 | Pravidla časovače: Cancel se ptá až po 300 s, Finish early odmítne < 1 min | zůstává | `Timer.test › Cancel after 400 s asks for confirmation; after 60 s stops immediately`; odmítnutí `Finish early < 1 min`: **Dluh D1** | PASS (dluh D1 zaplacen: `timerStore.debts.test › D1 …`; Finish early zaokrouhluje čas nahoru, odmítne jen session bez času) |
| N19 | Dialog hranice pracovní doby (`Yes, Continue`, `Change Settings`) | zůstává (C6) | `Timer.test › Boundary dialog "Change Settings" navigates to Settings` | PASS |
| N20 | `Start on <id>` z Plan předvybere úkol v Now | zůstává | `Timer.test › consumes a pendingSelection on mount`; `PlanBoard.test › Start on <id>: … click hands off to Now` | PASS |

### Plan

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| P1 | Sloupec seznamů: barevná tečka, podtitul `logs to <id>` / billable, počty, `Archived · n`, Restore | stěhuje se do Later → Board (C10) | `ListsPanel.test` (9) | PASS |
| P2 | Tabule Today · This week · Backlog (+ Done), přesun `Move to <column>` | stěhuje se do Later → Board (C10) | `PlanBoard.test › renders Today · This week · Backlog…`; `moves name their destination` | PASS |
| P3 | `Group by list`, pilulky `Done` a `IDs`, filtr seznamů | stěhuje se do Later → Board (C10) | `PlanBoard.test › Group by list`; `Done on`; `IDs`; `list filter pills` | PASS |
| P4 | Rozsah jednoho seznamu: hlavička, `BillableToggle`, zbývá, Archive s potvrzením | stěhuje se do Later → Board (C10) | `PlanBoard.test › sub-header: dot, name, list id without #, BillableToggle → updateList, remaining count`; `Archive: confirm accepted → archiveList` | PASS |
| P5 | `Add a task` (název + úkol Easy8, výběr seznamu) | stěhuje se do Later → Board (C10) | `PlanBoard.test › "Add a task" in all scope (P23)`; `AddItemInline.test` (8) | PASS |
| P6 | Backlog podle stáří, karty z Leexi `from call · <date>` | stěhuje se do Later → Board (C10) | `PlanBoard.test › backlog groups by age`; `boardLogic.test › groupBacklog`, `provenance` | PASS |
| P7 | Řádek kapacity `Xh Ym / 6h focus`, odpracováno na kartách | stěhuje se do Later → Board (C10) | `PlanBoard.test › capacity line counts non-break sessions only`; `boardLogic.test › capacityLine` | PASS |
| P8 | Tažení mezi sloupci, Delete bez potvrzení, `Move to list`, hotovo, podúkoly (zrušeny C1, viz S10) | stěhuje se do Later → Board (C10) | `PlanBoard.test › drag end …`; `Delete removes without confirm`; `Move to list` | PASS |
| P9 | Datum vstupu do Today (`today_since`), `Carried n×` | zůstává | `todaySince.test` (3); `TodaysThree.test › Carried n× …` | PASS |
| P10 | Záhlaví Plan s týdenním štítkem | stěhuje se do Later → Board (C10) | `PlanHeader.test` (2) | PASS |
| P11 | Položka `Plan` v navigaci | ruší R65 (C10) | `Sidebar.test › renders Today, Running, Later, Log time, For info, Overview, History, Now, Review, Settings in order (no Waiting on you, no Plan, no Insights) …` (C5: z `Rail.test`; C10 a C11 položky Plan a Insights zrušily) | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |

### Review

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| R1 | Záhlaví: `‹ Fri 25 Sep · Today ›`, měsíční výběr, `Sync calendar`, `Xh tracked · Yh billable` | zůstává (C7 jen vzhled) | `ReviewHeader.test` (7); `CalendarPopover.test` (3); `DailyLog.test › prev / next shift selectedDate`; `Sync calls forceSyncCalendar` | PASS |
| R2 | Souhrn `TO LOG / NEEDS A TASK / LOGGED` a klíč `Log N to Easy8 ↵` | zůstává (C7) | `DailyLog.test › Log button is disabled at 0 selected …`; `reviewLogic.test › logSummary` (2) | PASS |
| R3 | Filtr `All / To log / Logged`, `List | Timeline`, `Group by task`, `Move to…`, Templates | zůstává (C7) | `DailyLog.test › the filter defaults to To log`; `Timeline renders TimelineView`; `Move to… is hidden at 0 marked`; `Templates opens the manager` | PASS |
| R4 | Řádky upravitelné na místě: Dur, úkol, komentář (= text pro Easy8), Yes/No billable, Move / Delete / Dismiss | zůstává (C7) | `EntryRow.test` (25); `reviewLogic.test › parseDuration`, `sentComment` | PASS |
| R5 | Řádek bez úkolu je blokovaný, `+ Assign task` ho přijme | zůstává (C7) | `EntryRow.test › a row without a task: amber tint…`; `DailyLog.test › assigning a task to a proposal accepts it` | PASS |
| R6 | Klávesy: Enter = Log, N = nový záznam (jen bez pole a dialogu) | zůstává (C7) | `DailyLog.test › Enter logs the selection …`; `Enter never logs from a focused input…` | PASS |
| R7 | **Čas do Easy8 jen přes Review**, odeslání jen přes IPC `postTimeEntry`, ve vývoji zablokované | zůstává (C7 bod 4) | `logStore.test › logSelected posts one session via timerAPI.postTimeEntry … never calls fetch`; `without the IPC bridge the renderer throws the dev block`; `a main-process block surfaces as a failed row`. Pojistka v `electron/main.ts` `post-time-entry`: **Dluh D2** | PASS (dluh D2 zaplacen: `electron/postGuard.test › post-time-entry guard (D2)`, 3 testy) |
| R8 | Chyby u řádků, banner 401, `Open Settings`, odkaz po úspěchu | zůstává (C7) | `DailyLog.test › renders per-row log errors; 401 shows the banner`; `shows the success toast`; `reviewLogic.test › errorHint`, `buildEPLink` | PASS |
| R9 | Časová osa dne | zůstává (C7) | `TimelineView.test` (3) | PASS |
| R10 | Review se otevře na dnešku (R1), `Review day →` | zůstává | `logStore.today.test`; `NowAside.test › at 00:30 local on 26 Sep selects 2026-09-26`; `Timer.test › aside summary counts… REVIEW DAY opens Review for today` | PASS |
| R11 | Část `Today` v postranním sloupci: Done / Carry / Week / Drop (Drop → Backlog) | zůstává (C1 ji nechá; totéž z Today pohledu C9) | `TodaysThree.test` (9) | PASS |
| R12 | Schůzky z kalendáře jako návrhy (přijmout, odmítnout) | zůstává (C7; ke čtení i v C9) | `DailyLog.test › checking a proposal that has a task accepts it`; `loads tomorrow's proposals`; `EntryRow.test › a proposal with a task` | PASS |
| R13 | `+ Add entry` (`AddEntryModal`), správce šablon | zůstává (C7) | `DailyLog.test › empty day shows the CTA and opens AddEntryModal`; `Templates opens the manager and + Add entry opens AddEntryModal` | PASS |
| R14 | Sloučené řádky session (badge `2 sessions`) | zůstává (C7) | `DailyLog.test › merged row shows 2 sessions`; `merged delete declined deletes nothing` | PASS |
| R15 | Uzavření dne: `End day`, `EndDayModal`, zámek dne `Day ended`, reflexe | hotovo C1 (R65; `shutdown_rituals` zůstala, 10 řádků; dřív zamčené dny ukazují `Day ended` a uloženou větu) | zrušeno C1: `EndDayModal.test` (3), `CloseDayAside.test` 6 testů, `DailyLog.test › End day opens the modal`; zůstává: `DailyLog.test › locked day hides End day …`, `CloseDayAside.test › locked earlier …` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| R16 | Řádek `Tomorrow · <den>` `Starts with <id> · N meetings · Xh free` | hotovo C1 (R65, patří k uzavření dne) | zrušeno C1: `DailyLog.test` 3 testy (načtení zítřka, Calendar unavailable, aside starts tomorrow); nový: `CloseDayAside.test › … no tomorrow line` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |

### Insights

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| I1 | Týdenní čísla (`MetricsRow`, týdenní souhrny) | hotovo C11: pohled History (čas ze všech zdrojů, uzavřené karty, čtyři čísla) | `test_history › test_1_logged_is_the_three_sources_and_the_days_give_the_same_total`, `test_5_steps_run_unchanged_is_the_sidebars_score_and_waited_counts_workdays`; `AgendaDesk.history.test` (5) | PASS |
| I2 | Měsíční kalendář | zrušeno C11 (R65; `MonthlyCalendar.tsx` smazán) | — | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| I3 | AI komentář (OpenRouter) | zrušeno C11 (R65; `AIInsightsPanel.tsx`, `services/ai.ts` smazány; klíč a model zůstaly uložené v `settings`) | `Settings.test › has no OpenRouter fields …` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| I4 | Reflexe v Insights | zrušeno C11 (R65; `ReflectionsSection.tsx` smazán) | — | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| I5 | Cíle a milníky (`GoalProgressSection`, `GoalsManagement`) | hotovo C1 (R65; tabulky `goals` 1 řádek, `milestones` 3 řádky zůstaly; obrazovky i obě úložiště `goalsStore`, `milestonesStore` smazány) | — (bez testu) | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| I6 | Položka `Insights` v navigaci | zrušeno C11 (R65; nahradila ji `History` ve skupině Agenda) | `Sidebar.test › History is one of the Agenda views …`; `App.test › each sidebar item renders its view` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| I7 | Tabulky `weekly_summaries`, `daily_summaries` a čtení Raycastem (`weekly-stats`) | zůstává (C11: `db.ts` a `drip-raycast/` beze změny; History při otevření přepočítá souhrn týdne stejným voláním `computeWeeklySummary` jako dřív Insights, jednou za zobrazený týden, `AgendaDesk.history.test › opening History refreshes the weekly summary …`; `.schema` kopie ostré databáze má obě tabulky) | ověřeno `.schema` na kopii databáze + `git diff` bez změny souborů | PASS |

### Settings

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| S1 | Easy Project API (adresa, klíč, test spojení) | zůstává (C8 vzhled) | **Dluh D5** (Settings nemá test; C8 bod 5 přidá porovnání klíčů) | PASS (dluh D5 zaplacen: `Settings.test › Save writes exactly the same settings keys …`; tlačítko Test connection zůstává bez testu, jde přes síť) |
| S2 | Kalendář (adresa ICS) | zůstává (C8) | Dluh D5 | PASS (dluh D5 zaplacen: `Settings.test › Save writes exactly the same settings keys …`) |
| S3 | Pomodoro: `pomodoroFocus` se používá (čtyři ostatní pole zrušena C1, viz S9) | zůstává | Dluh D5 | PASS (dluh D5 zaplacen: `Settings.test › Save writes exactly the same settings keys …`) |
| S4 | Time Logging: výchozí billable, hranice pracovního dne | zůstává (C8) | `Timer.test › Boundary dialog …` (čtení hranice); uložení Dluh D5 | PASS (dluh D5 zaplacen: `Settings.test › Save writes exactly the same settings keys …`) |
| S5 | AI Insights (klíč a model OpenRouter) | zrušeno C11 (R65: pole nejsou na obrazovce Settings; klíče `openRouterApiKey` a `openRouterModel` zůstaly uložené, Uložit je zapíše zpět beze změny) | `Settings.test › has no OpenRouter fields … and writes the stored values back unchanged` | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| S6 | Menu Bar (ikona v liště) | zůstává | `trayMenu.test` (menu); přepínač Dluh D5 | PASS (dluh D5 zaplacen: `Settings.test › the four switches … (D5)`) |
| S7 | Session End (překryvné okno), Idle Nudge, Raycast Focus (přepínače) | zůstává | `idleNudge.test › DRIP_TEST_MODE …`; `raycastFocus.test › is disabled when the setting is false`; přepínače Dluh D5 | PASS (dluh D5 zaplacen: `Settings.test › the four switches … (D5)`) |
| S8 | Sledování úkolů (`TaskTrackingPreferences`) | hotovo C1 (R65; `task_preferences` 2 řádky zůstaly) | — | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| S9 | Čtyři nefunkční pole v Settings: krátká přestávka, dlouhá přestávka, počet session do dlouhé, zaokrouhlení | hotovo C1 (R66 a; klíče `pomodoroShortBreak` 5, `pomodoroLongBreak` 10, `sessionsUntilLongBreak` 3, `roundingMode` none zůstaly v tabulce `settings`, Settings je už nečte ani nezapisuje) | — (Settings nemá test, Dluh D5) | ZRUŠENO (R66 a), potvrzeno: jedna ze zrušených funkcí |
| S10 | Podúkoly u položek plánu (přidání, zaškrtnutí, počet `n/m Subtasks`, rozbalený seznam, v Plan i v seznamu úkolů na Now) | hotovo C1 (R66 a; sloupec `list_items.subtasks` zůstal, 7 řádků s daty) | zrušeno C1: `PlanBoard.test › subtasks badge opens the checklist`; nový: `PlanBoard.test › an item whose stored data holds subtasks shows no count and no checklist` | ZRUŠENO (R66 a), potvrzeno: jedna ze zrušených funkcí |

### Upozornění při nečinnosti

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| U1 | 10 min nic neběží → červené upozornění | zůstává | `idleWatcher.test › nudges at 10 minutes when present, in work hours, toggle on` | PASS |
| U2 | Dalších 15 min bez reakce → Kickoff přes okno | zůstává | `idleWatcher.test › starts the kickoff 15 minutes after the nudge` | PASS |
| U3 | Brány: zámek, spánek, pryč ≥ 120 s, mimo Po–Pá 8–18, schůzka z kalendáře | zůstává | `idleWatcher.test › never nudges outside work hours`; `never nudges at the weekend`; `postpones while away and counts 10 fresh minutes after coming back`; `idleNudge.test › meeting gate` (2) | PASS |
| U4 | Zavření (×, Esc) jen skryje kartu, eskalace běží dál | zůstává | `idleWatcher.test › dismissing the nudge does not stop the escalation` | PASS |
| U5 | `Snooze` 15 m · 1 h · Rest of day, `Pause nudges` v liště, `Resume nudges` | zůstává | `idleWatcher.test › pause (snooze)` (9); `idleNudge.test › pause` (9); `trayMenu.test` (6); `IdleNudgeCard.test › Snooze opens the choice row` | PASS |
| U6 | Konec přestávky: zelená karta je upozornění, odpočet od konce přestávky | zůstává | `idleWatcher.test › break end` (3) | PASS |
| U7 | Vzhled karty (červený rámeček, text věty, klávesy) | zůstává, vlastní vzhled (pravidlo 12) | `IdleNudgeCard.test` (14); `nudgeCopy.test` (9); `nudgePayload.test` (6) | PASS |

### Kickoff

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| K1 | Kickoff 120 s, na nule pokračuje stejná session (Raycast spuštěn na obě délky) | zůstává | `kickoff.test › with no action, continues into the full focus session as the same session`; `starts Raycast for kickoff + focus length` | PASS |
| K2 | Úkol: vybraný, jinak poslední dnešní, jinak uložený `lastTaskId` | zůstává | `timerStore.test › startKickoff(120, auto, 15) resolves the task…`; `startKickoff falls back to the persisted lastTaskId` | PASS |
| K3 | Zdroje `auto`, `nudge`, `deeplink`, `now` a jejich věta | zůstává | `timerStore.test › the idle kickoff command passes seconds, source…`; `kickoffCopy.test › names each source` | PASS |
| K4 | Okno přes celé okno (`role=dialog`): číslice, štítek Raycast, `Stop` = reset bez řádku, Pause/Resume/Finish/+5 min | zůstává (C6) | `KickoffTakeover.test` (18); `App.test › covers every view while a kickoff is in its warmup` | PASS |
| K5 | Výzva po přechodu `Keep going` / `Stop` (Stop uloží řádek `Kickoff`) | zůstává | `SessionEndOverlay.test › kickoff prompt`; `timerStore.test › stopKickoff saves what ran`; `kickoff.test › Stop ends the session and ends Raycast Focus` | PASS |

### Překryvné okno

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| O1 | Karta konce fokusu (poznámka, `Start break` / `Next focus`, eskalace po 60 s: svit, zvuk, pruhy) | zůstává, vlastní vzhled | `SessionEndOverlay.test › focus-complete card (pinned)` (6) | PASS |
| O2 | Konec přestávky a pilulka běžící přestávky (hlavní okno ji schová) | zůstává | `SessionEndOverlay.test › break-complete card and break pill` (3); `electron/timer.test › main timer — break pill` (5) | PASS |
| O3 | Ukázky `overlay.html?state=…` bez mostu | zůstává | `SessionEndOverlay.test › dev fixtures without the bridge`; `e2e:smoke › overlayFixtures` | PASS |
| O4 | Okno 560×400, nahoře vpravo, vždy nahoře, propouští klik, `showInactive` | zůstává | **Dluh D6** (`electron/overlayWindow.ts` nemá test; hlídá ho jen e2e ukázky) | PASS (dluh D6 zůstává: `electron/overlayWindow.ts` je beze změny od základu `19d7740`; hlídá ho e2e ukázky při průchodu naostro) |

### Raycast a odkazy `drip://`

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| X1 | Zrcadlo Raycast Focus (`raycast://focus/start`, `focus/complete`) | zůstává | `raycastFocus.test` (4) | PASS |
| X2 | Rozšíření Raycast: `start-focus` | zůstává | **Dluh D7** (rozšíření nemá žádný test; čte SQLite, schéma jen přibývá) | PASS (dluh D7 zůstává, mimo fázi: viz poznámka pod tabulkou) |
| X3 | … `kickoff` | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X4 | … `add-entry` | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X5 | … `todays-log` | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X6 | … `search-tasks` | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X7 | … `log-entries` | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X8 | … `weekly-stats` | zůstává | Dluh D7 (a I7) | PASS (dluh D7 zůstává, mimo fázi) |
| X9 | … `todays-intentions` | hotovo C1 (R65; Raycast má 7 příkazů) | — | ZRUŠENO (R65), potvrzeno: jedna ze zrušených funkcí |
| X10 | `timer_state` v tabulce `settings` pro Raycast (zápis každých 10 ticků, `pendingBreak`) | zůstává | Dluh D7 | PASS (dluh D7 zůstává, mimo fázi) |
| X11 | `drip://start-focus?taskId&intention&duration` (1–180 min, jinak se ignoruje) | zůstává | `timerStore.test › drip://start-focus duration` (4 + 7 hodnot) | PASS |
| X12 | `drip://pause`, `resume`, `stop`, `finish-early` | zůstává | **Dluh D8** (rozdělení v `main.ts` `handleDripUrl` a v `onUrlTimerAction` nemá test) | PASS (dluh D8 zaplacen: `timerStore.debts.test › D8: drip:// timer actions arriving from main`, 5 testů) |
| X13 | `drip://start-break?duration`, `skip-break` | zůstává | `timerStore.test › skip break`; začátek přestávky z odkazu: `e2e:smoke` (`drip://start-break`); Dluh D8 | PASS (dluh D8 zaplacen: totéž; `skip-break` i `start-break`) |
| X14 | `drip://kickoff`, holé `drip://` otevře okno | zůstává | `e2e:smoke › deeplink kickoff`; holé `drip://`: Dluh D8 | PASS (`e2e:smoke › deeplink kickoff`, odloženo: běží Drip; holé `drip://` jen oko při průchodu naostro) |

### Čísla úkolů, `/log`, Leexi, okno, Agenda jako celek

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| T1 | Číslo úkolu (`data-task-id`): klik kopíruje, pravý klik menu, ⌘-klik otevře v Easy8 | zůstává | `TaskIdActions.test` (7); `taskLink.test` (3) | PASS |
| L1 | `/log`: `plan` / `apply` sloučí nepojmenované fokusy na úkolu do čísla od Marka, zbytek jako ruční záznamy, žádný řádek přes 120 min | zůstává | `drip-plan/test_drip_log.py` (15: `test_four_sessions_log_2h_merge_into_one`, `test_no_sessions_new_entries_split_at_2h`, `test_named_logged_other_task_untouched` …) | PASS |
| L2 | `/log`: `entries` a `amend --id` (oprava neodeslaného řádku, 0 = smazat) | zůstává | `test_drip_log.py › test_amend_changes_length_and_comment_then_removes`; `test_amend_session_moves_end_and_refuses_sent_or_over_2h` | PASS |
| L3 | Odkaz ze `/log` vždy s `intention=Focus session` | zůstává | `test_drip_log.py › test_finished_early_counts_as_unnamed` (rozpoznání); tvorba odkazu: Dluh D9 (je v `~/.claude/commands/log.md`, mimo repozitář) | PASS (dluh D9 zůstává: soubor je mimo repozitář) |
| L4 | `drip_plan.py`: zápis do plánu (`add`, `add-idea`, `move`) | zůstává | `drip-plan/test_drip_plan.py` (33) | PASS |
| L5 | Leexi sync (`drip_backlog.py`, seznam `Meeting Inbox`) | zůstává | **Dluh D10** (bez testu) | PASS (dluh D10 zůstává: mimo fázi, soubory beze změny) |
| W1 | Okno 1200×800, minimum 800×600, zavření = skrýt, obnovení polohy | zůstává | `windowBounds.test` (5) | PASS |
| W2 | Ikona v liště (volitelná) a její menu | zůstává | `trayMenu.test` (6) | PASS |
| W3 | Navigace: lišta ikon `Rail` s počtem u Agendy | stěhuje se do jednoho panelu (hotovo v C5) | `Sidebar.test` (16, z toho 8 z `Rail.test`); `App.test › each sidebar item renders its view`, `from every screen one click reaches every place…` | PASS |
| W4 | Databáze se jen rozšiřuje (`agenda_links` přibude), `drip_v2_*` se nedotýká nikdo | zůstává | `.schema` skutečné DB před a po (viz „Výchozí čísla“); test **Dluh D11** | PASS (dluh D11: `.schema` kopie ostré DB po novém kódu se liší jen o `agenda_links` + `idx_agenda_links_item`; ostrá DB před i po stejná) |
| G1 | Agenda: jediné IPC `agenda:request` s povolenými cestami (dnes GET 2, POST 11; po C2 POST 12 s `/api/link`) | zůstává (C2 přidal `/api/link`, C11 přidal `GET /api/history` a jen s `?week=YYYY-MM-DD`) | `agendaServer.test › agenda:request (allow-list and target)` (6); `refuses a method that does not belong to the path` hlídá i `/api/link` | PASS |
| G2 | Agenda: režim fixture (`DRIP_AGENDA_FIXTURE=1`, port 8799), nikdy skutečný server pod testy | zůstává | `agendaServer.test › fixture mode` (3); `shouldStartAgenda › never starts under tests or the e2e smoke` | PASS |
| G3 | Agenda: rytmus obnovy 2,5 s / 10 s / 60 s, jen čtení | zůstává | `agendaStore.test › agendaStore refresh rhythm` (5) | PASS |
| G4 | Agenda: klávesy nic nespouštějí v poli, na tlačítku, v dialogu, při Kickoff; držená klávesa jednou | zůstává | `AgendaDesk.actions.test › E, H, ⌫, S, F, J, K, N, Enter trigger nothing with the focus in a field…`; `a held key (auto-repeat) acts once` | PASS |
| G5 | Agenda: úzké okno = jeden panel, Back / Esc | stěhuje se do nového panelu (hotovo v C5: práh jednoho panelu 760 px místo 1 000 px, protože panel ubral 220 px) | `AgendaDesk.test › narrow: a row opens the detail, Back (button or Esc) returns to the list` | PASS |
| G6 | Agenda: Classic (stará stránka v rámečku) jeden odkaz daleko | zůstává (otázka B: odkaz se přestěhuje do panelu) | `AgendaViewLook.test` (2); `AgendaView.test` (5) | PASS |
| G7 | Agenda: světlé / tmavé barvy podle macOS, kontrast ≥ 4,5 : 1 | stěhuje se: stejná sada pro celý Drip (C4) | `agendaTokens.test` (4) | PASS |
| G8 | Agenda: stejný počet `Waiting on you` v panelu, seznamu a liště | stěhuje se do nového panelu (C5) | `AgendaDesk.actions.test › the Today item says how many cards wait on you, the same number as the list header…` (od dávky 1 je číslo „N waiting“ u položky Today); `Sidebar.test › Sidebar Agenda numbers` (3: číslo u řádku pohledu, nula, server neodpovídá) | PASS |

## B. Agenda „Pracovní stůl“ (plán „Pracovní stůl“, 34 řádků; od C2 přibývají A35 a další)

Řádky 1–20 = tabulka „Každá funkce v obou variantách“ z návrhu; 21–34 = funkce, které návrh vynechal a plán je doplnil (části B a C plánu). Testy jsou ve složce `src/components/Agenda/desk/`.

| # | Funkce | Stav | Hlídá test | C12 |
|---|---|---|---|---|
| A1 | Karty čekající na Marka z Easy8, Teams a mailu, klient první | stěhuje se: pohled `Waiting on you` do panelu (C5); od dávky 1 je to skupina `Waiting on you` v Today | `deskLogic.test › sorts the Waiting view into Client, Other, Running`; `AgendaDesk.test › shows the views with counts, the three groups` | PASS |
| A2 | Navržený krok jménem z Process Map a `Other step` | zůstává | `AgendaDesk.actions.test › Esc closes the panel; S opens the other step (alt: true)` | PASS |
| A3 | `Seen, nothing` | zůstává jako `Nothing to do` v tlačítku `Close` (E, pak 1; dávka 1) | `AgendaDesk.actions.test › Close (option A): E and the button only open the two choices…`; `E then 2 (Not mine), then Undo …` | PASS |
| A4 | `Snooze` a `Not for me` | `Not for me` nahradilo `Not mine` v tlačítku `Close` (E, pak 2; dávka 1); `Snooze` nahradil `Later` (C3: klávesa H, pak 1 Today · 2 This week · 3 Backlog, Undo = `unlater`; pohled Later je od C10) | `AgendaDesk.actions.test › E then 2 (Not mine), then Undo sends act notmine and act restore`; `Later (C3): H opens the choice…`; `test_later.py` (13) | PASS |
| A5 | Náhled spuštění: celé zadání, složka, nástroje | zůstává | `AgendaDesk.actions.test › Enter opens the panel; after editing the prompt, Enter sends exactly one /api/start`; `without a folder the Run button is disabled` | PASS |
| A6 | Stav „běží“ s živým časem | zůstává | `AgendaDesk.draft.test › a running card shows the live time; a posting card shows its state` | PASS |
| A7 | Stav „session se ptá“, krátká odpověď | zůstává | `AgendaDesk.draft.test › Reply sends /api/start with the exact text of today's page; the question answers the same way`; `deskLogic.test › replyPrompt` | PASS |
| A8 | Stav „čeká na tebe“ s konceptem | zůstává | `AgendaDesk.draft.test › ⌘↵ on an Easy8 draft sends one /api/approve with the hash from the data` | PASS |
| A9 | Stav „zaseklo se“: Try again, Open chat, Ignore | zůstává | `AgendaDesk.draft.test › a stuck card has Try again (through the launch panel) and Ignore` | PASS |
| A10 | Koncept a co se v úkolu změní (formátovaný text) | zůstává | `AgendaDesk.draft.test › a draft with **bold**, a list and a table shows no ** …`; `markdown.test` (3) | PASS |
| A11 | Approve (⌘↵) / Edit / Reply / Open chat | zůstává | `AgendaDesk.draft.test › after Edit and Save the next approve sends the hash /api/draft answered`; `while the card is in Edit, ⌘↵ approves nothing`; `C opens the chat of a draft, a question and a stuck card` | PASS |
| A12 | Pojistka: koncept s `[?]` se nevloží, důvod u tlačítka | zůstává | `AgendaDesk.draft.test › a refused Approve ({ok: false, reason}) shows the reason in full at the button` | PASS |
| A13 | Čas 30 / 45 / 60 / vlastní, `No time` | zůstává | `AgendaDesk.time.test › opens with no length chosen …`; `the No time button is one click`; `0 is No time but needs a second press` | PASS |
| A14 | Pole na číslo úkolu u karty bez úkolu, nabídka z paměti úkolů | zůstává | `AgendaDesk.time.test › a card without a task: Log stays disabled until the field holds digits`; `the suggestions are Drip task memory (logAPI)` | PASS |
| A15 | Řádek `Logged → Review`, `G R` | zůstává (History řádek nenahradila, zapsané karty jsou v History navíc) | `AgendaDesk.time.test › G R on a Logged row opens Review …`; `AgendaView: Open Review switches Drip to Review with today's date` | PASS |
| A16 | Pohled `For info` | zůstává | `AgendaDesk.test › other views: Log time, For info and Running show their own rows` | PASS |
| A17 | Zpětná vazba (celý Drip v2 a ke kartě) | stěhuje se do patičky panelu (C5) | `AgendaDesk.actions.test › F opens a feedback line for the card; Enter saves it with the card id` | PASS |
| A18 | Now, Plan, Review (a Insights) dostupné z Agendy | stěhuje se do jednoho panelu (C5) | `App.test › Agenda is one click away, and Overview and Review are one click from Agenda`; `Sidebar.test` (8) | PASS |
| A19 | Čerstvost zdrojů a `Refresh` | stěhuje se do patičky panelu (C5) | `AgendaDesk.actions.test › Refresh: ⌘R and the button each log one click and ask the collector once` | PASS |
| A20 | „Minule na tomto úkolu“ (`Last time on this task`) | zůstává | **Dluh D12** (jen hodnota `last_time: null` ve vzorových datech) | PASS (dluh D12 zaplacen: `AgendaDesk.d12.test › "Last time on this task" …`) |
| A21 | Řádek na nápad (Enter = Now, ⌘Enter = Backlog) | zůstává | `AgendaDesk.actions.test › the idea line: N focuses it, Enter = Now, ⌘Enter = Backlog` | PASS |
| A22 | Týdenní úspěšnost návrhů (`Suggestions this week`) | stěhuje se do patičky panelu (C5); číslo použije History (C11) | `AgendaDesk.m6.test › the footer shows the weekly suggestions and the collector errors` | PASS |
| A23 | Pravidla kroků (`Step rules`) | stěhuje se do patičky panelu (C5) | `AgendaDesk.m6.test › Step rules opens the read-only list in a dialog` | PASS |
| A24 | Karta z Teams: `Copy text`, `Sent in Teams`, bez Approve | zůstává | `AgendaDesk.draft.test › Teams and idea cards have no Approve and ⌘↵ sends nothing; Copy text puts draft.plain on the clipboard` | PASS |
| A25 | Karta z nápadu: `Copy text`, `Done` | zůstává | stejný test jako A24; `deskLogic.test › raw state words become the labels of today's buttons` | PASS |
| A26 | Stavy „posting“ a „not posted“ s důvodem | zůstává | `AgendaDesk.draft.test › a running card … a posting card shows its state without buttons`; `a refused Approve … shows the reason`; `AgendaDesk.test › every card state of the fixture has a detail` | PASS |
| A27 | Řádek chyb sběrače a oznámení serveru | stěhuje se do patičky panelu (C5) | `AgendaDesk.m6.test › the footer shows … the collector errors, or the server notice` | PASS |
| A28 | `Open chat` vypnuté, dokud session nepředá výsledek (s vysvětlením v `title`) | zůstává | `AgendaDesk.draft.test › R, E and C do nothing in a field; C opens the chat of a draft, a question and a stuck card` (vypnutý stav s `title`: částečně, Dluh D12) | PASS (dluh D12 zaplacen: `AgendaDesk.d12.test › "Open chat" on a running card is off and says why …`) |
| A29 | Odkaz z titulku na zdroj (`Open the source`) | zůstává | **Dluh D12** | PASS (dluh D12 zaplacen: `AgendaDesk.d12.test › "Open the source" is a link …`) |
| A30 | Značka testovací karty (`Test`) | zůstává | **Dluh D12** | PASS (dluh D12 zaplacen: `AgendaDesk.d12.test › a test card carries the Test mark …`) |
| A31 | Stavy serveru: startuje, vypnutý, spadl + `Restart` | zůstává | `AgendaView.test › waits while the server starts, then shows the page`; `shows the error and restarts on click when the server stopped` | PASS |
| A32 | Stav „agent navrhuje krok“ (`step_source: pending`) | zůstává | `AgendaDesk.test › every card state of the fixture has a detail (no crash, a status line each)` | PASS |
| A33 | Každý klik a každá klávesa se zapisuje (`/api/click` se jménem tlačítka) | zůstává (nové akce C2, C3 to dodrží) | `AgendaDesk.actions.test › every key action adds exactly one /api/click with the card id and the button text`; `a mouse click on a button logs the same name` | PASS |
| A34 | `To card` (info → karta) | zůstává | `AgendaDesk.m6.test › To card sends one click line and one act promote, and the item moves to the cards` | PASS |
| A35 | `Focus` na kartě (C2): spustí timer hned na úkolu karty, poznámka = titulek karty, délka naposledy použitá, jeden `/api/click` `Focus`, žádný `/api/start`, žádná klávesa; vypnuté při běžícím fokusu nebo přestávce s důvodem v `title` | nové (C2) | `AgendaDesk.focus.test › Focus on the card of task 704221 starts the timer …`; `while a focus runs, Focus on another card is disabled …`; `during a break Focus is disabled too …`; `the Focus button has no key …` | PASS |
| A36 | Řádek i detail běžící karty ukazují `Focusing mm:ss` (`Paused mm:ss` při pauze), po znovunačtení okna je to pořád ta samá karta; fokus spuštěný v Now na stejném úkolu se kartě nepřipisuje | nové (C2) | `AgendaDesk.focus.test › the row and the detail show Focusing mm:ss …`; `a focus started in Now on the same task is not shown as the card's` | PASS |
| A37 | Uložená session se spojí s kartou: jeden `/api/link {id, kind: 'focus_session', ref}`, zrušený fokus nic neuloží ani nespojí, z Agendy žádné `postTimeEntry` | nové (C2) | `AgendaDesk.focus.test › the saved session sends exactly one /api/link …`; `a cancelled focus saves nothing and links nothing`; `when the bridge refuses the wrapper (frozen) …`; `test_links.py` (6) | PASS |
| A38 | Karta bez úkolu spustí fokus bez úkolu, nic dalšího se neodešle | nové (C2) | `AgendaDesk.focus.test › a card without a task starts a focus without one and sends nothing else` | PASS |
| A39 | Karta v `/api/now` nese `focus_minutes_today` a `focus_sessions_today` (z `agenda_links` a `pomodoro_sessions`), detail ukazuje `Focus today` | nové (C2) | `test_links.py › test_a_card_carries_its_focus_of_today`; fixture: `test_fixture_server › test_c2_link_is_answered_like_the_real_one_and_every_card_has_focus_fields` | PASS |

## Dluh: co dnes nehlídá žádný automatický test

Dluh nic neblokuje; stavěl se do milníku, který na funkci sáhl, a kontrolní agent ho tam odškrtl. Sloupec „Stav C12“ je konečný stav po uzavření fáze.

| Dluh | Co | Kdo ho zavře | Stav C12 |
|---|---|---|---|
| D1 | Finish early odmítne session kratší než 1 min (`timerStore`) | C6 nebo C2: jeden test v `timerStore.test` | **zaplaceno testem:** `timerStore.debts.test › D1` (2 testy). Zjištění: `finishEarly` zaokrouhluje čas nahoru, takže 20 s se uloží jako 1 min a odmítne se jen session bez času; chování nezměněno, test ho popisuje |
| D2 | Pojistka `post-time-entry` v `electron/main.ts` | C7 bod 4 | **zaplaceno testem:** pojistka je v `electron/postGuard.ts` (stejná podmínka jako dřív), `electron/postGuard.test` (3 testy) hlídá podmínku i to, že ji `main.ts` ptá před prvním požadavkem |
| D3 | Týdenní čísla Insights (základ pro History) | C11 | **zaplaceno** C11: `test_history › test_5_steps_run_unchanged_…` |
| D4 | Tabulky `weekly_summaries`, `daily_summaries`, příkaz Raycast `weekly-stats` | C11 bod 5 | **zaplaceno** C11 (`.schema`, soubory beze změny); C12 znovu: `.schema` kopie ostré DB má obě tabulky |
| D5 | Settings: žádný test | C8 bod 5 | **zaplaceno testem:** `Settings.test` (3 testy: klíče a jejich pořadí, skryté pole OpenRouter, čtyři přepínače). Zbývá tlačítko Test connection (jde přes síť) |
| D6 | `electron/overlayWindow.ts` | mimo fázi | **zůstává dluh:** soubor je beze změny od základu, nemá co hlídat nového; ukázky překryvných oken hlídá `e2e:smoke` při průchodu naostro |
| D7 | Rozšíření Raycast (7 příkazů, `timer_state`) bez testů | mimo fázi | **zůstává dluh:** schéma tabulek, které Raycast čte, se nezměnilo (`.schema`); `drip-raycast` se v celé fázi změnil jen odebráním příkazu `todays-intentions` (C1) a jeho mrtvého kódu (C12) |
| D8 | Rozdělení odkazů `drip://` | C12 | **zaplaceno testem:** `timerStore.debts.test › D8` (5 testů: pause, resume, stop, finish-early, start-break, skip-break). Část v `main.ts` (`handleDripUrl`) zůstává jen na oko při průchodu naostro |
| D9 | Tvorba odkazu ze `/log` (`~/.claude/commands/log.md`) | mimo fázi | **zůstává dluh:** soubor je mimo repozitář |
| D10 | Leexi sync (`leexi-sync/drip_backlog.py`) | mimo fázi | **zůstává dluh:** mimo fázi, soubory beze změny |
| D11 | Test, že se schéma jen rozšiřuje | každý milník ručně | **zaplaceno ručním porovnáním, ne testem:** `.schema` kopie ostré DB po novém kódu se liší jen o `agenda_links` + `idx_agenda_links_item`; ostrá DB před i po má stejné schéma. Automatický test by potřeboval Electron (`better-sqlite3` pro Electron), proto zůstává ruční krok každého nasazení |
| D12 | Agenda: `Last time on this task`, vypnuté `Open chat`, `Open the source`, značka `Test` | C5 nebo C9 | **zaplaceno testem:** `AgendaDesk.d12.test` (4 testy) |

Řádků bez testu a bez důvodu: **0**. Řádků s dluhem, který zůstává (jen D6, D7, D9, D10, a v D5 tlačítko Test connection): O4, X2–X8, X10, L3, L5; ostatní dluhy jsou zaplacené.

## Otevřené body pro product ownera

1. **Řádek `Tomorrow · Starts with …` (R16).** Plán C1 nechává v Review část `Today`, ale neříká, co s řádkem o zítřku, který žije ve stejném sloupci jako uzavření dne. Výchozí volba tohoto soupisu: ruší se spolu s uzavřením dne. Změnit to je v C1 jeden řádek.
2. **`Start on <id>` (N20, P8).** Zůstává a jen předvybírá úkol (rozhodnutí P13); po přesunu tabule do Later → Board se ověří v C10 bod 5.
3. **Raycast `todays-intentions` (X9).** Ruší se v C1; zápis do `daily_intentions` odtud tím končí, tabulka zůstává.

## Výchozí čísla (změřeno v C0)

| Brána | Výsledek | Poznámka |
|---|---|---|
| `npm test` | **708** testů, 65 souborů, všechny zelené | shoda s očekáváním |
| `npm run typecheck` | **34** chyb | shoda s očekáváním (`electron/` se netypuje) |
| `npx vite build` | OK | |
| Python testy Agendy (`python3 -m unittest discover -s agenda/tests`) | **105** testů; ve worktree **104 zelených a 1 pád** (`test_launch › test_guard_refuses_sending_lets_reading_through`): hlídač sessí bere složku konceptů z cesty souboru (`HERE/data/drafts`), test má napevno cestu hlavní složky. `test_launch` v hlavní složce: 14 z 14 zelených. Po C0: **106** testů (+1 test fixture), stejný jeden pád | pád je od cesty, ne od kódu; C0 ho neřeší (`test_launch.py` není na seznamu souborů C0) |
| Python testy plánu (`python3 -m unittest discover -s drip-plan`) | 48 zelených | na dočasné databázi |
| `npm run e2e:smoke` | **odloženo: běží Drip** | pojistka `pgrep -x Drip` |

Databáze (`sqlite3 -readonly`): schéma a počty řádků před a po C0 jsou v hlášení milníku; schéma se nesmí lišit.

## Kontrast (axe `color-contrast`), dnešní tmavý vzhled

Počet prvků, které pravidlo označí jako porušení. „K posouzení“ = prvky, o kterých axe nerozhodl (nepočítají se). Měřeno proti vzorovým datům (fixture Agendy a stuby mostů), bez Electronu; dekorativní přechody se při měření vypnou (jinak axe pozadí nezjistí), snímky jsou s nimi.

| Obrazovka | 1 200 × 800 | 800 × 600 | Co porušuje |
|---|---|---|---|
| Agenda | 0 (k posouzení 7) | 0 (2) | — |
| Now (připraveno) | 0 (5) | 0 (4) | — |
| Now (běží) | 0 (1) | 0 (1) | — |
| Plan | **3** (1) | 0 (0) | text hotové položky `#484856` na `#0a0a0c` = 2,2 : 1 (škrtnutá karta s `opacity-50`) |
| Review | **1** (1) | **1** (2) | `text-txt-dim` `#45455a` na `#0a0a0c` = 2,12 : 1 |
| Settings | **2** (0) | **1** (0) | `text-txt-dim` v nápovědách pod poli, 2,12 : 1 |

**Znovu změřit** (C4 až C12), jedním příkazem z kořene `productivity-agent-drip-cely/`:

```
node e2e/screens.mjs --out cely-cN-after --schemes dark,light
```

Skript sám pustí fixture server (port 8799) a Vite (port 5199, `DRIP_E2E=1`), použije Playwright Chromium se stuby mostů a zastaví jen to, co spustil. Neotevírá Electron ani databázi, takže jde spustit i při běžícím Dripu. Výstup (gitignorovaný): `e2e/screenshots/<out>/<obrazovka>-<šířka>x<výška>-<režim>.png` a `contrast.json`. Přepínače: `--sizes 1200x800,800x600`, `--schemes dark,light`. Při první spuštění si doinstaluje `axe-core` do `e2e/axe/` (vlastní `node_modules`, `package-lock.json` je v gitu). Od C5 (jeden panel) funkce `go` v `e2e/screens.mjs` a `e2e/smoke.mjs` při okně pod 1 000 px nejdřív otevře schovaný panel (`Show navigation`) a pak klikne na položku podle jména; Agenda se otevírá položkou `Waiting on you`.

Snímky „před“: `e2e/screenshots/cely-c0-before/` (12 obrázků: agenda, now-ready, now-running, plan, review, settings, každý při obou velikostech).

## C4 · Barvy pro celou aplikaci (základ)

- Jedna sada barev v `src/theme/appTokens.css` (`:root`, světlá; tmavá pod `prefers-color-scheme: dark`), hodnoty z Agendy. `agendaTokens.css` drží jen rozložení. `tailwind.config.js` bere `drip.*`, `txt.*`, `focus`, `break`, `alert` z proměnných (`rgb(var(--…) / <alpha-value>)`), nové jsou `accent` (+ `accent-tx` pro text), `on` (text na barevné výplni) a `scrim` (ztmavení za oknem). `tokens.js` a překryvné okno beze změny.
- `focus` (jantarová) zůstává jen pro běžící timer; ve světlé sadě je tmavší (`#9a4a05`), aby text i na tónované ploše měl ≥ 4,5 : 1. Písmo UI = Inter (záloha `system-ui`), Outfit z `index.html` pryč.
- V komponentách už není natvrdo psaná barva (`#rrggbb`, `text-white`, `bg-black/60`, `border-white/10`, `gray-*`); `listColors.ts` jsou data.
- Kontrast při 1 200 × 800 (axe, `--schemes dark,light`): Agenda 0 / 0, Now 0 / 0, Now běží 0 / 0, Plan 3 / 3, Review 1 / 0, Settings 2 / 0 (tmavě / světle), tedy nad C0 nic. Zbylé 3 u Plánu jsou škrtnutá hotová karta s `opacity-50` (stejně jako v C0).
- Testy: `src/theme/appTokens.test.ts` (kontrast obou sad, každá proměnná z Tailwindu je v obou sadách), `agendaTokens.test.ts` čte nový soubor.
- Snímky: `e2e/screenshots/cely-c4-after/` (12 obrázků).

## C5 · Jeden postranní panel (hotovo)

Lišta ikon `Rail` a sloupec pohledů Agendy `ViewsNav` zanikly; místo nich `Layout/Sidebar.tsx` (jedna navigace `Primary`, 220 px, schovatelná, pod 1 000 px schovaná a otevírá se přes obsah). Skupiny: Agenda (4 pohledy s počty), Time (Now s časem `mm:ss` při běžícím timeru, Review s `N to log`), More (Plan, Insights, zmizí v C10 a C11), patička (čerstvost zdrojů, týdenní úspěšnost, Step rules, chyby, Refresh, Feedback, Classic, Settings). Nové IPC jen ke čtení `get-unlogged-count` (`logAPI.getUnloggedCount`): počet řádků „To log“ za posledních 14 dnů (místní data, dnešek včetně; starší návrhy schůzek by počet zahltily) stejným pravidlem jako `logSummary` (test `src/utils/unlogged.test.ts`; SQL a „nic nezapisuje“ hlídá `electron/unlogged.test.ts`). Pohledy, Feedback, Step rules a Classic z panelu předává Agendě malý příkaz v `agendaStore` (`command`), který si vyzvedne `AgendaDesk` (nebo `AgendaView` pro Classic). Refresh z panelu jde napřímo na `/api/collect` z každé obrazovky.

Počty po C5 (1 200 × 800, tmavě / světle): Agenda 0/0, Now 0/0, Now running 0/0, Plan 3/3, Review 1/0, Settings 2/0 (beze změny proti C4).

## C6 · Vzhled: Now a okna timeru (hotovo)

Jen vzhled, bez změny logiky a textů. Now (připraveno, běží, pauza, přestávka), Kickoff přes celé okno, okna zrušení a konce pracovní doby, výběr úkolu a Day aside mají vzhled Agendy: zaoblení (`rounded-md` ovládací prvky, `rounded-lg` rámy a okna), Inter, ploché klávesy bez „fyzického“ stínu, fialovomodrá `accent` pro aktivní prvky (Begin focus, délka, přepínače, číslo úkolu, filtry, vybraný řádek, odkazy), `focus` (jantarová) jen pro běžící timer: odpočet (jen když běží), pravítko, kontrolka (LED), stavový štítek, blok běžící relace na časové ose, Kickoff (číslice, štítek, kontrolka Raycastu, pruh) a klávesa `Start break` (`KeyButton` varianta `amber`). Ostatní palety (`blue-*`, `red-*`) ve složce `Timer/` pryč; kalendář na časové ose = `accent`.

- Nová varianta klávesy `accent` (Begin focus); `amber` zůstala jen pro Start break. Popisky `.now-label` jsou Inter (ne mono). Horní linka rámu `FocusBlock` je neutrální (jen přestávka zelená).
- Kontrast: tmavé `--txt-dim` z `92 92 106` (≈ 2,9 : 1) na `128 128 142` (≈ 5,0 : 1 na pozadí, 4,7 na ploše). Pozastavené pravítko nezprůhledňuje číslice (jen značky), pulsující „On break...“ je bez pulzu (měření ho zastihlo v polovině zeslabení).
- Oprava: odpočet v připraveno/přestávka přesahoval sloupec o 12 px od obsahu 1 220 px (okno ≥ 1 440 px); sloupec je 350 px. Kickoff drží 240px číslice od šířky okna 1 000 px (`min-[1000px]:`), ne od `wide:`. Zastaralé komentáře „1000 px“ (`Sidebar`, `NowAside`) opraveny.
- Snímky: `node e2e/screens.mjs --out cely-c6-after --schemes dark,light --only now` (`--only now` dělá jen čtyři stavy Now: ready, running, paused, break; měří i přesah číslic a jejich výšku) → `e2e/screenshots/cely-c6-after/` (16 obrázků, kontrast 0 u všech).

## C7 · Vzhled: Review (hotovo)

Jen vzhled, bez změny logiky, kláves a textů (`reviewLogic.ts`, `logStore.ts`, `api.ts` beze změny). Review (seznam, časová osa, aside Close the day) a jeho okna (nový záznam, šablony, kalendář, výběr úkolu) mají vzhled Agendy: `rounded-md` ovládací prvky, `rounded-lg` rámy a okna, `accent` pro aktivní prvky, `Log N to Easy8` = `KeyButton` varianta `accent` (plná fialovomodrá, nejvýraznější prvek obrazovky). Okna: `bg-drip-surface` + `shadow-xl`, bez rozostření a bez `shadow-glass`.

- Jantarová (`focus`) ve `DailyLog/` zůstala jen v běžícím bloku relace na časové ose (`TimelineView`, 3 řádky; je to stav timeru). Přestávka dál zelená; kalendářní řádky a tečky jsou neutrální (`txt-secondary`), relace `accent`. `EntryRow` mapuje `dotClass` z `reviewLogic.ts` (ten se nemění) na nové barvy.
- Mimo složku, nutné pro okno nového záznamu: `shared/TaskIdInput.tsx` (pole Task ID a jeho nabídka) přešel z `rounded-xl` / jantarové na tokeny; používá ho i `CreateListModal` (C8).
- Z kontroly C6: `Lists/TimerTaskList.tsx` pruh pod skupinou už není jantarový. Testy s „dnes“ jako UTC datem (`timerStore`, `DailyLog`, `PlanBoard`, `Timer`) používají `getCurrentDate`, časy relací jsou místní; test „short row“ má pevné hodiny na poledne; tři testy „místní vs UTC datum“ kontrolují UTC den jen východně od UTC (worker vlákna ignorují změnu `TZ` za běhu). Prošlo s `TZ=Asia/Tokyo`, `UTC`, `Pacific/Honolulu` a v 00:1x místního času.
- Snímky: `node e2e/screens.mjs --out cely-c7-after --schemes dark,light --only review` (nové `--only review`: seznam, časová osa, nový záznam, šablony; stubnuté mosty, nic se nezaškrtává ani nepíše) → `e2e/screenshots/cely-c7-after/` (16 obrázků, kontrast 0 u všech).

## C8 · Vzhled: Settings, tabule plánu a zbylá okna (hotovo)

Jen vzhled, bez změny logiky a textů (`boardLogic.ts`, `listsStore.ts` beze změny; v testech jen selektory tříd a styl). Settings, tabule Plan (sloupce, karty, hlavička seznamu, `Add a task`, `Start on`), panel seznamů, okno nového seznamu, okno zápisu času z plánu (`LogTimeModal`), detail úkolu a hláška „Copied“ mají vzhled Agendy: `rounded-md` / `rounded-lg`, `drip-border`, `accent` pro aktivní prvky (Save Settings, Start on, Add a task, Today rám, vybraný seznam), `text-alert` / `text-break` pro chybu a úspěch. Klávesy `Start on` a `Add a task` jsou `KeyButton` varianta `accent` (jantarová `amber` zůstala jen pro Start break).

- Barvy seznamů: uložená barva se nemění, ale tečka se kreslí upravená podle režimu (`utils/listColors.ts`: `listDotColors`, třídy `list-color-bg` v `index.css`, proměnné `--lc-light` / `--lc-dark`), aby měla ≥ 3 : 1 proti všem třem plochám (světlá a tmavá sada). Test `listColors.test.ts` hlídá všech 9 barev (8 z nabídky + fialová seznamu Meeting Inbox). Okno nového seznamu volí barvu textu na barvě seznamu (`textOnListColor`).
- Jantarová (`*-focus*`) mimo `Timer/` a `Kickoff/` zbývá jen: `DailyLog/TimelineView.tsx` (běžící blok relace na časové ose = stav timeru), `DailyLog/reviewLogic.ts` (`dotClass`, logika, mapuje `EntryRow` na `accent`), `Layout/Sidebar.tsx` (odpočet běžící relace v postranním panelu) a `Progress/` (zmizí v C11).
- Settings: `Save` zapisuje stejných 13 klíčů ve stejném pořadí (test `Settings.test.tsx`).
- Okna nového záznamu a šablon ve Review nemají Escape; zůstalo jak bylo (C12).
- Snímky: `node e2e/screens.mjs --out cely-c8-after --schemes dark,light --only c8` (nové `--only c8`: Settings, tabule vše, tabule jeden seznam, okno nového seznamu; stubnuté mosty, nic se neukládá) → `e2e/screenshots/cely-c8-after/` (16 obrázků, kontrast 0 u všech). `npm run e2e:smoke` odloženo: běží Drip (`node --check e2e/smoke.mjs` prošlo).

## C9 · Pohled Today (hotovo)

Nový pohled `Today` v Agendě (položka panelu pod Running, s počtem). Jeden seznam na dnešek ve třech skupinách: `Meetings` (schůzky z kalendáře, jen ke čtení), `Waiting on you` (stejné karty ve stejném pořadí jako pohled Waiting on you, klient první, P23) a `Planned for today` (otevřené položky sloupce Today z `listsStore`). Hlavička: počet řádků a `3 h 20 m free of 6 h` (cíl dne z `DAY_TARGET_MINUTES` minus schůzky minus dnešní fokus; konstanta se neopisuje).

- Soubory: `desk/todayLogic.ts` (čistá logika), `desk/useTodayData.ts` (čtení schůzek a fokusu dne, jeden načítač v panelu), `desk/TodayView.tsx`, `desk/PlanItemDetail.tsx` (detail položky a schůzky), úpravy `AgendaDesk`, `agendaStore` (`todayKey`), `deskLogic`, `useDeskActions` (`focusItem`, `moveItem`, `doneItem`), `focusLink` (`startPlanFocus`), `Layout/Sidebar`, `agendaTokens.css` (tečka `sq`).
- Počty: každý řádek je v seznamu jednou. Položka plánu spojená s kartou: odložená karta (uspaná) je řádek položky se značkou `from card`; čekající karta s položkou je řádek karty, položka se nezobrazí podruhé. Číslo u položky panelu = počet řádků.
- Schůzka: detail jen čte, jediné tlačítko `Open Review` (klávesa G R). Položka plánu: `Focus` (spojená s kartou přes kartu jako C2, jinak jen timer na jejím úkolu), `Done`, `Move to This week`, `Move to Backlog` (stejná volání `listsStore` jako tabule Plan, každý klik jeden `/api/click`).
- J/K prochází všechny řádky napříč skupinami. Běžící fokus je vidět na řádku (`Focusing mm:ss`) u položky, jejíž úkol timer drží, a u karty, která fokus spustila.
- Beze změny: `listsStore`, `logStore`, `timerStore`, `db.ts`, `electron/`. Nový pohled nic nezapisuje sám; kalendář se synchronizuje stejnou funkcí jako Review.
- Snímky: `node e2e/screens.mjs --out cely-c9 --schemes dark,light --only c9` (nové `--only c9`: Today se schůzkou a s vybranou položkou plánu) → `e2e/screenshots/cely-c9/` (8 obrázků, kontrast 0 u všech).

## C10 · Pohledy Later a Overview, Plan jako pohled (hotovo)

Položka `Plan` z panelu zmizela; tabule plánu je pohled `Overview` (od dávky 1 jen tabule, přepínač `List | Board` zmizel). Pohledy `Later` a `Overview` (skupina Agenda, pod Today) mají čísla v panelu.

- **Later** = otevřené položky This week a Backlog (stejné, jaké ukazuje tabule) + karty uspané na den (`wakes <den>`). Odložená karta je v seznamu jednou, jako její položka se značkou `from card`. Detail položky: `Focus`, `Done`, `Move to Today / This week / Backlog` (jen ostatní dva sloupce; stejné volání `listsStore.moveItem` jako tabule, na konec cílového sloupce). Detail odložené karty navíc `Run a step` (panel spuštění karty, klik `Run step`) a `Drop` (karta `dismiss`, položka se archivuje, ne maže; Undo vrátí kartu `restore` a otevře položku). Karta uspaná na den: `Move to Today` (= Later → Today), `Run a step`, `Focus`, `Drop`.
- **Overview** = každá otevřená věc jednou, podle seznamu (sbalitelné, u skupiny počet a čas za týden z `getTaskMinutesByRange`, každý úkol jednou); sloupce What · Task · Where it is · Time so far (týden) · Last move. Počet = otevřené položky plánu + karty bez položky ve Waiting on you, Running a Later. Položka spojená s čekající nebo běžící kartou je řádek karty (akce karty), odložená karta je řádek položky. Karta bez položky je ve skupině seznamu podle úkolu nebo názvu složky, jinak `Not in the plan`. Stav sbalení je v `agendaStore` (přežije přepnutí pohledu).
- **Board** = dnešní `PlanView` (seznamy, sloupce, `Add a task`, `Start on <id>`, archiv) beze změny logiky; hlavička `Plan` je nahrazena hlavičkou Overview (`PlanView embedded`). Přepínač seznam / jeden seznam je stav tabule. Tabule se otevře i při vypnutém serveru Agendy (Plan na něm nikdy nezávisel; `AgendaView`). Staré id `all-lists` / `lists` (Now: `All today →`) vedou do Overview → Board (`App`).
- Server: `/api/now` nese navíc `later` (karty ve stavu `snoozed`, i `snooze_until`); fixture má jednu kartu uspanou na den. Today bere kartu spojenou s položkou i z `later` (značka `from card` platí i na ostrých datech).
- Snímky: `node e2e/screens.mjs --out cely-c10 --schemes dark,light --only c10` (Later, Overview, Overview se sbalenou skupinou, Board; 1 200 × 800 a 800 × 600; kontrast 0 u všech 16). `npm run e2e:smoke`: cesta `Overview → Board` místo `Plan`; odloženo: běží Drip (`node --check e2e/smoke.mjs` prošlo).

## C11 · History místo Insights (hotovo)

Obrazovka Insights a její položka v panelu zmizely (`src/components/Progress/*` a `src/services/ai.ts` smazány, `grep -r ProgressPage src` = 0). Skupina Agenda má pohled `History` (bez čísla, pod Overview).

- **Server:** `GET /api/history?week=YYYY-MM-DD` (pondělí; bez parametru tento týden; jiný den nebo nesmysl = 400). Jen čte: příkaz `drip_v2.py history` otevírá databázi jen pro čtení (`mode=ro`), nic nezakládá ani neopravuje. Odpověď: `totals` (`logged_minutes`, `cards_closed`, `steps_run_unchanged {good,total}`, `waited_over_day`), `days` (po dnech, každý rozdělený na `focus`, `manual`, `meetings`), `sources`, `closed`, `prev`, `next` (u tohoto týdne `null`).
- **Čas (na obrazovce `Tracked`, ne `Logged`: nemusí být v Easy8):** minuty ze `pomodoro_sessions` (bez přestávek; `pomodoro` = focus timer, `manual` a `adhoc_entries` kromě úkolů `is_todo` = sessions and entries, `calendar` a `calendar_proposals` bez zamítnutých, přijaté i nepřijaté, jako počítá Review = meetings) po místních dnech týdne. Součet dnů = součet zdrojů = `Tracked` a po dnech se rovná číslu `tracked` v Review (`agenda/tests/compare_review.py` na kopii ostré databáze: 16.–22. 11. 2 045 min, 23.–29. 11. 2 395 min, všech 14 dnů shodně).
- **Uzavřené karty:** karta, která v týdnu naposledy přešla do `done`, `approved`, `answered` nebo `dismissed` a v tom stavu zůstala (vrácená Undo nebo novou zprávou se nepočítá; info položka zodpovězená z `info` nikdy nebyla karta), v seznamu jednou, nejnovější nahoře. Výsledek slovy (`Approved, posted to Easy8`, `Focus, 3 sessions`, `Answered in Teams`, `Not for me`, `Dropped from Later`, `Done, no time logged`), čas = session spojené přes `agenda_links` + minuty z událostí `time`. `Waited over a day` = karta čekala na první krok víc než 24 hodin pracovních dnů (víkend se nepočítá), značka `waited` na řádku. `Steps run unchanged` = `week_scores` (stejná funkce jako řádek `Suggestions this week` v patičce panelu).
- **Obrazovka:** čtyři čísla, sloupce po dnech (po–pá vždy, so a ne jen s časem; barvy = tři zdroje, legenda), tabulka Closed · Task · How it ended · Time · Day. Šipky `‹ Week 23–27 Nov ›` (popisek po–pá jako sloupce, celý týden jen když má víkend čas) krokují po týdnu a nepustí do budoucnosti (`Next week` vypnuté, `title` říká proč; R65 bod 5 má přednost před „no week arrows“). Prázdný týden = nuly a věta `Nothing this week`; server vypnutý = `History could not be read` + `Try again`. Čte znovu každých 30 s.
- **Settings:** sekce `AI Insights` (OpenRouter klíč a model) není na obrazovce; klíče zůstaly v tabulce `settings`. IPC `call-openrouter` (`electron/main.ts`), `aiAPI.callOpenRouter` (`electron/preload.ts`) a typ `AIAPI` (`src/types/index.ts`) zůstaly nepoužité.
- **Testy:** `npm test` 813 (bylo 798, Insights žádný test neměl, nic nezaniklo; +15: `historyLogic.test` 7, `AgendaDesk.history.test` 5, `agendaServer.test` +1, `Sidebar.test` +1, `Settings.test` +1; zelené i s `TZ=UTC`), Python `test_history.py` 8 (celkem 148, známá chyba cesty worktree `test_launch` zůstává), typecheck 32 (bylo 33: smazané Progress mělo chybu), `npx vite build` OK.
- **Snímky:** `node e2e/screens.mjs --out cely-c11 --schemes dark,light --only c11` (nové `--only c11`: populovaný týden z fixture a tento týden s nulami; 1 200 × 800 a 800 × 600; kontrast 0 u všech 8). `e2e/smoke.mjs`: krok `History` místo `Insights`; `npm run e2e:smoke` odloženo (běží Drip), jen `node --check`.

## C12 · Dotažení: parita, drobnosti, dokumentace (hotovo)

**Parita.** Každý řádek tabulek A a B má ve sloupci `C12` výsledek: 137 × PASS (zelený test, jeho jméno je ve sloupci vedle; u dluhů jméno nového testu nebo důvod), 14 × ZRUŠENO (R65 nebo R66 a, potvrzeno proti seznamu zrušeného: uzavření dne, denní záměr, cíle a milníky, sledování úkolů, Insights kromě týdenních čísel, položka Plan v panelu, čtyři nefunkční pole Settings, podúkoly). Řádků FAIL: **0**. Tři smíšené stavy z C0 (A4, A15, S5) mají jeden stav. Čtyři jména testů, které se po C1 až C11 změnila (P11, I1, A18 a jejich okolí), jsou opravená. Dluhy D1–D12: zaplaceno testem D1, D2, D3, D4, D5 (až na tlačítko Test connection), D8, D12; ručním porovnáním D11; zůstává D6, D7, D9, D10 s důvodem (tabulka Dluh).

**Drobnosti z kontrol C0–C11** (každá s výsledkem):

| Z | Drobnost | Výsledek |
|---|---|---|
| C1 | nepoužitý `intentionsStore`, pomocníci „tomorrow“ v `reviewLogic` | **odstraněno:** `intentionsStore.ts` + jeho test (3), `nextWorkday`, `tomorrowLabel`, `tomorrowCalendar` + jejich 3 testy |
| C1 | boční panel minulého nezamčeného dne ukazuje jen nadpis | **opraveno:** panel se nevykreslí (`CloseDayAside.test`) |
| C1 | `Work/Drip/CLAUDE.md` §2, §3 | **v návrhu** `CLAUDE-md-po-sloučení.md` (End day a záměr pryč) |
| C1 | Raycast: `QUICK-START.md`, funkce záměru v `db.ts`, hláška „Use End Day“ | **odstraněno:** sekce 5 v `QUICK-START.md`, `getDailyIntentions` / `saveDailyIntentionsSync` a typ v `drip-raycast/src/lib`; hláška zmizela s Insights (C11) |
| C0 | smíšené stavy A4, A15, S5 | **sjednoceno** |
| C2 | `/api/link` selže, spojení se jen zaloguje | **opraveno:** čeká v `drip.agenda.pendingLinks` a odešle se po dalším dobrém `/api/now` (jen při výpadku serveru nebo 5xx, 4xx se zahodí); test v `AgendaDesk.focus.test` |
| C2 | `CLAUDE.md` §2 `agenda_links` | **v návrhu** |
| C2 | Focus z karty přeskakuje dotaz na konec pracovní doby | **ponecháno vědomě** (zapsáno v návrhu, §7 a §8) |
| C3 | server přijme Later u běžících a zaseknutých karet | **opraveno:** `later` jen z `new` a `snoozed` (`test_later › test_later_only_for_the_states …`) |
| C3 | Undo druhého Later vrátí kartu do „new“ | **opraveno:** karta zůstane odložená v prvním sloupci, další Undo vezme zpět první Later (`test_later › test_undo_of_a_second_later …`) |
| C3 | dva aktivní seznamy se stejným jménem | **opraveno:** nová položka se hledá podle id ve všech seznamech (`test_later › test_two_active_lists …`) |
| C4 | zbývající jantarová, palety Tailwindu, `#64748b`, stíny `#000`, záře | **ověřeno a dočištěno:** v `src` zbývá `focus` jen u stavu timeru (běžící blok časové osy, odpočet v panelu); palety nikde; z `tailwind.config.js` pryč `idle`, `glow-*`, `glass*`, `key-*` (nepoužité); `dotClass` v `reviewLogic` dává hotové třídy |
| C4 | test přepnutí režimu bez znovunačtení | **automaticky:** `screens.mjs` přepne emulovaný režim a zpět na téže stránce a hlídá barvu pozadí (`modeSwitch` v `contrast.json`, 4 z 4) |
| C5 | Kickoff 160 px místo 240 px při okně 1 000–1 219 px | **ponecháno:** okno Kickoff panel zakrývá, práh 1 000 px je záměr (C6) |
| C5 | dva komentáře „1 000 px“ | **ověřeno:** opravil je C6; zbylé zmínky popisují skutečný práh skrytí panelu |
| C5 | §6 pravidlo 9 | **v návrhu** (1 220 px) |
| C4/C5 | odpočet přesahuje sloupec o 12 px | **ověřeno:** opravil C6; v závěrečných snímcích `overflowPx` 0 u všech 16 snímků Now |
| C6 | `TimerControls.tsx` | **smazáno** (+ nepoužitý typ `TimerControlsProps`) |
| C6 | snímky Now při 800 × 600 odscrollované | **opraveno ve skriptu:** před snímkem Now se vrátí scroll nahoru |
| C7 | okna nového záznamu a šablon bez Escape | **opraveno:** `hooks/useEscapeClose` (zavírá jen horní okno, pole s nabídkou si Escape vezme první); 3 testy |
| C7 | náhrada třídy tečky v `EntryRow` | **uklizeno** |
| C7 | snímky časové osy bez běžícího bloku | **doplněno:** `review-timeline-running` (4 snímky), kontrast 0 |
| C8 | v menu „Move to list“ není vidět najetí | **opraveno:** menu má plochu `drip-surface`, najetí `drip-elevated`; **odvozeno z kódu, na snímku neověřeno** (menu se otevírá klikem na tabuli, což skript nedělá) |
| C8 | test barev seznamů má vlastní kopii ploch | **opraveno:** `listColors.test` čte plochy z `appTokens.css` |
| C9 | běžící session se odečte až po uložení; schůzky se překrývají | **opraveno:** `capacityOf` počítá běžící minuty a sloučí překryvy (2 testy v `todayLogic`, 1 v `AgendaDesk.today`) |
| C9 | postranní panel načítá plán každých 60 s ve všech pohledech | **ponecháno:** čísla Today / Later / Overview v panelu je vidí ze všech obrazovek; jedno místní čtení za minutu |
| C9 | řádek fokusu bez poznámky se jmenuje „Focus session“ | **opraveno:** název úkolu (`useTaskName`), řádek i detail; test |
| C9 | test TaskPicker jednou selhal pod `TZ=UTC` | **nezopakováno:** 6 samostatných běhů souboru, 4 běhy celé sady pod `TZ=UTC`, 2 pod `Asia/Tokyo`, vše zelené; test na čas nesahá, bez změny |
| C10 | zapnutý přepínač při najetí ukáže barvu najetí | **opraveno** (pravidlo CSS pro zapnutý stav při najetí) a **ověřeno na vypočtené barvě** při všech 4 kombinacích velikosti a režimu |
| C10 | server neběží: Later a Overview ukazují hlášku místo položek | **opraveno:** Today, Later i Overview se otevřou s vypnutým serverem, ukážou plán a jednu větu, že karty chybí (test v `AgendaView.test`, `screens.mjs --only offline`) |
| C10 | první vybraný řádek se přenáší z jiných pohledů | **ponecháno:** je to záměr (pohled drží vybraný řádek, je-li i v novém seznamu) |
| C11 | nepoužité IPC `call-openrouter`, `aiAPI`, `AIAPI` | **odstraněno** z `main.ts`, `preload.ts` i typů |

**Čísla.** `npm test` **835** v 80 souborech, zelené i pod `TZ=UTC` a `Asia/Tokyo` (výchozí 708 v C0 → 815 před C12; v C12 −6 zrušených: `intentionsStore.test` 3, `reviewLogic.test` 3; +26 nových: `timerStore.debts` 8, `postGuard` 3, `AgendaDesk.d12` 4, `reviewWindows.escape` 3, `AgendaDesk.today` 2, `todayLogic` 1, `AgendaDesk.focus` 1, `AgendaView` 1, `CloseDayAside` 1, `listColors` 1, `Settings` 1). Typecheck **31** (bylo 32). `npx vite build` OK. Python Agendy **151** zelených (bylo 148: +3 nové `test_later`: druhý Later a Undo, Later jen z povolených stavů, dva seznamy se stejným jménem); chyba cesty `test_launch` opravena v testu (cesta složky konceptů se bere od složky, ve které test běží; pojistka nezměněna), `test_launch` 14 z 14; plán `drip-plan` 48.

**`.schema`.** Kopie ostré databáze (`sqlite3 -readonly … .backup`) po `drip_v2.py init`, `now` a `history` na kopii se od ostré liší právě o `agenda_links` a `idx_agenda_links_item`; schéma ostré databáze je před i po stejné (jen čtení). `src/services/db.ts` se od C0 změnil jen o čtecí funkci `getUnloggedCount` (C5), schéma ne.

**Snímky a kontrast.** `node e2e/screens.mjs --out cely-c12-final --schemes dark,light`: 13 obrazovek × 2 velikosti × 2 režimy = **52 snímků** v `e2e/screenshots/cely-c12-final/` (Waiting on you, Today, Later, Overview List, Overview Board, History, Now ready / running / paused / break, Review s časovou osou a běžícím blokem, Review, Settings). Kontrast (axe `color-contrast`): **0 prohřešků na všech 52**. Vodorovné posouvání stránky: **žádné** (`scrollWidth ≤ clientWidth` u všech 52; tabule a tabulky, které se při 800 px posouvají uvnitř rámu, jsou záměr). Přepnutí režimu bez znovunačtení 4 z 4, hover zapnutého přepínače 4 z 4. Stejná chůze s vypnutým serverem Agendy: `--only offline` (12 snímků, kontrast 0).

**Smoke.** `e2e/smoke.mjs` navštívil Waiting on you, Today, Later, Overview (List i Board), History (od dávky 1 zastaralé: nový panel nemá Waiting on you ani List, viz CLAUDE.md §5), Now, Review a Settings při 1 200 × 800 i 800 × 600 a dodržuje pravidla jen čtení (nové pohledy se jen otevřou; žádná akce na řádku). `node --check` prošlo; `npm run e2e:smoke` **odloženo: běží Drip** (pid 4750), spustí ho product owner s Markem.

**Návrh textu pro `Work/Drip/CLAUDE.md`** po sloučení: `Work/Drip/Drip v2 - testy/celý-drip/CLAUDE-md-po-sloučení.md` (344 řádků, `Work/Drip/CLAUDE.md` je beze změny).
