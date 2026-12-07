# Remove board orchestration: removal map (LOCAL-256)

Status: Phase 1. This document is a map. Phase 1 changes no code. Date: 2026-12-07. Base: `main` at `6f41e09f` (v4.10.0).

Scope from the ticket: remove the board orchestrator sessions, the Board Orchestrator playbook, the Command centre, the Orchestrated dashboard, the orchestrator HTTP tool routes and MCP tools, and the server code, events, settings and config keys that only the orchestrator uses. Keep multiple boards, cards, the start dialog, sessions, worktrees, the other playbooks, Done session stop, pull request reviews, accounts, vault, inbox and sources. The folder `src/server/services/orchestration/` is a layer name and stays.

How to read this document:

1. Section 1 lists the decisions for Yash. Open points A to C come from the ticket. Points D to H came up during the mapping.
2. Sections 2 to 5 give the summary: data migration, upgrade behaviour, test and visual baseline impact, and the Phase 2 work order.
3. Sections 6 to 11 are the file maps, one per area. Section 12 is the coverage check. Each row gives the path, the action, the reason and the evidence (`file:line`). Line numbers are from `6f41e09f`.
4. Sections 6 to 11 are the area maps as the mapping agents wrote them, before the decisions. Most rows that depend on a decision do not name the option. Section 1.2 lists, per decision, the rows that change with the answer. When a map row and sections 1 to 3 disagree, sections 1 to 3 govern.
5. The area maps refer to each other by name: "routes map" is section 6, "services map" is section 7, "store map" or "shared map" is section 8, "web map" is section 9, "tests map" is section 10. The tests map ids X1 to X7 match these decisions: X1 is correction 2, X2 is A, X3 is E, X4 is D, X5 is B, X6 is data migration rule 7, X7 is G.

## 1. Decisions for Yash

| Id | Question | Options | Recommendation |
|-|-|-|-|
| A | Ship flow (`ship-flow.ts`, `start_ship`, `get_ship_state`, `ship_failure`). The only entry is the orchestrator token router. Boot resume (`resumeShipFlows`) resumes only flows that an orchestrator started. No web view shows a ship flow. | A1: remove it. Shipping is `/ship` in the card terminal. Nothing is added. A2: keep it behind a new card action. Add a user caller identity, a send helper in place of the orchestrator `sendInput`, a ship rights setting outside the orchestrator Policy form, a route, a dialog, a status view and a failure UI. About 400 to 700 new lines plus 5 reworked e2e scenarios. | A1. Details in section 11, part A. |
| B | Decision items. Five of six kinds (`roadmap_approval`, `ruling`, `ticket_proposal`, `plan`, `ship_failure`) are orchestrator only. The kind `other` has one more creator: the account chain (login needed, all accounts at the limit). After the removal no web surface shows a decision. | B1: keep the store for the account items only. Give them a new UI home (Inbox or Accounts page) and a badge. B2: remove the store, the route, the service and the web card. The Accounts page already shows the same facts and the Re-login action. Add an attention badge on the Accounts nav entry, and optionally a Pushover push. | B2. Details in section 11, part B. |
| C | Group cards and blocked-by. | C1: keep both. Remove only the orchestrator edges: `dependsOn`, `startQueued`, `setGroupQueue`, `startHeldGroups`, `createdByOrchestrator`, `ownerOrchestrator`, the orchestrator start gate and the `group_state` events. Move `resolveRepos` out of `orchestrator-groups.ts`. C2: remove groups and blocked-by. This removes user features that the ticket keeps. | C1. No part of the user group path or the blocked-by path needs the orchestrator. Details in section 11, part C. |
| D | Board policy editor. The only policy form is in the Command centre settings sheet (`src/web/modules/orchestrator/containers/PolicyContainer.tsx`). Board policy is on the keep list. | D1: move the form to the board settings page (`src/web/routes/boards.$key.settings.tsx`), with the surviving fields only. D2: remove the form. The policy keeps its stored values and defaults, with no UI to change them. | D1. Fields that stay: `concurrencyCap`, `loopModel`, `handoffPercent`, `handoffHardPercent`, `usageLimit`, `budgetPerGroup`, `budgetWarnPercent`, `supervisor`, `groupPlaybook`, `crossSessionInbound`, `memoryFloorMb`, `swapCeilingMb`. Fields that go: `orchestratorModel`, `wakeMinutes`, `roadmapApproval`, and `shipRights` if A1. |
| E | Event log (`orchestration_events` table, `GET /api/boards/:key/orchestration/events`, SSE frame `orchestration`). The supervisor, loop report, floor release and session release write six kinds. After the removal no product code reads them. Nine surviving e2e scenarios and `src/server/test-support/supervised-session.ts` read them as test evidence. | E1: keep the table, the six non-orchestrator kinds and the read route as a diagnostic log. Remove the kinds `tool_call`, `decision_raised`, `decision_answered`, `intake_submitted`, `group_state`, and the SSE frame. E2: delete the whole log. Rewrite the nine scenarios and the helper to assert on card state. | E1 in this ticket. E2 can be a follow-up ticket. E1 keeps the e2e evidence and makes the ticket smaller. |
| F | Reply and resume UI. `POST /api/sessions/:cardId/input` and `/resume-loop` (`src/server/routes/session-input.route.ts`) have web callers only in the dashboard and the Command centre. The "needs you" count in the sidebar and the bottom bar comes from the same pages. | F1: remove the route, `userSendInput`, `userResumeLoop`, and the "needs you" count. The user answers a loop in the card terminal. F2: move a reply box and a resume button into the card detail panel, and keep the route. | F1. The card terminal is already the direct way to answer a session. |
| G | Release playbook. Its `when` line and step text expect a card from `release_prep` and a message from the orchestrator (`src/server/services/infra/playbooks.ts:326-345`). `release_prep` is an orchestrator tool. | G1: remove the Release seed with `release-prep.ts` and `release-version.ts`. G2: keep the Release seed and rewrite its text for a card that the user starts. Delete `release-prep.ts` and `release-version.ts`. Add the old seed hash to `RETIRED_SEED_HASHES` so installed copies update. | G2. Playbooks other than Board Orchestrator are on the keep list. The text change is small. |
| H | Upgrade: an orchestrator tmux session that runs from an older version. The ticket requires "not relaunched". | H1: at boot, kill the tmux session of each card with `source === "orchestrator"`, then remove those cards. H2: leave the tmux session alone. Keep a filter so that boot resume and the pane supervisor skip these cards and the board hides them. Remove the filter in a later release. H3: remove the cards, but do not kill the tmux session. | H1. H2 and H3 leave an unowned claude process on an 8 GB machine. H2 also keeps the hidden-card guard in 23 files. Details in section 3. |

Capability changes that the user sees after the removal, for any answer:

1. The user cannot start a single ticket as a loop card. Today only the orchestrator and the blocked start set `card.launch`. After the removal, loop cards are user groups (`POST /api/cards/group`) and cards that the blocked start launched. Pause, memory pause, session release, engine close and boot resume of loops apply to those cards only (correction 2).
2. Old links to `/orchestrator`, `/dashboard`, `/boards/<key>/orchestrator` and `/boards/<key>/dashboard` open the board (section 9, "Old URL behaviour").
3. The phone bottom bar has 4 slots: Today, Inbox, New ticket, Board.
4. If F1: the user answers a waiting loop only in the card terminal. If B2: account notices show only on the Accounts page and its badge.

### 1.1 Corrections to the area maps

The six area maps (sections 6 to 11) were made in parallel. These checks were made after the maps and change some rows:

1. `startQueued`, `dependsOn` and `setGroupQueue` are orchestrator only. The only writers are `src/server/services/orchestration/orchestrator-groups.ts:199`, `:239`, `:255`, and `src/server/services/orchestration/group-launch.ts:179` when `wasQueued` is true, which only the orchestrator paths set. Section 8 lists them under KEEP: that row is wrong. Remove them (C1).
2. `card.launch` is set only by `orchestrator-cards.ts:111`, `orchestrator-groups.ts:191`, `orchestrator-tickets.ts:76`, `release-prep.ts:118` and `blocked-start.ts:112`. A card counts as a loop card when `source === "group"` or `launch` is set (`src/shared/running-group.ts:28-29`). A single ticket that the user starts from the start dialog is not a loop card today, and this does not change. After the removal, loop cards are user groups and cards that the blocked start launched. Pause, memory pause, session release, engine close and boot resume of loops apply to those cards only. This is not a regression for user paths, but the e2e rewrites in section 10 must start user groups where a scenario needs a loop card.
3. The policy form in section 9 (row W1 there) drops Handoff percent, Hard handoff percent, Budget per group, Budget warning and the Supervisor switch. That is wrong: the loop handoff, the group budget stop and the supervisor read these fields for user groups (section 7, "Still alive"). Use the field list in decision D.
4. `PUT /api/boards/:key/policy` uses `z.strictObject` (`src/server/routes/board-policy.route.ts:31`). The web form builds the body from named fields (`src/web/modules/orchestrator/domain/policy-form.ts:153-171`), so stored retired keys do not return through the form. The narrowing of `mergedPolicy` in section 2 is recommended (retired keys stop reaching the API), not required for the save to work.
5. Sections 6 and 7 keep `decisions.route.ts`, `decision-items.ts` and `account-decisions.ts`. Sections 8, 9 and 11 delete them. Both are correct for one option: keep if B1, delete if B2.
6. Section 8 recommends deleting the event log. Section 7 keeps it. Follow decision E.
7. The orchestration summary (`GET /api/boards/:key/orchestration`, `src/server/services/orchestration/orchestration-summary.ts`) stays. The card detail cost line for a user group reads it. Remove only the owner override branch. Section 9 row W2 then resolves to "keep the cost line".
8. Tables. Section 8 adds `dropOrchestratorTables`, and its migration test asserts that the three tables are gone. Section 6, risk 6, asks for the drop of the token table. Section 2, rule 3, governs: do not drop the tables in this release. The test asserts that the store does not read them. No old token can authenticate, because the routes that resolve a token are deleted.
9. Release. Section 7 deletes `release-prep.ts` and `release-version.ts` "if A goes". Decision G deletes both files with either answer, because `release_prep` is an orchestrator tool.

### 1.2 Rows that change with each decision

| Decision | Rows that change with the answer |
|-|-|
| A | Section 6, table "SHIP FLOW". Section 7, table "SHIP FLOW". Section 8: `Card.shipFlow`, `ShipFlow`, `ShipBranch`, `ShipBranchState`, `setShipFlow`, `SHIP_*` and `isShipBranchName` in `src/shared/orchestrator-limits.ts`. Section 6: `BoardPolicy.shipRights` in the `board-policy.route.ts` row. Section 10: scenarios 109, 136, 153, 171, 95-no-loop-ship (tests map id X2). If A1, also delete the `shipFlow` guards in `unwind.ts`, `floor-release.ts` and `session-release.ts` (section 11, part A1). |
| B | Keep if B1, delete if B2: `src/server/routes/decisions.route.ts` and `src/server/routes/decisions-route.test.ts` (and its `TIMING_FILES` entry), `src/server/services/orchestration/decision-items.ts`, `src/server/services/orchestration/account-decisions.ts`, the decision store methods (section 8, "Store methods"), `DecisionItem` and `DECISION_KINDS` in `src/shared/types.ts`, `src/shared/decision-view.ts` (except `refusalText`, which moves with D1), the decision rows in `src/shared/attention-queue.ts`, `src/web/components/attention/DecisionCard.tsx`, and the decision functions in `src/web/queries/attention-actions-api.ts` and `src/web/queries/attention-actions-queries.ts`. Scenario LOCAL-159 account login decision (tests map id X5). Sections 8 and 9 show these as plain deletes (B2). Sections 6 and 7 show them as kept (B1). |
| C | Section 7: `startHeldGroups` in `supervisor-pass.ts`, `recordStartFailure` in `group-launch.ts`, the move of `resolveRepos`. Section 8: `Card.startQueued`, `Card.dependsOn`, `setGroupQueue` (correction 1). |
| D | Section 9, row W1 (the move set) with the field list of decision D. Section 6, row `board-policy.route.ts`. Section 8, row `src/shared/board-key.ts`. Section 10, the policy bodies of the e2e scenarios (tests map id X4). |
| E | E1 keeps: `appendOrchestrationEvent`, `listOrchestrationEvents`, `listLatestOrchestrationEvents`, `GET /boards/:key/orchestration/events` in `src/server/routes/boards.route.ts` and `orchestrationEventsQuerySchema`, the `orchestration_events` table, `tests/e2e/harness/sandbox.ts` `orchestrationEvents`, `tests/e2e/harness/board-reads.ts` `writeRunLog`. E1 removes the kinds `tool_call`, `decision_raised`, `decision_answered`, `intake_submitted`, `group_state`, the SSE frame `orchestration` in `src/server/routes/sse.route.ts` and the web listener in `src/web/queries/board-snapshot-queries.ts`. Section 8, "Event kinds", describes E2. Section 7, risk 5, describes E1 (tests map id X3). |
| F | Delete if F1, keep if F2: `src/server/routes/session-input.route.ts` and its test, `userSendInput` and `userResumeLoop` (and their helpers) in `orchestrator-sessions.ts`, `SESSION_INPUT_MAX`, `src/web/components/attention/ReplyField.tsx`, the input and resume-loop functions in `src/web/queries/attention-actions-api.ts`. Section 9, row W4 (the "needs you" count). |
| G | G1 deletes `RELEASE_PLAYBOOK` and its `SEED_PLAYBOOKS` row in `src/server/services/infra/playbooks.ts`. G2 rewrites its text and adds a `release` entry with the current hash to `RETIRED_SEED_HASHES`. Both delete `release-prep.ts`, `release-version.ts`, their tests and `RELEASE_*` in `src/shared/orchestrator-limits.ts` (tests map id X7). |
| H | Section 3 and section 8, "Upgrade behaviour". H1 deletes `src/shared/hidden-card.ts` and the 23 guards. H2 keeps them. |

## 2. Data migration

Board state is the SQLite database `~/.dispatch/board.db` (`openBoardDb`, `src/server/store/board-db.ts:863`). The ticket's "board state file" means this database. Load does no schema validation: every read is a cast. The only load-time throw is `assertSchemaOpenable` (`src/server/store/board-db.ts:600`), which refuses a schema version above `STORE_SCHEMA_VERSION = 3`.

Rules:

1. Do not increase `STORE_SCHEMA_VERSION`. An increase makes every older build refuse the database.
2. `boards.orchestrators` column: ignore it. Delete `addOrchestratorsColumn` and stop naming the column in `upsertBoard` and `readBoards`. The column is `NOT NULL DEFAULT '[]'`, so inserts stay valid.
3. Tables `orchestrator_tokens`, `decision_items` (if B2) and `orchestration_events` (if E2): stop creating and reading them. Recommendation: do not drop them in this release. An unread table costs nothing, and an older build after a rollback finds its rows. The token table is safe to leave: no route reads a token after the removal.
4. Policy JSON: narrow `mergedPolicy` (`src/server/store/board-db.ts:265`) to the keys of `defaultBoardPolicy`. Use `key in stored`, not `??`, because `loopModel` and `budgetPerGroup` hold `null` on purpose. Retired keys then stop reaching the API and go away at the next board write.
5. Card fields: in `hydrateFromParsed` (`src/server/store/board.store.ts:1194`), delete `createdByOrchestrator`, `ownerOrchestrator`, `startQueued`, `dependsOn`, and `shipFlow` if A1, the same way as the legacy `mode` field.
6. Orchestrator session cards (`source === "orchestrator"`): at boot, kill their tmux session, then remove them (section 3). Do not strip them in `hydrateFromParsed`: that leaves the tmux session running with nothing to find it.
7. Installed playbook file `~/.dispatch/playbooks/board-orchestrator.md`: when the code drops the seed, the file stays on disk and shows as a user playbook. Delete it once at boot when its content hash matches a seeded version (the current seed or a hash in `RETIRED_SEED_HASHES`). Leave it when the user edited it. This needs new code: the current seed logic (`src/server/services/infra/playbooks.ts:406`) only rewrites a file whose hash is retired, and never deletes one. Also remove the slug from the seed state file `.seeded.json`.

Test (unit, Phase 2): build a version 3 `board.db` in an isolated data folder with the old shape: two orchestrator records in `boards.orchestrators`, `orchestratorModel` and `wakeMinutes` in the policy, one row in each of the three tables, one `source: "orchestrator"` card, and one ticket card with `createdByOrchestrator` and `ownerOrchestrator`. Assert that `store.load()` does not throw, the schema version stays 3, the API board has no `orchestrators` key and no retired policy key, the ticket card has no orchestrator field, and an older-build upsert still succeeds. Details in section 8, "Data migration". The Phase 2 boot check uses a copy of this database, never `~/.dispatch`.

## 3. Upgrade behaviour

An orchestrator tmux session has the same `dsp-<identifier>` name as any card (`src/server/services/orchestration/start-session.ts:171`, `:192`). After the removal the only reliable marker is the persisted card field `source === "orchestrator"`.

If the card stays in the store after the hidden-card guard goes, boot treats it as a normal card: `reconcileSessions` registers its hook token again, the pane supervisor types continue lines into it, and `resumeLostAtBoot` relaunches it as a plain claude session when it is lost (section 8, "Upgrade behaviour"). That breaks the ticket rule "not relaunched".

Recommended step (H1): a one-time boot step beside `stopDoneCardsOnUpgrade` in `src/server/services/orchestration/done-stop.ts`. Call it in `src/server/bootstrap/index.ts` after `store.load()` (`:398`) and before `reconcileSessions()` (`:416`).

1. For each card with `source === "orchestrator"`, kill each session with `killSessionProcesses()` (`src/server/services/orchestration/cleanup.ts:29`). Log one line per session in the `[done-stop]` style.
2. Remove those cards through one new store method. A failed kill logs and still removes the card.
3. The step needs no flag. When no such card is left, it does nothing.

Rollback cost: an older build finds orchestrator records in `boards.orchestrators` whose `cardId` no longer exists. This path was not tested in Phase 1. Expect the user to remove and add the orchestrator again on the older build.

Test (real tmux, Phase 2): start a tmux session `dsp-SBX-1`, store a `source: "orchestrator"` card for it on a board with `supervisor: "on"`, and store one normal lost loop card. Run the step, `reconcileSessions()` and `resumeLostAtBoot()`. Assert that `dsp-SBX-1` is gone, the orchestrator card is gone, the normal card resumed, and a second run changes nothing. Add the file to `TIMING_FILES`.

Other state that is in flight at the upgrade:

1. A ship flow that runs (if A1): boot no longer calls `resumeShipFlows`, so the flow stops where it is. The branch and any open pull request stay. The user finishes with `/ship` in the card terminal. Rule 5 of section 2 drops `shipFlow` from the card.
2. A group with `startQueued` (C1): it does not start by itself any more. The user starts it from the board. Rule 5 of section 2 drops the field.
3. Open decision items (if B2): the store stops reading them. The account chain still shows the same state on the Accounts page.

Other leftovers on disk: `<DISPATCH_DATA_DIR>/orchestrators/*.mcp.json`, `*.activate.sh`, and `~/.dispatch/hook-settings-<value>-orchestrator.json`. Keep the uninstall entry (`src/server/services/orchestration/uninstall.ts:132`) so that uninstall still removes them. The boot step can also delete them.

## 4. Test and visual baseline impact

Unit and route tests: delete the test file of each deleted source file (sections 6 to 8). Edit the tests that mix kept and removed behaviour. Each section names them. `scripts/run-tests.mjs` fails on a `TIMING_FILES` entry for a missing file, so remove the entries for deleted tests (section 10, part 3).

E2e scenarios (`tests/e2e/`, 27 files, section 10):

- Delete 12: LOCAL-93-orchestrated, 95-no-loop-ship, 95-wake, 103, 104, 109, 136, 150, 151, 153, 171, 172.
- Rewrite 6 on user start routes and user groups: 110 (memory pause), 152 (account limit move), 159 account login decision, 159 managed default, 180 (pause and resume), 201 (session release). The 159 login scenario changes more if B2.
- Edit 6: 93-parity, 99, 163, 166, 170, 197 (policy body fields, event reads).
- Keep 3: 93-upgrade, 168, 209.

Visual baselines (`tests/visual/__screenshots__/{darwin,linux}/`, 115 names per platform):

- Delete 26 per platform, 52 in total: `command-centre`, `dashboard`, `centre-group-collapsed`, `centre-group-expanded`, `centre-settings`, `centre-start-failed`, `centre-tree`. Playwright does not remove an orphan baseline: use `git rm`.
- Change about 68 per platform (prediction). At 1440 the sidebar loses the orchestrator sub row and the rail icon. At 390 the bottom bar goes from 5 slots to 4.
- Unchanged about 16 per platform. Uncertain 5 per platform (`collapsed-rail-*`).
- If D1, `board-settings-*` changes again because the policy form moves there.
- Specs to edit: `tests/visual/visual.spec.ts`, `tests/visual/routes.spec.ts` (17 page routes become 15), `tests/visual/bottom-bar.spec.ts` (needs a new long scroll page in place of the dashboard), `tests/visual/seed.mjs`.

Linux baselines come from the failed CI run: update darwin with `env -u NODE_ENV npm run test:visual:update` after `npm run build`, push, let the `visual` job in `.github/workflows/ci.yml` fail, download the `playwright-report` artifact with `gh run download <run-id> -n playwright-report`, copy each `<name>-actual.png` to `tests/visual/__screenshots__/linux/<name>.png`, and commit "test(visual): update linux baselines from CI run <id> (LOCAL-256)". Section 10, part 2d has the full steps. The push goes through `/ship` with the delegate.

## 5. Phase 2 work order (after the answer)

Independent areas for parallel subagents. Two subagents never edit the same file.

1. Store and shared: section 8, sections 2 and 3, and the boot step.
2. Server services, routes and bootstrap: sections 6 and 7.
3. Web: section 9, including the policy form move (D).
4. Tests, scripts and docs: section 10. This area starts after areas 1 to 3, because it follows their deletes.

Done checks:

1. `npm run check` with `NODE_ENV` unset, `npm run lint`, `npm run typecheck` and `npm run lint:typed` pass.
2. No file imports a deleted module.
3. `npm run build:web` regenerates `src/web/routeTree.gen.ts`.
4. The app boots with a copy of an old `board.db` that has orchestrator records.
5. A Chrome check of the sidebar, board, card detail and Settings.

## 6. Server routes and bootstrap (`src/server/routes/`, `src/server/bootstrap/`)

Scope: every file in the two folders that `grep -rli orchestrat` lists, plus the named files. Most hits are only the layer folder name `services/orchestration/` or the shared file names `src/shared/orchestrator-limits.ts` and `src/shared/orchestrator-models.ts`. Those files are in KEEP-BUT-MENTIONS or are clean (see the last table).

Key facts that drive the buckets:

- All 37 MCP tools in `src/server/bootstrap/mcp-tools.ts` go to `/api/orchestrator` (`src/server/bootstrap/mcp-server.ts:19`). Only an orchestrator session gets the MCP config (`src/server/services/domain/orchestrator-launch.ts:73`, `:96`, `:105`, built from `src/server/services/orchestration/orchestrator-session.ts:120`). A normal card session uses the hook token routes (`src/server/routes/hooks.route.ts`, `src/server/routes/loops.route.ts`), not MCP. Result: no MCP tool is used by a normal worker session. Every tool is orchestrator-only.
- The Dashboard page (`src/web/modules/dashboard/`) shows only when the board has a main orchestrator (`src/web/modules/shell/components/AppSidebar.tsx:167`, `src/web/modules/shell/domain/commands.ts:106`). It is the "Orchestrated dashboard".
- Orchestrator token: the header is `x-orchestrator-token` (`src/shared/orchestrator-limits.ts:11`).
  - Sender: only the stdio MCP server (`src/server/bootstrap/mcp-server.ts:54`). It reads the token from `DISPATCH_ORCHESTRATOR_TOKEN` (`src/server/bootstrap/cli.ts:388`). The launch puts that variable into the orchestrator session env (`src/server/services/domain/orchestrator-launch.ts:105`). The token is minted in `src/server/services/orchestration/steps.ts:697`.
  - Checked by: `authenticate()` on every `/api/orchestrator/*` route (`src/server/routes/orchestrator.route.ts:151-166`); `refuseOrchestratorTokenOnUserRoute` on every non-GET user route (`src/server/routes/index.ts:52`, defined at `src/server/routes/orchestrator.route.ts:204-214`); and `refuseOrchestratorToken` on the card assign route (`src/server/routes/orchestrators.route.ts:105`).
  - HTTP mint and revoke: `src/server/routes/boards.route.ts:106-116`. No web caller (a grep of `src/web` for `orchestrators/.*token` returns nothing). Only tests and `tests/e2e` call it.

### DELETE (whole file)

