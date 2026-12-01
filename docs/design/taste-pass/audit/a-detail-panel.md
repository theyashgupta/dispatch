# A. Ticket detail panel

Audit method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, adapted by the LOCAL-243 brief (density rules win over "keep all content").

Token names are written without their leading hyphens (`space-lg` means the `space-lg` custom property) so this file has no double hyphen.

Capture coverage: all 18 panel shots in each of dark 1440, light 1440, dark 390 and light 390 (72 files). File names keep the double hyphen the capture harness uses. No capture shows VS Code, Cursor, Pause, Resume (paused), Cleaning up, Start, the stale account state, the Orchestrator field, a terminal error, or the paused, frozen and live-failure notes. Those rows are judged from code only.

Panel geometry used below: the panel opens at x=961 in the 1440 shots, so x=985 is a 24px inset and x=977 is a 16px inset.

## Panel header and actions

Files: `src/web/modules/detail/components/PanelHeader.tsx`, `src/web/components/badges/LinearStateChip.tsx`, `src/web/components/badges/TeamCycleText.tsx`, `src/web/components/ui/side-panel.tsx` (SidePanelExpandToggle)
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-118-details.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-APP-099.dark-1440.png`, `panel-APP-131.dark-1440.png`, `panel-APP-132.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-APP-140.dark-1440.png`, `panel-APP-121.dark-1440.png`, `panel-GROUP-1.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, `panel-LOCAL-7.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, and the same 18 in light 1440, dark 390 and light 390

Verdict: too dense. Identifier, team and cycle, state chip, cost, title, account, resume line and up to nine buttons share one wrapping row, so the title truncates to two or three words and the row breaks into one, two or three lines depending on card state.

### Signs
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

### Remove, merge or move
- Move: TeamCycleText and LinearStateChip to a meta line under the title. They decide nothing at the cost of the title.
- Move: account row and ResumeTargetLine out of the action cluster to a status row. They are not actions.
- Merge: the header ResumeTargetLine with the one in SessionLostSection. The same sentence prints twice on every lost card (APP-115, APP-116, APP-110, APP-104).
- Move: Ask, VS Code, Cursor and fullscreen into one icon group at the end next to close, so labelled actions read left to right without icon interruptions.

### Buttons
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

## Account row

Files: `src/web/modules/detail/components/PanelFrame.tsx` (PanelAccountRow), `src/web/components/badges/SessionAccountLabel.tsx`, `src/web/components/badges/StaleBadge.tsx`, `src/web/components/badges/SessionNoteText.tsx`, `src/web/components/SessionRestartButton.tsx`, `src/web/components/SessionContinueButton.tsx`, `src/web/components/LoadingButton.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, light 1440 and both 390 sets of the same ids

Verdict: dense. "Account Default" prints on every card with a session, and with one account it decides nothing; the stale and continue states that do carry a decision are not in any capture.

### Signs
- Label heavier than section labels: `PanelFrame.tsx:63-65` "Account" is `font-semibold`, panel section labels are `font-medium` (`ReferenceBlocks.tsx:27`). One label weight.
- Gap differs from its host: `PanelFrame.tsx:61` `gap space-xs` (4) inside a header cluster with `gap space-sm` (8). On screen "Account" and "Default" touch more tightly than any other pair in the row.
- Bordered badge for a plain name: `SessionAccountLabel.tsx:9-16` neutral Badge with a border around "Default". Plain muted text reads the same.
- Two Restart buttons, two looks: `SessionRestartButton.tsx:17-26` is `secondary` with no icon; `SessionLostSection.tsx:34-43` Restart is `outline` with RotateCw. Same word, different weight.
- Long label: `SessionContinueButton.tsx:26` "Continue on the active account". Shorter: "Use active account".
- Spinner size: `LoadingButton.tsx:22` spinner `size-3.5` while sibling button icons are `size-3`.
- At 390 the row splits: "Account Default" right-aligns alone on its own line (APP-115, APP-116, APP-104 dark 390).

### Remove, merge or move
- Move: the account name behind Details, or show it only when more than one account exists or the login is stale. On a one-account machine it decides nothing.
- Move: the row out of the header action cluster to a status line (see header section).

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Restart (stale) | sm (LoadingButton) | secondary | Spinner only while pending (size-3.5) | "Restart" | after Stale login badge | lost-section Restart is outline with RotateCw |
| Continue on the active account | sm (LoadingButton) | secondary | Spinner only while pending (size-3.5) | "Continue on the active account" | after Restart | long label; secondary variant used nowhere else in the panel |

