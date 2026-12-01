# LOCAL-243 taste pass: audit

Phase 1 of the app-wide UI taste pass for the Dispatch web app. Method: unslop by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0, with the LOCAL-243 rules on top: density verdicts, and a remove, merge or move list where a surface is dense. No app code changed in this phase.

Token names in this file are written without their two leading hyphens (`space-lg` is the `space-lg` custom property), because the prose rule bans the double hyphen.

## How the evidence was made

- Sandbox: `docs/design/taste-pass/harness/sandbox.mjs` boots the built server of this branch on its own data folder, its own HOME, its own tmux server (`-L dsp-<hash>`) and a stub `claude`, on a port above 48900. It seeds the LOCAL board (cards in every column, a group with three members, a draft PR, a PR with failing checks, a needs input card, three lost sessions, a review card, a start error, a blocked card, Linear and local tickets, inbox items) and the ORC board of the visual tests (an orchestrator, groups with loop progress, open decisions). Two cards have a real tmux session, so the panel shows a live terminal.
- Captures: `docs/design/taste-pass/harness/capture.mjs` takes 47 shots (19 page routes, 9 board routes, 1 hover state, 18 panel states) in dark and light at 1440 and 390 px, 188 files in `captures/before/`, named `<shot>.<theme>-<width>.png`. All are real screenshots of the running app.
- Sandbox artifacts that are not findings: "Linear sync stale", "Usage unavailable, sign in to see it", "Could not check: not authenticated" on PRs, and empty Slack, Meetings and Calendar data. They come from the sandbox having no credentials.
- Timing: the board card (B) audit started before the light captures finished and section D and E notes name three light 390 shots as missing. All 188 shots exist now; light theme notes in B come from code plus the light check below.
- Not captured, judged from code: setup and first run, the VS Code and Cursor buttons, Pause and paused Resume, Cleaning up, the stale account row, the Orchestrator field, a terminal error, the paused, frozen and live failure notes.

## Verdicts

| # | Surface | Verdict |
|-|-|-|
| A1 | Panel header and actions | too dense |
| A2 | Account row | dense |
| A3 | Session flow row and switcher | dense |
| A4 | Terminal region frame | good |
| A5 | Reference column overall | dense |
| A6 | ReferenceBlocks | dense |
| A7 | PrList | good |
| A8 | ReviewPrBlock | dense |
| A9 | BlockedByField | dense |
| A10 | OrchestratorField | good (code only) |
| A11 | LinearSection | dense |
| A12 | CardTimeline | dense |
| A13 | SessionLostSection and ResumeTargetLine | dense |
| A14 | PanelNotice and notes | good |
| A15 | Panel at 390 px | too dense |
| B1 | Ticket card | too dense |
| B2 | Card with start error | too dense |
| B3 | Lost session card | dense |
| B4 | Review card | good |
| B5 | Group card | dense |
| B6 | Group member row | good |
| B7 | Column header | dense |
| B8 | Column body and empty column | good |
| B9 | Card on hover | good (hover only steps border and surface, there are no hover actions) |
| B10 | Board at 390 px (carousel) | dense |
| B11 | Badge family | dense |
| C1 | Button primitive | dense |
| C2 | Button call sites | dense |
| C3 | Inputs and search | good |
| C4 | Selects and filter bars | dense |
| C5 | Toggles and segmented controls | dense |
| C6 | Tabs, switch, checkbox, menus, kbd | good |
| D1 | Page header pattern | dense |
| D2 | Today | too dense |
| D3 | Inbox | too dense |
| D4 | Ask | good |
| D5 | Tickets | too dense |
| D6 | Pull Requests | dense |
| D7 | Errors | good |
| D8 | Meetings | dense |
| D9 | Calendar | good |
| D10 | Slack | dense |
| E1 | Sidebar | dense |
| E2 | App shell and page header | dense |
| E3 | Accounts and usage | too dense |
| E4 | Playbooks | good |
| E5 | Vault | good |
| E6 | Archive | good |
| E7 | Workspaces | dense |
| E8 | Flow | good |
| E9 | Settings | dense |
| E10 | Board settings | dense |
| E11 | Boards page | good |
| E12 | Dashboard | too dense |
| E13 | Orchestrator command centre | too dense |
| E14 | Setup and first run | good (code only) |

Ten surfaces are too dense: the panel header, the panel at 390 px, the ticket card, the start error card, Today, Inbox, Tickets, Accounts and usage, the dashboard and the command centre. The second audit in phase 4 must find none of them too dense.

## Patterns across the whole app

1. **Marks that are the same on every row.** The team key and cycle ("APP · Cycle 14") on every card and ticket row, the Linear source tile on a board where every card is Linear, the Linear state chip that repeats the column. They take the space that the title, the age and the needs input question lose to truncation.
2. **The same fact twice.** Today lists the same tickets twice. The panel prints the resume target twice and the review verdict twice. Tickets rows show status three times. Accounts says Active and In use for one login. At 390 px the page title shows in the top bar and again in the page header.
3. **Too many primaries.** The default Button variant is the accent fill, so every call site that passes no variant is a primary: three on Accounts, one per section on Board settings, one per lost card on the board, two for one action on Meetings.
4. **Four secondary buttons.** `secondary`, `secondary-bordered`, `outline` and `surface` do one job with four looks. Icons inside one button size are 12, 14 or 16 px, picked per call site. 13 icon buttons cancel their own hover (`hover:text-muted-foreground`).
5. **Actions that are always visible.** Inbox rows have four buttons, Tickets rows up to three, command centre tiles a full reply form each. The one decision of the row drowns.
6. **Uppercase tracked labels.** Sidebar sections (HOME, SOURCES, SYSTEM, BOARDS), column headers (TO DO), command centre bands (NEEDS YOU), dashboard section labels and the wordmark. The contract records them (`tracking-label`, `tracking-display`, the LOCAL-106 dashboard record), so changing them is an option for Yash, not a finding to apply.
7. **Colour where nothing is decided.** Brand coloured source icons in the sidebar, brand filled editor marks in the panel header, tinted command centre bands, three fills on the dashboard (red hatch, amber tint, red wash).
8. **Two insets in one panel.** The panel header, flow row, terminal and notes start 24 px in; the reference column and the lost section 16 px in. The 8 px step shows on every panel capture.

## Out of scope defects (behaviour, not look)

These came up in the audit but change behaviour, so this card does not fix them. Each one is a candidate for its own ticket.

- **Flow row and lost block disagree.** `session-flow.ts:30` reads `sessionLost`, while the lost section shows when `activeSessionId != null && !tmuxSession` (`DetailPanelContainer.tsx:357`). GROUP-21 shows "Item Idle" and GROUP-22 "Terminal Waiting" right above "Session lost".
- **The panel Start button never renders.** `PanelHeader.tsx:305-314` renders Start only when `docked`, and `DetailPanelContainer.tsx:117` sets `docked = false`. A todo panel has no start control while its board card does.
- **Run Claude shows while Claude is working.** `DetailPanelContainer.tsx:405-410` shows it whenever the terminal is ready. Hiding it while the agent works is a behaviour change, so it is listed here and not as a proposal.

## Where the audit meets the design contract

The contract and the orchestration UI spec fix these values. Every change to them is an option in phase 2, applied only if Yash picks it: the uppercase tracked labels and the tracked wordmark (`tracking-label`, `tracking-display`), the 22 px display size, the command centre band tints and dot grid, the glow on the current node, the dashboard fills, the semibold weight on identifiers and titles, the button heights that the radius and chrome rows measure. Tokens, fonts and the radius scale stay.

## Grill of this audit

- Every surface named in the ticket has a verdict (56 rows above). Setup and the Orchestrator field are judged from code only, said in their rows.
- Every remove, merge or move item names the decision it fails to serve, or why it belongs behind a click. No item removes a feature: each removed mark is either a repeat of a fact shown elsewhere on the same screen, or moves to the panel, a hover, a menu or a tooltip.
- Light check by the session model: the light 1440 board and the light 390 panel show the same signs as dark, plus the black terminal slab inside a light frame (A4).
- The button inconsistencies are complete for the call sites: section C2 is a census of all 289 `Button` call sites (variant, size, icon size, label, working state, className patches), and every surface section has its own button table.

* * *

The sections below are the five area audits, unchanged except for file names. Each section has its files, captures, verdict, signs with locations, the remove, merge or move list and a button table.


## Part A: Ticket detail panel

Audit method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, adapted by the LOCAL-243 brief (density rules win over "keep all content").

Token names are written without their leading hyphens (`space-lg` means the `space-lg` custom property) so this file has no double hyphen.

Capture coverage: all 18 panel shots in each of dark 1440, light 1440, dark 390 and light 390 (72 files). File names keep the double hyphen the capture harness uses. No capture shows VS Code, Cursor, Pause, Resume (paused), Cleaning up, Start, the stale account state, the Orchestrator field, a terminal error, or the paused, frozen and live-failure notes. Those rows are judged from code only.

Panel geometry used below: the panel opens at x=961 in the 1440 shots, so x=985 is a 24px inset and x=977 is a 16px inset.

### Panel header and actions

Files: `src/web/modules/detail/components/PanelHeader.tsx`, `src/web/components/badges/LinearStateChip.tsx`, `src/web/components/badges/TeamCycleText.tsx`, `src/web/components/ui/side-panel.tsx` (SidePanelExpandToggle)
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-118-details.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-APP-099.dark-1440.png`, `panel-APP-131.dark-1440.png`, `panel-APP-132.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-APP-140.dark-1440.png`, `panel-APP-121.dark-1440.png`, `panel-GROUP-1.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, `panel-LOCAL-7.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, and the same 18 in light 1440, dark 390 and light 390

Verdict: too dense. Identifier, team and cycle, state chip, cost, title, account, resume line and up to nine buttons share one wrapping row, so the title truncates to two or three words and the row breaks into one, two or three lines depending on card state.

#### Signs
- Title starved: `PanelHeader.tsx:108` title block has `basis-48` and shares the row with 4 meta items. On screen "Show the fai...", "Retry a flaky ...", "Rate limit..." (APP-131, APP-132, APP-140 at 1440). Give the title its own line.
- State chip collapses to a dot: `LinearStateChip.tsx:13-20` badge is `min-w-0 shrink` with a truncating span. Shows "In Pro...", "D...", "T..." and a bare dot (APP-131, APP-140, APP-099 dark 1440). In light it is a near-invisible pale pill (`panel-APP-131.light-1440.png`). Make it `shrink-0` on a meta line.
- Team and cycle truncates to noise: `TeamCycleText.tsx:12` renders "APP · Cy...", "AP..." on every Linear panel. Move to the meta line or behind Details.
- Close button jumps rows: `PanelHeader.tsx:316-333` close is the last child of a `flex-wrap` cluster (`:127`). It sits on row 1 (APP-131), row 2 (APP-118, GROUP-1) or row 3 (APP-115, APP-104). Pin close to the top right corner outside the wrap.
- Account and resume line inside the action cluster: `PanelHeader.tsx:128-129`. They are status text, not actions, and they force the extra rows on every lost card. Move them to their own row under the title.
- Primary action in the middle: `PanelHeader.tsx:194-203` Promote to To Do (filled) renders before Sync Linear (`:215-226`), so on LOCAL-7 the filled button sits between Ask and an outline button. Put the primary last, next to close.
- Ask floats: `PanelHeader.tsx:171-182` Ask is ordered after Details and before move buttons, so it leads row 2 on GROUP-1 and LOCAL-7 and sits mid-row on APP-131. Group icon buttons together at one end.
- Hover no-op: `PanelHeader.tsx:67` `ICON_BUTTON_CLASS` is `text-muted-foreground hover:text-muted-foreground`, the hover colour equals the rest colour. Use `hover:text-foreground`.
- Destructive action looks routine: `PanelHeader.tsx:246-258` Reset deletes the session, workspace and branch but is an outline button identical to Details. Its RotateCcw icon is a mirror of the RotateCw used by Restart, Retry and Reconnect. Give Reset a distinct icon and a quieter or destructive treatment.
- Two labels for one action: `PanelHeader.tsx:230-236` "Unwind" on a group, "Unwind group" on a member (GROUP-1 vs APP-121). One label.
- Two "Resume" buttons with different jobs: `PanelHeader.tsx:272-284` Resume (unpause loop, outline, Play) and `SessionLostSection.tsx:63-71` Resume (reattach, filled, Play). Rename the header one "Resume loop".
- Dead branch: `PanelHeader.tsx:305-314` Start renders only when `docked`, and `DetailPanelContainer.tsx:117` hard-codes `docked = false`. The todo panel (APP-131) shows no start control while the card face does. Delete the branch or surface Start for todo cards; the decision belongs to Yash.
- Brand colour in chrome: `PanelHeader.tsx:156` and `:168` VsCodeMark and CursorMark are 16px brand-filled marks, the only coloured icons in the header. Option: render them in the muted text role.
- Asymmetric inset: `PanelHeader.tsx:107` `pl space-xl` (24) and `pr space-lg` (16), while the body below starts at 16 (x=985 vs x=977 on every 1440 shot). One inset for header and body.
- Review header inside the action row: `PanelHeader.tsx:335` ReviewPrBlock is a wrap child of the same flex row. It works only because it is `w-full`. Render it as its own row.

#### Remove, merge or move
- Move: TeamCycleText and LinearStateChip to a meta line under the title. They decide nothing at the cost of the title.
- Move: account row and ResumeTargetLine out of the action cluster to a status row. They are not actions.
- Merge: the header ResumeTargetLine with the one in SessionLostSection. The same sentence prints twice on every lost card (APP-115, APP-116, APP-110, APP-104).
- Move: Ask, VS Code, Cursor and fullscreen into one icon group at the end next to close, so labelled actions read left to right without icon interruptions.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Details | sm (h-8) | outline | ChevronRight or ChevronDown (size-3.5) | "Details" | after account and resume line | only labelled header button with a size-3.5 icon; a right chevron reads as navigation |
| VS Code | icon-md (28px) | ghost | VsCodeMark (16px, brand fill) | aria "Open in VS Code" | after Details | coloured icon; hover no-op |
| Cursor | icon-md | ghost | CursorMark (16px, brand fill) | aria "Open in Cursor" | after VS Code | same as VS Code |
| Ask | icon-md | ghost | MessageCircleQuestion (size-4) | aria "Ask about this" | after editors | moves between row start and mid-row; hover no-op |
| Fullscreen | icon-md | ghost | Maximize2 or Minimize2 (size-4) | aria "Enter fullscreen" | after Ask, live only | hover no-op |
| Promote to To Do | sm | default (filled) | ArrowUp (size-3) | "Promote to To Do" | before Sync Linear | primary not at the end of the row |
| Move to Inbox | sm | outline | ArrowDown (size-3) | "Move to Inbox" | same slot as Promote | none at 1440 |
| Sync Linear | sm | outline | Upload (size-3) | "Sync Linear" or "Syncing…" | after Promote | upload icon for a sync |
| Unwind | sm | outline | Undo2 (size-3) | "Unwind" or "Unwind group" | after Sync | two labels for one action |
| Reset | sm | outline | RotateCcw (size-3) | "Reset" | after Unwind | destructive, styled as routine; icon mirrors Restart and Retry |
| Pause | sm | outline | Pause (size-3) | "Pause" | after Reset | not captured |
| Resume (paused) | sm | outline | Play (size-3) | "Resume" | after Reset | same label and icon as the lost Resume |
| Cleaning up | sm (LoadingButton default) | outline | Spinner (size-3.5) | "Cleaning up…" | Clean up slot | spinner 3.5 vs icons 3 |
| Clean up now | sm | outline | Trash2 (size-3) | "Clean up now" | after Reset | the one decision of a done card is outline, same weight as Reset beside it |
| Start | sm | default (filled) | Play (size-3) | "Start" | before close | never renders (docked is always false) |
| Close | icon-md, size-11 in takeover | ghost | X or ArrowLeft (size-4) | aria "Close panel" or "Back to board" | last child of the wrap | lands on row 1, 2 or 3 |

### Account row

Files: `src/web/modules/detail/components/PanelFrame.tsx` (PanelAccountRow), `src/web/components/badges/SessionAccountLabel.tsx`, `src/web/components/badges/StaleBadge.tsx`, `src/web/components/badges/SessionNoteText.tsx`, `src/web/components/SessionRestartButton.tsx`, `src/web/components/SessionContinueButton.tsx`, `src/web/components/LoadingButton.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, light 1440 and both 390 sets of the same ids

Verdict: dense. "Account Default" prints on every card with a session, and with one account it decides nothing; the stale and continue states that do carry a decision are not in any capture.

#### Signs
- Label heavier than section labels: `PanelFrame.tsx:63-65` "Account" is `font-semibold`, panel section labels are `font-medium` (`ReferenceBlocks.tsx:27`). One label weight.
- Gap differs from its host: `PanelFrame.tsx:61` `gap space-xs` (4) inside a header cluster with `gap space-sm` (8). On screen "Account" and "Default" touch more tightly than any other pair in the row.
- Bordered badge for a plain name: `SessionAccountLabel.tsx:9-16` neutral Badge with a border around "Default". Plain muted text reads the same.
- Two Restart buttons, two looks: `SessionRestartButton.tsx:17-26` is `secondary` with no icon; `SessionLostSection.tsx:34-43` Restart is `outline` with RotateCw. Same word, different weight.
- Long label: `SessionContinueButton.tsx:26` "Continue on the active account". Shorter: "Use active account".
- Spinner size: `LoadingButton.tsx:22` spinner `size-3.5` while sibling button icons are `size-3`.
- At 390 the row splits: "Account Default" right-aligns alone on its own line (APP-115, APP-116, APP-104 dark 390).

#### Remove, merge or move
- Move: the account name behind Details, or show it only when more than one account exists or the login is stale. On a one-account machine it decides nothing.
- Move: the row out of the header action cluster to a status line (see header section).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Restart (stale) | sm (LoadingButton) | secondary | Spinner only while pending (size-3.5) | "Restart" | after Stale login badge | lost-section Restart is outline with RotateCw |
| Continue on the active account | sm (LoadingButton) | secondary | Spinner only while pending (size-3.5) | "Continue on the active account" | after Restart | long label; secondary variant used nowhere else in the panel |

### Session flow row and switcher

Files: `src/web/modules/detail/components/SessionFlowRow.tsx`, `src/web/components/FlowStage.tsx`, `src/web/modules/detail/components/SessionSwitcher.tsx`, `src/web/modules/detail/components/RunClaudeButton.tsx`, `src/web/modules/detail/components/StartAnotherSessionButton.tsx`, `src/web/modules/detail/domain/session-flow.ts`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. Four bordered boxes carry one state word, and at the default 480px width the session buttons always wrap to a second line, so the row costs about 76px above the terminal.

#### Signs
- Contradicting states: `session-flow.ts:30` reads `sessionLost`, while the lost section shows on `activeSessionId != null && !tmuxSession` (`DetailPanelContainer.tsx:357`). GROUP-21 shows "Item Idle" and GROUP-22 shows "Terminal Waiting" above a "Session lost" block. One predicate for both.
- Labels repeat on every box: `SessionFlowRow.tsx:54` "Item", "Agent", "Terminal", "Result" all `font-semibold`. Only the active box needs weight.
- Double border on the active box: `FlowStage.tsx:192-196` the active box gets a 1px state-colour border on all sides plus a 3px left accent. One of the two.
- Faint idle boxes in light: `FlowStage.tsx:181` idle boxes use `border` on `bg-card`; in `panel-APP-118.light-390.png` the Item and Result boxes nearly vanish. Use `border-strong` for idle boxes.
- Buttons always wrap: `SessionFlowRow.tsx:92` diagram `basis-80` (320px) leaves no room in a 480px panel, so the controls drop to a right-aligned second line (APP-118, APP-115 at 1440).
- Tight vertical padding: `SessionFlowRow.tsx:91` `py space-xs` (4) next to the header's `py space-sm` (8). One row padding.
- Hand-mixed accent tint: `SessionSwitcher.tsx:56` builds accent 16% with `color-mix` four times; the `accent-soft` token is that value. Use the token.
- Cryptic lineage text: `SessionSwitcher.tsx:67-71` "· from 1" after the segments. The same fact is already in the segment title (`:40-42`). Remove the inline text.
- Lost segment is only red: `SessionSwitcher.tsx:58` lost session "1" is red text with no other mark. Acceptable, the tooltip names it.
- Run Claude on a working session: `DetailPanelContainer.tsx:405-410` shows Run Claude whenever the terminal is ready. It relaunches Claude (`detail-api.ts:22`), so while the agent is Working (APP-118) it decides nothing.
- Equal weight next actions: Start another session and Run Claude are both `outline sm` (`StartAnotherSessionButton.tsx:30-31`, `RunClaudeButton.tsx:16-17`). Nothing tells which is the usual next step.
- Run Claude keeps its label at 390 while every sibling goes icon only: `RunClaudeButton.tsx:24` has no `narrowPanel` rule; `StartAnotherSessionButton.tsx:38` hides its label. On 390 shots "+" sits beside "Run Claude".
- Run Claude can grow in height: `RunClaudeButton.tsx:18` `h-auto min-h-8 whitespace-normal`, the only button in the row allowed to wrap text.
- Start error has no action: APP-133 flow row shows "Agent Failed" with no control, while the board card for the same ticket offers Retry. Inconsistent between surfaces.
- Looping token: `SessionFlowRow.tsx:77-88` loops a dot on the edge while Working. It is live, so it passes the unslop motion rule; reduced motion is honoured (`FlowStage.tsx:120`).

#### Remove, merge or move
- Merge: the four-box diagram into one state line (stage plus state, for example "Terminal · Working") or a single segmented strip one row tall. Four boxes for one word is the largest fixed cost above the terminal.
- Move: Run Claude behind a state check, shown when Claude is not running (Released, idle), or into a menu. While Working it decides nothing.
- Remove: "· from N" text. The segment tooltip already says "built from Session N".

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Session segment | 24px square in a h-7 group | ToggleGroupItem, accent tint when active | none | ordinal number, text-sm semibold | first in controls | hand-mixed accent tint instead of `accent-soft` |
| Start another session | sm | outline | Plus (size-3) | "Start another session", "Starting…" | after switcher | icon only at 390 |
| Run Claude | sm, h-auto min-h-8 | outline | Play (size-3) | "Run Claude" | last | keeps label at 390; can wrap; shown while Working |

### Terminal region frame

Files: `src/web/modules/detail/components/TerminalRegion.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-118-details.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-118.light-1440.png`, `panel-APP-118-details.light-1440.png`, `panel-APP-119.light-1440.png`, the same ids in dark 390 and light 390

Verdict: good. The frame is a plain hairline box that gives the terminal the space; the issues are inset and the light theme seam.

#### Signs
- Inset differs from the body: `TerminalRegion.tsx:15` `mx space-xl` (24) while the reference column above it in Details mode starts at 16 (`panel-APP-118-details.dark-1440.png`, terminal left edge x=985, PR row x=977). One inset.
- Light theme seam: `TerminalRegion.tsx:16` frame is `bg-background` with `border`, but the terminal paints near-black, so in light the frame reads as a black slab and the 1px border disappears (`panel-APP-118.light-1440.png`). Option: a light ttyd theme, or a frame on `surface-inset`; terminal content is out of scope.
- Error copy restates the title: `TerminalRegion.tsx:19-27` "Terminal disconnected" then "The terminal process stopped. Reconnect to reopen it." Shorter body: "Reconnect to reopen it".
- Loading copy: `TerminalRegion.tsx:52-54` "Connecting to terminal…" is fine.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Reconnect | sm | outline | RotateCw (size-3) | "Reconnect" | under the error, self-start | same icon as Restart, Retry, Retry cleanup; not captured |

### Reference column overall

Files: `src/web/modules/detail/components/PanelFrame.tsx` (PanelReference), `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/styles/tokens.css` (`.reading-surface`, `panel-section-gap`)
Captures: every panel shot without a live terminal (APP-115, APP-116, APP-110, APP-104, APP-099, APP-131, APP-132, APP-133, APP-140, APP-121, GROUP-1, GROUP-21-orc, GROUP-22-orc, LOCAL-7, REVIEW-77) plus `panel-APP-118-details`, in all four theme and width sets

Verdict: dense. The column always prints three empty states (No description, No blockers, No activity) and separates sections three different ways, so a sparse ticket still fills half the panel with scaffolding.

