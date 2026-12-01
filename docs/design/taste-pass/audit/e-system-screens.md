# E. System screens (priority 4, part 2)

Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0. Paths are relative to `src/web/`. Captures are in `docs/design/taste-pass/captures/before/`. Light 390 captures do not exist for `route-board-local-settings`, `route-board-orc-dashboard` and `route-board-orc-orchestrator`; their other three captures were used. No capture shows the 390 sidebar sheet or the 56 px collapsed rail, so those findings come from code. The page header count and the 390 double title are also covered in `d-work-screens.md`; they are repeated here only where a system page adds a new case.

Where the design contract or `docs/standards/orchestration-ui-spec.md` requires a look (the tracked wordmark, uppercase dashboard and band labels, the dot grid, the glow on the current node, the red and amber tints), the fix is written as an OPTION, because it needs a contract or spec change first.

## Sidebar (nav sections, wordmark, counts, boards list, status lines, New ticket, collapse, Settings)

Files: `modules/shell/components/AppSidebar.tsx`, `modules/shell/components/NavRow.tsx`, `modules/shell/components/NavIcon.tsx`, `modules/shell/components/SidebarBoards.tsx`, `modules/shell/components/SidebarBoardRow.tsx`, `modules/shell/components/SidebarOrchestratorRow.tsx`, `modules/shell/components/SidebarDashboards.tsx`, `modules/shell/components/SidebarFooterActions.tsx`, `modules/shell/components/SyncStatus.tsx`, `modules/accounts/components/UsageChip.tsx`, `components/Wordmark.tsx`, `components/ui/sidebar.tsx`, `shared/nav-items.ts`
Captures: the sidebar of every `route-*.dark-1440.png` and `route-*.light-1440.png`, in particular `route-accounts`, `route-board-orc-orchestrator`, `route-dashboard.light-1440.png`, `route-settings`, `route-flow`

Verdict: dense. Every row earns its place, but the chrome around the rows (tracked caps, brand colours, two active rows, a five-part footer) is louder than the content and pushes the board rows below the fold.

### Signs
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

### Remove, merge or move (only for dense and too dense)
- Merge: the sync line and the usage chip into one status block with one look. Two styles for two facts of the same kind decide nothing extra.
- Move: the collapse button into the sidebar header. A full footer row for one icon costs a board row.
- Remove: the Dashboards group in the expanded sidebar. It repeats the board names and counts; reach the dashboard from the board's sub row or the palette.
- Remove: the attention badge on the board row when the Orchestrator sub row shows the same number.
- Remove: brand colour on the source icons. The label already names the source, so colour decides nothing.

### Buttons (only if the surface has buttons)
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

## App shell and page header

Files: `modules/shell/components/ShellFrame.tsx`, `modules/shell/components/PageHeader.tsx`, `modules/shell/components/TopBar.tsx`, `modules/shell/components/BottomBar.tsx`, `components/PageHeaderCount.tsx`, `modules/accounts/containers/AccountChipContainer.tsx`, `modules/vault/containers/VaultContainer.tsx`, `modules/archive/containers/ArchiveContainer.tsx`
Captures: every `route-*.dark-390.png` and `route-*.light-390.png`; header row of every 1440 capture

Verdict: dense. The header row is calm at 1440, but the system pages add counts that decide nothing and the 390 layout stacks three bars.

### Signs
- Title twice at 390: `ShellFrame.tsx:136` (TopBar) and `ShellFrame.tsx:138` (PageHeader), for example "Accounts and Usage" twice in `route-accounts.dark-390.png`, "Settings" twice in `route-settings.dark-390.png`. Keep one.
- Count that contradicts the page: Accounts shows "1" (`AccountChipContainer.tsx:114`) above the text "No accounts added yet" (`route-accounts.dark-1440.png`). The count includes the Default login.
- Zero counts on system pages: "Vault 0" (`VaultContainer.tsx:112`), "Archive · Local 0" (`ArchiveContainer.tsx:91`). The empty state below already says it. Hide a 0.
- Header count repeats the list length one line below: Playbooks 8 (`playbooks/containers/PlaybooksContainer.tsx:107`), Workspaces 7 plus the Worktrees section badge 7 (`workspaces/components/WorkspaceSection.tsx:29`).
- Chrome stack at 390: TopBar 44 + PageHeader 44 + BottomBar 64 (`BottomBar.tsx:35`) leave about 690 px of 844 for content. Removing the duplicate title gives back 44 px.
- Bottom bar Orchestrator badge on a board with no orchestrator: `route-orchestrator.dark-390.png` shows "1" on the Orchestrator tab for Local, while the page says "This board has no orchestrator". `BottomBar.tsx:41` badges any `needsYouCount > 0`. Use the orchestrator needs-you count only.