## Session flow row and switcher

Files: `src/web/modules/detail/components/SessionFlowRow.tsx`, `src/web/components/FlowStage.tsx`, `src/web/modules/detail/components/SessionSwitcher.tsx`, `src/web/modules/detail/components/RunClaudeButton.tsx`, `src/web/modules/detail/components/StartAnotherSessionButton.tsx`, `src/web/modules/detail/domain/session-flow.ts`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. Four bordered boxes carry one state word, and at the default 480px width the session buttons always wrap to a second line, so the row costs about 76px above the terminal.

### Signs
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

### Remove, merge or move
- Merge: the four-box diagram into one state line (stage plus state, for example "Terminal · Working") or a single segmented strip one row tall. Four boxes for one word is the largest fixed cost above the terminal.
- Move: Run Claude behind a state check, shown when Claude is not running (Released, idle), or into a menu. While Working it decides nothing.
- Remove: "· from N" text. The segment tooltip already says "built from Session N".

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Session segment | 24px square in a h-7 group | ToggleGroupItem, accent tint when active | none | ordinal number, text-sm semibold | first in controls | hand-mixed accent tint instead of `accent-soft` |
| Start another session | sm | outline | Plus (size-3) | "Start another session", "Starting…" | after switcher | icon only at 390 |
| Run Claude | sm, h-auto min-h-8 | outline | Play (size-3) | "Run Claude" | last | keeps label at 390; can wrap; shown while Working |

## Terminal region frame

Files: `src/web/modules/detail/components/TerminalRegion.tsx`
Captures: `panel-APP-118.dark-1440.png`, `panel-APP-118-details.dark-1440.png`, `panel-APP-119.dark-1440.png`, `panel-APP-118.light-1440.png`, `panel-APP-118-details.light-1440.png`, `panel-APP-119.light-1440.png`, the same ids in dark 390 and light 390

Verdict: good. The frame is a plain hairline box that gives the terminal the space; the issues are inset and the light theme seam.

### Signs
- Inset differs from the body: `TerminalRegion.tsx:15` `mx space-xl` (24) while the reference column above it in Details mode starts at 16 (`panel-APP-118-details.dark-1440.png`, terminal left edge x=985, PR row x=977). One inset.
- Light theme seam: `TerminalRegion.tsx:16` frame is `bg-background` with `border`, but the terminal paints near-black, so in light the frame reads as a black slab and the 1px border disappears (`panel-APP-118.light-1440.png`). Option: a light ttyd theme, or a frame on `surface-inset`; terminal content is out of scope.
- Error copy restates the title: `TerminalRegion.tsx:19-27` "Terminal disconnected" then "The terminal process stopped. Reconnect to reopen it." Shorter body: "Reconnect to reopen it".
- Loading copy: `TerminalRegion.tsx:52-54` "Connecting to terminal…" is fine.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Reconnect | sm | outline | RotateCw (size-3) | "Reconnect" | under the error, self-start | same icon as Restart, Retry, Retry cleanup; not captured |

## Reference column overall

Files: `src/web/modules/detail/components/PanelFrame.tsx` (PanelReference), `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/styles/tokens.css` (`.reading-surface`, `panel-section-gap`)
Captures: every panel shot without a live terminal (APP-115, APP-116, APP-110, APP-104, APP-099, APP-131, APP-132, APP-133, APP-140, APP-121, GROUP-1, GROUP-21-orc, GROUP-22-orc, LOCAL-7, REVIEW-77) plus `panel-APP-118-details`, in all four theme and width sets

Verdict: dense. The column always prints three empty states (No description, No blockers, No activity) and separates sections three different ways, so a sparse ticket still fills half the panel with scaffolding.