#### Signs
- Three separator styles: Activity has a top rule (`CardTimeline.tsx:44`), the start error has a top rule (`ReferenceBlocks.tsx:86`), LinearSection is a bordered box (`LinearSection.tsx:103`), and every other section uses only the 16px gap (`PanelFrame.tsx:157`). One rule: gap only, or a rule before each section.
- Section heading roles vary: Members, Pull Requests, Blocked by, Orchestrator, Activity are `text-sm font-medium muted`; Comments is `font-semibold text-foreground` with a chevron (`GroupCollapsible.tsx:30`); the Status notice title is `font-semibold` (`PanelNotice.tsx:37`, alert `muted` variant). One heading style.
- Heading casing: "Pull Requests (1)" title case (`PrList.tsx:91`) next to "Blocked by" sentence case (`BlockedByField.tsx:43`). Sentence case.
- Empty states differ: "No description." and "No activity for this card yet." are italic with a period (`ReferenceBlocks.tsx:51-53`, `CardTimeline.tsx:74-76`); "No blockers" is upright with no period (`BlockedByField.tsx:46`). Upright, no period, one tone.
- Left edge mismatch: the column inset is 16 (`.reading-surface`, `tokens.css:322-325`), header, flow row, terminal and notes are 24. Visible on every 1440 shot as x=977 vs x=985.
- Dead band above the lost block: the column is `flex-auto` (`PanelFrame.tsx:159`) and the lost section is pinned below, so APP-116, GROUP-21 and GROUP-22 at 1440 show a 150 to 350px empty band between Activity and "Session lost".
- Labels hug content: label to first row gap is `space-xs` (4) in every field (`ReferenceBlocks.tsx:26`, `PrList.tsx:89`, `BlockedByField.tsx:41`), section to section is 16. The ratio is right; keep.

#### Remove, merge or move
- Remove: the "No description." line when there is no description. Its absence carries no decision.
- Move: empty Activity behind its toggle, collapsed by default when there are no rows (see CardTimeline).
- Merge: an empty "Blocked by" into one line with its add button (see BlockedByField).

### ReferenceBlocks (description, members, notices)

Files: `src/web/modules/detail/components/ReferenceBlocks.tsx`, `src/web/components/MemberRow.tsx`, `src/web/components/badges/SourceBadge.tsx`
Captures: `panel-GROUP-1.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, `panel-LOCAL-7.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. Each member row carries a source tile identical on every row, and empty groups still print a heading.

#### Signs
- Repeated source tile: `MemberRow.tsx:33` SourceBadge on every member row; all three GROUP-1 members show the same Linear tile, all three GROUP-21 members the same local tile. It decides nothing inside one group.
- Member link wraps alone at 390: `MemberRow.tsx:34-47` external link drops to its own line under APP-123 (`panel-GROUP-1.dark-390.png`). Keep the link on the row (`shrink-0` title truncation already exists).
- Empty heading: `ReferenceBlocks.tsx:27-29` prints "Members (0)" with no rows (GROUP-22). Hide the heading at zero, or print "No members".
- Italic empty description: `ReferenceBlocks.tsx:51` `italic` with "No description." Upright muted, no period, or remove (see Reference column).
- Error padding: `PanelNotice.tsx:52` mono block `px space-lg py space-xl`, more vertical than horizontal, so the one-line stderr in APP-133 floats in a tall box. Use `p space-md` or `p space-lg`.
- Error title copy: `ReferenceBlocks.tsx:88` "Provisioning error: worktree" exposes a step id. Fine for this user; keep.
- Status notice duplicates the review header on REVIEW-77: body "Status: Review verdict: request changes..." repeats the header verdict (`ReviewPrBlock.tsx:16-20`). See ReviewPrBlock.

#### Remove, merge or move
- Remove: SourceBadge from MemberRow in the panel, or show it only when members mix sources. It is identical on every row.
- Remove: "Members (0)" heading when the group is empty.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open member in Linear | icon-md (28px) | ghost | ExternalLink (size-3) | aria "Open APP-121 in Linear" | row end | hover no-op (`MemberRow.tsx:38`); wraps at 390 |
| Retry cleanup | sm | outline | RotateCw (size-3) | "Retry cleanup" | under the Cleanup notice | same icon as Restart, Reconnect; not captured |

### PrList

Files: `src/web/modules/detail/components/PrList.tsx`, `src/web/components/badges/pr-style.ts`
Captures: `panel-APP-118-details.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: good. One row per PR with state, number and title is the right density; the signs are small.

#### Signs
- Colour-only CI signal: `PrList.tsx:39-41` a 5px dot (`size-[5px]`, off the 4px grid) is the only mark for checks passing or failing (APP-115 green, APP-110 red). Add a text or icon state, or a title, and use `size-1.5`.
- Diagnostic copy: `PrList.tsx:85` joins with ", Last checked" so the line reads "Could not check: not authenticated for this repo, Last checked 5m ago". Lowercase "last", or a middot.
- Diagnostic truncates at 390: `PrList.tsx:108` `truncate` cuts "Last checke..." (`panel-APP-118-details.dark-390.png`). Allow wrap.
- Count on a single item: `PrList.tsx:91` "Pull Requests (1)". The count only earns its place at 2 or more.
- Hover no-op: `PrList.tsx:45` `text-muted-foreground hover:text-muted-foreground`.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open PR in GitHub | icon-md (28px) | ghost | ExternalLink (size-3) | aria "Open PR #412 in GitHub" | row end | hover no-op; icon size-3 in a 28px box while header icons are size-4 |

### ReviewPrBlock

Files: `src/web/modules/detail/components/ReviewPrBlock.tsx`, `src/web/modules/detail/domain/review-header.ts`
Captures: `panel-REVIEW-77.dark-1440.png`, `panel-REVIEW-77.light-1440.png`, `panel-REVIEW-77.dark-390.png`, `panel-REVIEW-77.light-390.png`

Verdict: dense. The verdict prints in the header and again as the body Status notice, word for word.

#### Signs
- Verdict twice: header "request changes, the batch size is not bounded" (`ReviewPrBlock.tsx:16-20`) and body "Status: Review verdict: request changes, the batch size is not bounded" (`ReferenceBlocks.tsx:56-58`). Show it once.
- Underlined link in chrome: `ReviewPrBlock.tsx:8` "PR #405" is an underlined semibold link, the only underlined text in the panel header. Option: underline on hover only.
- Checks badge not captured: `ReviewPrBlock.tsx:11-15` badge with "Checks passing" etc. Fine in code.

#### Remove, merge or move
- Remove: the verdict from either the header or the Status notice. It decides nothing the second time.

### BlockedByField

Files: `src/web/modules/detail/components/BlockedByField.tsx`, `src/web/modules/detail/containers/BlockedByFieldContainer.tsx`
Captures: `panel-APP-132.dark-1440.png` (one blocker), and the empty field on APP-115, APP-116, APP-110, APP-104, APP-099, APP-118-details, APP-131, APP-133, APP-140, LOCAL-7, REVIEW-77, in all four theme and width sets

Verdict: dense. An empty field takes three rows (label, "No blockers", Add blocker) on nearly every ticket, about 75px for no information.

#### Signs
- Empty field costs three rows: `BlockedByField.tsx:42-47` plus `:83-91`. Put label and add button on one line and drop "No blockers".
- Remove button colour: `BlockedByField.tsx:70-78` X is `ghost` with no muted class, so it renders in foreground colour (`panel-APP-132.dark-1440.png`, bright X at the row end) while every other row icon button is muted. Use the muted text role.
- Icon size: `BlockedByField.tsx:77` X `size-3.5`, the add icon `size-3`. One size.
- Popover is fine: `BlockedByField.tsx:93-120` command list with mono identifier.

#### Remove, merge or move
- Merge: "Blocked by" label, empty state and Add blocker into one row ("Blocked by" left, "+ Add" right). "No blockers" decides nothing that the missing rows do not already say.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Add blocker | sm | outline | Plus (size-3) | "Add blocker" | own row under the list | a full row for an add control |
| Remove blocker | icon-md (28px) | ghost | X (size-3.5) | aria "Remove blocker APP-131" | row end | foreground colour, other row icons muted |

### OrchestratorField

Files: `src/web/modules/detail/components/OrchestratorField.tsx`, `src/web/modules/detail/containers/OrchestratorFieldContainer.tsx`
Captures: none show the field (it renders only for an assignable card on a board with orchestrator records, `OrchestratorFieldContainer.tsx:34`)

Verdict: good. One label and one select, same heading style as the other fields.

#### Signs
- Label then control on two rows: `OrchestratorField.tsx:26-35`. Could share one row like the BlockedByField merge, for rhythm.
- Placeholder "No orchestrator" (`:37`) is plain and short. Keep.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Assign to orchestrator (select) | SelectTrigger sm | surface | chevron from the primitive | current owner or "No orchestrator" | under the label | none found in code |

### LinearSection (comments)

Files: `src/web/modules/detail/components/LinearSection.tsx`, `src/web/components/GroupCollapsible.tsx`, `src/web/modules/detail/containers/LinearSectionContainer.tsx`
Captures: `panel-APP-131.dark-1440.png` (two comments), and the composer on APP-115, APP-116, APP-110, APP-104, APP-099, APP-121, APP-132, APP-133, APP-140, in all four theme and width sets

Verdict: dense. A headless bordered box with two buttons and a composer sits on every Linear ticket; the comments it belongs to render outside the box with a different disclosure style.

#### Signs
- No heading: `LinearSection.tsx:103` the box has no label, unlike every other section. Add "Linear" or "Comments" as the box heading, matching the field label style.
- Comments outside their box: `LinearSection.tsx:179-202` the list renders below the bordered composer box (`panel-APP-131.dark-1440.png`). Put list and composer in one group.
- Two disclosure patterns: Comments chevron left with a count badge right (`GroupCollapsible.tsx:28-41`); Activity label left with a chevron button right (`CardTimeline.tsx:45-68`). One pattern.
- Wordy placeholders: `LinearSection.tsx:163` "Add a comment (markdown)..." and `:118` "Move to... (now: In Progress)". Shorter: "Comment", and show the current state as the trigger value.
- Three dots instead of an ellipsis: `LinearSection.tsx:118` and `:163` use "..."; the rest of the panel uses "…".
- Send icon size: `LinearSection.tsx:174` Send `size-3.5` while the box buttons use `size-3`. One size.
- Hover no-op: `LinearSection.tsx:169`.
- Count badge on two comments: `GroupCollapsible.tsx:40` a bordered Badge "2" at the far right edge, far from its label (`panel-APP-131.dark-1440.png`). Put the count next to the label as muted text.
- Comment author row: `LinearSection.tsx:190-196` author semibold plus muted age. Fine.
- Errors use PanelAlert with icon (`:154-155`, `:177`); consistent.

#### Remove, merge or move
- Move: "Open in Linear" onto the header identifier (make APP-131 the link), freeing the box for the comment job. Same action, one click.
- Merge: composer and comment list into one section with one heading.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Move to a Linear state (select) | SelectTrigger sm | surface | primitive chevron | "Move to... (now: X)" | first in the box row | three dots; not captured (no workflow in sandbox) |
| Assign to me | sm | outline | UserPlus (size-3) | "Assign to me" | box row | none |
| Open in Linear | sm | outline (anchor) | ExternalLink (size-3) | "Open in Linear" | after Assign | navigation inside a composer box |
| Send comment | icon-md (28px) | ghost | Send (size-3.5) | aria "Send comment" | right of the textarea | icon 3.5 vs 3 in the same box; hover no-op |
| Comments toggle | ghost, h-auto, full width | ghost | ChevronRight rotating (size-3.5) | "Comments" plus count Badge | above the list | chevron left here, right on Activity |

### CardTimeline

Files: `src/web/modules/detail/components/CardTimeline.tsx`, `src/web/modules/detail/containers/CardTimelineContainer.tsx`
Captures: every non-live panel shot, all showing "No activity for this card yet." (APP-116, APP-110, APP-104, APP-099, APP-131, APP-132, APP-133, APP-140, APP-121, GROUP-1, GROUP-21-orc, GROUP-22-orc, LOCAL-7, REVIEW-77), in all four theme and width sets

Verdict: dense. An empty timeline still costs a top rule, a label, a toggle and an italic sentence on every ticket.

#### Signs
- Empty and expanded by default: `CardTimeline.tsx:30` `useState(true)` and `:71-77` the empty sentence. Collapse, or print only the label with "None" when there are no rows.
- Chevron direction inverted against Comments: `CardTimeline.tsx:58-66` expanded points down, collapsed rotates 180 to point up; Comments uses right for collapsed and down for open (`GroupCollapsible.tsx:30`). One convention.
- Only the chevron toggles: `CardTimeline.tsx:46-48` the "Activity" label is a plain span, the hit target is the 28px button at the far right. Make the header row the trigger, like Comments.
- Italic empty state: `CardTimeline.tsx:75` `italic` plus a full sentence with a period. Upright muted, short.
- Chevron size: `CardTimeline.tsx:61` `size-3` in a 28px box; Comments chevron is `size-3.5`.
- Hover no-op: `CardTimeline.tsx:52`.
- Rotation uses the panel close timing for both directions (`:61-64`). Fine, small.

#### Remove, merge or move
- Move: the empty timeline behind its toggle (collapsed when there are no rows), or drop the rule and sentence and show "Activity · none".

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Toggle activity | icon-md (28px) | ghost | ChevronDown (size-3) | aria "Toggle activity" | right end of the label row | opposite direction and position to the Comments toggle |

### SessionLostSection and ResumeTargetLine

Files: `src/web/modules/detail/components/SessionLostSection.tsx`, `src/web/modules/detail/components/ResumeTargetLine.tsx`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`
Captures: `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. The resume target prints twice, the helper is three sentences, and the one primary action sits at the panel bottom while a competing secondary sits at the top.

#### Signs
- Resume line twice: header (`DetailPanelContainer.tsx:526` into `PanelHeader.tsx:129`) and section (`SessionLostSection.tsx:59`, from `DetailPanelContainer.tsx:605`). Show it once, next to Resume.
- Long helper: `SessionLostSection.tsx:29-31` "The tmux session ended (likely after a reboot). Resume continues the same Claude conversation in the same worktree. No kickoff prompt is re-sent." Shorter: "Resume reopens the same conversation in the same worktree".
- Hedge in copy: "(likely after a reboot)" guesses a cause. Remove.
- Primary far from its context: Resume is at the panel bottom (y about 860 at 1440) while Start another session sits in the flow row at the top (y about 180). On a lost card the two next actions are 680px apart. Put Resume in the flow row controls.
- Inset differs: `SessionLostSection.tsx:46` `mx space-lg` (16) against the flow row and header 24.
- Alert without icon: `SessionLostSection.tsx:51-57` watchdog and failure alerts drop the icon that the title alert (`:47`) has.
- Restart hidden until failure: `SessionLostSection.tsx:72` Restart shows only after a failed resume, which is a fair progressive choice; keep.
- Resume line style: `ResumeTargetLine.tsx:9` `text-xs` muted at 11px, smaller than the helper above it (12px), so the target reads as a footnote. Fine if shown once beside the button.

#### Remove, merge or move
- Remove: the header copy of the resume line.
- Move: Resume (and Restart) into the flow row controls of a lost card; keep the explanatory line beside it.
- Remove: "(likely after a reboot)".

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Resume | sm | default (filled) | Play (size-3) | "Resume", "Resuming…" | section bottom, panel bottom | same label and icon as header Resume (unpause) |
| Restart | sm | outline | RotateCw (size-3) | "Restart" | after Resume on failure, alone when no workspace | account-row Restart is secondary with no icon |

### PanelNotice and the paused, frozen and live-failure notes

Files: `src/web/modules/detail/components/PanelNotice.tsx`, `src/web/modules/detail/domain/pause-copy.ts`, `src/web/modules/detail/domain/live-resume-failure.ts`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/modules/detail/components/PanelFrame.tsx` (PanelLoadError)
Captures: notices on `panel-APP-133.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in the other three sets; paused, frozen and live-failure notes are not captured

Verdict: good. The notices are flat, unboxed and use the destructive text role only for real failures; the signs are naming and inset.

#### Signs
- One label for three meanings: paused (`DetailPanelContainer.tsx:566`), frozen (`:577`) and the agent status reason (`ReferenceBlocks.tsx:57`) all title themselves "Status". Name them "Paused", "Frozen", "Status".
- Inset differs: notes wrap in `mx space-xl` (24) (`DetailPanelContainer.tsx:564`, `:575`, `:586`) while the same PanelMutedNotice inside the reference column starts at 16.
- Icon used inconsistently: live failure `PanelAlert` without icon (`DetailPanelContainer.tsx:588`); load error, start error, linear errors with icon (`PanelFrame.tsx:118`, `ReferenceBlocks.tsx:87`, `LinearSection.tsx:101`). One rule: icon on every alert.
- Arbitrary grid: `PanelNotice.tsx:14` `has-[>svg]:grid-cols-[spacing(3)_1fr]` plus a `size-3` icon override. Fine within `components/` but a candidate for an `alert` cva variant.
- Frozen copy is long: `pause-copy.ts` frozenNote "Frozen after an idle compaction since 3:04 PM. Dispatch relaunches Claude with resume 15 minutes after that." Shorter: "Frozen since 3:04 PM. Relaunches at 3:19 PM".
- Load error copy: `PanelFrame.tsx:119-127` title has no period, body has periods; fine.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Retry (load error) | sm | outline | RotateCw (size-3) | "Retry" | under the error body | same icon as Restart, Reconnect, Retry cleanup; not captured |

### Narrow 390 px takeover layout

Files: `src/web/components/ui/side-panel.tsx`, `src/web/modules/detail/components/PanelHeader.tsx`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/styles/tokens.css` (`panel-width` swaps)
Captures: all 18 `panel-*.dark-390.png` and all 18 `panel-*.light-390.png`

Verdict: too dense. The header wraps to three rows (about 165px on lost cards) and most labelled actions collapse to bare icons whose meaning depends on the label they lost.

#### Signs
- Header eats the screen: APP-115, APP-116, APP-104 at 390 spend rows on title, "Account Default" right-aligned alone, the resume line with Ask and Reset, then the back arrow alone (APP-104 adds Clean up). Same root cause as the 1440 wrap (`PanelHeader.tsx:127`).
- Back arrow on the right: `PanelHeader.tsx:320-331` takeover close becomes ArrowLeft at 44px but stays the last wrap child, so it lands right-aligned on row 1, 2 or 3. A back control belongs at the top left, fixed.
- Ambiguous icon-only buttons: `PanelHeader.tsx:100-101` `narrowName` strips labels at 520px and below (`DetailPanelContainer.tsx:242-244`). Details becomes a lone ">" chevron that reads as "next", Move to Inbox a bare down arrow, Unwind a bare undo arrow, Reset a bare rotate arrow next to Ask (APP-118, GROUP-1, APP-121, APP-131 at 390). Keep short labels or move them into one overflow menu.
- Destructive as a bare icon: Reset (deletes session, workspace and branch) and Clean up now (trash) are unlabelled squares at 390 (APP-104, APP-115). These need their words most.
- Three square sizes in one row: ghost Ask 28px (`icon-md`), outline icon-only buttons 32px (`sm` with no label), back 44px (`size-11`), visible in `panel-GROUP-1.dark-390.png`. One touch size.
- Run Claude keeps its label beside an icon-only "+" (`RunClaudeButton.tsx:24` vs `StartAnotherSessionButton.tsx:38`).
- Header inset still 24 left while the body is 16 (`PanelHeader.tsx:107`), on a 390 screen that is 8px of misalignment on every row.
- Lost section pins over the reference column: the reference column scrolls under a fixed lost block, so the Linear box is cut mid-row (`panel-APP-115.dark-390.png`, Assign to me row clipped). Fine as scroll, but the clip lands on a control.
- Sheet geometry is clean: `side-panel.tsx:162-163` full-width sheet with no resize handle (`:79`), no expand toggle (`PanelHeader.tsx:184`). Keep.
- Title truncates to two words: "Log the delivery atte...", "Show the f...", "Retry a fla..." (390 shots). A sheet has the full width; the title can wrap to two lines.

#### Remove, merge or move
- Move: every header action except the primary and back into one overflow menu at 390, with labels inside the menu.
- Move: back arrow to the fixed top left of the sheet.
- Move: account and resume line out of the header (same as 1440).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Details | sm, icon only (32px) | outline | ChevronRight (size-3.5) | aria "Details" | row 2 | lone chevron reads as navigation |
| Ask | icon-md (28px) | ghost | MessageCircleQuestion (size-4) | aria | row 1 or 2 | 28px next to 32px and 44px squares |
| Promote to To Do | sm, icon only | default (filled) | ArrowUp (size-3) | aria | row 1 or 2 | filled square with a 12px arrow |
| Move to Inbox | sm, icon only | outline | ArrowDown (size-3) | aria | row 1 or 2 | bare arrow |
| Sync Linear | sm, icon only | outline | Upload (size-3) | aria | row 2 | upload glyph for sync |
| Unwind | sm, icon only | outline | Undo2 (size-3) | aria "Unwind" | row 2 | bare undo arrow |
| Reset | sm, icon only | outline | RotateCcw (size-3) | aria "Reset" | row 2 | destructive with no word |
| Clean up now | sm, icon only | outline | Trash2 (size-3) | aria | row 3 | destructive with no word |
| Start another session | sm, icon only | outline | Plus (size-3) | aria | flow row | next to a labelled Run Claude |
| Run Claude | sm | outline | Play (size-3) | "Run Claude" | flow row | keeps its label |
| Back to board | size-11 (44px) | ghost | ArrowLeft (size-4) | aria "Back to board" | last wrap child, right side | not top left; row moves by state |

#### Cross-cutting
- Hover no-op class `text-muted-foreground hover:text-muted-foreground` repeats in `PanelHeader.tsx:67`, `PrList.tsx:45`, `MemberRow.tsx:38`, `LinearSection.tsx:169`, `CardTimeline.tsx:52`. One `ghost` icon variant with `hover:text-foreground`.
- Two left insets: header, flow row, terminal and status notes at 24; reference column and lost section at 16 (x=985 vs x=977 on every 1440 shot, x=24 vs x=16 at 390). One inset for the whole panel.
- Rotate icons on five different actions: RotateCcw for Reset, RotateCw for Restart, Retry, Retry cleanup and Reconnect. Reset needs its own glyph.
- Icon sizes mix inside one row: labelled buttons `size-3`, Details and Send and blocker X `size-3.5`, Ask, fullscreen and close `size-4`, brand marks 16px. Option, not a contract change: one size per button size (12px in `sm`, 16px in `icon-md`).
- Same label, different look: "Restart" (secondary vs outline), "Resume" (outline unpause vs filled reattach), "Unwind" vs "Unwind group".
- Three empty-state styles: italic with period, upright without period, and a heading with "(0)".
- Two disclosure patterns: chevron left plus count (Comments), chevron right as a separate button (Activity), and a third, Details, as a labelled outline button with a right chevron.
- Primary placement drifts: Promote in the middle of the header row, Resume at the panel bottom, Clean up as outline. The filled primary should sit in one place, at the end of the action row.
- Status shown twice: flow row state vs Session lost block can disagree (GROUP-21, GROUP-22); resume line in header and lost block; review verdict in header and Status notice.
- Hand-mixed tints where a token exists: accent 16% in `SessionSwitcher.tsx:56` is `accent-soft`.

## Part B: Board card, group card, columns

Audit method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, with the overrides of the shared brief.

Evidence note: at the time of this audit only the dark 1440 capture exists for `route-board-local`, `route-board-orc` and `state-card-hover`, and the dark 390 capture exists for `route-board-local` and `route-board-local-inbox`. No light capture exists for any shot in this area. Colour findings for the light theme come from code only.

Token names below drop their leading dashes (written `space-xs`, `accent`, `tracking-label`) so this file holds no double hyphen.

### Ticket card

Files: `src/web/modules/board/components/CardView.tsx`, `src/web/modules/board/components/dnd/DraggableCard.tsx`, `src/web/components/ui/card.tsx`, `src/web/components/badges/LinearStateChip.tsx`, `src/web/components/badges/PrBadge.tsx`, `src/web/components/badges/SourceBadge.tsx`, `src/web/components/badges/TeamCycleText.tsx`, `src/web/components/badges/priority-dot.ts`
Captures: `route-board-local.dark-1440.png`, `route-board-local.dark-390.png`, `state-card-hover.dark-1440.png`

Verdict: too dense. The header row carries up to six marks in a 170 px content width, wraps on 5 of 10 cards at 1440, and two of its marks repeat what the column or every other card already says.