### Remove, merge or move (only for dense and too dense)
- Remove: the PageHeader title row at 390 (or the TopBar title). Same text twice.
- Remove: header counts of 0 and the Accounts count. A count that reads 1 next to "No accounts added yet" misleads.
- Remove: the Worktrees section badge when the header shows the same total.

## Accounts and usage (route-accounts, route-settings-accounts)

Files: `modules/accounts/components/AccountsList.tsx`, `modules/accounts/components/AccountRow.tsx`, `modules/accounts/components/ChainPanel.tsx`, `modules/accounts/components/ChainRow.tsx`, `modules/accounts/components/ChainSettings.tsx`, `modules/accounts/components/RunningSessionsList.tsx`, `components/NumberSettingSection.tsx`, `modules/settings/components/UsageThresholdsSection.tsx`, `modules/settings/components/SettingsSidebar.tsx`
Captures: `route-accounts.dark-1440.png`, `route-accounts.light-1440.png`, `route-accounts.dark-390.png`, `route-accounts.light-390.png`, `route-settings-accounts.dark-1440.png`, `route-settings-accounts.light-1440.png`, `route-settings-accounts.dark-390.png`, `route-settings-accounts.light-390.png`

Verdict: too dense. Three accent fills compete on one screen, every control has a paragraph under it, and the usage settings live on two pages under two spellings.

### Signs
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

### Remove, merge or move (only for dense and too dense)
- Merge: "Save threshold" and "Save hysteresis" into one outline "Save" for the group. Two buttons for one decision.
- Remove: the empty-registry sentence (`AccountsList.tsx:75-84`) or the intro. They repeat each other.
- Remove: one of "Active" and "In use". Both mark the same login.
- Move: the threshold and hysteresis hints behind a help tooltip. They explain a rarely changed number.
- Move: "Pin to account" into a per-row menu. It is a rare override, not a scan fact.
- Merge: Settings, Accounts and usage into the Accounts page (or the reverse). The user has to know two places for one subject.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Add account | sm | default (accent) | none | "Add account" | top right of intro | `px-4` override |
| Save threshold | sm | default (accent) | none | "Save threshold" | inline after input | second accent fill |
| Save hysteresis | sm | default (accent) | none | "Save hysteresis" | inline after input | third accent fill |
| Switch now | sm | secondary | none | "Switch now" | below settings | secondary, Saves are accent |
| Chain move up/down | icon-xs | ghost | ArrowUp/ArrowDown (12) | icon only | chain row right | none |
| Save thresholds | sm | default (accent) | none | "Save thresholds" | below card | outside card |
| Reset to defaults | sm | outline | none | "Reset to defaults" | beside Save | none |

## Playbooks (route-playbooks)

Files: `modules/playbooks/components/PlaybookRow.tsx`, `modules/playbooks/components/PlaybooksList.tsx`, `modules/playbooks/containers/PlaybooksContainer.tsx`
Captures: `route-playbooks.dark-1440.png`, `route-playbooks.light-1440.png`, `route-playbooks.dark-390.png`, `route-playbooks.light-390.png`

Verdict: good. A plain list with one accent action; two small signs.

### Signs
- Names in bold mono: `PlaybookRow.tsx:27` sets `font-mono font-semibold`. "Review a pull request" and "Write code directly" are prose names, not identifiers. Body font, `font-medium`.
- Edit icon repeats the row click: the row opens the editor (`PlaybookRow.tsx:24`) and the Pencil button does the same (`:41-49`). Remove the Pencil.
- Three icons on every row: Copy, Pencil, Trash at full opacity on all eight rows. Show them on row hover and focus, or move Duplicate and Delete into a row menu.
- Rows inset 8 px from the column edge: `Item` `p-2` (`PlaybookRow.tsx:23`) puts the names at x 505 while the page column starts at x 496. Align with the other System pages.
- Loading text in semibold: `PlaybooksList.tsx:33` (`text-sm font-semibold`). Other pages use regular muted text.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| New playbook | sm | default (accent) | none | "New playbook" | page header right | none |
| Duplicate | icon-xs | ghost | Copy (12) | icon only | row right | always visible |
| Edit | icon-xs | ghost | Pencil (12) | icon only | row right | repeats row click |
| Delete | icon-xs | ghost | Trash2 (12) | icon only | row right | always visible |