### Signs
- Three separator styles: Activity has a top rule (`CardTimeline.tsx:44`), the start error has a top rule (`ReferenceBlocks.tsx:86`), LinearSection is a bordered box (`LinearSection.tsx:103`), and every other section uses only the 16px gap (`PanelFrame.tsx:157`). One rule: gap only, or a rule before each section.
- Section heading roles vary: Members, Pull Requests, Blocked by, Orchestrator, Activity are `text-sm font-medium muted`; Comments is `font-semibold text-foreground` with a chevron (`GroupCollapsible.tsx:30`); the Status notice title is `font-semibold` (`PanelNotice.tsx:37`, alert `muted` variant). One heading style.
- Heading casing: "Pull Requests (1)" title case (`PrList.tsx:91`) next to "Blocked by" sentence case (`BlockedByField.tsx:43`). Sentence case.
- Empty states differ: "No description." and "No activity for this card yet." are italic with a period (`ReferenceBlocks.tsx:51-53`, `CardTimeline.tsx:74-76`); "No blockers" is upright with no period (`BlockedByField.tsx:46`). Upright, no period, one tone.
- Left edge mismatch: the column inset is 16 (`.reading-surface`, `tokens.css:322-325`), header, flow row, terminal and notes are 24. Visible on every 1440 shot as x=977 vs x=985.
- Dead band above the lost block: the column is `flex-auto` (`PanelFrame.tsx:159`) and the lost section is pinned below, so APP-116, GROUP-21 and GROUP-22 at 1440 show a 150 to 350px empty band between Activity and "Session lost".
- Labels hug content: label to first row gap is `space-xs` (4) in every field (`ReferenceBlocks.tsx:26`, `PrList.tsx:89`, `BlockedByField.tsx:41`), section to section is 16. The ratio is right; keep.

### Remove, merge or move
- Remove: the "No description." line when there is no description. Its absence carries no decision.
- Move: empty Activity behind its toggle, collapsed by default when there are no rows (see CardTimeline).
- Merge: an empty "Blocked by" into one line with its add button (see BlockedByField).

## ReferenceBlocks (description, members, notices)

Files: `src/web/modules/detail/components/ReferenceBlocks.tsx`, `src/web/components/MemberRow.tsx`, `src/web/components/badges/SourceBadge.tsx`
Captures: `panel-GROUP-1.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, `panel-APP-133.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, `panel-LOCAL-7.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. Each member row carries a source tile identical on every row, and empty groups still print a heading.

### Signs
- Repeated source tile: `MemberRow.tsx:33` SourceBadge on every member row; all three GROUP-1 members show the same Linear tile, all three GROUP-21 members the same local tile. It decides nothing inside one group.
- Member link wraps alone at 390: `MemberRow.tsx:34-47` external link drops to its own line under APP-123 (`panel-GROUP-1.dark-390.png`). Keep the link on the row (`shrink-0` title truncation already exists).
- Empty heading: `ReferenceBlocks.tsx:27-29` prints "Members (0)" with no rows (GROUP-22). Hide the heading at zero, or print "No members".
- Italic empty description: `ReferenceBlocks.tsx:51` `italic` with "No description." Upright muted, no period, or remove (see Reference column).
- Error padding: `PanelNotice.tsx:52` mono block `px space-lg py space-xl`, more vertical than horizontal, so the one-line stderr in APP-133 floats in a tall box. Use `p space-md` or `p space-lg`.
- Error title copy: `ReferenceBlocks.tsx:88` "Provisioning error: worktree" exposes a step id. Fine for this user; keep.
- Status notice duplicates the review header on REVIEW-77: body "Status: Review verdict: request changes..." repeats the header verdict (`ReviewPrBlock.tsx:16-20`). See ReviewPrBlock.

### Remove, merge or move
- Remove: SourceBadge from MemberRow in the panel, or show it only when members mix sources. It is identical on every row.
- Remove: "Members (0)" heading when the group is empty.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open member in Linear | icon-md (28px) | ghost | ExternalLink (size-3) | aria "Open APP-121 in Linear" | row end | hover no-op (`MemberRow.tsx:38`); wraps at 390 |
| Retry cleanup | sm | outline | RotateCw (size-3) | "Retry cleanup" | under the Cleanup notice | same icon as Restart, Reconnect; not captured |

## PrList

Files: `src/web/modules/detail/components/PrList.tsx`, `src/web/components/badges/pr-style.ts`
Captures: `panel-APP-118-details.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: good. One row per PR with state, number and title is the right density; the signs are small.

