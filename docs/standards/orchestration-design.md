# Orchestration Design Records

Status: accepted. Date: 2026-10-05. Ticket: LOCAL-83. Evidence: `docs/research/orchestration-research.md` (cited as "research" with a section, an action `A<n>` or a failure `F<n>`).

These records govern the tickets LOCAL-84 to LOCAL-93. A later ticket follows the record. A change to a record is a new dated entry in this file, not an edit of the old text.

LOCAL-256 (2026-12-07) removed the board orchestrator. It deleted the records D-4 and D-7 to D-10 and the tool reference, and it edited D-3 and D-6. The entry LOCAL-256 under "Scope changes" gives the details. The other entries under "Scope changes" stay as history.

## Key rules

- A board is one project: a key, a name, a workspace root, its repositories, its policy and its cards. There is no project level above a board (D-1).
- On a new board, a card id is `<KEY>-<n>`: `<KEY>` is the board key, and `<n>` comes from one counter per key. The default board keeps `LOCAL-n` for tickets and `GROUP-n` for groups (D-2).
- The supervisor restarts a stopped loop. Only the user resumes a loop that the `stop` usage policy or the budget stopped (D-3).
- Unit progress comes from the server reader of the loop files (D-5).

## Glossary

- **Board:** one project. It has a key, a name, a workspace root, a list of repositories with a base branch each, a policy, its cards and its events (D-1).
- **Default board:** the board with the key `LOCAL`. The migration creates it and gives it every existing card, event and archive row.
- **Card:** a ticket or a group on one board. Its id is its identifier (D-2).
- **Group:** a card with `source` set to `group`. It has member tickets and one session that runs a loop.
- **Supervisor:** deterministic server code. It watches each live session, detects typed states and does the actions that need no judgment (D-3).
- **Loop:** one group session, or one card that the blocked start launched, that works through a roadmap or a PRD.
- **Unit:** one roadmap entry, usually one ticket. A unit has one PRD and one stacked branch.
- **Phase:** one numbered step of a unit PRD. A phase ends at a gate.
- **Gate:** a script result that marks a phase or a unit as passed. Only the gate script writes a pass line.
- **Policy:** the per-board settings that limit the loops and the supervisor (D-6).

Term rule: in this codebase, "orchestration" also names the session start saga (`services/orchestration/`, the ARCHITECTURE section "Orchestration Saga"). The saga keeps its name. New text says "supervisor" for the server code. D-3 sets where the new code goes.

## Decision records

### D-1: Board model

**Date:** 2026-10-05

**Status:** accepted

**Decision:** A board is the project. No project level holds boards. A board row has these fields: `key` (also the board id, set at creation, never changed), `name`, `workspaceRoot`, `repositories` (each a path, a base branch and a check command, default `npm run check`, which the server runs with `NODE_ENV` unset as in SI:18), `linearTeamKeys` (optional), `lastUsedFolder`, `policy` (D-6), `orchestrators` (D-7), `createdAt`, `archived`. The default board takes its workspace root and repositories from the `Config` fields `workspaceRoot`, `repoPaths` and `baseBranches`, as today. So `Config` and `config.json` keep every field ("Do Not Change" contract items 1 and 4). An edit of the default board writes these `Config` fields. A new board stores these values on its own row. Cards, events and archive rows carry the board key. These stay global: Claude accounts, the vault, connections, the inbox sources and their items, playbooks, push subscriptions, and the settings that are not a board field. An inbox item has no board. When the user promotes an item, the new card goes to the selected board. The Inbox page shows the global items plus the Inbox-column cards of the selected board. The Linear poller puts a new card on the board whose `linearTeamKeys` holds the team key of the issue, else on the default board. The `Card` type and the `BoardSnapshot` gain the board key. That is a deliberate change of the "Do Not Change" contract item 1, and the ticket that makes it updates the contract text in the same change.

**Amendment (LOCAL-102):** `name` is the only required field of a board create. The server derives the key from the name. The repository list is optional and can be empty. The default folder is `<workspaces root>/<key>`, and the server makes it on create. The MCP tool `create_board` creates a board from a name through the same service. `get_board_workspace` lists all boards.

**Reason:** the manual run was one project per board in practice (each group payload had one `folder` and one `repos` entry, H25:96-104), and one level keeps every route, query key and URL to one scope parameter.

**Rejected:**

- A project that holds several boards: no action of the manual run needs two boards in one project (research section 3.1), and it adds a second scope to each route.
- Boards as a tag filter on one board: a tag cannot own a workspace root, a policy or a concurrency cap.
- An opaque board id beside the key: the key is unique and fixed, so a second id only adds a mapping.
- Accounts, vault or connections per board: one person owns them for the whole machine, and a copy per board splits secrets.
- A board id on inbox items: an item from Gmail or Calendar has no project until the user promotes it.

