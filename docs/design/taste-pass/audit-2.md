# LOCAL-243 taste pass: second audit

Phase 4 of the taste pass. This audit gives each of the 56 surfaces of `audit.md` a new verdict from the after screenshots of the built branch. Method: unslop signs, with the LOCAL-243 rules on top. Dense is acceptable where the user scans many cards. Noise, a mark that decides nothing, is not acceptable.

Token names are written without their leading hyphens.

## Evidence

- After shots: `pages/after/<shot>.<theme>-<width>.png`. Before shots: `captures/before/` with the same names. The main sets are dark 1440 and light 390. Other sets were used where a theme or a width matters.
- Code: `git diff origin/main...HEAD` on this branch. Code was read for surfaces with no capture (A2 stale account row, A10, A14, C1 to C6, E14) and for file:line references.
- Not findings: "Linear sync stale", "Usage unavailable", "Login expired" on the sandbox account, "Could not check: not authenticated", empty Slack, Meetings and Calendar data. The after sandbox ran one day later than the before sandbox, so ages differ, and Today shows two rows instead of three.

## Verdicts

| # | Surface | Before | After |
|-|-|-|-|
| A1 | Panel header and actions | too dense | good |
| A2 | Account row | dense | good (code only) |
| A3 | Session flow row and switcher | dense | good |
| A4 | Terminal region frame | good | good |
| A5 | Reference column overall | dense | good |
| A6 | ReferenceBlocks | dense | good |
| A7 | PrList | good | good |
| A8 | ReviewPrBlock | dense | good |
| A9 | BlockedByField | dense | good |
| A10 | OrchestratorField | good (code only) | good (code only) |
| A11 | LinearSection | dense | good |
| A12 | CardTimeline | dense | good |
| A13 | SessionLostSection and ResumeTargetLine | dense | good |
| A14 | PanelNotice and notes | good | good (code only) |
| A15 | Panel at 390 px | too dense | good |
| B1 | Ticket card | too dense | dense |
| B2 | Card with start error | too dense | good |
| B3 | Lost session card | dense | good |
| B4 | Review card | good | good |
| B5 | Group card | dense | good |
| B6 | Group member row | good | good |
| B7 | Column header | dense | good |
| B8 | Column body and empty column | good | good |
| B9 | Card on hover | good | good |
| B10 | Board at 390 px (carousel) | dense | good |
| B11 | Badge family | dense | dense |
| C1 | Button primitive | dense | good |
| C2 | Button call sites | dense | dense |
| C3 | Inputs and search | good | good |
| C4 | Selects and filter bars | dense | dense |
| C5 | Toggles and segmented controls | dense | good |
| C6 | Tabs, switch, checkbox, menus, kbd | good | good |
| D1 | Page header pattern | dense | dense |
| D2 | Today | too dense | dense |
| D3 | Inbox | too dense | good |
| D4 | Ask | good | good |
| D5 | Tickets | too dense | good |
| D6 | Pull Requests | dense | good |
| D7 | Errors | good | good |
| D8 | Meetings | dense | good |
| D9 | Calendar | good | good |
| D10 | Slack | dense | good |
| E1 | Sidebar | dense | good |
| E2 | App shell and page header | dense | dense |
| E3 | Accounts and usage | too dense | dense |
| E4 | Playbooks | good | good |
| E5 | Vault | good | good |
| E6 | Archive | good | good |
| E7 | Workspaces | dense | good |
| E8 | Flow | good | good |
| E9 | Settings | dense | good |
| E10 | Board settings | dense | good |
| E11 | Boards page | good | good |
| E12 | Dashboard | too dense | dense |
| E13 | Orchestrator command centre | too dense | dense |
| E14 | Setup and first run | good (code only) | good (code only) |

Totals after the pass: 46 good, 10 dense, 0 too dense. Before the pass: 19 good, 27 dense, 10 too dense.

## Too dense

None. The ten surfaces that were too dense (A1, A15, B1, B2, D2, D3, D5, E3, E12, E13) are now good or dense:

- A1, A15, B2, D3 and D5 are now good.
- B1, D2, E3, E12 and E13 are now dense. Each one still has a named sign below, but none of the signs hides the one decision of the surface.

The done condition of the card is met. The regressions below do not change a verdict to too dense, but regressions 1 to 4 should be fixed before ship.

## Regressions

Ordered by severity.

1. **Two primaries on a done and lost panel.** "Clean up now" changed from outline to `variant="primary"`, and the session row Resume is also primary. A destructive trash action now wears the accent next to the real next step, which breaks P-02.
   - Shots: `panel-APP-104.dark-1440`, `panel-APP-104.light-390`.
   - Code: `src/web/modules/detail/components/PanelHeader.tsx:252` (the LoadingButton) and `:256-258`.