#### Signs
- Header row wraps: `CardView.tsx:234` right cluster is `flex-wrap`. On APP-118, APP-115, APP-110 the PR chip drops to a second line and the identifier floats to the vertical middle (`CardView.tsx:221` `items-center`). Fewer marks; align the identifier to the top.
- Identifier overlapped: APP-132 at 1440, the "Blocked by APP-131" chip draws over the end of "APP-132". Cause: the left group is `min-w-0` (`CardView.tsx:222`) while the identifier is `whitespace-nowrap` with no truncate (`CardView.tsx:230`), so it overflows under the right cluster. Make the left group `shrink-0`.
- Every element highlighted: one header holds a priority dot (red, orange or yellow), an indigo Linear tile, a state chip in Linear's colour, a green or grey PR chip and an orange Blocked chip. Three to five hues per card, 10 cards. Keep colour for the marks that carry a decision (priority, Blocked, CI failing, Lost).
- Two dots with two meanings in one row: priority dot (`CardView.tsx:223-229`) and the dot that the `state` tone draws inside the Linear chip (`badge.tsx:33-34`). Drop the chip's dot or the chip.
- Linear state chip repeats the column: "Todo" on all 3 To Do tickets, "In Progress" on both In Progress cards, "In Review" on APP-110 (`CardView.tsx:236`). Show it only when the Linear state disagrees with the column.
- Team and cycle identical on every card: "APP · Cycle 14" on all 9 Linear cards (`CardView.tsx:296`, `TeamCycleText.tsx`). The team key also repeats the identifier prefix "APP-". Remove from the card.
- Meta line truncates the age: APP-118, APP-119, APP-115 show "1h a…" and "Cyc…". Both the age (`CardView.tsx:293`) and the team text (`TeamCycleText.tsx:12`) are `min-w-0 truncate`, so the age loses. Make the age `shrink-0`; removing team and cycle fixes it too.
- Mixed separators on the meta line: "Live · 2 · 1h ago APP · Cycle 14". A dot after the session chip (`CardView.tsx:290-292`), none between age and team, one inside the team label (`linear-state.ts:41-45`). One separator rule.
- Separator size drift: the "·" span is `text-sm` (12 px) next to `text-xs` (11 px) age text, `CardView.tsx:291`. Same size as its neighbours.
- Session count said as "· 2" inside the chip: "Live · 2" (`CardView.tsx:136-137`) reads like a separator, not a count. "Live 2" or "2 live".
- Status line truncated to one line: APP-119 in Needs Input shows "Should the cap be 3 or 5 ret…" (`CardView.tsx:75-76`, `405-406`, `MUTED_LINE_CLASS` is `truncate`). In Needs Input this line is the question the user must answer. `line-clamp-2`.
- Failing checks read as a green chip: APP-110 "#401" is a green open-PR chip with a 5 px red dot (`PrBadge.tsx:35-38`, `pr-style.ts:43-48`). In In Review, "checks failing" is the decision. Let the chip take the danger tone when `ci` is `fail`.
- Arbitrary size: CI dot `size-[5px]`, `PrBadge.tsx:37`. A step from the scale (`size-1.5`, as the priority dot).
- Chip text sizes drift in one row: `PrBadge` and `PrOverflowChip` force `text-sm` (`PrBadge.tsx:19`, `PrOverflowChip.tsx:10`), the state and Blocked chips keep the badge base `text-xs`. One size.
- Hover by opacity: `hover:opacity-85` on the PR chip, `PrBadge.tsx:19`. A surface step like other controls.
- Weight: identifier, title, every chip, notice titles, "Syncing to Linear…", the provisioning step are all 600 (`CardView.tsx:230`, `279`, `306`, `354`, `badge.tsx:7`). With everything semibold the title does not lead. OPTION (contract owns weight): title 600, identifier and chips 500.
- Unseen dot collides with the header: `absolute top-(space-xs) right-(space-xs)` (`CardView.tsx:214-219`) sits on the same corner as the right chip cluster. Code read only, not seen in captures. Give it its own slot in the header.
- Multi-select check covers the priority dot: `absolute top-(space-xs) left-(space-xs)` 14 px circle (`CardView.tsx:201-212`) lands on the priority dot at the 8 px inset. Code read only.
- Dead primitive class: `card.tsx:10` `shadow-sm`, but `globals.css` sets `shadow-*: initial` and defines no `shadow-sm`. Also `gap-6 py-6` that every consumer overrides. Remove from the base.
- Badge used as a dot: the priority dot is a `Badge` with `size-1.5 rounded-full border-0 bg-(badge-state) p-0` (`CardView.tsx:224-228`), copied in `InboxRow.tsx:132-135`. A `dot` variant in `badge.tsx` (CLAUDE.md rule 12).
- Icon reuse with three meanings: `RotateCw` is the Provisioning chip, the Retry button and the Restart button (`CardView.tsx:145`, `334`, `396`). A static rotate arrow for "provisioning" reads as "retry". Spinner for provisioning.

#### Remove, merge or move
- Remove: Linear state chip when it matches the column (To Do with Todo, In Progress with In Progress, In Review with In Review). It fails "where is this ticket in its flow", the column already answers. Keep it when it disagrees (APP-119 and APP-115 show "In Progress" in Needs Input and Agent Done, which does tell the user Linear lags).
- Remove: team and cycle text from the card. Identical on every card of the board, so it decides nothing; the team key repeats the identifier prefix. Keep it in the panel header.
- Move: the Linear source tile behind the panel when it is the board's only source. On the Local board 9 of 10 ticket cards show the same indigo tile, so it fails "where did this come from". Keep it on cards whose source differs (review, local, Slack).
- Merge: the PR chip's CI dot into the chip tone, so one mark says "open, checks failing".

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| PR chip | Badge, `h-auto` (about 18 px) | Badge `asChild` button, class from `pr-style.ts` | GitPullRequest family (12 px) | `#412` | Header row, right cluster | A button that looks like a passive chip; hover is opacity; `text-sm` vs `text-xs` siblings |
| Whole card | n/a | `Card` | none | aria-label only when multi-selectable | Card | The click target that opens the panel, so the Details link below repeats it |

### Card with start error

Files: `src/web/modules/board/components/CardView.tsx:71-95`, `CardView.tsx:309-352`, `src/shared/card-attention.ts:40-58`
Captures: `route-board-local.dark-1440.png` (APP-133), `route-board-local.dark-390.png`

Verdict: too dense. APP-133 runs nine text lines at 1440, the tallest card on the board, and says "branch checked out elsewhere" three times.

#### Signs
- Same fact three times: heading "Start failed: branch checked out elsewhere", detail "Branch APP-133 is attached to another worktree.", then three lines of mono stderr "fatal: 'APP-133' is already checked out at…" (`CardView.tsx:311`, `313-316`, `318-322`). Keep the heading.
- Raw stderr on a scan surface: `line-clamp-3 font-mono` (`CardView.tsx:319`). The path is cut mid word ("'/Users/ana/work/app-APP…"), so the three lines do not even give the full path. Move to the panel.
- Trailing period on a one-line detail: "…another worktree." (`card-attention.ts:51`). No period.
- Details link underlines on whole-card hover: `hover ? "underline" : "hover:no-underline"` (`CardView.tsx:341`). The link changes when the pointer is anywhere on the card. Underline on its own hover only.
- Details repeats the card click: `onSelect(card.id)` (`CardView.tsx:346`) is the same handler as the card body (`DraggableCard.tsx:145`). See Remove.
- Attention signalled three ways: accent border plus accent ring shadow (`card.tsx:24`, `50-52`), red heading, red warning glyph. The accent is the contract's "needs-attention card border", so the red text is the extra.

#### Remove, merge or move
- Move: the detail line and the stderr block behind Details (the panel). They fail "what do I do now"; Retry and the heading already answer it.
- Remove: the Details link, or keep it only at 390 where the card body also scrolls the carousel. It serves no decision the card click does not already serve.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Retry | `sm` (32 px) | `outline` | RotateCw (12 px, `size-3`) | Retry | Bottom left of the error block | Same recovery job as Resume but outline, while Resume is filled accent; `size-3` overrides the button's 16 px icon default |
| Details | `h-auto p-0` | `link` | none | Details | Right of Retry | Muted text link, underline tied to card hover; duplicates the card click |

### Lost session card with Resume

Files: `src/web/modules/board/components/CardView.tsx:142-160`, `CardView.tsx:357-400`, `src/web/modules/board/domain/session-recovery.ts`, `src/web/components/ui/hooks/use-resume-feedback`
Captures: `route-board-local.dark-1440.png` (APP-116, APP-115)

Verdict: dense. "Lost" is said twice with the same glyph in three lines, and the card stacks accent border, red chip, red notice and an accent button.

#### Signs
- Lost twice: the danger chip "Lost" (`CardView.tsx:150-153`) and the notice "Session lost" (`CardView.tsx:359`), both with `TriangleAlert`. One of them.
- Two session vocabularies: the card says "Live" with `Activity` and "Lost" with `TriangleAlert` (`CardView.tsx:156-158`, `150-152`); the panel's `SessionStateBadge` says "Working" with `Play` and "Lost" with `Unplug` (`SessionStateBadge.tsx:24`, `35`). Same session, two glyph sets.
- `Play` means two things: the Resume button (`CardView.tsx:381`) and the "working" state glyph (`SessionStateBadge.tsx:24`).
- Accent spent on two cards at once: APP-116 and APP-115 each have an accent border and an accent Resume fill, APP-133 an accent border. Five accent elements on one board view, so the accent stops marking one thing. OPTION (contract owns the accent list): Resume as `outline` like Retry, the border keeps the accent.
- Watchdog copy is a two-sentence notice in red: "Still resuming… the board may be catching up. Try Resume again." (`CardView.tsx:363-368`). It is a wait state, not an error. Muted variant.
- Lost card in Agent Done: APP-115 shows Lost, a PR chip with checks passing, and an "In Progress" Linear chip. Correct by `session-recovery.ts`, noted only because it is the densest card in its column.

#### Remove, merge or move
- Merge: the "Lost" chip into the "Session lost" notice. The chip fails "is this session alive", the notice right below answers it; drop the chip whenever the notice shows (it shows under the same `showRecovery` condition).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Resume | `sm` (32 px) | `default` (accent fill) | Play (12 px) | Resume, "Resuming…" while busy | Under the notice, `self-start` | Filled while Retry and Restart, the same class of action, are outline |
| Restart | `sm` (32 px) | `outline` | RotateCw (12 px) | Restart | Under the notice, when no workspace path | Same glyph as Retry and the Provisioning chip |

### Review card

Files: `src/web/modules/board/components/CardView.tsx`, `src/web/components/badges/source-mark.ts:12-32`, `src/web/components/badges/source-name.ts`
Captures: `route-board-local.dark-1440.png` (REVIEW-77)

Verdict: good. The card is short and quiet; two signs cut its one decision.

#### Signs
- Verdict truncated: "Review verdict: request cha…" (`CardView.tsx:405-406`, single-line `truncate`). The verdict is the reason the card exists. `line-clamp-2`, or drop the "Review verdict:" prefix.
- Fallback glyph as the source mark: source `review` is not in `SOURCE_MARK` (`source-mark.ts:12-22`), so it renders the generic `Tag` fallback in a neutral tile. It reads as "unknown source". A mapped mark.
- Identifier column shifts: no priority dot (priority 0), so "REVIEW-77" starts about 10 px left of the identifiers above it (`CardView.tsx:223`). Reserve the dot slot.
- The PR under review appears only as title text "acme/app#405"; `cardPrs` reads `prs` and `sessionSummaries` only (`card-prs.ts:31-40`), so the card has no PR chip to click. Note only.

### Group card

Files: `src/web/modules/board/components/CardView.tsx:125-131`, `249-273`, `447-453`, `src/web/modules/board/components/GroupPrRow.tsx`
Captures: `route-board-local.dark-1440.png` (GROUP-1), `route-board-orc.dark-1440.png` (GROUP-21 to GROUP-25), `panel-GROUP-1.dark-1440.png`

Verdict: dense. The header says "group" three ways and wraps on the orchestrated board.

#### Signs
- Group said three times: the "GROUP-" identifier, the Layers source tile, and the "3 tickets" chip (`CardView.tsx:231`, `235`, `249-253`). One mark.
- Header wraps on the orchestrated board: GROUP-21, GROUP-22, GROUP-23, GROUP-24 put the chevron on a second line and float the identifier between the two lines (`CardView.tsx:221`, `234`). Fewer marks fix it.
- Expand chevron on an empty group: GROUP-22, GROUP-23, GROUP-24 say "0 tickets" and still show the chevron (`CardView.tsx:255`, no member count check). It expands to an empty divider.
- PR position differs from a ticket card: a group's PRs get their own row under the title (`GroupPrRow.tsx:14`), a ticket's PRs sit in the header (`CardView.tsx:240-245`). One position.
- Identifier column shifts: groups have no priority dot (`CardView.tsx:131`), so "GROUP-1" starts left of "APP-131" above it. Reserve the dot slot.
- Expanded members sit under a full-width hairline with `mt` plus `pt` (`CardView.tsx:448`); fine, noted for the member row below.
- Orchestrated board, every card shows the same local `FileText` tile (ORC-101 to ORC-104). See Badge family.

#### Remove, merge or move
- Merge: the Layers tile and the "3 tickets" chip into one chip, Layers icon plus the count. The tile fails "where did this come from", the GROUP- prefix already answers it.
- Remove: the chevron when the group has 0 members. It serves no decision.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Group expand | `icon-md` (28 px) | `ghost` | ChevronRight, ChevronDown (14 px, `size-3.5`) | aria "Show members", "Hide members" | Last in the header cluster | 28 px button inside an 18 px chip row makes the group header taller than a ticket header; 14 px icon while card buttons use 12 px; shown on 0-member groups |
| PR chip (group) | Badge, `h-auto` | Badge `asChild` button | GitPullRequest family (12 px) | `#n` | Own row under the title | Different row than on a ticket card |

### Group member row

Files: `src/web/components/MemberRow.tsx`, `src/web/components/ui/item.tsx`
Captures: `panel-GROUP-1.dark-1440.png` (same component with `actionable`); the expanded rows on the board card are read from code

Verdict: good. One line per member with identifier, title, source and one link; two consistency signs.

#### Signs
- Row heights differ by source: the row is `py-1` (`MemberRow.tsx:21`), so a Linear member is as tall as its 28 px link button (`MemberRow.tsx:35-47`) and a non-Linear member is as tall as its 18 px tile. One height, or reserve the button slot.
- Same source tile on every member: all three GROUP-1 members show the Linear tile (`MemberRow.tsx:33`). Decides nothing when all members share a source.
- Primitive overridden in place: `Item size="sm"` then `rounded-none border-0 px-0 py-1` (`MemberRow.tsx:21`). A dense `Item` variant (CLAUDE.md rule 12).
- Hover cancelled by hand: `hover:text-muted-foreground` on a muted button (`MemberRow.tsx:38`), so the icon never changes on hover while the ghost background does.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Open in Linear | `icon-md` (28 px) | `ghost` | ExternalLink (12 px) | aria "Open APP-121 in Linear" | Row end | Only Linear members get it, so the row end is ragged; 12 px icon in a 28 px box while the group chevron uses 14 px |

### Column header

Files: `src/web/modules/board/components/ColumnHeader.tsx`, `src/shared/column-accent.ts`, `src/shared/column-labels.ts`
Captures: `route-board-local.dark-1440.png`, `route-board-orc.dark-1440.png`, `route-board-local.dark-390.png`

Verdict: dense. Each header carries an uppercase tracked label, a coloured underline and a coloured count chip, and the Agent Done text truncates to "Automatic …".

#### Signs
- Uppercase tracked labels: "TO DO", "IN PROGRESS" come from `label.toUpperCase()` (`column-accent.ts:4-9`) with `tracking-(tracking-label)` (`ColumnHeader.tsx:33`). Title case already exists in `column-labels.ts`. OPTION (contract owns the tracking token): sentence or title case, no tracking.
- Column colour twice per header: the 2 px underline (`ColumnHeader.tsx:34-38`) and the tinted count chip (`ColumnHeader.tsx:40-50`). Five headers make ten coloured marks above the cards. One colour mark per column.
- Count as a tinted chip: `ColumnHeader.tsx:44`. Unslop: counts are quiet text. Muted mono number, colour only on the underline.
- "Automatic only" truncated: at 1440 the Agent Done header shows "Automatic …" (`ColumnHeader.tsx:51-58`, `truncate`). A cut label tells nothing.
- Count chip class duplicated with drift: the same long class lives in `ColumnHeader.tsx:44` (`text-xs`) and `StatusPillSwitcher.tsx:65` (`text-sm`). A `count` tone in `badge.tsx`.
- Count pulse remounts the Badge with `key={countPulse}` (`ColumnHeader.tsx:41`). Motion that explains a change, keep it.

#### Remove, merge or move
- Move: "Automatic only" behind a small lock glyph with the existing title as tooltip, or show it only while a drag is over the column. It serves "can I drop here", and that question only exists during a drag, where the refusal banner (`DroppableColumn.tsx:91-99`) already answers it.
- Merge: the count chip colour into the underline; the count becomes plain muted text.

### Column body and empty column

Files: `src/web/modules/board/components/dnd/DroppableColumn.tsx`, `src/web/modules/board/components/ColumnBody.tsx`, `src/web/modules/board/components/EmptyState.tsx`, `src/shared/column-empty-copy.ts`, `src/web/modules/board/components/BoardLayout.tsx`
Captures: `route-board-local.dark-1440.png`, `route-board-orc.dark-1440.png`

Verdict: good. Quiet column surface, one card gap, a clear refusal state; copy signs only.

#### Signs
- Two of seven columns hidden at 1440: Parked and Done sit right of In Review with no visible cue (`DroppableColumn.tsx:72` `min-w-[220px]`, `BoardLayout.tsx:42` `overflow-x-auto`). On the scan surface the user cannot see Done exists. A visible edge fade or a peeking column, as the 390 carousel already has.
- Copy points at a missing control: "Or click + above to draft one yourself." (`EmptyState.tsx:47`). No "+" sits above the To Do column; New ticket is at the bottom of the sidebar. Name the real control.
- Trailing periods on one-line empty copy: "Nothing running.", "Nothing waiting on your input." (`column-empty-copy.ts:4-10`). No period.
- Empty state body is three sentences for an empty column (`EmptyState.tsx:35-48`). One sentence plus the button.
- Decorative logo: `Glyph size={48}` at `opacity-8` (`EmptyState.tsx:30`). Filler, it decides nothing. Remove.
- Empty copy weight: non-To-Do empty text is `font-semibold` muted (`EmptyState.tsx:20`). An empty column shouts at the same weight as card titles. Regular weight.
- Arbitrary widths: `max-w-[360px] min-w-[240px]`, `min-w-[220px]` (`DroppableColumn.tsx:71-72`). Chrome dimension tokens (OPTION, contract owns chrome dimensions).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Load more | `sm` (32 px) | `outline` | none | "Load 20 more (45 remaining)" | Bottom of Done, full width | Only full-width button on the board |
| Open Inbox | `sm` (32 px) | `default` (accent fill) | none | "Open Inbox: 2 waiting" | To Do empty state, centred | Colon label; repeats the count already in the copy above it |

### Card actions on hover

Files: `src/web/modules/board/components/dnd/DraggableCard.tsx:121-122`, `src/web/modules/board/components/CardView.tsx:162-178`, `src/web/components/ui/card.tsx:18-35`, `src/web/modules/card-actions` (dialogs only)
Captures: `state-card-hover.dark-1440.png` (APP-131)

Verdict: good. The card has no hover actions; hover is a border step to `text-muted` and a surface step to `surface-card-hover`, which is the quiet treatment unslop asks for.

#### Signs
- No hover actions exist in code. `DraggableCard.tsx:121-122` sets a `hover` flag; `CardView.tsx` uses it only for the identity and surface variants and for the Details underline (`CardView.tsx:341`). `src/web/modules/card-actions` holds Start, Cleanup, Reset, Sync, Create ticket and Group start dialogs, opened from the panel, not from the card.
- The hover flag leaks into an unrelated control: the Details link underlines on card hover (`CardView.tsx:341`). See Card with start error.
- Hover border reads close to the multi-select border in dark: hover `border-(text-muted)`, multi `border-(text)` plus a ring (`card.tsx:22-23`, `59-62`). Code read; the ring keeps them apart.

### Narrow 390 px carousel

Files: `src/web/modules/board/components/StatusPillSwitcher.tsx`, `src/web/modules/board/components/MoveToPicker.tsx`, `src/web/modules/board/components/dnd/DroppableColumn.tsx:63-69`, `src/web/modules/board/components/BoardLayout.tsx`
Captures: `route-board-local.dark-390.png`

Verdict: dense. Every card carries a 44 px "Move to…" button and the active column is named twice in 60 px.

#### Signs
- Move to on every card: `h-11` outline button in the meta row (`MoveToPicker.tsx:46`, `CardView.tsx:297-302`). It makes each meta row 44 px tall and is the biggest element on three of four visible cards.
- Column named twice: the active pill "TO DO 4" and the column header "TO DO 4" directly below it (`StatusPillSwitcher.tsx:62-68`, `ColumnHeader.tsx:34-50`). Hide the column header in the carousel.
- Uppercase tracked pills: `tracking-(tracking-label)` plus the uppercase labels (`StatusPillSwitcher.tsx:56`, `column-accent.ts:4-9`). Same OPTION as the column header.
- Count chip drift: pills use `text-sm` count chips, headers use `text-xs` (`StatusPillSwitcher.tsx:65`, `ColumnHeader.tsx:44`).
- Search row holds one icon in a full-width band above the pills. Owned by the search field; noted because it pushes the cards about 56 px down.
- Peeking next column at the right edge works as the scroll cue (`DroppableColumn.tsx:68` `flex-[0_0_90vw]`). Keep.

#### Remove, merge or move
- Move: "Move to…" into an icon-only 44 px button (ArrowRightLeft with the existing aria label), or into the panel header. It is the only move path on a phone, so it stays, but as a full text button on every card it fails "which card do I open", which is the decision the carousel scan serves.
- Remove: the column header inside the carousel column. The active pill already names the column and its count.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Move to… | `sm` with `h-11` override (44 px) | `outline` | ArrowRightLeft (12 px) | "Move to…" | Meta row, `ml-auto` | 44 px while every other card button is 32 px; `size` and a height override in one place |
| Column pill | 32 px span inside `ToggleGroupItem` | ToggleGroup item with every state style reset by class (`StatusPillSwitcher.tsx:52`) | none | "TO DO 4" | Pill row | Item styling undone by hand, a new look built in a span (CLAUDE.md rule 12) |

### Badge family

Files: `src/web/components/badges/*`, `src/web/components/ui/badge.tsx`, `src/web/modules/inbox/components/InboxRow.tsx:130-194`
Captures: `route-board-local.dark-1440.png`, `route-board-orc.dark-1440.png`, `route-board-local-inbox.dark-1440.png`

Verdict: dense. Most marks are well built, but on the board several are identical on every card or repeat the column.

Which decision each mark serves when the user scans the board:

| Mark | Decision it serves | Repeats or identical |
| - | - | - |
| Priority dot | What to pick next in To Do | No. Missing on groups and priority 0, which shifts the identifier column |
| Identifier (mono) | Which ticket this is, to say or search | No |
| Source tile (`SourceBadge`) | Where the ticket came from | Identical on every card of a one-source board: Linear on 9 of 10 Local cards, `FileText` on all 4 ORC cards |
| Linear state chip | Does Linear agree with the board | Repeats the column on To Do, In Progress and In Review cards; useful only on a mismatch |
| Blocked by chip | Can I start this | No |
| PR chip | Is there a PR, is it open or draft | No, but CI failing hides in a 5 px dot |
| PR overflow `+n` | More PRs exist | No |
| Live, Lost, Provisioning chip | Is the agent alive | Lost repeats the Session lost notice |
| Team and cycle text | Which team and cycle | Identical on every card ("APP · Cycle 14"); team repeats the identifier prefix |
| Gone badge "Out of sync scope" | Is this card still tracked | No; label differs from its name in code ("gone from Linear", `card-badges.ts:5`) |
| Stale login badge | Must I restart the session | Not on the board card |
| Group "n tickets" chip | How big is the group | Repeats the Layers tile and the GROUP- prefix |
| Unseen dot | Did the agent write since I looked | No |

