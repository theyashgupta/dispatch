# B. Board card, group card, columns

Audit method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, with the overrides of the shared brief.

Evidence note: at the time of this audit only the dark 1440 capture exists for `route-board-local`, `route-board-orc` and `state-card-hover`, and the dark 390 capture exists for `route-board-local` and `route-board-local-inbox`. No light capture exists for any shot in this area. Colour findings for the light theme come from code only.

Token names below drop their leading dashes (written `space-xs`, `accent`, `tracking-label`) so this file holds no double hyphen.

## Ticket card

Files: `src/web/modules/board/components/CardView.tsx`, `src/web/modules/board/components/dnd/DraggableCard.tsx`, `src/web/components/ui/card.tsx`, `src/web/components/badges/LinearStateChip.tsx`, `src/web/components/badges/PrBadge.tsx`, `src/web/components/badges/SourceBadge.tsx`, `src/web/components/badges/TeamCycleText.tsx`, `src/web/components/badges/priority-dot.ts`
Captures: `route-board-local.dark-1440.png`, `route-board-local.dark-390.png`, `state-card-hover.dark-1440.png`

Verdict: too dense. The header row carries up to six marks in a 170 px content width, wraps on 5 of 10 cards at 1440, and two of its marks repeat what the column or every other card already says.

### Signs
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

### Remove, merge or move
- Remove: Linear state chip when it matches the column (To Do with Todo, In Progress with In Progress, In Review with In Review). It fails "where is this ticket in its flow", the column already answers. Keep it when it disagrees (APP-119 and APP-115 show "In Progress" in Needs Input and Agent Done, which does tell the user Linear lags).
- Remove: team and cycle text from the card. Identical on every card of the board, so it decides nothing; the team key repeats the identifier prefix. Keep it in the panel header.
- Move: the Linear source tile behind the panel when it is the board's only source. On the Local board 9 of 10 ticket cards show the same indigo tile, so it fails "where did this come from". Keep it on cards whose source differs (review, local, Slack).
- Merge: the PR chip's CI dot into the chip tone, so one mark says "open, checks failing".

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| PR chip | Badge, `h-auto` (about 18 px) | Badge `asChild` button, class from `pr-style.ts` | GitPullRequest family (12 px) | `#412` | Header row, right cluster | A button that looks like a passive chip; hover is opacity; `text-sm` vs `text-xs` siblings |
| Whole card | n/a | `Card` | none | aria-label only when multi-selectable | Card | The click target that opens the panel, so the Details link below repeats it |

## Card with start error

Files: `src/web/modules/board/components/CardView.tsx:71-95`, `CardView.tsx:309-352`, `src/shared/card-attention.ts:40-58`
Captures: `route-board-local.dark-1440.png` (APP-133), `route-board-local.dark-390.png`

Verdict: too dense. APP-133 runs nine text lines at 1440, the tallest card on the board, and says "branch checked out elsewhere" three times.

### Signs
- Same fact three times: heading "Start failed: branch checked out elsewhere", detail "Branch APP-133 is attached to another worktree.", then three lines of mono stderr "fatal: 'APP-133' is already checked out at…" (`CardView.tsx:311`, `313-316`, `318-322`). Keep the heading.
- Raw stderr on a scan surface: `line-clamp-3 font-mono` (`CardView.tsx:319`). The path is cut mid word ("'/Users/ana/work/app-APP…"), so the three lines do not even give the full path. Move to the panel.
- Trailing period on a one-line detail: "…another worktree." (`card-attention.ts:51`). No period.
- Details link underlines on whole-card hover: `hover ? "underline" : "hover:no-underline"` (`CardView.tsx:341`). The link changes when the pointer is anywhere on the card. Underline on its own hover only.
- Details repeats the card click: `onSelect(card.id)` (`CardView.tsx:346`) is the same handler as the card body (`DraggableCard.tsx:145`). See Remove.
- Attention signalled three ways: accent border plus accent ring shadow (`card.tsx:24`, `50-52`), red heading, red warning glyph. The accent is the contract's "needs-attention card border", so the red text is the extra.