| path | action detail | reason | evidence |
| :- | :- | :- | :- |
| `src/server/routes/orchestrator.route.ts` | delete. Holds `orchestratorRouter`, `authenticate`, `tool()`, `recordToolCall`, `refuseOrchestratorTokenOnUserRoute`, `refuseOrchestratorToken`. Ship lines 308-315 move to SHIP FLOW | the MCP tool HTTP surface, token gated | mounted at `src/server/routes/index.ts:53` |
| `src/server/routes/orchestrator.handlers.ts` | delete. Ship lines 67 and 528-548 move to SHIP FLOW | handlers for the orchestrator routes only | only importer `src/server/routes/orchestrator.route.ts:58` |
| `src/server/routes/orchestrator-schemas.ts` | delete after you move `sessionCardParamsSchema` (see EDIT `src/server/routes/session-input.route.ts`). Ship lines 415-447 (`shipBodySchema`) move to SHIP FLOW | tool input schemas | outside importers: `src/server/routes/session-input.route.ts:11` (`sessionCardParamsSchema`), `src/server/routes/boards.route.ts:28` (`orchestratorIdSchema`, its token routes go), `src/server/routes/orchestrators.route.ts:21` (deleted), `src/server/bootstrap/mcp-contract.test.ts:12` (deleted) |
| `src/server/routes/orchestrators.route.ts` | delete | orchestrator records CRUD, start, stop, resume, card assign for the command centre | mounted at `src/server/routes/index.ts:57`; imports `src/server/services/orchestration/orchestrator-session.ts` at line 3-12 |
| `src/server/routes/orchestrators-schemas.ts` | delete | schemas for `src/server/routes/orchestrators.route.ts` only | only importer `src/server/routes/orchestrators.route.ts:20` |
| `src/server/routes/intake.route.ts` | delete | goal intake goes to the main orchestrator; 409 `no-main-orchestrator` without one | `src/server/services/orchestration/intake.ts:18-19`; mounted `src/server/routes/index.ts:58`; no `src/web` caller of `/intake` |
| `src/server/routes/intake-route.test.ts` | delete | tests the deleted intake route | imports `intakeRouter` |
| `src/server/routes/hidden-card-route.test.ts` | delete | only test: hidden orchestrator card stays out of list routes, uses a minted token | `src/server/routes/hidden-card-route.test.ts:61`, `:73`, `:85` |
| `src/server/routes/cards-orchestrator-card-route.test.ts` | delete | asserts 409 `orchestrator-card` for a hidden card on `/run-claude` and `/start`; the guard lives in services | `src/server/routes/cards-orchestrator-card-route.test.ts:32`, `:73-76` |
| `src/server/routes/orchestrator-boards-route.test.ts` | delete | tests `create_board` tool route | `/orchestrator/boards` |
| `src/server/routes/orchestrator-card-progress-route.test.ts` | delete | tests `get_card_progress` | `/orchestrator/cards/:id/progress` |
| `src/server/routes/orchestrator-cards-route.test.ts` | delete | tests `start_card`, `list_cards`, `get_card` | `/orchestrator/cards` |
| `src/server/routes/orchestrator-groups-route.test.ts` | delete | tests `create_group`, `start_group`, `create_base_branch` | `/orchestrator/groups` |
| `src/server/routes/orchestrator-owner-route.test.ts` | delete | tests owner scope and `assign_card` | `/orchestrator/cards/:cardId/assign` |
| `src/server/routes/orchestrator-pause-route.test.ts` | delete | tests `pause_card`, `resume_card` tools | `/orchestrator/sessions/:cardId/pause` |
| `src/server/routes/orchestrator-read-route.test.ts` | delete | tests read tools | `/orchestrator/*` GET routes |
| `src/server/routes/orchestrator-release-route.test.ts` | delete | tests `release_prep` tool (only caller of `prepareRelease`, see risks) | `src/server/routes/orchestrator.handlers.ts:293` |
| `src/server/routes/orchestrator-resume-lost-route.test.ts` | delete | tests `resume_session` tool | `/orchestrator/sessions/:cardId/resume-lost` |
| `src/server/routes/orchestrator-route-auth.test.ts` | delete | tests token auth and user route refusal | `src/server/routes/orchestrator.route.ts:151`, `:204` |
| `src/server/routes/orchestrator-route-table.test.ts` | delete | tests the route table against tool names | `orchestratorRouter` |
| `src/server/routes/orchestrator-schemas.test.ts` | delete | tests the deleted schemas | `./orchestrator-schemas.js` |
| `src/server/routes/orchestrator-sessions-route.test.ts` | delete | tests `send_input`, `request_handoff`, `resume_loop`, `stop_session`, `approve_roadmap` tools. In `TIMING_FILES` | `scripts/run-tests.mjs:19` |
| `src/server/routes/orchestrator-state-route.test.ts` | delete | tests `read_state`, `write_state` | `/orchestrator/state` |
| `src/server/routes/orchestrator-tickets-route.test.ts` | delete | tests ticket tools | `/orchestrator/tickets` |
| `src/server/routes/orchestrator-user-route-guard.test.ts` | delete | tests `refuseOrchestratorTokenOnUserRoute` | `src/server/routes/index.ts:52` |
| `src/server/routes/orchestrators-route.test.ts` | delete | tests `src/server/routes/orchestrators.route.ts` | `orchestratorsRouter` |
| `src/server/routes/orchestrators-schemas.test.ts` | delete | tests `src/server/routes/orchestrators-schemas.ts` | `./orchestrators-schemas.js` |
| `src/server/bootstrap/mcp-server.ts` | delete | stdio MCP proxy to `/api/orchestrator` with the token | `src/server/bootstrap/mcp-server.ts:19`, `:54`; only importer `src/server/bootstrap/cli.ts:399` |
| `src/server/bootstrap/mcp-tools.ts` | delete. Ship entries at lines 335-362 move to SHIP FLOW | 37 tool definitions, all orchestrator-only (see key facts) | importers: `src/server/bootstrap/mcp-server.ts:6`, `src/server/bootstrap/mcp-tools.test.ts`, `src/server/bootstrap/mcp-contract.test.ts` |
| `src/server/bootstrap/mcp-server.test.ts` | delete (line 150 asserts `start_ship`, see SHIP FLOW) | tests the MCP server | `src/server/bootstrap/mcp-server.test.ts:36` |
| `src/server/bootstrap/mcp-tools.test.ts` | delete | tests the 37 tool table | `src/server/bootstrap/mcp-tools.test.ts:59-60` |
| `src/server/bootstrap/mcp-contract.test.ts` | delete | tests MCP tools against `src/server/routes/orchestrator-schemas.ts` and the rule book | `src/server/bootstrap/mcp-contract.test.ts:12`, `:15` |

### EDIT (file stays)

| path | action detail | reason | evidence |
| :- | :- | :- | :- |
| `src/server/routes/index.ts` | remove imports at lines 5 (`intakeRouter`), 6 (`orchestratorsRouter`), 36-39 (`orchestratorRouter`, `refuseOrchestratorTokenOnUserRoute`); remove mounts at lines 52, 53, 57, 58; remove the token sentence in the `@remarks` at lines 46-47. Line 7 and 59 (`sessionInputRouter`) depend on the session-input decision below | composition of deleted routers | `src/server/routes/index.ts:52-58` |
| `src/server/routes/boards.route.ts` | remove lines 3 (`OrchestratorIdentity`), 17-20 (token mint and revoke import), 28 (`orchestratorIdSchema`), 95-116 (`orchestratorOf`, POST and DELETE `/boards/:key/orchestrators/:id/token`). Conditional on the web map: lines 58-70 `GET /boards/:key/orchestration/events` (only web caller is the dashboard, `src/web/modules/dashboard/containers/use-dashboard-data.ts:6`), and then line 24 `orchestrationEventsQuerySchema` import. KEEP lines 52-56 `GET /boards/:key/orchestration` because `src/web/modules/detail/containers/DetailPanelContainer.tsx:172`, `:596` reads it for the group cost line | token routes serve only orchestrators; summary has a kept caller | `src/server/routes/boards.route.ts:106`, `:112` |
| `src/server/routes/boards-schemas.ts` | if the events route goes, remove `orchestrationEventsQuerySchema` at lines 181-186 | only user is `boards.route.ts:24` | `src/server/routes/boards.route.ts:61` |
| `src/server/routes/boards-orchestration-route.test.ts` | keep the summary tests (79, 108, 248). Remove the owner override test at 218 (it needs an orchestrator record). Remove the events tests (143, 160, 174, 192) if the events route goes; edit 117, 132, 200 that cover both routes | summary stays, owner override and events may go | `src/server/routes/boards-orchestration-route.test.ts:218` |
| `src/server/routes/session-input.route.ts` | DECISION FOR WEB MAP, not decided here. Callers of `POST /sessions/:cardId/input` and `/resume-loop` are only `src/web/modules/dashboard/containers/AttentionQueueContainer.tsx:33-34` and `src/web/modules/orchestrator/containers/use-branch-actions.ts:38-39`, both in removed pages. If both go: DELETE the file and `src/server/routes/session-input-route.test.ts`, and drop `userSendInput`, `userResumeLoop` in `src/server/services/orchestration/orchestrator-sessions.ts`. If it stays: move `sessionCardParamsSchema` (now at `src/server/routes/orchestrator-schemas.ts:55-57`) into this file and keep line 3 `SESSION_INPUT_MAX` | user typing into a loop; its UI is in removed pages | `src/server/routes/session-input.route.ts:6-11`; `src/web/queries/attention-actions-api.ts:71-83` |
| `src/server/routes/session-input-route.test.ts` | if the route stays: remove the token mint at line 68, the hidden orchestrator card test at 216-235, and the token refusal tests at 367-402; remove the `x-orchestrator-token` header plumbing at 57 and the import at 17 if unused. In `TIMING_FILES` | uses orchestrator tokens and a hidden card | `scripts/run-tests.mjs:20` |
| `src/server/routes/decisions-route.test.ts` | route stays. Rewrite seeding: every item is created through `POST /orchestrator/decisions` with a minted token (lines 55, 75, 87). Delete tests 101, 132, 162, 191, 202 (create tool), 293 (token refusal), 306, 327, 355 (`/orchestrator/events/wait`), 390, 420, 460, 506 (proposal and plan kinds via tool). Keep 207, 232, 256, 274 after reseeding through the store or `createDecisionItem`. In `TIMING_FILES` | seeds and covers orchestrator tool calls | `scripts/run-tests.mjs:18` |
| `src/server/routes/board-policy.route.ts` | per field. Orchestrator-only: `orchestratorModel` lines 42-44 (read only by `src/server/services/orchestration/steps.ts:793` for the orchestrator launch) and `wakeMinutes` line 62 (read by `src/server/services/orchestration/orchestrator-wake.ts` via `supervisor-registry.ts:416`); then import `isOrchestratorModel` at line 5. Point A: `shipRights` line 48. Probably orchestrator-only, confirm with services map: `roadmapApproval` lines 33-36 (readers `src/server/services/orchestration/decision-items.ts`, `src/server/services/orchestration/orchestrator-sessions.ts`, `src/server/services/domain/orchestrator-rules.ts`), `groupPlaybook` 56-61. Shared with loop supervision, keep: `concurrencyCap`, `loopModel`, `handoffPercent`, `handoffHardPercent`, `usageLimit`, `budgetPerGroup`, `budgetWarnPercent`, `supervisor`, `crossSessionInbound`, `memoryFloorMb`, `swapCeilingMb` | policy stays, some fields serve only orchestrators | grep of `src/server` per field |
| `src/server/routes/board-policy-route.test.ts` | follow the field edit: `orchestratorModel` at 54, 169-178, 194-196; `wakeMinutes` at 63, 246-269 | tests removed fields | `src/server/routes/board-policy-route.test.ts:169`, `:246` |
| `src/server/routes/loops-route.test.ts` | line 143 calls `store.setOrchestratorFields(card.id, { launch })`. Edit only if the store map renames or drops `setOrchestratorFields` | `launch` is a loop card field, the setter name is orchestrator | `src/server/store/board.store.ts:4672-4678` |
| `src/server/routes/cards-pause-route.test.ts` | line 88, same as above | same | `src/server/routes/cards-pause-route.test.ts:88` |
| `src/server/bootstrap/index.ts` | remove: line 58 (`queueWakeReason` import), lines 85-88 (`relaunchStaleTokenSessions`, `settleTransientRecords` import), line 422 (`await settleTransientRecords()`, settles orchestrator records in `starting` or `stopping`), lines 520-526 (`store.on("orchestration")` that queues wake reasons), lines 543-547 (`relaunchStaleTokenSessions`, boot relaunch of live orchestrator tmux sessions with a stale token). Line 109 `OrchestrationEvent` import goes with 520-526 (no other use in the file). Ship lines 106, 494 go to SHIP FLOW. KEEP with cross-area flag: lines 89-94, 490 (`setPaneSink(supervisePane)`), 493 (`startSupervisorPass`), 495-502 (`superviseLost`), 540-542 (`resumeLostAtBoot`); they supervise loop cards (`src/server/services/orchestration/supervisor-boot.ts:40-51`, `src/shared/running-group.ts:28-29`) but their services hold orchestrator branches | boot wiring of orchestrator lifecycle | `src/server/bootstrap/index.ts:422`, `:520`, `:543` |
| `src/server/bootstrap/cli.ts` | remove HELP line 37 (`dispatch mcp`), function `mcp()` lines 381-401, dispatch branch lines 448-451. Line 49 (uninstall list names hook-settings-VALUE-orchestrator.json): keep the names while uninstall still removes legacy files, see risks | the `mcp` subcommand serves only orchestrator tools | `src/server/bootstrap/cli.ts:388`, `:399` |
| `src/server/bootstrap/hook-setup.ts` | comment at lines 380-384: "seven settings files" and "one orchestrator file per inbound value" become wrong when `writeHookSettings` stops writing the orchestrator variant (that code is in `src/server/services/infra/hook-settings.ts:79-83`, services map) | doc drift only; no code in this file writes the variant | `src/server/bootstrap/hook-setup.ts:399` calls `writeHookSettings` |
| `src/server/bootstrap/hook-setup-inbound.test.ts` | remove test at lines 37-45 (orchestrator file) and the `hookSettingsPath(v, true)` entry at line 52 | asserts the orchestrator settings variant | `src/server/bootstrap/hook-setup-inbound.test.ts:40`, `:52` |

### SHIP FLOW (open point A)

The ship flow has one entry: the token gated tool routes. `startShip` takes `caller: OrchestratorIdentity` (`src/server/routes/orchestrator.handlers.ts:532-536`). Grep for `startShip`, `getShipState` and `resumeShipFlows` in `src/server` finds no other caller.

| path | action detail | reason | evidence |
| :- | :- | :- | :- |
| `src/server/routes/orchestrator.route.ts` | lines 308-315: `start_ship` POST and `get_ship_state` GET `/groups/:cardId/ship` | only HTTP entry to ship | `src/server/routes/orchestrator.route.ts:310`, `:314` |
| `src/server/routes/orchestrator.handlers.ts` | line 67 import `startShip`; lines 528-548 `startShipHandler`, `getShipStateHandler` | ship handlers | `src/server/routes/orchestrator.handlers.ts:532` |
| `src/server/routes/orchestrator-schemas.ts` | lines 415-447 `shipBodySchema`, plus imports `isShipBranchName`, `SHIP_TITLE_MAX`, `SHIP_BODY_MAX` (lines 11, 20-21) | ship input | `src/server/routes/orchestrator-schemas.ts:415` |
| `src/server/bootstrap/mcp-tools.ts` | lines 335-362 `start_ship`, `get_ship_state` | ship MCP tools | `src/server/bootstrap/mcp-tools.ts:335`, `:356` |
| `src/server/bootstrap/index.ts` | line 106 import and line 494 `resumeShipFlows()` | boot resume of ship flows | `src/server/bootstrap/index.ts:494` |
| `src/server/routes/orchestrator-ship-route.test.ts` | delete with the route, or port to a new entry if A keeps ship | tests ship via token routes | `/orchestrator/groups/:cardId/ship` |
| `src/server/routes/loop-engine-close-route.test.ts` | reaches the loop engine close through `start_ship` with a minted token (lines 18, 65, 85, 96, 136). If A removes ship: the engine close is a supervisor behaviour and needs a different assertion path. If A keeps ship: point at the new entry. `supervisor: "on"` at 196 stays | test uses ship as its probe | `src/server/routes/loop-engine-close-route.test.ts:136` |
| `src/server/routes/archive-errors-route.test.ts` | test at lines 196-216: unwind answers 409 `ship-running`; its `shipFlow` fixture has `orchestratorId` at 203 | ship-running guard on unwind | `src/server/routes/archive-errors-route.test.ts:203` |
| `src/server/bootstrap/mcp-server.test.ts` | lines 140-155 assert the `start_ship` proxy path | file is deleted anyway | `src/server/bootstrap/mcp-server.test.ts:150` |

### KEEP-BUT-MENTIONS (no change, or a rename only)

| path | action detail | reason | evidence |
| :- | :- | :- | :- |
| `src/server/bootstrap/config.ts` | optional text edit at line 68: the `crossSessionInbound` help names "orchestrator sessions" | comment string only; no orchestrator config key exists in this file | `src/server/bootstrap/config.ts:68` |
| `src/server/routes/pr-reviews.route.ts` | none, or a rename if shared renames `isOrchestratorModel` and `normalizeOrchestratorModel` | uses the shared model list for PR review sessions | `src/server/routes/pr-reviews.route.ts:4-6`, `:63-64` |
| `src/server/routes/cards-schemas.ts` | none; rename import path if `src/shared/orchestrator-limits.ts` is renamed | imports `BLOCKED_BY_MAX`, `CARD_ID_MAX`, `MOVABLE_COLUMNS` | `src/server/routes/cards-schemas.ts:3-7` |
| `src/server/routes/boards-schemas.ts` | same (only `TEAM_KEY_RE`) | shared limit | `src/server/routes/boards-schemas.ts:8` |
| `src/server/routes/decisions.route.ts` | no change. `GET /decisions` and `POST /decisions/:id/answer` stay because account decisions create items | items also come from `src/server/services/orchestration/account-decisions.ts:18`, `:45`; read by `src/web/modules/shell/containers/ShellContainer.tsx:182` | see risks for the answer UI |
| `src/server/routes/sse.route.ts` | no change. The `orchestration` frame (lines 50-53, 165-171) carries all orchestration events, which include `loop_gate`, `supervisor_state`, `group_state`, `pr_state` | not orchestrator-only | `src/shared/types.ts:1957-1968` |
| `src/server/bootstrap/boot-resume-tmux.test.ts` | none | mentions only the layer folder; tests loop boot resume | `src/server/bootstrap/boot-resume-tmux.test.ts:19-23` |

Checked and clean (only the layer folder path `services/orchestration/` or no mention): `src/server/routes/remote-auth-gate.ts` (no token exemption for orchestrators), `src/server/routes/hooks.route.ts` (hook token, worker sessions), `src/server/routes/events.route.ts`, `src/server/routes/playbooks.route.ts` (no Board Orchestrator handling; the playbook lives in `src/server/services/infra/playbooks.ts:85-87`, `:352`), `src/server/routes/cards.route.ts` (hidden card guards are in services), `src/server/bootstrap/reconcile.ts`, `src/server/routes/boards-route.test.ts` (line 775 mounts `apiRouter` and checks board routes only). All other routes in the `grep -rli orchestrat` list import from `services/orchestration/` only and need no change.

### Cross-area dependencies (symbols this area imports that may become dead)

- `src/server/services/orchestration/orchestrator-tokens.ts`: `mintOrchestratorToken`, `revokeOrchestratorToken`, `resolveOrchestratorToken` (routes callers go: `boards.route.ts:18-19`, `orchestrator.route.ts:15`).
- `src/server/services/orchestration/orchestrator-session.ts`: `addOrchestrator`, `assignCard`, `editOrchestrator`, `listOrchestrators`, `removeOrchestrator`, `resumeOrchestrator`, `startOrchestrator`, `stopOrchestrator`, `readState`, `writeState`, `relaunchStaleTokenSessions`, `settleTransientRecords`.
- `src/server/services/orchestration/orchestrator-sessions.ts`: `approveGroupPlan`, `orchestratorPauseCard`, `orchestratorResumeCard`, `requestHandoff`, `resumeLoop`, `resumeLostSession`, `sendInput`, `stopSession`; and `userSendInput`, `userResumeLoop` if session-input goes.
- `src/server/services/orchestration/orchestrator-read.ts`: `accountsSummary`, `cardProgress`, `cardWithMembers`, `eventsAfter`, `groupProgress`, `paneTail`, `playbookSummaries`, `policySummary`, `workspaceSummary` (`groupCost` stays, used by `orchestration-summary.ts:5`).
- `src/server/services/orchestration/orchestrator-tickets.ts`, `src/server/services/orchestration/orchestrator-groups.ts`, `src/server/services/orchestration/orchestrator-cards.ts`, `src/server/services/orchestration/orchestrator-wait.ts`, `src/server/services/orchestration/orchestrator-wake.ts` (`recordDelivered`, `queueWakeReason`), `src/server/services/orchestration/release-prep.ts` (`prepareRelease`), `src/server/services/orchestration/intake.ts` (`submitIntake`).
- `src/server/services/orchestration/boards.ts`: `createBoardForOrchestrator`, `isFeatureCaller`, `listBoardCards`, `listBoardSessions`, `repositoryEntry`, `scopeRefusalCode`, `scopeTargetOf` (check other users before removal; `scopeTargetOf` is also used by `orchestration-summary.ts:4`).
- `src/server/services/orchestration/decision-items.ts`: `createDecisionItem` stays (account decisions); the orchestrator only kinds (`roadmap_approval`, `ticket_proposal`, `plan`) lose their creator.
- `src/server/services/domain/orchestrator-scope.ts`: `checkScope`, `OrchestratorIdentity`, `ScopeTarget` (`OrchestratorIdentity` is still the type of `createDecisionItem` caller in `account-decisions.ts:19-22`).
- `src/server/services/infra/rulebook.ts`: `readRulebook` (only callers are `src/server/routes/orchestrator.handlers.ts` and `src/server/bootstrap/mcp-contract.test.ts`).
- `src/server/services/orchestration/orchestration-summary.ts`: stays for the detail panel, but its owner override branch reads `stored.orchestrators` and `effectivePolicy` (lines 26-41).
- `src/shared/orchestrator-limits.ts`: after removal only `ITEM_TITLE_MAX`, `BOARD_NAME_MAX` (`src/server/services/orchestration/boards.ts`), `ITEM_DESCRIPTION_MAX`, `TEAM_KEY_RE`, `CARD_ID_MAX`, `BLOCKED_BY_MAX`, `MOVABLE_COLUMNS`, `FROZEN_RELAUNCH_MINUTES`, `STALE_MINUTES` keep users in or near this area; `ORCHESTRATOR_TOKEN_HEADER`, `ORCHESTRATOR_STATE_MAX_BYTES`, `INTAKE_*`, `DECISION_*`, `PLAN_*`, `RELEASE_*`, `DIRECTION_MAX`, `ACCOUNT_ID_MAX` lose their route users; `SESSION_INPUT_MAX` follows session-input; `SHIP_*`, `isShipBranchName` follow point A.
- `src/server/store/board-repository.ts`: `appendOrchestrationEvent` loses the `tool_call` writer (`orchestrator.route.ts:97`); `listLatestOrchestrationEvents`, `listOrchestrationEvents` lose their caller if the events route goes.
- `src/server/routes/cards-schemas.ts` `distinctIds` and `src/server/routes/boards-schemas.ts` `folderPathSchema` stay used inside their files but lose their only outside importer (`src/server/routes/orchestrator-schemas.ts:33-34`); a dead export check may flag the `export`.
- `package.json:97` `@modelcontextprotocol/sdk`: after the delete only `src/server/test-support/orchestrator-client.ts` uses it (test support, likely deleted by its owner). The dependency becomes dead.
- `scripts/run-tests.mjs:18-20` `TIMING_FILES` lists `src/server/routes/decisions-route.test.ts`, `src/server/routes/orchestrator-sessions-route.test.ts`, `src/server/routes/session-input-route.test.ts`.
- `src/server/test-support/fake-claude-tui.test.ts:38` imports `orchestratorRouter`; `src/server/test-support/orchestrator-client.ts:75-78` starts `dispatch mcp`.
- `tests/e2e`: 13 scenarios call `/api/orchestrator` or the token routes: `scenario-LOCAL-109-ship-order`, `-110-memory-pause`, `-136-user-started-ship`, `-150-feature-scope`, `-151-engine-close`, `-152-limit-account-move`, `-153-unit-branch-ship`, `-159-account-login-decision`, `-159-managed-default`, `-171-ship-retry`, `-172-promise-close`, `-180-pause-resume-echo`, `-201-session-release` (each is a file in `tests/e2e/` named `scenario-LOCAL-` plus that suffix and `.e2e.ts`).

### Risks and surprises

1. The only web UI that answers a decision (`POST /decisions/:id/answer`) is the dashboard (`src/web/modules/dashboard/containers/AttentionQueueContainer.tsx:32`). Account decisions (login, all accounts exhausted) are created on the Default board (`src/server/services/orchestration/account-decisions.ts:18`, `:45`). If the dashboard goes, the user can no longer answer them in the web. The server closes them itself (`account-decisions.ts:79`), and `ShellContainer.tsx:182` still reads open decisions.
2. The only board policy form is in the command centre (`docs/ARCHITECTURE.md:120`), but board policy is KEEP. `PUT /boards/:key/policy` loses its web caller unless the web map moves the form.
3. Ship flow (point A) cannot stay as is. Its one entry is token gated, and `startShip` takes an orchestrator identity. Keeping it means a new user route and a new caller type. `src/server/routes/loop-engine-close-route.test.ts` uses ship as its probe for the loop engine close and must change in both outcomes.
4. `release_prep` (`prepareRelease`, `src/server/services/orchestration/release-prep.ts:75`) is also orchestrator-only and reads `shipRights`. It is not named in point A, but it sits next to ship. Here it is in DELETE with the tool routes.
5. The installed machines hold hook-settings-VALUE-orchestrator.json files (value is accept, hold or refuse). If `writeHookSettings` stops writing them, `uninstall` (`src/server/services/orchestration/uninstall.ts:132`) and the help at `src/server/bootstrap/cli.ts:49` should still remove the old files once, or they stay forever.
6. `refuseOrchestratorTokenOnUserRoute` is mounted first on `apiRouter` (`src/server/routes/index.ts:52`). It is a security gate today. With no token minted anywhere, removing it opens nothing, but confirm that the store map also drops the token table so no old token can resolve.
7. The supervisor wiring in `src/server/bootstrap/index.ts` (lines 490, 493, 495-502, 540-542) stays for loop cards. Its services have orchestrator branches (`supervisor-actions.ts:221`, `supervisor-handoff.ts:141`, `supervisor-registry.ts:416` `driveWake`). No wake timer starts in `src/server/bootstrap/index.ts`; the wake runs from the supervisor pass through `driveWake`.
8. `src/server/routes/boards-orchestration-route.test.ts` is named like an orchestrator test but mostly tests the orchestration summary, which the detail panel keeps. Do not delete it whole.

## 7. Server services (`src/server/services/orchestration/`, `domain/`, `infra/`)

Method: a reverse import graph of every non-test `.ts` file in `src/` (script output, not by hand), then a read of each candidate and of each orchestrator branch in the kept files. "Orchestrator-only roots" are `src/server/routes/orchestrator.route.ts`, `src/server/routes/orchestrator.handlers.ts`, `src/server/routes/orchestrators.route.ts`, `src/server/routes/intake.route.ts`, the MCP server (`src/server/bootstrap/mcp-server.ts` posts only to `/api/orchestrator`, line 19), the `/boards/:key/orchestration*` and `/boards/:key/orchestrators/:id/token` endpoints of `src/server/routes/boards.route.ts`, and the web dashboard and command centre modules.

