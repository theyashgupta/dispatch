# Orchestrator UI Spec

Status: accepted. Date: 2026-10-06. Ticket: LOCAL-84. Design records: `docs/standards/orchestration-design.md` (cited as D-1 to D-9).

This spec is the screen contract for the UI tickets LOCAL-85 to LOCAL-93. It gives the routes, the layout at each width, the parts with their primitives and copy, and the empty, loading, error and stale states of each screen. A UI ticket follows this spec. A change to this spec is a new dated entry in this file.

LOCAL-256 (2026-12-07) removed the board orchestrator. Screens 3 to 6 are deleted. Screens 1 and 2 stay. The entry 2026-12-07 (LOCAL-256) under "Changes" gives the details. The older entries under "Changes" stay as history.

Terms: "Supervisor" is the server code that watches the sessions. The session start saga keeps the name "orchestration" (term rule in the glossary of the design records).

Table rules:

- In a parts table, the primitive cell names a file in `src/web/components/ui/` in a code span. "Added by the UI ticket" means that the UI ticket adds the primitive with `npx shadcn@latest add`. "Module component" means plain elements with token classes inside a module. Only the group progress bar uses it. Frontend rule 10 allows plain elements only in the allowed custom families, so LOCAL-92 adds the segmented progress bar to "Allowed custom families" in `docs/standards/frontend-architecture.md` in the same change (U2-07).
- Layout widths: the 1440 px rules apply at 1280 px and wider. The 1024 px rules apply from 768 px to 1279 px. The 390 px rules apply below 768 px.
- In a states table, each screen has the rows Empty, Loading, Error and Stale. Stale means that the board stream is disconnected and the screen shows the last data that it received.

## Inputs

| Input                               | What the screens read                                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-1 Board model                     | `key`, `name`, `workspaceRoot`, `repositories` (path, base branch, check command), `linearTeamKeys`, `policy`, `archived`. The default board `LOCAL` reads `workspaceRoot` from `Config` and its repositories from the workspace folders of the store (`workspaceFolders`), as today (D-1 amendment of 2026-10-06). Screens 1 and 2. |
| D-2 Card identifiers                | The key pattern `^[A-Z][A-Z0-9]{1,5}$` and the reserved keys. Card ids `<KEY>-<n>`. Screen 1 form.                                                                                                                                                                                                                                   |
| D-3 Supervisor duties               | The 12 session states and the restart and resume rules. The state labels in "Cross-screen rules".                                                                                                                                                                                                                                    |
| Board scope (old D-4)               | The `board` query parameter (default board when it is absent). LOCAL-256 deleted the rest of D-4. Routes.                                                                                                                                                                                                                            |
| D-5 Loop progress protocol          | `loopProgress` on a group card (units, current unit, current phase, gate results), and the session meters `contextPercent`, `model`, `cost` and `usage`. Screen 1.                                                                                                                                                                   |
| D-6 Policy per board                | The policy fields, their values and defaults. No field offers usage credits. Only the user edits the policy, on the board settings page.                                                                                                                                                                                             |
| `docs/standards/design-contract.md` | The tokens of `src/web/styles/tokens.css`, the density scale, the contrast floor, the focus outline (2 px solid `--accent`, offset 2 px) and the chrome dimensions (`--nav-width` 240 px, `--page-header-height` 52 px, 44 px on narrow screens). All screens.                                                                       |

## Information architecture

### Routes

- The routes of today stay. Each URL of today shows the default board `LOCAL`, as today.
- The pages `/boards/<KEY>` (board), `/boards/<KEY>/inbox` and `/boards/<KEY>/settings` carry the board key in the path. The old addresses `/board` and `/inbox` still open and go to the keyed address. An old link to `/dashboard`, `/orchestrator`, `/boards/<KEY>/dashboard` or `/boards/<KEY>/orchestrator` opens the board (LOCAL-256).
- Each other board-scoped route takes the search parameter `board` with the board key. When the parameter is absent, the route shows the default board (D-4). The board-scoped routes are the pages that read the board snapshot today: `/board`, `/inbox`, `/today`, `/tickets`, `/workspaces`, `/flow` and `/archive`. The source pages (`/pull-requests`, `/meetings`, `/calendar`) read only the global source data or look up cards. They keep the `board` parameter in their links and open the cards of the selected board.
- The selected board is the path key on a keyed page, else the `board` parameter of the current URL. A link inside the app keeps the board of the current URL.
- An unknown or archived `board` key shows the default board `LOCAL` and the toast "Board <KEY> is not available." When the user archives the selected board, the app goes to the same page on the default board.
- New route `/boards`: the boards page (Screen 1). It is not board-scoped.
- The ticket detail panel stays as today: a fixed right panel above the page. Escape closes the detail panel first.