### Signs
- Colour-only CI signal: `PrList.tsx:39-41` a 5px dot (`size-[5px]`, off the 4px grid) is the only mark for checks passing or failing (APP-115 green, APP-110 red). Add a text or icon state, or a title, and use `size-1.5`.
- Diagnostic copy: `PrList.tsx:85` joins with ", Last checked" so the line reads "Could not check: not authenticated for this repo, Last checked 5m ago". Lowercase "last", or a middot.
- Diagnostic truncates at 390: `PrList.tsx:108` `truncate` cuts "Last checke..." (`panel-APP-118-details.dark-390.png`). Allow wrap.
- Count on a single item: `PrList.tsx:91` "Pull Requests (1)". The count only earns its place at 2 or more.
- Hover no-op: `PrList.tsx:45` `text-muted-foreground hover:text-muted-foreground`.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Open PR in GitHub | icon-md (28px) | ghost | ExternalLink (size-3) | aria "Open PR #412 in GitHub" | row end | hover no-op; icon size-3 in a 28px box while header icons are size-4 |

## ReviewPrBlock

Files: `src/web/modules/detail/components/ReviewPrBlock.tsx`, `src/web/modules/detail/domain/review-header.ts`
Captures: `panel-REVIEW-77.dark-1440.png`, `panel-REVIEW-77.light-1440.png`, `panel-REVIEW-77.dark-390.png`, `panel-REVIEW-77.light-390.png`

Verdict: dense. The verdict prints in the header and again as the body Status notice, word for word.

### Signs
- Verdict twice: header "request changes, the batch size is not bounded" (`ReviewPrBlock.tsx:16-20`) and body "Status: Review verdict: request changes, the batch size is not bounded" (`ReferenceBlocks.tsx:56-58`). Show it once.
- Underlined link in chrome: `ReviewPrBlock.tsx:8` "PR #405" is an underlined semibold link, the only underlined text in the panel header. Option: underline on hover only.
- Checks badge not captured: `ReviewPrBlock.tsx:11-15` badge with "Checks passing" etc. Fine in code.

### Remove, merge or move
- Remove: the verdict from either the header or the Status notice. It decides nothing the second time.

## BlockedByField

Files: `src/web/modules/detail/components/BlockedByField.tsx`, `src/web/modules/detail/containers/BlockedByFieldContainer.tsx`
Captures: `panel-APP-132.dark-1440.png` (one blocker), and the empty field on APP-115, APP-116, APP-110, APP-104, APP-099, APP-118-details, APP-131, APP-133, APP-140, LOCAL-7, REVIEW-77, in all four theme and width sets

Verdict: dense. An empty field takes three rows (label, "No blockers", Add blocker) on nearly every ticket, about 75px for no information.

### Signs
- Empty field costs three rows: `BlockedByField.tsx:42-47` plus `:83-91`. Put label and add button on one line and drop "No blockers".
- Remove button colour: `BlockedByField.tsx:70-78` X is `ghost` with no muted class, so it renders in foreground colour (`panel-APP-132.dark-1440.png`, bright X at the row end) while every other row icon button is muted. Use the muted text role.
- Icon size: `BlockedByField.tsx:77` X `size-3.5`, the add icon `size-3`. One size.
- Popover is fine: `BlockedByField.tsx:93-120` command list with mono identifier.

### Remove, merge or move
- Merge: "Blocked by" label, empty state and Add blocker into one row ("Blocked by" left, "+ Add" right). "No blockers" decides nothing that the missing rows do not already say.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Add blocker | sm | outline | Plus (size-3) | "Add blocker" | own row under the list | a full row for an add control |
| Remove blocker | icon-md (28px) | ghost | X (size-3.5) | aria "Remove blocker APP-131" | row end | foreground colour, other row icons muted |

## OrchestratorField

Files: `src/web/modules/detail/components/OrchestratorField.tsx`, `src/web/modules/detail/containers/OrchestratorFieldContainer.tsx`
Captures: none show the field (it renders only for an assignable card on a board with orchestrator records, `OrchestratorFieldContainer.tsx:34`)

Verdict: good. One label and one select, same heading style as the other fields.

### Signs
- Label then control on two rows: `OrchestratorField.tsx:26-35`. Could share one row like the BlockedByField merge, for rhythm.
- Placeholder "No orchestrator" (`:37`) is plain and short. Keep.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Assign to orchestrator (select) | SelectTrigger sm | surface | chevron from the primitive | current owner or "No orchestrator" | under the label | none found in code |

## LinearSection (comments)

Files: `src/web/modules/detail/components/LinearSection.tsx`, `src/web/components/GroupCollapsible.tsx`, `src/web/modules/detail/containers/LinearSectionContainer.tsx`
Captures: `panel-APP-131.dark-1440.png` (two comments), and the composer on APP-115, APP-116, APP-110, APP-104, APP-099, APP-121, APP-132, APP-133, APP-140, in all four theme and width sets

