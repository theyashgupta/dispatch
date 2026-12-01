# LOCAL-243 taste pass: proposals

Answer by id: accept, reject, or change. Where a proposal has options, name the option (for example "P-15 B"). Option A is the recommended one. Nothing here is applied before your answer. Each line says what changes and why; the audit row it comes from is in brackets.

Tokens, fonts and the radius scale stay. Every proposal that touches a value the design contract or the orchestration UI spec fixes is marked **contract** and is an option only.

## Buttons and controls, app-wide (mockup: `mockups/buttons.html`)

- **P-01 Button vocabulary.** Five variants (primary, secondary, ghost, danger, link) and four sizes (sm 28, md 32, icon-sm 28, icon-md 32) replace 8 variants and 11 sizes, each size fixes its own icon size, because four secondary looks and per call site icon sizes make peers look unequal. [C1, C2]
  - A: secondary is the card surface with a hairline (raised).
  - B: secondary is the current inset fill with a hairline.
- **P-02 One primary per view.** The default variant stops being the accent fill, so a call site must ask for primary; the extra primaries become secondary (Accounts Save buttons, one Save per Board settings card, the Meetings second button, Restore on every archive row), because the accent should mark the one next step. [C2, E3, E10, D8]
- **P-03 Quiet icon buttons with names.** Ghost icon buttons rest in the muted text role and turn to the text colour on hover (13 call sites cancel their hover today), and every icon only button shows a tooltip with its aria label (36 of 47 show nothing on hover). [C2, A cross-cutting]
- **P-04 Working state.** A working button shows the spinner in its icon slot and keeps its label, instead of a spinner plus a "Saving…" label swap, because the label then says the same thing twice and the button changes width. [C2]
- **P-05 One verb per action.** "Retry" everywhere for a retry (not "Try again"), "Unwind" for groups and members, the paused loop button becomes "Resume loop" so it no longer shares a name with the lost session Resume, "Continue on the active account" becomes "Use active account", the panel "Sync Linear" takes the label of the dialog it opens, "Sync to Linear". [C2, A1, A2]
- **P-06 Reset reads as destructive.** Reset (it deletes the session, workspace and branch) gets the Eraser glyph instead of RotateCcw, which mirrors the Retry and Restart glyph. [A1, A15]
  - A: ghost with danger text, in the overflow menu of P-15.
  - B: outline danger button, visible in the action row.
- **P-07 Controls at one height.** Inputs, selects, search fields and segmented toggles are 32 px with one text size and one search field pattern (leading 14 px icon); placeholders lose their ellipsis ("Search tickets"). [C3, C4, C5]
- **P-08 One segmented control.** The seven segmented controls (session switcher, view switch, Today range, filters, theme, PR filters, settings tabs) share one look: joined outline, accent tint on the selected segment. [C5]

## Shell and sidebar (mockup: `mockups/sidebar.html`)

- **P-09 Sentence case labels (contract).** Sidebar sections, board column headers, command centre bands and dashboard section labels drop uppercase and wide tracking.
  - A: sentence case, medium weight, muted ("Sources", "To do").
  - B: keep uppercase, drop the wide tracking to zero.
  - C: keep as today.
- **P-10 Wordmark (contract).**
  - A: keep the tracked "DISPATCH" wordmark as the brand.
  - B: "Dispatch" in sentence case at the display size, no tracking.
- **P-11 Muted source icons.** The six source icons in the sidebar take the muted text role instead of their brand colours, because the label already names the source and colour in navigation decides nothing. [E1]
  - A: muted in navigation, brand colour kept inside content (PR rows, inbox rows).
  - B: keep brand colours.
- **P-12 One active row.** Only the current page row carries the accent tint; the board row shows the accent tint only on board routes and a plain text weight otherwise, because two active rows make the reader ask where they are. [E1]
- **P-13 Compact sidebar footer.** The Linear sync line and the usage chip merge into one status block with one look, and the collapse control moves into the sidebar header, so the board rows stay above the fold at 1440 by 900. [E1]
- **P-14 One title at 390 px.** The page title shows once (in the top bar), and header counts of 0 and the "N rows" text without an active filter go away. [D1, E2]