Short names in the evidence column: a bare file name is in `src/server/services/orchestration/`, `domain/...` is in `src/server/services/domain/`, `routes/...` is in `src/server/routes/`.

### DELETE (whole file plus its test)

| path | action detail | reason | evidence |
|-|-|-|-|
| `src/server/services/orchestration/intake.ts` | delete with `intake.test.ts` | only feeds `intake_submitted` to the main orchestrator; no web caller of `/boards/:key/intake` | `src/server/routes/intake.route.ts:8` (only importer) |
| `src/server/services/orchestration/orchestrator-cards.ts` | delete with `orchestrator-cards.test.ts` | `start_card` tool | `src/server/routes/orchestrator.handlers.ts:50` (only importer) |
| `src/server/services/orchestration/orchestrator-groups.ts` | delete with `orchestrator-groups.test.ts`; move `resolveRepos` (lines 64-75) out first | `create_group`, `start_group`, `create_base_branch` tools | `src/server/routes/orchestrator.handlers.ts:49`; kept caller `src/server/services/orchestration/blocked-start.ts:19` needs `resolveRepos`; `ship-flow.ts:44` needs `enforce` (open point A) |
| `src/server/services/orchestration/orchestrator-read.ts` | delete with `orchestrator-read.test.ts`; move `groupCost` (lines 118-123) out first | read tools (`get_card`, `list_events`, `get_policy`, `list_accounts` ...) | `src/server/routes/orchestrator.handlers.ts:34`; kept callers of `groupCost`: `src/server/services/orchestration/supervisor-pass.ts:18`, `src/server/services/orchestration/orchestration-summary.ts:5` |
| `src/server/services/orchestration/orchestrator-session.ts` | delete with `orchestrator-session.test.ts`, `orchestrator-session-workspace.test.ts`, `orchestrator-launch-tmux.test.ts` | orchestrator lifecycle: add/edit/remove, start/resume/stop, state, handoffReady, transient settle, stale token relaunch | `src/server/routes/orchestrators.route.ts`, `src/server/bootstrap/index.ts:422` and `:543`; kept caller `src/server/services/orchestration/supervisor-handoff.ts:23` (`setHandoffReady`) |
| `src/server/services/orchestration/orchestrator-sessions.ts` | delete with `orchestrator-sessions.test.ts` | session tools (`send_input`, `approve_roadmap`, `request_handoff`, `resume_loop`, `resume_session`, `stop_session`, `pause_card`, `resume_card`) | `src/server/routes/orchestrator.handlers.ts:65`; see risk 2 for `userSendInput`/`userResumeLoop` at `src/server/routes/session-input.route.ts:5-8` |
| `src/server/services/orchestration/orchestrator-tickets.ts` | delete with `orchestrator-tickets.test.ts` | `create_ticket`, `update_ticket`, `move_card`, `add_comment` tools | `src/server/routes/orchestrator.handlers.ts:44` (only importer) |
| `src/server/services/orchestration/orchestrator-tokens.ts` | delete with `orchestrator-tokens.test.ts` | orchestrator token mint/revoke/resolve | `src/server/routes/orchestrator.route.ts:15`, `src/server/routes/boards.route.ts:18-19`; kept caller `src/server/services/orchestration/steps.ts:76` (edit below) |
| `src/server/services/orchestration/orchestrator-wait.ts` | delete with `orchestrator-wait.test.ts` | `wait_for_event` tool | `src/server/routes/orchestrator.handlers.ts:37` (only importer) |
| `src/server/services/orchestration/orchestrator-wake.ts` | delete with `orchestrator-wake.test.ts` | wake timer and wake reasons for the orchestrator pane | `src/server/bootstrap/index.ts:58,522`, `src/server/routes/orchestrator.handlers.ts:38`; kept caller `src/server/services/orchestration/supervisor-registry.ts:31` (edit below) |
| `src/server/services/orchestration/group-state-events.ts` | delete with `group-state-events.test.ts`; drop the calls in kept writers | writes `group_state` events whose only readers are the orchestrator wake and the orchestrator event tools | readers: `src/server/services/orchestration/orchestrator-wake.ts:67-76`, `src/server/services/domain/orchestrator-wake.ts:52,69`; no web reader of `group_state`; writers to edit: `supervisor-registry.ts:30,141`, `group-launch.ts:9,187`, `start-session.ts:21,326`, `src/server/bootstrap/index.ts:57,518`, `ship-flow.ts:43` (A) |
| `src/server/services/domain/group-state.ts` | delete with `group-state.test.ts` | maps states for the `group_state` events above | `src/server/bootstrap/index.ts:59,516`, `src/server/services/orchestration/supervisor-registry.ts:20` |
| `src/server/services/domain/orchestrator-launch.ts` | delete with `orchestrator-launch.test.ts` | orchestrator claude args, MCP config path, token env, scope block | `src/server/services/orchestration/steps.ts:70-73`, `orchestrator-session.ts` |
| `src/server/services/domain/orchestrator-rules.ts` | delete with `orchestrator-rules.test.ts` | per-orchestrator policy override (`effectivePolicy`), record checks, `mayShip` | kept callers to simplify: `boards.ts:46`, `supervisor-record.ts:21`, `orchestration-summary.ts:3`; `ship-flow.ts:24` (A) |
| `src/server/services/domain/orchestrator-scope.ts` | delete with `orchestrator-scope.test.ts`; give `decision-items.ts` a local `{ boardKey, orchestratorId }` type | orchestrator identity and scope check | `src/server/routes/orchestrator.handlers.ts:14`, `src/server/routes/boards.route.ts:3`; kept type users `decision-items.ts:9`, `steps.ts:75`, `boards.ts:47-50`; `ship-flow.ts:25` (A) |
| `src/server/services/domain/orchestrator-wake.ts` | delete with `orchestrator-wake.test.ts` | pure wake rules | `src/server/services/orchestration/orchestrator-wake.ts` (only importer) |
| `src/server/services/infra/rulebook.ts` | delete with `rulebook.test.ts` (also edit `src/server/bootstrap/mcp-contract.test.ts`) | `get_rulebook` tool; reads `docs/orchestration/rulebook.md` | `src/server/routes/orchestrator.handlers.ts:35` (only importer) |

### EDIT (functions or branches to remove)

| path | action detail | reason | evidence |
|-|-|-|-|
| `src/server/services/orchestration/supervisor-registry.ts` | remove `driveWake`/`wakeInFlight` import and calls (lines 31, 324, 409-410); remove the `orchestratorOf` branches in `loopOf` (lines 147-155) and `engineSessionIdOf` (lines 179-182); remove `recordGroupState`/`groupStateOfSupervisor` (lines 20, 30, 139-141) | the supervisor watches every live session of a board with `supervisor: on`, normal and loop cards; only these branches serve the orchestrator | `src/server/bootstrap/index.ts:490` (`setPaneSink(supervisePane)`), `:497` (`superviseLost`) |
| `src/server/services/orchestration/supervisor-record.ts` | delete `orchestratorOf` (lines 32-39); reduce `ownerPolicy` (lines 48-55) to the board policy (no `effectivePolicy`, no `scopeTargetOf`) | per-orchestrator override goes away; the record/needs_input helpers serve all supervised sessions | imported by 17 kept files, e.g. `supervisor-actions.ts`, `supervisor-limit.ts`, `blocked-start.ts:21` |
| `src/server/services/orchestration/supervisor-actions.ts` | remove the hidden-card guard in `resumeBlocked` (lines 221-222), the `owner` / `orchestratorResumePromptText` path in `promptAfterResume` (lines 274, 308, 326), and `resumeLostCard` (lines 550-570) | lost-session resume, frozen relaunch, limit answer and close-loop serve normal loops; `resumeLostCard` only serves the `resume_session` tool | `resumeLostCard` only caller: `orchestrator-sessions.ts:36`; `closeLoopOnDone` kept: `src/server/services/orchestration/hook-events.ts:119` |
| `src/server/services/orchestration/supervisor-handoff.ts` | delete `orchestratorHandoffRequestText`, `orchestratorResumePromptText` (lines 109-129), the hidden-card branches in the handoff facts (141-150), `checkHandoffThreshold` (188), `sendHandoffRequest` (221-222), `runFreshSession` owner path (287, 342, 361), and the `setHandoffReady` import (23) | the context handoff of loop sessions stays (board `handoffPercent`) | `src/server/services/orchestration/supervisor-registry.ts:35-36` |
| `src/server/services/orchestration/supervisor-pass.ts` | remove `startHeldGroups` (lines 81-118), `recordStartFailure`/`startGroup` imports and `PassDeps.startGroup`; take `groupCost` from its new home | only the orchestrator sets `startQueued` (`orchestrator-groups.ts:199,239`); keep-awake, PR events, machine wake, budget stop and budget warning serve user groups too | `src/server/bootstrap/index.ts:493`; user groups: `src/server/routes/cards.route.ts:427` (`createAndStartGroup`) |
| `src/server/services/orchestration/supervisor-boot.ts` | none required; `ownerPolicy` (line 99) becomes the board policy through the `supervisor-record.ts` edit | boot resume of lost supervised cards serves all sessions | `src/server/bootstrap/index.ts:540` |
| `src/server/services/orchestration/group-launch.ts` | remove `recordStartFailure` (lines 174-189), the `isHiddenCard` member check (line 42), the `recordGroupState` import (line 9) | start dialog group create stays; failure record is orchestrator/held-group only | `src/server/routes/cards.route.ts:15,427`; `recordStartFailure` callers only `orchestrator-groups.ts:262,273`, `supervisor-pass.ts:109` |
| `src/server/services/orchestration/blocked-start.ts` | replace `resolveRepos` import (line 19); `ownerPolicy` falls to board policy | auto start of blocked cards at Done is a user feature; keeps `concurrencyCap`, `groupPlaybook`, `card.launch` | `src/server/services/orchestration/card-move.ts:11,64` |
| `src/server/services/orchestration/orchestration-summary.ts` | drop the owner override (lines 26-35: `scopeTargetOf`, `effectivePolicy`, `budgetSource: "override"`, `ownerName`); take `groupCost` from its new home | the card detail panel still reads it for group cards | `src/web/modules/detail/containers/DetailPanelContainer.tsx:172`, `src/server/routes/boards.route.ts:55` |
| `src/server/services/orchestration/decision-items.ts` | remove `ROADMAP_OPTIONS`, `PROPOSAL_OPTIONS`, `PLAN_OPTIONS`, `SERVER_OPTIONS`, `AUTO_APPROVED_KINDS`, `ownerOf` and the `callerPolicy` auto-approve (lines 22-46, 69-72, 102-108); replace `OrchestratorIdentity` | account decisions and the answer route stay | `src/server/services/orchestration/account-decisions.ts:3`, `src/server/services/orchestration/account-chain.ts:70,1004`, `src/server/routes/decisions.route.ts:3`; ship_failure is A (`ship-flow.ts:42`) |
| `src/server/services/orchestration/boards.ts` | delete `callerPolicy` (141-148), `isFeatureCaller` (151-156), `scopeRefusalCode` (164-171), `scopeTargetOf` (174-182) once `supervisor-record`, `decision-items`, `orchestration-summary` no longer call it, `createBoardForOrchestrator` (761-774), the `owner` filter of `listBoardCards` (271-292), the stopped-orchestrator exclusion in `activeSessionCount` (393-410); fix the `runningLoops` remark (222) | board create/archive/restore/policy stay | `listBoardCards` kept caller `src/server/routes/cards.route.ts`; `callerPolicy` used by `ship-flow.ts` (A) |
| `src/server/services/orchestration/steps.ts` | delete `orchestratorIdentity`, `mintOrchestratorEnv`, `primeOrchestratorShell`, `orchestratorArgs` (lines 667-720, 783-801); drop the hidden-card env at 656, the branch at 807, the second arg of `hookSettingsPath` at 854-857; drop imports 66, 70-76 | normal launch path; orchestrator launch is the only reason for these | `src/server/services/orchestration/run-claude.ts:18,82` (`primeOrchestratorShell`) |
| `src/server/services/orchestration/run-claude.ts` | remove `primeOrchestratorShell` import and call (lines 18, 82) and the `isHiddenCard` import | Run Claude serves all cards | `src/server/routes/cards.route.ts` |
| `src/server/services/orchestration/start-session.ts` | remove `isHiddenCard` guards (lines 272, 302) and the `recordGroupState` call (21, 326); fix remark at 374 | card start stays | `src/server/routes/cards.route.ts` |
| `src/server/services/orchestration/card-target.ts` | reduce `launchableCard` (lines 27-40) to `actionableCard`, or delete it and point callers at `actionableCard` | only refuses hidden orchestrator cards | `src/server/routes/cards.route.ts:30,254` |
| `src/server/services/orchestration/pause-card.ts` | remove the hidden-card refusal (line 82) | user Pause and memory pause stay | `src/server/services/orchestration/memory-governor.ts:21-26` |
| `src/server/services/domain/orchestrator-policy.ts` | keep `PolicyCheck`, `checkCap`, `budgetWarningStep`; delete `checkBudget` (28-40); `checkShipRights` (42-56) goes with A | the kept types and checks serve memory admission, boot resume, blocked start and budget warnings | `memory-governor.ts:20`, `memory-wait.ts:3`, `domain/memory-admission.ts:2`, `supervisor-boot.ts:6`, `blocked-start.ts:8`, `supervisor-pass.ts:20` |
| `src/server/services/domain/supervisor-plan.ts` | remove `LoopFacts.orchestrator` (line 25) and the `!== true` guards at 136 and 151 | planner serves all supervised sessions | `src/server/services/orchestration/supervisor-registry.ts:22-28` |
| `src/server/services/domain/floor-release.ts` | remove `!isHiddenCard(card)` (line 30) and its import | release of finished sessions for memory stays | `src/server/services/orchestration/floor-release.ts:10` |
| `src/server/services/domain/cross-session-inbound.ts` | remove the hidden-card case of `isGuardedLaunch` (line 17); Roadmap Loop guard stays | inbound policy still applies to Roadmap Loop starts | `src/server/services/orchestration/steps.ts:60,840` |
| `src/server/services/domain/blocked-by.ts` | remove the hidden-card refusals (lines 31-33, 49) | user blocked-by stays | `src/server/services/orchestration/card-blocked-by.ts`, `blocked-start.ts:7` |
| `src/server/services/infra/hook-settings.ts` | drop the `orchestrator` param of `hookSettingsJson` (34-61) and the second write in `writeHookSettings` (79-83) | no more orchestrator settings layer | `src/server/bootstrap/hook-setup.ts:399` |
| `src/server/services/infra/paths.ts` | drop the `orchestrator` param of `hookSettingsPath` (56-62) | same | `src/server/services/orchestration/steps.ts:854`, `src/server/services/orchestration/uninstall.ts:132` |
| `src/server/services/infra/kickoff.ts` | remove the hidden-card return (line 293) and its import | kickoff of ticket and group cards stays | `src/server/services/orchestration/steps.ts:967` |
| `src/server/services/infra/playbooks.ts` | delete `BOARD_ORCHESTRATOR_PLAYBOOK` (line 85 to its end before `seedPlaybooks` helpers) and its `SEED_PLAYBOOKS` row (352); keep or drop its `RETIRED_SEED_HASHES` row (387-391), see risk 5 | Board Orchestrator playbook goes | `src/server/bootstrap/index.ts:396` (`seedPlaybooks`) |
| `src/server/services/orchestration/uninstall.ts` | optional: keep line 132 so uninstall still removes leftover `-orchestrator` settings files | old files stay on disk after upgrade | `src/server/services/orchestration/uninstall.ts:131-132` |

Tests in kept areas that become orchestrator-only: `src/server/services/orchestration/supervisor-actions-orchestrator.test.ts`, `src/server/services/orchestration/supervisor-handoff-orchestrator.test.ts` (delete). Tests that import a deleted file and need an edit: `src/server/services/orchestration/floor-release.test.ts`, `src/server/services/orchestration/supervisor-actions.test.ts`, `src/server/services/orchestration/decision-items.test.ts`, `src/server/test-support/fake-claude-tui.test.ts`.

### SHIP FLOW (open point A)

| path | action detail | reason | evidence |
|-|-|-|-|
| `src/server/services/orchestration/ship-flow.ts` | decide with A; if kept, replace imports of `checkShipRights`, `mayShip`, `OrchestratorIdentity`, `callerPolicy`, `enforce`, `sendInput`, `recordGroupState` (lines 23-25, 41-45) | only callers are the `start_ship`/`get_ship_state` tools and boot resume | `src/server/routes/orchestrator.handlers.ts:67`, `src/server/bootstrap/index.ts:106,494`; tests `ship-flow.test.ts`, `src/server/routes/orchestrator-ship-route.test.ts`, `src/server/routes/loop-engine-close-route.test.ts` |
| `src/server/services/domain/ship-checks.ts` | if A deletes ship flow: keep only `repoOfRemote` (lines 182-200) | `github-repos.ts` also uses it | `src/server/services/orchestration/github-repos.ts:2`, `ship-flow.ts:26-33` |
| `src/server/services/orchestration/release-prep.ts` | delete with `release-prep.test.ts` if A goes; it is also orchestrator-only today | `release_prep` tool; its release card is shipped by `start_ship` and reads `shipRights` | `src/server/routes/orchestrator.handlers.ts:66` (only importer) |
| `src/server/services/domain/release-version.ts` | delete with `release-version.test.ts` together with `release-prep.ts` | only caller is `release-prep.ts` | `src/server/services/orchestration/release-prep.ts` |
| `src/server/services/infra/playbooks.ts` (Release seed, lines 327-345) | decide with A: its `when` names `release_prep` and the text says "After the orchestrator tells you the bump pull request merged" | the Release playbook has no start path without `release_prep` | `src/server/services/infra/playbooks.ts:329,340` |
| `src/server/services/domain/orchestrator-policy.ts` `checkShipRights` | goes with ship flow | ship rights check | `src/server/services/orchestration/ship-flow.ts:23` |
| `card.shipFlow` reads in kept code | if A deletes: the `shipFlow` guards become dead but harmless | `src/server/services/domain/floor-release.ts`, `supervisor-actions.ts` `finishedCard` remark | `src/server/services/domain/floor-release.ts:20-35` |

### KEEP (files that mention the orchestrator, or were named as candidates)

| path | why it stays | evidence |
|-|-|-|
| `src/server/services/orchestration/memory-governor.ts` | samples memory and pauses/resumes any loop card; admission for normal starts | `src/server/bootstrap/index.ts:534`, `routes/sse.route.ts:19`, `group-launch.ts:12` |
| `src/server/services/orchestration/memory-wait.ts` | card start, resume and PR review wait for memory | `start-session.ts:39,273`, `resume-session.ts:25,175`, `pr-review-session.ts:81` |
| `src/server/services/domain/memory-admission.ts` | memory floor and swap ceiling check for all starts | `memory-governor.ts:11,188` |
| `src/server/services/orchestration/floor-release.ts` | stops claude in finished sessions to free memory | `memory-wait.ts:4`, `supervisor-registry.ts:46,354` |
| `src/server/services/orchestration/session-release.ts`, `src/server/services/domain/session-release.ts` | release of idle finished sessions by the supervisor | `supervisor-registry.ts:44` |
| `src/server/services/orchestration/supervisor-limit.ts` | usage limit answer, account move or wait for every supervised session | `supervisor-actions.ts:46,497,500` |
| `src/server/services/orchestration/supervisor-send.ts`, `supervisor-transcript.ts`, `src/server/services/domain/supervisor-state.ts` | typed sends and state detection for all supervised panes | `supervisor-registry.ts:12-18`, `resume-probe.ts`, `end-job.ts` |
| `src/server/services/orchestration/account-chain.ts`, `account-chain-records.ts`, `account-chain-state.ts` | account limit move for normal sessions; no orchestrator code | `src/server/bootstrap/index.ts:531`, `routes/accounts.route.ts`, `supervisor-limit.ts` |
| `src/server/services/orchestration/account-decisions.ts` | login and exhausted decisions for accounts; `ACCOUNT_DECISIONS_ORCHESTRATOR` is a fake owner id, not an orchestrator | `account-chain.ts` |
| `src/server/services/orchestration/card-blocked-by.ts` | user PUT `/cards/:id/blocked-by` | `src/server/routes/cards.route.ts:34,315` |
| `src/server/services/orchestration/ticket-create.ts` | user ticket create | `src/server/routes/cards.route.ts:16,628` |
| `src/server/services/orchestration/ticket-generate.ts`, `linear-sync.ts` | user draft and sync | `src/server/routes/cards.route.ts:48,745` |
| `src/server/services/orchestration/loop-report.ts` | loop gate report from a loop session, token-gated by its hook token | `src/server/routes/loops.route.ts:4,65` |
| `src/server/services/orchestration/resume-probe.ts`, `resume-session.ts`, `resume-target.ts`, `src/server/services/domain/resume-target.ts` | user resume and boot resume; no orchestrator branch | `src/server/routes/cards.route.ts`, `src/server/bootstrap/index.ts` |
| `src/server/services/infra/config-holder.ts` | global config; `getOrchestrationConfig` is only a name, no orchestrator-only key | 30 importers, e.g. `src/server/routes/setup.route.ts` |
| `src/server/services/domain/group-launch.ts` | group loop model args for user groups | `steps.ts`, `pr-review-session.ts` |

### Config and settings keys that become dead

- Board policy `roadmapApproval`: readers only `decision-items.ts` (auto-approve), `orchestrator-sessions.ts`, `orchestrator-rules.ts`.
- Board policy `orchestratorModel`: only `steps.ts:793` (`orchestratorArgs`).
- Board policy `wakeMinutes`: only `supervisor-registry.ts:410` (`driveWake`) and the wake files.
- Board policy `shipRights`: only `ship-flow.ts`, `release-prep.ts`, `release-version.ts`, `orchestrator-policy.ts` (dead if A removes ship flow).
- `OrchestratorPolicyOverride` and `OrchestratorRecord` (all fields), `Board.orchestrators`, `Card.ownerOrchestrator`, `Card.source === "orchestrator"` (hidden card).
- `Card.startQueued` and `Card.dependsOn`: only set by `orchestrator-groups.ts:199,239`; read by `supervisor-pass.ts:90-91` and `ship-flow.ts:440` (A). Store method `setGroupQueue` goes too.
- `DecisionItem` kinds `roadmap_approval`, `ticket_proposal`, `plan` and the `proposal`/`plan` fields; event kinds `intake_submitted`, `group_state`, `tool_call`.
- Env `DISPATCH_ORCHESTRATOR_TOKEN`, `DISPATCH_PORT` (`domain/orchestrator-launch.ts:105-106`, `src/server/bootstrap/cli.ts:388-389`).
- Disk: `<DISPATCH_DATA_DIR>/orchestrators/*.mcp.json` and `*.activate.sh`, and `~/.dispatch/hook-settings-<value>-orchestrator.json`.
- Still alive (do not remove): `concurrencyCap` (`blocked-start.ts:106`, `supervisor-boot.ts:98`), `groupPlaybook` (`blocked-start.ts:89`), `budgetPerGroup` and `budgetWarnPercent` (`supervisor-pass.ts` for user groups), `handoffPercent`, `handoffHardPercent`, `usageLimit`, `supervisor`, `loopModel`, `crossSessionInbound`, `memoryFloorMb`, `swapCeilingMb`, `card.launch`.

### Risks and surprises

1. The supervisor is not orchestrator-only. It watches every live session on a board with `supervisor: on` (pane state, continue, frozen relaunch, lost resume, usage limit move, loop handoff, budget stop, keep-awake). Only remove the branches listed above.
2. `userSendInput` and `userResumeLoop` live in `orchestrator-sessions.ts`, but they are user actions (`POST /api/sessions/:cardId/input` and `/resume-loop`, `src/server/routes/session-input.route.ts`). Their only web callers are the dashboard attention queue (`src/web/modules/dashboard/containers/AttentionQueueContainer.tsx:33-34`) and the command centre (`src/web/modules/orchestrator/containers/use-branch-actions.ts:38-39`). If both pages go, the route and the functions are dead; if a reply UI must stay, move the two functions (and `liveSession`, `assertKeysAllowed`, `assertTypable`, `oneAtATime`) to a kept file before deleting the rest.
3. Decision items lose their UI. Open decisions show only in the dashboard attention queue and in the sidebar orchestrator row count (`src/web/modules/shell/containers/ShellContainer.tsx:418-428`). Account login and exhausted decisions (`account-decisions.ts`) are still raised for normal sessions and have no place to be answered after removal. Decide where they show, or drop them.
4. Existing data. Hidden orchestrator cards (`source: "orchestrator"`), `Board.orchestrators` records and a running orchestrator tmux session survive an upgrade. With the `isHiddenCard` guards removed, these cards show on the board as tickets, become pausable and launchable, and the supervisor treats them as loops. A store migration must remove or archive them and stop their tmux sessions, or the guards must stay one release longer.
5. The orchestration event log becomes write-only. After the dashboard events endpoint and the orchestrator tools go, nothing reads `appendOrchestrationEvent` rows (supervisor writes many). Keep it as a record or plan a follow-up; do not delete the supervisor writes in this ticket.
6. Playbook seeding. Removing the seed does not remove an installed `board-orchestrator.md`; it then shows as a user playbook in the list. Delete the file in a migration or add the slug to a tombstone. The Release seed depends on `release_prep` (open point A).
7. Moves needed before deletes: `resolveRepos` (to `boards.ts` or `blocked-start.ts`) and `groupCost` (to `boards.ts` or `supervisor-pass.ts`), plus a local identity type for `decision-items.ts`. `src/shared/orchestrator-limits.ts` stays because kept code imports `STALE_MINUTES`, `FROZEN_RELAUNCH_MINUTES`, `BOARD_NAME_MAX`, `SESSION_INPUT_MAX` from it.

## 8. Store, shared types, data migration and upgrade detail

Scope: `src/server/store/`, `src/shared/`, the persisted data, and boot behaviour after an upgrade. Line numbers are from the worktree at the time of mapping.

### How board state is persisted and loaded