**Governs:** LOCAL-85, LOCAL-86, LOCAL-87, LOCAL-92

**Evidence:** research section 2 (no board id exists; Inbox rows are items plus Inbox-column cards, `web/features/inbox/InboxView.tsx:110` at the time, now `web/modules/inbox/`; the snapshot is a "Do Not Change" contract); the group payload at H25:96-104.

**Amendment, 2026-10-06 (LOCAL-84):** the `Config` fields `repoPaths` and `baseBranches` are retired today: the config loader drops them and logs that they are no longer used (`server/bootstrap/config.ts:360`, `:472-476`). So the default board reads `workspaceRoot` from `Config`, and its repositories from the workspace folders in the store (`workspaceFolders`, Settings, Workspaces), as today. The default board has no stored base branch: the start picks it, as today. Its check command is `npm run check`. An edit of the default board writes `workspaceRoot` to `Config` and the folder list to `workspaceFolders`. A new board stores these values on its own row, as above.

### D-2: Card identifiers

**Date:** 2026-10-05

**Status:** accepted

**Decision:** A card id is `<KEY>-<n>`. On a new board, tickets and groups take `<n>` from one counter for that key. The default board keeps `LOCAL-n` for tickets and `GROUP-n` for groups, with the counters of today. The counters stay in the one global counter map that is keyed by prefix (`identifierCounters`). A board key matches `^[A-Z][A-Z0-9]{1,5}$`. Board creation rejects a key that is `LOCAL`, `GROUP`, the key of another board, or a Linear team key that the store or the Linear team list knows at that time. When a Linear team with an equal key appears later, the board shows a warning, and the poller skips each issue whose identifier is already a card id. The tmux session is `dsp-<id>`, the branch is `<id>`, the session folder is `<workspaceRoot of the board>/<id>`, and each worktree is `<session folder>/<repository folder name>` ("Do Not Change" contract item 8). A second session of a card is `<id>-<ordinal>`, as today. Group detection stays on `card.source`.

**Reason:** five validators accept only `^[A-Za-z0-9]+-\d+$`, and the second session appends `-<ordinal>`, so one hyphen before the number keeps every id, tmux name, branch and folder valid with no validator change.

**Rejected:**

- `<KEY>-GROUP-n` for groups: it fails the five validators and collides with the `-<ordinal>` suffix of a second session.
- `LOCAL-n` and `GROUP-n` on every board: the id must show the board in tmux lists, branch names and PR titles across repositories.
- A counter row per board: the prefix map already keeps ids unique, because each key is unique.
- Random ids such as UUIDs: they fail the validators and a person cannot read them.

**Governs:** LOCAL-85, LOCAL-86, LOCAL-87

**Evidence:** research section 2 (validators at `server/services/orchestration/steps.ts:56`, `server/routes/cards.route.ts:253`, `:310`, `:344`, `server/services/orchestration/linear-sync.ts:26`; the counter map at `server/store/board-db.ts:78`; `sessionName` drives tmux, branch and folder at `server/services/orchestration/steps.ts:108-112`; group detection at `server/services/infra/kickoff.ts:257`).

### D-3: Supervisor duties

**Date:** 2026-10-05

**Status:** accepted

**Decision:** The supervisor owns each duty that needs no judgment. The supervisor restarts a stopped loop. The user owns each duty that needs judgment (LOCAL-256).