### Remove, merge or move
- Move: the detail line and the stderr block behind Details (the panel). They fail "what do I do now"; Retry and the heading already answer it.
- Remove: the Details link, or keep it only at 390 where the card body also scrolls the carousel. It serves no decision the card click does not already serve.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Retry | `sm` (32 px) | `outline` | RotateCw (12 px, `size-3`) | Retry | Bottom left of the error block | Same recovery job as Resume but outline, while Resume is filled accent; `size-3` overrides the button's 16 px icon default |
| Details | `h-auto p-0` | `link` | none | Details | Right of Retry | Muted text link, underline tied to card hover; duplicates the card click |

## Lost session card with Resume

Files: `src/web/modules/board/components/CardView.tsx:142-160`, `CardView.tsx:357-400`, `src/web/modules/board/domain/session-recovery.ts`, `src/web/components/ui/hooks/use-resume-feedback`
Captures: `route-board-local.dark-1440.png` (APP-116, APP-115)

Verdict: dense. "Lost" is said twice with the same glyph in three lines, and the card stacks accent border, red chip, red notice and an accent button.

### Signs
- Lost twice: the danger chip "Lost" (`CardView.tsx:150-153`) and the notice "Session lost" (`CardView.tsx:359`), both with `TriangleAlert`. One of them.
- Two session vocabularies: the card says "Live" with `Activity` and "Lost" with `TriangleAlert` (`CardView.tsx:156-158`, `150-152`); the panel's `SessionStateBadge` says "Working" with `Play` and "Lost" with `Unplug` (`SessionStateBadge.tsx:24`, `35`). Same session, two glyph sets.
- `Play` means two things: the Resume button (`CardView.tsx:381`) and the "working" state glyph (`SessionStateBadge.tsx:24`).
- Accent spent on two cards at once: APP-116 and APP-115 each have an accent border and an accent Resume fill, APP-133 an accent border. Five accent elements on one board view, so the accent stops marking one thing. OPTION (contract owns the accent list): Resume as `outline` like Retry, the border keeps the accent.
- Watchdog copy is a two-sentence notice in red: "Still resuming… the board may be catching up. Try Resume again." (`CardView.tsx:363-368`). It is a wait state, not an error. Muted variant.
- Lost card in Agent Done: APP-115 shows Lost, a PR chip with checks passing, and an "In Progress" Linear chip. Correct by `session-recovery.ts`, noted only because it is the densest card in its column.

### Remove, merge or move
- Merge: the "Lost" chip into the "Session lost" notice. The chip fails "is this session alive", the notice right below answers it; drop the chip whenever the notice shows (it shows under the same `showRecovery` condition).

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Resume | `sm` (32 px) | `default` (accent fill) | Play (12 px) | Resume, "Resuming…" while busy | Under the notice, `self-start` | Filled while Retry and Restart, the same class of action, are outline |
| Restart | `sm` (32 px) | `outline` | RotateCw (12 px) | Restart | Under the notice, when no workspace path | Same glyph as Retry and the Provisioning chip |

## Review card

Files: `src/web/modules/board/components/CardView.tsx`, `src/web/components/badges/source-mark.ts:12-32`, `src/web/components/badges/source-name.ts`
Captures: `route-board-local.dark-1440.png` (REVIEW-77)

Verdict: good. The card is short and quiet; two signs cut its one decision.

### Signs
- Verdict truncated: "Review verdict: request cha…" (`CardView.tsx:405-406`, single-line `truncate`). The verdict is the reason the card exists. `line-clamp-2`, or drop the "Review verdict:" prefix.
- Fallback glyph as the source mark: source `review` is not in `SOURCE_MARK` (`source-mark.ts:12-22`), so it renders the generic `Tag` fallback in a neutral tile. It reads as "unknown source". A mapped mark.
- Identifier column shifts: no priority dot (priority 0), so "REVIEW-77" starts about 10 px left of the identifiers above it (`CardView.tsx:223`). Reserve the dot slot.
- The PR under review appears only as title text "acme/app#405"; `cardPrs` reads `prs` and `sessionSummaries` only (`card-prs.ts:31-40`), so the card has no PR chip to click. Note only.

## Group card

Files: `src/web/modules/board/components/CardView.tsx:125-131`, `249-273`, `447-453`, `src/web/modules/board/components/GroupPrRow.tsx`
Captures: `route-board-local.dark-1440.png` (GROUP-1), `route-board-orc.dark-1440.png` (GROUP-21 to GROUP-25), `panel-GROUP-1.dark-1440.png`

