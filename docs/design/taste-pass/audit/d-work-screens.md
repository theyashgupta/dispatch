# D. Work screens (priority 4, part 1)

Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0. Paths are relative to `src/web/`. Captures are in `docs/design/taste-pass/captures/before/`. `route-board-local-inbox.light-390.png` did not exist when this audit was written. Its other three captures are pixel-identical to `route-inbox`, so the Inbox findings cover it.

## Page header pattern (title, board suffix, count, toolbar row)

Files: `modules/shell/components/PageHeader.tsx`, `modules/shell/components/TopBar.tsx`, `modules/shell/components/ShellFrame.tsx`, `modules/shell/containers/ShellContainer.tsx`, `modules/shell/domain/board-title.ts`, `components/PageHeaderCount.tsx`, `components/PageHeaderActions.tsx`, `components/GroupByToolbar.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `modules/pull-requests/components/PrFilterBar.tsx`
Captures: every `route-*` capture below in dark-1440, dark-390, light-1440 and light-390

Verdict: dense. The header itself is quiet, but at 390 px it repeats the title, and in every width it shows counts that decide nothing.

### Signs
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

### Remove, merge or move
- Remove: the mobile `PageHeader` title row, or the `TopBar` title. The title is the same text twice, so the second copy decides nothing.
- Remove: the header count when the source is disconnected or the value is 0. A 0 beside "Connect a source" tells the user nothing new.
- Remove: the "N rows" text when no filter is active. It repeats the header count.

## Today (route-today)

Files: `modules/today/containers/TodayContainer.tsx`, `modules/today/components/Greeting.tsx`, `modules/today/components/P0Card.tsx`, `modules/today/components/CountChips.tsx`, `modules/today/components/TodayList.tsx`, `modules/today/components/EntryRow.tsx`, `modules/today/components/Agenda.tsx`, `modules/today/domain/today-view.ts`
Captures: `route-today.dark-1440.png`, `route-today.dark-390.png`, `route-today.light-1440.png`, `route-today.light-390.png`

Verdict: too dense. The screen shows the same three tickets twice, under a greeting headline that does the job the page header already does.

### Signs
- Greeting headline: "Good afternoon" (`Greeting.tsx:9-11`, `today-view.ts:43-48`), set at `font-display` 22px semibold. The contract scopes that size to the wordmark and the first-run title. Keep the date line, or drop the block, because the header already says "Today".
- Duplicated list: `buildTodayModel` (`today-view.ts:98-103`) builds `picks` and `list` from the same `pool`. "P0" and "Top of your list" therefore render the same rows in the same order (`TodayContainer.tsx:90` and `:114`). Start the list after the picks, or drop the picks from the list.
- A filter that decides nothing: the "Linear 3" chip (`CountChips.tsx:29-44`) renders when only one source is in the pool, so selecting it changes nothing. Show the chips only when there are 2 or more sources.
- Pagination with one page: "Previous, Page 1 of 1, Next", both buttons disabled (`TodayList.tsx:41-69`). Hide the pager when `pages` is 1.
- Each row carries two chips plus an action line: the identifier chip and the column chip (`EntryRow.tsx:34-38`, chips from `p0.ts:54`) next to "Answer the agent" and the age. The column chip ("Needs Input") and the action label ("Answer the agent") say the same thing. Keep the action label and drop the column chip.
- The column label casing differs by screen: "Needs Input" here (title case), "NEEDS INPUT" on Tickets (`TicketRow.tsx:86`). Use sentence case in both places.
- An unlabeled number select: the "3" select in the P0 header (`P0Card.tsx:71-85`) has only an aria-label ("Show"). On screen it is a bare digit. Use "Top 3", or move it into a menu.
- The ToggleGroup items are semibold (`P0Card.tsx:28` `font-semibold`), while every other toggle in the app is medium (`components/ui/toggle.tsx:9`). Drop the override.
- At 390 px the layout holds. Nothing overflows, and the P0 header wraps its toggles under the title cleanly (`route-today.light-390.png`). The duplicated list doubles the scroll.

### Remove, merge or move
- Remove: the greeting line. It is a greeting headline and decides nothing.
- Merge: "P0" and "Top of your list" into one ranked list, with the first N rows marked as P0 or set apart by a divider. Today they are the same rows twice.
- Remove: the source chip row when it has one chip. The filter cannot change the list.
- Remove: the column chip on each row. It repeats the action label.
- Remove: the pager when there is one page.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Today / This week | sm toggle | outline ToggleGroup | none | text | P0 card header, right | semibold, other toggles are medium |
| Count select | sm | SelectTrigger | chevron | "3" | P0 card header, right | no visible label |
| Source chip | sm toggle | outline ToggleGroup | source glyph (size-3) | "Linear 3" | between the lists | shown with one source |
| Previous / Next | sm | secondary-bordered | none | text | list footer, right | shown when there is 1 page |
| Join (agenda) | sm | secondary-bordered | none | "Join" | agenda row, right | none |

## Inbox (route-inbox, route-board-local-inbox)

Files: `modules/inbox/components/InboxToolbar.tsx`, `modules/inbox/components/InboxRow.tsx`, `modules/inbox/components/InboxList.tsx`, `components/ui/item.tsx`
Captures: `route-inbox.dark-1440.png`, `route-inbox.dark-390.png`, `route-inbox.light-1440.png`, `route-inbox.light-390.png`, `route-board-local-inbox.dark-1440.png`, `route-board-local-inbox.dark-390.png`, `route-board-local-inbox.light-1440.png`

Verdict: too dense. Each row has four action buttons that are always visible, and at 390 px the toolbar of eight controls takes four rows before the first item.

### Signs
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

### Remove, merge or move
- Move: Dismiss and Promote to hover at 1440 px and to the row menu at 390 px. Allow is the one decision a row asks for.
- Move: range, grouping and the Dismissed toggle into a "Filters" popover at 390 px. They do not change what most visits do.
- Remove: the bold unread title. The accent dot already marks unread.
- Move: the expanded `key: value` metadata badges behind a Details disclosure.
- Remove: "(0)" from Dismissed and "2 rows" when no filter is active.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Unread only / Dismissed (N) | sm toggle | outline | none | text | toolbar | count in parentheses |
| Mark all read | sm | secondary (filled) | none | text | toolbar | filled among outline controls |
| Allow | sm, icon-compact at 390 | secondary | Check (size-3) | "Allow" | row, right | always visible |
| Dismiss | sm, icon-compact at 390 | secondary | X (size-3) | "Dismiss" | row, right | always visible |
| Promote | sm, hidden at 390 | secondary | ArrowUp (size-3) | "Promote" | row, right | always visible at 1440 |
| Row actions | icon-compact | secondary | MoreHorizontal (size-3) | none | row, far right | none |
| Expanded actions | sm | secondary | none | text | expanded row | duplicate the row buttons |

## Ask (route-ask)

Files: `modules/ask/views/AskView.tsx`, `modules/ask/components/AskComposer.tsx`, `modules/ask/components/AskSuggestions.tsx`, `modules/ask/components/AskClearButton.tsx`, `modules/ask/containers/AskHeaderContainer.tsx`
Captures: `route-ask.dark-1440.png`, `route-ask.dark-390.png`, `route-ask.light-1440.png`, `route-ask.light-390.png`

Verdict: good. The screen is sparse; the only noise is a header count, a disabled Clear button and a permanent privacy block.

### Signs
- Count of nothing: "Ask 0" is the turn count (`AskHeaderContainer.tsx:14`). Remove it.
- A disabled Clear button on an empty conversation (`AskClearButton.tsx:10-16`, `route-ask.light-390.png`). Hide it until there is a turn.
- A permanent "Privacy" block with a bold title above the composer (`AskView.tsx:17-23`). It takes 3 lines at 390 px. Make it one muted line under the textarea, or show it until the first send.
- In light, the disabled Send button is a pale accent fill (`AskComposer.tsx:40-48`, `route-ask.light-390.png`). It reads as a second accent element beside the active sidebar row. This is the primary disabled state, so note it only.
- Send overrides the primary weight with `font-semibold` (`AskComposer.tsx:42`).
- The suggestions are `secondary-bordered` buttons with sentence-case questions and no trailing "?" (`AskSuggestions.tsx:3-6`). This is fine.
- At 390 px the layout holds: the suggestions stack and the composer pins to the bottom.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Suggestion | sm | secondary-bordered | none | question | top of body | none |
| Clear | sm | secondary-bordered | none | "Clear" | page header, right | shown when disabled |
| Send | sm | default (primary) | Send (size-3.5) | "Send" | composer, right | semibold override, icon 3.5 while row icons are 3 |

## Tickets (route-tickets)

Files: `modules/tickets/components/TicketRow.tsx`, `modules/tickets/components/TicketsList.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `components/ListItemRow.tsx`, `components/ListGroup.tsx`, `components/badges/LinearStateChip.tsx`
Captures: `route-tickets.dark-1440.png`, `route-tickets.dark-390.png`, `route-tickets.light-1440.png`, `route-tickets.light-390.png`