## Vault (route-vault)

Files: `modules/vault/components/VaultAddForm.tsx`, `modules/vault/components/VaultKeyRow.tsx`, `modules/vault/containers/VaultContainer.tsx`
Captures: `route-vault.dark-1440.png`, `route-vault.light-1440.png`, `route-vault.dark-390.png`, `route-vault.light-390.png`

Verdict: good. One form, one accent button, one empty state.

### Signs
- Empty state in a bordered card: `VaultContainer.tsx:56` uses a default `Alert`; Playbooks uses `Alert variant="muted"` (`PlaybooksList.tsx:45`), Archive uses plain text (`ArchiveSection.tsx:39`). One empty pattern.
- Three dots instead of an ellipsis: "Adding..." at `VaultAddForm.tsx:61`; every other pending label uses "…".
- Page never says what the Vault is until it is empty: the only description is in the empty state. When keys exist, nothing explains the page. Keep one short line under the form.
- Header count "0": see App shell.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Add key | sm | default (accent) | Plus (16) | "Add key" | form, bottom right | icon, other add buttons have none |
| Row actions | icon-xs | ghost | various (12) | icon only | key row right | none |

## Archive (route-archive)

Files: `modules/archive/components/ArchiveSection.tsx`, `modules/archive/components/ArchiveRow.tsx`, `modules/archive/containers/ArchiveContainer.tsx`, `modules/settings/containers/RetentionContainer.tsx`
Captures: `route-archive.dark-1440.png`, `route-archive.light-1440.png`, `route-archive.dark-390.png`, `route-archive.light-390.png`

Verdict: good. Short page; the order of its parts is off and one setting is duplicated.

### Signs
- A setting sits between the heading and the list: `ArchiveSection.tsx:29-32` renders the heading, then the retention form (`ArchiveContainer.tsx:65-82`), then the rows. Put the list first and the retention control after it.
- Heading quieter than its content: "Archived groups" is `text-sm font-medium text-muted-foreground` (`ArchiveSection.tsx:29`), lighter than the field label below it.
- The same setting on two pages: Archive retention is here and in Settings, Board (`settings/containers/BoardContainer.tsx:17`, `RetentionContainer.tsx:13`). The two use different Save variants (`secondary` here, accent there).
- Formula copy: "0 = never delete automatically." (`ArchiveContainer.tsx:70`). "Enter 0 to keep them until you delete them."
- Accent Restore on every row: `ArchiveRow.tsx:52` uses the default (accent) Button per row. With several rows that is several accent fills. Use `outline`.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Save retention | sm | secondary | none | "Save retention" | inline after input | accent in Settings, Board |
| Restore | sm | default (accent) | none | "Restore" | row footer | accent per row |
| Delete | sm | not checked in capture (no rows) | none | "Delete" | row footer | none seen |

## Workspaces (route-workspaces)

Files: `modules/workspaces/components/WorktreeRow.tsx`, `modules/workspaces/components/WorkspaceSection.tsx`, `modules/workspaces/components/WorkspaceRepos.tsx`, `modules/workspaces/components/WorkspacesToolbar.tsx`, `modules/workspaces/components/WorkspaceFolders.tsx`, `components/WorkspaceAdd.tsx`
Captures: `route-workspaces.dark-1440.png`, `route-workspaces.light-1440.png`, `route-workspaces.dark-390.png`, `route-workspaces.light-390.png`

Verdict: dense. Each worktree row carries six facts and the identifier twice, and the leading badge breaks the title column.