2. **Empty or label-free header band at 390.** P-14 hides the title, but `PageHeader.tsx:30` skips the band only when `children == null`. `ShellContainer.tsx:569-576` always passes a header view element, even when that view renders nothing. The result is a 44 px bar that is empty or holds a count with no label, and P-14 meant to save that space.
   - Empty bar: `route-vault.light-390`, `route-archive.light-390`, `route-meetings.light-390`, `route-orchestrator.light-390`, `route-board-orc-orchestrator.light-390`.
   - Bare count: "1" in `route-accounts.light-390`, "8" in `route-playbooks.light-390`, "7" in `route-workspaces.light-390`.
   - Code: `src/web/modules/shell/components/PageHeader.tsx:30`, `src/web/modules/shell/containers/ShellContainer.tsx:569-576`.
3. **The start error cause is now hidden.** P-27 moved the detail line ("Branch APP-133 is attached to another worktree.") off the card so that the panel would show it. The panel shows only "Provisioning error: worktree" and the stderr. The plain-language cause is now on neither surface, and only the card heading carries the gist.
   - Shot: `panel-APP-133.dark-1440`.
   - Code: `src/web/modules/detail/components/ReferenceBlocks.tsx:102-107`.
4. **Hover actions can be tapped while invisible.** Above the 1023 px carousel breakpoint, Dismiss and Promote (Inbox) and Done and Open in Linear (Tickets) are only `opacity-0`, so they still take pointer events. On a touch device wider than 1023 px (an iPad in landscape, a touch laptop), one tap left of Allow or Start can dismiss an item or mark a ticket Done without the button ever showing. Keyboard users are safe, because `group-focus-within` reveals the buttons. The fix is `invisible` with `group-hover:visible`, or pointer-events-none until hover. This finding is from code only.
   - Code: `src/web/modules/inbox/components/InboxRow.tsx:96`, `src/web/modules/tickets/components/TicketRow.tsx:93`, `src/shared/media-queries.ts:1`.
5. **The reference column cap clips a control.** With the details open, the 40% cap now cuts "Assign to me" in half, flush against the terminal frame. Before the pass, the cut fell between sections.
   - Shot: `panel-APP-118-details.dark-1440`.
   - Code: `PanelFrame.tsx:160` (`max-h-[40%]`).
6. **A fake disclosure.** The empty "Activity none" row draws a ChevronRight that is not a button. It looks expandable and does nothing.
   - Shots: every panel with no activity, for example `panel-APP-110.dark-1440`.
   - Code: `CardTimeline.tsx:44-48`.
7. **Resume changes place in the session row.** Resume is right aligned when the "+" button is present (`panel-APP-115`). It sits directly after the lamp when "+" is absent (`panel-APP-104`, and Restart on `panel-GROUP-22-orc`). The cause is that the `trailing` slot has no `ml-auto`.
   - Code: `src/web/modules/detail/components/SessionFlowRow.tsx:53`.
8. **Session counts lost their meaning on the card.** "working 2" shows a bare number, and the lamp tooltip names only the state. The old chip tooltip explained the sessions. Lost cards dropped "Lost · 2" and show only "Session lost".
   - Shot: `route-board-local.dark-1440` (APP-118).
   - Code: `SessionLamp.tsx:33,53-55`, `CardView.tsx:155`.
9. **Source tile hiding is wider than P-26 A.** `commonSource` hides the tile for any source that more than half the cards share, not only when every card shares it. On a mixed board, the majority source loses its tile. The seed does not trigger this, so it is a code-read risk only.
   - Code: `src/web/modules/board/domain/card-marks.ts:40-52`.
10. **Two count styles on the board.** At 390, the column pills still show tinted count chips, while the column header count is now plain text.
    - Shot: `route-board-local.light-390`.
    - Code: `StatusPillSwitcher.tsx:64-69`.
11. **Group card header is taller than a ticket card header.** The 28 px chevron button makes the group header about 10 px taller, so group titles sit lower than the ticket titles beside them. This is less bad than the old wrap.
    - Shot: `route-board-orc.dark-1440`.
    - Code: `CardView.tsx:262`.
12. **Heading rank inverted on Settings, Accounts and usage.** The section heading is now an h2, and the "Usage thresholds" card title (an icon plus larger text) outranks it visually.
    - Shot: `route-settings-accounts.dark-1440`.
    - Code: `UsageThresholdsSection.tsx:73-74`.
13. **Command centre tiles are too wide at 1440.** With the pane closed, each tile stretches to about 865 px with three ruled bands. The content sits on the left, the right half is empty, and four tiles fill the screen.
    - Shot: `route-board-orc-orchestrator.dark-1440`.
    - Code: `BranchTile.tsx:157`.

No overflow, no title truncation and no layout break was found at 390 or 1440 on the 188 after shots that were checked.

## Proposals not fully applied

| Proposal | What is left | Where |
|-|-|-|
| P-02 | The panel "Clean up now" is primary (regression 1). Each unconnected source on Settings, Connections renders its own primary Connect. They are disabled until a key is typed, but they still show as pale accent blocks. | `CredentialForm.tsx:98`, `route-settings.dark-1440` |
| P-04 | The Start another session label swaps to "Starting…". | `src/web/modules/detail/components/StartAnotherSessionButton.tsx:20` |
| P-05 | "Try again" is still a button label in two places. | `src/web/modules/shell/components/SidebarBoards.tsx:72`, `src/web/modules/dashboard/components/SectionError.tsx:15` |
| P-08 | The Flow speed control has separate segments, not the joined look. | `FlowToolbar.tsx:41` (`spacing={1}`) |
| P-27 | The detail line did not land in the panel (regression 3). | |
| P-43 | "0 of 3 loops running" is no longer a badge, but it remains as text in the header meta line. | `route-board-orc-dashboard.dark-1440`, `src/web/modules/dashboard/domain/progress-rows.ts:78` |