Verdict: too dense. Each row shows status three times and adds two chips that are identical on every row, plus up to three buttons that are always visible.

### Signs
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

### Remove, merge or move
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

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Start | sm | secondary | Play (size-3) | "Start", none at 390 | row, right | only on some rows, so the chips shift |
| Done | sm | secondary | Check (size-3) | "Done", none at 390 | row, right | always visible |
| Open in Linear | sm | secondary | ExternalLink (size-3) | "Open in Linear", none at 390 | row, far right | always visible; at 390 the icon-only button is sm (h-8, px-2.5), while Inbox icon buttons are icon-compact (h-8, w-7.5) |
| Group by | sm | SelectTrigger | chevron | "Group by status" | toolbar | none |

## Pull Requests (route-pull-requests)

Files: `modules/pull-requests/components/PrFilterBar.tsx`, `modules/pull-requests/components/PrRow.tsx`, `modules/pull-requests/components/PrNoSelection.tsx`, `modules/pull-requests/components/PrEmpty.tsx`, `components/ConnectSourceEmpty.tsx`
Captures: `route-pull-requests.dark-1440.png`, `route-pull-requests.dark-390.png`, `route-pull-requests.light-1440.png`, `route-pull-requests.light-390.png`

Verdict: dense. With GitHub off, the screen shows five filters and a "Select a pull request" hint, and neither can do anything.