### Signs
- Identifier twice per row: mono "APP-104" before the title (`WorktreeRow.tsx:75-77`) and again as the branch in the sub line "APP-104 · app" (`:48-49`). When the branch equals the identifier, drop it from the sub line.
- Leading badge of variable width: the column badge (`WorktreeRow.tsx:72`) is 38 px for "Done" and 72 px for "Agent Done", so titles start at five different x positions (`route-workspaces.dark-1440.png`). Move the column to the trailing meta, or give the badge a fixed width.
- Three meta spans on every row: size, commit age, cleanup due (`WorktreeRow.tsx:100-108`). With seven rows of "0 KB · no commits read · when Done" the user reads the same words seven times. Show a value only when it differs from the default.
- Danger fill repeated per row: "Lost" (`WorktreeRow.tsx:97`) on five of seven rows. Keep the signal, but as a glyph plus muted text so a page of lost sessions is not a red column.
- Count badges on section heads: Worktrees 7, Folders 0, Repos 0 in bordered badges (`WorkspaceSection.tsx:29`). Plain muted count, hidden at 0.
- Mono empty text: "No repos discovered." in `font-mono text-xs` (`WorkspaceRepos.tsx:11`). Sentence in the body font.
- Disabled accent button reads as a tint in light: "Add workspace" before a path is typed (`route-workspaces.light-1440.png`) shows a pale lavender block. Same for Start and Connect (see Cross-cutting).
- 390 sub lines wrap to three lines: `WorktreeRow.tsx:48` joins size, due, age, branch and repo into one string (`route-workspaces.dark-390.png`). Keep two facts on narrow.

### Remove, merge or move (only for dense and too dense)
- Remove: the branch from the sub line when it equals the identifier. It repeats the mono id on the same row.
- Remove: "0 KB", "no commits read" and "when Done" when they are the default. They are identical on every row, so they decide nothing.
- Remove: the "0" section counts. The empty text says it.
- Move: the column badge to the right meta group. On the left it breaks the title column.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Sort | sm | SelectTrigger | ChevronDown | "Sort by due date" | toolbar left | none |
| Refresh | sm | secondary | none | "Refresh" | toolbar | none |
| Open in editor | icon-xs | ghost | Code2 (12) | icon only | row right | none |
| Clean up now | icon-xs | ghost | Trash2 (12) | icon only | row right | only on Done rows |
| Browse… | sm | secondary | none | "Browse…" | Folders row, left of input | none |
| Add workspace | default | default (accent) | none | "Add workspace" | below input, right | h-9, other page buttons are sm |

## Flow (route-flow)

Files: `modules/flow/components/FlowDiagram.tsx`, `modules/flow/components/FlowToolbar.tsx`, `modules/flow/components/FlowNarrow.tsx`, `components/FlowStage.tsx`
Captures: `route-flow.dark-1440.png`, `route-flow.light-1440.png`, `route-flow.dark-390.png`, `route-flow.light-390.png`

Verdict: good. The diagram is the page's one moment and the 390 fallback is a clean list; the colour is spread wider than the diagram needs.

### Signs
- Coloured side stripes: `FlowStage.tsx:193` gives every box a 3 px left border in its source or tray colour, including the five sources that are Off (`:196`, dimmed to 45%). Keep colour on the live edge and the lit node; Off nodes neutral.
- Coloured count chips, also at 0: tray chips "0" in red and amber (`FlowDiagram.tsx:119`, `route-flow.dark-1440.png`). A zero in alarm colour. Neutral chip at 0.
- Ten hues on one canvas: six source colours plus four tray colours. Only Slack is Enabled, so only one source path carries news.
- Toolbar floats away from the stage: `FlowToolbar.tsx:35` right-aligns the controls over a stage that is centred and narrower, so "Sync now" sits past the stage's right edge (x 1340 against x 1310).
- Speed choice as three separate bordered buttons: `FlowToolbar.tsx:20` styles each `ToggleGroupItem` as its own outlined box. One segmented control.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| 0.5x / 1x / 2x | h-8 | ToggleGroup + overrides | none | speed | toolbar right | three boxes, not one segment |
| Replay latest | h-8 | outline + overrides | none | "Replay latest" | toolbar right | `font-semibold` override |
| Sync now | h-8 | outline + overrides | none | "Sync now" | toolbar right | `font-semibold` override |

## Settings (route-settings)

Files: `modules/settings/components/SettingsFrame.tsx`, `modules/settings/components/SettingsSidebar.tsx`, `modules/settings/components/SettingsSectionSelect.tsx`, `components/SettingsPanelLayout.tsx`, `modules/settings/containers/SettingsContainer.tsx`, `modules/settings/containers/BoardContainer.tsx`, `modules/connections/components/ConnectionCard.tsx`, `modules/connections/components/RunSetupRow.tsx`
Captures: `route-settings.dark-1440.png`, `route-settings.light-1440.png`, `route-settings.dark-390.png`, `route-settings.light-390.png`, and the `route-settings-accounts` set

