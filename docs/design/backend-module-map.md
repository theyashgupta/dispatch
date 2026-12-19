# LOCAL-285 module map of src/server (today)

Snapshot: branch LOCAL-285 at 9a320792 (base main cb2c0ce4 plus the push move, commits 0b02b36e and fc1c936a): push is in `src/server/modules/push/`, every other file is at its base path. 255 non-test files outside test-support (252 at base: 6 old push files became 9). After the change to the new module shape (8f40fd87c), push has 13 files and the total is 259. The edges, the cycle and the numbers below do not change.

Sources of truth:

- `docs/design/backend-module-map.tsv`: one row per file (path, module, layer).
- `node scripts/module-map.mjs [depcruise.json]`: files per module, module edges, Tarjan SCCs, unclassified files (0 today). A path under `src/server/modules/<name>/` gets module `<name>` without a TSV row.
- Public surfaces: the named imports of every cross-module import in the depcruise graph.

Bucket decisions:

- `bootstrap` (composition root: bootstrap/index, cli, config, binary-check, routes/index). It imports every module and nothing imports it, so it is outside every cycle. In the target it is part of `platform`.
- `platform` (store/board-db, store/data-dir): the db core. It imports nothing outside platform.
- `store` (store/board.store, store/board-repository): today's single board state class. It is a hard spot, not a target module.
- `memory` is split from `supervisor`: admission, memory floor and memory sampling have their own users (cards, sessions, pull-requests, system).
- Adapter rule: an adapter with users in 2 or more modules goes to `shared`. Exceptions (they import the store or feature code, so `shared` would import features): adapters/ttyd, terminal-proxy, markers/watcher (sessions); poller, source-gateway (sources, they import sources/registry); memory-sampler (memory, also read by supervisor-boot).
- Layers: routes, dto (*-schemas), controller (push only), service, repository, schema (push only), model (pure domain), utils, adapter, shared, platform. In a module, a legacy `routes` file goes into the controller, and a legacy `model` file goes to `utils/` (pure helper) or to the service (decision).

Open-ticket tags on files: `[280]` LOCAL-280 diff, `[282]` LOCAL-282 diff, `[284L]` LOCAL-284 DECIDE group L/X (removed-feature candidate), `[284x]` LOCAL-284 DECIDE test-only export (no line change). Diffs: git diff in name-only mode, `origin/main...HEAD`, in each worktree. LOCAL-281 changes web and docs only. LOCAL-283 has no workspace. LOCAL-284 `features.md` does not exist; its only server DELETE row is a test-support fixture (`fixtures/panes/limit-weekly-line.txt`), so 0 mapped files are DELETE. New files that tickets add (not in the TSV): LOCAL-280 `services/domain/turn-usage.ts` (sessions); LOCAL-282 `services/orchestration/board-delete.ts` (boards), `services/orchestration/card-board-move.ts` (cards).

## Modules

| module        | files | lines  | purpose                                                                                                                                               |
| ------------- | ----- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| sessions      | 50    | 11,551 | Claude sessions: launch steps, tmux and stream sessions, terminals (ttyd), transcripts, resume, pause, cleanup, hooks, pane markers                   |
| remote        | 6     | 8,704  | Remote access: cloudflared tunnel, remote auth gate (7,786 lines are the wordlist)                                                                    |
| sources       | 30    | 6,285  | Ticket sources (Linear, GitHub, calendar), pollers, inbox items, Linear outbound and sync, connections                                                |
| supervisor    | 23    | 5,922  | Loop supervisor: registry, pass, actions, handoff, limits, loop progress, groups, release of finished loop sessions                                   |
| store         | 2     | 5,920  | BoardStore and its BoardRepository facade (all board state)                                                                                           |
| accounts      | 21    | 5,167  | Claude accounts, login, usage, account chain, moving sessions between accounts, limit surfaces                                                        |
| pull-requests | 16    | 4,688  | PR detection, PR detail and merge, PR review sessions and findings                                                                                    |
| shared        | 20    | 4,019  | exec, tmux, git, gh, claude cli/trust/usage, transcript files, errors, parse-input, schema primitives, config-holder, paths, ttl-cache, hook-settings |
| cards         | 13    | 2,126  | Card actions: move, lock, target, blocked-by, reset, tickets, attachments, editor                                                                     |
| boards        | 9     | 1,791  | Boards: create, update, policy, snapshot, search, events, board repository init                                                                       |
| system        | 9     | 1,747  | Update, launchd service, uninstall, setup and preflight, profile, SSE stream, system route                                                            |
| bootstrap     | 5     | 1,691  | Composition root (see above)                                                                                                                          |
| platform      | 2     | 1,261  | SQLite db core and data dir                                                                                                                           |
| vault         | 4     | 1,258  | Vault keys and values, vault-run and hook artifacts install                                                                                           |
| meetings      | 9     | 1,251  | Granola rounds through Claude connectors, meeting actions, drafts, transcripts                                                                        |
| playbooks     | 4     | 947    | Playbook files, seeding, generation                                                                                                                   |
| memory        | 8     | 806    | Memory governor, admission cap, memory wait, memory floor release                                                                                     |
| push          | 9     | 701    | Web push (VAPID) and Pushover watch                                                                                                                   |
| workspaces    | 8     | 623    | Workspace folders, repo discovery, worktree inventory, markdown viewer                                                                                |
| ask           | 4     | 330    | Ask Claude about the board                                                                                                                            |
| archive       | 3     | 235    | Archived groups: unwind, list, restore, delete                                                                                                        |

## Per module

Each block: files grouped by today's folder (line count, ticket tags), the public surface (exports other modules import, with the importing modules), and the modules it calls (import count).

### accounts

- Files:
  - adapters/: claude-login (109) [284x], usage-request-log (49)
  - routes/: accounts-schemas (103), accounts.route (182)
  - services/domain/: account-order (15), account-selection (114), account-state (249), limit-surface (133), login-expiry (19), usage-poll-plan (187)
  - services/orchestration/: account-chain-records (123), account-chain-state (132), account-chain (940) [284x], claude-account-ops (216), claude-accounts (729) [284x], claude-login (415), claude-usage (435) [284x], default-identity-watch (100), session-account-apply (512), session-account-move (362), session-account-plan (43)