### Where each screen lives

| Screen                    | Route or place                              | How the user gets to it                                                                                                                       |
| ------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Boards page            | `/boards`                                   | The command palette entry "Manage boards". The icon of the Boards section in the collapsed sidebar.                                           |
| 2. Sidebar Boards section | The sidebar content, after the System group | It always shows. The shortcut `b` opens the command palette with the Boards group only. The command palette entries "Switch to board <name>". |

Navigation rules:

- With one board, the shell is the shell of today. It shows the Boards section with one board and the "Create board" row.
- The command palette entry "Manage boards" is not visible chrome. It shows only when the user opens the palette.
- The page title of a board-scoped page is the page name. When more than one board exists, the title is "<page name> · <board name>", for example "Board · Dispatch". With one board, the title stays "Board", as today.

## Screen 1: Boards page

### Purpose

The user sees all boards in one list, adds a board, edits a board and archives a board. LOCAL-85 and LOCAL-87 build this screen.

### Data

- Each board row of D-1: `key`, `name`, `repositories`, `archived`.
- Counts per board from the snapshot of that board: running sessions (cards with a live session, the cards that show the Live session chip of today), open groups (group cards not in Done) and the attention count of the board.
- For the create form: the keys of all boards and the Linear team keys that the store knows (D-2).
- For the default board edit form: the `Config` field `workspaceRoot` and the store list `workspaceFolders` (D-1 amendment of 2026-10-06).

### Layout

- **1440 px:** the page body column of the design contract (720 px maximum width, centered). The page header holds the title "Boards" and the button "New board". Below it, one `table` with one row per board. The columns are Name, Key, Repositories, Running, Open groups, Attention and a row menu. Archived boards are in a `collapsible` section "Archived boards" below the table.
- **1024 px:** the same table. The Repositories cell shows the count ("2 repositories") in place of the folder names.
- **390 px:** no table. Each board is one `item` in a list: the name and the key on the first line, the three counts as `badge` parts on the second line, and the row menu at the right. The "New board" button stays in the page header.

### Parts

| Part                          | Primitive                  | Copy                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New board button              | `button`                   | "New board"                                                                                                                                                                                                                                                                                                   |
| Board list (1440 px, 1024 px) | `table`                    | Column heads: "Name", "Key", "Repositories", "Running", "Open groups", "Attention"                                                                                                                                                                                                                            |
| Board list (390 px)           | `item`                     | "<name>" and "<KEY>" on line 1                                                                                                                                                                                                                                                                                |
| Default board mark            | `badge`                    | "Default" beside the name of `LOCAL`                                                                                                                                                                                                                                                                          |
| Count cells                   | `badge`                    | "<n> running", "<n> open groups" ("1 open group"), "<n> need attention" ("1 needs attention"). A zero shows "0" with no badge.                                                                                                                                                                                |
| Row menu                      | `dropdown-menu`            | Trigger label "Board actions". Items: "Open board", "Edit", "Archive". The default board has no "Archive" item.                                                                                                                                                                                               |
| Create and edit form          | `dialog`                   | Title "New board" or "Edit board <name>". Buttons "Create board" or "Save", and "Cancel".                                                                                                                                                                                                                     |
| Key field                     | `field`, `label`, `input`  | Label "Key". Help "2 to 6 capital letters or digits. It starts with a letter. You cannot change it later." Read-only in the edit form.                                                                                                                                                                        |
| Key errors                    | `field`                    | "Use 2 to 6 capital letters or digits, starting with a letter." "LOCAL and GROUP are reserved." "Board <name> uses this key." "Linear team <KEY> uses this key."                                                                                                                                              |
| Name field                    | `field`, `label`, `input`  | Label "Name". Error "Enter a name."                                                                                                                                                                                                                                                                           |
| Workspace root field          | `field`, `label`, `input`  | Label "Sessions folder". Help "Dispatch makes one folder for each session in this folder." Error "This folder does not exist."                                                                                                                                                                                |
| Repository rows               | `field`, `input`, `button` | Labels "Repository path", "Base branch", "Check command". Placeholder of the check command "npm run check". Buttons "Add repository" and "Remove". Error "Add at least one repository."                                                                                                                       |
| Linear team keys field        | `field`, `label`, `input`  | Label "Linear team keys". Help "New Linear issues of these teams go to this board. Separate keys with a comma."                                                                                                                                                                                               |
| Linear key warning            | `alert`, `badge`           | "Linear team <KEY> has the same key as this board. Dispatch skips each Linear issue whose id is already a card id." It shows on the edit form, and a `badge` "Key clash" shows on the board row, when the warning of D-2 applies.                                                                             |
| Default board note            | `alert`                    | "The default board reads its repositories from Settings, Workspaces. A change here also changes that list. It picks the base branch at each start and runs `npm run check`." It shows in the edit form of `LOCAL`. That form shows the path of each repository row only.                                      |
| Archive confirm               | `alert-dialog`             | Title "Archive board <name>?" Body "The board leaves the Boards section. Its cards and sessions stay. You can restore it from Archived boards." Buttons "Archive board" and "Cancel". The "Archive" menu item is disabled when sessions run, with the reason below it: "Stop the <n> running sessions first." |
| Archived boards section       | `collapsible`, `table`     | Trigger "Archived boards (<n>)". Row action "Restore".                                                                                                                                                                                                                                                        |
| Save result                   | `sonner`                   | "Board <name> created." "Board <name> saved." "Board <name> archived." "Board <name> restored."                                                                                                                                                                                                               |

