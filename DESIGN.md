# Drip v2 — design guide

The one valid description of how Drip looks. Read it before ANY UI change (new screen, new control, a colour, a spacing
fix). Where this file and the code disagree, the code wins: fix this file in the same change. Colour values are NOT copied
here — they live in `src/theme/appTokens.css`; this file names roles and variables so it cannot go stale.
Overlay window (`src/overlay/`, `src/theme/tokens.js`) has its own glass language and is out of scope.
`.impeccable.md` is the short context for design tools; the rules are here. The pre-v2 (dark-only, amber) system is in
`Prompts & Docs/archive/UI_DESIGN_SYSTEM.md` — provenance only, never a reference.

## 1. Principles

- One user, opened dozens of times a day, mid-task. Sharp, personal, unobtrusive. Raycast density, Linear restraint; never
  airy, gamified, cheerful or colourful.
- Recede when idle, shine when active: at rest the window is quiet; while a timer runs the amber countdown is the loudest
  thing on screen.
- One accent, borders as structure. Hairlines (`border-drip-border`, `border-drip-elevated`) carry containment, not fills or shadows.
- Density over whitespace: more visible at once means fewer context switches.
- Light or dark follows macOS (`prefers-color-scheme`); no switch, no restart. Every change is checked in both sets.
- No inert controls: a key that cannot act is disabled with a `title` saying why, or absent.

## 2. Colour

Source of truth: `src/theme/appTokens.css` (two sets: light in the first `:root`, dark in the `prefers-color-scheme: dark`
block). `tailwind.config.js` reads the `--drip-*` / `--txt-*` triplets as `rgb(var(--x) / <alpha-value>)`; the Agenda desk
CSS reads the `--b-*` names. Components never carry a colour: use the Tailwind classes or the variables.

| Role | Tailwind class / variable | Use |
|------|---------------------------|-----|
| Surfaces | `bg-drip-bg`, `bg-drip-surface`, `bg-drip-elevated`, `border-drip-border`, `bg-drip-ghost` | window, panel, raised, hairline |
| Text | `text-txt-primary` / `secondary` / `muted` / `dim` | four steps; secondary and muted must stay readable on every surface |
| Accent | `bg-accent`, `text-accent-tx`, `text-on` (text on a fill) | selection, focus rings, links, the primary key. Use `accent-tx` for text, `accent` for fills and rings |
| Focus (amber) | `bg-focus`, `text-focus`, `focus-light/bright/dark` | ONLY a running timer: countdown, ruler, LED, state pill, running block on timelines, Kickoff window, and the `Start break` key. Never decoration, never selection |
| Break | `text-break`, `bg-break/10` | break state and success |
| Alert | `text-alert`, `bg-alert/10` | errors, the idle nudge, danger hover |
| Scrim | `bg-scrim` | the dimmed layer behind a modal |

- Agenda desk variables (`--b-fg`, `--b-2`, `--b-3`, `--b-line`, `--b-sel`, `--b-acc`, `--b-or`, `--b-red`, `--b-gr`, `--b-src-*`)
  belong to `src/theme/agendaTokens.css` and the `.ad-*` classes; a few Agenda / Sidebar components also read them in inline
  styles (`style={{ color: 'var(--b-red)' }}`), which is allowed. Elsewhere use the Tailwind classes. Source badges (Easy8,
  Teams, mail, idea) use `--b-src-*`.
- List colours are data, not tokens: `src/utils/listColors.ts` draws them per set so a dot stays readable on every surface.
- Translucency (`bg-accent/10`, `border-accent/40`) is allowed on role colours; a raw palette colour is not.
- Forbidden in a component (the guard test fails on them): `#rrggbb`, `rgb(…)` / `hsl(…)` literals (also in `src/index.css`), named colours in inline
  styles (`color: 'white'`), `text-white`, `bg-white`, `*-black`, and any Tailwind palette class (`gray`, `slate`, `purple`, `blue`, `amber`, …`-500`).
  `rgb(var(--x))` is fine.

## 3. Type

Loaded in `index.html`; mapped in `tailwind.config.js`.

- Inter (`font-display`, fallback `system-ui`) — all UI text. Body is `font-display`. Buttons are Inter 12–13 px, medium weight.
- JetBrains Mono (`font-mono`) — task ids, durations, counts, key hints, anything that must align.
- Barlow Condensed 700 (`font-condensed`) — countdown digits only, through `.now-digits` / `.now-digits-xl` in `src/index.css`
  (sizes switch at the `wide:` 1220 px and `xwide:` 1500 px breakpoints; never set a digit size by hand).