## Out of scope defects still present

- The flow lamp and the lost block disagree. GROUP-22 shows "terminal · waiting" in the needs input orange directly above "Session lost" (`panel-GROUP-22-orc.dark-1440`). The lamp is now the signature, so this defect is more visible than before.
- The todo panel has no Start, because `docked` is still false (`panel-APP-131`).
- The start error panel has no Retry, but the card has one (`panel-APP-133`).
- Run Claude shows while Claude works (`panel-APP-118`).

## Per-surface notes

### A. Ticket detail panel

- **A1 Panel header, good.** The header has two rows: the identifier link, the state chip, team and cycle, the icon group and close top right, then the full title. Actions sit on their own row (`panel-APP-110`, `panel-APP-115`, `panel-APP-140`). Remaining signs:
  - The Todo chip is a near invisible pale pill in light (`panel-APP-131.light-390`).
  - "PR #405" is still underlined in the header (`panel-REVIEW-77.dark-1440`).
  - On APP-110 the actions row holds only "More", so a full row carries one menu button.
  - New: two primaries (regression 1).
- **A2 Account row, good (code only).** The row shows only with more than one account or a stale login (`DetailPanelContainer.tsx:380-386`). No capture shows it. Remaining signs: the label is semibold (`PanelFrame.tsx:63`) and the account name is a bordered badge.
- **A3 Session row, good.** The row is one line: lamp ("terminal · working"), switcher, icon-only "+" and Run Claude. The four box diagram and "from 1" are gone (`panel-APP-118`). New sign: the Resume position varies (regression 7).
- **A4 Terminal frame, good.** The inset is now 16 px (`TerminalRegion.tsx:15`). Remaining signs: the black slab in light (`panel-APP-118.light-390`), and the error body restates its title (`TerminalRegion.tsx:26`).
- **A5 Reference column, good.** One inset, one heading style, gaps only between sections, and the lost block sits under the session row. New sign: the cap clips "Assign to me" (regression 5).
- **A6 ReferenceBlocks, good.** "No description." is gone, members carry no source tile, and "Members (0)" is hidden (`panel-GROUP-1`). Remaining sign: the stderr box padding is larger than the section rhythm (`PanelNotice.tsx:52`).
- **A7 PrList, good.** "Pull requests" shows a count only from 2. Remaining signs:
  - The 5 px CI dot carries meaning by colour only (`PrList.tsx:41`, the red dot on `panel-APP-110`).
  - ", Last checked" has a capital L (`PrList.tsx:86`).
- **A8 ReviewPrBlock, good.** The verdict shows once, in the header (`panel-REVIEW-77`).
- **A9 BlockedByField, good.** An empty field is one row, "Blocked by" plus "+ Add" (`panel-APP-110`, `panel-APP-132`).
- **A10 OrchestratorField, good (code only).** No change.
- **A11 LinearSection, good.** It has a "Linear" heading, comments above the composer, and the placeholder "Comment". Remaining sign: the state select placeholder "Move to (now: X)" (`LinearSection.tsx:142`).
- **A12 CardTimeline, good.** Empty Activity is one row, and Activity and Comments share one disclosure. New sign: the dead chevron (regression 6).
- **A13 Lost section, good.** Resume is the primary in the session row, the helper is one sentence, and the resume target prints once (`panel-APP-104`, `panel-APP-115`). Remaining sign: the watchdog and failure alerts have no icon (`SessionLostSection.tsx:58,62`).
- **A14 Notes, good (code only).** The notes are titled "Paused" and "Frozen" at the 16 px inset (`DetailPanelContainer.tsx:614-629`). Remaining signs: the live failure alert has no icon (`:639`), and the frozen copy is long (`pause-copy.ts`).
- **A15 Panel at 390, good.** Back is fixed top left, the title wraps to two lines, and the actions are More plus one labelled primary. No unlabelled destructive square is left (`panel-APP-104.light-390`, `panel-APP-115.light-390`, `panel-GROUP-1.light-390`). The 44 px back button is acceptable as a touch target.

### B. Board card, group card, columns

- **B1 Ticket card, dense.** Team and cycle are gone, and the Linear tile is gone on a one-source board. The state chip shows only when it disagrees with the column (APP-119, APP-115). The age and the needs input question are readable (`route-board-local.dark-1440`). It stays dense, not good, for these signs:
  - The APP-115 header still wraps, with "In Progress" and "#409" on two lines (`CardView.tsx:231`).
  - APP-119 shows three dots with three meanings: priority, the Linear chip dot and the lamp (`CardView.tsx:221-226`, `badge.tsx:33-34`, `SessionLamp.tsx:39-45`).
  - APP-110 shows failing checks as a green PR chip with a 5 px red dot (`PrBadge.tsx:37`).
  - The lamp word repeats the column ("needs input" in Needs input, "working" in In progress). It is kept because it still tells a live session from no session.
  - The "working 2" count is unexplained (regression 8).