- Storage is SQLite (`node:sqlite`) at `~/.dispatch/board.db`, opened by `openBoardDb()` in `src/server/store/board-db.ts:863`. `board.json` is only a one-time legacy import (`src/server/store/board.store.ts:1090`).
- Cards are one JSON blob per row (`cards.data`). Meta is one JSON blob (`meta.data`). Boards are a real table with one column per field; `policy` and `orchestrators` are JSON text columns.
- There is NO zod or schema validation on load. Every read is a cast:
  - cards: `JSON.parse(row.data) as Card` in `readAll()` (`src/server/store/board-db.ts:1185`), then `hydrateFromParsed()` (`src/server/store/board.store.ts:1184`) deletes a fixed list of legacy fields (`mode`, `planReady`, `previews`, `previewsUnknown`) at `src/server/store/board.store.ts:1194`.
  - boards: `readBoards()` (`src/server/store/board-db.ts:1195`) maps each SQL column by name; `orchestrators` is read at `src/server/store/board-db.ts:1204`.
  - policy: `mergedPolicy()` (`src/server/store/board-db.ts:265`) spreads the stored JSON over `defaultBoardPolicy()`.
- The only load-time throws are corrupt JSON and the forward guard `assertSchemaOpenable()` (`src/server/store/board-db.ts:600`, called at `:884` and `src/server/store/board.store.ts:1110`), which refuses a `meta.schemaVersion` above `STORE_SCHEMA_VERSION = 3` (`src/server/store/board-db.ts:27`).

What happens to an unknown or retired field today:

| Data | Behaviour | Evidence |
|-|-|-|
| Unknown key in a card blob (for example `ownerOrchestrator` after the type drops it) | KEPT. Parsed as is, held in memory, sent to the web by `redactCard()` (spread copy), and written back on the next persist. | `src/server/store/board-db.ts:1185`, `src/server/store/board.store.ts:221`, `src/server/store/board-db.ts:1135` |
| Unknown key in `boards.policy` (for example `orchestratorModel`, `wakeMinutes`) | KEPT. The spread in `mergedPolicy()` keeps every stored key, and `upsertBoard` writes `JSON.stringify(board.policy)` back. | `src/server/store/board-db.ts:265`, `:1124` |
| `boards.orchestrators` column after the field leaves `Board` and `readBoards()` | IGNORED, no throw. The column is `NOT NULL DEFAULT '[]'` (`src/server/store/board-db.ts:653`), so an `INSERT` that does not name it gets `'[]'`, and the `ON CONFLICT ... DO UPDATE` that does not name it leaves the old value in place. The existing test `src/server/store/board-db-orchestrators.test.ts:97` already proves an upsert without the column keeps working. | `src/server/store/board-db.ts:1099` |
| Fresh install | `migrateToBoards()` creates `boards` without the column (`src/server/store/board-db.ts:787`); only `addOrchestratorsColumn()` (`:645`, called at `:957`) adds it. Delete that function and a fresh DB never has it. | |
| Unknown key in `meta` | DROPPED on the next persist, because `persistSnapshot()` writes an explicit field list (`src/server/store/board.store.ts:1045`). Not relevant here. | |
| Tables `orchestration_events`, `orchestrator_tokens`, `decision_items` | Created by `CREATE TABLE IF NOT EXISTS` at `src/server/store/board-db.ts:930`, `:940`, `:947`. If the code stops creating and reading them, an existing DB keeps them, unread. | |

### Bucket: DELETE (store and shared)

| Path | Action detail | Reason | Evidence |
|-|-|-|-|
| `src/shared/orchestrator-owner.ts` + `src/shared/orchestrator-owner.test.ts` | Delete file. | Every export (`orchestratorKind`, `kindLabel`, `scopeLabel`, `isGroupMember`, `mainOrchestrator`, `groupOwner`, `cardOwner`) is used only by orchestrator code. `boards.ts` uses `orchestratorKind`/`cardOwner` only to build orchestrator views. | importers: `src/server/services/orchestration/orchestrator-session.ts`, `src/server/services/orchestration/intake.ts`, `src/server/services/domain/orchestrator-rules.ts`, `src/server/services/domain/orchestrator-wake.ts`, `src/server/services/orchestration/boards.ts`, `src/web/modules/orchestrator/domain/*`, `src/web/modules/detail/domain/orchestrator-field.ts`, `src/web/modules/dashboard/domain/orchestrator-scope-text.ts` |
| `src/shared/orchestrator-settings.ts` + test | Delete file. | Settings tabs, centre views, `legacyPanelRedirect`, `settingsHash` all point at the Command centre route. | importers: `src/web/modules/orchestrator/**`, `src/web/routes/boards.$key.orchestrator.{-$id}.tsx`, `src/web/routes/boards.$key.index.tsx:3` (legacy `panel=orchestrator` redirect, drop with it), `src/web/modules/dashboard/domain/attention-rows.ts:4` |
| `src/shared/hidden-card.ts` + test | Delete file, AFTER the upgrade step below removes every `source: "orchestrator"` card. | `isHiddenCard` is exactly `card.source === "orchestrator"` (`src/shared/hidden-card.ts:5`). With no orchestrator cards it is always false. | 23 importers, including `src/server/store/board.store.ts:87,1284,1579,3436`, `src/shared/blocked-by.ts:58`, `src/server/services/orchestration/steps.ts` (`cardPolicyArgs`), `start-session.ts`, `supervisor-*.ts`, `pause-card.ts`, `card-target.ts`, `run-claude.ts`, `kickoff.ts` |
| `src/shared/decision-view.ts` + test | Delete file, except `refusalText` (see EDIT row for the policy form). | Decision cards, reply rows, gate kinds and the attention action labels serve only the dashboard and the centre. | importers: `src/web/components/attention/DecisionCard.tsx`, `src/web/modules/dashboard/**`, `src/web/modules/orchestrator/**`, `src/web/queries/orchestrator-start-api.ts`, `src/web/queries/attention-actions-api.ts`, `src/web/modules/detail/containers/OrchestratorFieldContainer.tsx` |
| `src/server/store/board-db-orchestration-events.test.ts` | Delete file. | Tests the event log table only. | 7 tests, all on `appendOrchestrationEvent`/`list*OrchestrationEvents` |
| `src/server/store/board-store-decision-items.test.ts` | Delete file. | Tests decision items only. | 7 tests |
| `src/server/store/board-store-exclusion.test.ts` | Delete file. | It only proves `listCards`/`snapshot` hide a `createOrchestratorCard` card (`:23`). | 6 tests |

### Bucket: EDIT

| Path | Action detail | Reason | Evidence |
|-|-|-|-|
| `src/server/store/board-db.ts` | Remove: `OrchestrationEvent`/`DecisionItem` imports (`:20-21`); `BoardDb` members `appendOrchestrationEvent` .. `releaseProposalIndex` (`:138-174`); `OrchestrationEventRow`, `parseEventData`, `toOrchestrationEvent` (`:287-326`); `BoardRow.orchestrators` (`:335`); `OrchestratorTokenRow` (`:349`); `addOrchestratorsColumn` (`:639-657`) and its call (`:957`); the three `CREATE TABLE` blocks and indexes (`:930-953`); the prepared statements (`:997-1058`); `orchestrators` in `upsertBoard` SQL (`:1100-1105`) and `persistTxn` (`:1125`); `readBoards` mapping (`:1204`); method bodies (`:1228-1323`). Add the drop step (Data migration, step 1). Optionally narrow `mergedPolicy` (step 3). | Only orchestrator code calls these members. | callers listed under "Store methods" below |
| `src/server/store/board.store.ts` | Remove: `appendOrchestrationEvent`, `listOrchestrationEvents`, `listLatestOrchestrationEvents` (`:1643-1678`); `replaceOrchestratorToken`, `revokeOrchestratorTokens`, `findOrchestratorToken` (`:1680-1706`); decision item methods and `useProposalIndex`/`releaseProposalIndex` (`:1708-1747`); `setBoardOrchestrators` (`:4619-4632`); `createOrchestratorCard` (`:4807-4853`); `orchestrators: []` in `createBoard` (`:4536`); `isHiddenCard` filters (`:1284`, `:1579`, `:3436`) and the import (`:87`). Rename `setOrchestratorFields` (`:4671`) to a launch-only setter (keep `launch`, drop `createdByOrchestrator`/`ownerOrchestrator`). Collapse `listAllCards` (`:3440`) into `listCards` once nothing is hidden. In `hydrateFromParsed` add `delete legacy.createdByOrchestrator; delete legacy.ownerOrchestrator;` beside `delete legacy.mode` (`:1194`). Add one method that removes all `source === "orchestrator"` cards (Upgrade behaviour). | `launch` is still written by the non-orchestrator blocked start (`src/server/services/orchestration/blocked-start.ts:112`) and read by `isLoopCard` (`src/shared/running-group.ts:29`). `listAllCards` exists only to include hidden cards (`src/server/store/board.store.ts:3432-3441`); its one service caller is `activeSessionCount` (`src/server/services/orchestration/boards.ts:404`), which also reads `board.orchestrators`. | see "Store methods" table |
| `src/server/store/board-repository.ts` | Remove the same members from the interface: `:117-148`, `setBoardOrchestrators` `:384`, `createOrchestratorCard` `:412`, rename `setOrchestratorFields` `:394`, `listAllCards` `:314`; drop `OrchestratorTokenRow` import `:46` and type imports `:12,21,28`. | Interface mirrors the store. | `fakeBoardRepository` is a Proxy (`src/server/test-support/fake-board-repository.ts:11`), so it needs no edit. |
| `src/server/store/board-db-orchestrators.test.ts` | Delete the 4 column tests (`:73`, `:87`, `:97`, `:118`). Move the 2 policy tests (`:141`, `:167`) into `src/server/store/board-db.test.ts`. Then delete the file. | Policy merge stays; the column goes. | |
| `src/server/store/board-store-loop-progress.test.ts` | Delete the event test at `:122-148` and the `OrchestrationEvent` import `:8`. | Uses `appendOrchestrationEvent`. | |
| `src/server/store/items.ts` | No code change. Imports `ITEM_TITLE_MAX`, `ITEM_DESCRIPTION_MAX` from `orchestrator-limits` (`:2-5`); update the path only if that file is renamed. | | |
| `src/shared/types.ts` | Delete: `Card.createdByOrchestrator`, `Card.ownerOrchestrator` (`:315-316`); `Card.shipFlow` (`:359`) with `ShipBranchState`, `ShipBranch`, `ShipFlow` (`:1915-1955`) if ship flow goes (its only start is `startShip` from `src/server/routes/orchestrator.handlers.ts:532`); `BoardPolicy.orchestratorModel` (`:1717`) and `wakeMinutes` (`:1726`); `OrchestratorPolicyOverride` (`:1732`), `OrchestratorKind` (`:1743`), `OrchestratorScope` (`:1745`), `OrchestratorRecord` (`:1750`), `OrchestratorSessionView` (`:1766`), `OrchestratorView` (`:1780`); `Board.orchestrators` (`:1792`); `DECISION_KINDS`, `PLAN_SIZES`, `PlanEntry`, `DecisionItem` (`:2022-2059`); `OrchestrationSummary` (`:2068`). Conditional on the event log decision (section "Event kinds"): `ORCHESTRATION_EVENT_KINDS`, `OrchestrationEventKind`, `OrchestrationEvent`, `GroupState`, `GroupStateData` (`:1957-1985`, `:2012`). KEEP `SupervisorState` and `SupervisorStateReason` (card session state of every loop) and `handoffPercent`/`handoffHardPercent` (loop handoff, `src/server/services/orchestration/supervisor-handoff.ts:62-87`). | `orchestratorModel` is read only by `orchestratorArgs` (`src/server/services/orchestration/steps.ts:793`). `wakeMinutes` is read only by `driveWake`, which returns at once for a non-orchestrator card (`src/server/services/orchestration/orchestrator-wake.ts:202`). Other policy fields (`roadmapApproval`, `shipRights`, `budgetPerGroup`, `supervisor`, `concurrencyCap`) also feed loop or group code; the services mapper decides them. | |
| `src/shared/board-key.ts` | In `defaultBoardPolicy` (`:72`) drop `orchestratorModel` and `wakeMinutes` (and any other policy field the services mapper retires). | Mirrors the `BoardPolicy` edit. | 281 importers, file KEEP |
| `src/shared/orchestrator-limits.ts` | Remove orchestrator-only exports: `ORCHESTRATOR_TOKEN_HEADER`, `DIRECTION_MAX`, `DECISION_*` (4), `PLAN_*` (3), `SHIP_TITLE_MAX`, `SHIP_BODY_MAX`, `ORCHESTRATOR_STATE_MAX_BYTES`, `INTAKE_GOAL_MAX`, `INTAKE_REQUIREMENTS_MAX_BYTES`, `RELEASE_*` (4), `ReleaseBump`, `isShipBranchName`, `ACCOUNT_ID_MAX`. Keep `ITEM_TITLE_MAX`, `ITEM_DESCRIPTION_MAX`, `BOARD_NAME_MAX`, `TEAM_KEY_RE`, `CARD_ID_MAX`, `BLOCKED_BY_MAX`, `MOVABLE_COLUMNS`, `STALE_MINUTES`, `FROZEN_RELAUNCH_MINUTES`, and `SESSION_INPUT_MAX` only if `src/server/routes/session-input.route.ts` stays. Optional rename to a neutral name; it touches about 10 kept importers. | Removed exports are used only by `src/server/bootstrap/mcp-tools.ts`, `mcp-server.ts`, `src/server/routes/orchestrator*.ts`, `intake.route.ts`, `release-prep.ts`, `release-version.ts`. Kept exports are used by `cards-schemas.ts`, `meetings-schemas.ts`, `meeting-actions.ts`, `boards-schemas.ts`, `boards.ts`, `store/items.ts`, `supervisor-state.ts`, `supervisor-registry.ts`, `pause-copy.ts`, `attention-queue.ts`. | per-export grep |
| `src/shared/orchestrator-models.ts` | Keep `ORCHESTRATOR_MODELS`, `normalizeOrchestratorModel`, `isOrchestratorModel` (PR reviews use them). Keep `LOOP_EFFORTS`, `LOOP_MODEL_VALUES`, `isLoopModel` if `loopModel` stays in policy. Remove `DEFAULT_ORCHESTRATOR_MODEL` once the policy form stops needing it. Optional rename (for example to a "claude models" name) since the list now serves PR reviews and loops. | `src/server/routes/pr-reviews.route.ts`, `src/web/modules/pull-requests/domain/pr-review.ts`, `src/server/routes/board-policy.route.ts` | |
| `src/shared/attention-queue.ts` + test | Remove the `decision` kind, the `decisions` input, the `events` input and `permissionEvidence` (`:44-67`, `:249-290`). Keep the rest. | `buildAttentionQueue` still computes `BoardCount.attention` for the boards list (`src/server/services/orchestration/boards.ts:378`, shown in `src/web/modules/boards/components/BoardsTable.tsx:88` and `BoardsList.tsx:62`). The only caller that passes `events` is the dashboard (`src/web/modules/dashboard/containers/use-attention-rows.ts:32`). The shell caller (`src/web/modules/shell/containers/ShellContainer.tsx:421`) only feeds `sidebarOrchestrator`, which goes. | |
| `src/shared/blocked-by.ts` | `canBeBlocked` (`:57`): drop `!isHiddenCard(card)` and the import. | Follows the `hidden-card.ts` delete. | |
| `src/shared/route.ts` + `route.test.ts`, `route-from-match.test.ts` | Remove `"dashboard"` and `"orchestrator"` from `PAGES` (`:19-20`) and `KEYED_PAGES` (`:27-28`) and from `parseBoardsPath` (`:65`). An old `#/orchestrator` or `#/boards/X/dashboard` link then parses to the board, because `parseRoute` maps an unknown page to `BOARD` (`:84`) and `parseBoardsPath` falls through to the board (`:71`). | Both pages are removed. Stale bookmarks and the stored route (`initialHash`) land on the board with no extra code. | 34 non-test importers; the web shell files that branch on these pages: `src/web/modules/shell/domain/commands.ts`, `board-switcher.ts`, `bottom-bar.ts`, `src/web/modules/shell/components/BottomBar.tsx`, `ShellContainer.tsx` |
| `src/shared/nav-items.test.ts` | Update the test name and exclusions at `:6`, `:14-15`, `:86-88`. `nav-items.ts` itself has no orchestrator or dashboard row. | Pages no longer exist. | |
| `src/shared/dispatch-lines.ts` | Remove `ORCHESTRATOR_RESUME_PREFIX` (`:5`), `ORCHESTRATOR_KICKOFF_LEAD` (`:6`), `DISPATCH_WAKE_PREFIX` (`:1`). Keep `HANDOFF_REQUEST_TITLE`, `HANDOFF_CANCEL_LINE`, `CONTINUE_LEADS`, `RESUME_PROBE_LINE`. | Removed lines are used only by `orchestrator-session.ts:5`, `supervisor-handoff.ts:7` (orchestrator resume prompt, `:124-128`) and `src/server/services/domain/orchestrator-wake.ts:1`. Kept lines serve loop handoff, supervisor continue, resume probe. | |
| `src/shared/decision-view.ts` (partial keep) | If the board policy form is rehomed, keep `refusalText` with the policy and session refusal codes (`:186-280`) and drop the orchestrator and decision codes. | The ONLY board policy editor today is the Command centre settings sheet: `src/web/modules/orchestrator/containers/PolicyContainer.tsx`, mounted by `SettingsSheetContainer.tsx`, reached by `settingsHash(board, "policy")`. Policy is a KEEP feature, so it needs a new home (for example the board settings page). | |
| `src/shared/running-group.ts` | Doc only: `isLoopCard` (`:28`) says "a ticket card that an orchestrator launched"; `launch` is also set by the blocked start. | | |

### Bucket: KEEP (mentioned for clarity)

| Path | Reason | Evidence |
|-|-|-|
| `src/shared/board-key.ts` | Boards are KEEP; only `defaultBoardPolicy` changes (EDIT row). | 281 importers |
| `src/shared/column-transitions.ts` | No orchestrator content; its "decision" words are watcher decisions. | importers: `src/server/store/board.store.ts`, `src/server/services/orchestration/card-move.ts`, `src/web/modules/board/**`, `src/web/modules/shell/domain/commands.ts` |
| `src/shared/nav-items.ts` | No orchestrator or dashboard entry. | `src/shared/nav-items.ts:17-62` |
| `src/shared/running-group.ts` | Loop and live-session helpers used by boot resume, supervisor, ship, dashboard. | `src/server/services/orchestration/supervisor-boot.ts:2`, `loop-report.ts`, `loop-progress-reader.ts` |
| `src/server/store/items.ts`, `mapping.ts`, `archive-store`, `review.store.ts`, `claude-sessions.ts` | No orchestrator field or method. | grep |
| `Card.launch`, `Card.startQueued`, `Card.dependsOn`, `Card.budgetWarning` | Written by non-orchestrator paths: `blocked-start.ts:112`, `group-launch.ts`, `supervisor-pass.ts` (`setGroupQueue`, `setBudgetWarning`). | `src/server/store/board.store.ts:4636-4669` |

### Store methods: callers outside the store (non-test)

| Method | Callers | Verdict |
|-|-|-|
| `setBoardOrchestrators`, `createOrchestratorCard` | `orchestrator-session.ts`, `src/server/test-support/supervised-session.ts` | DELETE (fix the test helper) |
| `replaceOrchestratorToken`, `revokeOrchestratorTokens`, `findOrchestratorToken` | `orchestrator-tokens.ts` | DELETE |
| `insertDecisionItem`, `getDecisionItem`, `answerDecisionItem`, `consumeDecisionItem`, `useProposalIndex`, `releaseProposalIndex` | `decision-items.ts`, `orchestrator-tickets.ts`, `orchestrator-sessions.ts` | DELETE |
| `listDecisionItems` | `routes/decisions.route.ts`, `orchestrator-sessions.ts`, `boards.ts:380` (attention count) | DELETE; `boards.ts` stops passing decisions |
| `setOrchestratorFields` | `orchestrator-groups.ts`, `orchestrator-cards.ts`, `orchestrator-tickets.ts`, `release-prep.ts`, `blocked-start.ts` | RENAME to launch-only; only `blocked-start.ts` stays |
| `setShipFlow` | `ship-flow.ts` | DELETE with ship flow |
| `listAllCards` | `boards.ts:404` | MERGE into `listCards` |
| `appendOrchestrationEvent`, `list*OrchestrationEvents` | see "Event kinds" | depends on the event log decision |

### Event kinds

No web code reads any event kind by name. The only web reader of the event log is the dashboard (`src/web/modules/dashboard/queries/orchestration-api.ts` via `GET /boards/:key/orchestration/events`, `src/server/routes/boards.route.ts:58`). The `orchestration` SSE channel (`src/server/routes/sse.route.ts:165`) only invalidates dashboard and decision queries on the web (`src/web/queries/board-snapshot-queries.ts:403`). The server listener (`src/server/bootstrap/index.ts:520`) only queues orchestrator wake reasons.

| Kind | Non-orchestrator emitter | Non-orchestrator reader after removal |
|-|-|-|
| `loop_gate` | `src/server/services/orchestration/loop-report.ts:32` | none |
| `supervisor_state` | `supervisor-registry.ts:141`, `floor-release.ts:117`, `session-release.ts:139`, `supervisor-record.ts:127` | none once the dashboard goes (`attention-queue.ts:51` only when `events` is passed) |
| `supervisor_action` | `supervisor-pass.ts:103,185`, `group-launch.ts:184`, `blocked-start.ts:120`, `supervisor-record.ts:62` | test helper only (`src/server/test-support/supervised-session.ts:228`) |
| `pr_state` | `supervisor-pass.ts:71` | none |
| `machine_wake` | `supervisor-pass.ts:229` | none (`orchestrator-wait.ts:43` goes) |
| `group_state` | `group-state-events.ts:36` (from `bootstrap/index.ts:518` and `supervisor-registry.ts`) | only its own dedupe read (`group-state-events.ts:27`, `lastGroupStateOf`); real consumer `orchestrator-wake.ts:67` goes |
| `tool_call` | none (`orchestrator.route.ts:101`) | none |
| `decision_raised`, `decision_answered` | none (`decision-items.ts:135,168`) | none |
| `intake_submitted` | none (`intake.ts:24`, `orchestrator-session.ts:479`) | none |

Finding: six kinds have non-orchestrator emitters, but after removal no kind has a reader. The log becomes write-only. Recommendation: delete the whole event log (table, store methods, types, SSE channel, `recordGroupState` and `src/server/services/domain/group-state.ts`, and the `append` calls in the loop supervisor files), and rewrite `src/server/test-support/supervised-session.ts:228` to assert on card session state instead. Fallback if the team wants a diagnostic log: keep the table and the six non-orchestrator kinds, drop `tool_call`, `decision_*`, `intake_submitted` from `ORCHESTRATION_EVENT_KINDS`, and drop only the dashboard route and SSE channel.

### Data migration

No `STORE_SCHEMA_VERSION` bump. A bump makes every older build refuse the DB (`assertSchemaOpenable`, `src/server/store/board-db.ts:600`), so a rollback would need the `.pre-boards` copy. None of the steps below needs it, and an older build re-creates what it misses: it runs `CREATE TABLE IF NOT EXISTS` for the three tables and `addOrchestratorsColumn()` for the column.

1. Tables (`src/server/store/board-db.ts`). Delete the three `CREATE TABLE` blocks (`:930-953`). Add `dropOrchestratorTables(db)` next to `purgeSentryItems`/`purgeSlackItems` (`:663`, `:672`) that runs `DROP TABLE IF EXISTS orchestration_events`, `orchestrator_tokens`, `decision_items` (keep `orchestration_events` if the fallback event log is chosen). Call it in the open-time `try` block at `:956-960`. Dropping `orchestrator_tokens` also removes every stored orchestrator token hash, so no old token can authenticate.
2. `boards.orchestrators` column: IGNORE, do not drop. Delete `addOrchestratorsColumn()` and stop naming the column in `upsertBoard`/`readBoards`. The `DEFAULT '[]'` keeps inserts valid, and an older build still reads its records after a rollback. A `ALTER TABLE boards DROP COLUMN orchestrators` is possible (the test at `src/server/store/board-db-orchestrators.test.ts:121` already runs it) but buys nothing.
3. `boards.policy` retired keys: narrow `mergedPolicy()` (`src/server/store/board-db.ts:265`) to the keys of `defaultBoardPolicy(key)` so `orchestratorModel`, `wakeMinutes` (and any other retired key) stop reaching the API and are cleaned on the next board write. Use `key in stored`, not `??`, because `loopModel` and `budgetPerGroup` hold `null` on purpose.
4. Card fields: in `hydrateFromParsed` (`src/server/store/board.store.ts:1194`) delete `createdByOrchestrator` and `ownerOrchestrator` from each loaded card, the same one-way pattern as `mode`/`planReady`. The rows lose them at the next persist; no forced write is needed.
5. Orchestrator session cards (`source: "orchestrator"`, minted by `createOrchestratorCard`, `src/server/store/board.store.ts:4814`): remove them at boot, AFTER their tmux sessions are killed (Upgrade behaviour). Do not strip them silently in `hydrateFromParsed`: that leaves the tmux session and its claude process running with nothing to find it, because no code sweeps orphan `dsp-` tmux sessions (only `uninstall.ts:141` lists them).

Test idea (unit, no tmux): new test file next to `src/server/store/board-db.test.ts`, using `isolateEnv()` and a raw `DatabaseSync(BOARD_DB_PATH)` like `src/server/store/board-db-orchestrators.test.ts:16-60`. Build a version 3 DB with the OLD shape: `boards` row with the `orchestrators` column set to two records and a policy holding `orchestratorModel: "opus"` and `wakeMinutes: 15`; one row each in `orchestrator_tokens`, `decision_items`, `orchestration_events`; a card `{ source: "orchestrator", ownerOrchestrator: "main", sessions: [{ tmuxSession: "dsp-SBX-1" }] }`; a ticket card with `createdByOrchestrator` and `ownerOrchestrator`. Then `await store.load()` and assert: it does not throw; `meta.schemaVersion` is still 3; the board loads and has no `orchestrators` key and no retired policy keys; the ticket card has neither orchestrator field; the three tables no longer exist in `sqlite_master`; an older-build style upsert (the SQL at `src/server/store/board-db-orchestrators.test.ts:101`) still succeeds. A second case runs the store removal method and asserts the orchestrator card is gone from `cards` after the persist.

