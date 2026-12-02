# LOCAL-243 taste pass: changed visual baselines

Both platform folders must be updated: `tests/visual/__screenshots__/darwin` (local runs) and `tests/visual/__screenshots__/linux` (CI runs the Playwright container `mcr.microsoft.com/playwright:v1.63.0-noble` and compares with linux). The 99 linux images here are the actual renders of CI run 46882732589 on commit c40d4688, the same 99 names as the darwin set.

`npm run test:visual:update` on the final build (run three times as fixes landed, the last after the QA fixes): 125 tests passed, 99 baseline images changed in `tests/visual/__screenshots__/darwin/`. Every change is a look change from an accepted proposal; no baseline changed for a behaviour reason. The suffixes are the theme and width (`dark-1440`, `dark-390`, `light-1440`, `light-390`, `dark-768`, `light-768`).

## Changed baselines and why

| Baselines | Count | Reason (proposal ids) |
|-|-|-|
| `board-*`, `board-keyed-*`, `board-create-*` | 12 | Sentence case column headers, the count as plain text, the column underline only, no Linear state chip when it matches the column, no team and cycle on cards, the session lamp on live cards, secondary Resume, quiet sidebar (P-09, P-26, P-28, P-30, P-11 to P-13) |
| `card-panel-*` | 4 | Two row panel header with the More menu, one session row with the lamp, 16px inset, quiet reference sections, icon-only Start another session in the row, the plain start error cause (P-15 to P-21, P-27) |
| `sidebar-boards-*`, `collapsed-rail-calm`, `collapsed-rail-warning`, `collapsed-rail-critical`, `collapsed-rail-claude-limit`, `collapsed-rail-threshold-limit` | 9 | Sentence case section labels, muted source icons, one active row, the merged status block, the collapse control in the header, the 32px icon button (P-09, P-11, P-12, P-13, P-01) |
| `account-popover-*`, `account-popover-collapsed-*` | 4 | The usage counter as the quiet status row (20px tall) and the 32px collapsed counter (P-13, P-01) |
| `today-*` | 4 | No greeting, one ranked list with P0 marks, the date line, the joined range toggle (P-32, P-08) |
| `inbox-*` | 4 | One visible action per row, no bold unread title, "Dismissed" without the count, the Filters popover at 390, the leading search icon (P-33, P-34, P-07) |
| `pull-requests-list-*`, `pull-requests-detail-*` | 8 | Button and control sizes, the segmented filters, the quiet empty state (P-01, P-07, P-08, P-37) |
| `settings-*`, `settings-accounts-*` | 8 | The settings rail without the PAGES group, the section heading as an h2, one secondary Save for the two thresholds, secondary Connect per source card, 32px controls (P-38, P-40, P-02, P-07) |
| `board-settings-*` | 4 | One form with one Save, no restating descriptions, the muted empty line (P-39) |
| `boards-*` | 4 | Button and control sizes, sentence case labels (P-01, P-09) |
| `dashboard-*` | 4 | No eyebrow, no zero chips, no "You are here" pill, no fills on tiles, sentence case section labels (P-43, P-44, P-09) |
| `command-centre-*`, `centre-group-collapsed-*`, `centre-group-expanded-*`, `centre-settings-*`, `centre-start-failed-*`, `centre-tree-*` | 22 | Header line with the reason under it, untinted bands, the Reply button per tile, the session lamp, sentence case band headings, the pane closed when the terminal is not ready, the Retry label (P-41, P-42, P-09, P-05) |
| `setup-wizard-*`, `start-no-repository-*` | 8 | Button vocabulary and 32px controls, steady working labels, the Retry label (P-01, P-04, P-05, P-07) |
| `gallery-*` | 4 | The primitive gallery shows the new variants and sizes and the session lamp (P-01, P-08) |

## Changed assertions

- `tests/visual/account-popover.spec.ts`: the collapsed usage counter is 32px square (the `icon-md` size of P-01, was 36px), and the expanded counter is 20px tall (the quiet status row of P-13, was 28px).
- `tests/visual/visual.spec.ts`: the "Accounts and usage" heading inside Settings is level 2 (P-40 turns the second h1 into the section heading).

## Fix round refresh (after Yash's review)

The update after commits b31ff645 and be121da7 passed 125 of 125 and rewrote 42 of the 99 images above. The total against origin/main stays 99. Reasons:

- `board-*`, `board-keyed-*`, `sidebar-boards-*`, `start-no-repository-*`, `account-popover-*`: group card headers at the ticket card height, the every-card source tile rule, "Session lost, 2 sessions" on lost cards (the board shows behind the dialog and popover shots).
- `card-panel-*`: Resume back as the one primary, Clean up now secondary, one More item as a button, Start in a todo panel, Run Claude disabled while Claude works, the lamp showing a lost session, the section snap and hairline.
- `dashboard-*`: the status line without "0 of n loops running".
- `settings-accounts-*`: card titles below the section h2.
- `command-centre-light-1440`, `centre-group-*-light-1440`, `centre-start-failed-light-1440`: the band column capped at 672px.
- `gallery-*`, `setup-wizard-*-390`: components the gallery and the wizard render (card and panel parts, the pill count).
- `card-panel-*` again after commit a5903575: one start action on a start error, grouped session row buttons, no snap in the capped reference column (125 of 125 passed).