#### Signs
- Badge lookalikes built by className: the priority dot (`CardView.tsx:224-228`, `InboxRow.tsx:132-135`), the unread dot (`InboxRow.tsx:180-182`), the source tile (`SourceBadge.tsx:19-21`, `SourceIcon.tsx:17-19`), the count chip (`ColumnHeader.tsx:44`, `StatusPillSwitcher.tsx:65`). Each is a new look made of overrides. `dot`, `tile` and `count` variants in `badge.tsx`.
- Two same-shape dots with two meanings in one inbox row: priority dot and unread dot are both `size-1.5 rounded-full` Badges (`InboxRow.tsx:132-135`, `180-182`). Different shape or position.
- Mark order differs by surface: board card is dot, identifier, then source at the far right; inbox row is source, then dot, then identifier (`InboxRow.tsx:130-135`). One order.
- Triple-encoded state chip: tint, coloured text and a leading dot (`badge.tsx:33-34`). Two of the three.
- Source tile tint written inline: `bg-[color-mix(in_srgb,var(badge-state)_16%,transparent)]` in `SourceBadge.tsx:21` and `SourceIcon.tsx:19`. One class in one place.
- `GoneBadge` and `PrOverflowChip` force `h-auto text-sm` (`GoneBadge.tsx:5`, `PrOverflowChip.tsx:10`) against the 18 px, `text-xs` badge base. Base size.

#### Remove, merge or move
- Remove: the Linear state chip when it matches the column, and team and cycle text on the card. Reasons in the table above.
- Move: the source tile to the panel when every card on the board shares the source.
- Merge: the group tile and the "n tickets" chip; the Lost chip into the Session lost notice; the CI dot into the PR chip tone.

### Cross-cutting

- Marks identical on every card: team and cycle, the source tile on a one-source board, the state chip that matches its column. Yash removed the port badge in v4.8.0 for the same reason.
- Truncation cuts the decision, not the decoration: the age ("1h a…"), the Needs Input question, the review verdict and "Automatic only" are all cut while the team and cycle text keeps its space.
- Primitive overrides instead of variants: Badge as dot, tile and count chip; `Item` flattened in `MemberRow`; `ToggleGroupItem` reset in the pills; `Card` base classes (`shadow-sm`, `gap-6`, `py-6`) that every consumer overrides. CLAUDE.md rule 12 wants cva variants.
- Header rows with `items-center` plus a wrapping right cluster: identifiers float to the middle of a two-line header on ticket and group cards (`CardView.tsx:221`, `234`).
- Missing priority dot shifts the identifier column on groups and review cards.
- Recovery buttons disagree: Resume is filled accent, Retry and Restart are outline, Move to is 44 px, the rest are 32 px; icons are 12 px except the 14 px group chevron.
- Glyph meanings overlap: `RotateCw` for provisioning, retry and restart; `Play` for resume and for "working"; `TriangleAlert` for Lost, Session lost and every card notice.
- Semibold everywhere (identifier, title, chips, notices, empty copy), so the title does not lead. OPTION, the contract owns weights.
- Uppercase tracked column labels on the board header and the 390 pills. OPTION, the contract owns `tracking-label`.
- Light theme not verified from captures; every colour sign above is from the dark captures and code.

## Part C: Buttons and controls

Paths below are under `src/web/` unless they start with `src/`. Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
Census method: a script parsed every `<Button`, `<LoadingButton`, `<SessionRestartButton` and `<SessionContinueButton` opening tag in `src/web/**/*.tsx`, excluding `components/ui/`, tests and `gallery-main.tsx` (13 sites). Result: 289 call sites in 153 files (208 Button, 77 LoadingButton, 4 session wrappers).

### Button primitive

Files: `components/ui/button.tsx`, `components/LoadingButton.tsx`, `components/SessionRestartButton.tsx`, `components/SessionContinueButton.tsx`, `components/ui/alert-dialog.tsx`, `src/web/styles/globals.css`
Captures: `panel-APP-118.dark-1440.png`, `route-tickets.dark-1440.png`, `route-board-local-settings.dark-1440.png`, `route-today.dark-1440.png`

Verdict: dense. Eight variants and eleven sizes, of which four variants are one "secondary" job and the size names do not match the pixels.

Variants (button.tsx:11-24), with call sites:

| Variant | Look | Sites |
| - | - | - |
| default | accent fill, `on-accent` label | 62 + 5 dynamic |
| secondary | `surface-inset` fill (darker than the card), no border | 96 |
| outline | `border-strong` edge, `input/30` grey fill, shadow-xs | 49 |
| ghost | no fill, card-hover on hover | 55 |
| link | `accent-text`, underline on hover | 11 |
| secondary-bordered | `surface-inset` fill, hairline, font-semibold | 7 |
| destructive | danger fill | 2 direct, 5 through ConfirmDialog and CardConfirmDialog |
| surface | card fill, hairline, shadow-xs | 2 |

Sizes (button.tsx:27-37), with call sites:

| Size | Pixels | Sites |
| - | - | - |
| default | h 36 | 18 |
| xs | h 24 | 7 |
| sm | h 32 | 216 (77 of them through LoadingButton, which forces sm) |
| lg | h 40 | 0 |
| icon | 36 square | 1, only through UsageChip compact |
| icon-xs | 24 square | 16 |
| icon-sm | 32 square | 6 |
| icon-md | 28 square | 22 |
| icon-compact | 30 x 32 | 2, both InboxRow |
| icon-lg | 40 square | 0 |
| wrap | min h 36, wraps | 1, DecisionCard:87 |

#### Signs
- Near duplicate variants: secondary, secondary-bordered, outline and surface all mean "not the main action" (button.tsx:15-21). Merge into one secondary.
- Near duplicate sizes: icon-sm 32, icon-compact 30x32 and icon 36 are one job; icon-md 28 and icon-xs 24 are one job in rows. Two icon sizes cover it.
- Size names are inverted: icon-md (28) is smaller than icon-sm (32), button.tsx:33-34. Rename by pixel.
- Unused: lg and icon-lg have 0 sites; icon has 1; wrap has 1; surface 2; icon-compact 2. Delete or fold.
- The default size is the stock shadcn 36 (button.tsx:27) but the app default is 32: 216 of 289 sites pass sm, and LoadingButton exists mostly to set sm (LoadingButton.tsx:16). Make 32 the default.
- Off-grid size: icon-compact w-7.5 is 30px (button.tsx:35). Use 32.
- Secondary sinks instead of lifting: it maps to the `surface-inset` token (globals.css:22), so on a card it reads as a hole or an input well (Done, Open in Linear on `route-tickets`). Unslop secondary is the raised surface with a hairline. Option, not a finding: raise it.
- `shadow-xs` on outline and surface (button.tsx:16,18) is stock shadcn residue. On dark the contract takes depth from surfaces and hairlines. Drop it.
- Name collision: `bg-accent` and `hover:text-accent-foreground` in the button classes mean the card-hover surface (globals.css:86), while the contract's accent is the indigo signal. A reader cannot tell which accent a class means. Rename the shadcn alias, as an option.
- Weight drift: base is font-medium (button.tsx:7), secondary-bordered is font-semibold (button.tsx:21), and 13 call sites add font-semibold or font-normal by className. One weight.
- Compound variant `secondary-bordered + sm => px-2` (button.tsx:40-46) exists to undo the sm padding for one look. Remove with the variant.
- xs and icon-xs keep `rounded-md` (8px) on a 24px box (button.tsx:28,32). The contract role rule gives an element under about 27px the small radius. Use the small radius or retire xs.
- Default icon size is 16 for every size except xs (button.tsx:7), but 30 of 41 icons inside sm buttons override to 12 (size-3). The default is the exception.
- Disabled is `opacity-50` on the accent fill, so a disabled primary still reads as indigo (two disabled Save buttons in view on `route-board-local-settings`). Disabled primary should drop the accent.
- AlertDialogCancel defaults to outline at 36 (alert-dialog.tsx:194-200); both callers override to secondary sm (ConfirmDialog.tsx:83, CardConfirmDialog.tsx:65). Defaults disagree with use.
- LoadingButton is used as a plain sm button with no `loading` (MeetingNotesDialog.tsx:79,85; CalendarCard.tsx:212; PrDetail.tsx:119,126). It is the de facto Button.
- SessionRestartButton is secondary with no icon (SessionRestartButton.tsx:17), while the other Restart buttons are outline with RotateCw (CardView.tsx:386, SessionLostSection.tsx:34). Same action, two looks.
- Two confirm dialogs: `components/ConfirmDialog.tsx` (AlertDialogFooter) and `modules/card-actions/components/CardConfirmDialog.tsx` (ModalActions, px-4 on both buttons). Merge.

#### Remove, merge or move
- Merge: secondary, secondary-bordered, outline, surface into one secondary. They serve one decision, "this is not the main action".
- Remove: lg, icon-lg (0 uses), wrap (1 use), icon (1 use). No decision depends on them.
- Merge: icon-sm, icon-compact, icon into one 32 icon size; icon-md and icon-xs into one 28 (or keep 24 only for row tools, see target).
- Merge: CardConfirmDialog into ConfirmDialog.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Button default | 36 | default | 16 | n/a | n/a | the app default is 32 |
| LoadingButton | 32 | default | Spinner 14 | n/a | n/a | spinner 14, Button default icon 16, inline Spinner 16 |
| AlertDialogCancel | 36 | outline | none | Cancel | left | every caller overrides to secondary sm |
| SessionRestartButton | 32 | secondary | none | Restart | panel frame | other Restart buttons are outline with RotateCw 12 |

### Button census

Files: every call site, see method above
Captures: `route-tickets.dark-1440.png`, `route-inbox.dark-1440.png`, `panel-APP-118.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-140.dark-390.png`, `route-board-orc-orchestrator.dark-1440.png`, `route-flow.dark-1440.png`

Verdict: dense. The same action changes variant, size, icon size and label between screens, and 76 of 289 sites patch the primitive by className.

Variant by size (289 sites; "dynamic" is a ternary in the call site):

| variant \ size | 36 default | 32 sm | 24 xs | 28 icon-md | 24 icon-xs | 32 icon-sm | 30x32 icon-compact | wrap | dynamic | total |
| - | - | - | - | - | - | - | - | - | - | - |
| default | 7 | 55 | . | . | . | . | . | . | . | 62 |
| secondary | 6 | 85 | 2 | . | 1 | . | 1 | . | 1 | 96 |
| outline | . | 44 | 2 | . | 1 | . | . | 1 | 1 | 49 |
| ghost | 4 | 8 | 1 | 22 | 14 | 6 | . | . | . | 55 |
| link | 1 | 9 | 1 | . | . | . | . | . | . | 11 |
| secondary-bordered | . | 7 | . | . | . | . | . | . | . | 7 |
| destructive | . | 2 | . | . | . | . | . | . | . | 2 |
| surface | . | 1 | 1 | . | . | . | . | . | . | 2 |
| dynamic | . | 5 | . | . | . | . | . | . | . | 5 |
| total | 18 | 216 | 7 | 22 | 16 | 6 | 1 | 1 | 2 | 289 |

Icon sizes inside buttons, by button size (lucide icons in the children; the unset default resolves through button.tsx):

| Button size | 12 (size-3) | 14 (size-3.5) | 16 (size-4 or default) |
| - | - | - | - |
| sm 32 | 30 | 4 | 7 |
| icon-md 28 | 4 | 6 | 12 |
| icon-sm 32 | . | . | 7 |
| icon-xs 24 | 15 (default resolves to 12) | . | . |
| icon-compact 30x32 | 2 | . | . |
| default 36 | . | 1 | 3 |

#### Signs

(a) Icon size differs inside the same button size
- Close X in a 28 ghost button at three sizes: 12 at `modules/card-actions/components/FolderPicker.tsx:89`, 14 at `modules/board/components/FailedMoveAlert.tsx:18` and `modules/detail/components/BlockedByField.tsx:70`, 16 at `modules/board/components/SelectionBar.tsx:25`, `modules/orchestrator/components/CentrePane.tsx:39`, `modules/detail/components/PanelHeader.tsx:317`. One size per button size.
- Plus in a 32 button: 12 at `modules/detail/components/BlockedByField.tsx:83` and `StartAnotherSessionButton.tsx:29`, 16 at `modules/shell/components/SidebarFooterActions.tsx:40` and `modules/vault/components/VaultAddForm.tsx:59`.
- ExternalLink in a 32 button: 12 at `modules/detail/components/LinearSection.tsx:146` and `modules/tickets/components/TicketRow.tsx:113`, 16 at `modules/pull-requests/components/PrDetail.tsx:126`.
- Panel header row mixes 14 (Details chevron, `PanelHeader.tsx:139`), 16 (Ask, `PanelHeader.tsx:180`) and 12 (Reset, Pause, Start, `PanelHeader.tsx:248-307`) in one row.
- Spinner at 14 in LoadingButton (`components/LoadingButton.tsx:22`) but 16 inline in `modules/card-actions/components/StartDialog.tsx:102`, `GroupStartDialog.tsx:116`, `CreateTicketDialog.tsx:206`, `modules/pull-requests/components/PrRow.tsx:59` (16 inside a 24 box).
- Chevrons in toolbar triggers: 12 in MultiSelect (`components/MultiSelect.tsx:61`) next to 16 in SelectTrigger (`components/ui/select.tsx:60`), visible side by side on `route-inbox` ("All sources" vs "All time").

(b) Same action, different variant or size
- Try again or Retry: secondary sm (`modules/accounts/components/AddAccountDialog.tsx:132`, `modules/boards/components/BoardsError.tsx:15`, `modules/dashboard/components/SectionError.tsx:14`), secondary 36 (`modules/pull-requests/components/PrDetailLoadError.tsx:25`), outline xs (`modules/orchestrator/components/CentreAlertBar.tsx:23`, `modules/shell/components/SidebarBoards.tsx:66`), outline sm "Retry" (`modules/board/components/CardView.tsx:325`, `modules/detail/components/PanelFrame.tsx:129`), secondary-bordered "Retry" (`modules/ask/components/AskConversation.tsx:55`). One label, one variant.
- Cancel: secondary (`modules/accounts/components/AccountSwitchDialog.tsx:123`, `components/ConfirmDialog.tsx:83`), ghost (`modules/boards/components/BoardFormDialog.tsx:236`, `modules/orchestrator/components/MoveGroupsDialog.tsx:111`, `ExtraFormDialog.tsx:132`), secondary-bordered (`modules/ask/components/AskConversation.tsx:42`), "Cancel edit" (`modules/vault/components/VaultValueEditor.tsx:83`).
- Save: primary almost everywhere, but secondary "Save state map" (`modules/connections/components/LinearStateMapRows.tsx:115`) and a variant prop (`components/NumberSettingSection.tsx:61`, secondary from `modules/archive/containers/ArchiveContainer.tsx:78`).
- Restart: outline with RotateCw (`modules/board/components/CardView.tsx:386`, `modules/detail/components/SessionLostSection.tsx:34`) vs secondary, no icon (`components/SessionRestartButton.tsx:17` in `modules/detail/components/PanelFrame.tsx:70`).
- Open in Linear: outline (`modules/detail/components/LinearSection.tsx:146`) vs secondary (`modules/tickets/components/TicketRow.tsx:113`). Open on GitHub: secondary with icon (`modules/pull-requests/components/PrDetail.tsx:126`) vs secondary 36 without (`PrDetailLoadError.tsx:33`). Open in Sentry: no icon (`modules/errors/components/ErrorDetail.tsx:119`). Open PR: ghost icon (`modules/detail/components/PrList.tsx:42`).
- Dismiss: ghost icon-md with X 14 (`modules/board/components/FailedMoveAlert.tsx:18`) vs X 16 (`modules/shell/components/UpdateBanner.tsx:133`); Inbox Dismiss is secondary with label (`modules/inbox/components/InboxRow.tsx:85`).
- Back: secondary 36 (`components/DetailPaneBody.tsx:48`, `modules/meetings/containers/MeetingsContainer.tsx:146`), secondary sm (`modules/meetings/components/MeetingNotesDialog.tsx:85`), outline sm (`modules/setup/components/SetupFooter.tsx:42`), link (`modules/boards/components/BoardSettingsNotFound.tsx:24`).
- Open Settings: primary 36 (`components/ConnectSourceEmpty.tsx:30`, `modules/calendar/components/CalendarOff.tsx:14`, `modules/slack/components/SlackList.tsx:45`) vs primary sm (`modules/inbox/components/InboxList.tsx:128`).
- Join: secondary (`modules/calendar/components/AgendaRow.tsx:51`) vs secondary-bordered (`modules/today/components/Agenda.tsx:49`).
- Delete or Remove: destructive (`modules/archive/components/ArchiveRow.tsx:55`), ghost icon-xs (`modules/playbooks/components/PlaybookRow.tsx:50`, `modules/settings/components/WorkspacesSection.tsx:74`), ghost icon-sm 32 (`modules/vault/components/VaultKeyRow.tsx:65`), outline "Remove" (`modules/boards/components/BoardRepositoryRow.tsx:78`), secondary "Remove" (`modules/accounts/components/AccountRow.tsx:123`).
- Clear filters: secondary sm (`modules/inbox/components/InboxList.tsx:162`) vs secondary 36 (`modules/pull-requests/components/PrList.tsx:86`) vs "Clear filter" 36 (`modules/tickets/components/TicketsList.tsx:72`).

(c) Working state: ellipsis label versus spinner
- 34 labels swap to a "…" text while working. 20 are LoadingButtons that also show a spinner, so the state is said twice: `modules/settings/components/AboutYouSection.tsx:91`, `ClaudeArgsSection.tsx:87`, `UsageThresholdsSection.tsx:116`, `modules/playbooks/components/PlaybookEditorDialog.tsx:105`, `modules/accounts/components/AccountSwitchDialog.tsx:131`. Pick spinner with a fixed label.
- Plain Buttons with "…" and no spinner: `modules/board/components/CardView.tsx:371` (Resuming…), `modules/detail/components/SessionLostSection.tsx:63`, `components/WorkspaceAdd.tsx:88`, `modules/shell/components/UpdateBanner.tsx:121`, `modules/setup/components/PrerequisiteChecklist.tsx:86`.
- Hand-rolled spinner plus "…" in plain Buttons instead of LoadingButton: `modules/card-actions/components/StartDialog.tsx:95-103`, `GroupStartDialog.tsx:109-116`, `CreateTicketDialog.tsx:199-207`.
- ASCII three dots instead of "…": `modules/settings/components/NotificationsSection.tsx:142,166` (Enabling..., Disabling...), `modules/vault/components/VaultAddForm.tsx:59`, `modules/vault/components/VaultValueEditor.tsx:86`.
- "…" as "opens more input" is applied unevenly: "Browse…" (`components/WorkspaceAdd.tsx:52`) vs "Browse" (`modules/boards/components/BoardRepositoryRow.tsx:42`); "Move to…" (`modules/board/components/MoveToPicker.tsx:43`) and "Add folder…" (`modules/card-actions/components/FolderPicker.tsx:101`) vs "Add blocker" and "Add repository", which also open a picker.
- A disabled primary that only says "Generating…" with no Cancel spinner pairing: `modules/card-actions/components/CreateTicketDialog.tsx:174`.

(d) Title case versus sentence case
- "Save Filters" (`modules/connections/containers/LinearFiltersContainer.tsx:98`). Use "Save filters".
- "Accounts and Usage" (`modules/accounts/components/AccountPopover.tsx:127`, `modules/shell/containers/ShellContainer.tsx:142`) vs "Accounts and usage" (`modules/settings/components/SettingsSidebar.tsx:35`). Both show in one Settings nav on `route-settings`.
- "PAGES" uppercase tracked label above page buttons (`modules/settings/components/SettingsSidebar.tsx:77`). Sentence case.
- Labels name a page or column, which is fine ("Open Settings", "Move to Inbox", "Promote to To Do"), but "Open Inbox: 3 waiting" (`modules/board/components/EmptyState.tsx:51`) packs a count into a verb label.

(e) Primary order and count
- Many primaries on one screen: one primary Save per section on Board settings (`modules/boards/components/BoardSettingsSection.tsx:52`; two disabled indigo Saves in view on `route-board-local-settings`), one primary Connect per source card on Settings Connections (`modules/connections/components/CredentialForm.tsx:97`).
- Resume is primary on every lost card (`modules/board/components/CardView.tsx:371`) and again in the panel (`modules/detail/components/SessionLostSection.tsx:63`): two primaries for one card on `panel-APP-115`.
- No primary where a decision exists: Approve, Request changes, Comment and Squash merge are all secondary (`modules/pull-requests/components/PrReviewActions.tsx:44-68`).
- Six buttons in one row on Errors detail, one primary and five secondary (`modules/errors/components/ErrorDetail.tsx:88-127`). Move the rest behind a menu.
- Order flips: dialogs put Cancel left and primary right (`components/ConfirmDialog.tsx:83-86`, `modules/card-actions/components/SyncToLinearDialog.tsx:139-148`), the PR composer puts Send before Cancel (`modules/pull-requests/components/PrReviewActions.tsx:88-95`).
- The primary sits last at the bottom of the panel, below Activity (`panel-APP-115`, `panel-APP-104`: Resume at y 860), far from the header where the other actions are.
- Orchestrator Start (`modules/orchestrator/components/CentreControls.tsx:38-56`) stacks the button over its reason text inside the fixed page header, so Start touches the top edge (`route-board-orc-orchestrator`).

(f) Icon-only buttons
- 47 icon-size buttons, all with `aria-label` (good). Only 11 also set a native `title`: `modules/detail/components/PanelHeader.tsx:148,160,172`, `modules/shell/components/SidebarFooterActions.tsx:53,76`, `modules/board/components/SearchField.tsx:241`, `modules/accounts/components/AccountPopover.tsx:79`, `modules/workspaces/components/WorktreeRow.tsx:112,124`, `modules/workspaces/components/WorkspaceFolders.tsx:51`, `modules/accounts/components/UsageChip.tsx:42`. The other 36 show no name to a mouse user, for example `modules/playbooks/components/PlaybookRow.tsx:32,41,50`, `modules/vault/components/VaultKeyRow.tsx:57,65`, `modules/shell/components/UpdateBanner.tsx:107,133`, `modules/detail/components/PanelHeader.tsx:317`.
- The Tooltip primitive is used in only 3 module files (`SplitButton.tsx`, `ResumeTargetLine.tsx`, `CentreControls.tsx`); `title` is the de facto tooltip. One pattern.
- Label-hiding at narrow width uses two patterns in one file: a `narrowName` helper that sets aria-label and title (`modules/detail/components/PanelHeader.tsx:100-101`) and inline `aria-label={narrowPanel ? ...}` without the same title (`PanelHeader.tsx:247,260,273`, where title is a long sentence instead).
- A narrow button keeps its sm text size and padding when the label goes, so it is 32 tall next to 28 icon buttons; at 390 the primary "Promote to To Do" becomes a bare up arrow in an indigo square (`panel-APP-140.dark-390.png`).
- Icon semantics: Sparkles marks an AI action on "Generate with AI" (`modules/playbooks/components/PlaybookGenerateSection.tsx:48`) and on the icon-only PR review button (`modules/pull-requests/components/PrRow.tsx:50`). Unslop sign: sparkle for AI. Use a plain verb icon or none.
- A text glyph as an icon: "×" (`modules/card-actions/components/PastedImageStrip.tsx:23`). Use the X icon.
- Three close styles: ghost icon-md Button (`modules/card-actions/components/ModalHeader.tsx:14`, `PanelHeader.tsx:317`), ghost icon-sm 32 (`modules/board/components/SplitPaneHeader.tsx:83`), and a raw Radix Close at opacity 70 with a 4px radius and no hit area (`components/ui/dialog.tsx:97`, `components/ui/sheet.tsx:75`).