Verdict: dense. The page has three titles, a second copy of the sidebar's System links, and every connection card opens its full setup guide.

### Signs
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

### Remove, merge or move (only for dense and too dense)
- Remove: the PAGES group in the settings rail. It repeats the sidebar System group, so it decides nothing.
- Remove: the second h1 section header, or shrink it to an h2 inside the panel. The page already has a title and the rail marks the section.
- Move: setup guides behind their card disclosure, closed by default once any source is connected. Two open guides double the page height.
- Merge: Archive retention into one place (Archive page or Settings, Board).

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Section tab | h-auto p-2 | TabsTrigger | lucide (14) | section name | rail | medium weight |
| Page link | h-auto p-2 | ghost | lucide (16) | page name | rail, PAGES group | semibold, icon 16 |
| Run setup guide | sm | secondary | none | "Run setup guide" | above cards, right | floats alone |
| Card disclosure | full row | CollapsibleTrigger | ChevronDown (16) | source name | card header | none |
| Connect | sm | default (accent) | none | "Connect" | after key input | disabled accent reads as tint |

## Board settings (route-board-local-settings)

Files: `modules/boards/components/BoardSettingsHeader.tsx`, `modules/boards/components/BoardSettingsSection.tsx`, `modules/boards/components/BoardNameSection.tsx`, `modules/boards/components/BoardRepositoriesSection.tsx`, `modules/boards/components/BoardCreateRepositorySection.tsx`, `modules/boards/containers/BoardSettingsFormContainer.tsx`
Captures: `route-board-local-settings.dark-1440.png`, `route-board-local-settings.light-1440.png`, `route-board-local-settings.dark-390.png`

Verdict: dense. Each field is a card with its own title, description, label and Save, so a two-field form fills two screens.

### Signs
- Two h1s: page header "Board settings" and `BoardSettingsHeader.tsx:17` "Local". Make the board name the page title ("Board settings · Local" is already the title pattern elsewhere).
- Key floats far below the name: "Local" at y 95 and "LOCAL" at y 146 with nothing between (`route-board-local-settings.dark-1440.png`), although `BoardSettingsHeader.tsx:16` sets `gap-1`. Put the key beside the name as mono muted text.
- One accent Save per card: `BoardSettingsSection.tsx:51-59` renders a default (accent) Save in each card footer; Name and Repositories both show one (`route-board-local-settings.dark-1440.png`). One Save for the form, outline until dirty.
- Card title, card description and field label all name the field: "Name" / "The name the board list and the sidebar Boards section show." / "Board name" (`BoardNameSection.tsx:27`). Keep the label.
- Empty block inside a card: a bordered `Empty` with its own title and description (`BoardRepositoriesSection.tsx:47-56`) nested in the Repositories card. One line of muted text.
- Empty text points at the next card: "Add a repository, or create one in the board folder." repeats the "Create a repository here" card below it.
- Card title equals its button: "Create a repository here" is both the title and the button label (`BoardCreateRepositorySection.tsx:21`, `:33`). Drop the card; put the button beside "Add repository".
- 390: the card padding (24 px) plus page padding (16 px) leave a 308 px field (`route-board-local-settings.dark-390.png`).

### Remove, merge or move (only for dense and too dense)
- Merge: Name, Repositories and Linear team keys into one form with one Save. Separate Saves per field decide nothing the user cannot do with one.
- Remove: the card descriptions that restate the field label ("The name the board list and the sidebar Boards section show.").
- Merge: "Create a repository here" into the Repositories card as a second button.
- Remove: the bordered Empty block; one muted line replaces it.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Save (Name) | sm | default (accent) | none | "Save" | card footer | one accent per card |
| Add repository | sm | outline | none | "Add repository" | Repositories card | none |
| Save (Repositories) | sm | default (accent) | none | "Save" | card footer | second accent |
| Create a repository here | sm | secondary | none | "Create a repository here" | own card | label repeats card title |
| Browse / Remove (repo row) | sm | secondary / outline | none | "Browse" / "Remove" | repo row | not in capture (no repos) |

## Boards page (route-boards)