### Upgrade behaviour

How an orchestrator session is named and recognised today:

- Name: same as any card, `"dsp-" + sessionName` where `sessionName` is the branch or `card.identifier` (`src/server/services/orchestration/start-session.ts:171,192`). The orchestrator card id is a normal minted identifier (`src/server/store/board.store.ts:4822`), so the tmux NAME alone cannot tell an orchestrator from a ticket.
- Recognition: (a) `card.source === "orchestrator"` (`src/shared/hidden-card.ts:5`); (b) `board.orchestrators[].cardId` (`src/server/services/orchestration/orchestrator-session.ts:926`); (c) `card.ownerOrchestrator`; (d) tmux env `DISPATCH_ORCHESTRATOR_TOKEN` (`src/server/services/domain/orchestrator-launch.ts:105`, read at `orchestrator-session.ts:938-941`). After the code removal only (a) is cheap and reliable, because it is in the persisted card blob.
- Stop never kills: a stopped orchestrator keeps its tmux shell (`orchestrator-session.ts:792`), so old installs can hold idle orchestrator tmux sessions as well as live ones.

Boot paths that relaunch or touch sessions (`src/server/bootstrap/index.ts`):

| Boot step | Line | Effect on an old orchestrator card today | After removal if the card is left in the store |
|-|-|-|-|
| `store.load()` | `:398` | loads it (hidden) | loads it, VISIBLE on the board once `isHiddenCard` is gone |
| `reconcileSessions()` | `:416` (`src/server/bootstrap/reconcile.ts:54`) | iterates every card with a tmux name, marks dead ones lost, re-registers the hook token, adopts the ttyd | same; the orchestrator claude keeps posting hooks with a valid token |
| `stopDoneCardsOnUpgrade()` | `:417` | skips it (`listCards` hides it, and it is not Done) | skips it |
| `settleTransientRecords()` | `:422` | settles `starting`/`stopping` records | removed with `orchestrator-session.ts` |
| `setPaneSink(supervisePane)` | `:490` | supervises the live pane (wake, handoff) | treats it as a normal loop pane: may type continue lines into it |
| `resumeLostAtBoot()` | `:540` (`src/server/services/orchestration/supervisor-boot.ts:55` uses `listCards`) | skips it (hidden) | RELAUNCHES it as a plain claude session if it is lost, in In progress, and the board supervisor is on |
| `relaunchStaleTokenSessions()` | `:543` (`orchestrator-session.ts:923`) | relaunches a live orchestrator whose token is stale | removed |

So leaving the card in the store is not safe: removing `isHiddenCard` turns it into a normal card that boot resume and the pane supervisor drive.

Options:

| Option | What | Where | Cost | Risk |
|-|-|-|-|-|
| H1. Kill and remove (recommended) | One-time boot step: for every card with `source === "orchestrator"`, kill each session's tmux with `killSessionProcesses()` (`src/server/services/orchestration/cleanup.ts:29`, also kills the ttyd and continues a paused pid), then remove the cards through one new store method. Idempotent by data: with no such card left it is a no-op, so it needs no meta flag (unlike `doneStopApplied`). | Function beside `stopDoneCardsOnUpgrade` in `src/server/services/orchestration/done-stop.ts`; call it in `src/server/bootstrap/index.ts` after `store.load()` (`:398`) and BEFORE `reconcileSessions()` (`:416`), so reconcile never re-registers the hook token or adopts the ttyd. | about 20 lines plus one store method | The user loses an in-flight orchestrator turn. That is the point of the ticket. Kill before remove, so a crash between the two retries on the next boot. |
| H3. Remove only, leave tmux alone | Drop the cards in `hydrateFromParsed` or the same store method, never kill. `adoptAndSweep` (`src/server/adapters/ttyd.ts:336-356`) kills the orphan ttyd because it is no longer a candidate. | store only | smallest | The tmux session and its claude process stay alive with no owner (memory on an 8 GB machine), its MCP server answers 404 or fails, and nothing ever cleans it up except `dispatch uninstall`. |
| H2. Keep cards hidden | Keep `hidden-card.ts` and every filter forever. | no migration | none now | Dead code stays in 23 files, the tmux sessions still run, and `resumeLostAtBoot` stays safe only by accident. |

Recommendation: H1. Log one line per killed session, the same style as `[done-stop]`. A failed kill logs and still removes the card, because a card that stays would be relaunched by `resumeLostAtBoot`.

Test idea (timing, real tmux): extend the pattern of `src/server/bootstrap/boot-resume-tmux.test.ts` (uses `isolateTmuxEnv()` and the fake claude TUI). Start a real tmux session `dsp-SBX-1`, persist a card `{ source: "orchestrator", column: "in_progress", sessions: [{ tmuxSession: "dsp-SBX-1" }] }` on a board with `supervisor: "on"`, plus one normal lost In progress card. Run the retire step, `reconcileSessions()`, then `resumeLostAtBoot()`. Assert: `dsp-SBX-1` no longer exists in `listSessions()`; the orchestrator card is gone from the store and from `board.db`; the normal card was resumed as before; a second run of the retire step changes nothing. Add the file to `TIMING_FILES` in `scripts/run-tests.mjs`.

## 9. Web (`src/web/`)

Scope: `src/web/` only. Read only, no file changed. Layer rules from the repo `CLAUDE.md` apply: a route renders one view, query hooks only in containers, a module `index.ts` exports only views and `queryOptions`, a `<subject>.test.ts` sits next to every domain and `*-queries.ts` file.

### Decisions the implementer must take first

| # | Decision | Evidence | Recommendation |
|:-|:-|:-|:-|
| W1 | Board policy editor lives only in the orchestrator module. The ticket keeps "policy". | `src/web/modules/orchestrator/containers/PolicyContainer.tsx:28`, `src/web/modules/orchestrator/components/PolicyForm.tsx:68-195`, `src/web/modules/orchestrator/queries/orchestrator-api.ts:144-150` (PUT `/api/boards/:key/policy`). No policy UI in `src/web/modules/boards/` (grep for `policy` finds nothing there). | MOVE, do not delete: `PolicyForm.tsx`, `TextField.tsx`, `SelectField.tsx`, `PolicyContainer.tsx`, `domain/policy-form.ts` (+ test), `domain/orchestrator-models.ts` (+ test), `saveBoardPolicy`, `savePolicyMutationOptions`/`useSavePolicyMutation`, `boardRecordQueryOptions` into `src/web/modules/boards/` and render it on the board settings page (`BoardSettingsView`). Drop orchestrator only fields from the form: Orchestrator model, Handoff percent, Hard handoff percent, Wake timer, Roadmap approval, Ship rights, Budget per group, Budget warning, Supervisor switch (cross-check with server map which policy fields survive). Keep loop fields: Loops at once, Free memory floor, Swap ceiling, Loop model, Group playbook, Messages from other sessions, At a usage limit. The `centre-model` import `actionErrorCopy` (`PolicyContainer.tsx:9`) must move or be inlined. |
| W2 | Group card cost line in card detail reads the orchestration summary. | `src/web/modules/detail/containers/DetailPanelContainer.tsx:172-175` and `:596`, `src/web/queries/orchestration-summary-api.ts:9` (GET `/api/boards/:key/orchestration`). | If the server drops the orchestration summary (expected), delete the cost line: `group-cost-line.ts` (+ test), `orchestration-summary-*` (3 files), the `costLine` prop on `PanelHeader.tsx:58,85,134-136`. If the server keeps it, `orchestrationKey` must move out of `attention-actions-queries.ts` first. |
| W3 | `orchestrationKey` is defined in `src/web/queries/attention-actions-queries.ts:18` and imported by `src/web/queries/board-snapshot-queries.ts:20` and `src/web/queries/orchestration-summary-queries.ts:3`. | see left | With W2 = delete, remove `orchestrationKey`, `orchestrationKeyOf`, `refreshOrchestration` and the `orchestration` SSE listener together (see SSE section). |
| W4 | The "needs you" count has no home after removal. | `src/web/modules/shell/containers/ShellContainer.tsx:418-428` builds it from `buildAttentionQueue` with open decisions (`useOpenDecisionsQuery`, `:182`). It feeds the sidebar orchestrator badge, the bottom bar Orchestrator badge and the collapsed Boards rail label and dot (`AppSidebar.tsx:74,149-150`). Attention kinds include loop states (`needs_input`, `permission_prompt`, `resume_failed`, `usage_stop`), not only decisions (`src/shared/attention-queue.ts:12-22`). The only UI that answers these items (reply, resume loop, retry resume, answer decision) is in the two deleted modules plus `src/web/components/attention/`. | Simplest: drop `needsYouCount` and the decisions query from the shell; the Boards rail dot then shows live loops only (`boardsRailDot(loops, 0)`). Open question for Yash: loops waiting at needs_input lose their dashboard reply box; the card detail terminal is the remaining way to answer. |

### Whole module deletes

| Path | Action | Reason and evidence |
|:-|:-|:-|
| `src/web/modules/dashboard/` (all 54 files) | DELETE | Only outside imports: `src/web/routes/boards.$key.dashboard.{-$id}.lazy.tsx:2`. Private query files `queries/orchestration-api.ts` (GET `/api/boards/:key/orchestration/events`) and `queries/orchestration-queries.ts` go with it. |
| `src/web/modules/orchestrator/` (all files except the W1 move set) | DELETE | Only outside imports: `src/web/routes/__root.tsx:78-82` (lazy `CentreHeaderView`) and `src/web/routes/boards.$key.orchestrator.{-$id}.lazy.tsx:2`. Also `tests/e2e/scenario-LOCAL-104-centre.e2e.ts:10` (outside `src/web`). Includes the settings sheet (`SettingsSheet.tsx`, `SettingsSheetContainer.tsx`, Orchestrators tab `OrchestratorsTable.tsx`, `ExtraFormDialog.tsx`, `MoveGroupsDialog.tsx`, `OverrideFields.tsx`, `domain/override-form.ts`, `domain/ownership.ts`). |
| `src/web/components/attention/` (`AttentionCard.tsx`, `AttentionItemCard.tsx`, `DecisionCard.tsx`, `ReplyField.tsx`) | DELETE | Only users: `src/web/modules/dashboard/components/AttentionQueueSection.tsx:2-4` and `src/web/modules/orchestrator/components/BranchTile.tsx:11`. |

Shared web pieces the deleted modules used that stay alive (other users found): `accounts-queries`, `usage-thresholds-queries`, `system-memory-queries`, `board-list-queries`, `playbook-picker-queries`, `GroupProgressBar`, `badges/SessionLamp`, every `components/ui/*` primitive they import.

### Routes

| Path | Action | Detail |
|:-|:-|:-|
| `src/web/routes/boards.$key.orchestrator.{-$id}.tsx` | DELETE | Search schema for `settings` and `view` tabs from `src/shared/orchestrator-settings.ts`. |
| `src/web/routes/boards.$key.orchestrator.{-$id}.lazy.tsx` | DELETE | Renders `CentreView`. |
| `src/web/routes/orchestrator.{-$id}.tsx` | DELETE | Legacy redirect to the keyed orchestrator route. |
| `src/web/routes/boards.$key.dashboard.{-$id}.tsx` | DELETE | Only `pendingMs`. |
| `src/web/routes/boards.$key.dashboard.{-$id}.lazy.tsx` | DELETE | Renders `DashboardView`. |
| `src/web/routes/dashboard.{-$id}.tsx` | DELETE | Legacy redirect to the keyed dashboard route. |
| `src/web/routes/__root.tsx` | EDIT | Remove the `orchestrator:` entry of `PAGE_HEADER_VIEWS` (lines 78-82). Nothing else. |
| `src/web/routes/boards.$key.index.tsx` | EDIT | Remove `panel` and `tab` from `searchSchema` (lines 6-10), the `beforeLoad` legacy redirect (lines 18-28) and the `legacyPanelRedirect` import (line 3). Keep `split` and `dir`. `z.looseObject` keeps any stray `panel` param harmlessly. |
| `src/web/routeTree.gen.ts` | REGENERATE | Tracked in git, ignored by eslint and oxlint. Generated only by the `tanstackRouter` Vite plugin (`vite.config.ts:15-21`) during `npm run dev` or `npm run build:web` (`vite build`). There is no `tsr` CLI installed. `npm run typecheck` fails until it is regenerated, because it imports the deleted route files. |

### Old URL behaviour (derived, assuming `src/shared/route.ts` drops both pages)

Precondition: the shared map removes `"dashboard"` and `"orchestrator"` from `PAGES` and `KEYED_PAGES` and from the `child ===` test in `parseBoardsPath` (`src/shared/route.ts:20-21,27-28,65`). No 404 page exists: unmatched paths hit `RootNotFound` (`__root.tsx:287-296`), which navigates with `replace` to `notFoundTarget(pathname)`.

| Old URL | Path through code | Lands on |
|:-|:-|:-|
| `/orchestrator`, `/orchestrator/x` | no route, `notFoundTarget`, `parseRoute` sees unknown page, returns board, `/board` | `/board` route redirects to `/boards/<current board>` |
| `/dashboard`, `/dashboard/x` | same | `/boards/<current board>` |
| `/boards/K/orchestrator[/x]` | no route, `parseBoardsPath` falls through to `{ page: "board", board: K }` | `/boards/K` |
| `/boards/K/dashboard[/x]` | same | `/boards/K` |
| `/boards/K?panel=orchestrator&tab=policy` | matches `/boards/$key/`; redirect removed | board K renders, stray params stay in the URL |
| Remembered hash `#/orchestrator` or `#/boards/K/dashboard` in storage | `initialHash` in `src/web/main.tsx:38` re-parses it | `#/board` or `#/boards/K` |
| `/orchestrator?settings=policy` links built by `settingsHash` | only caller is `src/web/modules/dashboard/domain/attention-rows.ts:190` (deleted) | n/a |

If `src/shared/route.ts` is not edited, `/orchestrator` still ends at `/board`, but `/boards/K/orchestrator` ends at `/board` and so on the current board, not K. Edit the shared file.

### Shell (`src/web/modules/shell/`)

| Path | Action | Detail |
|:-|:-|:-|
| `src/web/modules/shell/components/SidebarOrchestratorRow.tsx` | DELETE | "Orchestrator" / "Add orchestrator" sub row. Only user `SidebarBoards.tsx:20,91-97`. |
| `src/web/modules/shell/components/SidebarDashboards.tsx` | DELETE | "Dashboards" group. Users `AppSidebar.tsx:23-26,182-185`, `ShellFrame.tsx:10`. |
| `src/web/modules/shell/domain/sidebar-orchestrator.ts` (+ `sidebar-orchestrator.test.ts`) | DELETE | Only users `ShellContainer.tsx:76,428`, `SidebarBoards.tsx:18`, `SidebarOrchestratorRow.tsx:15`. |
| `src/web/modules/shell/components/SidebarBoards.tsx` | EDIT | Remove `orchestrator`, `orchestratorActive`, `onOpenOrchestrator` from `SidebarBoardsData` and props, the `SidebarOrchestratorRow` child of `SidebarBoardRow` (lines 91-97) and the two imports. Board rows and "Create board" stay. |
| `src/web/modules/shell/components/AppSidebar.tsx` | EDIT | Remove `dashboards` and `hasMainOrchestrator` props, `SidebarDashboards` import and JSX (182-185), collapsed rail `NavRow page="orchestrator"` (153-166) and `NavRow page="dashboard"` (167-175), `orchestratorRailLabel` import. Line 74 `needsYou` comes from `boards.orchestrator`; replace per W4. |
| `src/web/modules/shell/components/ShellFrame.tsx` | EDIT | Remove `dashboards`, `hasMainOrchestrator`, `needsYouCount` props, the `SidebarDashboardsData` import, the `onOpenOrchestrator` wrapper (107-110), the `dashboards` wrapper (112-118), and `needsYouCount` passed to `BottomBar` (153). |
| `src/web/modules/shell/containers/ShellContainer.tsx` | EDIT | Remove imports `buildAttentionQueue` (25), `dashboardItems` (70), `sidebarOrchestrator` (76), `useOpenDecisionsQuery` (85), `useStartOrchestratorMutation` (99). Remove `decisions` (182), `dashboardRows` and `boardHasMain` (192-200), `openDashboard` (242-247), `boardRecord`, `startMutation`, `startOrchestrator` (275-290), `needsYouCount` and `orchestrator` (418-428), `PAGE_TITLES` entries `dashboard` and `orchestrator` (151-152, compile forced once `Page` shrinks), `startOrchestrator` in the palette ctx (487), last two `buildCommands` args (492-493), `orchestrator*` fields in `boards` (533-535), `dashboards` and `hasMainOrchestrator` props (537-538), `needsYouCount` prop (560). |
| `src/web/modules/shell/components/BottomBar.tsx` | EDIT | Remove `needsYouCount` prop, `badged` logic and the `Badge` (41, 48-50, 65-69). Change `grid-cols-5` to `grid-cols-4` (34). |
| `src/web/modules/shell/domain/bottom-bar.ts` (+ `bottom-bar.test.ts:5-8`) | EDIT | Remove the `{ label: "Orchestrator", page: "orchestrator" }` slot (13). |
| `src/web/modules/shell/components/NavIcon.tsx` | EDIT | Remove `dashboard: Gauge` and `orchestrator: Network` (37-38) and the `Gauge`, `Network` imports. Compile forced by `Record<Page, ...>`. |
| `src/web/modules/shell/domain/board-switcher.ts` (+ `board-switcher.test.ts:3,6,68-160`) | EDIT | Delete `hasMainOrchestrator` and `dashboardItems` (33-49). Keep `switcherItems`, `attentionLabel`, `liveText`. `attentionLabel` stays used by `SidebarBoardRow.tsx:48` after `SidebarOrchestratorRow` goes. |
| `src/web/modules/shell/domain/board-title.ts` (+ `board-title.test.ts:24,27`) | EDIT | Remove `"dashboard"` and `"orchestrator"` from `BOARD_PAGES` (11-12). |
| `src/web/modules/shell/domain/commands.ts` (+ `commands.test.ts:50,68,296-317,376-418`) | EDIT | Remove `startOrchestrator` from `CommandContext` (39), the `hasMainOrchestrator` and `canStartOrchestrator` params (71-72), "Go to Dashboard" (106-108), "Open orchestrator" (122-126), "Start orchestrator" (127-135), and fix the TSDoc on lines 62-64. |
| `src/web/modules/shell/domain/rail-label.ts` (+ `rail-label.test.ts:8,44-53`) | EDIT | Delete `orchestratorRailLabel` (25-33). `boardsRailLabel` and `boardsRailDot` keep their `needsYou` param or drop it per W4. |
| `src/web/modules/shell/components/NavRow.tsx`, `SidebarBoardRow.tsx`, `CommandPalette.tsx`, `views/ShellView.tsx`, `index.ts` | KEEP | No orchestrator reference. |

### Detail module (`src/web/modules/detail/`)

| Path | Action | Detail |
|:-|:-|:-|
| `src/web/modules/detail/components/OrchestratorField.tsx` | DELETE | "Orchestrator" select on card detail. Only user `OrchestratorFieldContainer.tsx:9`. |
| `src/web/modules/detail/containers/OrchestratorFieldContainer.tsx` | DELETE | Only user `DetailPanelContainer.tsx:120,523-529`. |
| `src/web/modules/detail/domain/orchestrator-field.ts` (+ `orchestrator-field.test.ts`) | DELETE | Only user the container above. |
| `src/web/modules/detail/domain/group-cost-line.ts` (+ `group-cost-line.test.ts`) | DELETE (W2) | Only user `DetailPanelContainer.tsx:100,596`. |
| `src/web/modules/detail/containers/DetailPanelContainer.tsx` | EDIT | Remove `useOrchestrationSummaryQuery` import and call (49, 172-175), `groupCostLine` import and `costLine` prop (100, 596), `OrchestratorFieldContainer` import and JSX block (120, 523-529). |
| `src/web/modules/detail/components/PanelHeader.tsx` | EDIT (W2) | Remove the `costLine` prop and its render (58, 85, 134-136). |
| `src/web/modules/detail/queries/detail-api.ts` (+ `detail-queries.test.ts:13,279-306`) | EDIT | Delete `SetCardOrchestratorResult` and `setCardOrchestrator` (152-179). |
| `src/web/modules/detail/queries/detail-queries.ts` | EDIT | Delete the `setCardOrchestrator` import (23) and `useSetCardOrchestratorMutation` (165-190). |
| `src/web/modules/detail/domain/pause-copy.ts` | KEEP, mention | Loop pause and frozen copy, not orchestrator. Imports `FROZEN_RELAUNCH_MINUTES` from `src/shared/orchestrator-limits.ts` (line 6); that constant must survive or move. |
| `src/web/modules/detail/domain/blocked-by-field.ts` (+ `blocked-by-field.test.ts:26`) | KEEP, mention | Uses `isHiddenCard` from `src/shared/hidden-card.ts` (`source === "orchestrator"`). If the server stops making orchestrator cards, the filter becomes a no op; keep or simplify together with the shared file. |

### Shared web queries (`src/web/queries/`)

| Path | Action | Detail |
|:-|:-|:-|
| `src/web/queries/attention-actions-api.ts` | DELETE | After the module deletes, the only remaining user is `ShellContainer.tsx:85` (`useOpenDecisionsQuery`), removed per W4. Calls GET `/api/decisions`, POST `/api/decisions/:id/answer`, POST `/api/sessions/:cardId/input`, POST `/api/sessions/:cardId/resume-loop`, POST `/api/cards/:id/resume`. |
| `src/web/queries/attention-actions-queries.ts` (+ test) | DELETE after W3 | Holds `orchestrationKey` (18) used by `board-snapshot-queries.ts:20`; remove that use first. |
| `src/web/queries/orchestration-summary-api.ts`, `orchestration-summary-queries.ts` (+ test) | DELETE (W2) | Remaining user only `DetailPanelContainer.tsx:49`. |
| `src/web/queries/orchestrator-start-api.ts`, `orchestrator-start-queries.ts` (+ test) | DELETE | Only user `ShellContainer.tsx:99,276`. |
| `src/web/queries/board-snapshot-queries.ts` (+ `board-snapshot-queries.test.ts:23,338-360`) | EDIT | Remove `orchestrationKey` import (20), `orchestrationKeyOf` (194-204), `refreshOrchestration` (273-274) and its two calls (326, 357), the `orchestration` named event listener (403-407). Keep `missedFrames` only if something else still reads it. |

### SSE and event handling

Only one listener: `src/web/queries/board-snapshot-queries.ts:403-407` listens to the `orchestration` named event on `/api/stream` and invalidates the `["orchestration", board]` query prefix. The poll fallback (`:326`) and reconnect (`:357`) also invalidate that prefix. No other `EventSource` or `addEventListener` in `src/web/` reacts to orchestrator events. Remove with W3. The server map should drop the `orchestration` SSE frame.

### Other modules

| Path | Action | Detail |
|:-|:-|:-|
| `src/web/modules/settings/components/CrossSessionInboundSection.tsx` | EDIT | Copy on lines 87-90 names "Roadmap Loop and orchestrator sessions" and "the board policy". Drop "and orchestrator". Keep the board policy mention only if W1 keeps `crossSessionInbound` on the policy form. |
| `src/web/modules/settings/containers/CrossSessionInboundContainer.tsx`, `src/web/modules/settings/queries/settings-api.ts` | KEEP | Global cross session setting, not orchestrator. |
| `src/web/modules/pull-requests/domain/pr-review.ts` | KEEP, mention | Imports `ORCHESTRATOR_MODELS` from `src/shared/orchestrator-models.ts` (lines 10, 15, 235) for the review model list. The shared file must survive (a rename is fine). |
| `src/web/modules/playbooks/` | KEEP | No web reference to the Board Orchestrator playbook. It is seeded on the server (`src/server/services/infra/playbooks.ts`); the page lists whatever the server returns. Server map removes it. |
| `src/web/modules/inbox/` | KEEP | Decisions never render in the Inbox. Rows are only `kind: "card"` (Inbox column cards) and `kind: "item"` (`src/web/modules/inbox/domain/inbox-rows.ts:33-47`); no decisions import. |
| `src/web/modules/board/` | KEEP | No orchestrator badge, owner or supervisor UI. Group cards stay: `CardView.tsx:131`, `GroupPrRow.tsx:11`, `BoardContainer.tsx:246`, `drag-selection.ts:38`. |
| `src/web/modules/card-actions/` | KEEP | Start and group start dialogs have no orchestrator reference. |
| `src/web/components/ui/side-panel.tsx` | EDIT (optional cleanup) | `placement="inline"` is used only by `src/web/modules/orchestrator/containers/CentrePaneContainer.tsx:81`. Detail uses `overlay` (`DetailPanelContainer.tsx:545`). The inline branch (98-125) and the `centre-pane-width` token become dead. |
| `src/web/styles/tokens.css` | EDIT (optional, with side-panel) | Remove the `centre-pane-width` token (line 203). |

### Server endpoints the web stops calling (for the server map to cross-check)

| Endpoint | Former web caller |
|:-|:-|
| GET `/api/boards/:key/orchestrators` | `src/web/modules/orchestrator/queries/orchestrator-api.ts:68` |
| POST `/api/boards/:key/orchestrators` (add main, add extra) | `orchestrator-api.ts:83,157`, `src/web/queries/orchestrator-start-api.ts:44-53` |
| POST `/api/boards/:key/orchestrators/:id/start`, `/stop`, `/resume` | `orchestrator-api.ts:96`, `orchestrator-start-api.ts:58` |
| PATCH `/api/boards/:key/orchestrators/:id` (policy override, scope) | `orchestrator-api.ts:165,182` |
| GET `/api/boards/:key/orchestration/events` | `src/web/modules/dashboard/queries/orchestration-api.ts:17` |
| GET `/api/boards/:key/orchestration` (summary) | `src/web/queries/orchestration-summary-api.ts:5` (dead only with W2 = delete) |
| GET `/api/decisions?board=&state=` | `src/web/queries/attention-actions-api.ts:15` |
| POST `/api/decisions/:id/answer` | `attention-actions-api.ts:59` |
| POST `/api/sessions/:cardId/input` | `attention-actions-api.ts:71` |
| POST `/api/sessions/:cardId/resume-loop` | `attention-actions-api.ts:81` |
| PUT `/api/boards/:board/cards/:id/orchestrator` | `src/web/modules/detail/queries/detail-api.ts:163` |
| SSE named event `orchestration` on `/api/stream` | `src/web/queries/board-snapshot-queries.ts:403` |

