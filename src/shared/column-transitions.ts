import type { Column } from "./types.js";

/**
 * The executable FLOW-01 column-transition specification (`BOARD-06`): every column-changing
 * trigger against its legal source column(s), its target, and its OWNING code path. This module is
 * the spec's code-side home and the block below is its full text; the human-readable table lives
 * at `docs/ARCHITECTURE.md#column-transition-specification`, hand-maintained from this list rather
 * than generated (the invariant gate verifies presence in both homes, not content-equality,
 * matching every other dual-homed invariant in this codebase). References are `file#symbol` on
 * purpose — absolute line numbers rot on the first edit to the file they point at, which is how
 * the drift this spec exists to prevent gets in.
 *
 * The module lives in `shared/` (the `shared/demote-eligibility.ts` precedent) so the web bundle
 * consults the SAME predicates the store enforces. A client that re-states a blocked pair as its
 * own literal drifts silently: the board keeps offering the move, the route answers 409, and
 * `moveCardManual` is never reached — so no `change` event is broadcast and the optimistic column
 * has nothing to reconcile against.
 *
 * The card status module owns column writes. A live terminal or stream counts as working when
 * a turn runs or work is pending. Only a stream's stored `working` state proves a turn runs.
 * Terminal activity estimates can lag behind a turn end. Unknown facts alone cannot justify
 * a move after restart.
 * A DONE word or an idle turn end waits for working siblings. A request for input or a dialog
 * takes priority and a sibling completion cannot clear it. A suppressed move writes no history.
 * When a process ends, forget its facts before calling `settleCard`. That function moves an
 * In Progress card to Needs Input with a reason only if no start or work remains.
 *
 * 1. Hook `Stop` + `DISPATCH_STATUS: DONE` -> `agent_done`, owner `#turnEnded` ->
 *    `board.store.ts#applyMarker`. Sources: any except `APPLY_MARKER_EXCLUDED_SOURCES`.
 * 2. Hook `Stop` + `DISPATCH_STATUS: NEEDS_INPUT` -> `needs_input`, same owner/sources as #1.
 *    A `Stop` with no status word -> `in_progress` while background work is pending (`flipBack`), or ->
 *    `needs_input` when the idle check confirms the end (`#armCheck`). Parked and In Review stay.
 * 3. Hook `UserPromptSubmit` -> `in_progress`, owner `#turnStarted` -> `board.store.ts#flipBack`.
 *    Sources: `FLIP_BACK_SOURCES`.
 * 4. Hook `PreToolUse` for a pause-class tool -> `needs_input`, owner `#dialogOpened` ->
 *    `applyMarker`. Same sources as #1. A supervisor stop (`#supervisorStopped`) does the same.
 * 5. Hook `PostToolUse` / `PostToolUseFailure` -> `in_progress`, owner `#toolFinished` -> `flipBack`.
 *    A pause-class tool has the sources of #3. Any other main session tool moves only `needs_input` and
 *    `agent_done`, and only when a pause tool held the card or this process saw the `Stop` before it.
 * 6. Watcher marker decision (pane-parsed) -> `needs_input`/`agent_done`, owner
 *    `watcher.ts#scanSession` reading the PURE `scan-decision.ts#decideScan`, to `#paneMarkerSeen` ->
 *    `applyMarker`. Same sources as #1.
 * 7. Watcher flip-back decision -> `in_progress`, same path to `#paneOutputSeen` -> `flipBack`. Source:
 *    ONLY `needs_input`: `decideScan` never emits a `flipBack` decision for an
 *    `agent_done`/`in_review`/`parked` source, so only the hook channel (#3, #5) drives those edges.
 * 8. Manual drag / `POST /cards/:id/move` goes through `card-status.service.ts#requestManualMove`.
 *    The store checks {@link isManualMoveAllowed} inside `moveCardManual` (`BOARD-07`).
 *    Agent Done cannot be a manual target. Inbox and To Do cannot move directly to In Progress.
 *    Other drags into In Progress require work and no user pause or return 409 without a move.
 * 9. Group members mirror a move, including a user pause and its rollback, through
 *    `board.store.ts#mirrorMemberColumn`.
 * 10. `markSessionLost` preserves the column while recovery is possible. A skipped boot
 *     resume calls `settleCard` with "Session lost, not restarted".
 * 11. Manual resume sends no prompt. After releasing the start guard, settle an idle card
 *     with "Resumed, no prompt sent" or the resume error, including reconnect failures.
 *     The supervisor sends a continue prompt, so only a failed supervisor resume settles.
 * 12. Cleanup (Done teardown) — column-PRESERVING (the card already reached `done` via #8 before
 *     cleanup runs) — owner `services/orchestration/cleanup.ts` plus the `board.store.ts` cleanup
 *     mutators.
 * 13. Card creation -> To Do (`board.store.ts#createLocalCard` / `#createGroupCard`) or ->
 *     `inbox` (`newInboxCard` via `store/mapping.ts#applyIssues`) — owner as named.
 * 14. Boot hydration legacy migration (`in_planning` -> To Do / `in_progress`) — owner
 *     `board.store.ts#hydrateFromParsed`, one-way, deliberately skips `mirrorMemberColumn`.
 * 15. `completeStart` moves to In Progress. After `attachExistingSession` records the attach,
 *     settle with "Attached, no turn runs". A failed start settles with the start error.
 * 16. Marker while Parked (LOCAL-17): column-PRESERVING. `applyMarker` records the marker key on
 *     the session (and the card mirror) but never moves the card and emits no event. Sources:
 *     `MARKER_CONSUMED_SOURCES`. Recording the key is what keeps the level-triggered pane scan
 *     from applying the still-visible marker the moment a prompt flips the card back (#3), which
 *     is why Parked is a consumed source rather than an excluded one.
 *
 * 17. Unwind (LOCAL-17) archives the group and moves members to To Do or Inbox through
 *     `archiveGroup` and `board.store.ts#unwindGroup`.
 * 18. Restore (LOCAL-17) uses `restoreArchivedGroup` and `board.store.ts#restoreGroup`.
 *     The group and members return to the archived column unless it was In Progress and no
 *     session is live. In that case they return to Needs Input.
 * 19. Reset (LOCAL-20) uses `resetCardStatus` and `board.store.ts#resetCard` to return the
 *     card to Inbox and forget all sessions.
 *
 * 20. Moving between chat and terminal ends the old process. Forget its work before settling
 *     so the new process can reuse its session id without inheriting a turn.
 * 21. A user pause moves In Progress to Needs Input with "Paused by you". While paused by the
 *     user, `flipBack` refuses hook, pane and watchdog reports. A failed signal restores the
 *     prior column and reason. Unpause reverses the user pause move if any live session
 *     on the card has a turn or pending work. Memory pauses preserve the column.
 *
 * Parked has NO automatic in-edge (manual drag only, #8) and exactly one automatic out-edge, the
 * prompt-driven flip-back (#3, #5): it sits in `FLIP_BACK_SOURCES` but NOT in
 * `FLIP_BACK_CLEARS_LAST_MARKER`, so the consumed key survives the flip and dedups the marker
 * still on the pane.
 *
 * Agent Done and In Review carry OPPOSITE asymmetries. Agent Done has an automatic in-edge
 * (marker) and no automatic out-edge except the already-intentional `agent_done -> needs_input` on
 * a new distinct marker (`applyMarker`'s own guard, unchanged) plus the prompt-driven flip-back
 * added by this spec. In Review has NO automatic in-edge (deliberately deferred) but DOES have
 * automatic out-edges (marker to needs_input / agent_done, and prompt-driven flip-back to
 * in_progress).
 *
 * Every conflict this spec was written to name is now closed and reflected above: `flipBack`'s
 * guard is `FLIP_BACK_SOURCES` rather than `needs_input` alone; `applyMarker` reads
 * `APPLY_MARKER_EXCLUDED_SOURCES`, which includes Inbox; `moveCardManual` consults
 * {@link isManualMoveAllowed}; and `applyMarker` takes its activity-event type from the caller
 * rather than deriving it from the target column (`WR-05`). One deliberate residual remains, and
 * is not a conflict: under `statusChannel: "auto"` both channels are live until a session's first
 * authenticated hook event, because that latch is evidence and arbitration must never leave a
 * session with no status channel at all — see `docs/ARCHITECTURE.md#hooks-status-channel`.
 *
 * Legal source columns for `flipBack` — the target is always `in_progress` (no
 * return-to-previous-column history state). Read by `board.store.ts#flipBack`.
 * @see docs/ARCHITECTURE.md#column-transition-specification
 */