- Public surface (imported by other modules):
  - bootstrap only: accounts.route: accountsRouter; default-identity-watch: checkDefaultIdentity, startDefaultIdentityWatch
  - routes/accounts-schemas.ts: accountOrDefaultIdSchema <= cards
  - services/domain/account-selection.ts: pickHeadroomAccount, BucketedCandidate <= supervisor
  - services/domain/limit-surface.ts: AUTO_CONTINUE, inputLineAt, parseLimitSurface, LimitSurface, CREDITS_OPTION, limitChoice, planLimitKeys <= sessions,supervisor
  - services/orchestration/account-chain.ts: limitMoveCandidates, startAccountChain <= bootstrap,supervisor
  - services/orchestration/claude-accounts.ts: getActiveAccountId, resolveLaunchAccount, LaunchAccount, accountDir, canonicalAccountId, loadManagedDefault, managedClaudeEnv, keychainServiceName <= ask,bootstrap,cards,meetings,playbooks,pull-requests,sessions,sources,supervisor
  - services/orchestration/claude-usage.ts: getUsage, usageLimitOf, onDefaultUsageRefreshed, startUsagePollLoop <= bootstrap,supervisor
  - services/orchestration/session-account-apply.ts: startPendingMoveSweep, moveOrQueue, runPendingMove <= bootstrap,cards,sessions
  - services/orchestration/session-account-move.ts: footer, moveSessionAccount, sessionOf, MoveSeen, SessionMoveOutcome <= memory,sessions,supervisor
- Calls: cards 2, platform 1, push 1, sessions 10, shared 23, store 7, supervisor 1

### archive

- Files:
  - routes/: archive.route (60)
  - services/orchestration/: archive-delete (109), unwind (66)
- Public surface (imported by other modules):
  - bootstrap only: archive.route: archiveRouter
  - services/orchestration/archive-delete.ts: deleteArchivedGroup <= sessions
  - services/orchestration/unwind.ts: unwindGroup <= cards
- Calls: boards 2, sessions 2, shared 3, store 3

### ask

- Files:
  - routes/: ask.route (67)
  - services/domain/: ask-context (127), ask-prompt (35)
  - services/orchestration/: ask (101)
- Public surface (imported by other modules):
  - bootstrap only: ask.route: askRouter; ask: stopAskRuns
- Calls: accounts 1, shared 6, store 1

### boards

- Files:
  - routes/: board-policy.route (74), board-schemas (172), board.route (298), boards-schemas (186) [282], boards.route (88) [282], events.route (57)
  - services/domain/: board-workspace (37)
  - services/orchestration/: board-repository-init (59), boards (820) [282]
- Public surface (imported by other modules):
  - bootstrap only: board-policy.route: boardPolicyRouter; board.route: boardRouter; boards.route: boardsRouter; events.route: eventsRouter
  - routes/boards-schemas.ts: parseBoardParam, parseBoardKeyParam, boardParamSchema <= archive,cards,sessions,sources,system,workspaces
  - services/domain/board-workspace.ts: boardWorkspace <= sessions,workspaces
  - services/orchestration/boards.ts: listBoards, runningLoops, getBoard, boardRefusal, isStaticBoardVariant, resolveBoard, listBoardCards, resolveBoardForCreate, dependencyDone, isLiveSessionCard, isRunningCard, withCapLock, mapBoardUnavailable <= archive,cards,pull-requests,sessions,shared,sources,supervisor,workspaces
- Calls: sessions 3, shared 18, sources 3, store 4, supervisor 1, workspaces 2

### bootstrap

- Files:
  - bootstrap/: binary-check (7), cli (443), config (601), index (562)
  - routes/: index (78)
- Public surface (imported by other modules):
  - none
- Calls: accounts 6, archive 1, ask 2, boards 4, cards 2, meetings 2, memory 1, playbooks 2, pull-requests 5, push 2, remote 4, sessions 17, shared 6, sources 10, store 2, supervisor 5, system 12, vault 2, workspaces 3

### cards

- Files:
  - adapters/: editors (67)
  - routes/: cards-schemas (317), cards.route (775) [282]
  - services/domain/: blocked-by (139)
  - services/infra/: attachments (141)
  - services/orchestration/: blocked-start (170), card-blocked-by (46), card-lock (26), card-move (73), card-target (23), reset (100), ticket-create (59), ticket-generate (190) [284x]
- Public surface (imported by other modules):
  - bootstrap only: editors: resolveEditors; cards.route: cardsRouter
  - services/infra/attachments.ts: attachmentLinks, withAbsoluteAttachments <= sessions
  - services/orchestration/card-lock.ts: withCardLock <= accounts,memory,sessions,supervisor
  - services/orchestration/card-target.ts: actionableCard <= sessions
- Calls: accounts 3, archive 1, boards 4, memory 2, playbooks 4, sessions 10, shared 18, sources 5, store 8, supervisor 2

### meetings

- Files:
  - routes/: meetings-schemas (124), meetings.route (187)
  - services/orchestration/: connector-call (116), connector-list (66), granola-actions (102), granola-round (295), meeting-actions (265), meeting-draft (57), meeting-transcripts (39)
- Public surface (imported by other modules):
  - bootstrap only: meetings.route: meetingsRouter; granola-round: startGranolaRound, stopGranolaRound
- Calls: accounts 3, playbooks 2, shared 15, sources 2, store 2

### memory

- Files:
  - adapters/: memory-sampler (121) [284x]
  - services/domain/: floor-release (32), memory-admission (28), memory-pause (150), orchestrator-policy (49)
  - services/orchestration/: floor-release (158), memory-governor (197), memory-wait (71)
- Public surface (imported by other modules):
  - adapters/memory-sampler.ts: readMemory <= supervisor
  - services/domain/orchestrator-policy.ts: checkCap, budgetWarningStep <= cards,supervisor
  - services/orchestration/floor-release.ts: floorExiting <= supervisor
  - services/orchestration/memory-governor.ts: memoryCheck, recordSample, startMemoryGovernor, assertMemoryHeadroom, memoryEmitter, systemMemory <= bootstrap,cards,supervisor,system
  - services/orchestration/memory-wait.ts: waitForMemory <= pull-requests,sessions
- Calls: accounts 1, cards 1, sessions 4, shared 4, store 2, supervisor 1

### platform

- Files:
  - store/: board-db (1236) [282], data-dir (25) [282]
- Public surface (imported by other modules):
  - store/board-db.ts: BoardDb, BoardMeta, PushSubscriptionRow, STORE_SCHEMA_VERSION, assertSchemaOpenable, openBoardDb, probeStorageHealth, BACKUP_SLOTS, BOARD_DB_PATH, readWorkspaceRegistry <= push,store,system
  - store/data-dir.ts: DISPATCH_DATA_DIR <= accounts,pull-requests,sessions,shared,store
- Calls: none

### playbooks

- Files:
  - routes/: playbooks-schemas (51), playbooks.route (140)
  - services/infra/: playbooks (587)
  - services/orchestration/: playbook-generate (169)