Files: `modules/boards/components/BoardsTable.tsx`, `modules/boards/components/BoardsList.tsx`, `modules/boards/components/BoardCountBadge.tsx`, `modules/boards/components/BoardLoopsBadge.tsx`, `modules/boards/components/ArchivedBoards.tsx`, `modules/boards/containers/BoardsHeaderContainer.tsx`
Captures: `route-boards.dark-1440.png`, `route-boards.light-1440.png`, `route-boards.dark-390.png`, `route-boards.light-390.png`

Verdict: good. A small table that matches the spec; the badges repeat their column heads and the 390 list loses them.

### Signs
- Badge repeats the column head: "5 open groups" under "Open groups", "9 need attention" under "Attention", "2 running" under "Running" (`BoardCountBadge.tsx:21`). In the table the number alone is enough; keep the words in the 390 list.
- Unlabelled zeros at 390: `BoardCountBadge.tsx:18` and `BoardLoopsBadge.tsx:19` render a bare "0", so the list shows "0" before the badges and a second "0" on its own line (`route-boards.dark-390.png`). With no column head the zeros mean nothing. Hide zeros in the list.
- Mixed cell styles in one row: bordered badges for counts, plain "0" for zeros, plain "0 repositories" text, mono key (`route-boards.dark-1440.png`). One quiet style, numbers right-aligned with `tabular-nums`.
- Empty disclosure: "Archived boards (0)" opens to nothing (`ArchivedBoards.tsx:18-19`). Hide the section at 0.
- Table in a card inside a 720 px column: the seven columns squeeze names and badges at 1440 while 700 px of the page stay empty. Fine for the spec, but the badges are what make it tight.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| New board | sm | default (accent) | none | "New board" | page header right | none |
| Board actions | icon-xs | ghost | Ellipsis (12) | icon only | row right | none |
| Archived boards | full row | Collapsible trigger | ChevronRight | "Archived boards (0)" | below table | shows at 0 |

## Dashboard (route-dashboard, route-board-local-dashboard, route-board-orc-dashboard)

Files: `modules/dashboard/views/DashboardView.tsx`, `modules/dashboard/components/DashboardSection.tsx`, `modules/dashboard/components/HeaderStrip.tsx`, `modules/dashboard/components/ProgressRowView.tsx`, `modules/dashboard/components/LeftStripSection.tsx`, `modules/dashboard/components/TicketTileView.tsx`, `modules/dashboard/components/AttentionQueueSection.tsx`, `components/GroupProgressBar.tsx`, `components/attention/ReplyField.tsx`, `styles/globals.css`
Captures: `route-dashboard.dark-1440.png`, `route-dashboard.light-1440.png`, `route-dashboard.dark-390.png`, `route-dashboard.light-390.png`, `route-board-local-dashboard.dark-1440.png`, `route-board-local-dashboard.light-1440.png`, `route-board-local-dashboard.dark-390.png`, `route-board-local-dashboard.light-390.png`, `route-board-orc-dashboard.dark-1440.png`, `route-board-orc-dashboard.light-1440.png`, `route-board-orc-dashboard.dark-390.png`

Verdict: too dense. Every section carries its own colour treatment (red hatch, amber tint, red wash, accent ring, glow, dashed outline, dot grid), so the one thing that needs the user does not stand out, and two sections list the same tickets.

### Signs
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

### Remove, merge or move (only for dense and too dense)
- Remove: the board-name eyebrow. The page header already names the board.
- Merge: "Left on this board" into the Tickets by column header as a count ("13 open"). The pills repeat the tiles below.
- Remove: the "0 of 3 loops running" badge on the Progress section. The status line says it.
- Remove: heading count chips that read 0.
- Remove: the "You are here" pill. The ring and "Phase n of m" already mark the current node.
- Move: the reply character count behind typing. It describes a limit most replies never reach.
- Remove: the red hatch, amber tint and red wash as fills (OPTION, spec change). The glyph and pill carry the state; three fills on one screen make nothing stand out.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Open command centre | sm | outline | none | "Open command centre" | title row right | none |
| "n need a call" | sm, `h-auto p-0` | link | dot (8) | "1 needs a call" | status line end | accent link next to a red dot |
| Group / Column filter | default | SelectTrigger | ChevronDown | "All groups" / "All columns" | Tickets section | none |
| Open board | sm | link | none | "Open board" | Tickets header right | none |
| Send reply | sm | outline | none | "Send reply" | attention item | none |
| Open terminal | sm, `h-auto p-0` | link | none | "Open terminal" | attention item | none |
| Decision option | sm | outline | none | option text | attention item | none |