### States

| State        | What shows                                                                                                                                                                      | Copy                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Empty        | Only the default board exists. The table shows its one row, and an `empty` block below the table invites a second board.                                                        | Title "One board". Body "Add a board to keep a second project apart from this one." Button "New board".       |
| Loading      | Three `skeleton` rows in the table (three `skeleton` items at 390 px). The "New board" button is disabled.                                                                      | Screen reader text "Loading boards".                                                                          |
| Error        | An `alert` in place of the table, with a retry button. The "New board" button is disabled.                                                                                      | "Boards did not load: <error message>." Button "Try again".                                                   |
| Stale        | The last rows stay. A `badge` beside the title shows the time of the last update. The count cells keep their last values.                                                       | "Counts from <time>". The shell shows "Disconnected, reconnecting…" as today.                                 |
| Action error | A failed create, save, archive or restore. In the dialog, an `alert` above the buttons; the dialog stays open with the values. For archive and restore, a `sonner` error toast. | "<Action> failed: <error message>." Button "Try again". For example "Create board failed: the key is in use." |

## Screen 2: Sidebar Boards section

### Purpose

The user moves between boards from any page. The section lists every active board with its attention count and its running loops, so the user sees which board needs them. LOCAL-102 replaces the header switcher of LOCAL-87 with this section.

### Data

- The board rows of D-1 that are not archived: `key` and `name`.
- The attention count and the number of running loops of each board, as in Screen 1.
- The selected board: the path key on a keyed page, else the `board` parameter of the current URL, else `LOCAL`.

### Layout

- **1440 px:** the section is the last group in the sidebar content, after the System group, so a long board list never pushes the pages out of view. The label "Boards" is a button with a chevron. Below it, one row per board, then the row "Create board". The sidebar header keeps the glyph and the wordmark only.
- **1024 px:** the same as 1440 px. When the sidebar is collapsed (56 px), the section is one icon row labeled "Boards" (tooltip on hover) that opens `/boards`.
- **390 px:** the sidebar is a `sheet` as today. The section shows as at 1440 px. The sheet closes after the user selects a board or "Create board". A long board name truncates and the row does not scroll sideways.

### Parts

| Part                    | Primitive               | Copy                                                                                                                                |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Section label           | `collapsible`, `button` | "Boards". `aria-expanded` is set. Enter and Space fold and unfold the section. The section is open by default and is not stored.    |
| Board row               | `sidebar` menu button   | "<board name>", truncated, with the full name in the `title` attribute. The selected board is marked active and has `aria-current`. |
| Attention count per row | `badge`                 | "<n>" when the count is above 0. Accessible name "<n> items need attention". No badge at 0.                                         |
| Running loops per row   | muted text              | "<n>" when the number is above 0. Accessible name "<n> running loops".                                                              |
| Create board row        | `sidebar` menu button   | "Create board". It opens `/boards?dialog=new`.                                                                                      |
| Shortcut hint           | `kbd`                   | The cheat sheet row "Switch board" with the key "B" in the Global group. The row always shows.                                      |
| Palette entries         | `command`               | One entry per board: "Switch to board <name>". The selected board has no entry. Group heading "Boards".                             |

Rules:

- The section always shows, also with one board. The list holds active boards only.
- A board row opens the kanban board of that board (`/boards/<KEY>`).
- The shortcut is `b` with no modifier. No binding of today uses it. Mod+B toggles the sidebar (`src/web/components/ui/sidebar.tsx`), and Mod+Shift+B opens the bookmarks bar in Chrome, so the shortcut uses no modifier. It is a global binding like `n`. It opens the command palette with the Boards group only: the entries "Switch to board <name>", "Manage boards" and "Create board". Typing filters inside the group, and the palette shows no ticket results. It does nothing when a text field has focus or when a dialog or a menu is open.
- An entry "Switch to board <name>" goes to the same page on the other board. A keyed page changes its path key. Another page changes its `board` parameter. On `/boards` the route stays `/boards`.
- The board counts refresh every 15 seconds while the board list is loaded.