- Public surface (imported by other modules):
  - bootstrap only: playbooks.route: playbooksRouter
  - services/infra/playbooks.ts: loadPlaybooks, playbookExists, seedPlaybooks, hasDispatchMarker, slugify <= bootstrap,cards,meetings,pull-requests,sessions,supervisor
- Calls: accounts 1, shared 8, workspaces 1

### pull-requests

- Files:
  - adapters/: artifact-detect (392), gh-reliability (234)
  - routes/: github-schemas (30), github.route (113), pr-reviews.route (359) [280]
  - services/domain/: model-pricing (60), pr-review-findings (64), pr-review-post (137), review-sandbox (84) [284x], ship-checks (26)
  - services/orchestration/: github-repos (64), github (127), pr-merge (96), pr-review-sandbox (211) [284x], pr-review-session (2479) [280,284x]
  - store/: review.store (212)
- Public surface (imported by other modules):
  - bootstrap only: artifact-detect: startArtifactDetectionLoop; github.route: githubRouter; pr-reviews.route: prReviewsRouter; pr-review-session: checkLiveReviews, resumeReviewsAtBoot, startPrReviewTick
  - services/orchestration/github-repos.ts: githubRepoAt, githubReposReader <= bootstrap,sessions
- Calls: accounts 2, boards 2, memory 1, platform 1, playbooks 1, sessions 17, shared 28, sources 6, store 4, workspaces 3

### push

- Files:
  - modules/push/: index (4), push.controller (121), push.service (320), pushover.service (43)
  - modules/push/data/: index (7), push.repository (34), push.schema (1)
  - modules/push/dto/: index (6), push.request.dto (37), push.response.dto (12)
  - modules/push/utils/: index (7), pushover (32), vapid-keys (106)
  - modules/push/utils/: vapid-keys (106)
- Public surface (imported by other modules):
  - modules/push/index.ts: sendPush, loadOrCreateVapidKeys, sendPushForCard, startPushoverWatch, pushRouter <= accounts,bootstrap
- Calls: platform 1, remote 1, shared 5, store 1, vault 1

### remote

- Files:
  - adapters/: cloudflared (184)
  - routes/: remote-auth-gate (399), remote.route (36)
  - services/infra/: remote-auth (177), remote-wordlist (7786)
  - services/orchestration/: tunnel (122)
- Public surface (imported by other modules):
  - bootstrap only: cloudflared: sweepStrayTunnels; remote-auth-gate: isRequestAllowed, remoteAuthRouter; remote.route: remoteRouter
  - services/orchestration/tunnel.ts: getKnownPublicHost, disableTunnel, getTunnelState, tunnelEmitter <= bootstrap,push,system
- Calls: shared 5, system 1

### sessions

- Files:
  - adapters/: terminal-proxy (194), terminal-telemetry (306), ttyd-fingerprint (131), ttyd (468), worktree-processes (162)
  - adapters/markers/: pane-view (148), parse (165), scan-decision (248), watcher (436)
  - bootstrap/: pty-shim-setup (145), reconcile (127)
  - routes/: hooks.route (23), session-input.route (62) [282], session-model.route (54) [282], session-stream.route (112) [282], session-terminal.route (94) [282], session-transcript.route (159) [282], terminal-proxy.route (144)
  - services/domain/: claude-args (47), claude-launch (82), cross-session-inbound (38) [284L], resume-target (46)
  - modules/providers/types/: provider-hook-payload (3)
  - modules/providers/utils/: claude-hook-payload (91), claude-transcript-events (696), claude-transcript-turn (64)
  - services/infra/: kickoff (351), session-uploads (79)
  - services/orchestration/: cleanup-scheduler (154), cleanup (279), done-stop (154), hook-events (461), hook-tokens (84), move-to-chat (227), pause-card (429) [284x], resume-session (284), resume-target (80), run-claude (115), session-input (349), session-model (165), session-transcript (729) [284x], session-turn (142), start-session (501), steps (1174) [282,284x], stream-session (764) [280], stream-terminal (108), supervisor-transcript (33), terminal (121)
  - store/: claude-sessions (89)
- Public surface (imported by other modules):
  - bootstrap only: terminal-proxy: rejectUpgrade, terminalProxyUpgrade; pty-shim-setup: installPtyShim; reconcile: reconcileSessions; hooks.route: hooksRouter; session-terminal.route: sessionTerminalRouter; terminal-proxy.route: terminalProxyRouter; cleanup-scheduler: startCleanupScheduler; hook-events: reapActivityThrottle; hook-tokens: unregisterHookToken
  - adapters/markers/watcher.ts: PaneSample, setPaneSink, startMarkerWatcher <= bootstrap,supervisor
  - adapters/ttyd.ts: findDspTtydOrphans, killTtydPids, killTtyd <= pull-requests,system
  - routes/session-input.route.ts: sessionInputRouter, inputBodySchema <= bootstrap,pull-requests
  - routes/session-model.route.ts: sessionModelRouter, choiceBodySchema <= bootstrap,pull-requests
  - routes/session-stream.route.ts: sessionStreamRouter, answerSchema, requestIdSchema <= bootstrap,pull-requests
  - routes/session-transcript.route.ts: sessionTranscriptRouter, pageQuerySchema, serveTranscriptStream <= bootstrap,pull-requests
  - services/domain/claude-args.ts: parseClaudeArgs <= pull-requests
  - services/domain/claude-launch.ts: hasControlByte, accountEnvLine <= accounts,boards,pull-requests
  - modules/providers/utils/claude-model-args.ts: groupLaunchArgs <= pull-requests
  - services/infra/kickoff.ts: substitutePlaybookBody <= pull-requests
  - services/orchestration/cleanup.ts: streamTools, dirtyRepos, killSessionProcesses, removeWorkspaceFiles, cleanupWorkspace <= accounts,archive,cards
  - services/orchestration/done-stop.ts: removeOrchestratorCardsOnUpgrade, stopDoneCardsOnUpgrade, stopDoneSession, stopDoneCard, doneStopTools <= bootstrap,cards,pull-requests
  - services/orchestration/move-to-chat.ts: sweepQueuedChatMoves <= accounts
  - services/orchestration/pause-card.ts: activeSession, pauseCard, pauseRefusal, unpauseCard, continueSession, onPausedPidsReleased, pauseEmitter <= bootstrap,cards,memory,supervisor,system
  - services/orchestration/resume-session.ts: isFolder, resumeSession, beginResume, reconnectTerminal <= cards,supervisor
  - services/orchestration/resume-target.ts: resolveResumeTarget <= cards
  - services/orchestration/run-claude.ts: runClaude, RunClaudeOutcome <= cards,supervisor
  - services/orchestration/session-input.ts: streamSendInput, InputResult <= pull-requests
  - services/orchestration/session-model.ts: setOwnerStreamModel, streamSessionModelState <= pull-requests
  - services/orchestration/session-transcript.ts: setTranscriptOwner, ownedTranscriptPage <= pull-requests
  - services/orchestration/session-turn.ts: turnStateOf, forgetTurnState, paneTurnState, liveTurnState, onLimitSignal <= accounts,memory,supervisor
  - services/orchestration/start-session.ts: startCardFromDialog, commitCardStart, prepareCardStart, startSession <= cards,supervisor
  - services/orchestration/steps.ts: READY, SHELL_SESSION_ENV, awaitShellPrompt, awaitReplReady, buildLaunch, existingHooks, RESUME_MISSING, StartStepError, typeAccountEnvLine, recordLaunchModel, typeLaunchLine, setLaunchAccountOf, STREAM_ARGS, streamChildEnv <= accounts,memory,pull-requests,supervisor
  - services/orchestration/stream-session.ts: stopStream, streamBusy, streamStatus, stopAllStreams, CAP_REASON, setStreamOwner, startStream, sendStream, streamLaunching, StreamLaunch, StreamOwnerPort, answerStream, interruptStream <= bootstrap,memory,pull-requests
  - services/orchestration/supervisor-transcript.ts: sessionTranscriptPath <= supervisor
  - store/claude-sessions.ts: latestClaudeSession, startClaudeSession, touchClaudeSession <= store