- **B2 Start error card, good.** The card is the heading plus Retry, 4 lines where it was 9 (`route-board-local.dark-1440`, APP-133). See regression 3 for the detail that did not reach the panel.
- **B3 Lost card, good.** "Session lost" shows once, and Resume is secondary (APP-116, APP-115).
- **B4 Review card, good.** The verdict wraps in full. Remaining signs: the generic Tag glyph is the source mark, and "REVIEW-77" starts left of the APP identifiers because it has no dot slot (`CardView.tsx:220`).
- **B5 Group card, good.** One chip with the Layers icon and the count (`CardView.tsx:246-257`), and no chevron on an empty group. New sign: the header height (regression 11).
- **B6 Member row, good.** The hover cancel is gone (`MemberRow.tsx:38`). Remaining sign: on the board card every member still shows its source tile, because `CardView.tsx:437` does not pass `showSource` the way the panel does (`ReferenceBlocks.tsx:54`).
- **B7 Column header, good.** Sentence case, a plain count, colour only in the underline, and a lock glyph with a tooltip on Agent done (`ColumnHeader.tsx:34-61`).
- **B8 Column body, good.** No change. Remaining copy signs: "Or click + above" (`EmptyState.tsx:47`), and trailing periods (`column-empty-copy.ts:4-10`).
- **B9 Card hover, good.** Hover is a quiet border and surface step (`state-card-hover.dark-1440`).
- **B10 Board at 390, good.** "Move to" is an icon button with a tooltip (`MoveToPicker.tsx:44-47`), and the duplicate column header is gone. Remaining signs:
  - The aria label keeps "Move to…" (`MoveToPicker.tsx:46`).
  - The pill counts are tinted (regression 10).
- **B11 Badge family, dense.** The repeats are gone. Noise is left at the primitive level:
  - The Linear chip is triple encoded: tint, coloured text and a dot (`badge.tsx:33-34`).
  - The priority dot and the pill count are Badge lookalikes made with class overrides (`CardView.tsx:221-226`, `StatusPillSwitcher.tsx:66`).
  - In light, "In Progress" yellow on white has the weakest contrast, but it is readable (`route-board-local.light-1440`).

### C. Buttons and controls

- **C1 Button primitive, good.** Five variants, four sizes plus `wrap`. The default is secondary, and each size fixes its own icon size. Icon-only buttons get a tooltip from the aria label. Remaining signs:
  - `icon-sm` uses a 14 px icon, but the direction says 16 px (`src/web/components/ui/button.tsx:24`).
  - The fifth size, `wrap`, has one call site (`button.tsx:28`).
- **C2 Button call sites, dense.** 223 call sites: 113 secondary, 57 ghost, 34 primary, 10 link, 3 danger, 1 default. No legacy variant is left, and className patches fell from 76 to about 20. Remaining signs:
  - The proposals not fully applied (P-02, P-04, P-05) in the table above.
  - Padding patches on dialog footer buttons (`CreateTicketDialog.tsx:146-206`, `StartDialog.tsx:95`, `GroupStartDialog.tsx:109`, `SyncToLinearDialog.tsx:137,146`, `AccountsList.tsx:53`).
  - `hover:text-muted-foreground` is left on sidebar rows (`NavRow.tsx:8`, `SidebarBoardRow.tsx:14`, `SidebarFooterActions.tsx:14`).
- **C3 Inputs and search, good.** Inputs and selects are 32 px, and no placeholder has an ellipsis (`route-inbox.dark-1440`, `route-tickets.light-390`).
- **C4 Selects and filter bars, dense.** The Inbox toolbar holds seven controls on one row at 1440. "Unread only" and "Dismissed" look like secondary buttons at rest, so a toggle and a button cannot be told apart (`route-inbox.dark-1440`). The PR filter bar (`PrFilterBar.tsx:36`) still wraps two segmented groups and three selects into a 480 px column. P-37 only hides it while GitHub is disconnected, so the sandbox cannot show it.
- **C5 Segmented controls, good.** One joined segmented look is used across the switcher, view switch, Today range, inbox filters, theme and PR filters. Remaining sign: the Flow speed control (`FlowToolbar.tsx:41`).
- **C6 Tabs, switch, checkbox, menus, kbd, good.** No change was needed. The settings rail no longer mixes row kinds.

### D. Work screens

- **D1 Page header pattern, dense.** The title shows once at 390, zero counts are gone, and "N rows" shows only with an active filter. It stays dense for these signs:
  - The leftover 44 px band (regression 2).
  - The Slack header counts all rows (2) while the sidebar counts unread (1) (`route-slack.dark-1440`, `ShellContainer.tsx:463`).