### Signs
- Filters on a disconnected source: Mine, Review requested, All authors, All repositories and Group by repository (`PrFilterBar.tsx:36-122`) take 2 rows at 1440 px, inside a 480 px list pane, above "GitHub is not connected". Hide the toolbar until the source is connected.
- A detail hint with nothing to select: "Select a pull request. Use j and k to move" (`PrNoSelection.tsx:8-16`) shows while the list is empty and disconnected. Errors hides its hint in the same state (`errors/containers/ErrorsContainer.tsx:134`). Do the same here.
- A sparkle for AI: the per-row "Review with Claude" button uses `Sparkles` (`PrRow.tsx:61`). Use a plain icon that names the action, or a text label.
- Inverted hierarchy in the empty state: the title "Connect a source" is muted 13px and the description is foreground 15px (`components/ConnectSourceEmpty.tsx:23-27`). Swap them, or drop the title.
- At 390 px the five filters wrap to 2 rows of chips above the empty state (`route-pull-requests.dark-390.png`).
- The rows (not seeded here) put the repo, number, age and author on one detail line plus a chip row (`PrRow.tsx:28-47`). This is not visible in the captures, so it is not judged.

### Remove, merge or move
- Remove: the filter bar while GitHub is disconnected. No filter can change an empty list.
- Remove: the "Select a pull request" hint while the list is empty.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Mine / Review requested | sm toggle | outline | none | text | toolbar | shown when disconnected |
| Author, Repository, Group by | sm | SelectTrigger | chevron | text | toolbar | shown when disconnected |
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state | none |
| Review with Claude | icon-xs | secondary | Sparkles | none (aria-label) | row, right | sparkle icon; icon-xs while other row buttons are sm |

## Errors (route-errors)

Files: `modules/errors/components/ErrorList.tsx`, `modules/errors/containers/ErrorsContainer.tsx`, `components/GroupByToolbar.tsx`, `components/ConnectSourceEmpty.tsx`
Captures: `route-errors.dark-1440.png`, `route-errors.dark-390.png`, `route-errors.light-1440.png`, `route-errors.light-390.png`

Verdict: good. One stray control and the shared empty-state issues.

### Signs
- A group-by control on a disconnected source: the "Project" select (`ErrorList.tsx:48-52`) renders above "Sentry is not connected". Hide it until connected.
- The group-by label is bare "Project" (`ErrorList.tsx:29-32`). Other pages say "Group by …".
- The Sentry glyph is on every row (`ErrorList.tsx:88`) of a page that shows only Sentry. It decides nothing. Remove it on this page.
- The partial-result notice is semibold muted text (`ErrorList.tsx:53-58`). Use regular weight, or the `Alert` muted variant that Ask uses.
- The "Assigned" chip uses the accent tone (`ErrorList.tsx:97`). That is not on the contract accent job list, which is interactive or selected only. Use neutral.
- The same empty-state hierarchy inversion as PR (`ConnectSourceEmpty.tsx:23-27`).
- At 1440 px the detail pane is blank when disconnected (correct), but this differs from PR, which shows a hint in the same state.
- At 390 px nothing overflows.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Group by | sm | SelectTrigger | chevron | "Project" | toolbar | no "Group by" prefix; shown when disconnected |
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state | none |

## Meetings (route-meetings)

Files: `modules/meetings/components/MeetingsEmpty.tsx`, `modules/meetings/containers/MeetingsContainer.tsx`, `modules/meetings/components/MeetingList.tsx`
Captures: `route-meetings.dark-1440.png`, `route-meetings.dark-390.png`, `route-meetings.light-1440.png`, `route-meetings.light-390.png`

Verdict: dense. Two filled accent buttons for the same action sit on an empty screen.