- Calls: accounts 8, archive 1, boards 4, cards 8, memory 2, platform 2, playbooks 1, pull-requests 1, shared 78, sources 1, store 26, supervisor 7, workspaces 3

### shared

- Files:
  - adapters/: claude-cli (71), claude-trust (102), claude-usage (291), exec (229), gh (234), git (475), process-tree (176), resolve-binary (59), tmux (791) [282]
  - modules/providers/utils/: claude-transcript (386)
  - shared/tmux/: status-line (60)
  - routes/: error-handler (46), loopback (44), parse-input (34) [282], schema-primitives (76)
  - services/domain/: errors (81)
  - services/infra/: config-holder (547), hook-settings (110), paths (191), ttl-cache (34)
- Public surface (imported by other modules):
  - adapters/claude-cli.ts: ClaudeIdentity, readClaudeIdentity, claudeBinaryPath, logoutClaudeConfigDir <= accounts,ask
  - adapters/claude-trust.ts: preSeedTrust <= accounts,pull-requests,sessions
  - adapters/claude-usage.ts: fetchUsage, mapUsageResponse, readCredential, UsageFetchResult <= accounts,pull-requests
  - adapters/exec.ts: run, sleep, spawnPiped, runInherit <= accounts,ask,cards,meetings,memory,playbooks,pull-requests,sessions,sources,supervisor,system,vault,workspaces
  - adapters/gh.ts: listPrsForBranch, PrProbeResult, readGhToken <= pull-requests,sources
  - adapters/git.ts: worktreeRemove, worktreePrune, worktreeStatus, branchExists, fetchBase, fetchPullHead, gitCommonDir, revParseVerify, worktreeAddExistingBranch, worktreeAddNewBranch, worktreeRegistered, branchDelete, originUrl, originHeadRef, currentBranch, isMainCheckout, commitEmpty, initMainRepository, isRepositoryTop, fetchPullHeadSha, headSha, mergeBase, resetHardTo, worktreeAddDetached, lastCommitAt <= boards,cards,pull-requests,sessions,workspaces
  - shared/tmux/status-line.ts: parseStatusLine, statusModel <= pull-requests,sessions
  - adapters/process-tree.ts: readProcessTable, signalSafe, treeOf, readElapsed, signalTree, stopBelowJob, TreeSignal <= sessions,supervisor
  - adapters/resolve-binary.ts: resolveBinaryPath, resolveWithPrefixes <= cards,meetings,playbooks,pull-requests,sessions,sources,supervisor,system,vault
  - adapters/tmux.ts: capturePane, paneSize, TMUX_SERVER_ARGS, panePidsBySession, hasSession, killSession, paneTerminal, sendKeys, sendLiteral, sessionEnvHas, loadBuffer, newSession, paneAtPrompt, paneTtyCooked, pasteBuffer, wrapWithPtyShim, widenNarrowWindow, setSessionEnv, captureHistory, pinMouseOff, pinPaneBorderOff, pinStatusOff, pinWindowSizeToClient, listSessions, ensureHyperlinksTerminalFeature, ensureNoAltScreenOverride <= accounts,bootstrap,memory,pull-requests,sessions,supervisor,system
  - modules/providers/utils/claude-transcript.ts: listConversations, projectsDirOf, resolveTranscriptPath, readTranscriptTail, newestJsonl, readTranscriptLines, isInsideRoot, listSubagents, readTranscriptFrom, isTranscriptPath <= pull-requests,sessions,supervisor
  - routes/error-handler.ts: httpErrorHandler, orFail, firstLine <= accounts,archive,ask,boards,bootstrap,cards,meetings,playbooks,pull-requests,push,remote,sessions,sources,system,vault,workspaces
  - routes/loopback.ts: isLocalRequest <= push,remote
  - routes/parse-input.ts: parseOrThrow, parseBoardBody <= accounts,ask,boards,cards,meetings,playbooks,pull-requests,push,sessions,sources,system,vault,workspaces
  - routes/schema-primitives.ts: fieldsOf, forceBodySchema, intText, unknownFieldError, fromResult, MARKER_ERROR, booleanFilter, boundedText <= accounts,archive,boards,cards,meetings,sessions,sources,system
  - services/domain/errors.ts: ConflictError, ValidationError, NotFoundError, BoardConflictError, BoardNotFoundError, BoardValidationError, InternalError, UpstreamError, HttpError <= accounts,archive,ask,boards,cards,meetings,memory,playbooks,pull-requests,push,remote,sessions,sources,supervisor,system,vault,workspaces
  - services/infra/config-holder.ts: getOrchestrationConfig, getCrossSessionInbound, getHooksRuntime, updateActiveClaudeAccountId, updateWorkspaceRoot, updateLastUsedPlaybook, getClaudeAccountsSettings, updateClaudeAccountsSettings, getUsageThresholds, setHooksRuntime, setOrchestrationConfig, updateClaudeArgs, updateCrossSessionInbound, updateCleanupDelayDays, updateArchiveRetentionDays, updateTerminalAppearance, updateSourceFilters, updateUsageThresholds, patchSourceConfig, clearLinearApiKey, updateLinearApiKey, setSourceEnabled, updateLinearStateMap, updateProfile, markOnboardingDone <= accounts,boards,bootstrap,meetings,playbooks,pull-requests,remote,sessions,sources,supervisor,system,workspaces
  - services/infra/hook-settings.ts: writeLoopSettings, PAUSE_TOOL_NAMES, writeHookSettings <= pull-requests,sessions,vault
  - services/infra/paths.ts: DISPATCH_DIR, hookSettingsPath, attachmentsDir, VAULT_RUN_PATH, VAULT_SCHEMA_PATH, ATTACHMENTS_DIR, CLAUDE_ACCOUNTS_DIR, CLAUDE_ACCOUNTS_REGISTRY_PATH, CLAUDE_HOME_DIR, CLAUDE_HOME_JSON_PATH, VAPID_KEYS_PATH, VAULT_DIR, VAULT_METADATA_PATH, VAULT_VALUES_PATH, VAULT_PREVIOUS_PATH, ENV_VAULT_SCHEMA_PATH, ENV_VAULT_VALUES_PATH, PTY_SHIM_PATH, SERVICE_PLIST_PATH, CONFIG_PATH, SERVICE_ERR_LOG_PATH, SERVICE_LABEL, SERVICE_LOG_PATH, UPDATE_CACHE_PATH, HOOK_SCRIPT_PATH, HOOK_SETTINGS_PATH, VAULT_GUARD_PATH, MEETINGS_DIR, WEB_DIST_DIR <= accounts,ask,bootstrap,cards,meetings,playbooks,pull-requests,push,sessions,sources,supervisor,system,vault,workspaces
  - services/infra/ttl-cache.ts: createTtlCache, TtlCache <= pull-requests,workspaces