### States

| State   | What shows                                                                                        | Copy                                            |
| ------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Empty   | One board only: one row for it and the row "Create board". The palette group has no switch entry. | No copy.                                        |
| Loading | Two `skeleton` rows under the label until the board list loads.                                   | No copy.                                        |
| Error   | The board list failed with nothing cached. The section shows muted text and a retry button.       | Text "Boards did not load." Button "Try again". |
| Stale   | The rows show the last board list and the last counts. One muted line shows under the rows.       | "Counts from <time>".                           |

## Cross-screen rules

### Keyboard

- Each control on the two screens is reachable with Tab, in the visual order: page header, then the content top to bottom, then the right pane.
- `b` opens the command palette with the Boards group only (Screen 2). The cheat sheet always lists it in the Global group as "Switch board".
- Escape closes the top layer first: a menu, then a dialog, then the detail panel.
- The board keys of today (`j`, `k`, `h`, `l`, Enter and the digits) stay off while the detail panel is open.

### Focus

Each focusable part shows the focus outline of the design contract: 2 px solid `--accent`, offset 2 px. No ring and no box shadow (frontend rule 15).

### Colour-free reading

Each state on these screens has a glyph and a text label. Colour is an extra signal, never the only one. This applies to the session state badges, the segments of the progress bar and the warning tone of the meters. A screen in grayscale shows the same information.

### Themes

Each screen works in the dark theme (the `:root` default of `tokens.css`) and the light theme (`:root[data-theme="light"]`). Each colour comes from a token. Text meets the contrast floor of the design contract in both themes.

### Session state labels

The 12 session states of D-3 have these labels and glyphs on every screen. The glyph is a `lucide-react` icon name.

| State                | Label                     | Glyph (lucide)              | Tone      |
| -------------------- | ------------------------- | --------------------------- | --------- |
| `working`            | "Working"                 | `Play`                      | neutral   |
| `idle`               | "Idle"                    | `Pause`                     | muted     |
| `needs_input`        | "Needs input"             | `MessageCircleQuestionMark` | attention |
| `permission_prompt`  | "Permission prompt"       | `ShieldQuestionMark`        | attention |
| `handoff_ready`      | "Handing off"             | `ArrowRightLeft`            | neutral   |
| `roadmap_complete`   | "Roadmap done"            | `CircleCheck`               | success   |
| `usage_limit_dialog` | "Usage limit dialog"      | `Gauge`                     | attention |
| `usage_limit_wait`   | "Waiting for usage reset" | `Hourglass`                 | muted     |
| `api_error`          | "API error"               | `TriangleAlert`             | error     |
| `stale`              | "No progress"             | `Clock`                     | attention |
| `lost`               | "Session lost"            | `Unplug`                    | error     |
| `shell_prompt`       | "Claude exited"           | `SquareTerminal`            | error     |

The tone maps to the `badge` tones of `src/web/components/ui/badge.tsx`: attention uses `tone="state"` with `stateColor="var(--col-needs-input)"` (the label mixes 35 percent of the state colour with `--text`, so it meets the contrast floor), error uses `danger`, success uses `success`, muted uses `neutral`, and neutral uses the `outline` variant. The warning of a meter (cost, usage) uses the `warning` tone with the glyph `TriangleAlert` and a word. A column token such as `--col-needs-input` is never a text colour. The other badges on these screens ("Default", "Main", "Extra", "By orchestrator", "Recommended", "Key clash", the ship flow state and the counts) use `tone="neutral"`. No badge on these screens uses `tone="accent"`. Ship, check and identity badges: `merged` and "Passing" use `success`; `failed`, "Failing" and "Author mismatch" use `danger`; the others use `neutral`.

### Notice policy

A notice is the desktop notification and chime of a card move, or the undo toast. A notice reports news only. These four rules apply to every notice (LOCAL-146):

1. A session start or a session success does not cause a notice. Only a move into Needs Input or Agent Done causes one. Agent Done is a hand-off to the user, not a success. A move into In Progress, In Review or Done causes no notice.
2. A failure older than 5 minutes does not cause a notice. The age of a move is the time since the card's `columnSince`. A move exactly 5 minutes old still causes a notice. The rule applies to Needs Input and Agent Done, because a failure arrives as Needs Input.
3. A reconnect replay does not cause a notice. The first snapshot after a reconnect or a board change only records the columns.
4. A hidden tab does not replay a backlog when it becomes visible. A move made before the tab last became visible, and not notified while the tab was hidden, causes no notice. A hidden tab that stays live keeps its notices.