- Small caps label: `.now-label` (Inter 10.5 px, uppercase, wide tracking). Write the source text in sentence case; CSS uppercases it.
- Never use Outfit in the main window (it is the overlay's face only).

## 4. Primitives (reuse, never fork)

| Need | Use | Variants / notes |
|------|-----|------------------|
| Button | `src/components/Timer/KeyButton.tsx` | `accent` (primary), `amber` (`Start break` only), `light`, `outline`, `ghost`, `danger`, `text`, `text-danger`; sizes `md` (h-10), `sm` (h-7); `kbd` prop for the key hint |
| Toggle chip | `src/components/shared/Pill.tsx` | 26 px, `aria-pressed`; pressed = accent tint |
| Billable switch | `src/components/shared/BillableToggle.tsx` | `pill` (default) or `yesno` (Review) |
| Task id | `src/components/shared/TaskIdBadge.tsx` with `plain` | the bare id, no `#`; ids carry `data-task-id` (`src/components/shared/TaskIdActions.tsx` does copy / open) |
| Task input | `src/components/shared/TaskIdInput.tsx`, `src/components/Timer/TaskPicker.tsx` | picker: `/` search, arrows, Enter |
| Numbered section label | `SectionHeader` in `src/components/Timer/FocusBlock.tsx` | `01 Focus`, `02 Tasks` |
| Countdown | `src/components/Timer/CountdownDigits.tsx`, `TickRuler.tsx` | amber only while running |
| Segmented switch | `src/components/Timer/DurationSegments.tsx` (example) | joined buttons, each with `aria-pressed`; the active one is `bg-accent text-on`. The guard allows a solid fill on a button that has `aria-pressed`, so a new switch needs no exception |
| Key hint | `src/components/Agenda/desk/Kbd.tsx` (desk), `kbd` prop (KeyButton) | shown only while the window has focus: `src/hooks/useWindowFocus.ts` |
| Hover actions | `.plan-card-actions`, `.row-actions` in `src/index.css` | hidden = `pointer-events-none` until hover or focus-within |
| Quiet scroller | `.scroll-x-quiet` in `src/index.css` | toolbars below `wide:` |
| Agenda desk | `.ad-*` classes in `src/theme/agendaTokens.css` | layout only; colours come from `appTokens.css` |
| Escape closes | `src/hooks/useEscapeClose.ts` | topmost window only |
| LED | `bg-focus shadow-led` (6 px, `w-1.5 h-1.5`) | running only |

A switch that is on keeps its pressed look under the pointer. If a primitive cannot do what you need, extend it; do not write a
second button with its own solid fill (the guard test counts those).

## 5. Corners, shadows, lines

- Controls and keys: `rounded-md`. Frames, windows, popovers: `rounded-lg` with `bg-drip-surface` and `shadow-xl`, no blur.
  Chips and dots: `rounded-full`. The Agenda desk has its own small radii in `src/theme/agendaTokens.css` (buttons 7 px, tags 5 px,
  boxes 10 px); do not mix them into other screens.
- Lines: `border-drip-border` for hairlines around controls; `border-drip-elevated` for separators inside a panel.
- No `shadow-glass`, no physical key shadows, no gradients except the two faint ones that exist in `Layout/MainContent.tsx` and
  `Timer/NowHeader.tsx`.
- Transitions 150–200 ms (`duration-150` is the default). Glow / breathe animation is for timer state only.
- Inputs in one context share the same padding and `text-sm`.

## 6. Widths and layout

- Sidebar `src/components/Layout/Sidebar.tsx`: 220 px, collapsible, hidden below 1000 px (then opens over the content).
- Tailwind `wide:` = 1220 px of content width (about a 1440 px window with the sidebar); `xwide:` = 1500 px. Below `wide:` the Now
  aside is 280 px (340 px above) and the digits are 120 px.
- Boards and tables scroll horizontally inside their frame (columns `min-w-[220px]`, Review table `min-w-[680px]`); toolbars scroll;
  the page itself never scrolls sideways. Window minimum 800×600.
- Agenda desk: list 340 px + detail; below 760 px of its own width it shows one panel (list or detail, Back / Esc).
- Kickoff window digits are 240 px from a window width of 1000 px (`src/components/Kickoff/KickoffTakeover.tsx`).
- Never wrap text inside a button. Reserve space for async content (the 44 px continue slot, `Timer/ContinuePreviousCTA.tsx`);
  primary actions stay sticky (Review footer, `Start on`).
- Capacity lines (`Xh Ym / 6h focus`), never caps on counts; the 6 h comes from `DAY_TARGET_MINUTES` in
  `src/components/Timer/TimerDayTimeline.tsx` — import it, never copy the number.

## 7. Motion

150–200 ms transitions, no bounce. Hover is a subtle tint (`hover:bg-drip-elevated`, `hover:bg-accent/10`). Animations
(`animate-glow-breathe`, fade-in) belong to timer state; nothing else pulses.

## 8. Screen patterns

The pictures are generated, not in git (`e2e/screenshots/` is gitignored). They need Playwright (`devDependencies` in `package.json`) and axe (`e2e/axe/`, already installed with the repo).
Look at the current screens (regenerate any time, safe while Drip runs, no Electron and no database):
`node e2e/screens.mjs --out design-ref --schemes dark,light --sizes 1200x800` → `e2e/screenshots/design-ref/<screen>-1200x800-<dark|light>.png`.

| Screen | Code | Picture |
|--------|------|---------|
| Today (meetings, waiting, planned; header `Xh Ym free of 6 h`) | `src/components/Agenda/desk/TodayView.tsx` | `e2e/screenshots/design-ref/today-1200x800-dark.png` |
| Later (open This week + Backlog, sleeping cards) | `src/components/Agenda/desk/LaterView.tsx` | `e2e/screenshots/design-ref/later-1200x800-dark.png` |
| Overview (List and Board) | `src/components/Agenda/desk/OverviewView.tsx`, `OverviewBoard.tsx` | `e2e/screenshots/design-ref/overview-list-1200x800-dark.png`, `overview-board-1200x800-dark.png` |
| History (one week) | `src/components/Agenda/desk/HistoryView.tsx` | `e2e/screenshots/design-ref/history-1200x800-dark.png` |
| Agenda desk (cards: list, detail, panels) | `src/components/Agenda/desk/AgendaDesk.tsx`, `CardList.tsx`, `CardDetail.tsx` | `e2e/screenshots/design-ref/waiting-1200x800-dark.png`; card steps in `../Drip v2 - přehled PRD/img/step-07-ceka-na-tebe.png` |
| Shadow draft in a card (one `.ad-doc` block, shown only when a draft exists: meta line, draft, `Use` primary · `Edit` · `Ignore` ghost; a flagged card gets one `.ad-note` line with the reason, nothing else) | `src/components/Agenda/desk/ShadowParts.tsx` | `node e2e/screens.mjs --only shadow` |
| Now (ready / running / paused / break) | `src/components/Timer/Timer.tsx`, `ActiveFocus.tsx` | `e2e/screenshots/design-ref/now-running-1200x800-dark.png`, `now-ready-1200x800-light.png` |
| Review (log time) | `src/components/DailyLog/DailyLog.tsx` | `e2e/screenshots/design-ref/review-1200x800-dark.png` |
| Kickoff (full-window takeover) | `src/components/Kickoff/KickoffTakeover.tsx` | `Prompts & Docs/Redesign/mockups/Kickoff.dc.html` |
| Settings | `src/components/Settings/Settings.tsx` | `e2e/screenshots/design-ref/settings-1200x800-dark.png` |

Shared shape: list + detail on the Agenda desk, one hairline-framed block per section with a numbered header on Now, a dense
table with a sticky footer on Review. Whole-window mockups of the redesign: `../Drip v2 - přehled PRD/navrh-ui-drip-styl.html`.

## 9. Before you change UI

1. Read this file and open the picture of the screen you touch.
2. Reuse a primitive (section 4) before writing a class string; no new colour, no `#id`, no emoji or `→` / `·` prefix on a control.
3. Check it in both colour sets (`node e2e/screens.mjs … --schemes dark,light`); axe contrast violations must stay 0
   (`e2e/screenshots/design-ref/contrast.json`).
4. Run `npm test`: `src/theme/designGuard.test.ts` fails on a hand-written colour, a `#` before a task id, or a new hand-made
   solid-fill button. Fix the code, not the test. Its exception list may only shrink.
5. Keep the strings and roles tests assert (`role=timer`, `now-pill`, `plan-card-id`, `kickoff-*`, …).
6. If code and this file disagree, update this file in the same commit.

## 10. Adding a colour

1. Add the variable to BOTH sets in `src/theme/appTokens.css` (light `:root` and the dark block), as a triplet if Tailwind needs it.
2. Expose it in `tailwind.config.js` as `rgb(var(--x) / <alpha-value>)`.
3. Text colours must reach 4.5 : 1 on the surfaces they sit on; `src/theme/appTokens.test.ts` checks the existing roles —
   extend it for the new one.
4. Name the role in section 2 above. A colour without a role does not get added.