- Calls: boards 1, platform 1

### sources

- Files:
  - adapters/: calendar-helper (246), calendar-mac (357), image-proxy (109), poller (360) [284x], source-gateway (191)
  - routes/: calendar.route (80), connection.route (205), images.route (43), items-schemas (57), items.route (66), linear.route (49)
  - services/orchestration/: calendar (298), github-token (25), linear-outbound (347), linear-sync (395) [284x], outbound-error (18), token-connection (213)
  - sources/: registry (141), ticket.source (65)
  - sources/calendar/: calendar-events (159) [284x], calendar.source (196), ics (578)
  - sources/github/: github-open-prs (214), github-pr (364) [284x], github.source (376)
  - sources/linear/: create-input (31), filter (56), linear.source (646)
  - store/: items (172), mapping (228)
- Public surface (imported by other modules):
  - bootstrap only: calendar-mac: readMacEvents; calendar.route: calendarRouter; connection.route: connectionRouter; images.route: imagesRouter; items.route: itemsRouter; linear.route: linearRouter; calendar: resolveIcalCredential; registry: buildRegistry, setCredentialResolver, setGithubReposReader, setMacCalendarReader
  - adapters/poller.ts: onItemsResolved, startEnabledPollers, pollNow <= boards,bootstrap,pull-requests,system
  - adapters/source-gateway.ts: getSourceCapabilities, listSourceOptions, countSourceMatches, SourceNotFound, sourceState, enabledSource, GitHubAuthError, GitHubRequestError, GitHubSsoError, SourceRateLimited, fetchGithubPr, fetchPrState, mergePr, checkGithubToken, fetchPrFiles, fetchReviewComments, postReview, rebuildSources, testLinearConnection, vaultKeyUsers <= boards,cards,pull-requests,system,vault
  - services/orchestration/github-token.ts: resolveGithubToken <= bootstrap,pull-requests
  - services/orchestration/linear-outbound.ts: getWorkflow, noteWorkflowFailure, workflowFailedRecently, columnChangesSince, pushColumnChanges, snapshotColumns, assignToMe, moveLinearState, postComment, invalidateWorkflow <= boards,cards,sessions,system
  - services/orchestration/linear-sync.ts: syncCard, syncViaClaude <= cards
  - store/items.ts: applyItemUpserts, buildPromotedCard, redactItem, wakeItem, withState, ITEM_DESCRIPTION_MAX, ITEM_TITLE_MAX <= cards,meetings,store
  - store/mapping.ts: hasFreshPending, isAdopted, isPastTodo, isStartingCard, reconcile <= store
- Calls: accounts 1, boards 2, shared 30, store 3, vault 3

### store

- Files:
  - store/: board-repository (480) [282], board.store (5440) [282]
- Public surface (imported by other modules):
  - store/board-repository.ts: boardRepository, BoardUnavailableError, redactCard, ReservedSession, setBoardRepository, redactArchivedGroup, compareTodoOrder <= accounts,archive,ask,boards,bootstrap,cards,meetings,memory,pull-requests,push,sessions,sources,supervisor,system,workspaces
  - store/board.store.ts: store <= bootstrap,pull-requests,sessions,sources
- Calls: platform 3, sessions 1, sources 2

### supervisor

- Files:
  - adapters/: power (44)
  - services/domain/: loop-completion (56) [284L], loop-progress (918) [284L], prd-progress (114) [284L], session-release (65), supervisor-plan (267)
  - modules/providers/utils/: claude-pane-input (22), claude-supervisor-state (659)
  - services/orchestration/: end-job (41), group-cost (29), group-launch (163) [284x], group-title-generate (169), loop-progress-reader (714) [282,284L], orchestration-summary (32), resume-probe (244), session-release (139), supervisor-actions (523), supervisor-boot (131), supervisor-handoff (342), supervisor-limit (408), supervisor-pass (230), supervisor-record (141), supervisor-registry (383), supervisor-send (189)
- Public surface (imported by other modules):
  - bootstrap only: loop-progress-reader: startLoopProgressReader; resume-probe: probeResume; supervisor-boot: resumeLostAtBoot; supervisor-pass: startSupervisorPass; supervisor-registry: supervisePane, superviseLost
  - services/orchestration/group-launch.ts: createAndStartGroup <= cards
  - services/orchestration/group-title-generate.ts: generateGroupTitlePhrase, GroupTitleMember <= cards
  - services/orchestration/orchestration-summary.ts: orchestrationSummary <= boards
  - services/orchestration/supervisor-actions.ts: closeLoopOnDone <= sessions
  - services/orchestration/supervisor-record.ts: record, rootOf, markNeedsInput, cardPolicy <= accounts,memory,sessions
  - modules/providers/utils/claude-pane-input.ts: captureForInput, typedLine <= sessions
  - services/orchestration/supervisor-send.ts: sendConfirmed, SendResult <= sessions
- Calls: accounts 10, boards 3, cards 3, memory 7, playbooks 2, sessions 14, shared 24, store 12, workspaces 1

### system

- Files:
  - routes/: profile.route (32), setup.route (113), sse.route (176) [282], system.route (8), update.route (40)
  - services/infra/: preflight (258)
  - services/orchestration/: service (492), uninstall (349), update (279)