Still called after removal (not dead): POST `/api/cards/:id/resume` (`src/web/queries/cards-api.ts:393`), POST `/api/cards/:id/terminal` (`src/web/modules/detail/queries/detail-api.ts:12`), PUT `/api/boards/:key/policy` (kept if W1 moves the form).

### Visible UI changes

| Screen | Change |
|:-|:-|
| Sidebar | "Dashboards" group gone; the "Orchestrator" / "Add orchestrator" sub row under the selected board gone; collapsed rail loses the Orchestrator and Dashboards icons; the Boards rail dot and spoken label lose the needs-you count (W4). Board list, "Create board" stay. |
| Board | No change, except `?panel=orchestrator` links no longer jump to the Command centre. |
| Card detail | The "Orchestrator" assignment select is gone; group cards lose the "Cost x of y" line in the header (W2). |
| Settings | Cross session messages description drops the orchestrator wording. Board settings page gains the policy form if W1 moves it there. |
| Command palette | "Go to Dashboard", "Open orchestrator", "Start orchestrator" gone. Board switch, create board, Go to pages stay. |
| Bottom bar (phone) | Orchestrator slot and its badge gone; four slots: Today, Inbox, New ticket, Board. |
| Page header | Command centre header button (`CentreHeaderView`) gone; page titles "Dashboard" and "Orchestrator" no longer exist. |

### Breakage outside `src/web/` caused by these deletes

| Path | Why |
|:-|:-|
| `tests/e2e/scenario-LOCAL-104-centre.e2e.ts` | Imports `centreGraph` from the deleted orchestrator module (line 10). |
| `tests/e2e/scenario-LOCAL-93-orchestrated.e2e.ts` | Drives the orchestrated dashboard flow. |
| `tests/visual/bottom-bar.spec.ts`, `tests/visual/visual.spec.ts` | Reference the orchestrator or dashboard URLs and the five slot bottom bar. |
| `scripts/check-token-gates.allowlist` | Lines 17-19, 160-162, 175-177 name deleted files; line 89 names the side panel inline width if that is cleaned. |
| `scripts/check-doc-drift.mjs` | Lines 215-217, 248-249 name deleted web test and source files (PolicyForm and policy-form paths change if W1 moves them). |
| `src/shared/route.ts`, `src/shared/route.test.ts`, `src/shared/nav-items.test.ts`, `src/shared/route-from-match.test.ts` | Drop the two pages (see Old URL behaviour). |
| `src/shared/orchestrator-settings.ts` (+ test) | Web users all deleted: routes, orchestrator module, `dashboard/domain/attention-rows.ts`. Delete. |
| `src/shared/orchestrator-models.ts`, `src/shared/orchestrator-limits.ts`, `src/shared/hidden-card.ts` | Still needed by kept web code (`pr-review.ts`, `pause-copy.ts`, `blocked-by-field.ts`) and by W1 policy fields. |

## 10. Tests, visual baselines, scripts, docs and test support

Scope: `tests/e2e/**`, `tests/visual/**`, `scripts/**`, docs and help text, the Board Orchestrator playbook and `src/server/test-support/**`. Read only. Every path below exists at the time of writing. A path with `*` or `{a,b}` is a glob.

Term rule: `src/server/services/orchestration/` is the session start saga folder. It stays. A hit on "orchestration" in a folder path is not a removal target.

### 0. Cross-agent dependencies (decide these first)

| Id | Fact | Evidence | Verdicts that depend on it |
|-|-|-|-|
| X1 | `card.launch` is set only by orchestrator paths. `isLoopCard` is `source === "group" or launch !== undefined`. | `src/shared/running-group.ts:28`, `src/server/services/orchestration/orchestrator-cards.ts:112`, `src/server/services/orchestration/blocked-start.ts:113` | Pause (user and memory governor), session release, engine close, loop progress. `pausable` refuses "not a loop" (`src/server/services/orchestration/pause-card.ts:83`). After the removal only user groups (`POST /api/cards/group`, `src/server/routes/cards.route.ts:465`) are loop cards, unless the server agent sets `launch` on a user start. |
| X2 | The ship flow is reachable only through `/api/orchestrator/groups/:cardId/ship`. | `src/server/bootstrap/mcp-tools.ts:353`, importers of `src/server/services/orchestration/ship-flow.ts` | LOCAL-109, 136, 153, 171, 95-no-loop-ship, and the ship half of 151, 172. |
| X3 | `GET /api/boards/:key/orchestration/events` lives in `src/server/routes/boards.route.ts:58`. The supervisor writes these events (`src/server/services/orchestration/supervisor-pass.ts`). Its only web reader is the dashboard. | `src/web/modules/dashboard/queries/orchestration-api.ts` | `sb.orchestrationEvents` (`tests/e2e/harness/sandbox.ts:518`) and `writeRunLog` (`tests/e2e/harness/board-reads.ts:32`). Surviving readers: LOCAL-99, 110, 152, 159 (both), 170, 180, 197, 201. If the route goes, these need another evidence source. |
| X4 | `PUT /api/boards/:key/policy` uses `z.strictObject`. | `src/server/routes/board-policy.route.ts:31` | If `orchestratorModel`, `groupPlaybook`, `roadmapApproval`, `shipRights`, `budgetPerGroup` or `wakeMinutes` leave the schema, every scenario that sends them gets a 400. Senders that survive: LOCAL-99, 110, 152, 159 (both), 163, 166, 170, 197, 201, and `tests/visual/seed.mjs` (direct SQL, not the route). |
| X5 | Decision items are not orchestrator only. Accounts raise a login decision with `orchestratorId: "dispatch-accounts"`. | `tests/e2e/scenario-LOCAL-159-account-login-decision.e2e.ts:490` | Keep `src/server/routes/decisions-route.test.ts` in `TIMING_FILES` unless the server agent deletes it. |
| X6 | The seeded playbook is an inline constant, not a file. Existing installs already hold ~/.dispatch/playbooks/board-orchestrator.md and its slug in the seeded record file. | `src/server/services/infra/playbooks.ts:85`, `:352`, `:387` (retired hashes) | Fate of `src/server/test-support/fixtures/playbooks/board-orchestrator-v450.md` (section 5). |
| X7 | The Release playbook text assumes the orchestrator ("After the orchestrator tells you the bump pull request merged"). | `src/server/services/infra/playbooks.ts:340` | Release playbook copy, README Playbooks list, user guide "Release". |

### 1. `tests/e2e/**`

Rewrite path for a surviving behaviour: start the card through the user route, as LOCAL-163, 166 and 170 already do (`POST /api/cards/:id/start`), and the supervisor still acts on it. For a behaviour gated on a loop card (X1), start a user group with `POST /api/cards/group` (`src/server/routes/cards-schemas.ts:199`: a title and at least two distinct `memberIds`, optional `playbook` and `extraDirection`, answer 202). LOCAL-110 needs three loops, so it needs three groups of two tickets, unless the server agent sets `launch` on a user start. Pause and resume through `POST /api/cards/:id/pause` and `/unpause` (`src/server/routes/cards.route.ts:222`, `:228`).

#### 1a. Scenarios

| Path | Verdict | Must survive? | Reason | Evidence |
|-|-|-|-|-|
| `tests/e2e/scenario-LOCAL-93-orchestrated.e2e.ts` | DELETE | No | Whole scenario is an orchestrated board driven by orchestrator tool replay. The supervisor parts (handoff, usage stop, sleep) keep unit coverage in `TIMING_FILES`. | Imports `tests/e2e/fixtures/scenario-1/orchestrator.ts`, `tests/e2e/fixtures/scenario-1/group-loops.ts`, `tests/e2e/fixtures/scenario-1/limit-menu.ts` |
| `tests/e2e/scenario-LOCAL-93-parity.e2e.ts` | EDIT | Yes | `PIXEL_ATTRIBUTION` names removed UI. `/board`: drop "LOCAL-91: Add orchestrator button", keep LOCAL-75. `/playbooks`: reword to the playbooks still seeded since v4.2.0 (Roadmap Loop, Release). v4.2.0 had no orchestrator route, so `REMOVED_ROUTES` needs no change. | Lines 48 to 51; `git show v4.2.0:src/web/routeTree.gen.ts` has no `/dashboard` or `/orchestrator` |
| `tests/e2e/scenario-LOCAL-93-upgrade.e2e.ts` | KEEP | Yes | No orchestrator use. | No hit |
| `tests/e2e/scenario-LOCAL-95-no-loop-ship.e2e.ts` | DELETE | No | Ships a group through `start_ship` from orchestrator replay (X2). | `tests/e2e/fixtures/scenario-4/orchestrator.ts` |
| `tests/e2e/scenario-LOCAL-95-wake.e2e.ts` | DELETE | No | Tests orchestrator wake. | `tests/e2e/fixtures/scenario-5/orchestrator.ts` |
| `tests/e2e/scenario-LOCAL-99-resume-latest.e2e.ts` | EDIT | Yes | Resume of the newest conversation. Only hits: policy fields (X4) and `writeRunLog` (X3). | Line 120 |
| `tests/e2e/scenario-LOCAL-103-intake-judgment.e2e.ts` | DELETE | No | Orchestrator intake judgment. | `tests/e2e/fixtures/scenario-6/orchestrator.ts` |
| `tests/e2e/scenario-LOCAL-104-centre.e2e.ts` | DELETE | No | Command centre plan and approval. | `tests/e2e/fixtures/scenario-7/orchestrator.ts` |
| `tests/e2e/scenario-LOCAL-109-ship-order.e2e.ts` | DELETE | No | Ship order through `start_ship` and orchestrator `start_card` and `create_group` (X2). | Lines 311 to 356 |
| `tests/e2e/scenario-LOCAL-110-memory-pause.e2e.ts` | REWRITE | Yes (memory pause) | Starts three loops with the orchestrator token through `/api/orchestrator/cards/:id/start`, then asserts governor pause and resume events. Start the loops as user groups (X1). Drop the orchestrator record, token and policy fields. Depends on X3 for the event asserts. | Lines 165, 185 to 199, 252 |
| `tests/e2e/scenario-LOCAL-136-user-started-ship.e2e.ts` | DELETE | No | The behaviour under test is `start_ship` (X2). | Line 242 |
| `tests/e2e/scenario-LOCAL-150-feature-scope.e2e.ts` | DELETE | No | Feature orchestrator scope. | Lines 73 to 226 |
| `tests/e2e/scenario-LOCAL-151-engine-close.e2e.ts` | DELETE, optional REWRITE | Partly | Engine close by the supervisor survives for user groups, but the scenario starts the loop with orchestrator `start_card` and ends with `start_ship` (X1, X2). Rewrite only the engine close half on a user group if the server keeps engine close. | Lines 240, 346, 478 |
| `tests/e2e/scenario-LOCAL-152-limit-account-move.e2e.ts` | REWRITE | Yes (account limit move) | Three tests. Each runs `startOrchestrator` and orchestrator `start_card` with "PRD + Ralph Loop". Replace with a user start, or a user group if the move is loop gated (X1). `src/server/services/orchestration/supervisor-limit.ts` reads `ownerPolicy` (orchestrator override), so confirm with the server agent. Depends on X3, X4. | Lines 182, 234, 276 to 310, 405, 496, 543 |
| `tests/e2e/scenario-LOCAL-153-unit-branch-ship.e2e.ts` | DELETE | No | Roadmap group ships through `start_ship` (X2). | Lines 207 to 409 |
| `tests/e2e/scenario-LOCAL-159-account-login-decision.e2e.ts` | REWRITE | Yes (account login decision) | Login decision and its answer survive (X5). Replace `startOrchestrator` and the orchestrator `start_card` at line 357 with a user start. Depends on X3, X4. | Lines 222, 274, 314 to 357, 490 |
| `tests/e2e/scenario-LOCAL-159-managed-default.e2e.ts` | REWRITE | Yes (managed default account) | Same shape as the login decision scenario. Replace the orchestrator start at line 251. Depends on X3, X4. | Lines 120, 172, 212 to 251 |
| `tests/e2e/scenario-LOCAL-163-missing-workspace.e2e.ts` | EDIT | Yes (missing workspace) | Already uses the user start route. Only the policy body (X4). | Lines 35 to 47, 76 |
| `tests/e2e/scenario-LOCAL-166-live-missing-workspace.e2e.ts` | EDIT | Yes (missing workspace) | Same as LOCAL-163. | Lines 37 to 49, 83 |
| `tests/e2e/scenario-LOCAL-168-pushover-attention.e2e.ts` | KEEP | Yes | No orchestrator use. | No hit |
| `tests/e2e/scenario-LOCAL-170-frozen-relaunch.e2e.ts` | EDIT | Yes (frozen relaunch) | User start route already. Policy body (X4) and event reads (X3). | Lines 59 to 66, 94, 155 |
| `tests/e2e/scenario-LOCAL-171-ship-retry.e2e.ts` | DELETE | No | Ship retry through `start_ship` (X2). | Line 294 |
| `tests/e2e/scenario-LOCAL-172-promise-close.e2e.ts` | DELETE, optional REWRITE | Partly | Same as LOCAL-151: engine close from the Stop hook promise, then `start_ship`. | Lines 232, 307, 442 |
| `tests/e2e/scenario-LOCAL-180-pause-resume-echo.e2e.ts` | REWRITE | Yes (pause and resume keep the REPL usable) | Uses orchestrator `pause_card` and `resume_card`. Use the user pause routes on a user group (X1). Calls `writeRunLog` (X3). | Lines 68 to 78, 142, 159, 196, 210 |
| `tests/e2e/scenario-LOCAL-197-live-isolation.e2e.ts` | EDIT | Yes | User start route. Policy body (X4) and event reads (X3). | Lines 34, 106, 144 to 174 |
| `tests/e2e/scenario-LOCAL-201-session-release.e2e.ts` | REWRITE | Yes if the server keeps session release | Release applies only to a loop card (`src/server/services/orchestration/session-release.ts:44`). The scenario launches the card with orchestrator `start_card`. Start a user group instead (X1). Depends on X3, X4. | Lines 89, 141, 170 to 209, 471 |
| `tests/e2e/scenario-LOCAL-209-worktree-node-modules.e2e.ts` | KEEP | Yes | No orchestrator use. | No hit |

#### 1b. Harness and fixtures

| Path | Verdict | Reason | Evidence (importers) |
|-|-|-|-|
| `tests/e2e/harness/sandbox.ts` | EDIT or KEEP | `orchestrationEvents` and `OrchestrationEventRow` follow X3. `FAKE_CLAUDE_SCENARIO_DIR` stays. | Lines 66, 84, 518 to 526 |
| `tests/e2e/harness/board-reads.ts` | EDIT or KEEP | `writeRunLog` follows X3. `cardOf` stays. | Line 32 |
| `tests/e2e/fixtures/replay.ts` | DELETE | Builds orchestrator tool replay steps. | Only the five `tests/e2e/fixtures/scenario-*/orchestrator.ts` files (glob) |
| `tests/e2e/fixtures/scenario-1/orchestrator.ts` | DELETE | | Only LOCAL-93-orchestrated |
| `tests/e2e/fixtures/scenario-1/group-loops.ts` | DELETE | | Only LOCAL-93-orchestrated |
| `tests/e2e/fixtures/scenario-1/limit-menu.ts` | DELETE | | Only LOCAL-93-orchestrated |
| `tests/e2e/fixtures/scenario-1/loop-files.ts` | DELETE | Every importer is deleted: `tests/e2e/fixtures/replay.ts`, `tests/e2e/fixtures/scenario-5/orchestrator.ts`, LOCAL-93-orchestrated, 109, 151, 153. Keep it if an optional 151 or 172 rewrite needs loop files. | precise grep |
| `tests/e2e/fixtures/scenario-1/repo.ts` | KEEP | Used by surviving scenarios and `scripts/scenario-names.mjs`. | |
| `tests/e2e/fixtures/scenario-1/status-rows.ts` | KEEP | Used by surviving scenarios. | |
| `tests/e2e/fixtures/scenario-4/orchestrator.ts` | DELETE | | Only LOCAL-95-no-loop-ship |
| `tests/e2e/fixtures/scenario-5/orchestrator.ts` | DELETE | | Only LOCAL-95-wake |
| `tests/e2e/fixtures/scenario-6/orchestrator.ts` | DELETE | | Only LOCAL-103, LOCAL-150 |
| `tests/e2e/fixtures/scenario-7/orchestrator.ts` | DELETE | | Only LOCAL-104 |
| `tests/e2e/fixtures/local-197/early-import.probe.ts` | KEEP | | LOCAL-197 |

Result: 27 scenario files. 12 deleted (93-orchestrated, 95 x2, 103, 104, 109, 136, 150, 151, 153, 171, 172), 6 rewritten (110, 152, 159 x2, 180, 201), 6 edited (93-parity, 99, 163, 166, 170, 197), 3 kept (93-upgrade, 168, 209). The folders `tests/e2e/fixtures/scenario-{4,5,6,7}` become empty and go.

### 2. `tests/visual/**`

Baselines live in `tests/visual/__screenshots__/darwin/` (local runs) and `tests/visual/__screenshots__/linux/` (CI). `playwright.config.ts` sets the snapshot path template to "{testDir}/__screenshots__/{platform}/{arg}{ext}" and `maxDiffPixels: 0`. Each folder holds the same 115 names.

#### 2a. Specs and seed

| Path | Verdict | Reason | Evidence |
|-|-|-|-|
| `tests/visual/visual.spec.ts` | EDIT | Delete screens `dashboard`, `command-centre`, `centre-group-collapsed`, `centre-group-expanded`, `centre-tree`, `centre-start-failed`, `centre-settings`, and the helpers `centreRoutes`, `collapseCentre`, `treeRoutes`, `startFailedRoutes`. `sidebar-boards` asserts two rows named like "Orchestrated" and a "Dashboards" button: rewrite. `boards` asserts "9 need attention": recheck after seed edit. Rename the `orchestrated` URL constant if the seed kind is renamed. | Lines 6, 27 to 110, 269 to 392 |
| `tests/visual/routes.spec.ts` | EDIT | "the route tree lists 17 page routes" becomes 15 when the web agent deletes `src/web/routes/dashboard.{-$id}.tsx` and `src/web/routes/orchestrator.{-$id}.tsx` (literal file names, not globs). | Line 15; regex over `src/web/routeTree.gen.ts` |
| `tests/visual/bottom-bar.spec.ts` | EDIT | Line 88 clicks the ticket "Todo by the orchestrator" (seed title, rename or keep). Line 126 uses `/boards/ORC/dashboard` as the long scroll page: pick another page that scrolls more than 500 px at 390 x 600. | Lines 10, 62 to 126 |
| `tests/visual/seed.mjs` | EDIT | The second seed server is also the multi-board fixture for `boards`, `board-keyed`, `sidebar-boards`, `board-create`, `board-settings`, `start-no-repository` and `tests/visual/bottom-bar.spec.ts`. Keep the ORC board and its cards. Remove `orchestrators`, `decision_items` rows, `orchestration_events` rows, `createdByOrchestrator`, `orchestratorId` on group state, and policy fields that leave the type. Optional rename of the board name "Orchestrated" and the kind, because every baseline from this server changes anyway. | Lines 253 to 553, 637 to 672 |
| `tests/visual/seed-args.mjs` | EDIT if the kind is renamed | Accepts `seeded`, `fresh`, `orchestrated`. | Line 12 |
| `playwright.config.ts` | EDIT if the kind is renamed | Third web server `seed.mjs orchestrated` on port + 3. | Lines 7, 51 to 57 |
| `eslint-local/seed-args.test.ts` | KEEP | Tests only `seeded` and `fresh` and the usage message. | Lines 7 to 22 |
| `tests/visual/account-popover.spec.ts` | KEEP | Spec unchanged; its baselines change (2c). | |
| `tests/visual/pull-requests.spec.ts` | KEEP | Spec unchanged. `ORCHESTRATOR_MODELS` reaches the PR review model select through `src/web/modules/pull-requests/domain/pr-review.ts:10`; a rename of that shared file does not change pixels. | |
| `tests/visual/accounts-fixture.ts` | KEEP | | |

#### 2b. Baselines deleted: 26 per platform, 52 in total

Delete from both `tests/visual/__screenshots__/darwin/` and `tests/visual/__screenshots__/linux/`. Playwright does not remove an orphan baseline, so delete them with `git rm`.

| Glob (one per folder) | Count per folder |
|-|-|
| `tests/visual/__screenshots__/darwin/command-centre-{dark,light}-{1440,390}.png` | 4 |
| `tests/visual/__screenshots__/darwin/dashboard-{dark,light}-{1440,390}.png` | 4 |
| `tests/visual/__screenshots__/darwin/centre-group-collapsed-{dark,light}-{1440,390}.png` | 4 |
| `tests/visual/__screenshots__/darwin/centre-group-expanded-{dark,light}-{1440,390}.png` | 4 |
| `tests/visual/__screenshots__/darwin/centre-settings-{dark,light}-{1440,390}.png` | 4 |
| `tests/visual/__screenshots__/darwin/centre-start-failed-{dark,light}-{1440,768}.png` | 4 |
| `tests/visual/__screenshots__/darwin/centre-tree-{dark,light}-1440.png` | 2 |

The same 26 names exist under `tests/visual/__screenshots__/linux/`.

#### 2c. Baselines that change: predicted 68 per platform, 136 in total

Prediction by mechanism. Confirm with `npm run test:visual:update` on darwin. Checked by eye: `today-dark-1440` shows the "Add orchestrator" sub row under the selected board; `board-dark-390` and `setup-wizard-dark-390` show the "Orchestrator" bottom bar slot; `account-popover-collapsed-dark-1440` shows the orchestrator rail icon; `sidebar-boards-dark-390` shows the Orchestrator sub row and the Dashboards section.

| Mechanism | Files (glob over both folders) | Per folder |
|-|-|-|
| Sidebar "Add orchestrator" or "Orchestrator" sub row under the selected board, or the orchestrator icon in the collapsed rail (`src/web/modules/shell/components/SidebarBoards.tsx:91`, `src/web/modules/shell/components/AppSidebar.tsx:153`), at 1440, seeded and fresh servers | `tests/visual/__screenshots__/{darwin,linux}/{board,inbox,today,settings,settings-accounts,card-panel,card-panel-done-running,card-panel-done-stopped,account-popover,account-popover-collapsed,pull-requests-list,pull-requests-detail,pull-requests-review-confirm,pull-requests-review-findings,pull-requests-review-running,setup-wizard}-{dark,light}-1440.png` | 32 |
| Same sidebar change plus the Dashboards section and seed data, at 1440, second server | `tests/visual/__screenshots__/{darwin,linux}/{boards,board-keyed,sidebar-boards,board-create,board-settings,start-no-repository}-{dark,light}-1440.png` | 12 |
| Bottom bar loses the "Orchestrator" slot, 5 columns become 4 (`src/web/modules/shell/domain/bottom-bar.ts:13`, `src/web/modules/shell/components/BottomBar.tsx:34`), at 390 | `tests/visual/__screenshots__/{darwin,linux}/{board,inbox,today,settings,settings-accounts,pull-requests-list,setup-wizard,boards,board-keyed,sidebar-boards,board-create,board-settings}-{dark,light}-390.png` | 24 |

Expected unchanged, 16 per folder: `tests/visual/__screenshots__/{darwin,linux}/gallery-{dark,light}-{1440,390}.png` (4, no shell) and the 390 full screen panels with no bottom bar `tests/visual/__screenshots__/{darwin,linux}/{card-panel,start-no-repository,pull-requests-detail,pull-requests-review-confirm,pull-requests-review-findings,pull-requests-review-running}-{dark,light}-390.png` (12). Treat these as likely, not certain: a seed edit on the ORC board can still move pixels.

Uncertain, 5 per folder: `tests/visual/__screenshots__/{darwin,linux}/collapsed-rail-{calm,warning,critical,claude-limit,threshold-limit}.png`. The capture is the sidebar footer only, but commit 1692ee46 changed all five on both platforms for a cause not identified. Let the update run decide.

Totals per folder: 26 deleted, 68 predicted changed, 16 expected unchanged, 5 uncertain (115). Both folders: 52 deleted, 136 predicted changed.

#### 2d. Linux baseline procedure

Documented in the repo:

1. `docs/design/taste-pass/baselines.md` line 3: update both folders. CI runs the container image mcr.microsoft.com/playwright:v1.63.0-noble and compares with `linux`. The linux images are "the actual renders of CI run 46882732589".
2. `.github/workflows/ci.yml` job `visual` (lines 41 to 63): `needs: check`, the same container, `npm ci` with the ignore-scripts flag, `npx playwright install chromium`, `npm run build`, `npm run test:visual`. On failure only, it uploads the artifact "playwright-report" with the folders playwright-report and test-results (relative to the checkout), kept 7 days.
3. PR 394 body (Slack removal), Residuals: "Linux visual baselines: not updated on this machine. The first CI run of this pull request supplies them through its playwright-report artifact." Its commit "test(visual): refresh the linux baselines after the Slack removal (LOCAL-247)" added them. PR 393 used "test(visual): update linux baselines from CI run 47592854901 (LOCAL-246)".

Inferred from Playwright defaults (not written in the repo):

4. On darwin: `npm run build`, then `env -u NODE_ENV npm run test:visual:update`. `git rm` the 26 deleted names in both folders.
5. Push through `/ship`. The `visual` job fails on the linux diffs. `retries: 0` and no max failures, so one run renders every screen.
6. `gh run download <run-id> -n playwright-report -D <scratch dir>`.
7. For each failed screenshot, the test-results folder of the test holds <name>-actual.png, <name>-expected.png and <name>-diff.png. Copy each <name>-actual.png to tests/visual/__screenshots__/linux/<name>.png.
8. Commit as "test(visual): update linux baselines from CI run <id> (LOCAL-256)". The next CI run must pass.