(g) className overrides that patch a missing variant (76 of 289 sites carry a className)
- The hover is cancelled: 13 icon buttons set `text-muted-foreground hover:text-muted-foreground` so ghost does not brighten on hover (`modules/detail/components/PanelHeader.tsx:67`, `modules/shell/components/SidebarFooterActions.tsx:14`, `modules/shell/components/TopBar.tsx:19`, `components/MemberRow.tsx:35`, `modules/detail/components/PrList.tsx:42`). A quiet ghost variant with muted at rest and foreground on hover removes all 13.
- Every modal button is forced to wrap: `[&_button]:h-auto [&_button]:min-h-8 [&_button]:whitespace-normal` (`modules/card-actions/components/ModalActions.tsx:10`); also `modules/detail/components/RunClaudeButton.tsx:15`. Short labels remove the need.
- Link used as plain text: 9 of the 11 link buttons add `h-auto p-0` (`components/attention/AttentionCard.tsx:70,102`, `components/attention/AttentionItemCard.tsx:60,65`, `modules/board/components/CardView.tsx:337`, `modules/dashboard/components/TicketsSection.tsx:74`). Put `h-auto p-0` in the link variant.
- Disclosure triggers built from ghost with `h-auto rounded-none hover:bg-transparent font-semibold` (`components/GroupCollapsible.tsx:28`, `modules/orchestrator/components/GroupTileDetail.tsx:70`, `modules/settings/components/SettingsSidebar.tsx:87`). Four disclosure looks with `BoardFormDialog.tsx:136` and `TicketsSection.tsx:118`.
- Height patches: `h-7` plus `bg-card shadow-none font-semibold` on New ticket (`modules/shell/components/SidebarFooterActions.tsx:40`), `h-11` on Move to (`modules/board/components/MoveToPicker.tsx:43`), `size-11` on panel back (`PanelHeader.tsx:317`), `size-5 rounded-xs` (`PastedImageStrip.tsx:23`). A 28 text size is missing.
- Padding patches: 20 sites set `px-2` or `px-4` (`modules/card-actions/components/CreateTicketDialog.tsx:146-199` alternates px-2 secondary and px-4 primary; `modules/accounts/components/AccountsList.tsx:55`; `modules/ask/components/AskComposer.tsx:40` adds `has-[>svg]:px-4`).
- Toolbar re-skins: `modules/flow/components/FlowToolbar.tsx:20-22` restyles outline to transparent with `font-semibold`; `modules/accounts/components/UsageChip.tsx:42` restyles outline to card fill.
- Field triggers made from buttons: `modules/card-actions/components/FolderPicker.tsx:56` (surface, font-mono, justify-between) and `modules/card-actions/components/RepoRow.tsx:80`. These are select triggers.

#### Remove, merge or move
- Remove: "Open in Linear" on every Tickets row (`modules/tickets/components/TicketRow.tsx:113`, 15 identical buttons on `route-tickets`). It decides nothing per row; move it to row hover or the row menu, and keep it in the panel.
- Move: Errors detail secondary actions after the first two behind a "More" menu (`modules/errors/components/ErrorDetail.tsx:102-127`).
- Merge: Try again and Retry into one label.
- Remove: the spinner or the "…" label, not both, on the 20 LoadingButtons.
- Merge: Resume on the card and Resume in the panel stay, but only one is primary while the panel is open.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Card Retry (CardView:325) | 32 | outline | RotateCw 12 | Retry | card foot, left | other screens say Try again, secondary |
| Card Resume (CardView:371) | 32 | default | Play 12 | Resume / Resuming… | card foot | primary on every lost card; "…" without spinner |
| Panel Details (PanelHeader:131) | 32 | outline | Chevron 14 | Details | header | 32 next to 28 icon buttons |
| Panel Ask (PanelHeader:172) | 28 | ghost | 16 | none, title | header | hover cancelled |
| Panel Reset (PanelHeader:247) | 32 | outline | RotateCcw 12 | Reset | header | title is a sentence |
| Panel close (PanelHeader:317) | 28 | ghost | X 16 | none, no title | header end | other X are 12 or 14 |
| Add blocker (BlockedByField:83) | 32 | outline | Plus 12 | Add blocker | panel body | Plus 16 elsewhere |
| Open in Linear (LinearSection:146) | 32 | outline | ExternalLink 12 | Open in Linear | panel body | secondary on Tickets |
| Send comment (LinearSection:166) | 28 | ghost | Send 14 | none, no title | input end | Send 14 also in Ask composer |
| Tickets Open in Linear (TicketRow:113) | 32 | secondary | ExternalLink 12 | Open in Linear | every row end | repeated 15 times |
| Inbox Allow, Dismiss, Promote (InboxRow:85) | 32 | secondary | 12 | label | row end | three equal weights, no primary |
| Inbox row menu (InboxRow:209) | 30x32 | secondary | 12 | none | row end | off-grid 30 width |
| New ticket (SidebarFooterActions:40) | 28 by override | outline | Plus 16 | New ticket | sidebar foot | h-7 override, font-semibold |
| Orchestrator Start (CentreControls:26) | 32 | default | none | Start | header right | touches the top edge |
| Today Previous, Next (TodayList:44,59) | 32 | secondary-bordered | none | Previous, Next | list foot | only screen using this variant for paging; shown for "Page 1 of 1" |

### Other controls: inputs and search

Files: `components/ui/input.tsx`, `components/ui/textarea.tsx`, `modules/board/components/SearchField.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `modules/vault/components/VaultSearch.tsx`, `modules/vault/components/VaultAddForm.tsx`
Captures: `route-inbox.dark-1440.png`, `route-tickets.dark-1440.png`, `route-vault.dark-1440.png`, `panel-APP-115.dark-1440.png`

Verdict: good. Inputs are quiet, but height, text size and the search pattern change per screen.

#### Signs
- Default height is 36 (input.tsx:6) while every toolbar overrides to 32 (`InboxToolbar.tsx:89`, `TicketsToolbar.tsx:48`, `MeetingNotesForm.tsx:48,59`, `DraftReviewRow.tsx:42`). Make 32 the default.
- 36 inputs next to 32 buttons in one form: Vault (`VaultAddForm.tsx:32,44` vs `:59`), Board settings name field vs Save (`route-board-local-settings`).
- Text size flips: base is 13 on mobile and 12 from md (input.tsx:6), and call sites force 13 back (`InboxToolbar.tsx:89`, `MeetingNotesForm.tsx:48`, `AboutYouSection.tsx:86`, `PlaybookEditorFields.tsx:88`). The Inbox and Tickets search fields, side by side in the app, render at 13 and 12.
- Three search patterns: a wrapper box with a 16 icon and a stripped input (`SearchField.tsx:37-40`), an absolute 14 icon with `pl-7` (`VaultSearch.tsx:14-21`), and no icon (`InboxToolbar.tsx:83`, `TicketsToolbar.tsx:42`). One search field.
- Two input skins: default (strong edge, translucent fill) and surface (hairline, card fill, input.tsx:11), plus the board search box with its own hairline and card fill (`SearchField.tsx:38`).
- `shadow-xs` on the input base (input.tsx:6), stock residue on dark.
- Placeholder copy: "Search tickets…" (`TicketsToolbar.tsx:46`, `SearchField.tsx:97`), "Search inbox…" (`InboxToolbar.tsx:87`), "Search…" (`components/MultiSelect.tsx:97`, `FilterMultiSelect.tsx:90`) vs "Search by name or purpose" (`VaultSearch.tsx:19`), "Filter channels" (`SlackChannelPicker.tsx:131`). Unslop: "Search", no ellipsis.
- ASCII dots in placeholders: "Add a comment (markdown)..." (`modules/detail/components/LinearSection.tsx:163`), "Move to... (now: X)" (`LinearSection.tsx:118`).
- Trailing period in one prompt placeholder and not its twin: `GroupStartDialog.tsx:104` ends with "." while `StartDialog.tsx:90` does not.
- Instruction placeholders that carry a key hint: "Press Start to launch" (`StartDialog.tsx:90`, `GroupStartDialog.tsx:104`). The button already says Start; drop it.
- The board search focus moves the outline to the wrapper through `has-[input:focus-visible]` (`SearchField.tsx:38`), correct per contract, but it is the only input that does this.

### Other controls: selects and filter bars

Files: `components/ui/select.tsx`, `components/MultiSelect.tsx`, `modules/connections/components/FilterMultiSelect.tsx`, `modules/pull-requests/components/PrFilterBar.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `components/GroupByToolbar.tsx`
Captures: `route-inbox.dark-1440.png`, `route-pull-requests.dark-1440.png`, `route-errors.dark-1440.png`, `route-today.dark-1440.png`

Verdict: dense. The Inbox toolbar holds eight controls and the PR filter bar wraps to two rows in a 480 column.

#### Signs
- Two select heights: 36 default (`modules/dashboard/components/TicketsSection.tsx:81,94`, `modules/settings/components/SettingsSectionSelect.tsx:23`, `modules/orchestrator/components/SelectField.tsx:33`, `CrossSessionInboundSection.tsx:72`) and 32 sm (about 25 sites). One height.
- MultiSelect is a Button (outline sm) with a 12 chevron (`components/MultiSelect.tsx:61`, `FilterMultiSelect.tsx:64`, `SlackChannelPicker.tsx:111`) beside SelectTriggers with a 16 chevron and a muted placeholder. They read as two control kinds.
- `shadow-xs` and stock `dark:bg-input/30` on the trigger (select.tsx:52).
- Item check indicator box is 14 but holds a 16 check (select.tsx:131-135; same in dropdown-menu.tsx:100-102).
- Placeholder-as-value labels: "All sources", "All time", "No grouping", "All authors", "All repositories", "Group by repository" (`route-inbox`, `route-pull-requests`). Fine as values, but "Group by repository" puts the verb in the value while Tickets says "Group by status"; Inbox says "No grouping". One pattern.
- Count in a toggle label: "Dismissed (0)" (`InboxToolbar.tsx:134`). Counts are quiet meta, not parenthesised label text.
- "2 rows" and "15 rows" meta at the toolbar end (`route-inbox`, `route-tickets`) repeat the count already in the page header.
- A trigger that hides the current state: Linear "Move to... (now: X)" puts the value in the placeholder (`LinearSection.tsx:118`) and overrides placeholder colour back to foreground (`LinearSection.tsx:115`).

#### Remove, merge or move
- Move: "Mark all read" (`InboxToolbar.tsx:151`) into the Inbox menu; it is a rare bulk action in the scan toolbar.
- Remove: the "N rows" meta on Inbox and Tickets toolbars; the page header count already decides it.
- Merge: "Dismissed (0)" with the source or time filters as a "Show dismissed" option; at 0 it decides nothing.
- Move: PR "Mine" and "Review requested" toggles and the author select into one "Show" select so the bar fits one row (`PrFilterBar.tsx:37-66`).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| MultiSelect trigger (MultiSelect:61) | 32 | outline | Chevron 12 | All sources | toolbar | SelectTrigger chevron is 16 |
| Mark all read (InboxToolbar:151) | 32 | secondary | none | Mark all read | toolbar end | bulk action in scan bar |
| Open Settings (ConnectSourceEmpty:30) | 36 | default | none | Open Settings | empty state centre | Inbox uses 32 |

### Other controls: toggles and segmented controls

Files: `components/ui/toggle.tsx`, `components/ui/toggle-group.tsx`, `modules/flow/components/FlowToolbar.tsx`, `modules/today/components/P0Card.tsx`, `modules/today/components/CountChips.tsx`, `modules/detail/components/SessionSwitcher.tsx`, `modules/board/components/StatusPillSwitcher.tsx`, `modules/board/components/SplitPaneHeader.tsx`, `modules/orchestrator/components/CentreToolbar.tsx`, `modules/settings/components/ThemeSection.tsx`, `modules/accounts/components/AccountSwitchDialog.tsx`
Captures: `route-flow.dark-1440.png`, `route-today.dark-1440.png`, `panel-APP-118.dark-1440.png`, `route-inbox.dark-1440.png`

Verdict: dense. Seven segmented controls, five looks.

#### Signs
- Toggle base hover dims the label and sinks the fill (`hover:bg-muted hover:text-muted-foreground`, toggle.tsx:9). The hover goes darker and quieter. Use the card-hover step and keep the label colour.
- `box-shadow` in the toggle transition list (toggle.tsx:9) with no shadow change; `shadow-xs` on outline (toggle.tsx:15).
- Flow speed control overrides the on state to a pressed-card fill with a muted border (`FlowToolbar.tsx:20`), while every other toggle uses the accent tint. Same control, two selected looks on `route-flow` vs `route-today`.
- Flow uses `type="multiple"` and filters the change to act as single choice (`FlowToolbar.tsx:37-51`). Use type single.
- Theme picker is three separate Toggles in a role=group at 36 (`ThemeSection.tsx:27-36`), not a ToggleGroup type single at 32; it loses radio semantics.
- Joined vs spaced: SplitPaneHeader, CentreToolbar and P0Card use joined outline items; Flow uses spacing 1; StatusPillSwitcher uses gap with custom pills (`StatusPillSwitcher.tsx:33,52`). One segmented style.
- Height patches: SessionSwitcher forces `h-7` with its own border and card fill (`SessionSwitcher.tsx:33`); CountChips zeroes padding and height (`CountChips.tsx:34,39`); StatusPillSwitcher uses `-my-2 h-auto rounded-none hover:bg-transparent hover:text-inherit` (`StatusPillSwitcher.tsx:52`).
- AccountSwitchDialog uses ToggleGroupItem as a multi-line card with `h-auto whitespace-normal text-left` (`AccountSwitchDialog.tsx:91`). That is a radio card, not a toggle.
- ToggleGroup sets `style` for the gap (toggle-group.tsx:31-38). Allowed in `components/ui/`, noted only.

### Other controls: tabs, switch, checkbox, menus, kbd

Files: `components/ui/tabs.tsx`, `components/ui/switch.tsx`, `components/ui/checkbox.tsx`, `components/ui/dropdown-menu.tsx`, `components/ui/kbd.tsx`, `modules/settings/components/SettingsSidebar.tsx`, `modules/pull-requests/components/PrDetail.tsx`, `modules/orchestrator/components/SettingsSheet.tsx`
Captures: `route-settings.dark-1440.png`, `route-pull-requests.dark-1440.png`

Verdict: good. Primitives are stock shadcn with small off-grid values; the Settings nav mixes two row kinds.

#### Signs
- Settings nav renders sections as TabsTriggers (`SettingsSidebar.tsx:64-69`, `p-2 h-auto`) and pages as ghost Buttons (`SettingsSidebar.tsx:83-87`, `font-semibold text-muted-foreground`). Row pitch differs (37 vs 35 on `route-settings`), weight differs. One row kind.
- "Accounts and usage" (tab) and "Accounts and Usage" (page) appear in the same nav (`route-settings`); the page link duplicates the left app sidebar entry.
- Tabs trigger height `h-[calc(100%-1px)]` and underline offset `bottom-[-5px]` (tabs.tsx:66,69) are off the 4px grid. Stock residue.
- TabsList default is h-9 with `p-1` and a muted fill (tabs.tsx:28); all three app uses override to `h-auto` and the line variant (`SettingsSidebar.tsx:64`, `PrDetail.tsx:144`, `SettingsSheet.tsx:71`). The default is unused.
- Switch height `h-[1.15rem]` (18.4px, switch.tsx:19) is off-grid; sm is used once (`modules/connections/components/ConnectionCard.tsx:52`) beside default switches on other cards.
- Checkbox `transition-shadow` with only a static `shadow-xs` (checkbox.tsx:14). Drop both.
- Menu and select items paint the accent tint on hover and focus (dropdown-menu.tsx:76, select.tsx:124). The contract lists the active palette row as an accent job, so this matches; option only: use the card-hover step for menus, accent for the selected item.
- Menu enter motion is stock zoom-in-95 plus slide-in-from-top-2 (dropdown-menu.tsx:43, select.tsx:78). Unslop: a fade and a few pixels of rise; zoom can go.
- Kbd is 20 tall, 11px sans, muted fill (kbd.tsx:8). Fine as a keycap; the contract makes machine values mono, so mono is an option.

### Proposed target vocabulary (suggestion only)

Files: `components/ui/button.tsx`, `components/ui/toggle.tsx`, `components/ui/input.tsx`, `components/ui/select.tsx`
Captures: all above

Verdict: dense. Today 8 variants and 11 sizes; the app needs 5 variants and 4 sizes.

#### Target
- Variants: `primary` (accent fill), `secondary` (raised: card surface plus hairline, label in text colour), `ghost` (no fill; muted at rest, text colour on hover, the 13 cancelled hovers go away), `danger` (danger fill), `link` (accent text, `h-auto p-0` built in).
- Text sizes: `sm` 28 (rows, cards, sidebar foot, inline row actions), `md` 32 (default: dialogs, forms, toolbars, page actions, empty states).
- Icon sizes: `icon-sm` 28 square (rows, panel header, input adornments), `icon-md` 32 square (toolbars, beside an md button). Option: keep `icon-xs` 24 only if a list row cannot grow to fit 28 (Playbooks, Vault, Worktree rows).
- Icon size baked into the cva per size, so no call site sets `size-*`: 12 in sm, 14 in md, 14 in icon-sm, 16 in icon-md. Spinner takes the same slot and size.
- Working state: spinner in the icon slot, label unchanged, `aria-busy` set. No "…" swap, no ASCII dots. LoadingButton becomes a `loading` prop or stays as the one wrapper.
- Icon-only: `aria-label` plus the Tooltip primitive with the same text, always.
- Order: page action rows lead with the one primary; dialog footers end with it, Cancel left. One primary per view.
- Labels: sentence case, one verb per action across screens ("Try again", "Cancel", "Open in Linear", "Remove" for detach, "Delete" for destroy).
- Controls: inputs, selects, multi-selects and toggles at 32 by default, one text size (13 for typed text is an option, 12 today), one search field with a leading 14 icon, placeholders without ellipsis.
- Segmented: one ToggleGroup look (joined outline, accent tint when on), type single for single choice.

#### Mapping
| Current | Sites | Target | Note |
| - | - | - | - |
| variant default | 62 | primary | demote extra primaries per view (Board settings Save, Connections Connect, card Resume while panel open) |
| variant secondary | 96 | secondary | visual change: inset fill becomes raised surface (option) |
| variant outline | 49 | secondary | |
| variant secondary-bordered | 7 | secondary | drops font-semibold and the px-2 compound |
| variant surface | 2 | select trigger | both are field pickers (FolderPicker:56, RepoRow:80) |
| variant ghost | 55 | ghost | quiet colour built in |
| variant destructive | 2 + 5 via dialogs | danger | |
| variant link | 11 | link | `h-auto p-0` built in |
| size default 36 | 18 | md 32 | empty-state CTAs, Back, Clear filter |
| size sm 32 | 216 | md 32 | row and card actions move to sm 28 (Tickets, Inbox rows, card Retry, Resume, Restart) |
| size xs 24 | 7 | sm 28 | |
| size lg 40 | 0 | delete | |
| size wrap | 1 | md 32 | DecisionCard options become a radio card list |
| size icon 36 | 1 | icon-md 32 | |
| size icon-sm 32 | 6 | icon-md 32 | rename only |
| size icon-compact 30x32 | 2 | icon-md 32 | |
| size icon-md 28 | 22 | icon-sm 28 | rename only |
| size icon-xs 24 | 16 | icon-sm 28 | or keep icon-xs 24 for list-row tools |
| size icon-lg 40 | 0 | delete | |
| className `hover:text-muted-foreground` | 13 | ghost | removed |
| className `h-auto p-0` on link | 9 | link | removed |
| className `h-7` (New ticket) | 1 | sm 28 | removed |
| ModalActions `[&_button]:h-auto min-h-8 whitespace-normal` | all modal buttons | md 32 | removed; shorten labels |

#### Cross-cutting
- The shadcn defaults (36 height, 16 icon, `shadow-xs`, `dark:bg-input/30`, `h-[1.15rem]`, `h-[calc(100%-1px)]`) were kept while the app moved to 32 and 12, so call sites carry the real system in className: 76 of 289 buttons and most toolbar inputs.
- "Secondary" has four looks (inset, inset plus hairline plus semibold, strong edge plus grey fill, card plus hairline). On one screen a reader cannot tell which buttons are peers.
- Same action, different face: Retry and Try again, Restart, Cancel, Back, Open in X, Delete and Remove each take two to five variant and size pairs.
- Icon size is picked per call site: 12, 14 and 16 appear inside the same button size, and the close X alone has three sizes.
- Working state is said twice (spinner plus "Saving…") on 20 buttons and once, differently, on 14 more; ASCII dots in four labels and two placeholders.
- Hover is cancelled on 13 icon buttons and inverted on the Toggle base, so the quietest controls give the least feedback.
- Primaries multiply on settings screens (one per section or card) and on the board (one per lost card), while the PR review row, where a decision lives, has none.
- Icon-only buttons are named for screen readers everywhere but for mouse users on only 11 of 47.

## Part D: Work screens (priority 4, part 1)

Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0. Paths are relative to `src/web/`. Captures are in `docs/design/taste-pass/captures/before/`. `route-board-local-inbox.light-390.png` did not exist when this audit was written. Its other three captures are pixel-identical to `route-inbox`, so the Inbox findings cover it.

### Page header pattern (title, board suffix, count, toolbar row)