- Public surface (imported by other modules):
  - bootstrap only: profile.route: profileRouter; setup.route: setupRouter; sse.route: sseRouter; system.route: systemRouter; update.route: updateRouter; service: installService, restartService, serviceStatus, uninstallService, healServicePlist; uninstall: renderPlan, runUninstall, scanFootprint; update: checkForUpdate, runUpdate, isPackagedInstall, startUpdateCheckLoop
  - services/infra/preflight.ts: checkCloudflaredPresence, installArgv, probePreflight, runInstall <= bootstrap,remote
- Calls: boards 1, memory 2, platform 2, remote 1, sessions 2, shared 19, sources 3, store 1, workspaces 1

### vault

- Files:
  - bootstrap/: hook-setup (453)
  - routes/: vault-schemas (64), vault.route (147)
  - services/infra/: vault (594)
- Public surface (imported by other modules):
  - bootstrap only: hook-setup: checkHooksCapability, installHookArtifacts; vault.route: vaultRouter
  - services/infra/vault.ts: envVaultPresence, readCurrent, clearValue, createKey, listKeys, setValue <= push,sources
- Calls: shared 9, sources 1

### workspaces

- Files:
  - adapters/: disk-usage (25)
  - routes/: viewer-page.route (38), viewer.route (112), workspaces.route (30)
  - services/domain/: workspace-inventory (36), workspace-paths (6)
  - services/orchestration/: workspace-inventory (149), workspaces (227)
- Public surface (imported by other modules):
  - bootstrap only: viewer-page.route: viewerPageRouter; viewer.route: viewerRouter; workspaces.route: workspacesRouter
  - services/domain/workspace-paths.ts: worktreePath <= sessions,system
  - services/orchestration/workspaces.ts: discoverRepos, restatRepos, validateFolder, expandPath, browseDirectory, isWithinHome <= boards,playbooks,pull-requests,sessions,supervisor
- Calls: boards 3, shared 12, store 2

## Cycles of today

`scripts/module-map.mjs` finds 1 SCC with 17 modules: accounts, archive, boards, cards, memory, playbooks, pull-requests, push, remote, sessions, shared, sources, store, supervisor, system, vault, workspaces. Outside it: ask, meetings, bootstrap, platform. 20 mutual pairs; the lighter direction (the back edge to cut) has 48 file imports in total.

| pair (A <-> B)             | A->B / B->A | back edge: file imports                                                                                                                                                                                                       |
| -------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| accounts <-> cards         | 2 / 3       | accounts->cards: session-account-apply, session-account-move -> card-lock                                                                                                                                                     |
| accounts <-> sessions      | 10 / 8      | sessions->accounts: hook-events -> session-account-apply; move-to-chat -> session-account-move; resume-session, run-claude, steps, stream-terminal, supervisor-transcript -> claude-accounts; session-turn -> d/limit-surface |
| accounts <-> supervisor    | 1 / 10      | accounts->supervisor: account-chain -> supervisor-record                                                                                                                                                                      |
| archive <-> sessions       | 2 / 1       | sessions->archive: cleanup-scheduler -> archive-delete                                                                                                                                                                        |
| boards <-> sessions        | 3 / 4       | boards->sessions: board-schemas, boards-schemas, o/boards -> d/claude-launch                                                                                                                                                  |
| boards <-> shared          | 18 / 1      | shared->boards: routes/parse-input -> o/boards (parseBoardBody uses boardRefusal)                                                                                                                                             |
| boards <-> sources         | 3 / 2       | sources->boards: items.route -> boards-schemas, o/boards                                                                                                                                                                      |
| boards <-> supervisor      | 1 / 3       | boards->supervisor: boards.route -> orchestration-summary                                                                                                                                                                     |
| boards <-> workspaces      | 2 / 3       | boards->workspaces: board.route, o/boards -> o/workspaces                                                                                                                                                                     |
| cards <-> memory           | 2 / 1       | memory->cards: floor-release -> card-lock                                                                                                                                                                                     |
| cards <-> sessions         | 10 / 8      | sessions->cards: kickoff -> attachments; done-stop, start-session, stream-terminal, move-to-chat -> card-target; move-to-chat, pause-card, run-claude -> card-lock                                                            |
| cards <-> supervisor       | 2 / 3       | cards->supervisor: cards.route -> group-launch, group-title-generate                                                                                                                                                          |
| memory <-> sessions        | 4 / 2       | sessions->memory: resume-session, start-session -> memory-wait                                                                                                                                                                |
| memory <-> supervisor      | 1 / 7       | memory->supervisor: floor-release -> supervisor-record                                                                                                                                                                        |
| pull-requests <-> sessions | 17 / 1      | sessions->pull-requests: steps -> github-repos                                                                                                                                                                                |
| remote <-> system          | 1 / 1       | remote->system: tunnel -> preflight (cloudflared check); system->remote: sse.route -> tunnel                                                                                                                                  |
| sessions <-> store         | 26 / 1      | store->sessions: board.store -> store/claude-sessions                                                                                                                                                                         |
| sessions <-> supervisor    | 7 / 14      | sessions->supervisor: hook-events -> supervisor-actions; pause-card, run-claude, session-input, session-transcript, supervisor-transcript -> supervisor-record; session-input -> supervisor-send                              |
| sources <-> store          | 3 / 2       | store->sources: board.store -> store/items, store/mapping                                                                                                                                                                     |
| sources <-> vault          | 3 / 1       | vault->sources: vault.route -> source-gateway (vaultKeyUsers)                                                                                                                                                                 |

No mutual pair, in the SCC through a longer cycle:

- playbooks -> accounts -> sessions -> playbooks: playbook-generate -> claude-accounts (1); accounts -> sessions (10, see accounts <-> sessions); start-session -> i/playbooks (1)
- push -> store -> sessions -> accounts -> push: push.repository -> board-repository (1); board.store -> store/claude-sessions (1); sessions -> accounts (8, see above); account-chain-records -> modules/push/index (1)

Root causes, in order of reach:

1. `supervisor-record` (record, cardPolicy, markNeedsInput) is imported by sessions (5 files), accounts and memory. It is the supervisor's write path but every session action calls it.
2. `card-lock` and `card-target` (cards) are imported by sessions, accounts, memory, supervisor: a card lock is a cross-cutting primitive, not a card feature.
3. `claude-accounts` (accounts) is imported by 9 modules for `resolveLaunchAccount`, `accountDir`, `managedClaudeEnv`.
4. The store embeds feature models: board.store imports store/claude-sessions (sessions) and store/items, store/mapping (sources).
5. shared imports a feature: routes/parse-input -> o/boards.

## Hard spots (files that serve several modules)