- **D2 Today, dense.** The greeting, the duplicate list, the single-chip source row and the one-page pager are gone (`route-today.dark-1440`, `route-today.light-390`). Remaining noise:
  - The Linear glyph is on every row (`EntryRow.tsx:38`).
  - "P0" is on every row, because the P0 count (3) exceeds the row count (2) (`EntryRow.tsx:40-44`).
  - The title case column chip "Needs Input" sits beside "Answer the agent", which says the same thing (`EntryRow.tsx:47-51`).
  - The count select shows a bare "3" (`TodayHeader.tsx:57`).
  - None of these hides the ranked list, so the verdict is dense, not too dense.
- **D3 Inbox, good.** One visible action (Allow) plus the menu. Dismiss and Promote appear on hover or focus at 1440 and sit in the menu at 390. The title is no longer bold for unread, and the 390 toolbar is two rows with the Filters popover (`route-inbox.dark-1440`, `route-inbox.light-390`, `route-board-local-inbox`). Remaining signs:
  - The first row is selected on load with a 2 px accent frame (`src/web/components/ui/item.tsx:46`).
  - Two dots sit on a row (priority and unread).
  - Both rows show the unread dot while "Mark all read" is disabled, because the count includes only item rows, not card rows (`src/web/modules/inbox/domain/inbox-rows.ts:155-156`, `InboxToolbar.tsx:178`). The logic predates the pass, but the dot is now the only unread mark, so the disagreement shows more.
  - New: the hover tap risk (regression 4).
- **D4 Ask, good.** The count is gone. Remaining signs:
  - A disabled Clear fills the header band at 390 (`AskClearButton.tsx:10`, `route-ask.light-390`).
  - The Privacy block is always shown (`AskView.tsx:18`).
- **D5 Tickets, good.** The state chip is hidden when grouped by status, and the Dispatch chip shows only when it adds a fact. The priority is a dot, and cycle and team are gone. Done and Open in Linear are on hover and in the menu. Titles at 390 get about 25 characters (they had 3 to 10) (`route-tickets.dark-1440`, `route-tickets.light-390`). Remaining signs:
  - The chips form a ragged column at 1440, because the invisible hover group keeps its width (`TicketRow.tsx:93`).
  - The first row is selected on load.
  - New: the hover tap risk (regression 4).
- **D6 Pull Requests, good.** The filter bar and the "Select a pull request" hint are hidden while GitHub is disconnected (`route-pull-requests.dark-1440`). Remaining sign: the empty state title is muted above a body in the foreground colour.
- **D7 Errors, good.** No change. Remaining sign: the bare "Project" group-by select on a disconnected source (`ErrorList.tsx:30`).
- **D8 Meetings, good.** One connect button. Remaining sign: the empty band at 390 (regression 2).
- **D9 Calendar, good.** No change. Remaining sign: "Connect it in Settings" next to the "Open Settings" button (`route-calendar.light-390`).
- **D10 Slack, good.** The "From author" chip, "Not classified" and the per-row glyph are gone (`src/shared/slack-rows.ts`). Remaining signs:
  - The DM and Mention chips repeat the group. No proposal covered them.
  - The header count mismatch (D1).
  - "Pick a message to see it here." (`SlackContainer.tsx:153`).

### E. System screens

- **E1 Sidebar, good.** Sentence case labels, muted source icons, one active row, the merged status block, and the collapse control in the header. "Add orchestrator" is above the fold at 1440 (`route-board-local.dark-1440`). Remaining signs:
  - "Orchestrated 9" and "Orchestrator 9" repeat one count (`route-board-orc-orchestrator.dark-1440`).
  - Board rows have no icon slot, so their labels start at x 16 against x 40.
  - "Accounts and Usage" in the nav and "Accounts and usage" in Settings use two spellings.
  - The Dashboards label is cut by the footer at 1440 (`route-today.dark-1440`), as before the pass.
- **E2 App shell and page header, dense.** The title shows once at 390, but the empty or bare-count band is new noise (regression 2). Remaining signs:
  - The Orchestrator tab in the bottom bar badges "1" on Local, which has no orchestrator (`BottomBar.tsx:41`, `route-vault.light-390`).
  - The header count repeats the section badge: "7" and "Worktrees 7" (`route-workspaces.dark-1440`).
- **E3 Accounts and usage, dense.** One primary (Add account), one secondary Save, "Active" gone, and the repeated empty sentence gone (`route-accounts.dark-1440`, `route-settings-accounts.dark-1440`). It stays dense, not good, for these signs:
  - A two-line hint under every field. Five sit on the thresholds card (`route-accounts.light-390`).
  - A "Pin to account" switch on every running session row.
  - The chain row "Default" repeats the account card.
  - The card title outranks the h2 (regression 12).
- **E4 Playbooks, good.** No change. Remaining signs:
  - Semibold mono names (`PlaybookRow.tsx:27`).
  - Three icons on every row.
  - The bare "8" band at 390.
- **E5 Vault, good.** Calm. Remaining sign: the empty band at 390 (`route-vault.light-390`).
- **E6 Archive, good.** Restore is no longer an accent fill. Remaining signs:
  - "0 = never delete" is formula copy.
  - The empty band at 390.
- **E7 Workspaces, good.** The default facts, and the branch that equals the identifier, are gone. The column badge moved right. Remaining signs:
  - A danger "Lost" pill on 5 of 7 rows (`WorktreeRow.tsx:103`).
  - "Folders 0" and "Repos 0" badges (`WorkspaceSection.tsx:29`).
  - At 390, titles cut at about 20 characters (`route-workspaces.light-390`).