Caveat: a new snapshot name (for example a renamed seed kind does not rename snapshots, but a new screen would) has no linux baseline. Avoid new names in this ticket.

### 3. `scripts/**` and root config

| Path | Verdict | Blocking? | Reason | Evidence |
|-|-|-|-|-|
| `scripts/run-tests.mjs` | EDIT | Yes. "A listed file that does not exist fails the run" (line 92). | Remove each `TIMING_FILES` entry whose test the server agent deletes. Orchestrator only candidates: `src/server/routes/orchestrator-sessions-route.test.ts`, `src/server/services/orchestration/orchestrator-launch-tmux.test.ts`, `src/server/services/orchestration/orchestrator-wait.test.ts`, `src/server/services/orchestration/orchestrator-wake.test.ts`, `src/server/services/orchestration/supervisor-handoff-orchestrator.test.ts`. Keep `src/server/routes/decisions-route.test.ts` (X5). The supervisor, session release and account move entries follow the server agent. | Lines 4 to 44 |
| `scripts/check-token-gates.allowlist` | EDIT | Yes. A stale entry exits 1 (`scripts/check-token-gates.mjs:243`). | Remove lines 17 to 19 (`src/web/modules/orchestrator/components/GroupTileDetail.tsx`), 160 to 162 (`src/web/modules/dashboard/views/DashboardView.tsx`), 175 to 177 (`src/web/modules/orchestrator/components/ExtraFormDialog.tsx`, `src/web/modules/orchestrator/components/MoveGroupsDialog.tsx`, `src/web/modules/orchestrator/components/SelectField.tsx`). Line 89 (`src/web/components/ui/side-panel.tsx`, centre pane width variable) goes stale only if the web agent edits that class. | grep of the file |
| `scripts/check-doc-drift.mjs` | EDIT (hygiene) | The regex lists are not; the doc checks are. | `LOOP_FORMAT_FILES` and `ROADMAP_TOOL_FILES` hold regexes for deleted files (lines 209 to 252); a dead regex does not fail. The gate itself blocks on: backticked .ts, .tsx, .mjs and .js paths in `docs/ARCHITECTURE.md` that no longer resolve (class 1b), an @see anchor to `docs/ARCHITECTURE.md` in src (only the anchor orchestration-saga, which stays), and the scenario list (class 3, through `scenarioDrift`). | Lines 1 to 50, 53 |
| `scripts/scenario-names.mjs` | RUN, no edit | Yes (through check-doc-drift class 3) | Run `node scripts/scenario-names.mjs` after the deletes to rewrite the list between the `scenario-list` markers in `docs/ARCHITECTURE.md`. | Lines 28 to 31 |
| `scripts/scenario-names.test.mjs` | KEEP | | Scenario names there are test data in temporary repos. | Lines 187 to 256 |
| `scripts/check-invariants.mjs` | KEEP | | Line 163 is the `src/server/services/orchestration/steps.ts` path. Recheck lines 140 to 157 (token list) only if the web agent deletes a status token. | |
| `scripts/bundle-budget.mjs` | KEEP | | No orchestrator or dashboard label. `orca` predates the orchestrator (LOCAL-35). The main chunk shrinks; lowering its budget is optional. | Lines 33 to 125 |
| `knip.json` | KEEP | | No orchestrator entry. | |
| `scripts/contrast-113.mjs` | KEEP, comment check | | Item 6 names "a soft tint surface of the dashboard". The check fails loud if the web agent deletes a soft tint token (line 380). Edit the comment if the tints stay but the dashboard goes. | Line 377 |
| `scripts/panel-110.mjs`, `scripts/panel-98.mjs`, `scripts/panel-100.mjs`, `scripts/panel-96.mjs` | KEEP | | Hits are the `src/server/services/orchestration/` path or the plain English word. | Lines 80, 1741 (110); 1226, 2002 (98) |
| `scripts/perf-cleanup.mjs`, `scripts/reinstall-sim.mjs`, `scripts/session-liveness-v3.mjs` | KEEP | | Hits are `src/server/services/orchestration/cleanup.ts` and the start saga. | |
| `package.json` | EDIT | | Script `test:e2e:engine-close` lists three deleted files: delete it (or point it at a rewrite). Script `test:e2e:accounts` stays. `files` holds `docs/orchestration`: remove with the rule book. | Lines 34, 93, 94 |
| `playwright.config.ts` | EDIT if the seed kind is renamed | | See 2a. | |
| `eslint.config.ts`, `.claude/hooks/pretooluse-rules.mjs`, `.claude/skills/scaffold-backend-slice/SKILL.md`, `CLAUDE.md` | KEEP | | Hits are the services/orchestration layer name. | |
| `.github/workflows/ci.yml` | KEEP | | No orchestrator use. | |

### 4. Docs and help text

Precedent (commit 1692ee46, Slack removal, file list from `git show` with the stat flag): user docs, standards, ARCHITECTURE and the taste-pass index were edited, captures of the removed route were deleted, scripts and baselines were updated. A history doc whose whole topic was Slack stayed (`docs/research/fldsmdpr-analysis.md` still has 44 Slack hits). Docs that only mentioned Slack in passing were scrubbed. `docs/design/sidebar/index.html` was not touched. PR 394 kept Slack words inside `src/server/test-support/fixtures/loops/`.

| Path | Verdict | What | Evidence |
|-|-|-|-|
| `README.md` | EDIT | Intro line 7. Demo GIF and MP4 (lines 9, 11) show the orchestrator terminal and the dashboard: re-record or drop. Section "Boards and the orchestrator" (L56 to L109): keep "Boards" minus the Dashboards bullet (L63); delete "The orchestrator terminal", "How a direction becomes tickets", the orchestrator parts of "How a loop ships". Playbooks list L123 to L124. Troubleshooting L180. | grep |
| `docs/media/dispatch-demo.gif`, `docs/media/dispatch-demo.mp4` | EDIT (replace) or DELETE | Both show the orchestrator flow. Only README references them. | README lines 9, 11 |
| `docs/user-guide.md` | EDIT | Delete: "What the orchestration feature does" (L5) rewrite to boards and supervisor, "Add and start an orchestrator" (L177), "How the orchestrator judges and starts work" (L228), "The dashboard" (L296), "The command centre" (L354 to L508), "Budget per group" (L649, X4), "Ship flow" (L798, X2), "Board Orchestrator" (L886). EDIT or DELETE: "The attention queue" (L509): it is documented as the dashboard card, but `src/web/components/attention/` is shared code and decision items survive (X5), so it depends on where the web agent keeps attention items. Edit: "Orchestrated board setup" (L108, keep Repositories and the surviving policy fields), "Messages from other Claude sessions" (L162), "How a group starts" (L261, drop the orchestrator paragraph), "How progress shows" (L291), "Memory and paused loops" (L337), "Usage limits" (L665), "Handoff" (L774), "Release" (L913, X7), "Switch boards" and "Split the board view" (L42, L52). Keep "Replaced manual scripts" (supervisor) and "Run the scenario tests". | headings grep |
| `docs/ARCHITECTURE.md` | EDIT (blocking parts) | Delete the API sections for `src/server/routes/orchestrator.route.ts` (L145), `src/server/routes/orchestrators.route.ts` (L245), `src/server/routes/intake.route.ts` (L260) if the route goes; edit the sections for `src/server/routes/boards.route.ts` (L218, X3), `src/server/routes/board-policy.route.ts` (L237, X4), `src/server/routes/decisions.route.ts` (L312, X5). Delete "Orchestrator Control Surface" (L6087) and "Orchestrator Session" (L6273). Edit "Orchestration Initiative" (L5809), "Session Supervisor" (L5887), "Loop Progress" (L5818), "Do Not Change Contracts" (L4857, 19 hits), "Module Map" (L93), "Boards" and "Board API" (L669, L717), "Memory Scheduler" (L3893). "Scenario Tests" (L5718): regenerate the list with `scripts/scenario-names.mjs`, delete the paragraphs of deleted scenarios and the engine close npm script paragraph. Every backticked path to a deleted .ts file blocks `scripts/check-doc-drift.mjs`. Keep "Orchestration Saga" (L3322). | headings grep, class 1b |
| `docs/orchestration/rulebook.md` | DELETE | Read only by `get_rulebook` through `src/server/services/infra/rulebook.ts`. Shipped through `package.json` `files`. Delete with `src/server/services/infra/rulebook.ts`, `src/server/services/infra/rulebook.test.ts` and the files entry. | `src/server/services/infra/rulebook.ts:3` |
| `docs/standards/orchestration-design.md` | EDIT | Accepted design records, cited by ARCHITECTURE, the UI spec, research docs and audits. Keep D-1 Board model, D-2 Card identifiers, D-5 Loop progress, the glossary term rule. Edit D-3 (supervisor stays), D-6 (policy fields per X4). Delete D-4, D-7, D-8, D-9, D-10, "Tool reference" (L327 to L641). Add a dated LOCAL-256 entry under "Scope changes". | headings grep |
| `docs/standards/orchestration-ui-spec.md` | EDIT | Keep Screen 1 Boards page, Screen 2 Sidebar Boards section (minus the orchestrator sub row and Dashboards). Delete Screen 3 Settings sheet, Screen 4 Dashboard, Screen 5 Board with no orchestrator, Screen 6 Command centre, and the orchestrator rows of "Session state labels". Add a dated LOCAL-256 entry under "Changes". | headings grep |
| `docs/standards/backend-design.md` | EDIT | Line 92 names `src/server/routes/orchestrator.route.ts` and `src/server/services/orchestration/orchestrator-groups.ts` as the singular exception. The other 34 hits are the services/orchestration folder: keep. | |
| `docs/standards/code-review-rules.md` | EDIT | Line 146 lists the orchestrator pause routes. | |
| `docs/standards/folder-structure.md` | KEEP | Line 26 is a historical orchestrator folder to services folder mapping of the start saga. | |
| `docs/standards/design-contract.md` | EDIT | Records name the dashboard and command centre (L44 to L54, L242 to L256, L358 to L377, L443). Keep the tokens that still have users; reword the "Use" columns; add a LOCAL-256 record. | |
| `docs/standards/frontend-architecture.md` | EDIT | Line 174: side panel "draws ... the command centre terminal pane". | |
| `docs/standards/architecture.md`, `docs/standards/comments.md`, `docs/standards/frontend-design-system.md` | KEEP | Folder name hits only, or none. | |
| `docs/BASELINES.md` | KEEP | Performance baselines, not visual. Line 369 is a historical quote. | |
| `docs/research/orchestration-research.md`, `docs/research/orchestration-centre-research.md`, `docs/research/paperclip-analysis.md` | KEEP as history | Whole topic is the orchestrator (fldsmdpr precedent). Optional one line note at the top: "LOCAL-256 removed the board orchestrator." | |
| `docs/research/sketches/*.html`, `docs/research/sketches/screenshots/*.png` (globs) | KEEP as history | Slack removal edited only Slack words in these sketches. | Diff of commit 1692ee46 for `docs/research/sketches/` |
| `docs/research/claude-accounts-study.md`, `docs/research/fldsmdpr-analysis.md`, `docs/research/dispatch-platform-plan.md` | KEEP | Folder name hits only, or none. | |
| `docs/design/sidebar/index.html`, `docs/design/sidebar/captures/*.png` (glob) | KEEP as history | LOCAL-245 proposals; the Slack removal did not touch them. | |
| `docs/design/taste-pass/captures/before/route-{dashboard,orchestrator,board-local-dashboard,board-orc-dashboard,board-orc-orchestrator}.{dark,light}-{1440,390}.png` (glob, 20 files) | DELETE | Captures of removed routes (Slack precedent deleted `route-slack.*`). | |
| `docs/design/taste-pass/pages/after/route-{dashboard,orchestrator,board-local-dashboard,board-orc-dashboard,board-orc-orchestrator}.{dark,light}-{1440,390}.png` (glob, 20 files) | DELETE | Same. | |
| `docs/design/taste-pass/mockups/command-centre.html`, `docs/design/taste-pass/mockups/command-centre.css`, `docs/design/taste-pass/mockups/dashboard.html`, `docs/design/taste-pass/mockups/dashboard.css` | DELETE | Mockups of removed screens. | |
| `docs/design/taste-pass/mockups/sidebar.html` | EDIT | "Add orchestrator" sub rows (L1138, L1445, L1814). | |
| `docs/design/taste-pass/mockups/tickets.html` | KEEP | "dashboards" is ticket title text. | |
| `docs/design/taste-pass/harness/capture.mjs` | EDIT | Route list L20, L32, L40, L43, L44. | |
| `docs/design/taste-pass/harness/build-index.mjs` | EDIT | L72, L73, L93, L94. | |
| `docs/design/taste-pass/harness/sandbox.mjs` | EDIT | ORC seed with orchestrators, decisions, events (L95 to L348). | |
| `docs/design/taste-pass/index.html`, `docs/design/taste-pass/pages/index.html` | EDIT | Links and cards for the deleted mockups and captures. | |
| `docs/design/taste-pass/audit.md`, `docs/design/taste-pass/audit-2.md`, `docs/design/taste-pass/audit/e-system-screens.md`, `docs/design/taste-pass/audit/c-buttons.md`, `docs/design/taste-pass/audit/a-detail-panel.md`, `docs/design/taste-pass/audit/b-board-card.md`, `docs/design/taste-pass/proposals.md`, `docs/design/taste-pass/baselines.md` | EDIT | Slack precedent edited these audits. Remove command centre, dashboard and OrchestratorField findings (a-detail-panel L244 to L258); keep the history of other screens. | |
| `docs/design/taste-pass/direction.md` | KEEP | "centre" is plain English. | |
| `CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md`, `docs/review-playbook-guide.md` | KEEP | No hit. | |

In-app help and user copy in surviving web and shared code (the web agent owns the edits; listed so nothing is missed):

| Path | Copy |
|-|-|
| `src/web/modules/settings/components/CrossSessionInboundSection.tsx` | Line 88: "orchestrator sessions refuse these messages unless the board ..." |
| `src/web/modules/shell/domain/commands.ts` | Palette commands "Go to Dashboard", "Open orchestrator", "Start orchestrator" (L107 to L131) |
| `src/web/modules/shell/domain/bottom-bar.ts` | Bottom bar slot "Orchestrator" (L13) |
| `src/web/modules/shell/domain/sidebar-orchestrator.ts`, `src/web/modules/shell/components/SidebarOrchestratorRow.tsx`, `src/web/modules/shell/components/SidebarDashboards.tsx` | "Orchestrator", "Add orchestrator", "Dashboards" |
| `src/web/modules/detail/components/OrchestratorField.tsx` | "Assign to orchestrator", "No orchestrator" |
| `src/shared/decision-view.ts` | Refusal copy for orchestrator errors (L188 to L226) |
| `src/web/modules/shell/components/CheatSheet.tsx`, `src/web/modules/setup/` | No orchestrator copy found |

### 5. Board Orchestrator playbook and `src/server/test-support/**`

| Path | Verdict | Reason | Evidence |
|-|-|-|-|
| `src/server/services/infra/playbooks.ts` (seed constant, server agent) | EDIT | `BOARD_ORCHESTRATOR_PLAYBOOK` (L85), seed entry (L352), retired hashes (L387). Existing installs keep the seeded board-orchestrator.md on disk (X6): the server agent decides delete on upgrade versus leave. Release text L340 (X7). | |
| `src/server/test-support/fixtures/playbooks/board-orchestrator-v450.md` | DELETE | Only reader: `src/server/services/infra/playbooks-seed.test.ts:18` ("a v4.5.0 Board Orchestrator file is rewritten with the current seed"). Keep it only if the server agent adds an upgrade that deletes or retires an old seeded file and needs a v4.5.0 fixture to prove it. | |
| `src/server/test-support/fixtures/playbooks/prd-ralph-loop-v460.md` | KEEP | Other playbook. | |
| `src/server/test-support/orchestrator-client.ts`, `src/server/test-support/orchestrator-client.test.ts` | DELETE | Only importer is its own test. It is a client of the orchestrator tool routes. Remove its mention in `docs/ARCHITECTURE.md` L6270. | precise grep |
| `src/server/test-support/fixtures/orchestrator-scripts/*.json` (glob, 5 files) | DELETE | Only reader: the orchestrator replay tests in `src/server/test-support/fake-claude-tui.test.ts`. | |
| `src/server/test-support/fake-claude-tui.ts` | EDIT | The MCP `replay` branch (L316, L496, L539) runs orchestrator tool calls when the MCP config flag is passed. Delete it if no surviving session gets the Dispatch MCP config. Keep `loop` steps if a surviving test uses them. Used by `tests/e2e/harness/sandbox.ts`. | |
| `src/server/test-support/fake-claude-tui.test.ts` | EDIT | Delete the tests that mount `orchestratorRouter` and mint an orchestrator token (L27 to L66, L283 onward). Stays in `TIMING_FILES`. | |
| `src/server/test-support/supervised-session.ts` | EDIT | The `orchestrator` option creates a hidden orchestrator card (L95 to L104, L158 to L173). Keep the rest: 23 importers, many of them supervisor tests. | |
| `src/server/test-support/memory-fixtures.ts` | KEEP | Only hits are imports from services/orchestration. Memory governor and memory wait fixtures; some importers are orchestrator route tests that the server agent deletes. | |
| `src/server/test-support/group-fixtures.ts`, `src/server/test-support/loop-fixtures.ts` | KEEP | Groups and loops survive (user groups). | |
| `src/server/test-support/hooks-subagent-pause.test.ts` | KEEP | Only hit is the `src/server/services/orchestration/hook-tokens.ts` import. | |
| `src/server/test-support/fixtures.ts`, `src/server/test-support/stub-claude.ts`, `src/server/test-support/fake-board-repository.ts`, `src/server/test-support/git-fixtures.ts`, `src/server/test-support/claude-transcripts.ts`, `src/server/test-support/fake-tmux.ts`, `src/server/test-support/fake-gh.ts`, `src/server/test-support/fake-source.ts`, `src/server/test-support/calendar-stubs.ts`, `src/server/test-support/linear-fetch.ts` | KEEP | No orchestrator hit (`grep -li orchestrat` over the folder). | |
| `src/server/test-support/fixtures/loops/**` (glob, includes `src/server/test-support/fixtures/loops/g16-no-engine/dot-roadmap/g16-orch-design` and `src/server/test-support/fixtures/loops/g19-manual-run/group-18`) | KEEP | Real loop file data, parsed by loop progress tests; "orch" is the loop slug. PR 394 kept removed-feature words in this folder. | |
| `src/server/test-support/fixtures/panes/*` (glob) | KEEP | Real pane captures. `frozen-compacted.txt` lines 9 to 10 contain "Orchestrator:" as pane text; the README cites the transcripts it came from. | |

### 6. Order of work for this area

1. Server and web agents settle X1 to X7.
2. Delete the 12 scenarios and their fixtures; edit or rewrite the rest; run `node scripts/scenario-names.mjs`.
3. Edit `scripts/run-tests.mjs`, `scripts/check-token-gates.allowlist`, `package.json`.
4. Edit the visual specs and seed; `git rm` the 52 baselines; update darwin; get linux from the CI artifact (2d).
5. Edit the docs; delete the taste-pass captures and mockups; run `node scripts/check-doc-drift.mjs`.

## 11. Open points A to C (detail)

### A. Ship flow

#### Findings

**What it does today.** `startShip` (`src/server/services/orchestration/ship-flow.ts:514`) checks preconditions with no git write (`assertShippable`, `ship-flow.ts:400`), stores a `ShipFlow` on the card (`ship-flow.ts:593`, store `src/server/store/board.store.ts:4694`) and runs a background runner. Per branch, in order, the state machine (`nextBranchState`, `src/server/services/domain/ship-checks.ts:202`) is:

1. `merging_main`: check out the branch, merge `origin/main`; Markdown only conflicts are auto merged and committed (`ship-flow.ts:668`); other conflicts are sent to the card session as typed input, at most 2 rounds (`askSessionToMerge`, `ship-flow.ts:743`).
2. `checking`: run the board check command in a check slot, plus `npm run lint:typed` and a prose rule on the Dispatch repo (`ship-flow.ts:941`, `ship-flow.ts:960`).
3. `pushing`: push and open a PR, or adopt an open PR (`ship-flow.ts:1070`).
4. `waiting_checks`: poll PR checks (`ship-flow.ts:1175`).
5. `merging` (squash merge, admin retry on a signature block, `ship-flow.ts:1193`) when `shipRights` is `merge`, else `waiting_merge` (wait for the user to merge, `ship-flow.ts:1247`).
6. `verifying`: author and message of the new main tip against the start identity (`ship-flow.ts:1255`).

After the last branch it moves the card to Done (`moveToDone`, `ship-flow.ts:1398`). It does not commit the session work (it refuses a dirty worktree, `ship-flow.ts:505`), it does not run `/ship`, and it does no release, tag or npm publish (release is a separate service, `src/server/services/orchestration/release-prep.ts`). A failure stops the flow and raises one `ship_failure` decision item (`ship-flow.ts:1304`, `ship-flow.ts:1318`); a failed move to Done raises a second `ship_failure` shape (`ship-flow.ts:1402`). It records `group_state` events `ship_stopped`, `ship_check_skipped`, `shipped` (`ship-flow.ts:633`, `ship-flow.ts:1002`, `ship-flow.ts:1388`).

**Orchestrator coupling inside the service.** The caller type is `OrchestratorIdentity` (`ship-flow.ts:25`). Guards: `mayShip` main or feature orchestrator only (`ship-flow.ts:409`, `src/server/services/domain/orchestrator-rules.ts:162`), `callerPolicy` plus `checkShipRights` (`ship-flow.ts:413`, `src/server/services/domain/orchestrator-policy.ts:42`), and board `policy.shipRights`, default `none` (`src/shared/board-key.ts:81`), which is edited only in the orchestrator Policy form (`src/web/modules/orchestrator/components/PolicyForm.tsx`). The merge instruction is sent through the orchestrator tool `sendInput` (`ship-flow.ts:45`, `src/server/services/orchestration/orchestrator-sessions.ts:131`). `ShipFlow.orchestratorId` is required (`src/shared/types.ts:1947`).

**Every caller (traced).**

| Caller | Evidence | Orchestrator only? |
|-|-|-|
| HTTP `POST /api/orchestrator/groups/:cardId/ship` | `src/server/routes/orchestrator.route.ts:308`, handler `src/server/routes/orchestrator.handlers.ts:529` | Yes, orchestrator token router |
| HTTP `GET /api/orchestrator/groups/:cardId/ship` | `src/server/routes/orchestrator.route.ts:312`, handler `src/server/routes/orchestrator.handlers.ts:542` | Yes |
| MCP `start_ship`, `get_ship_state` | `src/server/bootstrap/mcp-tools.ts:335`, `src/server/bootstrap/mcp-tools.ts:356` | Yes, proxies the routes above |
| Boot resume `resumeShipFlows` | `src/server/bootstrap/index.ts:106`, `src/server/bootstrap/index.ts:494` | Resumes flows only an orchestrator started |
| `supervisor-actions.ts` | only a comment at `src/server/services/orchestration/supervisor-actions.ts:232` | No call |
| Web | no ship call; only `card.shipFlow?.state` read in `src/web/modules/orchestrator/domain/centre-graph.ts:325` | Command centre only |

Readers of `card.shipFlow` that are not callers: `oneAtATime` ship-running guard (`orchestrator-sessions.ts:97`), unwind refusal (`src/server/services/orchestration/unwind.ts:37`), floor release (`src/server/services/domain/floor-release.ts:23`), session release (`src/server/services/domain/session-release.ts:61`, fed by `src/server/services/orchestration/session-release.ts:55`). No web view shows a ship flow or its state.

**User-started ship (LOCAL-136).** No path exists without the orchestrator. In `tests/e2e/scenario-LOCAL-136-user-started-ship.e2e.ts` the card is started by the user from the board start dialog, but the ship itself is `POST /api/orchestrator/groups/USR-1/ship` with an `x-orchestrator-token` (lines 242 and 63 to 80). "User-started" names the card start, not the ship. The other ship scenarios also ship through the orchestrator route: `tests/e2e/scenario-LOCAL-109-ship-order.e2e.ts:356`, `tests/e2e/scenario-LOCAL-153-unit-branch-ship.e2e.ts:366`, `tests/e2e/scenario-LOCAL-171-ship-retry.e2e.ts:294`, `tests/e2e/scenario-LOCAL-95-no-loop-ship.e2e.ts:279`.

#### Option A1: remove the ship flow (ship by typing `/ship` in the card terminal)

