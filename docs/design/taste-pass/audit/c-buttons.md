# C. Buttons and controls

Paths below are under `src/web/` unless they start with `src/`. Signs follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
Census method: a script parsed every `<Button`, `<LoadingButton`, `<SessionRestartButton` and `<SessionContinueButton` opening tag in `src/web/**/*.tsx`, excluding `components/ui/`, tests and `gallery-main.tsx` (13 sites). Result: 289 call sites in 153 files (208 Button, 77 LoadingButton, 4 session wrappers).

## Button primitive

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

### Signs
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

### Remove, merge or move
- Merge: secondary, secondary-bordered, outline, surface into one secondary. They serve one decision, "this is not the main action".
- Remove: lg, icon-lg (0 uses), wrap (1 use), icon (1 use). No decision depends on them.
- Merge: icon-sm, icon-compact, icon into one 32 icon size; icon-md and icon-xs into one 28 (or keep 24 only for row tools, see target).
- Merge: CardConfirmDialog into ConfirmDialog.

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| Button default | 36 | default | 16 | n/a | n/a | the app default is 32 |
| LoadingButton | 32 | default | Spinner 14 | n/a | n/a | spinner 14, Button default icon 16, inline Spinner 16 |
| AlertDialogCancel | 36 | outline | none | Cancel | left | every caller overrides to secondary sm |
| SessionRestartButton | 32 | secondary | none | Restart | panel frame | other Restart buttons are outline with RotateCw 12 |

## Button census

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

### Signs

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

### Remove, merge or move
- Remove: "Open in Linear" on every Tickets row (`modules/tickets/components/TicketRow.tsx:113`, 15 identical buttons on `route-tickets`). It decides nothing per row; move it to row hover or the row menu, and keep it in the panel.
- Move: Errors detail secondary actions after the first two behind a "More" menu (`modules/errors/components/ErrorDetail.tsx:102-127`).
- Merge: Try again and Retry into one label.
- Remove: the spinner or the "…" label, not both, on the 20 LoadingButtons.
- Merge: Resume on the card and Resume in the panel stay, but only one is primary while the panel is open.

### Buttons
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

## Other controls: inputs and search