- **E8 Flow, good.** No change. Remaining signs:
  - Coloured stripes stay on sources that are off.
  - Zero counts show in red and amber.
  - The unjoined speed control (C5).
- **E9 Settings, good.** The PAGES group is gone, and the section heading is an h2. The setup guides are open because no source is connected, which P-40 allows (`route-settings.dark-1440`). Remaining signs:
  - "Run setup guide" floats above the first card (`RunSetupRow.tsx:30`).
  - At 390, the "Connections" select sits directly above the "Connections" heading (`route-settings.light-390`).
  - The disabled primary Connect on every source card (C2).
- **E10 Board settings, good.** One form, one Save, and the empty state is one muted line (`route-board-local-settings.dark-1440`). Remaining signs:
  - The key "LOCAL" floats about 50 px below the name.
  - The "Create a repository here" title equals its button label.
- **E11 Boards page, good.** No change. Remaining signs:
  - Badges repeat their column heads.
  - Bare "0" values at 390 (`route-boards.light-390`).
  - "Archived boards (0)".
- **E12 Dashboard, dense.** Fills, eyebrow, zero chips and "You are here" are gone. The Local dashboard reads as good. The Orchestrated dashboard stays dense (`route-board-orc-dashboard.dark-1440`):
  - Figures are bordered badges ("Context 42%", "Session 19 h 6 min", "About 2 h 10 min left", `ProgressRowView.tsx:34`).
  - The state chips carry both a dot and an icon ("Working", "Needs input", "No progress").
  - The phase shows twice ("phase 4 of 9" right, "Phase 4 of 9" under the node).
  - A group row is about 170 px tall for three nodes.
  - "0 of 3 loops running" stays in the meta line (P-43 in the table above).
  - The groups are a scan surface, so this is dense, not too dense.
- **E13 Command centre, dense.** The header holds one line with the reason under it, the bands are untinted, Reply sits behind a click, and the pane is closed (`route-board-orc-orchestrator.dark-1440`). Remaining signs:
  - The lamp "needs input" and the line "Needs your answer" say the same thing on GROUP-22. That is noise.
  - Each tile has three ruled bands and runs about 865 px wide (regression 13).
  - The disabled Start shows as a pale accent block in the header.
  - The tiles are a scan surface, so this is dense, not too dense.
- **E14 Setup and first run, good (code only).** Button vocabulary and 32 px controls. Remaining signs:
  - Two Skip buttons (`SetupFooter.tsx:37,54`).
  - "Setup, step n of m" next to the progress segments (`StepProgressBar.tsx:12`).
  - A checkbox and a dot mixed as status marks (`PrerequisiteChecklist.tsx:81`).

## Fixed after this audit (commit 0442ea66)

- Regression 1: on a done card the lost session Resume is secondary, so Clean up now is the one primary.
- Regression 2: the 390 page header bar hides when it holds only the hidden title (`page-header-bare` in globals.css).
- Regression 3: the panel start error block shows the plain heading and cause from `errorCopy` (the copy the card used to show), then the stderr.
- Regression 4: hover revealed row actions on Inbox and Tickets take no pointer events until the row is hovered or focused, so a tap on a wide touch screen does nothing.
- P-05: the last six "Try again" buttons read "Retry". P-02: the per card Connect buttons in Settings, Connections are secondary.
- The empty Activity row has no chevron. The card lamp count names itself in its title ("working, 2 sessions").

## Residuals kept

- P-08: the Flow speed control stays a set of separate toggles.
- The Details reference column keeps its 40 percent cap over a live terminal, so a long column scrolls (unchanged behaviour).
- The out of scope defects of audit.md stay for their own tickets.

## Fix round after Yash's review (commits b31ff645, be121da7)

Delegate findings:
- A1: on a done card with a lost session, Resume is the one primary in the session row and Clean up now is secondary (it deletes the workspace, so it carries no accent).
- A2: a More menu with one item shows that action as a labelled button in the actions row (`moreMenuItems` in `modules/detail/domain/panel-actions.ts`, tested). Reset alone reads as danger text with the Eraser glyph. Unwind alone stays a menu, because it asks for a destination (To Do or Inbox) in a submenu.

Regressions 5 to 13:
- 5: the capped reference column snaps to section starts (`snap-y snap-proximity`, `snap-start` on each section) and ends on a hairline with the scrollbar shown. Proximity snapping can still stop with a control cut at the bottom edge while the user scrolls; at rest the column opens on a section start.
- 6: the empty Activity row has no chevron (fixed in 0442ea66, verified in the code).
- 7: Resume and Restart sit at the right edge of the session row (`ml-auto`).
- 8: a lost card with two or more sessions reads "Session lost, 2 sessions".
- 9: the source tile hides only when every card on the board shares the source (`commonSource`, tested with a mixed board).
- 10: the 390 column pills show the plain count of the column header.
- 11: the group card header row is the height of a ticket card header row (18px chevron button).
- 12: the card titles in Settings, Accounts and usage (and the two sibling sections with the same inversion) sit below the section h2.
- 13: the command centre band column is capped at 672px.