Files: `modules/shell/components/PageHeader.tsx`, `modules/shell/components/TopBar.tsx`, `modules/shell/components/ShellFrame.tsx`, `modules/shell/containers/ShellContainer.tsx`, `modules/shell/domain/board-title.ts`, `components/PageHeaderCount.tsx`, `components/PageHeaderActions.tsx`, `components/GroupByToolbar.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `modules/pull-requests/components/PrFilterBar.tsx`
Captures: every `route-*` capture below in dark-1440, dark-390, light-1440 and light-390

Verdict: dense. The header itself is quiet, but at 390 px it repeats the title, and in every width it shows counts that decide nothing.

#### Signs
- Title shown twice at 390 px: `ShellFrame.tsx:136` renders `TopBar` with `pageTitle` and `ShellFrame.tsx:138` renders `PageHeader` with the same `pageTitle` right below it. That is 88 px of chrome that says "Today · Local" twice (`route-today.dark-390.png`). Drop the title from one of the two bars on mobile.
- Count "0" on a disconnected source: `ShellContainer.tsx:461-464` sends a count for pull-requests, errors and meetings even when the source is off, so "Pull Requests 0", "Errors 0" and "Meetings 0" sit next to a "Connect a source" empty state. Hide the count when the source is off or the count is 0.
- Count of nothing on Ask: `ask/containers/AskHeaderContainer.tsx:14` shows the conversation turn count ("Ask 0"). Remove it.
- The same number appears three times: the Tickets header shows "15", the sidebar shows "15" and the toolbar shows "15 rows" (`TicketsToolbar.tsx:66-70`). Inbox does the same with "2", "2" and "2 rows" (`InboxToolbar.tsx:160-164`). Keep the header count and show the toolbar figure only as "N of M" while a filter is active.
- Two numbers for one source: the Slack header shows `slack.length` (2, `ShellContainer.tsx:462`) and the sidebar Slack badge shows unread (1). Use one meaning for both.
- Calendar has no count, while every sibling page has one (`route-calendar.dark-1440.png`). This is fine. Note it only so that the fix for the 0 counts matches it.
- Placeholders end in an ellipsis: "Search inbox…" (`InboxToolbar.tsx:87`), "Search tickets…" (`TicketsToolbar.tsx:46`), "Search…" (`components/MultiSelect.tsx:97`). Change each to "Search".
- One surface, two token names: `InboxToolbar.tsx:82` paints the toolbar `bg-(surface-column)`, while `TicketsToolbar.tsx:41`, `PrFilterBar.tsx:36` and `GroupByToolbar.tsx:21` use `bg-sidebar`, an alias of the same value (`styles/globals.css:30`). Use one name.
- Mixed control looks in one toolbar: in light the "All sources" `MultiSelect` trigger (a Button with `variant="outline"`, `MultiSelect.tsx:62`) has a grey fill, while the "All time" `SelectTrigger` next to it is white (`route-inbox.light-1440.png`). Make both triggers look the same.
- The Errors group-by trigger reads "Project" (`errors/components/ErrorList.tsx:29-32`), while Tickets, PR and Inbox read "Group by status", "Group by repository" and "No grouping". Use "Group by project" and "Group by level".

#### Remove, merge or move
- Remove: the mobile `PageHeader` title row, or the `TopBar` title. The title is the same text twice, so the second copy decides nothing.
- Remove: the header count when the source is disconnected or the value is 0. A 0 beside "Connect a source" tells the user nothing new.
- Remove: the "N rows" text when no filter is active. It repeats the header count.

### Today (route-today)

Files: `modules/today/containers/TodayContainer.tsx`, `modules/today/components/Greeting.tsx`, `modules/today/components/P0Card.tsx`, `modules/today/components/CountChips.tsx`, `modules/today/components/TodayList.tsx`, `modules/today/components/EntryRow.tsx`, `modules/today/components/Agenda.tsx`, `modules/today/domain/today-view.ts`
Captures: `route-today.dark-1440.png`, `route-today.dark-390.png`, `route-today.light-1440.png`, `route-today.light-390.png`

Verdict: too dense. The screen shows the same three tickets twice, under a greeting headline that does the job the page header already does.

#### Signs
- Greeting headline: "Good afternoon" (`Greeting.tsx:9-11`, `today-view.ts:43-48`), set at `font-display` 22px semibold. The contract scopes that size to the wordmark and the first-run title. Keep the date line, or drop the block, because the header already says "Today".
- Duplicated list: `buildTodayModel` (`today-view.ts:98-103`) builds `picks` and `list` from the same `pool`. "P0" and "Top of your list" therefore render the same rows in the same order (`TodayContainer.tsx:90` and `:114`). Start the list after the picks, or drop the picks from the list.
- A filter that decides nothing: the "Linear 3" chip (`CountChips.tsx:29-44`) renders when only one source is in the pool, so selecting it changes nothing. Show the chips only when there are 2 or more sources.
- Pagination with one page: "Previous, Page 1 of 1, Next", both buttons disabled (`TodayList.tsx:41-69`). Hide the pager when `pages` is 1.
- Each row carries two chips plus an action line: the identifier chip and the column chip (`EntryRow.tsx:34-38`, chips from `p0.ts:54`) next to "Answer the agent" and the age. The column chip ("Needs Input") and the action label ("Answer the agent") say the same thing. Keep the action label and drop the column chip.
- The column label casing differs by screen: "Needs Input" here (title case), "NEEDS INPUT" on Tickets (`TicketRow.tsx:86`). Use sentence case in both places.
- An unlabeled number select: the "3" select in the P0 header (`P0Card.tsx:71-85`) has only an aria-label ("Show"). On screen it is a bare digit. Use "Top 3", or move it into a menu.
- The ToggleGroup items are semibold (`P0Card.tsx:28` `font-semibold`), while every other toggle in the app is medium (`components/ui/toggle.tsx:9`). Drop the override.
- At 390 px the layout holds. Nothing overflows, and the P0 header wraps its toggles under the title cleanly (`route-today.light-390.png`). The duplicated list doubles the scroll.

#### Remove, merge or move
- Remove: the greeting line. It is a greeting headline and decides nothing.
- Merge: "P0" and "Top of your list" into one ranked list, with the first N rows marked as P0 or set apart by a divider. Today they are the same rows twice.
- Remove: the source chip row when it has one chip. The filter cannot change the list.
- Remove: the column chip on each row. It repeats the action label.
- Remove: the pager when there is one page.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Today / This week | sm toggle | outline ToggleGroup | none | text | P0 card header, right | semibold, other toggles are medium |
| Count select | sm | SelectTrigger | chevron | "3" | P0 card header, right | no visible label |
| Source chip | sm toggle | outline ToggleGroup | source glyph (size-3) | "Linear 3" | between the lists | shown with one source |
| Previous / Next | sm | secondary-bordered | none | text | list footer, right | shown when there is 1 page |
| Join (agenda) | sm | secondary-bordered | none | "Join" | agenda row, right | none |

### Inbox (route-inbox, route-board-local-inbox)

Files: `modules/inbox/components/InboxToolbar.tsx`, `modules/inbox/components/InboxRow.tsx`, `modules/inbox/components/InboxList.tsx`, `components/ui/item.tsx`
Captures: `route-inbox.dark-1440.png`, `route-inbox.dark-390.png`, `route-inbox.light-1440.png`, `route-inbox.light-390.png`, `route-board-local-inbox.dark-1440.png`, `route-board-local-inbox.dark-390.png`, `route-board-local-inbox.light-1440.png`

Verdict: too dense. Each row has four action buttons that are always visible, and at 390 px the toolbar of eight controls takes four rows before the first item.

#### Signs
- Four buttons that are always visible on each row: Allow, Dismiss, Promote and the more button (`InboxRow.tsx:202-221`). At 390 px three of them stay as icon buttons and squeeze the title to about 140 px, so it wraps to 3 lines (`route-inbox.dark-390.png`). Keep one primary action visible and move the rest to hover and the menu.
- A toolbar that stacks into noise at 390 px: search, sources, range, Unread only, Dismissed (0), grouping, Mark all read and the row count wrap to 4 rows, about 170 px (`InboxToolbar.tsx:82-165`, `route-inbox.light-390.png`). Move range, grouping and Dismissed behind one "Filters" menu on narrow widths.
- A count in a label: "Dismissed (0)" (`InboxToolbar.tsx:134`). Hide the count at 0, or show the count as quiet text, not in parentheses.
- "Mark all read" is `variant="secondary"` with a fill (`InboxToolbar.tsx:151-158`), while every other toolbar control is outline. When disabled it looks like a ghost button.
- Unread is signalled twice: the title turns semibold (`InboxRow.tsx:148`) and an accent dot shows (`InboxRow.tsx:179-184`). The contract job list names the dot, so keep the dot and drop the bold.
- Two dots per row with different meanings: the priority dot next to the source glyph (`InboxRow.tsx:131-137`) and the unread dot near the age. At 390 px both sit inside about 30 px of the title.
- The selected row has a 2 px accent frame (`components/ui/item.tsx:47`, inset shadow plus border) and shows on page load with no user action (`route-inbox.dark-1440.png`, the APP-140 row). The Tickets selection uses a 1 px accent border (`components/ListItemRow.tsx:47`). Use one selection treatment, and do not select a row on load.
- The expanded row dumps raw metadata as `key: value` badges (`InboxRow.tsx:240-247`). That is a debug view. Move it behind a Details disclosure.
- The identifier and type label are mono caps with `min-w-16` (`InboxRow.tsx:152-158`). This is fine at 1440 px, but at 390 px it costs one of the three title lines.
- The board-scoped route renders the same view, and its title "Inbox · Local" matches the page route. No separate defect.

#### Remove, merge or move
- Move: Dismiss and Promote to hover at 1440 px and to the row menu at 390 px. Allow is the one decision a row asks for.
- Move: range, grouping and the Dismissed toggle into a "Filters" popover at 390 px. They do not change what most visits do.
- Remove: the bold unread title. The accent dot already marks unread.
- Move: the expanded `key: value` metadata badges behind a Details disclosure.
- Remove: "(0)" from Dismissed and "2 rows" when no filter is active.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Unread only / Dismissed (N) | sm toggle | outline | none | text | toolbar | count in parentheses |
| Mark all read | sm | secondary (filled) | none | text | toolbar | filled among outline controls |
| Allow | sm, icon-compact at 390 | secondary | Check (size-3) | "Allow" | row, right | always visible |
| Dismiss | sm, icon-compact at 390 | secondary | X (size-3) | "Dismiss" | row, right | always visible |
| Promote | sm, hidden at 390 | secondary | ArrowUp (size-3) | "Promote" | row, right | always visible at 1440 |
| Row actions | icon-compact | secondary | MoreHorizontal (size-3) | none | row, far right | none |
| Expanded actions | sm | secondary | none | text | expanded row | duplicate the row buttons |

### Ask (route-ask)

Files: `modules/ask/views/AskView.tsx`, `modules/ask/components/AskComposer.tsx`, `modules/ask/components/AskSuggestions.tsx`, `modules/ask/components/AskClearButton.tsx`, `modules/ask/containers/AskHeaderContainer.tsx`
Captures: `route-ask.dark-1440.png`, `route-ask.dark-390.png`, `route-ask.light-1440.png`, `route-ask.light-390.png`

Verdict: good. The screen is sparse; the only noise is a header count, a disabled Clear button and a permanent privacy block.

#### Signs
- Count of nothing: "Ask 0" is the turn count (`AskHeaderContainer.tsx:14`). Remove it.
- A disabled Clear button on an empty conversation (`AskClearButton.tsx:10-16`, `route-ask.light-390.png`). Hide it until there is a turn.
- A permanent "Privacy" block with a bold title above the composer (`AskView.tsx:17-23`). It takes 3 lines at 390 px. Make it one muted line under the textarea, or show it until the first send.
- In light, the disabled Send button is a pale accent fill (`AskComposer.tsx:40-48`, `route-ask.light-390.png`). It reads as a second accent element beside the active sidebar row. This is the primary disabled state, so note it only.
- Send overrides the primary weight with `font-semibold` (`AskComposer.tsx:42`).
- The suggestions are `secondary-bordered` buttons with sentence-case questions and no trailing "?" (`AskSuggestions.tsx:3-6`). This is fine.
- At 390 px the layout holds: the suggestions stack and the composer pins to the bottom.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Suggestion | sm | secondary-bordered | none | question | top of body | none |
| Clear | sm | secondary-bordered | none | "Clear" | page header, right | shown when disabled |
| Send | sm | default (primary) | Send (size-3.5) | "Send" | composer, right | semibold override, icon 3.5 while row icons are 3 |

### Tickets (route-tickets)

Files: `modules/tickets/components/TicketRow.tsx`, `modules/tickets/components/TicketsList.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `components/ListItemRow.tsx`, `components/ListGroup.tsx`, `components/badges/LinearStateChip.tsx`
Captures: `route-tickets.dark-1440.png`, `route-tickets.dark-390.png`, `route-tickets.light-1440.png`, `route-tickets.light-390.png`

Verdict: too dense. Each row shows status three times and adds two chips that are identical on every row, plus up to three buttons that are always visible.

#### Signs
- Status shown three times when grouped by status: the group header "Todo", the leading Linear state chip "Todo" (`TicketRow.tsx:48`) and the column chip "TO DO" (`TicketRow.tsx:85-87`).
- An uppercase label: `COLUMN_LABELS[card.column].toUpperCase()` (`TicketRow.tsx:86`). Use sentence case from `COLUMN_LABELS`.
- Two spellings of one state on one row: "Todo" (Linear) next to "TO DO" (Dispatch column).
- Chips that decide nothing: "Cycle 14" (`TicketRow.tsx:79-81`) and "APP" (`TicketRow.tsx:82-84`) are identical on all 15 rows. Group by cycle and Group by team already exist in the toolbar (`TicketsToolbar.tsx:23-30`).
- The priority chip spells the label out ("High priority", `TicketRow.tsx:70-78`) at 1440 px, but is a bare dot at 390 px (`TicketRow.tsx:49-56`). The dot alone works at both widths.
- Up to three buttons that are always visible: Start, Done and Open in Linear (`TicketRow.tsx:88-133`). Their count varies by row (3, 2 or 1), so the chip block ends at a different x on each row and the chips form a ragged column (`route-tickets.dark-1440.png`).
- At 390 px the titles truncate to 3 to 10 characters: "Move web…", "Cap …", "Add…" (`route-tickets.dark-390.png`). The state chip, priority dot, identifier, column chip and three icon buttons take the rest of the width.
- In light, the Todo and Backlog state chips nearly disappear: grey text on a near-white fill (`route-tickets.light-1440.png`). In dark the same chip is a white fill. The chip therefore weighs differently per theme. Check `stateChipColor` in light.
- The first row is selected on load with an accent border (`route-tickets.dark-1440.png`, APP-140).
- The group count badge sits at the far right edge, about 1150 px from the group title at 1440 px (`components/ListGroup.tsx:28`, `CollapsibleSection.tsx:37-38`). Put it next to the title.

#### Remove, merge or move
Proposal for the chips on each row. One rule: a chip is visible only when it can differ between two visible rows and does not repeat the active group.

| Chip | Keep? | Why |
|-|-|-|
| Identifier (APP-133, mono) | Keep | It names the ticket and is the search key |
| Priority | Keep as a dot only, in the leading slot at every width, label in `title` | Priority varies per row; the words "High priority" add width, not information |
| Linear state | Keep, but hide it when Group by status is active | It repeats the group header |
| Dispatch column | Merge into the state chip: show it only when it says something Linear does not (Needs input, Agent done, Inbox, Parked), in sentence case | "TO DO" next to "Todo" and "IN REVIEW" next to "In Review" repeat the state |
| Cycle | Move to the ticket panel; show it on the row only when the visible rows span more than one cycle | "Cycle 14" is the same on all 15 rows |
| Team key | Move to the ticket panel; show it on the row only when the visible rows span more than one team | "APP" is the same on all 15 rows, and the identifier already starts with it |

- Move: Done and Open in Linear to hover at 1440 px and to a row menu at 390 px. Keep Start visible, because it is the one next action for a Todo row. A click on the row already opens the ticket.
- Merge: the Dispatch column chip into the state chip, as in the table.
- Remove: the "15 rows" text when no search is active (see Page header).

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Start | sm | secondary | Play (size-3) | "Start", none at 390 | row, right | only on some rows, so the chips shift |
| Done | sm | secondary | Check (size-3) | "Done", none at 390 | row, right | always visible |
| Open in Linear | sm | secondary | ExternalLink (size-3) | "Open in Linear", none at 390 | row, far right | always visible; at 390 the icon-only button is sm (h-8, px-2.5), while Inbox icon buttons are icon-compact (h-8, w-7.5) |
| Group by | sm | SelectTrigger | chevron | "Group by status" | toolbar | none |

### Pull Requests (route-pull-requests)

Files: `modules/pull-requests/components/PrFilterBar.tsx`, `modules/pull-requests/components/PrRow.tsx`, `modules/pull-requests/components/PrNoSelection.tsx`, `modules/pull-requests/components/PrEmpty.tsx`, `components/ConnectSourceEmpty.tsx`
Captures: `route-pull-requests.dark-1440.png`, `route-pull-requests.dark-390.png`, `route-pull-requests.light-1440.png`, `route-pull-requests.light-390.png`

Verdict: dense. With GitHub off, the screen shows five filters and a "Select a pull request" hint, and neither can do anything.

#### Signs
- Filters on a disconnected source: Mine, Review requested, All authors, All repositories and Group by repository (`PrFilterBar.tsx:36-122`) take 2 rows at 1440 px, inside a 480 px list pane, above "GitHub is not connected". Hide the toolbar until the source is connected.
- A detail hint with nothing to select: "Select a pull request. Use j and k to move" (`PrNoSelection.tsx:8-16`) shows while the list is empty and disconnected. Errors hides its hint in the same state (`errors/containers/ErrorsContainer.tsx:134`). Do the same here.
- A sparkle for AI: the per-row "Review with Claude" button uses `Sparkles` (`PrRow.tsx:61`). Use a plain icon that names the action, or a text label.
- Inverted hierarchy in the empty state: the title "Connect a source" is muted 13px and the description is foreground 15px (`components/ConnectSourceEmpty.tsx:23-27`). Swap them, or drop the title.
- At 390 px the five filters wrap to 2 rows of chips above the empty state (`route-pull-requests.dark-390.png`).
- The rows (not seeded here) put the repo, number, age and author on one detail line plus a chip row (`PrRow.tsx:28-47`). This is not visible in the captures, so it is not judged.

#### Remove, merge or move
- Remove: the filter bar while GitHub is disconnected. No filter can change an empty list.
- Remove: the "Select a pull request" hint while the list is empty.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Mine / Review requested | sm toggle | outline | none | text | toolbar | shown when disconnected |
| Author, Repository, Group by | sm | SelectTrigger | chevron | text | toolbar | shown when disconnected |
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state | none |
| Review with Claude | icon-xs | secondary | Sparkles | none (aria-label) | row, right | sparkle icon; icon-xs while other row buttons are sm |

### Errors (route-errors)

Files: `modules/errors/components/ErrorList.tsx`, `modules/errors/containers/ErrorsContainer.tsx`, `components/GroupByToolbar.tsx`, `components/ConnectSourceEmpty.tsx`
Captures: `route-errors.dark-1440.png`, `route-errors.dark-390.png`, `route-errors.light-1440.png`, `route-errors.light-390.png`

Verdict: good. One stray control and the shared empty-state issues.

#### Signs
- A group-by control on a disconnected source: the "Project" select (`ErrorList.tsx:48-52`) renders above "Sentry is not connected". Hide it until connected.
- The group-by label is bare "Project" (`ErrorList.tsx:29-32`). Other pages say "Group by …".
- The Sentry glyph is on every row (`ErrorList.tsx:88`) of a page that shows only Sentry. It decides nothing. Remove it on this page.
- The partial-result notice is semibold muted text (`ErrorList.tsx:53-58`). Use regular weight, or the `Alert` muted variant that Ask uses.
- The "Assigned" chip uses the accent tone (`ErrorList.tsx:97`). That is not on the contract accent job list, which is interactive or selected only. Use neutral.
- The same empty-state hierarchy inversion as PR (`ConnectSourceEmpty.tsx:23-27`).
- At 1440 px the detail pane is blank when disconnected (correct), but this differs from PR, which shows a hint in the same state.
- At 390 px nothing overflows.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Group by | sm | SelectTrigger | chevron | "Project" | toolbar | no "Group by" prefix; shown when disconnected |
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state | none |

### Meetings (route-meetings)

Files: `modules/meetings/components/MeetingsEmpty.tsx`, `modules/meetings/containers/MeetingsContainer.tsx`, `modules/meetings/components/MeetingList.tsx`
Captures: `route-meetings.dark-1440.png`, `route-meetings.dark-390.png`, `route-meetings.light-1440.png`, `route-meetings.light-390.png`

Verdict: dense. Two filled accent buttons for the same action sit on an empty screen.

#### Signs
- Multiple accent fills: the header "From meeting notes" (`MeetingsContainer.tsx:74-79`, size sm, primary) and the empty-state "From meeting notes" (`MeetingsEmpty.tsx:14`, default size, primary) are both visible at once, at two different heights.
- A count of 0 in the header (see Page header).
- An empty state with its own layout: the copy is vertically centred in the viewport (`MeetingsEmpty.tsx:9`), while PR and Errors put theirs at the top with `py-12` (`ConnectSourceEmpty.tsx:21`). It has no title, only a muted sentence.
- The group meta has a "Granola" or "Pasted" chip on every group (`MeetingList.tsx:32-34`). It decides nothing when every group comes from one feed. Not seeded, so not judged visually.
- The Meetings glyph is on every row of a meetings-only page (`MeetingList.tsx:45`).
- At 390 px the header button fills a third of the header row next to the title. Nothing overflows.

#### Remove, merge or move
- Remove: the header button while the empty state shows its own button, or the reverse. One action, one button.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| From meeting notes | sm | default (primary) | none | "From meeting notes" | page header, right | duplicate of the empty-state button |
| From meeting notes | default (h-9) | default (primary) | none | "From meeting notes" | empty state, centre | duplicate, different size |

### Calendar (route-calendar)

Files: `modules/calendar/components/CalendarOff.tsx`, `modules/calendar/components/CalendarAgenda.tsx`, `modules/calendar/components/AgendaRow.tsx`
Captures: `route-calendar.dark-1440.png`, `route-calendar.dark-390.png`, `route-calendar.light-1440.png`, `route-calendar.light-390.png`

Verdict: good. Only the empty-state shape differs from its siblings.

#### Signs
- A third empty-state layout: the copy is vertically centred with no title (`CalendarOff.tsx:11-17`), while PR and Errors use `ConnectSourceEmpty` with a "Connect a source" title at the top. Use `ConnectSourceEmpty`.
- Copy: "Calendar is off. Connect it in Settings." beside an "Open Settings" button says Settings twice. "Calendar is off" plus the button is enough.
- An agenda row (not seeded) mixes a warning chip, Join and "Prepare with agent" (`AgendaRow.tsx:48-63`). That is two buttons, under the threshold of three. Not judged visually.
- At 390 px nothing overflows.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state, centre | none |
| Join | sm | secondary | none | "Join" | agenda row, right | Today's Join is secondary-bordered |
| Prepare with agent | sm (LoadingButton) | secondary | Spinner when busy | text | agenda row, right | none |

### Slack (route-slack)

Files: `modules/slack/components/SlackList.tsx`, `shared/slack-rows.ts` (repository root `src/`), `components/ListItemRow.tsx`, `components/ListGroup.tsx`
Captures: `route-slack.dark-1440.png`, `route-slack.dark-390.png`, `route-slack.light-1440.png`, `route-slack.light-390.png`

Verdict: dense. Every row repeats its author in a chip and its group in an accent chip, and every row says "Not classified".

#### Signs
- A chip that repeats the row title: "From Marco Rossi" (`src/shared/slack-rows.ts:65`), shown under the bold "Marco Rossi" title (`SlackList.tsx:67`). Remove it. The narrow view already drops it (`SlackList.tsx:73`).
- Accent chips that repeat the group header: "DM" sits inside the "Direct messages" group, and "Mention" sits inside a channel group on a page that shows only mentions and DMs ("No Slack mentions or DMs yet", `SlackList.tsx:50`). Each chip is identical within its group, so it decides nothing. The contract names these chips as accent consumers, so removing them is an OPTION for the contract owner.
- Multiple accent fills on one screen: the Mention and DM chips, the unread dot and the active sidebar row (`route-slack.light-1440.png`).
- "Not classified" on every row (`src/shared/slack-rows.ts:44-46`, rendered as `detail` at `SlackList.tsx:69`). It states that a value is missing. Show the line only when a relevance reason exists.
- The Slack glyph is on every row of a Slack-only page (`SlackList.tsx:66`).
- The Slack-off empty state puts the whole sentence in `EmptyTitle`, in muted semibold (`SlackList.tsx:39-48`). That is a fourth empty-state shape.
- Detail placeholder copy: "Pick a message to see it here." (1440 px right pane). Other pages say "Select a …".
- At 390 px the layout holds: the author chip drops, and the Mention and DM chips plus the age fit.

#### Remove, merge or move
- Remove: the "From {author}" chip. It repeats the row title.
- Remove: the "Not classified" detail line when there is no reason.
- Remove (OPTION, contract change): the DM and Mention chips inside groups that already say Direct messages or #channel.
- Remove: the source glyph on each row.

#### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open Settings (Slack off) | default (h-9) | default (primary) | none | "Open Settings" | empty state | title-only empty state, unlike its siblings |

### Cross-cutting

- Four empty-state shapes for one job: `ConnectSourceEmpty` (top, muted title over foreground body: PR, Errors, Tickets), a centred div with no title (`MeetingsEmpty.tsx:9`, `CalendarOff.tsx:11`), a title-only `Empty` (`SlackList.tsx:39`) and `DetailPlaceholder` (`components/DetailPaneBody.tsx:35`). Use one component with the title in foreground and the body muted.
- Unread is signalled twice on every list row: semibold title plus accent dot (`ListItemRow.tsx:56` and `:73`, `InboxRow.tsx:148` and `:179`). Keep the dot, which is on the contract job list.
- Two selection treatments: `Item` `selected` is a 2 px accent frame (`components/ui/item.tsx:47`, Inbox), and `ListItemRow` is a 1 px accent border (`ListItemRow.tsx:47`, Tickets, PR, Errors, Slack, Meetings). Inbox and Tickets also select their first row on load, so an accent frame shows before the user does anything.
- Source glyph on every row of a single-source page: Errors, Slack, Meetings. It decides nothing there. Keep it on Today and Inbox, where sources mix.
- Counts repeated: page header count, toolbar "N rows", sidebar badge and group badge. On disconnected sources the header shows "0". Header count plus a filter-only "N of M" is enough.
- Toolbars appear on a disconnected source (PR, Errors) and stack 2 to 4 rows deep at 390 px (Inbox, PR). Hide them until there is data, and move secondary filters behind one menu on narrow widths.
- Ellipsis placeholders in every search field ("Search inbox…", "Search tickets…", "Search…").
- Two accent rows in the sidebar on every capture: the current page and the current board ("Today" and "Local", `route-today.light-1440.png`). The sidebar is outside this area, but the second fill competes with every accent on these screens. Flag it to the sidebar section.
- Rows with three or more buttons that are always visible: Inbox (Allow, Dismiss, Promote, more) and Tickets (Start, Done, Open in Linear). Both should keep one visible next action and move the rest to hover and a menu.
- Icon-only row buttons differ in size: Tickets uses `sm` (h-8, px-2.5) and Inbox uses `icon-compact` (h-8, w-7.5). PR uses `icon-xs` (size-6).
- Column labels are cased three ways: title case on Today ("Needs Input"), upper case on Tickets ("NEEDS INPUT") and Linear's own casing ("Todo"). Use sentence case from `COLUMN_LABELS` everywhere.

## Part E: System screens (priority 4, part 2)

Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0. Paths are relative to `src/web/`. Captures are in `docs/design/taste-pass/captures/before/`. Light 390 captures do not exist for `route-board-local-settings`, `route-board-orc-dashboard` and `route-board-orc-orchestrator`; their other three captures were used. No capture shows the 390 sidebar sheet or the 56 px collapsed rail, so those findings come from code. The page header count and the 390 double title are also covered in `d-work-screens.md`; they are repeated here only where a system page adds a new case.