Files: `components/ui/input.tsx`, `components/ui/textarea.tsx`, `modules/board/components/SearchField.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `modules/tickets/components/TicketsToolbar.tsx`, `modules/vault/components/VaultSearch.tsx`, `modules/vault/components/VaultAddForm.tsx`
Captures: `route-inbox.dark-1440.png`, `route-tickets.dark-1440.png`, `route-vault.dark-1440.png`, `panel-APP-115.dark-1440.png`

Verdict: good. Inputs are quiet, but height, text size and the search pattern change per screen.

### Signs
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

## Other controls: selects and filter bars

Files: `components/ui/select.tsx`, `components/MultiSelect.tsx`, `modules/connections/components/FilterMultiSelect.tsx`, `modules/pull-requests/components/PrFilterBar.tsx`, `modules/inbox/components/InboxToolbar.tsx`, `components/GroupByToolbar.tsx`
Captures: `route-inbox.dark-1440.png`, `route-pull-requests.dark-1440.png`, `route-errors.dark-1440.png`, `route-today.dark-1440.png`

Verdict: dense. The Inbox toolbar holds eight controls and the PR filter bar wraps to two rows in a 480 column.

### Signs
- Two select heights: 36 default (`modules/dashboard/components/TicketsSection.tsx:81,94`, `modules/settings/components/SettingsSectionSelect.tsx:23`, `modules/orchestrator/components/SelectField.tsx:33`, `CrossSessionInboundSection.tsx:72`) and 32 sm (about 25 sites). One height.
- MultiSelect is a Button (outline sm) with a 12 chevron (`components/MultiSelect.tsx:61`, `FilterMultiSelect.tsx:64`, `SlackChannelPicker.tsx:111`) beside SelectTriggers with a 16 chevron and a muted placeholder. They read as two control kinds.
- `shadow-xs` and stock `dark:bg-input/30` on the trigger (select.tsx:52).
- Item check indicator box is 14 but holds a 16 check (select.tsx:131-135; same in dropdown-menu.tsx:100-102).
- Placeholder-as-value labels: "All sources", "All time", "No grouping", "All authors", "All repositories", "Group by repository" (`route-inbox`, `route-pull-requests`). Fine as values, but "Group by repository" puts the verb in the value while Tickets says "Group by status"; Inbox says "No grouping". One pattern.
- Count in a toggle label: "Dismissed (0)" (`InboxToolbar.tsx:134`). Counts are quiet meta, not parenthesised label text.
- "2 rows" and "15 rows" meta at the toolbar end (`route-inbox`, `route-tickets`) repeat the count already in the page header.
- A trigger that hides the current state: Linear "Move to... (now: X)" puts the value in the placeholder (`LinearSection.tsx:118`) and overrides placeholder colour back to foreground (`LinearSection.tsx:115`).

### Remove, merge or move
- Move: "Mark all read" (`InboxToolbar.tsx:151`) into the Inbox menu; it is a rare bulk action in the scan toolbar.
- Remove: the "N rows" meta on Inbox and Tickets toolbars; the page header count already decides it.
- Merge: "Dismissed (0)" with the source or time filters as a "Show dismissed" option; at 0 it decides nothing.
- Move: PR "Mine" and "Review requested" toggles and the author select into one "Show" select so the bar fits one row (`PrFilterBar.tsx:37-66`).

### Buttons
| Button | Size | Variant | Icon (size) | Label | Position | Inconsistency |
| - | - | - | - | - | - | - |
| MultiSelect trigger (MultiSelect:61) | 32 | outline | Chevron 12 | All sources | toolbar | SelectTrigger chevron is 16 |
| Mark all read (InboxToolbar:151) | 32 | secondary | none | Mark all read | toolbar end | bulk action in scan bar |
| Open Settings (ConnectSourceEmpty:30) | 36 | default | none | Open Settings | empty state centre | Inbox uses 32 |

## Other controls: toggles and segmented controls

Files: `components/ui/toggle.tsx`, `components/ui/toggle-group.tsx`, `modules/flow/components/FlowToolbar.tsx`, `modules/today/components/P0Card.tsx`, `modules/today/components/CountChips.tsx`, `modules/detail/components/SessionSwitcher.tsx`, `modules/board/components/StatusPillSwitcher.tsx`, `modules/board/components/SplitPaneHeader.tsx`, `modules/orchestrator/components/CentreToolbar.tsx`, `modules/settings/components/ThemeSection.tsx`, `modules/accounts/components/AccountSwitchDialog.tsx`
Captures: `route-flow.dark-1440.png`, `route-today.dark-1440.png`, `panel-APP-118.dark-1440.png`, `route-inbox.dark-1440.png`

Verdict: dense. Seven segmented controls, five looks.

### Signs
- Toggle base hover dims the label and sinks the fill (`hover:bg-muted hover:text-muted-foreground`, toggle.tsx:9). The hover goes darker and quieter. Use the card-hover step and keep the label colour.
- `box-shadow` in the toggle transition list (toggle.tsx:9) with no shadow change; `shadow-xs` on outline (toggle.tsx:15).
- Flow speed control overrides the on state to a pressed-card fill with a muted border (`FlowToolbar.tsx:20`), while every other toggle uses the accent tint. Same control, two selected looks on `route-flow` vs `route-today`.
- Flow uses `type="multiple"` and filters the change to act as single choice (`FlowToolbar.tsx:37-51`). Use type single.
- Theme picker is three separate Toggles in a role=group at 36 (`ThemeSection.tsx:27-36`), not a ToggleGroup type single at 32; it loses radio semantics.
- Joined vs spaced: SplitPaneHeader, CentreToolbar and P0Card use joined outline items; Flow uses spacing 1; StatusPillSwitcher uses gap with custom pills (`StatusPillSwitcher.tsx:33,52`). One segmented style.
- Height patches: SessionSwitcher forces `h-7` with its own border and card fill (`SessionSwitcher.tsx:33`); CountChips zeroes padding and height (`CountChips.tsx:34,39`); StatusPillSwitcher uses `-my-2 h-auto rounded-none hover:bg-transparent hover:text-inherit` (`StatusPillSwitcher.tsx:52`).
- AccountSwitchDialog uses ToggleGroupItem as a multi-line card with `h-auto whitespace-normal text-left` (`AccountSwitchDialog.tsx:91`). That is a radio card, not a toggle.
- ToggleGroup sets `style` for the gap (toggle-group.tsx:31-38). Allowed in `components/ui/`, noted only.

## Other controls: tabs, switch, checkbox, menus, kbd

Files: `components/ui/tabs.tsx`, `components/ui/switch.tsx`, `components/ui/checkbox.tsx`, `components/ui/dropdown-menu.tsx`, `components/ui/kbd.tsx`, `modules/settings/components/SettingsSidebar.tsx`, `modules/pull-requests/components/PrDetail.tsx`, `modules/orchestrator/components/SettingsSheet.tsx`
Captures: `route-settings.dark-1440.png`, `route-pull-requests.dark-1440.png`

Verdict: good. Primitives are stock shadcn with small off-grid values; the Settings nav mixes two row kinds.

### Signs
- Settings nav renders sections as TabsTriggers (`SettingsSidebar.tsx:64-69`, `p-2 h-auto`) and pages as ghost Buttons (`SettingsSidebar.tsx:83-87`, `font-semibold text-muted-foreground`). Row pitch differs (37 vs 35 on `route-settings`), weight differs. One row kind.
- "Accounts and usage" (tab) and "Accounts and Usage" (page) appear in the same nav (`route-settings`); the page link duplicates the left app sidebar entry.
- Tabs trigger height `h-[calc(100%-1px)]` and underline offset `bottom-[-5px]` (tabs.tsx:66,69) are off the 4px grid. Stock residue.
- TabsList default is h-9 with `p-1` and a muted fill (tabs.tsx:28); all three app uses override to `h-auto` and the line variant (`SettingsSidebar.tsx:64`, `PrDetail.tsx:144`, `SettingsSheet.tsx:71`). The default is unused.
- Switch height `h-[1.15rem]` (18.4px, switch.tsx:19) is off-grid; sm is used once (`modules/connections/components/ConnectionCard.tsx:52`) beside default switches on other cards.
- Checkbox `transition-shadow` with only a static `shadow-xs` (checkbox.tsx:14). Drop both.
- Menu and select items paint the accent tint on hover and focus (dropdown-menu.tsx:76, select.tsx:124). The contract lists the active palette row as an accent job, so this matches; option only: use the card-hover step for menus, accent for the selected item.
- Menu enter motion is stock zoom-in-95 plus slide-in-from-top-2 (dropdown-menu.tsx:43, select.tsx:78). Unslop: a fade and a few pixels of rise; zoom can go.
- Kbd is 20 tall, 11px sans, muted fill (kbd.tsx:8). Fine as a keycap; the contract makes machine values mono, so mono is an option.

## Proposed target vocabulary (suggestion only)

Files: `components/ui/button.tsx`, `components/ui/toggle.tsx`, `components/ui/input.tsx`, `components/ui/select.tsx`
Captures: all above

Verdict: dense. Today 8 variants and 11 sizes; the app needs 5 variants and 4 sizes.

### Target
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

### Mapping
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

### Cross-cutting
- The shadcn defaults (36 height, 16 icon, `shadow-xs`, `dark:bg-input/30`, `h-[1.15rem]`, `h-[calc(100%-1px)]`) were kept while the app moved to 32 and 12, so call sites carry the real system in className: 76 of 289 buttons and most toolbar inputs.
- "Secondary" has four looks (inset, inset plus hairline plus semibold, strong edge plus grey fill, card plus hairline). On one screen a reader cannot tell which buttons are peers.
- Same action, different face: Retry and Try again, Restart, Cancel, Back, Open in X, Delete and Remove each take two to five variant and size pairs.
- Icon size is picked per call site: 12, 14 and 16 appear inside the same button size, and the close X alone has three sizes.
- Working state is said twice (spinner plus "Saving…") on 20 buttons and once, differently, on 14 more; ASCII dots in four labels and two placeholders.
- Hover is cancelled on 13 icon buttons and inverted on the Toggle base, so the quietest controls give the least feedback.
- Primaries multiply on settings screens (one per section or card) and on the board (one per lost card), while the PR review row, where a decision lives, has none.
- Icon-only buttons are named for screen readers everywhere but for mouse users on only 11 of 47.