Proposals not fully applied before:
- P-04: Start another session keeps its label and shows the spinner while a start runs.
- P-43: the dashboard status line shows "n of m loops running" only while a loop runs.
- P-08: the Flow speed control uses the joined segmented look.

Behaviour defects, fixed in this card at Yash's request, each with a node:test:
- The session lamp and the lost block read one predicate (`isActiveSessionLost`), so a lost session shows "lost" in the lamp.
- A todo panel shows Start (`showStartButton`), disabled while a start is in flight.
- The start error block in the panel has Retry, the same call as the board card (`showStartRetry`).
- Run Claude is disabled with "Claude is working in this session" while the session works (`runClaudeBlockedTitle`); Start another session keeps its own check (`startAnotherBlockedTitle`).

## Re-audit after the fix round

Evidence: the after shots recaptured from HEAD 7be1e794, dark 1440 and light 390 first. Code was read for the states with no capture: the More menu with one item, Start in a todo panel, Retry in the start error panel, Run Claude while Claude works, and Start another session while a start runs.

### Fix round checks

| Claim | Result | Evidence |
|-|-|-|
| A1: done and lost panel, Resume is the one primary, Clean up now is secondary | PASS | `panel-APP-104.dark-1440`, `panel-APP-104.light-390` |
| A2: a More menu with one item shows a labelled button | PASS | "Reset" alone as danger text on `panel-APP-104`, `panel-APP-116`, `panel-APP-118`. "Move to Inbox" alone on `panel-APP-131`, `panel-APP-132`. Code: `PanelMoreMenu.tsx`, `moreMenuItems` in `panel-actions.ts` |
| 5: the capped reference column snaps to section starts and ends on a hairline | PASS, with new regression N3 | `panel-APP-118-details.dark-1440`: the cut falls between "Assign to me" and the composer, on a hairline. No control is cut in half. The scrollbar does not show in the captures |
| 6: the empty Activity row has no chevron | PASS | "Activity none" on `panel-APP-131.dark-1440` |
| 7: Resume and Restart sit at the right edge of the session row | PASS, with new regression N2 | `panel-APP-104.dark-1440`, `panel-GROUP-22-orc.dark-1440`, `panel-GROUP-21-orc.dark-1440` |
| Run Claude is disabled while Claude works | PASS | `panel-APP-118.dark-1440` shows the muted Run Claude. Code: `RunClaudeButton.tsx:12-19`, `runClaudeBlockedTitle` in `pause-copy.ts:63` |
| P-04: Start another session keeps its label and shows a spinner while a start runs | PASS (code only) | `StartAnotherSessionButton.tsx:33-38` |
| Todo panel shows Start as the one primary | PASS | `panel-APP-131.dark-1440`, `panel-APP-131.light-390`, `panel-APP-132.dark-1440`. Start is disabled while a start runs (`PanelHeader.tsx:272`) |
| Start error panel has Retry | PASS, with new regression N1 | `panel-APP-133.dark-1440`, `panel-APP-133.light-390`. The plain cause line also shows (regression 3 stays fixed) |
| The lamp says lost above the Session lost block | PASS | "terminal · lost" on `panel-GROUP-22-orc.dark-1440` and `panel-GROUP-21-orc.dark-1440` |
| 9: source tiles hide only when every card shares one source | PASS | `route-board-local.dark-1440`: the board mixes Linear, review and group cards, and every Linear card keeps its tile. Code: `card-marks.ts:36-44` |
| 8: a lost card with two or more sessions reads "Session lost, 2 sessions" | PASS (code only) | Every lost card in the seed has one session, so `route-board-local.dark-1440` shows "Session lost" on APP-115 and APP-116, which is correct. Code: `CardView.tsx:139-142` |
| 11: the group card header is the height of a ticket card header | PASS | `route-board-local.dark-1440`: GROUP-1 and APP-131 have the same identifier to title offset. Same on the Orchestrated board (`panel-GROUP-22-orc.dark-1440`) |
| 10: the 390 column pills show plain counts | PASS | `route-board-local.light-390` |
| 12: card titles sit below the section h2 | PASS | `route-settings-accounts.dark-1440`: "Usage thresholds" is smaller than the "Accounts and usage" h2. `route-accounts.dark-1440`: the section headings sit below the page title |
| P-43: no "0 of n loops running" when no loop runs | PASS | `route-board-orc-dashboard.dark-1440`: the meta line has no loop count |
| 13: the command centre band column is capped and the tiles do not stretch | PASS | `route-board-orc-orchestrator.dark-1440`: the column is about 672 px wide |
| P-08: the Flow speed control is joined | PASS | `route-flow.dark-1440` |

All 18 claims pass. Three of them bring a new regression.

### New regressions

1. **N1. Two start actions on the start error panel.** The header shows the primary Start, and the error block shows Retry. Both start the card. `showStartButton` checks only the column, so it does not see the start error. The fix is to hide Start when `startError` is set, because Retry already covers it.
   - Shots: `panel-APP-133.dark-1440`, `panel-APP-133.light-390`.
   - Code: `src/web/modules/detail/domain/panel-actions.ts:23`, `src/web/modules/detail/components/PanelHeader.tsx:268`.