### Signs
- Multiple accent fills: the header "From meeting notes" (`MeetingsContainer.tsx:74-79`, size sm, primary) and the empty-state "From meeting notes" (`MeetingsEmpty.tsx:14`, default size, primary) are both visible at once, at two different heights.
- A count of 0 in the header (see Page header).
- An empty state with its own layout: the copy is vertically centred in the viewport (`MeetingsEmpty.tsx:9`), while PR and Errors put theirs at the top with `py-12` (`ConnectSourceEmpty.tsx:21`). It has no title, only a muted sentence.
- The group meta has a "Granola" or "Pasted" chip on every group (`MeetingList.tsx:32-34`). It decides nothing when every group comes from one feed. Not seeded, so not judged visually.
- The Meetings glyph is on every row of a meetings-only page (`MeetingList.tsx:45`).
- At 390 px the header button fills a third of the header row next to the title. Nothing overflows.

### Remove, merge or move
- Remove: the header button while the empty state shows its own button, or the reverse. One action, one button.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| From meeting notes | sm | default (primary) | none | "From meeting notes" | page header, right | duplicate of the empty-state button |
| From meeting notes | default (h-9) | default (primary) | none | "From meeting notes" | empty state, centre | duplicate, different size |

## Calendar (route-calendar)

Files: `modules/calendar/components/CalendarOff.tsx`, `modules/calendar/components/CalendarAgenda.tsx`, `modules/calendar/components/AgendaRow.tsx`
Captures: `route-calendar.dark-1440.png`, `route-calendar.dark-390.png`, `route-calendar.light-1440.png`, `route-calendar.light-390.png`

Verdict: good. Only the empty-state shape differs from its siblings.

### Signs
- A third empty-state layout: the copy is vertically centred with no title (`CalendarOff.tsx:11-17`), while PR and Errors use `ConnectSourceEmpty` with a "Connect a source" title at the top. Use `ConnectSourceEmpty`.
- Copy: "Calendar is off. Connect it in Settings." beside an "Open Settings" button says Settings twice. "Calendar is off" plus the button is enough.
- An agenda row (not seeded) mixes a warning chip, Join and "Prepare with agent" (`AgendaRow.tsx:48-63`). That is two buttons, under the threshold of three. Not judged visually.
- At 390 px nothing overflows.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open Settings | default (h-9) | default (primary) | none | "Open Settings" | empty state, centre | none |
| Join | sm | secondary | none | "Join" | agenda row, right | Today's Join is secondary-bordered |
| Prepare with agent | sm (LoadingButton) | secondary | Spinner when busy | text | agenda row, right | none |

## Slack (route-slack)

Files: `modules/slack/components/SlackList.tsx`, `shared/slack-rows.ts` (repository root `src/`), `components/ListItemRow.tsx`, `components/ListGroup.tsx`
Captures: `route-slack.dark-1440.png`, `route-slack.dark-390.png`, `route-slack.light-1440.png`, `route-slack.light-390.png`

Verdict: dense. Every row repeats its author in a chip and its group in an accent chip, and every row says "Not classified".

### Signs
- A chip that repeats the row title: "From Marco Rossi" (`src/shared/slack-rows.ts:65`), shown under the bold "Marco Rossi" title (`SlackList.tsx:67`). Remove it. The narrow view already drops it (`SlackList.tsx:73`).
- Accent chips that repeat the group header: "DM" sits inside the "Direct messages" group, and "Mention" sits inside a channel group on a page that shows only mentions and DMs ("No Slack mentions or DMs yet", `SlackList.tsx:50`). Each chip is identical within its group, so it decides nothing. The contract names these chips as accent consumers, so removing them is an OPTION for the contract owner.
- Multiple accent fills on one screen: the Mention and DM chips, the unread dot and the active sidebar row (`route-slack.light-1440.png`).
- "Not classified" on every row (`src/shared/slack-rows.ts:44-46`, rendered as `detail` at `SlackList.tsx:69`). It states that a value is missing. Show the line only when a relevance reason exists.
- The Slack glyph is on every row of a Slack-only page (`SlackList.tsx:66`).
- The Slack-off empty state puts the whole sentence in `EmptyTitle`, in muted semibold (`SlackList.tsx:39-48`). That is a fourth empty-state shape.
- Detail placeholder copy: "Pick a message to see it here." (1440 px right pane). Other pages say "Select a …".
- At 390 px the layout holds: the author chip drops, and the Mention and DM chips plus the age fit.

### Remove, merge or move
- Remove: the "From {author}" chip. It repeats the row title.
- Remove: the "Not classified" detail line when there is no reason.
- Remove (OPTION, contract change): the DM and Mention chips inside groups that already say Direct messages or #channel.
- Remove: the source glyph on each row.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open Settings (Slack off) | default (h-9) | default (primary) | none | "Open Settings" | empty state | title-only empty state, unlike its siblings |

## Cross-cutting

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