Where the design contract or `docs/standards/orchestration-ui-spec.md` requires a look (the tracked wordmark, uppercase dashboard and band labels, the dot grid, the glow on the current node, the red and amber tints), the fix is written as an OPTION, because it needs a contract or spec change first.

### Sidebar (nav sections, wordmark, counts, boards list, status lines, New ticket, collapse, Settings)

Files: `modules/shell/components/AppSidebar.tsx`, `modules/shell/components/NavRow.tsx`, `modules/shell/components/NavIcon.tsx`, `modules/shell/components/SidebarBoards.tsx`, `modules/shell/components/SidebarBoardRow.tsx`, `modules/shell/components/SidebarOrchestratorRow.tsx`, `modules/shell/components/SidebarDashboards.tsx`, `modules/shell/components/SidebarFooterActions.tsx`, `modules/shell/components/SyncStatus.tsx`, `modules/accounts/components/UsageChip.tsx`, `components/Wordmark.tsx`, `components/ui/sidebar.tsx`, `shared/nav-items.ts`
Captures: the sidebar of every `route-*.dark-1440.png` and `route-*.light-1440.png`, in particular `route-accounts`, `route-board-orc-orchestrator`, `route-dashboard.light-1440.png`, `route-settings`, `route-flow`

Verdict: dense. Every row earns its place, but the chrome around the rows (tracked caps, brand colours, two active rows, a five-part footer) is louder than the content and pushes the board rows below the fold.

#### Signs
- Uppercase tracked section labels: HOME, SOURCES, SYSTEM at `AppSidebar.tsx:103`, BOARDS at `SidebarBoards.tsx:52`, DASHBOARDS at `SidebarDashboards.tsx:33`. Sentence case, `font-medium`, no tracking. OPTION: the contract record of 2026-10-17 names `tracking-label` for "uppercase and small labels".
- Tracked uppercase wordmark: `Wordmark.tsx:7` (`tracking-(tracking-display)`, 0.18em) and `Wordmark.tsx:11` ("DISPATCH"). OPTION: "Dispatch" in sentence case at zero tracking; needs a contract change to the `wordmark` row.
- Coloured brand icons in navigation: `NavIcon.tsx:53-61` paints the Linear, GitHub, Sentry, Granola, Calendar and Slack marks in their `src-*` colour (`nav-items.ts:26`, `:44`, `:50`, `:56`, `:62`, `:69`). Six hues in one column, next to monochrome lucide icons. Render the marks in `text-muted-foreground` like the other icons.
- `Badge` used as an icon tinter: `NavIcon.tsx:55-58` wraps the icon in a `Badge` with `h-auto border-0 bg-transparent p-0` to reuse `stateColor`. Drop the wrapper when the colour goes.
- Two active rows on one screen: on Flow, Vault, Archive, Settings and every non-board page the page row and the board row "Local" both carry the accent tint (`route-flow.light-1440.png`, `route-settings.dark-1440.png`). `SidebarBoardRow.tsx:31` sets `isActive={item.selected}` with the same fill as `NavRow.tsx:8`. Mark the selected board with text weight or a check, keep the tint for the current page.
- Board rows have no icon slot: `SidebarBoardRow.tsx:36` starts the label at the row edge, so "Orchestrated" and "Local" start 24 px left of "Today" and "Vault" (x 16 against x 40 in every 1440 capture). Give board rows the same 16 px icon column, or indent the label.
- Active fill written as a colour formula: `NavRow.tsx:8` repeats `color-mix(in_srgb,var(accent)_16%,var(surface-column))` twice in a class string. Use the `accent-soft` token the contract defines for this.
- Footer pushes the Boards list out of view: sync line (32 px) + usage chip (28 px) + New ticket (28 px) + collapse row (28 px) + Settings (32 px) + gaps is about 180 px (`SidebarFooterActions.tsx:37-87`). At 1440 by 900 the "Add orchestrator" sub row under Local is clipped in every dark capture and shows only in `route-dashboard.light-1440.png`, where the usage chip is absent.
- Collapse control on its own row: `SidebarFooterActions.tsx:51-64` spends a full 28 px row on one right-aligned icon (`route-accounts.dark-1440.png` y 842). Move it into the sidebar header beside the wordmark.
- Two status lines in two looks: the sync line is plain text with a dot (`SyncStatus.tsx:37`), the usage line is an outlined button with a dot (`UsageChip.tsx:42-53`). They read as one kind of fact. Render both as the same muted row; keep the usage row a button only through its hover.
- Status text in a different size than nav rows: `SyncStatus.tsx:37` uses `text-sm font-medium`, nav rows use `text-base` (`NavRow.tsx:8`). One size for the column.
- New ticket built from overrides: `SidebarFooterActions.tsx:45` overrides `bg`, `shadow`, `font-semibold`, `h-7` and both dark variants of the outline Button. CLAUDE.md rule 12 asks for a `cva` variant (the `surface` variant in `components/ui/button.tsx` already exists).
- Same count twice: on the ORC board the row "Orchestrated 9" and the sub row "Orchestrator 9" show the same accent badge (`SidebarBoardRow.tsx:40`, `SidebarOrchestratorRow.tsx:74`, `route-board-orc-orchestrator.dark-1440.png`). Show the count on one of them.
- Three count styles in one column: accent badge (Inbox 2, Slack 1, board rows), neutral badge (Tickets 15, `NavRow.tsx:73` with `neutral`), and plain muted text for running loops (`SidebarBoardRow.tsx:45`). Pick one quiet style; keep the accent only for "needs you".
- Dashboards section repeats the board list: `SidebarDashboards.tsx:42-48` renders the same `SidebarBoardRow` names and attention badges a second time below Boards. Move the dashboard link into the board row (a sub row like Orchestrator) or into the command palette only.
- Sub row geometry from shadcn defaults: `sidebar.tsx:644` (`mx-3.5`, `px-2.5`, `translate-x-px`). Off the 4 px rhythm; align the sub row to the icon column.

#### Remove, merge or move (only for dense and too dense)
- Merge: the sync line and the usage chip into one status block with one look. Two styles for two facts of the same kind decide nothing extra.
- Move: the collapse button into the sidebar header. A full footer row for one icon costs a board row.
- Remove: the Dashboards group in the expanded sidebar. It repeats the board names and counts; reach the dashboard from the board's sub row or the palette.
- Remove: the attention badge on the board row when the Orchestrator sub row shows the same number.
- Remove: brand colour on the source icons. The label already names the source, so colour decides nothing.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Nav row | sidebar `default` (h-8) | SidebarMenuButton | lucide or brand mark (16) | page name | content | brand marks coloured, others muted |
| Board row | h-8 | SidebarMenuButton | none | board name | Boards group | no icon slot, labels misalign |
| Orchestrator sub row | sub button md | SidebarMenuSubButton | state glyph (16) | "Orchestrator" / "Add orchestrator" | under selected board | indented by shadcn defaults |
| Create board | h-8 | SidebarMenuButton | Plus (16) | "Create board" | end of Boards | none |
| Boards group trigger | h-auto | SidebarGroupLabel button | ChevronDown | "BOARDS" | group head | uppercase tracked |
| Usage chip | sm, `h-7` override | outline + overrides | dot | usage text | footer | outlined, sync line is not |
| New ticket | sm, `h-7` override | outline + overrides | Plus (16, stroke 2) | "New ticket" | footer | overrides instead of variant; stroke 2, other icons default |
| Collapse sidebar | icon-md (28) | ghost | PanelLeftClose (16) | icon only | footer, own row, right | row of its own |
| Settings | h-8 | SidebarMenuButton | Settings (16) | "Settings" | footer bottom | none |

### App shell and page header

Files: `modules/shell/components/ShellFrame.tsx`, `modules/shell/components/PageHeader.tsx`, `modules/shell/components/TopBar.tsx`, `modules/shell/components/BottomBar.tsx`, `components/PageHeaderCount.tsx`, `modules/accounts/containers/AccountChipContainer.tsx`, `modules/vault/containers/VaultContainer.tsx`, `modules/archive/containers/ArchiveContainer.tsx`
Captures: every `route-*.dark-390.png` and `route-*.light-390.png`; header row of every 1440 capture

Verdict: dense. The header row is calm at 1440, but the system pages add counts that decide nothing and the 390 layout stacks three bars.

#### Signs
- Title twice at 390: `ShellFrame.tsx:136` (TopBar) and `ShellFrame.tsx:138` (PageHeader), for example "Accounts and Usage" twice in `route-accounts.dark-390.png`, "Settings" twice in `route-settings.dark-390.png`. Keep one.
- Count that contradicts the page: Accounts shows "1" (`AccountChipContainer.tsx:114`) above the text "No accounts added yet" (`route-accounts.dark-1440.png`). The count includes the Default login.
- Zero counts on system pages: "Vault 0" (`VaultContainer.tsx:112`), "Archive · Local 0" (`ArchiveContainer.tsx:91`). The empty state below already says it. Hide a 0.
- Header count repeats the list length one line below: Playbooks 8 (`playbooks/containers/PlaybooksContainer.tsx:107`), Workspaces 7 plus the Worktrees section badge 7 (`workspaces/components/WorkspaceSection.tsx:29`).
- Chrome stack at 390: TopBar 44 + PageHeader 44 + BottomBar 64 (`BottomBar.tsx:35`) leave about 690 px of 844 for content. Removing the duplicate title gives back 44 px.
- Bottom bar Orchestrator badge on a board with no orchestrator: `route-orchestrator.dark-390.png` shows "1" on the Orchestrator tab for Local, while the page says "This board has no orchestrator". `BottomBar.tsx:41` badges any `needsYouCount > 0`. Use the orchestrator needs-you count only.

#### Remove, merge or move (only for dense and too dense)
- Remove: the PageHeader title row at 390 (or the TopBar title). Same text twice.
- Remove: header counts of 0 and the Accounts count. A count that reads 1 next to "No accounts added yet" misleads.
- Remove: the Worktrees section badge when the header shows the same total.

### Accounts and usage (route-accounts, route-settings-accounts)

Files: `modules/accounts/components/AccountsList.tsx`, `modules/accounts/components/AccountRow.tsx`, `modules/accounts/components/ChainPanel.tsx`, `modules/accounts/components/ChainRow.tsx`, `modules/accounts/components/ChainSettings.tsx`, `modules/accounts/components/RunningSessionsList.tsx`, `components/NumberSettingSection.tsx`, `modules/settings/components/UsageThresholdsSection.tsx`, `modules/settings/components/SettingsSidebar.tsx`
Captures: `route-accounts.dark-1440.png`, `route-accounts.light-1440.png`, `route-accounts.dark-390.png`, `route-accounts.light-390.png`, `route-settings-accounts.dark-1440.png`, `route-settings-accounts.light-1440.png`, `route-settings-accounts.dark-390.png`, `route-settings-accounts.light-390.png`

Verdict: too dense. Three accent fills compete on one screen, every control has a paragraph under it, and the usage settings live on two pages under two spellings.

#### Signs
- Three accent fills on one screen: "Add account" (`AccountsList.tsx:55-62`), "Save threshold" (`ChainSettings.tsx:70-86`) and "Save hysteresis" (`ChainSettings.tsx:88-104`). The two Saves are accent because `NumberSettingSection.tsx:61-68` passes no variant and `Button` defaults to the accent `default` variant. Keep "Add account" as the one primary; make the Saves `outline`.
- One Save per number field: two inline Save buttons for two related numbers (threshold and hysteresis). One "Save" for the chain settings group.
- Helper paragraph under every control: intro (`AccountsList.tsx:50-54`), empty line (`:76-83`), chain help, terms text (`ChainSettings.tsx:61-66`), threshold hint (`:75`), hysteresis hint (`:93`). Six paragraphs of muted text in one column. Keep the terms text; move the two hints into a tooltip or the field description shown on focus.
- Intro and empty state say the same thing twice: "The Default account is your own login on this Mac" (`AccountsList.tsx:51-53`) and "Default follows your home login" (`:80-82`). Keep one.
- Two accent badges with one meaning: "Active" (`AccountRow.tsx:87`) on the account card and "In use" (`ChainRow.tsx:47`) on the chain row, both for the same Default login. One mark.
- The Default login is listed twice: the account card "Not signed in, Default (your home login)" and the chain row "Default" sit 100 px apart (`route-accounts.dark-1440.png`). With one account, the chain list adds nothing.
- Content starts flush under the header: the first line sits 16 px below the 52 px header with the button top-aligned to the paragraph (`route-accounts.dark-1440.png` y 68). Give the intro row the same top rhythm as other pages.
- Two places, two spellings: nav row "Accounts and Usage" (`nav-items.ts:30`) and settings section "Accounts and usage" (`SettingsSidebar.tsx:35`), with different icons (Users at `SettingsSidebar.tsx:46`, Gauge at `:35`). Sentence case "Accounts and usage" everywhere; one icon.
- Settings card title with an icon: `UsageThresholdsSection.tsx:73-74` puts a Gauge icon before "Usage thresholds". No other settings card on the page needs one. Drop it.
- Save sits outside its card: "Save thresholds" and "Reset to defaults" are below the card (`UsageThresholdsSection.tsx:115-131`), while board settings put Save inside the card footer (`boards/components/BoardSettingsSection.tsx:51`). One placement.
- Field help under every threshold: five inputs, five two-line hints (`route-settings-accounts.dark-1440.png`). The card description already says what the numbers mean. Keep the hints for the two limit fields only.
- Repeated toggle per session row: "Pin to account" switch with its own label on every running session (`RunningSessionsList.tsx:103-114`). Move it into a row menu.
- Unit in the label: "Move threshold (percent)", "Hysteresis (points)", "Warning (%)". Two unit styles on related pages. Pick "(%)".

#### Remove, merge or move (only for dense and too dense)
- Merge: "Save threshold" and "Save hysteresis" into one outline "Save" for the group. Two buttons for one decision.
- Remove: the empty-registry sentence (`AccountsList.tsx:75-84`) or the intro. They repeat each other.
- Remove: one of "Active" and "In use". Both mark the same login.
- Move: the threshold and hysteresis hints behind a help tooltip. They explain a rarely changed number.
- Move: "Pin to account" into a per-row menu. It is a rare override, not a scan fact.
- Merge: Settings, Accounts and usage into the Accounts page (or the reverse). The user has to know two places for one subject.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Add account | sm | default (accent) | none | "Add account" | top right of intro | `px-4` override |
| Save threshold | sm | default (accent) | none | "Save threshold" | inline after input | second accent fill |
| Save hysteresis | sm | default (accent) | none | "Save hysteresis" | inline after input | third accent fill |
| Switch now | sm | secondary | none | "Switch now" | below settings | secondary, Saves are accent |
| Chain move up/down | icon-xs | ghost | ArrowUp/ArrowDown (12) | icon only | chain row right | none |
| Save thresholds | sm | default (accent) | none | "Save thresholds" | below card | outside card |
| Reset to defaults | sm | outline | none | "Reset to defaults" | beside Save | none |

### Playbooks (route-playbooks)

Files: `modules/playbooks/components/PlaybookRow.tsx`, `modules/playbooks/components/PlaybooksList.tsx`, `modules/playbooks/containers/PlaybooksContainer.tsx`
Captures: `route-playbooks.dark-1440.png`, `route-playbooks.light-1440.png`, `route-playbooks.dark-390.png`, `route-playbooks.light-390.png`

Verdict: good. A plain list with one accent action; two small signs.

#### Signs
- Names in bold mono: `PlaybookRow.tsx:27` sets `font-mono font-semibold`. "Review a pull request" and "Write code directly" are prose names, not identifiers. Body font, `font-medium`.
- Edit icon repeats the row click: the row opens the editor (`PlaybookRow.tsx:24`) and the Pencil button does the same (`:41-49`). Remove the Pencil.
- Three icons on every row: Copy, Pencil, Trash at full opacity on all eight rows. Show them on row hover and focus, or move Duplicate and Delete into a row menu.
- Rows inset 8 px from the column edge: `Item` `p-2` (`PlaybookRow.tsx:23`) puts the names at x 505 while the page column starts at x 496. Align with the other System pages.
- Loading text in semibold: `PlaybooksList.tsx:33` (`text-sm font-semibold`). Other pages use regular muted text.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| New playbook | sm | default (accent) | none | "New playbook" | page header right | none |
| Duplicate | icon-xs | ghost | Copy (12) | icon only | row right | always visible |
| Edit | icon-xs | ghost | Pencil (12) | icon only | row right | repeats row click |
| Delete | icon-xs | ghost | Trash2 (12) | icon only | row right | always visible |

### Vault (route-vault)

Files: `modules/vault/components/VaultAddForm.tsx`, `modules/vault/components/VaultKeyRow.tsx`, `modules/vault/containers/VaultContainer.tsx`
Captures: `route-vault.dark-1440.png`, `route-vault.light-1440.png`, `route-vault.dark-390.png`, `route-vault.light-390.png`

Verdict: good. One form, one accent button, one empty state.

#### Signs
- Empty state in a bordered card: `VaultContainer.tsx:56` uses a default `Alert`; Playbooks uses `Alert variant="muted"` (`PlaybooksList.tsx:45`), Archive uses plain text (`ArchiveSection.tsx:39`). One empty pattern.
- Three dots instead of an ellipsis: "Adding..." at `VaultAddForm.tsx:61`; every other pending label uses "…".
- Page never says what the Vault is until it is empty: the only description is in the empty state. When keys exist, nothing explains the page. Keep one short line under the form.
- Header count "0": see App shell.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Add key | sm | default (accent) | Plus (16) | "Add key" | form, bottom right | icon, other add buttons have none |
| Row actions | icon-xs | ghost | various (12) | icon only | key row right | none |

### Archive (route-archive)

Files: `modules/archive/components/ArchiveSection.tsx`, `modules/archive/components/ArchiveRow.tsx`, `modules/archive/containers/ArchiveContainer.tsx`, `modules/settings/containers/RetentionContainer.tsx`
Captures: `route-archive.dark-1440.png`, `route-archive.light-1440.png`, `route-archive.dark-390.png`, `route-archive.light-390.png`

Verdict: good. Short page; the order of its parts is off and one setting is duplicated.

#### Signs
- A setting sits between the heading and the list: `ArchiveSection.tsx:29-32` renders the heading, then the retention form (`ArchiveContainer.tsx:65-82`), then the rows. Put the list first and the retention control after it.
- Heading quieter than its content: "Archived groups" is `text-sm font-medium text-muted-foreground` (`ArchiveSection.tsx:29`), lighter than the field label below it.
- The same setting on two pages: Archive retention is here and in Settings, Board (`settings/containers/BoardContainer.tsx:17`, `RetentionContainer.tsx:13`). The two use different Save variants (`secondary` here, accent there).
- Formula copy: "0 = never delete automatically." (`ArchiveContainer.tsx:70`). "Enter 0 to keep them until you delete them."
- Accent Restore on every row: `ArchiveRow.tsx:52` uses the default (accent) Button per row. With several rows that is several accent fills. Use `outline`.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Save retention | sm | secondary | none | "Save retention" | inline after input | accent in Settings, Board |
| Restore | sm | default (accent) | none | "Restore" | row footer | accent per row |
| Delete | sm | not checked in capture (no rows) | none | "Delete" | row footer | none seen |

### Workspaces (route-workspaces)

Files: `modules/workspaces/components/WorktreeRow.tsx`, `modules/workspaces/components/WorkspaceSection.tsx`, `modules/workspaces/components/WorkspaceRepos.tsx`, `modules/workspaces/components/WorkspacesToolbar.tsx`, `modules/workspaces/components/WorkspaceFolders.tsx`, `components/WorkspaceAdd.tsx`
Captures: `route-workspaces.dark-1440.png`, `route-workspaces.light-1440.png`, `route-workspaces.dark-390.png`, `route-workspaces.light-390.png`

Verdict: dense. Each worktree row carries six facts and the identifier twice, and the leading badge breaks the title column.

#### Signs
- Identifier twice per row: mono "APP-104" before the title (`WorktreeRow.tsx:75-77`) and again as the branch in the sub line "APP-104 · app" (`:48-49`). When the branch equals the identifier, drop it from the sub line.
- Leading badge of variable width: the column badge (`WorktreeRow.tsx:72`) is 38 px for "Done" and 72 px for "Agent Done", so titles start at five different x positions (`route-workspaces.dark-1440.png`). Move the column to the trailing meta, or give the badge a fixed width.
- Three meta spans on every row: size, commit age, cleanup due (`WorktreeRow.tsx:100-108`). With seven rows of "0 KB · no commits read · when Done" the user reads the same words seven times. Show a value only when it differs from the default.
- Danger fill repeated per row: "Lost" (`WorktreeRow.tsx:97`) on five of seven rows. Keep the signal, but as a glyph plus muted text so a page of lost sessions is not a red column.
- Count badges on section heads: Worktrees 7, Folders 0, Repos 0 in bordered badges (`WorkspaceSection.tsx:29`). Plain muted count, hidden at 0.
- Mono empty text: "No repos discovered." in `font-mono text-xs` (`WorkspaceRepos.tsx:11`). Sentence in the body font.
- Disabled accent button reads as a tint in light: "Add workspace" before a path is typed (`route-workspaces.light-1440.png`) shows a pale lavender block. Same for Start and Connect (see Cross-cutting).
- 390 sub lines wrap to three lines: `WorktreeRow.tsx:48` joins size, due, age, branch and repo into one string (`route-workspaces.dark-390.png`). Keep two facts on narrow.

#### Remove, merge or move (only for dense and too dense)
- Remove: the branch from the sub line when it equals the identifier. It repeats the mono id on the same row.
- Remove: "0 KB", "no commits read" and "when Done" when they are the default. They are identical on every row, so they decide nothing.
- Remove: the "0" section counts. The empty text says it.
- Move: the column badge to the right meta group. On the left it breaks the title column.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Sort | sm | SelectTrigger | ChevronDown | "Sort by due date" | toolbar left | none |
| Refresh | sm | secondary | none | "Refresh" | toolbar | none |
| Open in editor | icon-xs | ghost | Code2 (12) | icon only | row right | none |
| Clean up now | icon-xs | ghost | Trash2 (12) | icon only | row right | only on Done rows |
| Browse… | sm | secondary | none | "Browse…" | Folders row, left of input | none |
| Add workspace | default | default (accent) | none | "Add workspace" | below input, right | h-9, other page buttons are sm |

### Flow (route-flow)

Files: `modules/flow/components/FlowDiagram.tsx`, `modules/flow/components/FlowToolbar.tsx`, `modules/flow/components/FlowNarrow.tsx`, `components/FlowStage.tsx`
Captures: `route-flow.dark-1440.png`, `route-flow.light-1440.png`, `route-flow.dark-390.png`, `route-flow.light-390.png`

Verdict: good. The diagram is the page's one moment and the 390 fallback is a clean list; the colour is spread wider than the diagram needs.

#### Signs
- Coloured side stripes: `FlowStage.tsx:193` gives every box a 3 px left border in its source or tray colour, including the five sources that are Off (`:196`, dimmed to 45%). Keep colour on the live edge and the lit node; Off nodes neutral.
- Coloured count chips, also at 0: tray chips "0" in red and amber (`FlowDiagram.tsx:119`, `route-flow.dark-1440.png`). A zero in alarm colour. Neutral chip at 0.
- Ten hues on one canvas: six source colours plus four tray colours. Only Slack is Enabled, so only one source path carries news.
- Toolbar floats away from the stage: `FlowToolbar.tsx:35` right-aligns the controls over a stage that is centred and narrower, so "Sync now" sits past the stage's right edge (x 1340 against x 1310).
- Speed choice as three separate bordered buttons: `FlowToolbar.tsx:20` styles each `ToggleGroupItem` as its own outlined box. One segmented control.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| 0.5x / 1x / 2x | h-8 | ToggleGroup + overrides | none | speed | toolbar right | three boxes, not one segment |
| Replay latest | h-8 | outline + overrides | none | "Replay latest" | toolbar right | `font-semibold` override |
| Sync now | h-8 | outline + overrides | none | "Sync now" | toolbar right | `font-semibold` override |

### Settings (route-settings)