## Orchestrator command centre (route-board-orc-orchestrator, route-orchestrator)

Files: `modules/orchestrator/components/CentreToolbar.tsx`, `modules/orchestrator/components/CentreControls.tsx`, `modules/orchestrator/containers/CentreControlsContainer.tsx`, `modules/orchestrator/components/CentreCanvas.tsx`, `modules/orchestrator/components/CentreNode.tsx`, `modules/orchestrator/components/BranchBand.tsx`, `modules/orchestrator/components/BranchTile.tsx`, `modules/orchestrator/components/Eyebrow.tsx`, `modules/orchestrator/components/CentrePane.tsx`, `modules/orchestrator/components/CentreStates.tsx`, `modules/orchestrator/domain/centre-page-state.ts`, `components/attention/ReplyField.tsx`
Captures: `route-board-orc-orchestrator.dark-1440.png`, `route-board-orc-orchestrator.light-1440.png`, `route-board-orc-orchestrator.dark-390.png`, `route-orchestrator.dark-1440.png`, `route-orchestrator.light-1440.png`, `route-orchestrator.dark-390.png`, `route-orchestrator.light-390.png`

Verdict: too dense. The header breaks, the Needs you band is a tinted column of full reply forms, and the empty board shows two empty states side by side.

### Signs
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

### Remove, merge or move (only for dense and too dense)
- Move: the supervisor reason out of the header into the Start tooltip (or one line under the header). It breaks the header row.
- Remove: the Needs you and Done band tints. The band heading and the tile badge say the same.
- Move: the reply textarea behind a "Reply" button per tile, opening in place. Four open forms make the band four screens tall.
- Remove: the per-tile character count line.
- Remove: the pane empty state when no orchestrator runs (close the pane). It repeats the canvas empty state.
- Remove: the "Terminal" label in the pane bar.

### Buttons (only if the surface has buttons)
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

## Setup and first-run screens (no capture)

Files: `modules/setup/components/SetupDialog.tsx`, `modules/setup/components/StepProgressBar.tsx`, `modules/setup/components/SetupMap.tsx`, `modules/setup/components/SetupStepBody.tsx`, `modules/setup/components/SetupFooter.tsx`, `modules/setup/components/PrerequisiteChecklist.tsx`
Captures: none. No `setup` or first-run capture exists in `captures/before/`; this section is from code only.

Verdict: good. A short dialog with one primary; the linear step has too many footer buttons and the checklist mixes two status marks.

### Signs
- Four footer buttons on the Linear step: "Skip for now", "Back", "Skip this connection", "Next" (`SetupFooter.tsx:35-65`). Two different "Skip" buttons. Keep "Skip for now" as a link and drop "Skip this connection", or rename it.
- Step shown twice: the text "Setup, step 2 of 5" and five progress segments (`StepProgressBar.tsx:11-23`). Keep one.
- Two status marks in one checklist: a disabled `Checkbox` for prerequisites (`PrerequisiteChecklist.tsx:80`) and a coloured dot for Node and Storage (`:33-38`). One mark.
- Spacer element: `<div className="h-1" />` (`PrerequisiteChecklist.tsx:123`) instead of a gap. Use the parent gap.
- Two near-identical section labels: "System prerequisites" (`:68`) and "System" (`:124`).
- Commands in bold mono: `font-mono text-sm font-semibold` (`PrerequisiteChecklist.tsx:28`). Regular weight.
- `Badge` used as a layout box: `SetupMap.tsx:37-47` renders each source as a `Badge` with `h-auto w-auto ... whitespace-normal` and a brand-coloured border when connected. Use a plain bordered row; the brand border is the only coloured edge in the dialog.
- Arbitrary sizes: `SetupDialog.tsx:43` `max-h-[calc(100vh-2rem)]` and `sm:max-w-[min(45rem,calc(100%-2rem))]`.

### Buttons (only if the surface has buttons)
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Skip for now | sm | outline | none | "Skip for now" | footer left | same look as Back |
| Back | sm | outline | none | "Back" | footer right | none |
| Skip this connection | sm | outline | none | "Skip this connection" | footer right | second skip |
| Next / Done | sm | default (accent) | none | "Next" / "Done" | footer right | none |
| Run install | sm | secondary | none | "Run install" | checklist row | none |

### Cross-cutting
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