Verdict: dense. A headless bordered box with two buttons and a composer sits on every Linear ticket; the comments it belongs to render outside the box with a different disclosure style.

### Signs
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

### Remove, merge or move
- Move: "Open in Linear" onto the header identifier (make APP-131 the link), freeing the box for the comment job. Same action, one click.
- Merge: composer and comment list into one section with one heading.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Move to a Linear state (select) | SelectTrigger sm | surface | primitive chevron | "Move to... (now: X)" | first in the box row | three dots; not captured (no workflow in sandbox) |
| Assign to me | sm | outline | UserPlus (size-3) | "Assign to me" | box row | none |
| Open in Linear | sm | outline (anchor) | ExternalLink (size-3) | "Open in Linear" | after Assign | navigation inside a composer box |
| Send comment | icon-md (28px) | ghost | Send (size-3.5) | aria "Send comment" | right of the textarea | icon 3.5 vs 3 in the same box; hover no-op |
| Comments toggle | ghost, h-auto, full width | ghost | ChevronRight rotating (size-3.5) | "Comments" plus count Badge | above the list | chevron left here, right on Activity |

## CardTimeline

Files: `src/web/modules/detail/components/CardTimeline.tsx`, `src/web/modules/detail/containers/CardTimelineContainer.tsx`
Captures: every non-live panel shot, all showing "No activity for this card yet." (APP-116, APP-110, APP-104, APP-099, APP-131, APP-132, APP-133, APP-140, APP-121, GROUP-1, GROUP-21-orc, GROUP-22-orc, LOCAL-7, REVIEW-77), in all four theme and width sets

Verdict: dense. An empty timeline still costs a top rule, a label, a toggle and an italic sentence on every ticket.

### Signs
- Empty and expanded by default: `CardTimeline.tsx:30` `useState(true)` and `:71-77` the empty sentence. Collapse, or print only the label with "None" when there are no rows.
- Chevron direction inverted against Comments: `CardTimeline.tsx:58-66` expanded points down, collapsed rotates 180 to point up; Comments uses right for collapsed and down for open (`GroupCollapsible.tsx:30`). One convention.
- Only the chevron toggles: `CardTimeline.tsx:46-48` the "Activity" label is a plain span, the hit target is the 28px button at the far right. Make the header row the trigger, like Comments.
- Italic empty state: `CardTimeline.tsx:75` `italic` plus a full sentence with a period. Upright muted, short.
- Chevron size: `CardTimeline.tsx:61` `size-3` in a 28px box; Comments chevron is `size-3.5`.
- Hover no-op: `CardTimeline.tsx:52`.
- Rotation uses the panel close timing for both directions (`:61-64`). Fine, small.

### Remove, merge or move
- Move: the empty timeline behind its toggle (collapsed when there are no rows), or drop the rule and sentence and show "Activity · none".

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Toggle activity | icon-md (28px) | ghost | ChevronDown (size-3) | aria "Toggle activity" | right end of the label row | opposite direction and position to the Comments toggle |

## SessionLostSection and ResumeTargetLine

Files: `src/web/modules/detail/components/SessionLostSection.tsx`, `src/web/modules/detail/components/ResumeTargetLine.tsx`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`
Captures: `panel-APP-115.dark-1440.png`, `panel-APP-116.dark-1440.png`, `panel-APP-110.dark-1440.png`, `panel-APP-104.dark-1440.png`, `panel-GROUP-21-orc.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in light 1440, dark 390 and light 390

Verdict: dense. The resume target prints twice, the helper is three sentences, and the one primary action sits at the panel bottom while a competing secondary sits at the top.