## Ticket detail panel (mockup: `mockups/panel.html`)

- **P-15 Panel header in two rows.** Row 1: identifier as the Linear link (it replaces the Open in Linear button of the comment box), state chip, team and cycle, cost, then the icon group (Ask, editors, fullscreen) and close pinned top right. Row 2: the title, up to two lines. Actions follow on their own row, primary last. The title stops truncating to two or three words and close stops moving between rows. [A1]
  - A: labelled actions row, rare actions (Unwind, Reset, Move to Inbox, Sync Linear) in one "More" menu.
  - B: every action visible as a labelled button on the actions row (wraps when it must).
- **P-16 Account and resume line leave the header.** The account shows in the session row and only when more than one account exists or the login is stale; the resume target shows once, beside Resume. They are status, not actions, and today they push close to a second or third row. [A1, A2, A13]
- **P-17 Session row.** The flow row and the session controls become one row: session lamp (the signature), session switcher, then Start another session and Run Claude. [A3]
  - A: replace the four box diagram with the lamp and the stage word ("terminal · working").
  - B: keep the four stages as a one row segmented strip, 24 px tall.
  - C: keep the four box diagram, only fix its borders and padding.
- **P-18 Lost session: Resume where the eye is.** Resume moves to the session row as the primary, the helper becomes one sentence ("Resume reopens the same conversation in the same worktree"), and "(likely after a reboot)" goes, because the main action of a lost card sits 680 px below its context today. [A13]
- **P-19 One panel inset.** Header, rows, reference column, notes, lost section and terminal frame start 16 px in, because two insets (24 and 16) show as an 8 px step on every panel. [A5, A4]
- **P-20 One section style in the reference column.** One heading style (sentence case, medium, muted), gap only between sections (no rules, no boxed section), upright empty states without a period, counts only from 2 ("Pull requests" with one PR). [A5, A6, A7, A11, A12]
- **P-21 Empty sections take one line.** No "No description." line; an empty Blocked by is one row ("Blocked by" and "+ Add"); an empty Activity is one collapsed row ("Activity, none"); "Members (0)" is hidden. A sparse ticket stops filling half the panel with scaffolding. [A5, A9, A12, A6]
- **P-22 Linear section as one group.** The section gets a "Linear" heading, the comments sit above the composer in the same group, Comments and Activity share one disclosure pattern (chevron left, right when closed, down when open). [A11, A12]
- **P-23 Review verdict once.** On a review card the verdict shows in the header block only, not again as the Status notice. [A8]
- **P-24 Member rows without the repeated source tile.** The source tile shows on a member row only when the group mixes sources. [A6]
- **P-25 Panel on a phone.** Back is fixed top left, the title wraps to two lines, the actions row keeps short labels and the rest goes into "More" with labels, so Reset and Clean up are never unlabelled squares. [A15]

## Board card and member row (mockups: `mockups/card.html`, `mockups/board.html`)

- **P-26 Card header without repeats.** The Linear state chip shows only when it disagrees with the column, team and cycle leave the card (they stay in the panel), and the age and the needs input question get the room. [B1, B11]
  - A: also hide the Linear source tile when every card on the board comes from Linear.
  - B: keep the source tile on every card.
- **P-27 Start error card in two lines.** The card shows the failure heading and Retry; the detail line and the stderr move to the panel, and the Details link goes (a click on the card opens the panel). [B2]
- **P-28 Lost card says lost once.** The "Lost" chip goes when the "Session lost" notice shows. [B3]
  - A: Resume on the card is a secondary button (one primary per view, the board can hold many lost cards).
  - B: Resume stays the accent primary.