The undo toast follows these rules without extra code: only a user action in the same tab shows it, the store holds one toast, and the stream never writes it.

## Sketches

Static sketches of the populated state of each screen. Each sketch is one HTML file with the shared `sketch.css`. Open a sketch with `?theme=light` or `?theme=dark`. The sketches are throwaway: they are not product code. The 1024 px layout and the empty, loading, error and stale states are in this spec only.

| Screen                                                              | Sketch                                              | 1440 px light                                                                       | 1440 px dark                                                                      | 390 px light                                                                      | 390 px dark                                                                     |
| ------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Screen 1: Boards page                                               | [boards.html](../research/sketches/boards.html)     | [boards-1440-light.png](../research/sketches/screenshots/boards-1440-light.png)     | [boards-1440-dark.png](../research/sketches/screenshots/boards-1440-dark.png)     | [boards-390-light.png](../research/sketches/screenshots/boards-390-light.png)     | [boards-390-dark.png](../research/sketches/screenshots/boards-390-dark.png)     |
| Screen 2: Board switcher (superseded by the sidebar Boards section) | [switcher.html](../research/sketches/switcher.html) | [switcher-1440-light.png](../research/sketches/screenshots/switcher-1440-light.png) | [switcher-1440-dark.png](../research/sketches/screenshots/switcher-1440-dark.png) | [switcher-390-light.png](../research/sketches/screenshots/switcher-390-light.png) | [switcher-390-dark.png](../research/sketches/screenshots/switcher-390-dark.png) |

## Changes

### 2026-10-07 (LOCAL-92)

This entry adds to the screens above. It does not change the text of an earlier section.

- **Screen 4, Section 2 (R-12).** Each row gains two neutral badges after the state badge. "Session <time>" shows the age of the active session. The time-left badge shows "About <time> left", "At least <time> left" when a later unit has no PRD, or "Estimate after 2 gates" when fewer than two gates passed.
- **Screen 4, Section 2 label (U1-11).** A loop with all units shipped shows "<n> of <n> units shipped". A loop between units shows "<done> of <total> units built, unit <n> not started".
- **Screen 4, Section 3 (U1-10).** The section gains a collapsible "Show cards" list. A group select and a column select filter the list.
- **Screen 1 (R-16).** The boards table gains a "Loops" column after "Attention". Each running loop shows "<group id> <percent>%". The cell shows at most three loops, then "+<n> more". A board with no running loop shows "0". From 768 px to 1279 px, the cell shows only the number of running loops, as the Repositories cell shows a count (U1-30). Below 768 px, each board item gains one more badge line with the same text.
- **Screen 1, Loops cell (2026-10-09, LOCAL-95).** A running group with no loop progress shows "<group id> no loop progress" in place of "<group id> <percent>%". The cell lists the same groups that the dashboard count "<n> of <cap> loops running" counts.

### 2026-10-09 (LOCAL-96)

This entry adds to the screens above. It does not change the text of an earlier section.

- **Policy form, Wake timer (U2-09).** The form gains a text input "Wake timer (minutes)" after "Hard handoff at context percent". It accepts a whole number from 0 to 1440. Any other text shows the error "Enter a whole number from 0 to 1440." and "Save policy" saves nothing. The helper text reads "Wakes an idle orchestrator after this many quiet minutes. 0 turns it off." The override form of an extra orchestrator has no such field.
- **Orchestrators tab, Last wake column (U2-10).** The table gains a "Last wake" column after "Policy". The value is "<reasons> at <HH:MM>", with the reasons joined by ", " and the time in local 24-hour format, or "None" when the orchestrator has not woken. The cell wraps its text like the other text columns, so the table keeps its columns at 390 px.
- **Card timeline, wake row (U2-12).** A `supervisor_action` with `action` `orchestrator_wake` reads "Woke <orchestrator name>: <reasons joined with ', '>". When the event has no orchestrator name, it shows the identifier of the orchestrator card in place of the name. An unconfirmed send reads "Could not wake <orchestrator name>: <reasons>". A `group_state` event reads "<group id> <label>" with the actor "Supervisor"; the labels are "reached Agent done", "needs input", "failed to start", "shipped", "ship stopped", "loop error" and "hit a usage limit".

### 2026-10-11 (LOCAL-104)

This entry adds to the screens above. It does not change the text of an earlier section.