2. **N2. The "+" button floats in the middle of the session row.** The children slot and the resume controls each have `ml-auto`, so the free space splits between them. "+" sits halfway between the lamp and Resume. The fix is to remove `ml-auto` from one of the two, so "+" sits next to Resume.
   - Shots: `panel-APP-116.dark-1440`, `panel-APP-115.light-390`.
   - Code: `src/web/modules/detail/components/SessionFlowRow.tsx:49`, `src/web/modules/detail/components/SessionLostSection.tsx:37`.
3. **N3. The snap removes the top inset of the capped reference column.** `snap-start` on the first section scrolls the column past its 24 px top padding, because the column has no scroll padding. "Pull requests" then sits about 6 px below the session row hairline. At 390, the column also ends on the "Linear" heading with no content under it. The fix is a top scroll padding equal to the space-xl inset.
   - Shots: `panel-APP-118-details.dark-1440`, `panel-APP-118-details.light-390`.
   - Code: `src/web/modules/detail/components/PanelFrame.tsx:161`, `src/web/styles/tokens.css:323`.

Signs that are not regressions:
- On a started card where Reset is the only More item, Reset is now a visible red text button in the actions row (`panel-APP-116`, `panel-APP-118`). This follows the A2 decision. It is ghost, not filled, so it does not compete with the primary.
- On APP-132, Start is the primary although APP-131 blocks the card. The server accepts a manual start of a blocked card, so this is not a defect.
- The board cards GROUP-21 and GROUP-22 show no lost mark, but their panels say lost. The card reads `sessionLost`, and the panel reads `isActiveSessionLost`. The disagreement is older than this pass, but the panel lamp now makes it more visible.

### Updated verdicts

| # | Surface | After audit 2 | After the fix round | Note |
|-|-|-|-|-|
| A1 | Panel header and actions | good | good | One primary on done panels. Sign: N1 |
| A2 | Account row | good (code only) | good (code only) | No change |
| A3 | Session flow row and switcher | good | good | Resume and Restart right aligned, lamp agrees with the lost block. Sign: N2 |
| A4 | Terminal region frame | good | good | No change |
| A5 | Reference column overall | good | good | No control is cut at rest. Sign: N3 |
| A6 | ReferenceBlocks | good | good | Retry and the plain cause are in the start error block |
| A7 | PrList | good | good | No change |
| A8 | ReviewPrBlock | good | good | No change |
| A9 | BlockedByField | good | good | No change |
| A10 | OrchestratorField | good (code only) | good (code only) | No change |
| A11 | LinearSection | good | good | No change |
| A12 | CardTimeline | good | good | The dead chevron is gone |
| A13 | SessionLostSection and ResumeTargetLine | good | good | Resume is the one primary |
| A14 | PanelNotice and notes | good (code only) | good (code only) | No change |
| A15 | Panel at 390 px | good | good | `panel-APP-104.light-390`, `panel-APP-131.light-390` |
| B1 | Ticket card | dense | dense | The session count names itself. Signs left: the APP-115 header wrap, three dots on APP-119, the green PR chip with failing checks |
| B2 | Card with start error | good | good | No change |
| B3 | Lost session card | good | good | The session count shows from two sessions |
| B4 | Review card | good | good | The review tile now shows on the mixed board, as it should |
| B5 | Group card | good | good | The header height matches a ticket card |
| B6 | Group member row | good | good | No change |
| B7 | Column header | good | good | No change |
| B8 | Column body and empty column | good | good | No change |
| B9 | Card on hover | good | good | No change |
| B10 | Board at 390 px (carousel) | good | good | Plain pill counts |
| B11 | Badge family | dense | dense | The primitive signs stay: the triple encoded Linear chip, Badge lookalikes |
| E3 | Accounts and usage | dense | dense | The heading rank is fixed. Signs left: a two-line hint under every field, a "Pin to account" switch on every session row, the chain row repeats the account card |
| E8 | Flow | good | good | The speed control is joined. Signs left: stripes on sources that are off, zero counts in red and amber |
| E12 | Dashboard | dense | dense | The zero loop line is gone. Signs left: bordered figure badges, a dot and an icon on state chips, the phase shown twice |
| E13 | Orchestrator command centre | dense | dense | The tiles no longer stretch. Signs left: "needs input" next to "Needs your answer", three ruled bands per tile, the disabled Start as a pale accent block |

No surface is too dense. No verdict changed, so the totals stay at 46 good, 10 dense, 0 too dense. N1 to N3 should be fixed before ship.

## Fixed after the re-audit (commit a5903575)

- N1: a To Do card with a start error shows no header Start; Retry in the error block is the one start action (`showStartButton`, tested).
- N2: the session row keeps Start another session beside the switcher and only the trailing Resume and Restart group pushes to the right edge.
- N3: the capped reference column no longer snaps, so its top inset stays; it ends on the hairline and scrolls. A scroll edge can still cross content mid scroll, which no CSS can prevent for content taller than the cap.