- **P-29 Group card chip.** The Layers tile and the "3 tickets" chip merge into one chip (Layers icon and count). [B5]
- **P-30 Column header.** The count becomes plain muted text and the colour lives in the underline only; "Automatic only" on Agent done becomes a lock glyph with the existing text as its tooltip. [B7]
- **P-31 Board on a phone.** "Move to…" on each card becomes an icon button with its label as tooltip and aria label, and the column header under the active pill goes. [B10]

## Work screens (mockups: `mockups/inbox.html`, `mockups/today.html`, `mockups/tickets.html`)

- **P-32 Today in one list.** No greeting (the header says Today, the date moves under it), "P0" and "Top of your list" merge into one ranked list with the first rows marked P0, the single chip source row and the one page pager go. [D2]
- **P-33 Inbox rows with one visible action.** Allow stays visible; Dismiss and Promote show on hover at 1440 and sit in the row menu at 390; unread is the accent dot only, not also a bold title; "Dismissed (0)" becomes "Dismissed". [D3]
  - A: Dismiss and Promote on hover.
  - B: Dismiss and Promote always visible as ghost buttons, Allow secondary.
- **P-34 Inbox filters on a phone.** Range, grouping and the Dismissed toggle move into one "Filters" popover at 390, so the first item is not four toolbar rows down. [D3]
- **P-35 Tickets rows by one rule.** A chip shows only when it can differ between visible rows and does not repeat the group header: identifier, priority dot, Linear state (hidden when grouped by status), the Dispatch column only when it says something Linear does not; Start stays visible, Done and Open in Linear go to hover and the row menu. [D5]
- **P-36 Slack rows.** The "From author" chip (repeats the title), the "Not classified" line without a reason and the source glyph on every row go. [D10]
- **P-37 Empty sources stay quiet.** Pull Requests hides its filter bar and the "Select a pull request" hint while GitHub is disconnected; Meetings shows one connect button, not two. [D6, D8]

## System screens (mockups: `mockups/accounts.html`, `mockups/settings.html`, `mockups/command-centre.html`, `mockups/dashboard.html`)

- **P-38 Accounts and usage with one primary.** Add account is the one primary; threshold and hysteresis share one secondary Save; one of "Active" and "In use" goes (In use stays, it is the chain fact); the empty registry sentence that repeats the intro goes; the two hints become one line each under their field. [E3]
- **P-39 Board settings as one form.** Name, Repositories and Linear team keys sit in one form with one Save at the end, card descriptions that restate the field label go, the bordered empty block becomes one muted line. [E10]
- **P-40 Settings without the second nav.** The PAGES group in the settings rail (a copy of the sidebar System group) goes, the second h1 inside the panel becomes the section heading, connection setup guides start closed once a source is connected. [E9]
- **P-41 Command centre header and tiles.** Start and Settings sit on the header line with the supervisor reason as one muted line under the header (not inside it), each Needs you tile shows a Reply button that opens the reply field in place, the per tile character count goes, the duplicate empty state in the pane goes. [E13]
- **P-42 Command centre band tint (contract).**
  - A: no tint on the Needs you and Done bands, the band heading and the tile lamp carry the state.
  - B: keep the tints.
- **P-43 Dashboard without repeats.** The board name eyebrow, the "Left on this board" pills (they repeat the tiles), the "0 of 3 loops running" badge, the zero count chips and the "You are here" pill go. [E12]
- **P-44 Dashboard fills (contract).**
  - A: the red hatch, amber tint and red wash become a glyph and a pill only, so the one item that needs you stands out.
  - B: keep the fills.
- **P-45 Workspaces rows.** Default facts that are the same on every row ("0 KB", "no commits read", "when Done") and the branch when it equals the identifier go; the column badge moves to the right meta group. [E7]

## Not proposed

- Behaviour defects found by the audit (flow row and lost block disagree, the panel Start button never renders, Run Claude shows while Claude works) are listed in `audit.md` as separate tickets.
- No token, font family or radius value changes. The terminal content keeps its theme; P-19 only moves its frame.