Verdict: dense. The header says "group" three ways and wraps on the orchestrated board.

### Signs
- Group said three times: the "GROUP-" identifier, the Layers source tile, and the "3 tickets" chip (`CardView.tsx:231`, `235`, `249-253`). One mark.
- Header wraps on the orchestrated board: GROUP-21, GROUP-22, GROUP-23, GROUP-24 put the chevron on a second line and float the identifier between the two lines (`CardView.tsx:221`, `234`). Fewer marks fix it.
- Expand chevron on an empty group: GROUP-22, GROUP-23, GROUP-24 say "0 tickets" and still show the chevron (`CardView.tsx:255`, no member count check). It expands to an empty divider.
- PR position differs from a ticket card: a group's PRs get their own row under the title (`GroupPrRow.tsx:14`), a ticket's PRs sit in the header (`CardView.tsx:240-245`). One position.
- Identifier column shifts: groups have no priority dot (`CardView.tsx:131`), so "GROUP-1" starts left of "APP-131" above it. Reserve the dot slot.
- Expanded members sit under a full-width hairline with `mt` plus `pt` (`CardView.tsx:448`); fine, noted for the member row below.
- Orchestrated board, every card shows the same local `FileText` tile (ORC-101 to ORC-104). See Badge family.

### Remove, merge or move
- Merge: the Layers tile and the "3 tickets" chip into one chip, Layers icon plus the count. The tile fails "where did this come from", the GROUP- prefix already answers it.
- Remove: the chevron when the group has 0 members. It serves no decision.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Group expand | `icon-md` (28 px) | `ghost` | ChevronRight, ChevronDown (14 px, `size-3.5`) | aria "Show members", "Hide members" | Last in the header cluster | 28 px button inside an 18 px chip row makes the group header taller than a ticket header; 14 px icon while card buttons use 12 px; shown on 0-member groups |
| PR chip (group) | Badge, `h-auto` | Badge `asChild` button | GitPullRequest family (12 px) | `#n` | Own row under the title | Different row than on a ticket card |

## Group member row

Files: `src/web/components/MemberRow.tsx`, `src/web/components/ui/item.tsx`
Captures: `panel-GROUP-1.dark-1440.png` (same component with `actionable`); the expanded rows on the board card are read from code

Verdict: good. One line per member with identifier, title, source and one link; two consistency signs.

### Signs
- Row heights differ by source: the row is `py-1` (`MemberRow.tsx:21`), so a Linear member is as tall as its 28 px link button (`MemberRow.tsx:35-47`) and a non-Linear member is as tall as its 18 px tile. One height, or reserve the button slot.
- Same source tile on every member: all three GROUP-1 members show the Linear tile (`MemberRow.tsx:33`). Decides nothing when all members share a source.
- Primitive overridden in place: `Item size="sm"` then `rounded-none border-0 px-0 py-1` (`MemberRow.tsx:21`). A dense `Item` variant (CLAUDE.md rule 12).
- Hover cancelled by hand: `hover:text-muted-foreground` on a muted button (`MemberRow.tsx:38`), so the icon never changes on hover while the ghost background does.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Open in Linear | `icon-md` (28 px) | `ghost` | ExternalLink (12 px) | aria "Open APP-121 in Linear" | Row end | Only Linear members get it, so the row end is ragged; 12 px icon in a 28 px box while the group chevron uses 14 px |

## Column header

Files: `src/web/modules/board/components/ColumnHeader.tsx`, `src/shared/column-accent.ts`, `src/shared/column-labels.ts`
Captures: `route-board-local.dark-1440.png`, `route-board-orc.dark-1440.png`, `route-board-local.dark-390.png`

Verdict: dense. Each header carries an uppercase tracked label, a coloured underline and a coloured count chip, and the Agent Done text truncates to "Automatic …".