- **Screen 6, Command centre.** A new screen at `/orchestrator?board=<KEY>`. The layout is the orchestrator tree, chosen in `docs/research/orchestration-centre-research.md`, section "Chosen layout". The candidate sketches are `centre-a.html`, `centre-b.html` and `centre-c.html`.
- **Entry point.** In Part 1b, the board header button "Orchestrator" opens Screen 6 in place of the panel. Until Part 2, the "Settings" button of Screen 6 opens the Policy tab of the panel (Screen 3).
- **Screen 3.** In Part 2, a settings sheet of Screen 6 takes the Policy and Orchestrators tabs, and the panel goes away. The Terminal and Decisions tabs of Screen 3 are covered by the Terminal tab and the decision messages of Screen 6.
- **Screen 4.** The attention queue and the progress rows stay. In Part 1b, the dashboard gets a link "Open command centre" to Screen 6.
- **Decision kind `plan`.** A plan decision shows its entries as a table (Order, Ticket, Playbook, Size) and the options "Approve the plan" and "Do not approve". It has no other answer.

### 2026-10-13 (LOCAL-104)

This entry adds to the screens above. It does not change the text of an earlier section.

- **Screen 6, route (Data list, entry of 2026-10-11).** The keyed route `/boards/<KEY>/orchestrator` replaces `/orchestrator?board=<KEY>`. The optional path part `/<orchestrator id>` replaces the `orchestrator` search parameter. The default is the main orchestrator.
- **Screen 6, flat route.** `/orchestrator` and `/orchestrator/<orchestrator id>` only redirect. They take the board from the `board` search parameter, then replace the history entry with the keyed route and drop `board` from the search. They render no page.
- **Entry point.** The board header button reads "Orchestrator" when the board has an orchestrator. With none, it reads "Add orchestrator" from 768 px and "Orchestrator" below 768 px. Both open Screen 6. The dashboard link "Open command centre" sits in the dashboard page header. The sidebar has no row for Screen 6.
- **Screen 6, controls from 768 px.** The controls sit in the page header: the stale badge, the switcher, "Start", "Stop" or "Resume", and "Settings". A control alert shows under them.
- **Screen 6, controls below 768 px.** The page header holds no controls. The same controls sit inline at the top of the page body, above the compact node. The compact node has no eyebrow "Orchestrator". A control alert shows under the controls.
- **Screen 6, terminal pane.** The pane uses the shared side panel in its inline placement. The open choice lives in one store and returns to unset when the user leaves the page. While it is unset, the pane shows on a wide screen, and on a narrow screen only while the terminal is live or connecting. The expand button shows only while the terminal is live or connecting. The keys `dsp.centre.expanded` and `dsp.centre.width` store the expanded state and the width.
- **Screen 6, state badge.** The state badge sits in the orchestrator node, not with the controls. It reads "Starting", "Stopping", "Stopped" or the label of the session state.
- **Screen 6, node count.** One branch reads "1 branch, 0 need you". The branch count covers the four bands only. A shipped card is not counted (LOCAL-133).
- **Screen 6, tile states and details.** Two more badges show: "Budget reached" and "Resume failed". The stuck session states show their own labels. The detail lines "Needs your answer", "Stopped at the usage limit" and "Budget reached" are new. A done branch with no time reads "Awaiting ship".
- **Screen 6, tile times.** A time reads "HH:MM" on the current day and "<day> <month> HH:MM" on another day. The clock has 24 hours.
- **Screen 6, planned tile.** A planned branch with no card is not a button. It takes focus with Tab and the arrow keys. It has no open action.
- **Screen 6, Open terminal.** On a tile, "Open terminal" goes to the board page. It does not select the card.
- **Screen 6, "Not sent" line.** A refused inline reply because of the session state shows as the result line next to the button, with no alert and no "Try again". It reads "Not sent. <card id> is now at <state label>. Open the terminal."
- **Screen 6, Enter on the node.** Enter on the node has no action.
- **Screen 6, unknown orchestrator.** A path with an orchestrator id that the board does not have shows "Canvas did not load: no orchestrator <id> on this board." with "Try again".

### 2026-10-13 (LOCAL-106)

This entry adds to the screens above. It does not change the text of an earlier section.

This entry replaces the Layout, the section order rule and the Section 2 segmented bar of Screen 4 for the dashboard look. It changes no data, action or state.