export const FLIP_BACK_SOURCES: readonly Column[] = [
  "needs_input",
  "agent_done",
  "in_review",
  "parked",
] as const;

/**
 * Source columns where `applyMarker` consumes a marker: the key is recorded, nothing moves (#16).
 * @see docs/ARCHITECTURE.md#in-review-lifecycle
 */
export const MARKER_CONSUMED_SOURCES: readonly Column[] = ["parked"] as const;

/**
 * The subset of {@link FLIP_BACK_SOURCES} whose flip ALSO clears `card.lastMarker`. `needs_input`
 * is deliberately EXCLUDED — flipping out of `needs_input` must stay byte-identical to today
 * (FLOW-05). Read by `board.store.ts#flipBack`.
 */
export const FLIP_BACK_CLEARS_LAST_MARKER: readonly Column[] = [
  "agent_done",
  "in_review",
] as const;

/**
 * Source columns `applyMarker` refuses to move a card out of. `inbox` is the new member this plan
 * adds (an inbox card structurally never carries a `tmuxSession` so no live caller reaches this
 * path today, but the guard must not rely on that accident); To Do and Done are unchanged from
 * today. Read by `board.store.ts#applyMarker`.
 */
export const APPLY_MARKER_EXCLUDED_SOURCES: readonly Column[] = [
  "todo",
  "done",
  "inbox",
] as const;

/**
 * `BOARD-07`: Agent Done is NEVER a legal manual target from any source — the only sanctioned
 * entry is a real completion signal via `applyMarker`, never a drag or a bare REST move. Read by
 * `board.store.ts#moveCardManual` and `routes/cards.route.ts#manualMoveTransitionError`.
 * @see docs/ARCHITECTURE.md#column-transition-specification
 */
export function blocksAgentDoneManualEntry(to: Column): boolean {
  return to === "agent_done";
}

/**
 * `BOARD-07`: To Do -> In Progress is reserved for the start saga (`completeStart` /
 * `attachExistingSession`), which provisions a session; a manual move would park a card in In
 * Progress with none. Read by the same two call sites as {@link blocksAgentDoneManualEntry}.
 */
export function blocksTodoToInProgressManualMove(
  from: Column,
  to: Column,
): boolean {
  return from === "todo" && to === "in_progress";
}

/**
 * The store checks these pairs against the live card to prevent stale manual moves (`BOARD-07`).
 *
 * @remarks The owner checks for work separately because the column pair alone cannot prove a turn runs.
 * @see docs/ARCHITECTURE.md#column-transition-specification
 */
export function isManualMoveAllowed(from: Column, to: Column): boolean {
  return (
    !(from === "inbox" && to === "in_progress") &&
    !blocksAgentDoneManualEntry(to) &&
    !blocksTodoToInProgressManualMove(from, to)
  );
}