Deletes:
- `src/server/services/orchestration/ship-flow.ts`, `src/server/services/orchestration/ship-flow.test.ts`
- `startShipHandler`, `getShipStateHandler` in `src/server/routes/orchestrator.handlers.ts`; the two routes in `src/server/routes/orchestrator.route.ts`; `shipBodySchema` in `src/server/routes/orchestrator-schemas.ts` (all go with the orchestrator router anyway)
- MCP tools `start_ship`, `get_ship_state` in `src/server/bootstrap/mcp-tools.ts` (go with the MCP orchestrator tools)
- `resumeShipFlows` import and call in `src/server/bootstrap/index.ts`
- `src/server/routes/orchestrator-ship-route.test.ts`; ship cases in `src/server/routes/loop-engine-close-route.test.ts`, `src/server/routes/decisions-route.test.ts`, `src/server/services/orchestration/decision-items.test.ts`, `src/server/bootstrap/mcp-contract.test.ts`, `src/server/bootstrap/mcp-tools.test.ts`, `src/server/bootstrap/mcp-server.test.ts`
- `src/server/services/domain/ship-checks.ts` except `repoOfRemote` (still used by `src/server/services/orchestration/github-repos.ts:2`); prune `src/server/services/domain/ship-checks.test.ts` to match
- `mayShip` in `src/server/services/domain/orchestrator-rules.ts`, `checkShipRights` in `src/server/services/domain/orchestrator-policy.ts`, `BoardPolicy.shipRights` in `src/shared/types.ts:1721` and its default in `src/shared/board-key.ts`
- Types in `src/shared/types.ts`: `ShipFlow` (1942), `ShipBranch`, `ShipBranchState` (1915), `Card.shipFlow` (359), `GroupState` members `shipped`, `ship_stopped`, `ship_check_skipped` (1976 to 1978), `DECISION_KINDS` member `ship_failure` (2025)
- Store: `setShipFlow` in `src/server/store/board.store.ts:4694` and `src/server/store/board-repository.ts:401`; stored `shipFlow` on existing cards is ignored (no migration needed if the field is dropped from the type and never read)
- Guards that read `shipFlow`: `src/server/services/orchestration/unwind.ts:37`, `src/server/services/domain/floor-release.ts:23`, `src/server/services/domain/session-release.ts:30` and `:61`, `src/server/services/orchestration/session-release.ts:55`, plus their tests `src/server/services/domain/floor-release.test.ts`, `src/server/services/domain/session-release.test.ts`, `src/server/services/orchestration/floor-release.test.ts`, `src/server/services/orchestration/unwind.test.ts`
- Comment at `src/server/services/orchestration/supervisor-actions.ts:232`
- E2E: `tests/e2e/scenario-LOCAL-109-ship-order.e2e.ts`, `tests/e2e/scenario-LOCAL-136-user-started-ship.e2e.ts`, `tests/e2e/scenario-LOCAL-153-unit-branch-ship.e2e.ts`, `tests/e2e/scenario-LOCAL-171-ship-retry.e2e.ts`, `tests/e2e/scenario-LOCAL-95-no-loop-ship.e2e.ts`; ship steps in `tests/e2e/scenario-LOCAL-151-engine-close.e2e.ts`, `tests/e2e/scenario-LOCAL-172-promise-close.e2e.ts`, `tests/e2e/scenario-LOCAL-93-orchestrated.e2e.ts`, `tests/e2e/scenario-LOCAL-95-wake.e2e.ts` and fixtures `tests/e2e/fixtures/scenario-1/orchestrator.ts`, `tests/e2e/fixtures/scenario-4/orchestrator.ts`, `tests/e2e/fixtures/scenario-5/orchestrator.ts` (all orchestrator scenarios, removed with LOCAL-256 anyway)
- Test support: ship helpers in `src/server/test-support/orchestrator-client.ts`
- Web UI: none of its own; only the `shipFlow` read in `src/web/modules/orchestrator/domain/centre-graph.ts`, removed with the Command centre
- Docs: ship sections in `docs/ARCHITECTURE.md`, `docs/user-guide.md`, `docs/orchestration/rulebook.md`, `docs/standards/orchestration-design.md`

Adds: nothing. A card session already runs in a real terminal; the user types `/ship`. Done session stop (`src/server/services/orchestration/done-stop.ts`) and PR detection stay as they are.

#### Option A2: keep the ship flow behind a new card action

Stays: `ship-flow.ts`, `ship-checks.ts`, `ShipFlow` types and store field, `resumeShipFlows`, the `shipFlow` guards in unwind, floor release and session release, `ship-flow.test.ts`.

Must be added or changed:
- Caller identity: replace `OrchestratorIdentity` in `startShip` with a board key plus a user marker; delete the `mayShip` check (`ship-flow.ts:409`); replace `callerPolicy` with the board policy; make `ShipFlow.orchestratorId` optional or rename it.
- Merge instruction: `sendInput` lives in `orchestrator-sessions.ts`, which LOCAL-256 removes. Keep a slim send helper (session send plus the ship-running guard of `oneAtATime`) or drop the session merge round and stop the flow on a non Markdown conflict.
- Ship rights: `policy.shipRights` defaults to `none` and is edited only in the orchestrator Policy form. Move the setting to board settings (`src/web/routes/boards.$key.settings.tsx`) or drop it and always use `open_prs` or `merge`.
- Route: `POST /api/cards/:id/ship` and `GET /api/cards/:id/ship` in `src/server/routes/cards.route.ts`, a zod schema moved from `orchestrator-schemas.ts` into `src/server/routes/cards-schemas.ts`, plus a route test.
- Input: today the orchestrator writes branch names, PR title and PR body. The user action needs a dialog for title and body, or server defaults from the card title and branch (the single ticket path has one branch, `card.branch`).
- Web: a Ship button in the card detail or card menu (`src/web/modules/detail/` or `src/web/modules/card-actions/`), a query and mutation file with its test, and a ship status view (state, failed step, reason, PR link), because no web view shows `shipFlow` today.
- `ship_failure` with no orchestrator to answer: today the item only wakes the orchestrator (`src/server/services/orchestration/orchestrator-wake.ts:67`), which then calls `start_ship` again; no server code acts on the answer. Either show `flow.reason` in the ship status view with a Retry button that calls the new route (and stop raising the item), or add an `onDecisionAnswered` listener for `retry` (needs B to keep the store and a visible decision UI).
- Tests: rework the 5 ship e2e scenarios to call the user route.

Rough size: about 1460 lines of service kept plus 3000 lines of its tests; new code about 400 to 700 lines (route, schema, dialog, status view, send helper, rights setting) plus 5 reworked e2e scenarios. Medium to large.

#### Recommendation

Remove it (A1). The flow has exactly one entry point, the orchestrator token router, and no web surface, so removing the orchestrator leaves it with no caller; the LOCAL-136 "user-started" path is an orchestrator ship of a user-started card, not a user ship. Keeping it means building a new caller identity, a send helper that replaces an orchestrator tool, a ship rights setting outside the orchestrator Policy form, a dialog, a status view and a failure UI, which is a new feature in its own right. The `/ship` command in the card terminal already does commit, PR, review and merge with the user watching. If a one click server ship is wanted later, it can come back as its own ticket built on the git history of `ship-flow.ts`.

### B. Decision items

#### Findings

Store and API: SQLite table `decision_items` (`src/server/store/board-db.ts:947`), repository methods (`src/server/store/board-repository.ts:136` to `146`, `src/server/store/board.store.ts:1709` to `1736`). User API: `GET /api/decisions` and `POST /api/decisions/:id/answer` (`src/server/routes/decisions.route.ts:28`, `:36`, mounted at `src/server/routes/index.ts:61`). Service: `createDecisionItem` and `answerDecisionItem` (`src/server/services/orchestration/decision-items.ts:85`, `:153`). Each create and answer appends a `decision_raised` or `decision_answered` orchestration event (`decision-items.ts:130`, `:164`), consumed only by the orchestrator wake (`src/server/services/orchestration/orchestrator-wake.ts:67`, `src/server/services/domain/orchestrator-wake.ts:48`) and the orchestrator `wait_for_event` tool.

Per kind (`DECISION_KINDS`, `src/shared/types.ts:2022`):

| Kind | Created by | Answered or consumed by | Orchestrator only? |
|-|-|-|-|
| `roadmap_approval` | orchestrator tool `create_decision_item` (`src/server/bootstrap/mcp-tools.ts:364`, route `src/server/routes/orchestrator.route.ts:302`, handler `src/server/routes/orchestrator.handlers.ts:492`) | user answers via `/api/decisions`; consumed by `approveGroupPlan` (`src/server/services/orchestration/orchestrator-sessions.ts:194` to `207`) behind tool `approve_roadmap` (`orchestrator.route.ts:273`) | Yes |
| `ruling` | same orchestrator tool only | no server consumer; answer only wakes the orchestrator | Yes |
| `ticket_proposal` | same orchestrator tool (server options forced, `decision-items.ts:38`) | `createOrchestratorTicket` reads `proposal` and marks `usedIndexes` (`src/server/services/orchestration/orchestrator-tickets.ts:43`, store `board-db.ts:1047`) | Yes |
| `plan` | same orchestrator tool | Command centre plan view (`src/web/modules/orchestrator/domain/centre-graph.ts:186`) | Yes |
| `ship_failure` | ship flow (`src/server/services/orchestration/ship-flow.ts:1318`, `:1402`) | no server consumer; answer wakes the orchestrator, which re-calls `start_ship` | Yes (see A) |
| `other` | orchestrator tool, and the account chain: `raiseLoginDecision` (`src/server/services/orchestration/account-decisions.ts:13`) and `raiseExhaustedDecision` (`account-decisions.ts:44`), called from `src/server/services/orchestration/account-chain.ts:333` and `:542` | account login: `handleDecisionAnswered` starts the login on answer `login` (`account-chain.ts:958`, registered at `:1004`); both closed by the chain with `closeAccountDecision` (`account-decisions.ts:73`) | No, account items survive the removal |

`DecisionItem.orchestratorId` is required (`src/shared/types.ts:2044`). Non-orchestrator creators: the account chain passes the constant `ACCOUNT_DECISIONS_ORCHESTRATOR = "dispatch-accounts"` (`account-decisions.ts:5`) and always files on `DEFAULT_BOARD_KEY`; the ship flow passes `flow.orchestratorId`, which is the orchestrator that called `start_ship`. `createDecisionItem` also resolves an owner through `scopeTargetOf` and reads `callerPolicy(...).roadmapApproval` for auto approval (`decision-items.ts:69`, `:106`).

E2E: `tests/e2e/scenario-LOCAL-159-account-login-decision.e2e.ts` asserts the login item with `orchestratorId === "dispatch-accounts"` (line 490), but it starts its loop card through the orchestrator route (`/api/orchestrator/cards/.../start`, line 357) and types through `/sessions/:id/input` (line 598), so it needs a rework either way.

Where decisions are shown in the web today:
- Orchestrated dashboard attention queue: `src/web/modules/dashboard/components/AttentionQueueSection.tsx` with `src/web/components/attention/DecisionCard.tsx`, built by `src/shared/attention-queue.ts:274`. The Dashboards nav row shows only with a main orchestrator (`src/web/modules/shell/components/AppSidebar.tsx:167`).
- Command centre: `src/web/modules/orchestrator/components/BranchTile.tsx`, `src/web/modules/orchestrator/containers/use-orchestrator-decisions.ts`.
- Counts only: sidebar orchestrator badge (`src/web/modules/shell/containers/ShellContainer.tsx:182`, `:418`), boards list attention count (`src/server/services/orchestration/boards.ts:378`).
- The Inbox (`src/web/modules/inbox/`) does not show decisions.

So after LOCAL-256 removes the dashboard and the Command centre, no surface renders a decision, including the account items. The Accounts page already shows the same facts: the exhausted banner (`src/web/modules/accounts/components/ChainPanel.tsx:81`) and the `needs-login` state with a Re-login button (`src/web/modules/accounts/components/AccountRow.tsx:87`, `:120`).

#### Option B1: keep decision items for the surviving kinds

Keeps: `decision_items` table, `decision-items.ts`, `account-decisions.ts`, `decisions.route.ts`, `src/shared/decision-view.ts`, `src/shared/attention-queue.ts` decision rows, `src/web/components/attention/DecisionCard.tsx`, `src/web/queries/attention-actions-api.ts`, `src/web/queries/attention-actions-queries.ts`.

Changes:
- `DECISION_KINDS` shrinks to `other` (plus `ship_failure` only if A2). Drop `SERVER_OPTIONS`, `AUTO_APPROVED_KINDS`, `proposal`, `plan`, `consumedAt`, `ownerOf` and the `callerPolicy` call from `decision-items.ts`; drop `consumeDecisionItem` and the `usedIndexes` statements from `board-db.ts`, `board.store.ts`, `board-repository.ts`; drop `GATE_KINDS` from `decision-view.ts`.
- Rename `orchestratorId` to an optional `source` (value `"dispatch-accounts"`), or keep it with the constant. Stop appending `decision_raised` and `decision_answered` events, which no one reads after the orchestrator goes (`ORCHESTRATION_EVENT_KINDS`, `src/shared/types.ts:1957`).
- New home for `DecisionCard`: the Inbox page or a strip on the Accounts page, plus a global badge (the sidebar badge today hangs off the orchestrator entry, `src/web/modules/shell/domain/sidebar-orchestrator.ts`).
- Tests: prune `src/server/services/orchestration/decision-items.test.ts`, `src/server/routes/decisions-route.test.ts`, `src/shared/decision-view.test.ts`, `src/shared/attention-queue.test.ts`; rework `tests/e2e/scenario-LOCAL-159-account-login-decision.e2e.ts` to start its card from `/api/cards/:id/start`.

#### Option B2: remove the decision item store, replace account items

Deletes: `src/server/services/orchestration/decision-items.ts` and test, `src/server/services/orchestration/account-decisions.ts` and test, `src/server/routes/decisions.route.ts` and `src/server/routes/decisions-route.test.ts`, the router line in `src/server/routes/index.ts`, `DecisionItem`, `DECISION_KINDS`, `PLAN_SIZES`, `PlanEntry` in `src/shared/types.ts`, `decision_raised` and `decision_answered` event kinds, `src/shared/decision-view.ts` and test, decision rows in `src/shared/attention-queue.ts`, `src/web/components/attention/DecisionCard.tsx`, decision functions in `src/web/queries/attention-actions-api.ts` and `src/web/queries/attention-actions-queries.ts`, the decision store methods in `src/server/store/board-db.ts`, `src/server/store/board.store.ts`, `src/server/store/board-repository.ts` (leave the table in place or add a `DROP TABLE` migration).

Replaces account items with state that already exists:
- In `src/server/services/orchestration/account-chain.ts`: drop `raiseLoginDecision`, `raiseExhaustedDecision`, `closeDecision` deps, `handleDecisionAnswered` and the `onDecisionAnswered` registration; drop `chain.decisions` (`src/server/services/orchestration/account-chain-state.ts:38`, `:114`; old stored values are ignored by the parser change).
- The user sees `needs-login` and `exhausted` on the Accounts page already (`AccountRow.tsx`, `ChainPanel.tsx`); the login action is the existing Re-login button. Add one attention signal: a badge on the Accounts nav entry, computed from the accounts query the shell can already read, and optionally a Pushover push from the chain when an account enters `needs-login` or the chain is exhausted (`src/server/services/orchestration/push-send.ts`).
- Tests: rework `src/server/services/orchestration/account-chain.test.ts` and `account-chain-state.test.ts` cases that assert decisions; rewrite `tests/e2e/scenario-LOCAL-159-account-login-decision.e2e.ts` to assert the account state and the Re-login path.

#### Recommendation

Remove the store (B2). Five of the six kinds are orchestrator only, and the sixth, `other`, is used only for two account notices whose facts and action (exhausted banner, `needs-login` state, Re-login button) the Accounts page already shows. Keeping the store would mean a new rendering home, a new badge, an `orchestratorId` field that names no orchestrator, and a wake event with no reader, all to duplicate the Accounts page. B2 needs only a small attention badge on the Accounts entry (and optionally a push), and it removes a table, a route, a service, a shared view model and a web card. If A2 is chosen, `ship_failure` still does not need the store: the ship status view with a Retry button covers it.

### C. Group cards and blocked-by

#### Findings

**User path to create a group exists.** The group start dialog (`src/web/modules/card-actions/components/GroupStartDialog.tsx`, `src/web/modules/card-actions/containers/GroupStartContainer.tsx`) calls `POST /api/cards/group` (`src/server/routes/cards.route.ts:423`, `:465`), which runs `createAndStartGroup` (`src/server/services/orchestration/group-launch.ts:123`), then `createGroup` (`group-launch.ts:64`) and `startGroup`. Title suggestion is a user route too: `POST /api/cards/group-title` (`cards.route.ts:561`) calling `generateGroupTitlePhrase` (`src/server/services/orchestration/group-title-generate.ts:140`). No orchestrator is involved. `requireOrchestrationConfig` (`group-launch.ts:47`) only checks the general app config, despite its name.

**User path to set blocked-by exists.** The card detail field (`src/web/modules/detail/containers/BlockedByFieldContainer.tsx`, rendered at `src/web/modules/detail/containers/DetailPanelContainer.tsx:520` for `canBeBlocked` cards) calls `PUT /api/cards/:id/blocked-by` (`cards.route.ts:313`), which runs `setCardBlockedBy` (`src/server/services/orchestration/card-blocked-by.ts:43`). Blocked-by is only for single ticket cards: `canBeBlocked` excludes groups, group members and hidden orchestrator cards (`src/shared/blocked-by.ts:57`). The board chip comes from `blockerChip` (`src/shared/blocked-by.ts:41`, used at `src/web/modules/board/containers/BoardContainer.tsx:526`). The orchestrator path (`assertBlockers`, `checkCardBlockedBy` in `src/server/services/orchestration/orchestrator-tickets.ts:62`, `:104`) is a second writer that goes away.

**Unblock on Done (auto start) does not need the orchestrator, but uses orchestrator era policy.** `moveCard` to Done calls `startUnblockedCards` (`src/server/services/orchestration/card-move.ts:64`), from the user move route (`cards.route.ts:154`). The sweep (`src/server/services/orchestration/blocked-start.ts:143`) starts each ready card (`isReadyBlocked`, `src/server/services/domain/blocked-by.ts:124`). Its dependencies:
- playbook fallback `board.policy.groupPlaybook` (`blocked-start.ts:91`), cap `checkCap` on `ownerPolicy(card) ?? board.policy` (`blocked-start.ts:106`, `src/server/services/orchestration/supervisor-record.ts:48`). `ownerPolicy` falls back to the board policy when no orchestrator exists, so it works, but `concurrencyCap` (default 3, `src/shared/board-key.ts:75`) and `groupPlaybook` are edited only in the orchestrator Policy form (`src/web/modules/orchestrator/components/PolicyForm.tsx`).
- `resolveRepos` lives in `src/server/services/orchestration/orchestrator-groups.ts:64`, a file LOCAL-256 likely removes; it must move (for example into `group-launch.ts` or `boards.ts`).
- It writes `launch` through `store.setOrchestratorFields` (`blocked-start.ts:112`), which makes the card an `isLoopCard` (`src/shared/running-group.ts:29`).
- Only a manual move to Done (or the 60 s retry) triggers the sweep; a blocker whose PRs all merge without a Done move does not trigger it (pre-existing, `blocked-start.ts:40`).

**Blocked start gate.** The only gate that refuses a start of a card with open blockers is in the orchestrator `start_card` path (`src/server/services/orchestration/orchestrator-cards.ts:60`). The user start dialog does not refuse a blocked card. Removing the orchestrator removes the gate; nothing user facing changes.

**Orchestrator only group parts.** `dependsOn` and `startQueued` (`src/shared/types.ts:311`, `:314`) are set only by the orchestrator (`src/server/services/orchestration/orchestrator-groups.ts:199`, `:239`); the queue is drained by `startHeldGroups` (`src/server/services/orchestration/supervisor-pass.ts:88`). `recordStartFailure(wasQueued)` (`group-launch.ts:174`) requeues only queued groups. The dashboard ticket tile reads `dependsOn` (`src/web/modules/dashboard/domain/ticket-tiles.ts:82`).

**Group state events.** `recordGroupState` (`src/server/services/orchestration/group-state-events.ts:18`) is called from boot activity events (`src/server/bootstrap/index.ts:518`), the supervisor registry (`src/server/services/orchestration/supervisor-registry.ts:145`), start session (`src/server/services/orchestration/start-session.ts:326`), group launch (`group-launch.ts:188`) and the ship flow. Its only readers are the orchestrator wake (`src/server/services/orchestration/orchestrator-wake.ts:67`, `src/server/services/domain/orchestrator-wake.ts:69`) and the dashboard events query (`src/web/modules/dashboard/queries/orchestration-api.ts`, route `src/server/routes/boards.route.ts:58`). `src/server/services/domain/group-state.ts` serves only these writers.

**Cost line.** `groupCostLine` (`src/web/modules/detail/domain/group-cost-line.ts`) reads `GET /api/boards/:key/orchestration` (`src/server/routes/boards.route.ts:52`, `src/server/services/orchestration/orchestration-summary.ts:12`), which shows `budgetPerGroup` via `effectivePolicy` with an owner orchestrator override. It works for a user group with the board budget; the override part dies with orchestrators.

**Card fields.** `createdByOrchestrator` is written only by orchestrator services (`src/server/services/orchestration/orchestrator-tickets.ts:77`, `orchestrator-groups.ts:192`, `src/server/services/orchestration/release-prep.ts:119`) and read only by the dashboard (`src/web/modules/dashboard/domain/tickets-by-column.ts:23`) and the Command centre (`src/web/modules/orchestrator/domain/centre-graph.ts:228`). `ownerOrchestrator` is written by the same services plus hidden orchestrator card creation (`src/server/store/board.store.ts:4836`) and read by `ownerPolicy` (`supervisor-record.ts:37`), the orchestrator launch step (`src/server/services/orchestration/steps.ts:668`) and `src/shared/orchestrator-owner.ts`. Both are orchestrator only.

#### Option C1: keep user groups and blocked-by, strip only the orchestrator parts

Keeps: `src/shared/blocked-by.ts`, `src/server/services/domain/blocked-by.ts`, `src/server/services/orchestration/card-blocked-by.ts` (minus `assertBlockers`, only used by the orchestrator), `src/server/services/orchestration/blocked-start.ts`, `src/server/services/orchestration/group-launch.ts`, `src/server/services/orchestration/group-title-generate.ts`, `src/shared/running-group.ts`, `src/web/modules/detail/domain/blocked-by-field.ts`, `src/web/modules/detail/containers/BlockedByFieldContainer.tsx`, `src/web/modules/detail/domain/group-cost-line.ts`.

Deletes or changes:
- `dependsOn`, `startQueued`, `setGroupQueue` (store), `startHeldGroups` in `supervisor-pass.ts`, the `wasQueued` argument of `recordStartFailure`.
- `createdByOrchestrator`, `ownerOrchestrator`, `setOrchestratorFields` fields other than `launch` (store `board.store.ts:4676`, `board-repository.ts:398`); rename `setOrchestratorFields` to a `setLaunch` call.
- `ownerPolicy` becomes `board.policy` (callers `blocked-start.ts`, `supervisor-pass.ts`, `src/server/services/orchestration/supervisor-boot.ts:99`); `effectivePolicy` override in `orchestration-summary.ts`.
- Move `resolveRepos` out of `orchestrator-groups.ts`.
- Move the `concurrencyCap`, `groupPlaybook` and `budgetPerGroup` controls from the orchestrator Policy form to board settings, or fix them at defaults.
- Group state events: drop `group-state-events.ts`, `src/server/services/domain/group-state.ts` and the `group_state` kind, since no reader survives; remove the calls in `bootstrap/index.ts`, `supervisor-registry.ts`, `start-session.ts`, `group-launch.ts`.
- Fix the `isLoopCard` doc line (`running-group.ts:28`), which says "an orchestrator launched".

Size: small to medium, mostly deletions plus one settings move.

#### Option C2: remove groups and blocked-by with the orchestrator

Deletes the user group dialog and route (`GroupStartDialog.tsx`, `GroupStartContainer.tsx`, `src/web/modules/card-actions/views/GroupStartView.tsx`, `POST /api/cards/group`, `POST /api/cards/group-title`), `group-launch.ts`, `group-title-generate.ts`, the blocked-by field and route, `blocked-start.ts`, `card-blocked-by.ts`, `src/shared/blocked-by.ts`, the board chip, and the group branches across loop progress, cleanup, unwind and archive. This contradicts the ticket's KEEP list (multiple boards, cards, start dialog, sessions, worktrees) because group start and blockers are user features with their own UI and routes.

#### Recommendation

Keep both (C1). Group creation and blocked-by each have a complete user path (dialog or detail field, `cards.route.ts` route, service) that never touches the orchestrator, and the auto start on Done runs from the user move route. Only the edges are orchestrator only: `dependsOn` and the start queue, the `createdByOrchestrator` and `ownerOrchestrator` fields, the orchestrator start gate, and the `group_state` events whose only readers go away. Strip those, move `resolveRepos` out of `orchestrator-groups.ts`, and give `concurrencyCap`, `groupPlaybook` and `budgetPerGroup` a home in board settings so the auto start and the cost line stay configurable once the Policy form is gone.

## 12. Coverage check

Phase 1 compared the 525 files that contain "orchestrat" (`grep -rli orchestrat src tests scripts`) with the paths in sections 6 to 11. Routes that only import from `src/server/services/orchestration/` are covered by the "Checked and clean" line of section 6. These 14 files were not in any area map:

| Path | Action | Reason |
|-|-|-|
| `src/server/adapters/image-proxy.ts` | KEEP | Calls `getOrchestrationConfig`, the global config name. Not orchestrator code. |
| `src/server/adapters/markers/watcher.ts` | KEEP | Comment names the layer folder only. |
| `src/server/adapters/resolve-binary.ts` | KEEP | Comments at lines 8 and 42 name the session start saga, not the board orchestrator. |
| `src/server/services/infra/config-holder.test.ts`, `src/server/services/infra/config-holder-linear-key.test.ts`, `src/server/services/infra/config-holder-source-enabled.test.ts` | KEEP | Use `getOrchestrationConfig` and `setOrchestrationConfig`, the global config names. |
| `src/server/services/infra/hook-settings.test.ts` | EDIT | Remove the two tests of the orchestrator settings file (lines 43 and 60). Follows the `hook-settings.ts` row in section 7. |
| `src/server/services/infra/kickoff.test.ts` | EDIT | Remove the hidden orchestrator card test (line 84). Follows the `kickoff.ts` row in section 7. |
| `src/shared/blocked-by.test.ts` | EDIT | Remove the orchestrator card case (line 121). Follows the `src/shared/blocked-by.ts` row in section 8. |
| `src/shared/board-key.test.ts` | EDIT | Remove `orchestratorModel` (line 47). Follows decision D. |
| `src/shared/hidden-card.test.ts` | DELETE if H1 | Goes with `src/shared/hidden-card.ts`. |
| `src/shared/orchestrator-limits.test.ts` | EDIT | Follows the removed exports of `src/shared/orchestrator-limits.ts` (section 8). |
| `src/shared/orchestrator-models.test.ts` | EDIT | Remove `DEFAULT_ORCHESTRATOR_MODEL` cases if section 8 removes the export. |
| `src/shared/orchestrator-settings.test.ts` | DELETE | Goes with `src/shared/orchestrator-settings.ts`. |

Other checks:

1. `native/` has no file that contains "orchestrat".
2. `package.json`: remove the dependency `@modelcontextprotocol/sdk`. After the removal its only user is `src/server/test-support/orchestrator-client.ts`, which section 10 deletes. Also remove the script `test:e2e:engine-close` and the `docs/orchestration` entry in `files` (section 10, part 3).
3. Line numbers in sections 6 to 11 come from the mapping agents at `6f41e09f`. Phase 1 checked that every cited path exists. Phase 1 did not check every line number again.