- **Layout.** The page title is "Project map", on a dot-grid background. At 1024 px and wider, the order is: the status line, Progress per group (full width), Left on this board (full width), then two columns. The main column holds Tickets by column. The rail holds Next step, Needs your call, and Cost and usage. Below 1024 px, the order is: the status line, Needs your call, Progress per group, Left on this board, Tickets by column, Next step, and Cost and usage. Each section has one copy in the DOM. The section headings are small uppercase labels. The screen reader names stay: "Attention queue", "Progress per group", "Left on this board", "Tickets by column", "Next step" and "Cost and usage".
- **Command centre link.** The link "Open command centre" sits at the end of the title row. It replaces the dashboard page header link of the LOCAL-104 entry. The dashboard has no page header actions.
- **Status line.** One line under the title. It shows "Synced HH:MM" (or "Data from <time>" when the stream is down), "<n> of <cap> loops running", "<n> gates passed today" (loop phases whose gate passed on the local calendar day), "$<amount> spent" (a running total of the group costs, not a daily figure) and the link "<n> need a call". With zero rows the link reads "nothing needs you" and its dot is muted. The link moves focus to the Needs your call card.
- **Section 2, milestone track.** Each loop is a track with one node for each unit. A loop with no units shows "No loop progress". The session badges and the last gate text stay on the track header. A node has a glyph and a state line, so it reads without color.

  | State       | Glyph                                                | State line                                                     |
  | ----------- | ---------------------------------------------------- | -------------------------------------------------------------- |
  | Done        | Check                                                | "Done HH:MM", or "Done" with no time                           |
  | Current     | Accent ring with a glow, and the pill "You are here" | "Phase n of m", with a phase sub-bar                           |
  | Failed gate | X                                                    | "Gate failed"                                                  |
  | Pending     | Outline                                              | "Next" for the first pending node, "Later" for the other nodes |

- **Left on this board.** The count of open cards (cards not in Agent done, In review or Done) and one pill for each open card. A pill shows the card id and a glyph. The order is stuck, needs input, current, not started. With no open card it shows "Nothing open."
- **Section 3, tiles.** The filters Group and Column are above the tiles and stay visible. One tile shows for each card that the filters select. With no match it shows "No cards match." A tile shows the mono id, the title, a state pill and a footer line when there is data. The pill shows a glyph and the column label, or "Stuck: <reason>". The footer shows the last gate text, "Depends on <ids>" or "Shipped HH:MM". The collapsible "Show column counts" replaces "Show cards" and holds the column count table (and a list below 768 px). The link "Open board" stays on the section header. Tiles sort by state, then by id.

  | Tile state  | Source                                                           | Look           |
  | ----------- | ---------------------------------------------------------------- | -------------- |
  | Stuck       | Start error, lost session or failed last gate (wins over column) | Red hatch      |
  | Needs input | The card needs input                                             | Amber tint     |
  | Current     | In Progress                                                      | Accent ring    |
  | Not started | To Do or Parked                                                  | Dashed outline |
  | Done        | Agent Done, In Review or Done                                    | Plain          |

- **Next step.** For the first running loop with a current unit, it shows "<group id> unit <n>: <unit title>" and "Phase <n> of <m>: <phase name>". With no such loop it shows "No loop running" and "Start a group from the board."
- **Section 1, Needs your call.** The card was "Attention queue". The items, the actions, the disabled reason text and the empty text "Nothing needs you." stay. The card has a red tint only when it holds at least one item. The recommended decision option is bold.
- **Section 6, Cost and usage.** The same rows and meters, as compact rows. "No cost yet." stays.
- **Motion.** The glow of the current node breathes only when the system allows motion (`motion-safe`).
- **Colour-free reading.** Each node, each tile and each pill has a glyph and a text. Colour is an extra signal, never the only one.

### 2026-10-14 (LOCAL-111)

This entry changes the routes row of the panel, the Change budget row, the Escape order line and the first line of Screen 3. It adds the settings sheet part to Screen 6.

- **Screen 6, settings sheet.** The settings sheet replaces the Policy and Orchestrators tabs of the panel of Screen 3.
- **Entry points.** The button "Settings" and the old panel links open the sheet. The old link `/boards/<KEY>?panel=orchestrator` redirects to the centre.
- **Screen 3.** Screen 6 and its settings sheet replace Screen 3.
- **Change budget.** The button always opens the Policy tab. The earlier text gave a second path for a `budgetPerGroup` override (the Orchestrators tab with the "Edit overrides of <name>" dialog). The app never had that path. This entry removes it, so the spec agrees with the app.

### 2026-10-14 (LOCAL-118)

This entry changes the text of Screen 3 and of the sections that cite it. It changes no behaviour of the app.

- **Screen 3.** Screen 3 is now the settings sheet of the command centre. The panel text is removed. The Settings sheet section of Screen 6 moved into Screen 3.
- **Screen 6, controls.** The Start, Stop and Resume rows of the panel moved into the parts of Screen 6. The "Stopped loops" list of the panel has no place on the centre; the "Resume loop" action of a branch tile replaces it.
- **Citations.** Screen 4 and Screen 6 cite Screen 4, Section 1 for the decision options, and Screen 6 for the controls. Screen 5 opens Screen 6, as the LOCAL-104 entry of 2026-10-13 gives.

### 2026-10-16 (LOCAL-146)

This entry adds to the screens above. It does not change the text of an earlier section.