### Signs
- Uppercase tracked labels: "TO DO", "IN PROGRESS" come from `label.toUpperCase()` (`column-accent.ts:4-9`) with `tracking-(tracking-label)` (`ColumnHeader.tsx:33`). Title case already exists in `column-labels.ts`. OPTION (contract owns the tracking token): sentence or title case, no tracking.
- Column colour twice per header: the 2 px underline (`ColumnHeader.tsx:34-38`) and the tinted count chip (`ColumnHeader.tsx:40-50`). Five headers make ten coloured marks above the cards. One colour mark per column.
- Count as a tinted chip: `ColumnHeader.tsx:44`. Unslop: counts are quiet text. Muted mono number, colour only on the underline.
- "Automatic only" truncated: at 1440 the Agent Done header shows "Automatic …" (`ColumnHeader.tsx:51-58`, `truncate`). A cut label tells nothing.
- Count chip class duplicated with drift: the same long class lives in `ColumnHeader.tsx:44` (`text-xs`) and `StatusPillSwitcher.tsx:65` (`text-sm`). A `count` tone in `badge.tsx`.
- Count pulse remounts the Badge with `key={countPulse}` (`ColumnHeader.tsx:41`). Motion that explains a change, keep it.

### Remove, merge or move
- Move: "Automatic only" behind a small lock glyph with the existing title as tooltip, or show it only while a drag is over the column. It serves "can I drop here", and that question only exists during a drag, where the refusal banner (`DroppableColumn.tsx:91-99`) already answers it.
- Merge: the count chip colour into the underline; the count becomes plain muted text.

## Column body and empty column

Files: `src/web/modules/board/components/dnd/DroppableColumn.tsx`, `src/web/modules/board/components/ColumnBody.tsx`, `src/web/modules/board/components/EmptyState.tsx`, `src/shared/column-empty-copy.ts`, `src/web/modules/board/components/BoardLayout.tsx`
Captures: `route-board-local.dark-1440.png`, `route-board-orc.dark-1440.png`

Verdict: good. Quiet column surface, one card gap, a clear refusal state; copy signs only.

### Signs
- Two of seven columns hidden at 1440: Parked and Done sit right of In Review with no visible cue (`DroppableColumn.tsx:72` `min-w-[220px]`, `BoardLayout.tsx:42` `overflow-x-auto`). On the scan surface the user cannot see Done exists. A visible edge fade or a peeking column, as the 390 carousel already has.
- Copy points at a missing control: "Or click + above to draft one yourself." (`EmptyState.tsx:47`). No "+" sits above the To Do column; New ticket is at the bottom of the sidebar. Name the real control.
- Trailing periods on one-line empty copy: "Nothing running.", "Nothing waiting on your input." (`column-empty-copy.ts:4-10`). No period.
- Empty state body is three sentences for an empty column (`EmptyState.tsx:35-48`). One sentence plus the button.
- Decorative logo: `Glyph size={48}` at `opacity-8` (`EmptyState.tsx:30`). Filler, it decides nothing. Remove.
- Empty copy weight: non-To-Do empty text is `font-semibold` muted (`EmptyState.tsx:20`). An empty column shouts at the same weight as card titles. Regular weight.
- Arbitrary widths: `max-w-[360px] min-w-[240px]`, `min-w-[220px]` (`DroppableColumn.tsx:71-72`). Chrome dimension tokens (OPTION, contract owns chrome dimensions).

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Load more | `sm` (32 px) | `outline` | none | "Load 20 more (45 remaining)" | Bottom of Done, full width | Only full-width button on the board |
| Open Inbox | `sm` (32 px) | `default` (accent fill) | none | "Open Inbox: 2 waiting" | To Do empty state, centred | Colon label; repeats the count already in the copy above it |

## Card actions on hover

Files: `src/web/modules/board/components/dnd/DraggableCard.tsx:121-122`, `src/web/modules/board/components/CardView.tsx:162-178`, `src/web/components/ui/card.tsx:18-35`, `src/web/modules/card-actions` (dialogs only)
Captures: `state-card-hover.dark-1440.png` (APP-131)

Verdict: good. The card has no hover actions; hover is a border step to `text-muted` and a surface step to `surface-card-hover`, which is the quiet treatment unslop asks for.

### Signs
- No hover actions exist in code. `DraggableCard.tsx:121-122` sets a `hover` flag; `CardView.tsx` uses it only for the identity and surface variants and for the Details underline (`CardView.tsx:341`). `src/web/modules/card-actions` holds Start, Cleanup, Reset, Sync, Create ticket and Group start dialogs, opened from the panel, not from the card.
- The hover flag leaks into an unrelated control: the Details link underlines on card hover (`CardView.tsx:341`). See Card with start error.
- Hover border reads close to the multi-select border in dark: hover `border-(text-muted)`, multi `border-(text)` plus a ring (`card.tsx:22-23`, `59-62`). Code read; the ring keeps them apart.