**store/board.store.ts (5,440 lines, BoardStore, 147 methods).** Callers found by `.method(` across non-test files, mapped to modules.

| part                                  | lines                                                                                                                   | methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | callers                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| core (persist, queue, load, snapshot) | 542-1358                                                                                                                | constructor, setHookTokenReleaser, enqueue, event, persistSnapshot, load, snapshot                                                                                                                                                                                                                                                                                                                                                                                                                                          | bootstrap; snapshot: boards, cards, sessions, supervisor, system, ask                                |
| settings mirrors                      | 1375-1409                                                                                                               | setPollInterval, setCleanupDelayDays, setArchiveRetentionDays, getArchiveRetentionDays, setEditors                                                                                                                                                                                                                                                                                                                                                                                                                          | bootstrap, boards, sources                                                                           |
| sources and items                     | 1410-1545, 5017-5069, 5088-5439                                                                                         | getSourceCursors, setSourceCursors, setEnabledSources, setSyncUnreachable, trackedIssueIds, setPushing, setLinearError, recordLinearPush, upsertItems, getItem, setItemState, snoozeItem, promoteItem, listItems, applyIssues, wireItems                                                                                                                                                                                                                                                                                    | sources, meetings (cursors, upsertItems)                                                             |
| push                                  | 1464-1498, 1708-1728                                                                                                    | setPushoverMissing, pushoverMissing, add/remove/listPushSubscriptions                                                                                                                                                                                                                                                                                                                                                                                                                                                       | push, boards (pushoverMissing in snapshot)                                                           |
| boards                                | 1564-1645, 1883-1929, 4562-4694, 4779-4815                                                                              | getWorkspaceFolders, searchCards, listEvents, listEventsSince, add/removeWorkspaceFolder, listBoards, getBoard, createBoard, updateBoard, setBoardPolicy, setBoardArchived                                                                                                                                                                                                                                                                                                                                                  | boards, workspaces, sessions, supervisor                                                             |
| supervisor                            | 1646-1707, 3081-3087, 4706-4716, 4870-4962                                                                              | setLoopProgress, appendOrchestrationEvent, list(Latest)OrchestrationEvents, recordSessionRelaunch, setBudgetWarning, createGroupCard                                                                                                                                                                                                                                                                                                                                                                                        | supervisor, boards (lists), cards (append)                                                           |
| card guards and card fields           | 1738-1811, 1857-1882, 1974-2017, 2240-2262, 3129-3188, 3686-3770, 4139-4352, 4695-4733, 4750-4869, 4963-5016, 5070-5087 | is/begin/endStart, is/begin/endCleanup, is/begin/endSync, setInboxDismissed, setSyncing, setAccountPinned, switchActiveSession, moveCardManual, resetCard, setBlockedBy, setCardLaunch, updateLocalCardText, addLocalComment, createLocalCard, adoptLinearIdentity, recordSyncError                                                                                                                                                                                                                                         | cards; isStarting and isCleaningUp also archive, memory, sessions, supervisor                        |
| sessions                              | 1812-1856, 1930-1973, 2018-2204, 2308-2329, 2351-2490, 2536-2850, 3102-3128, 3189-3685, 3771-4138, 4353-4561, 4734-4749 | setProvisioning, setStartIntent, setCardWorkspace, mintHookChannel, setClaudeSessionId, startClaudeSession, setSessionRuntime, detachSessionTerminal, setSessionMeters/State/ModelChoice/LaunchModel, setTranscriptPath, markHookRouted, setTtydPortIfSession, markSessionLost/Stopped, reviveStreamSession, reserveNewSession, applyMarker, flipBack, sessionsWithTmux, sessionsDueForCleanup, completeStart, resumeSession, markCardPaused, recordResumeFailure, finishCleanup, cleanup warnings, removeOrchestratorCards | sessions; applyMarker, setSessionStateIfSession, setTranscriptPath also supervisor, accounts, memory |
| accounts                              | 2150-2239, 2263-2307, 3062-3080                                                                                         | setSessionAccount, markAccountStale, setPendingAccount, clearPendingAccountsFor/Except, recordAccountEvent                                                                                                                                                                                                                                                                                                                                                                                                                  | accounts, supervisor                                                                                 |
| pull-requests                         | 2330-2350, 2491-2535, 5167-5239                                                                                         | setPrsIfSession, setPrsUnknownIfSession, resolveItem                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | pull-requests (artifact-detect; resolveItem: github, pr-merge, pr-review-session)                    |
| archive                               | 2911-3061, 3088-3101                                                                                                    | unwindGroup, restoreGroup, deleteArchived, recordArchiveDeleteBlocked, listArchive, getArchived                                                                                                                                                                                                                                                                                                                                                                                                                             | archive; archiveDueForDelete: sessions (cleanup-scheduler)                                           |
| shared reads                          | 1546-1563, 3516-3554                                                                                                    | getCard, membersOf, listCards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 9 modules                                                                                            |

**store/board-repository.ts (480 lines).** One `BoardRepository` interface mirroring every public BoardStore method (lines 55-430), plus the forwarding Proxy and `setBoardRepository` (bootstrap). Split along the same groups as board.store: one repository interface per module.

**store/board-db.ts (1,236 lines).** Tables: cards, meta, events, boards (boards and cards); archive (archive); push_subscriptions (push); items (sources); orchestration_events (supervisor). Parts: db core, backup, corruption recovery and migrations (24-812, 1139-1182: platform); schema 842-890; events 1099-1110 (boards); orchestration events 1111-1138 (supervisor); archive 1183-1203; push subscriptions 1204-1236; `probeStorageHealth` 401-419 (system/preflight); `readWorkspaceRegistry` 420-467 (system/uninstall).

**services/orchestration/pr-review-session.ts (2,479 lines).** Module pull-requests, but it rebuilds session logic: launch args and Claude launch 151-304 (sessions: d/claude-args, providers/utils/claude-model-args, d/claude-launch, steps); review worktrees and base 305-499 (shared git, workspaces); records and locks 500-622 (review.store); cost, cap and turn state 623-829 (sessions stream port, accounts usage); chat transport 830-955 (sessions: session-input, session-model, stream-session); findings 956-1016 and 1677-1847 (pull-requests); context, runs, launch, start, clones 1017-1534 (boards, workspaces, playbooks, kickoff); PR state and post 1535-1676, 1848-2018 (sources source-gateway); stop and lost runs 2019-2124; transcript cost recount 2125-2301 (shared transcript); boot resume and tick 2302-2479. It imports 32 files in 8 other modules.

**routes/index.ts (78 lines, bootstrap).** Mounts 33 routers of 15 modules in one list. Target: each module exports its router; index only composes.