| Duty                     | Owner      | Trigger and rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Watch each live session  | Supervisor | One watcher per tmux session in one registry. A second start for the same session does nothing (F5). It extends the marker watcher tick.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Detect the state         | Supervisor | States: `working`, `idle`, `needs_input`, `permission_prompt`, `handoff_ready`, `roadmap_complete`, `usage_limit_dialog`, `usage_limit_wait`, `api_error`, `stale`, `lost`, `shell_prompt`, `paused`, `frozen` (LOCAL-170: an idle compaction left claude unable to take input; relaunched with resume after 15 minutes). Sources: the pane, the transcript growth and the engine file. A state that a pane text match finds is confirmed by a second source before an action, for example `handoff_ready` needs the engine file at `handoff-pending`. A question is `needs_input` with no marker: the last assistant message in the transcript ends with a question, or the pane shows a choice prompt (F1, F15, F20, F22, F24).                                                                                                               |
| Idle                     | Supervisor | The pane is unchanged for two polls in a row (three equal reads 60 s apart, 120 s) while the pane shows no busy sign (`watch-loops.zsh` rule, F1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Stale                    | Supervisor | No transcript growth for 15 minutes while the state is `working` (F1, F8).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Send input               | Supervisor | One function: clear the input line, type the text with `send-keys -l` after the end of options separator (a trailing semicolon gets a backslash before it), wait 1.5 s, send `Enter` as a separate key, then find the text in the newest transcript. If it is not there, send `Enter` once more and check again. Then report `confirmed` or `unconfirmed`. While the session shows "warming up", it waits for the ready state for up to 60 s, else it reports `unconfirmed`. A pane whose input box row (the first row between its last two rule lines) is not the prompt line, such as a box left in bash, memory or background mode, is not ready. Text longer than 500 characters (half of the smallest size seen to fail, about 1000) goes to a file in the session folder, and the send is a one-line pointer to that file (F6, F14, F19). |
| Restart a stopped loop   | Supervisor | A loop at `idle` with an active engine file, no marker and no question gets one continue prompt that points at its `progress.md` and `resume.md`. A second stop in the same phase becomes `needs_input`. A loop at `needs_input` gets no continue prompt; it waits for the user. A `lost` session (tmux gone) or a `shell_prompt` session (Claude exited and the pane is at a shell prompt, `paneAtPrompt`) is resumed through the resume saga with the loop `resume.md` prompt. If that resume fails, the session waits for the user.                                                                                                                                                                                                                                                                                                          |
| Context handoff          | Supervisor | At `handoffPercent` on the status line, send the handoff request; the loop hands off at its next phase boundary. At `handoffHardPercent`, if the loop has not handed off, send a hard request; the loop writes `progress.md` and hands off at once. Both thresholds use the stored status-line percent, never a self estimate (F4). On `handoff_ready` with the engine file at `handoff-pending`: clear, wait for ready, send the resume prompt (it restates the marker rule and tells the new session to write its own id into the engine file, as in the manual run, HR:5, RL:11), then confirm the new id in the engine file. Then cancel a repeated handoff request if one arrives. (F4, F11, F20).                                                                                                                                         |
| Usage limit              | Supervisor | At the dialog, select the wait option. Usage credits are never selected. With `usageLimit` `stop` (D-6), mark the session `needs_input` and send nothing. With `wait`: if the engine file is `handoff-pending`, cancel the automatic continue once and resume a fresh session after the reset; else send one continue prompt at the reset time plus 2 minutes (F3, F10, F12). The account chain of LOCAL-94 plugs in at this step.                                                                                                                                                                                                                                                                                                                                                                                                              |
| API error or a sleep cut | Supervisor | One continue prompt, then `needs_input` (F2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Permission prompt        | Supervisor | Decline the dangerous delete prompt and record the command. Deny the held peer message dialog and record it. Each other prompt becomes `permission_prompt` for the user (F8, F9, F18).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Keep the machine awake   | Supervisor | Hold one `caffeinate -is` child (the manual fix, H05:54) while at least one session runs; stop it when none runs; record a wake after a sleep (F2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Close a finished loop    | Supervisor | On `roadmap_complete`: the pane shows the completion promise and each unit row of the roadmap says `built, awaiting /ship`. If the engine file is still active, rename it to `.done` (F21).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| PR and merge events      | Supervisor | Watch the PRs of each group with `gh` and record state changes, including a merge that the user makes by hand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Budget                   | Supervisor | When the cost of a group reaches `budgetPerGroup`, mark the session `needs_input` with the reason `budget` at the next gate event (A19).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

New server code goes in the existing layers: supervisor files in `services/orchestration/` with the name prefix `supervisor-`, and pure state detection in `services/domain/`. The supervisor is a producer. It writes board state only through store mutations in the one store queue. It acts only through adapters: the tmux adapter (pane reads, keys and text), the exec adapter (`gh`, and the long-lived `caffeinate` child, which LOCAL-89 adds to the named exceptions of backend rule 7 in `code-review-rules.md`), and file access to the loop files (reads, the rename of the engine file, the pointer file). With `supervisor` off, no supervisor duty runs.

**Reason:** 16 of the 27 manual actions need no judgment, and 23 of the 25 failures have a rule that code can apply; F13 and the subagent brief of F18 are rules that the playbook states (research section 3); a model that polls pays tokens for each check and loses its watcher every 30 minutes (F7, F16).

**Rejected:**

- The orchestrator model watches and restarts loops by polling: it costs tokens per check, and its wait tools expire (F7, F16).
- A separate daemon process beside the server: it is a second writer, which "Do Not Change" contract item 9 forbids.
- A watcher inside each loop session: it stops when the session stops, which is the case it must detect.
- A new service folder for the supervisor: the backend standard has three service folders, and the term rule covers the name clash.

**Governs:** LOCAL-88, LOCAL-89, LOCAL-90, LOCAL-91, LOCAL-92

**Evidence:** research section 3.1 (A8 to A14, A17, A18 (the engine file part; the Done move is in D-8) and A22 go to the supervisor; A15 becomes the dependency hold; A21 becomes the dashboard (D-5 progress, D-6 budget); A26 is not needed, because the policy (D-6) and the playbook hold the rulings; for A27, LOCAL-89 adds `crossSessionInbound: refuse` to the generated hook settings (`server/bootstrap/hook-setup.ts`, H30:26), and no `.roadmap` link is needed, because the link served the resume script (H30:33) and the reader reads `.roadmap` at the session root; A4 and A6 are deterministic too, but they stay with the orchestrator because they carry out its own calls A2, A3 and A5), section 3.2 (F1 to F25), section 2 (the marker watcher reads the pane at `server/adapters/markers/watcher.ts:150`; the start saga already answers dialogs at `server/services/orchestration/steps.ts:387-408`); research section 6 (Composio settle window, Operator silence threshold).

Amendment, 2026-10-10 (LOCAL-98): `crossSessionInbound` is a setting now, not a fixed `refuse`. `Config.crossSessionInbound` is `accept`, `hold` or `refuse`, and the default is `accept`. The value applies to a session that a user starts from a ticket. A session that runs a playbook whose name starts with "Roadmap Loop", and a board orchestrator session, get `refuse`, unless the board policy field `crossSessionInbound` or the start request sets a value. The order for each launch is: the start request value, then for a Roadmap Loop or orchestrator launch the board policy value or `refuse`, then the config value. Reason: a held message from the claude-mem observer stopped an unattended loop and once removed a roadmap approval (research F9), but the user sends context to a ticket session from a main session. The server writes one settings file for each value, and each launch passes the file of its value. The supervisor still denies a held peer message dialog, which can occur only with `hold`.

### D-5: Loop progress protocol

**Date:** 2026-10-05

**Status:** accepted

**Decision:** Unit progress comes from the server reader of the loop files. The reader is the one source of truth. It reads, for each group card: the roadmap file at the session root (units, `Status:` lines, PRD paths), `.roadmap/<slug>/progress.md` (the current unit and phase), each unit PRD (the phase count and names from the `### Phase <N>:` headings), the `state.md` and `attempts.md` files of the current unit (pass lines and failed attempts), and the engine file `.claude/ralph-loop.local.md` (active, iteration, session id, `handoff-pending`). The session root is the workspace path of the group card. For a group with more than one repository, the reader uses the repository folder whose `.planning/` holds the PRD that the roadmap names. The value of a `Status:` line is its text before the first opening parenthesis. The reader is read-only and tolerant: a missing or malformed file gives a partial result and a warning. It runs on a file change and every 60 s. The last good result is stored on the group card and sent in the snapshot. The reader writes the card only when the result changes. LOCAL-256 removed the gate report route `POST /api/loops/report` and its gate event. The reader alone keeps the progress. One status-line parser on the marker watcher tick reads the context percent, the model, the cost and the usage meters from the pane of every session, whatever the `supervisor` value, and stores them on the session. The parser reads the status line format of this machine (WL:39); a session with another format gets empty meters. The supervisor reads the stored context percent for its handoff rule. New fields under "Do Not Change" contract item 1: `boardKey` on `Card` and `BoardSnapshot` (D-1), `ownerOrchestrator` and `loopProgress` on a group card (D-7, this record), `dependsOn` on a group card (D-3), and `state`, `stateReason` (for example `usage_stop`, `budget`, `stop_session`, `supervisor_gave_up`), `stateSince`, `contextPercent`, `model`, `cost` and `usage` on the persisted `Session` record (D-3), which the card holds in `sessions`. LOCAL-88 extends the session projection so the card mirrors them for the active session. `SessionFields`, the saga input, does not change. The ticket that adds a field updates the contract item 1 text in the same change.

**Reason:** a loop that forgets to report still shows correct progress, and only one writer produces the progress fields.

**Rejected:**

- The report alone: a loop that skips a report shows stale progress, which is the lag that agent teams report (research section 6).
- The reader alone: progress lags a gate by up to 60 s, and no gate event exists for the activity log.
- Progress fields written by the loop into the store: the model becomes a second source of truth.

**Governs:** LOCAL-88, LOCAL-92

**Evidence:** research section 2 (loop file layout; the hook token variables at `server/services/domain/claude-launch.ts:32-34`); research A8, A15, F4, F15.

### D-6: Policy per board

**Date:** 2026-10-05

**Status:** accepted

**Decision:** Each board has one policy. Only the user changes it, on the board settings page (LOCAL-256).

| Field                | Values                                                                     | Default                                         |
| -------------------- | -------------------------------------------------------------------------- | ----------------------------------------------- |
| `concurrencyCap`     | number of loops that run at once on this board                             | 3                                               |
| `loopModel`          | the model and effort for group sessions                                    | the session settings of today                   |
| `handoffPercent`     | context percent on the status line that starts a handoff                   | 50                                              |
| `handoffHardPercent` | context percent at which the supervisor sends a hard handoff request (D-3) | 80                                              |
| `usageLimit`         | `wait` (wait for the reset, then continue) or `stop` (mark needs input)    | `wait`                                          |
| `budgetPerGroup`     | a cost limit per group, or none                                            | none                                            |
| `supervisor`         | `on` or `off`                                                              | `off` on the default board, `on` on a new board |

Usage credits are not a value of any field. With `supervisor` off, the board behaves as today (D-3).

**Reason:** the manual run changed four of these values by a user rule (model, cap, handoff and the usage rule, research A20), and a board with no policy change must behave as today.

**Rejected:**

- One global policy: projects differ in risk and in repository count.
- A policy per group: it multiplies the settings, and the manual run set each rule for all loops at once (A20).
- A cap of 2: three loops on the 8 GB machine gave load 9 to 10 and test timeouts, and the user set the cap of 2 on 2026-09-30 (research F23, FLS:8). The user raised it to 3 on 2026-10-05 (H05:42), and three loops run now. The default follows the latest user rule. The user can set 2 on a small machine.
- A usage credits option: the user rule forbids it (H05:44, RR:2).

**Governs:** LOCAL-89, LOCAL-90, LOCAL-91, LOCAL-92

**Evidence:** research A20 (H30:23, H30:24, H05:42, H05:43), F10, F23, research section 6 (Operator cap, Devin and Agent SDK budgets).

## Scope changes

### LOCAL-84

Confirmed. Inputs from these records: the states of D-3, the policy fields of D-6, the decision items of D-3 and D-7, and the ship states of D-8.

### LOCAL-85

Change: inbox items get no board key (D-1). The counters stay in the global prefix map; there is no counter row per board (D-2). The board key is the board id. The board row holds the workspace root, the repositories, `linearTeamKeys` and the last used folder. The snapshot gains the board key, and the "Do Not Change" contract item 1 text changes in the same PR (D-1). Key validation includes known Linear team keys (D-2). The store keeps writing the legacy `localTicketCounter` and `groupTicketCounter` fields next to `identifierCounters` for the `LOCAL` and `GROUP` prefixes. `Config` keeps `workspaceRoot`, `repoPaths` and `baseBranches` as the source of the default board (D-1). The new fields follow contract item 1 (D-5).

Amendment, 2026-10-06 (LOCAL-84): `repoPaths` and `baseBranches` are retired. The default board reads `workspaceRoot` from `Config` and its repositories from the store `workspaceFolders` (D-1 amendment).

### LOCAL-86

Change: the board scope is an optional `board` query parameter on collection routes; card routes look up the board key that is stored on the card; no parameter means the default board (D-4). The "Do Not Change" contract item 3 text gains the parameter. The Linear poller places cards by `linearTeamKeys` (D-1).

### LOCAL-87

Change: the Inbox page shows the global items plus the Inbox-column cards of the selected board (D-1). The board create and edit form has the `linearTeamKeys` field (D-1). The board shows a warning when a Linear team key equals its key (D-2). The edit form shows the key read-only (D-1). The edit form of the default board writes the `Config` fields through the config holder (D-1).

Amendment, 2026-10-06 (LOCAL-84): the edit form of the default board writes `workspaceRoot` to `Config` and its repositories to the store `workspaceFolders` (D-1 amendment).

### LOCAL-88

Change: the report route only records a gate event and starts a new read; the reader is the one source of progress (D-5). The route uses the `x-dispatch-token` header of the session. The reader also reads each unit PRD for the phase count and names. One status-line parser on the marker watcher tick stores the meters on every session, whatever the `supervisor` value (D-5).

### LOCAL-89

Change: the code goes in the existing layers with the `supervisor-` prefix (D-3). The supervisor detects 12 states, not 10: the added states are `lost` (tmux gone) and `shell_prompt` (Claude exited) (D-3). It restarts a stopped loop: one continue prompt, then `needs_input`, and the resume saga for `lost` and `shell_prompt` (D-3). It holds a group until its dependencies merge, and it stops a group at its budget (D-3). It adds `crossSessionInbound: refuse` to the generated hook settings (A27, F9). It extends the ARCHITECTURE section "Tmux Invocations" and the SHELL-01 entry of `code-review-rules.md` for the new typed surface. It watches PR and merge events, and it closes a finished loop (D-3). The send function writes text longer than 500 characters to a file and sends a one-line pointer (D-3). Fixed values, not policy fields: idle after the pane is unchanged for two polls in a row, 60 s apart (120 s), stale after 15 minutes with no transcript growth, one continue prompt after an API error (D-3). At a usage limit with `handoff-pending`, the supervisor cancels the automatic continue and resumes a fresh session (D-3). At the usage limit dialog the supervisor always selects the wait option. The `stop` policy then marks the session `needs_input` (D-3, D-6). Prompts other than the dangerous delete and the peer message go to the user (D-3). The send function keeps the tmux argv of "Do Not Change" contract item 5. The default board starts with the supervisor off (D-6).

### LOCAL-90

Change: the tool reference lives in this document (Tool reference). The PR title and body come from the orchestrator (D-8). The events route gains a `since` cursor for `list_events` and `wait_for_event` (D-4). The MCP server is the `dispatch mcp` subcommand (D-4). With `open_prs` rights, the ship flow waits for the user to merge each PR before the next branch (D-8). `create_decision_item` is a tool (D-3). `stop_session` interrupts the turn and leaves the process alive (D-4). `move_card` rejects a move to Done for a card that the orchestrator did not create (D-9).

Amendment, 2026-10-07 (LOCAL-90): the orchestrator token registry stores only the SHA-256 hash of each token in a store table, and a user route mints the token (U3-02).

Amendment, 2026-10-07 (LOCAL-90): `list_events` and `wait_for_event` read the `orchestration_events` table with a `since` id, and `GET /api/events` also gains `since` (U3-05).

Amendment, 2026-10-07 (LOCAL-90): a base branch name must also pass a local `git check-ref-format --branch`, because the pattern alone accepts `base/a//b` (U3-07).

Amendment, 2026-10-07 (LOCAL-90): `create_group` refuses a direction that holds the status marker with 400 and the marker reason, as for ticket text (U3-07).

Amendment, 2026-10-07 (LOCAL-90): `start_group` answers 409 `already-started` only when the group runs or has a live session, so a group whose sessions are all lost or ended can start again and the budget refusal can fire (U3-07).

Amendment, 2026-10-07 (LOCAL-90): all five session tools refuse a `budget` or `usage_stop` session with 403 `user must resume`, a second session tool on a card while one runs answers 409 `session-busy`, and the `send_input` text must hold a character that is not a space (U3-08).

Amendment, 2026-10-07 (LOCAL-90): ship step 1 is `git fetch origin` and then `git merge --no-edit origin/main` on the branch. A conflict runs `git merge --abort` and stops the flow at `merging_main` with a `ship_failure` decision item, because the flow never edits code (U3-14).

Amendment, 2026-10-07 (LOCAL-90): ship step 2 passes when the files of `git diff --name-only origin/main HEAD` are a subset of the files that the branch changed itself, and else stops at `checking` with the extra files in the reason (U3-14).

Amendment, 2026-10-07 (LOCAL-90): a stopped or done flow has no resume step, and a new `start_ship` call lists the branches that are still to ship (U3-14).

Amendment, 2026-10-07 (LOCAL-90): `start_ship` also answers 409 `no-workspace` and 409 `no-git-identity`, and 400 `invalid-branches` for a repeated branch name. An empty repository `checkCommand` skips step 3, and a stopped flow also sets `finishedAt` (U3-14).

### LOCAL-91

Change: the concurrency cap default is 3 (D-6). The policy has the `supervisor` field (an orchestrator needs it on), the `usageLimit` value `stop` and the `handoffHardPercent` field (D-6). An extra orchestrator override can only narrow the policy (D-7). Only the user answers a decision item, and the orchestrator never approves a permission prompt (D-9).

### LOCAL-92

Change: the attention queue also lists `permission_prompt`, and a `lost` or `shell_prompt` session whose resume failed (D-3). The dashboard reads the states of D-3, the progress of D-5 and the ship state of D-8.

### LOCAL-93

Confirmed. The removal note names `watch-loops.zsh`, `resume-loop.zsh`, `resume-after-reset.zsh`, `handoff-request.md` and the `keepawake` tmux session.

### LOCAL-95

Change: `start_ship` ships a group with no loop progress when its card is in Agent done, its branch is the session branch of the group, each branch is ahead of its base and the worktree is clean (D-10). D-8 keeps its text for a group with loop progress. The policy gets one more D-6 field, `groupPlaybook` (a playbook name or null, default null): only the user sets it, and `create_group` uses it when no `playbook` is given and that playbook exists. A policy save that omits `groupPlaybook` keeps the stored value, and a save with `groupPlaybook` null clears it.

### LOCAL-96

Change: a new event kind `group_state` tells the orchestrator about an important change of a group. The event has the group card as `cardId`, and its data is `{ state, reason }`. `state` is one of `agent_done`, `needs_input`, `start_failed`, `shipped`, `ship_stopped`, `loop_error` and `usage_limit`. The server writes it in four places: the `status_agent_done` and `status_needs_input` activity events of a group card, the end of a ship flow (`shipped` or `ship_stopped`), a failed group start, and a supervisor state change of a group card to `api_error`, `stale`, `lost` or `shell_prompt` (`loop_error`) or to `usage_limit_dialog` or `usage_limit_wait` (`usage_limit`). The orchestrator card and a ticket card never write it. A state that repeats the last `group_state` event of the same card, with no other `group_state` event of that card in between and no `supervisor_state` event of that card to `working` after it, is not written. `wait_for_event` takes the kind in `kinds`, and `list_events` returns it.

Change: the Board Orchestrator playbook step 7 tells the orchestrator to end every turn with `wait_for_event` on `decision_answered`, `group_state` and `intake_submitted` with `timeoutSeconds` 55, and a new line says that a message that starts with "Dispatch wake:" comes from Dispatch. The supervisor types that wake line into an idle orchestrator pane (see ARCHITECTURE, Orchestrator Session). Reason: in the G19 real run the orchestrator ended its turn after each action and slept until a person typed.

### LOCAL-97

Change: a new read tool, `get_board_workspace`, answers the folder of the board, its repositories with their base branch and check command, the playbook names and the group playbook. The `repos` input of `create_group` is now optional. When `repos` is omitted, the group uses every repository of the board with its base branch. A repository with no base branch answers 400 `missing-base` with its `path`. The default board stores no base branch, so its repositories answer base null; there the orchestrator passes `repos` with a base, for example a branch that it makes with `create_base_branch`. On the default board the workspace folders are its repositories for `create_group`, `create_base_branch` and `start_ship`. A board with no repository answers 400 `invalid-repos`. Both refusals come before any write. An explicit `repos` keeps its checks. The Board Orchestrator playbook tells the orchestrator to call `get_board_workspace` first, to omit `repos` and to ship a group in Agent done when its `shipRights` allow it. The tool count is 26.

Reason: in the G19 real run the orchestrator asked the user for a repository path and a base branch that the board already held.

### LOCAL-103

Date: 2026-10-10.

Change: a rule book, `docs/orchestration/rulebook.md`, tells the orchestrator how to triage an intake, judge the playbook of each ticket, group tickets, write one plan, start work, write directions, monitor, ship and release. It ships in the package. Two read tools, `get_rulebook` and `list_playbooks`, give the rule book and the playbooks with their when lines. A new tool, `start_card`, starts one ticket card with a playbook and a direction, the way the start dialog does. The tool count is 29.

Change: the concurrency cap of D-6 now counts a running group and a running ticket card that an orchestrator launched. A card or group in Agent done holds no slot. This amends the meaning of the cap in D-6, which counted groups only.

Change: a playbook can have a `when` line in its front matter, 300 characters or fewer. The seeded playbooks carry one. A seeded file gets the current seed when the SHA-256 hash of its content is in the retired set of its slug, so a file that the user edited stays as it is. A new seeded playbook, Roadmap Loop, runs several related tickets as one stack. The Board Orchestrator playbook now loads the rule book and holds only the loader steps and the rules of D-9. Part 2 follows: monitoring of a single card, and ship and release of a single card.

Reason: the G19 and G20 real runs, and the user note of 2026-10-10.

### LOCAL-98

Change: `crossSessionInbound` moves from a fixed `refuse` in the hook settings to a setting with the default `accept` (D-3 amendment, 2026-10-10). Roadmap Loop and board orchestrator sessions keep `refuse` unless the board policy or the start request sets a value. The board policy gains the nullable field `crossSessionInbound` (D-6). The start route gains the optional field `crossSessionInbound`, and the card keeps it with the start intent. Settings shows the value next to the Claude arguments.

Reason: the user sends context from a main session to a ticket session with a cross-session message, and the fixed `refuse` blocked each of these messages on 2026-10-09.

### LOCAL-104

Date: 2026-10-11.

Change: the decision kinds gain `plan`. The orchestrator raises its plan as one `plan` item with one structured entry for each ticket or group: the reference, the playbook, the order and the size. The server gives a `plan` item the options approve and reject, with approve recommended, and the user answers it as before. The rule book section 5 tells the orchestrator to use the kind `plan`. The tool count stays 29.

Reason: the command centre (LOCAL-104) shows the planned tickets and groups as branches, and a free text plan cannot tell them apart.

### LOCAL-98

Change: `crossSessionInbound` moves from a fixed `refuse` in the hook settings to a setting with the default `accept` (D-3 amendment, 2026-10-10). Roadmap Loop and board orchestrator sessions keep `refuse` unless the board policy or the start request sets a value. The board policy gains the nullable field `crossSessionInbound` (D-6). The start route gains the optional field `crossSessionInbound`, and the card keeps it with the start intent. Settings shows the value next to the Claude arguments.

Reason: the user sends context from a main session to a ticket session with a cross-session message, and the fixed `refuse` blocked each of these messages on 2026-10-09.

### LOCAL-109

Date: 2026-10-11.

Change: a loop card is a group card, or a ticket card that `start_card` started. The loop progress reader reads a single PRD loop of a loop card. It takes the PRD path and the slug from the engine file. It stores one unit with the phases of the PRD.

Change: a new read tool, `get_card_progress`, gives that progress and the last status marker. The tool count is 31 with `create_board` of LOCAL-104.

Change: the `group_state` events, the gate reports and the wake cover every loop card. A failed start of a launched ticket card writes `group_state` `start_failed`. Held starts and the budget stop stay group only. This amends LOCAL-96.

Change: the handoff request and the resume prompt of a single PRD loop name `resume.md` in the feature folder of the PRD. The request has no progress ledger step.

Change: the dashboard progress section shows a running loop card.

Change: a single PRD loop that prints its completion promise gets the close loop action, the same as a roadmap loop.

Reason: the orchestrator could not follow a single card that it started (LOCAL-109 scope items 1 and 2).

### LOCAL-109 part B

Date: 2026-10-14.

Change: `start_ship` also ships a single ticket card that `start_card` started (D-10 amendment). The card must be in Agent done and it ships its session branch.

Change: a new read tool, `list_accounts`, gives the Claude accounts with the active id, the state and the usage windows of each account. It gives no email, organization, login time or token. `start_card` gains the optional input `account`.

Change: a new write tool, `release_prep`, creates the To Do card `Release v<next version>` for a bump, the features and the pull requests. A new seeded playbook, Release, runs that card. It is the eighth seeded playbook. The tool count is 33.

Change: the rule book lines that raised a decision item for a single card ship or a release now name `start_ship`, `release_prep`, `list_accounts` and `send_input`.

Reason: the orchestrator could ship only a group, had no release tool and could not choose an account (LOCAL-109 scope items 3 to 6).

### LOCAL-136

Date: 2026-10-17.

Change: `start_ship` also ships a single ticket card that the user started from the board (D-10 amendment). A ticket card passes the first check when it has a `launch` or a session branch. It must be in Agent done, and it ships its session branch with the ahead and clean checks of a launched ticket card. A ticket card with no `launch` answers 400 `not-group-card` when it has no session branch, is a group member or is a review card.

Change: rule book section 9 tells the orchestrator to ship a single card in Agent done through `start_ship`, whoever started it.

Reason: `start_ship` refused LOCAL-126, a card in Agent done with a commit on its branch that the user started from the board, so the orchestrator could not finish its plan.

### LOCAL-187

Date: 2026-10-22.

Change: the supervisor plans the close loop action on `roadmap_complete` only when the same detection saw a `DISPATCH_STATUS: DONE` line in the newest agent block of the pane (the whole visible transcript when no `⏺` line shows) or in the transcript tail. A completion promise alone gives `roadmap_complete` ("Roadmap done") and closes nothing. The once-a-minute close retry needs the same DONE line. This amends the D-3 row "Close a finished loop" and the LOCAL-109 change that a single PRD loop that prints its promise gets the close loop action.

Change: every Dispatch close writes the reason `done_marker`. The reasons `close_loop` and `promise` stay readable in older `.done` files.

Reason: on 2026-10-22 the supervisor closed the LOCAL-170 loop file on the promise while the session still merged main and reran its last gate (LOCAL-187).

### LOCAL-256

Date: 2026-12-07.

Change: Dispatch has no board orchestrator. LOCAL-256 removed the orchestrator sessions, the Board Orchestrator playbook, the command centre, the dashboard, the orchestrator HTTP routes, the MCP tools, the decision items, the ship flow and the rule book. The records D-4 and D-7 to D-10 and the tool reference are deleted.

Change: D-3 keeps the supervisor duties. The user owns each duty that needs judgment. The dependency hold row is gone, because `dependsOn` and `startQueued` are gone. The user ships a branch with `/ship` in the card terminal.

Change: D-6 drops the fields `roadmapApproval`, `orchestratorModel` and `shipRights`, and the field `wakeMinutes` of a later ticket. The policy form is on the board settings page.

Change: the board scope rule of the old D-4 stays. Collection routes take an optional `board` query parameter. A card route reads the board key that is stored on the card. No parameter means the default board.

Change: the event log stays as a diagnostic log, with the route `GET /api/boards/:key/orchestration/events`. The route `POST /api/sessions/:cardId/input` stays for scripts. It has no web caller.

Change: the seeds PRD + Ralph Loop and Roadmap Loop are gone, with the route `POST /api/loops/report` and the event kind `loop_gate`. The loop engine and the loop progress reader stay, because they read the files that the loop skills write.

Reason: the user removed the orchestrator feature. Boards, cards, groups, blocked-by, the supervisor and the other playbooks stay.