- **Cross-screen rules, Notice policy.** A new section gives the four suppression rules for notices: no notice for a session start or success, none for a failure older than 5 minutes, none for a reconnect replay, and no backlog replay when a hidden tab becomes visible.

### 2026-10-30 (LOCAL-140)

This entry changes the entry point of Screen 6. It replaces the "Entry point" line of the LOCAL-104 entry of 2026-10-13, the "Add orchestrator" button rows of Screen 5, and the line in "Navigation rules" (section "Information architecture") that names the board header button.

- **Board header.** The board page header has no orchestrator button.
- **Sidebar row.** In the expanded sidebar, one row shows directly under the selected board on every page. When the board has an orchestrator, the row reads "Orchestrator" with a state glyph and the needs-you count. The glyph shows "Running", "Starting", "Stopping" or "Stopped" to a screen reader. With no orchestrator, the row reads "Add orchestrator" in the muted tone. Both rows open Screen 6 of the selected board.
- **Collapsed sidebar.** An Orchestrator icon follows the Boards icon. Its label is "Orchestrator" or "Add orchestrator". It opens Screen 6.
- **Command palette.** "Open orchestrator" opens Screen 6 of the selected board. "Start orchestrator" shows only when the main orchestrator has no record or is stopped, and the board supervisor is on. It adds the main orchestrator when the board has none, starts it, shows "Orchestrator started." and opens Screen 6. A refusal shows its reason and keeps the page.

### 2026-12-02 (LOCAL-243)

This entry changes the look of Screen 4 and Screen 6. It changes no data, action, state or route.

- **Labels.** The band headings of Screen 6 and the section labels of Screen 4 are sentence case at the medium weight in the muted text colour. They replace the "uppercase eyebrow heading" of Screen 6 and the upper case labels of the LOCAL-106 entry.
- **Screen 6, header.** Start and Settings sit on the header line. The supervisor reason ("Turn on the supervisor in Policy to start an orchestrator.") is one muted line under the header, still named by the Start button's `aria-describedby`.
- **Screen 6, bands.** The Needs you and Done bands have no tint. The band heading and the session lamp on each tile carry the state.
- **Screen 6, inline reply.** Each Needs you tile shows a "Reply" button that opens the inline reply in place. It starts open when a draft exists. The character count shows only above the limit, with the over-limit message.
- **Screen 6, terminal pane.** The pane starts closed whenever the orchestrator terminal is not ready, at every width, so the canvas empty state is the one empty state.
- **Screen 4, status.** The board name eyebrow, the "<n> of <cap> loops running" badge on Progress per group and the count chips that read 0 are removed. In the status line under the title, the "<n> of <cap> loops running" part shows only while at least one loop runs.
- **Screen 4, milestone track.** The current node keeps the accent ring and "Phase n of m"; the "You are here" pill is removed.
- **Screen 4, Left on this board.** The section shows the count of open cards as text ("13 open", or "Nothing open."). The pills are removed; the tiles of Section 3 list the same cards.
- **Retry buttons.** Every button that retries a failed load or action reads "Retry". It replaces the button text "Try again" in the screens and entries above. "Try resume again" keeps its text.
- **Screen 4, tiles.** The Stuck, Needs input and Needs your call fills (red hatch, amber tint, red tint) are removed. A tile shows its state with the glyph and the state pill only, so the colour-free reading rule holds unchanged.

### 2026-12-07 (LOCAL-256)

This entry removes the board orchestrator from the UI.

- **Screens 3 to 6.** The settings sheet, the dashboard, the board with no orchestrator and the command centre are deleted. The routes `/dashboard`, `/orchestrator`, `/boards/<KEY>/dashboard` and `/boards/<KEY>/orchestrator` are gone. An old link opens the board.
- **Policy form.** The policy form moves to the board settings page (`/boards/<KEY>/settings`). It keeps these fields: Loops at once, Free memory floor, Swap ceiling, Loop model, Group playbook, Messages from other sessions, Handoff at context percent, Hard handoff at context percent, At a usage limit, Budget per group, Budget warning and Supervisor.
- **Screen 2.** The "Orchestrator" and "Add orchestrator" row under the selected board, the Dashboards section and the collapsed rail icons for the orchestrator and the dashboard are gone. The Boards rail dot shows running loops only.
- **Command palette.** "Go to Dashboard", "Open orchestrator" and "Start orchestrator" are gone.
- **Bottom bar.** The phone bottom bar has four slots: Today, Inbox, New ticket and Board.
- **Card detail.** The "Orchestrator" assignment select is gone. A group card keeps its cost line.
- **Attention.** Decision items, the reply box, the "Resume loop" button and the needs-you count are gone. The user answers a loop in the card terminal. Account notices show on the Accounts page.