## Narrow 390 px carousel

Files: `src/web/modules/board/components/StatusPillSwitcher.tsx`, `src/web/modules/board/components/MoveToPicker.tsx`, `src/web/modules/board/components/dnd/DroppableColumn.tsx:63-69`, `src/web/modules/board/components/BoardLayout.tsx`
Captures: `route-board-local.dark-390.png`

Verdict: dense. Every card carries a 44 px "Move to…" button and the active column is named twice in 60 px.

### Signs
- Move to on every card: `h-11` outline button in the meta row (`MoveToPicker.tsx:46`, `CardView.tsx:297-302`). It makes each meta row 44 px tall and is the biggest element on three of four visible cards.
- Column named twice: the active pill "TO DO 4" and the column header "TO DO 4" directly below it (`StatusPillSwitcher.tsx:62-68`, `ColumnHeader.tsx:34-50`). Hide the column header in the carousel.
- Uppercase tracked pills: `tracking-(tracking-label)` plus the uppercase labels (`StatusPillSwitcher.tsx:56`, `column-accent.ts:4-9`). Same OPTION as the column header.
- Count chip drift: pills use `text-sm` count chips, headers use `text-xs` (`StatusPillSwitcher.tsx:65`, `ColumnHeader.tsx:44`).
- Search row holds one icon in a full-width band above the pills. Owned by the search field; noted because it pushes the cards about 56 px down.
- Peeking next column at the right edge works as the scroll cue (`DroppableColumn.tsx:68` `flex-[0_0_90vw]`). Keep.

### Remove, merge or move
- Move: "Move to…" into an icon-only 44 px button (ArrowRightLeft with the existing aria label), or into the panel header. It is the only move path on a phone, so it stays, but as a full text button on every card it fails "which card do I open", which is the decision the carousel scan serves.
- Remove: the column header inside the carousel column. The active pill already names the column and its count.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Move to… | `sm` with `h-11` override (44 px) | `outline` | ArrowRightLeft (12 px) | "Move to…" | Meta row, `ml-auto` | 44 px while every other card button is 32 px; `size` and a height override in one place |
| Column pill | 32 px span inside `ToggleGroupItem` | ToggleGroup item with every state style reset by class (`StatusPillSwitcher.tsx:52`) | none | "TO DO 4" | Pill row | Item styling undone by hand, a new look built in a span (CLAUDE.md rule 12) |

## Badge family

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

### Signs
- Badge lookalikes built by className: the priority dot (`CardView.tsx:224-228`, `InboxRow.tsx:132-135`), the unread dot (`InboxRow.tsx:180-182`), the source tile (`SourceBadge.tsx:19-21`, `SourceIcon.tsx:17-19`), the count chip (`ColumnHeader.tsx:44`, `StatusPillSwitcher.tsx:65`). Each is a new look made of overrides. `dot`, `tile` and `count` variants in `badge.tsx`.
- Two same-shape dots with two meanings in one inbox row: priority dot and unread dot are both `size-1.5 rounded-full` Badges (`InboxRow.tsx:132-135`, `180-182`). Different shape or position.
- Mark order differs by surface: board card is dot, identifier, then source at the far right; inbox row is source, then dot, then identifier (`InboxRow.tsx:130-135`). One order.
- Triple-encoded state chip: tint, coloured text and a leading dot (`badge.tsx:33-34`). Two of the three.
- Source tile tint written inline: `bg-[color-mix(in_srgb,var(badge-state)_16%,transparent)]` in `SourceBadge.tsx:21` and `SourceIcon.tsx:19`. One class in one place.
- `GoneBadge` and `PrOverflowChip` force `h-auto text-sm` (`GoneBadge.tsx:5`, `PrOverflowChip.tsx:10`) against the 18 px, `text-xs` badge base. Base size.

### Remove, merge or move
- Remove: the Linear state chip when it matches the column, and team and cycle text on the card. Reasons in the table above.
- Move: the source tile to the panel when every card on the board shares the source.
- Merge: the group tile and the "n tickets" chip; the Lost chip into the Session lost notice; the CI dot into the PR chip tone.

## Cross-cutting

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