### Signs
- Resume line twice: header (`DetailPanelContainer.tsx:526` into `PanelHeader.tsx:129`) and section (`SessionLostSection.tsx:59`, from `DetailPanelContainer.tsx:605`). Show it once, next to Resume.
- Long helper: `SessionLostSection.tsx:29-31` "The tmux session ended (likely after a reboot). Resume continues the same Claude conversation in the same worktree. No kickoff prompt is re-sent." Shorter: "Resume reopens the same conversation in the same worktree".
- Hedge in copy: "(likely after a reboot)" guesses a cause. Remove.
- Primary far from its context: Resume is at the panel bottom (y about 860 at 1440) while Start another session sits in the flow row at the top (y about 180). On a lost card the two next actions are 680px apart. Put Resume in the flow row controls.
- Inset differs: `SessionLostSection.tsx:46` `mx space-lg` (16) against the flow row and header 24.
- Alert without icon: `SessionLostSection.tsx:51-57` watchdog and failure alerts drop the icon that the title alert (`:47`) has.
- Restart hidden until failure: `SessionLostSection.tsx:72` Restart shows only after a failed resume, which is a fair progressive choice; keep.
- Resume line style: `ResumeTargetLine.tsx:9` `text-xs` muted at 11px, smaller than the helper above it (12px), so the target reads as a footnote. Fine if shown once beside the button.

### Remove, merge or move
- Remove: the header copy of the resume line.
- Move: Resume (and Restart) into the flow row controls of a lost card; keep the explanatory line beside it.
- Remove: "(likely after a reboot)".

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Resume | sm | default (filled) | Play (size-3) | "Resume", "Resuming…" | section bottom, panel bottom | same label and icon as header Resume (unpause) |
| Restart | sm | outline | RotateCw (size-3) | "Restart" | after Resume on failure, alone when no workspace | account-row Restart is secondary with no icon |

## PanelNotice and the paused, frozen and live-failure notes

Files: `src/web/modules/detail/components/PanelNotice.tsx`, `src/web/modules/detail/domain/pause-copy.ts`, `src/web/modules/detail/domain/live-resume-failure.ts`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/modules/detail/components/PanelFrame.tsx` (PanelLoadError)
Captures: notices on `panel-APP-133.dark-1440.png`, `panel-APP-115.dark-1440.png`, `panel-REVIEW-77.dark-1440.png`, `panel-GROUP-22-orc.dark-1440.png`, the same ids in the other three sets; paused, frozen and live-failure notes are not captured

Verdict: good. The notices are flat, unboxed and use the destructive text role only for real failures; the signs are naming and inset.

### Signs
- One label for three meanings: paused (`DetailPanelContainer.tsx:566`), frozen (`:577`) and the agent status reason (`ReferenceBlocks.tsx:57`) all title themselves "Status". Name them "Paused", "Frozen", "Status".
- Inset differs: notes wrap in `mx space-xl` (24) (`DetailPanelContainer.tsx:564`, `:575`, `:586`) while the same PanelMutedNotice inside the reference column starts at 16.
- Icon used inconsistently: live failure `PanelAlert` without icon (`DetailPanelContainer.tsx:588`); load error, start error, linear errors with icon (`PanelFrame.tsx:118`, `ReferenceBlocks.tsx:87`, `LinearSection.tsx:101`). One rule: icon on every alert.
- Arbitrary grid: `PanelNotice.tsx:14` `has-[>svg]:grid-cols-[spacing(3)_1fr]` plus a `size-3` icon override. Fine within `components/` but a candidate for an `alert` cva variant.
- Frozen copy is long: `pause-copy.ts` frozenNote "Frozen after an idle compaction since 3:04 PM. Dispatch relaunches Claude with resume 15 minutes after that." Shorter: "Frozen since 3:04 PM. Relaunches at 3:19 PM".
- Load error copy: `PanelFrame.tsx:119-127` title has no period, body has periods; fine.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
|-|-|-|-|-|-|-|
| Retry (load error) | sm | outline | RotateCw (size-3) | "Retry" | under the error body | same icon as Restart, Reconnect, Retry cleanup; not captured |

## Narrow 390 px takeover layout

Files: `src/web/components/ui/side-panel.tsx`, `src/web/modules/detail/components/PanelHeader.tsx`, `src/web/modules/detail/containers/DetailPanelContainer.tsx`, `src/web/styles/tokens.css` (`panel-width` swaps)
Captures: all 18 `panel-*.dark-390.png` and all 18 `panel-*.light-390.png`

Verdict: too dense. The header wraps to three rows (about 165px on lost cards) and most labelled actions collapse to bare icons whose meaning depends on the label they lost.

### Signs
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

### Remove, merge or move
- Move: every header action except the primary and back into one overflow menu at 390, with labels inside the menu.
- Move: back arrow to the fixed top left of the sheet.
- Move: account and resume line out of the header (same as 1440).

### Buttons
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

### Cross-cutting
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