**bootstrap/index.ts (562 lines, 560 at base).** Imports 17 modules. `main()` (340-548) wires source credentials and registry (sources), VAPID and Pushover (push), hook artifacts and PTY shim (vault, sessions), playbook seed, store load, upgrade sweeps (sessions), reconcile, cleanup scheduler, tunnel sweep (remote), pollers, Granola, marker watcher and supervisor pane sink, artifact detection (pull-requests), identity watch, account chain, usage poll (accounts), memory governor. Each start call becomes one `start()` per module.

**routes/cards.route.ts (775 lines, cards).** Card routes for other modules: start, resume, pause, unpause, terminal, run-claude, stop-session, session, cleanup (sessions); session/account, account-pin (accounts); group, group-title (supervisor); unwind (archive); comments, assign-me, linear-state, sync-linear (sources). draft (ticket-generate) and open-editor (adapters/editors) stay in cards.

**routes/board.route.ts (298 lines, boards).** board, search (boards, 83-101); workspace-folders, fs/dirs (workspaces, 102-157); sources/:source/* (sources, 158-217); config/* (system settings, 218-298).

**services/infra/config-holder.ts (547 lines, shared).** One config object with setters for 12 modules (accounts, sources, sessions, boards, system...). It imports hook-settings to rewrite hook files on change.

**bootstrap/hook-setup.ts (453 lines, vault).** Writes hook.sh (sessions), vault-run and vault-guard.mjs (vault); `checkHooksCapability` is a sessions concern.

**services/orchestration/boards.ts (820 lines, boards).** Also holds `runningLoops`, `withCapLock`, `engineClosed` (supervisor and memory cap) and `isRunningCard` (sessions).

**routes/parse-input.ts (34 lines, shared).** `parseBoardBody` imports o/boards: the only shared -> feature edge.

## Open tickets per module (mapped files)

| module        | LOCAL-280 | LOCAL-282  | LOCAL-284 L/X | LOCAL-284 test-only exports |
| ------------- | --------- | ---------- | ------------- | --------------------------- |
| sessions      | 2 + 1 new | 6          | 1             | 3                           |
| pull-requests | 2         | 0          | 0             | 3                           |
| boards        | 0         | 3 + 1 new  | 0             | 0                           |
| cards         | 0         | 1 + 1 new  | 0             | 1                           |
| store         | 0         | 2          | 0             | 0                           |
| platform      | 0         | 2          | 0             | 0                           |
| shared        | 0         | 2          | 0             | 0                           |
| supervisor    | 0         | 1          | 4             | 1                           |
| system        | 0         | 1          | 0             | 0                           |
| accounts      | 0         | 0          | 0             | 4                           |
| sources       | 0         | 0          | 0             | 4                           |
| memory        | 0         | 0          | 0             | 1                           |
| total         | 4 + 1 new | 18 + 2 new | 5             | 17                          |

LOCAL-283: no workspace. LOCAL-281: web and docs only. loop-progress-reader is in both LOCAL-282 and LOCAL-284 group L.

## Ratchet baseline

If the module rules applied to the legacy code today, they would find these violations. Each move must make the numbers smaller. Source: `node scripts/module-map.mjs` at 9a320792.

| Rule                                                                                                                                                                        | Violations today                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `module-entry-only`: imports from one feature module into another, not through `index.ts` (210 feature-to-feature imports, minus 3 that use `push/index.ts`)                | 207                                         |
| `module-store-through-data`: imports of `store/board.store.ts` or `store/board-repository.ts` from a file that is not in `data/` (78, minus `push/data/push.repository.ts`) | 77                                          |
| no module cycle: strongly connected groups of modules                                                                                                                       | 1 group of 17 modules, 48 back-edge imports |

The file-level `no-circular` rule also finds module cycles after a move: `A/index.ts` to `A/<file>` to `B/index.ts` to `B/<file>` to `A/index.ts` is a file cycle. Thus a move must remove each back edge between the moved module and the modules that are already in `src/server/modules/`. The "Cycles of today" section names the files of each back edge.

## Order of the moves

All moves start after LOCAL-280, LOCAL-282 and LOCAL-284 merge. Each line is one pull request with a pure move of one module, then its module shape (see `docs/standards/backend-modules.md`, Move method). The marks name the files that an open ticket changes today.

1. `shared` (20 files). Move first, so that each later module imports `src/server/shared/` and not a legacy folder. Marks: `routes/parse-input.ts` [282], `adapters/tmux.ts` [282]. Back edge to remove: `parse-input.ts` imports `services/orchestration/boards.ts`.
2. `vault` (4). Few users, outside the large back edges.
3. `ask` (4). Outside the cycle.
4. `meetings` (9). Outside the cycle.
5. `archive` (3).
6. `playbooks` (4).
7. `remote` (6). Back edge with `system` (1 import).
8. `system` (9). Marks: `routes/sse.route.ts` [282].
9. `workspaces` (8). Back edges with `boards` (2).
10. `memory` (8). Back edges with `sessions` (2), `cards` (1), `supervisor` (1).
11. `pull-requests` (16). Marks: `routes/pr-reviews.route.ts` [280], `services/orchestration/pr-review-session.ts` [280]. Split `pr-review-session.ts` (2,479 lines) in a later pull request, not in the move.
12. `boards` (9). Marks: `routes/boards.route.ts` [282], `routes/boards-schemas.ts` [282], `services/orchestration/boards.ts` [282], new `board-delete.ts` [282].
13. `cards` (13). Marks: `routes/cards.route.ts` [282], new `card-board-move.ts` [282]. Back edges with `sessions` (8) and `accounts` (2).
14. `accounts` (21). Back edges with `sessions` (8).
15. `supervisor` (23). Marks: `loop-completion.ts`, `loop-progress.ts`, `prd-progress.ts` [284L]. Move after LOCAL-284 decides which loop files go.
16. `sources` (30). Back edges with `boards` (2), `vault` (1), `store` (2).
17. `sessions` (50). Marks: 6 files [282], `providers/utils/claude-stream-protocol.ts` and `stream-session.ts` [280]. Last, because it has the most back edges.
18. The store split, step 2 (`store/board.store.ts`, `store/board-db.ts`, `store/board-repository.ts`, all [282]). See "The store split" in `docs/standards/backend-modules.md`.

## Why push is the first example and not boards

LOCAL-282 is open and changes `routes/boards.route.ts`, `routes/boards-schemas.ts`, `services/orchestration/boards.ts`, `store/board.store.ts`, `store/board-db.ts` and `store/board-repository.ts`. A move of boards now gives a conflict in each of these files. No file of the push module is in the diff of LOCAL-280, LOCAL-281, LOCAL-282 or LOCAL-284. Push also has each layer: a route with a zod schema, a service, a store part, a pure model and a helper.