Files: `modules/settings/components/SettingsFrame.tsx`, `modules/settings/components/SettingsSidebar.tsx`, `modules/settings/components/SettingsSectionSelect.tsx`, `components/SettingsPanelLayout.tsx`, `modules/settings/containers/SettingsContainer.tsx`, `modules/settings/containers/BoardContainer.tsx`, `modules/connections/components/ConnectionCard.tsx`, `modules/connections/components/RunSetupRow.tsx`
Captures: `route-settings.dark-1440.png`, `route-settings.light-1440.png`, `route-settings.dark-390.png`, `route-settings.light-390.png`, and the `route-settings-accounts` set

Verdict: dense. The page has three titles, a second copy of the sidebar's System links, and every connection card opens its full setup guide.

#### Signs
- Three titles on one screen: page header "Settings" (h1), section header "Connections" in a second bordered header at `font-display` 22 px (`SettingsFrame.tsx:54-57`, also an h1), and the first card title. Drop the second header or make it a plain h2 at the panel title size.
- A copy of the sidebar inside Settings: the PAGES group (`SettingsSidebar.tsx:26`, `:76-95`) lists Accounts and Usage, Playbooks, Vault, Archive, Workspaces and Flow, the same six rows as the sidebar System group 240 px to the left. Remove it.
- Uppercase tracked group label: "PAGES" at `SettingsSidebar.tsx:77` (`tracking-wide uppercase`), a raw tracking utility the contract record says no longer exists.
- Two weights and two row heights in one rail: tabs are `font-medium` with 14 px icons (`SettingsSidebar.tsx:69`), page links are `font-semibold` with 16 px icons (`:87`), 37 px apart against 35 px.
- Same subject, different icon: Workspaces is FolderGit2 in the tab (`SettingsSidebar.tsx:39`) and HardDrive in the page link (`:50`); Accounts is Gauge (`:35`) and Users (`:46`).
- 390 inset stacks to 64 px: `SettingsPanelLayout.tsx:25` keeps `px-8` at every width and the card adds 16 px, so the field column at 390 is 270 px wide (`route-settings-accounts.dark-390.png`). `px-4` below 768 px.
- Section header padding not responsive: `SettingsFrame.tsx:54` `px-8 pt-6 pb-4` at 390 too.
- Contract drift at 390: the contract row "Settings section nav (LOCAL-50)" describes a horizontal scrolling strip; the code renders a Select (`SettingsFrame.tsx:45-49`). Record the Select or restore the strip.
- Two setup guides open at once: Linear and GitHub cards both open with four numbered steps, scopes and a link (`ConnectionCard.tsx:123-150`, `route-settings.dark-1440.png`). Open only the first unconnected card.
- Floating "Run setup guide" button: `RunSetupRow.tsx:21-30` puts a lone secondary button right-aligned above the first card, 40 px from anything it relates to. Move it into the section header row.
- Retention set in two places: Settings, Board renders `RetentionContainer` (`BoardContainer.tsx:17`); Archive renders the same control. See Archive.

#### Remove, merge or move (only for dense and too dense)
- Remove: the PAGES group in the settings rail. It repeats the sidebar System group, so it decides nothing.
- Remove: the second h1 section header, or shrink it to an h2 inside the panel. The page already has a title and the rail marks the section.
- Move: setup guides behind their card disclosure, closed by default once any source is connected. Two open guides double the page height.
- Merge: Archive retention into one place (Archive page or Settings, Board).

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Section tab | h-auto p-2 | TabsTrigger | lucide (14) | section name | rail | medium weight |
| Page link | h-auto p-2 | ghost | lucide (16) | page name | rail, PAGES group | semibold, icon 16 |
| Run setup guide | sm | secondary | none | "Run setup guide" | above cards, right | floats alone |
| Card disclosure | full row | CollapsibleTrigger | ChevronDown (16) | source name | card header | none |
| Connect | sm | default (accent) | none | "Connect" | after key input | disabled accent reads as tint |

### Board settings (route-board-local-settings)

Files: `modules/boards/components/BoardSettingsHeader.tsx`, `modules/boards/components/BoardSettingsSection.tsx`, `modules/boards/components/BoardNameSection.tsx`, `modules/boards/components/BoardRepositoriesSection.tsx`, `modules/boards/components/BoardCreateRepositorySection.tsx`, `modules/boards/containers/BoardSettingsFormContainer.tsx`
Captures: `route-board-local-settings.dark-1440.png`, `route-board-local-settings.light-1440.png`, `route-board-local-settings.dark-390.png`

Verdict: dense. Each field is a card with its own title, description, label and Save, so a two-field form fills two screens.

#### Signs
- Two h1s: page header "Board settings" and `BoardSettingsHeader.tsx:17` "Local". Make the board name the page title ("Board settings · Local" is already the title pattern elsewhere).
- Key floats far below the name: "Local" at y 95 and "LOCAL" at y 146 with nothing between (`route-board-local-settings.dark-1440.png`), although `BoardSettingsHeader.tsx:16` sets `gap-1`. Put the key beside the name as mono muted text.
- One accent Save per card: `BoardSettingsSection.tsx:51-59` renders a default (accent) Save in each card footer; Name and Repositories both show one (`route-board-local-settings.dark-1440.png`). One Save for the form, outline until dirty.
- Card title, card description and field label all name the field: "Name" / "The name the board list and the sidebar Boards section show." / "Board name" (`BoardNameSection.tsx:27`). Keep the label.
- Empty block inside a card: a bordered `Empty` with its own title and description (`BoardRepositoriesSection.tsx:47-56`) nested in the Repositories card. One line of muted text.
- Empty text points at the next card: "Add a repository, or create one in the board folder." repeats the "Create a repository here" card below it.
- Card title equals its button: "Create a repository here" is both the title and the button label (`BoardCreateRepositorySection.tsx:21`, `:33`). Drop the card; put the button beside "Add repository".
- 390: the card padding (24 px) plus page padding (16 px) leave a 308 px field (`route-board-local-settings.dark-390.png`).

#### Remove, merge or move (only for dense and too dense)
- Merge: Name, Repositories and Linear team keys into one form with one Save. Separate Saves per field decide nothing the user cannot do with one.
- Remove: the card descriptions that restate the field label ("The name the board list and the sidebar Boards section show.").
- Merge: "Create a repository here" into the Repositories card as a second button.
- Remove: the bordered Empty block; one muted line replaces it.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Save (Name) | sm | default (accent) | none | "Save" | card footer | one accent per card |
| Add repository | sm | outline | none | "Add repository" | Repositories card | none |
| Save (Repositories) | sm | default (accent) | none | "Save" | card footer | second accent |
| Create a repository here | sm | secondary | none | "Create a repository here" | own card | label repeats card title |
| Browse / Remove (repo row) | sm | secondary / outline | none | "Browse" / "Remove" | repo row | not in capture (no repos) |

### Boards page (route-boards)

Files: `modules/boards/components/BoardsTable.tsx`, `modules/boards/components/BoardsList.tsx`, `modules/boards/components/BoardCountBadge.tsx`, `modules/boards/components/BoardLoopsBadge.tsx`, `modules/boards/components/ArchivedBoards.tsx`, `modules/boards/containers/BoardsHeaderContainer.tsx`
Captures: `route-boards.dark-1440.png`, `route-boards.light-1440.png`, `route-boards.dark-390.png`, `route-boards.light-390.png`

Verdict: good. A small table that matches the spec; the badges repeat their column heads and the 390 list loses them.

#### Signs
- Badge repeats the column head: "5 open groups" under "Open groups", "9 need attention" under "Attention", "2 running" under "Running" (`BoardCountBadge.tsx:21`). In the table the number alone is enough; keep the words in the 390 list.
- Unlabelled zeros at 390: `BoardCountBadge.tsx:18` and `BoardLoopsBadge.tsx:19` render a bare "0", so the list shows "0" before the badges and a second "0" on its own line (`route-boards.dark-390.png`). With no column head the zeros mean nothing. Hide zeros in the list.
- Mixed cell styles in one row: bordered badges for counts, plain "0" for zeros, plain "0 repositories" text, mono key (`route-boards.dark-1440.png`). One quiet style, numbers right-aligned with `tabular-nums`.
- Empty disclosure: "Archived boards (0)" opens to nothing (`ArchivedBoards.tsx:18-19`). Hide the section at 0.
- Table in a card inside a 720 px column: the seven columns squeeze names and badges at 1440 while 700 px of the page stay empty. Fine for the spec, but the badges are what make it tight.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| New board | sm | default (accent) | none | "New board" | page header right | none |
| Board actions | icon-xs | ghost | Ellipsis (12) | icon only | row right | none |
| Archived boards | full row | Collapsible trigger | ChevronRight | "Archived boards (0)" | below table | shows at 0 |

### Dashboard (route-dashboard, route-board-local-dashboard, route-board-orc-dashboard)

Files: `modules/dashboard/views/DashboardView.tsx`, `modules/dashboard/components/DashboardSection.tsx`, `modules/dashboard/components/HeaderStrip.tsx`, `modules/dashboard/components/ProgressRowView.tsx`, `modules/dashboard/components/LeftStripSection.tsx`, `modules/dashboard/components/TicketTileView.tsx`, `modules/dashboard/components/AttentionQueueSection.tsx`, `components/GroupProgressBar.tsx`, `components/attention/ReplyField.tsx`, `styles/globals.css`
Captures: `route-dashboard.dark-1440.png`, `route-dashboard.light-1440.png`, `route-dashboard.dark-390.png`, `route-dashboard.light-390.png`, `route-board-local-dashboard.dark-1440.png`, `route-board-local-dashboard.light-1440.png`, `route-board-local-dashboard.dark-390.png`, `route-board-local-dashboard.light-390.png`, `route-board-orc-dashboard.dark-1440.png`, `route-board-orc-dashboard.light-1440.png`, `route-board-orc-dashboard.dark-390.png`

Verdict: too dense. Every section carries its own colour treatment (red hatch, amber tint, red wash, accent ring, glow, dashed outline, dot grid), so the one thing that needs the user does not stand out, and two sections list the same tickets.

#### Signs
- Dot grid behind the page: `DashboardView.tsx:12` (`dot-grid`, `globals.css:155`). OPTION: plain `bg`; the spec entry of 2026-10-13 (LOCAL-106) requires it.
- Three names for one page: page header "Dashboard · Orchestrated", eyebrow "ORCHESTRATED" (`HeaderStrip.tsx:51-53`), title "Project map" at 26 px (`HeaderStrip.tsx:56`). Drop the eyebrow; it repeats the header suffix.
- Uppercase tracked section labels: PROGRESS PER GROUP, LEFT ON THIS BOARD, TICKETS BY COLUMN, NEXT STEP, NEEDS YOUR CALL, COST AND USAGE (`DashboardSection.tsx:46`, `tracking-wider`, a raw utility, not `tracking-label`). OPTION: sentence case; the contract record of 2026-10-13 requires uppercase.
- Red wash behind a section: `DashboardSection.tsx:39-40` paints "Needs your call" with `danger-soft` through a `linear-gradient` trick (`route-dashboard.dark-390.png`, a brown-red block 290 px tall). OPTION: a hairline and the count in `destructive-text`; the spec asks for "a red tint".
- Red hatch on stuck tiles and amber tint on needs-input tiles: `TicketTileView.tsx:14-21` (`segment-hatch-danger`, `warn-soft`). Three of the first four tiles are striped red (`route-dashboard.dark-1440.png`). OPTION: the glyph and the state pill already carry the state; a hairline in the state colour is enough.
- Glow and breathing on the current node: `GroupProgressBar.tsx:31` (`shadow-glow-current`, `node-breathe` loop). OPTION: a static accent ring; the spec asks for "Accent ring with a glow".
- "You are here" pill above every current node: `GroupProgressBar.tsx:108` (accent badge), plus "Phase 4 of 9" in accent below it and a sub bar. Three accent marks for one node. Keep the ring and the phase line.
- Same fact twice in 60 px: "0 of 3 loops running" in the status line (`HeaderStrip.tsx:62`) and again as the badge on Progress per group (`DashboardSection.tsx:53`).
- Values styled as badges: "Context 42%", "Session 3 h 35 min", "About 2 h 10 min left" are bordered neutral badges (`ProgressRowView.tsx:34-46`). They are figures, not states. Muted text separated by spacing.
- Left on this board repeats Tickets by column: 13 id pills with state glyphs (`LeftStripSection.tsx:37`) and, 100 px below, a tile for each of the same tickets with the same states (`route-dashboard.dark-1440.png`).
- Count chips on every heading, also at 0: "Cost and usage 0" (`DashboardSection.tsx:53`) above "No cost yet."
- Needs your call is below the fold at 1440: the rail puts the empty "Next step" card first (`DashboardView.tsx:30-31`, row 4) and the attention queue in row 5 at y 500. The spec purpose says the attention queue comes first. OPTION: swap rail rows 4 and 5.
- Helper text under every reply field: "0 of 500 characters. A longer reply goes as a file." (`ReplyField.tsx:44-46`). Show it once the user types, or near the limit.
- Wide milestone tracks with three nodes: nodes spread across 1100 px with dotted connectors, so each group row is 190 px tall for three facts (`route-board-orc-dashboard.dark-1440.png`).
- Two dot-grid utilities: `dot-grid` (`globals.css:155`, 18% muted) here and `canvas-dots` (`globals.css:147`, 35% muted, written as `color-mix` in globals.css, outside tokens.css) on the command centre. One utility, one token.

#### Remove, merge or move (only for dense and too dense)
- Remove: the board-name eyebrow. The page header already names the board.
- Merge: "Left on this board" into the Tickets by column header as a count ("13 open"). The pills repeat the tiles below.
- Remove: the "0 of 3 loops running" badge on the Progress section. The status line says it.
- Remove: heading count chips that read 0.
- Remove: the "You are here" pill. The ring and "Phase n of m" already mark the current node.
- Move: the reply character count behind typing. It describes a limit most replies never reach.
- Remove: the red hatch, amber tint and red wash as fills (OPTION, spec change). The glyph and pill carry the state; three fills on one screen make nothing stand out.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Open command centre | sm | outline | none | "Open command centre" | title row right | none |
| "n need a call" | sm, `h-auto p-0` | link | dot (8) | "1 needs a call" | status line end | accent link next to a red dot |
| Group / Column filter | default | SelectTrigger | ChevronDown | "All groups" / "All columns" | Tickets section | none |
| Open board | sm | link | none | "Open board" | Tickets header right | none |
| Send reply | sm | outline | none | "Send reply" | attention item | none |
| Open terminal | sm, `h-auto p-0` | link | none | "Open terminal" | attention item | none |
| Decision option | sm | outline | none | option text | attention item | none |

### Orchestrator command centre (route-board-orc-orchestrator, route-orchestrator)

Files: `modules/orchestrator/components/CentreToolbar.tsx`, `modules/orchestrator/components/CentreControls.tsx`, `modules/orchestrator/containers/CentreControlsContainer.tsx`, `modules/orchestrator/components/CentreCanvas.tsx`, `modules/orchestrator/components/CentreNode.tsx`, `modules/orchestrator/components/BranchBand.tsx`, `modules/orchestrator/components/BranchTile.tsx`, `modules/orchestrator/components/Eyebrow.tsx`, `modules/orchestrator/components/CentrePane.tsx`, `modules/orchestrator/components/CentreStates.tsx`, `modules/orchestrator/domain/centre-page-state.ts`, `components/attention/ReplyField.tsx`
Captures: `route-board-orc-orchestrator.dark-1440.png`, `route-board-orc-orchestrator.light-1440.png`, `route-board-orc-orchestrator.dark-390.png`, `route-orchestrator.dark-1440.png`, `route-orchestrator.light-1440.png`, `route-orchestrator.dark-390.png`, `route-orchestrator.light-390.png`

Verdict: too dense. The header breaks, the Needs you band is a tinted column of full reply forms, and the empty board shows two empty states side by side.

#### Signs
- Broken header: `CentreControls.tsx:38` stacks the Start button above its reason (`flex-col items-end`) inside the 52 px page header, so Start sits at the top edge (y 14) and "Turn on the supervisor in Policy to start an orchestrator." spills below the header line (`route-board-orc-orchestrator.dark-1440.png`). Put the reason in the Start tooltip or in a line under the header, and keep the header one row.
- At 390 the same block takes three rows: Start alone, the reason, then Terminal and Settings (`route-board-orc-orchestrator.dark-390.png`).
- Tinted column: `BranchBand.tsx:8` paints the Needs you band `bg-warn-soft` and `:9` the Done band `bg-ok-soft` (`route-board-orc-orchestrator.dark-1440.png`, a brown column 440 px wide). Remove the band fills; the band heading and tile badges carry the state.
- Dot grid canvas: `CentreCanvas.tsx:29` (`canvas-dots`). OPTION: plain surface; the spec layout requires "the faint dot grid".
- Uppercase tracked eyebrows: "ORCHESTRATOR" (`CentreNode.tsx:45`) and "NEEDS YOU · 4" (`BranchBand.tsx:33`) through `Eyebrow.tsx:11` (`tracking-wide uppercase`). OPTION: sentence case; the spec asks for "an uppercase eyebrow heading".
- A full reply form in every Needs you tile: textarea, character count, Send reply, Open terminal, "Show 2 units" (`BranchTile.tsx:152-188`). Four tiles fill 1.5 screens; the 390 list shows one and a half tiles per screen.
- Repeated helper per tile: "0 of 500 characters. A longer reply goes as a file." under each textarea (`ReplyField.tsx:45`). Once per page at most, or only while typing.
- Node far from its branches: `CentreCanvas.tsx:32` sets `gap-(space-3xl)` (48 px) plus the 240 px node column, so the orchestrator card ends at x 503 and the tiles start at x 560 with long elbow edges.
- Terminal pane open while the orchestrator is stopped: the right 420 px show "The orchestrator is not running / Start the orchestrator to open its terminal." (`route-board-orc-orchestrator.dark-1440.png`). The spec says the canvas with Start shows, and the Terminal button opens the pane.
- Two empty states on one screen: "This board has no orchestrator." with Start on the canvas (`CentreStates.tsx:50-57`) and "No orchestrator on this board" with a three-line description in the pane (`route-orchestrator.dark-1440.png`). Keep the canvas one; close the pane.
- Label drift: the header and empty Start read "Start" (`centre-page-state.ts:23`, `CentreStates.tsx:56`); the spec part row and `centre-model.ts:86` say "Start orchestrator".
- Disabled accent Start reads as a tint, not a button (`route-orchestrator.light-1440.png`, pale lavender block).
- Pane header label: "Terminal" at `text-xs` muted (`CentrePane.tsx:29`) beside a 16 px close icon in a 37 px bar. The page already has a Terminal button; the label adds nothing.

#### Remove, merge or move (only for dense and too dense)
- Move: the supervisor reason out of the header into the Start tooltip (or one line under the header). It breaks the header row.
- Remove: the Needs you and Done band tints. The band heading and the tile badge say the same.
- Move: the reply textarea behind a "Reply" button per tile, opening in place. Four open forms make the band four screens tall.
- Remove: the per-tile character count line.
- Remove: the pane empty state when no orchestrator runs (close the pane). It repeats the canvas empty state.
- Remove: the "Terminal" label in the pane bar.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Start | sm | default (accent) | none | "Start" | page header right | stacked above its reason; spec says "Start orchestrator" |
| Stop | sm | outline | Square (16) | "Stop" | page header right | none seen |
| Settings | sm | outline | none | "Settings" | page header right | none |
| Terminal | sm | outline | none | "Terminal" | toolbar (390 inline) | none |
| Close pane | icon | ghost | X (16) | icon only | pane bar right | none |
| Start (empty) | default (h-9) | default (accent) | none | "Start" | canvas empty state | h-9, header Start is sm |
| Send reply | sm | outline | none | "Send reply" | tile | one per tile |
| Open terminal | sm, `h-auto p-0` | link | none | "Open terminal" | tile | none |
| Resume loop | sm | outline | none | "Resume loop" | tile | none |
| Show n units | full row | Collapsible trigger | ChevronRight | "Show 2 units" | tile bottom | none |

### Setup and first-run screens (no capture)

Files: `modules/setup/components/SetupDialog.tsx`, `modules/setup/components/StepProgressBar.tsx`, `modules/setup/components/SetupMap.tsx`, `modules/setup/components/SetupStepBody.tsx`, `modules/setup/components/SetupFooter.tsx`, `modules/setup/components/PrerequisiteChecklist.tsx`
Captures: none. No `setup` or first-run capture exists in `captures/before/`; this section is from code only.

Verdict: good. A short dialog with one primary; the linear step has too many footer buttons and the checklist mixes two status marks.

#### Signs
- Four footer buttons on the Linear step: "Skip for now", "Back", "Skip this connection", "Next" (`SetupFooter.tsx:35-65`). Two different "Skip" buttons. Keep "Skip for now" as a link and drop "Skip this connection", or rename it.
- Step shown twice: the text "Setup, step 2 of 5" and five progress segments (`StepProgressBar.tsx:11-23`). Keep one.
- Two status marks in one checklist: a disabled `Checkbox` for prerequisites (`PrerequisiteChecklist.tsx:80`) and a coloured dot for Node and Storage (`:33-38`). One mark.
- Spacer element: `<div className="h-1" />` (`PrerequisiteChecklist.tsx:123`) instead of a gap. Use the parent gap.
- Two near-identical section labels: "System prerequisites" (`:68`) and "System" (`:124`).
- Commands in bold mono: `font-mono text-sm font-semibold` (`PrerequisiteChecklist.tsx:28`). Regular weight.
- `Badge` used as a layout box: `SetupMap.tsx:37-47` renders each source as a `Badge` with `h-auto w-auto ... whitespace-normal` and a brand-coloured border when connected. Use a plain bordered row; the brand border is the only coloured edge in the dialog.
- Arbitrary sizes: `SetupDialog.tsx:43` `max-h-[calc(100vh-2rem)]` and `sm:max-w-[min(45rem,calc(100%-2rem))]`.

#### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Skip for now | sm | outline | none | "Skip for now" | footer left | same look as Back |
| Back | sm | outline | none | "Back" | footer right | none |
| Skip this connection | sm | outline | none | "Skip this connection" | footer right | second skip |
| Next / Done | sm | default (accent) | none | "Next" / "Done" | footer right | none |
| Run install | sm | secondary | none | "Run install" | checklist row | none |

#### Cross-cutting
- The `Button` default variant is the accent fill (`components/ui/button.tsx:47-48`), and `LoadingButton` and `NumberSettingSection` pass no variant, so every unstyled Save becomes a second or third accent fill: Accounts (3), Board settings (2 or more), Archive Restore per row, Settings thresholds. Make Save buttons `outline` by default and keep `default` for the one primary action per screen.
- Disabled accent buttons read as a pale tint in light (Start, Connect, Add workspace, board settings Save). A disabled primary should drop to the outline look, not fade the accent.
- Four tracking values for uppercase labels: `tracking-(tracking-label)` (sidebar), `tracking-wide` (Settings PAGES, command centre Eyebrow), `tracking-wider` (dashboard sections, HeaderStrip eyebrow). If uppercase stays, use the token; if it goes (OPTION), all four go together.
- Colour washes as a state language: red wash and hatch (dashboard), amber tint (dashboard tiles, Needs you band), green tint (Done band), coloured side stripes (Flow). Each screen invents its own; glyph plus label already carry the state on all of them.
- Two dot-grid utilities with different densities (`globals.css:147` and `:155`), one of them a colour formula outside `tokens.css`.
- Helper text under every control: account settings hints, threshold hints, reply character counts, card descriptions that restate their labels. Keep one sentence per section; move field hints behind focus or a tooltip.
- One subject on two pages: Accounts and usage, Archive retention and Workspaces folders each live on a System page and in a Settings section, with different labels, icons and Save styles.
- Duplicated titles: 390 TopBar plus PageHeader on every page; Settings and Board settings add a second h1 under the page header; the dashboard adds an eyebrow and "Project map".
- Empty states in four looks: default `Alert` (Vault), muted `Alert` (Playbooks), plain text (Archive), mono text (Workspaces repos), bordered `Empty` (Board settings), centred `Empty` twice (command centre).
- Counts that decide nothing: header 0s, section chips at 0, a badge that repeats its column head, the same count on a board row and its sub row.
- Primitive overrides instead of variants: New ticket and the usage chip (`SidebarFooterActions.tsx:45`, `UsageChip.tsx:50`), Flow toolbar buttons (`FlowToolbar.tsx:17-23`), `Badge` used as an icon tinter and a layout box (`NavIcon.tsx:55`, `SetupMap.tsx:37`).
