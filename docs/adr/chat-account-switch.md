# Apply chat account changes between turns

Status: accepted

## Context

A terminal can open during a switch.
Two moves on the same card cannot overlap.

A send can reach a child during an account change.
A queued choice can outlive the process.

## Decision

Read the runtime when taking the card lock.
Read the turn before the first wait.
The lock keeps an idle turn idle until the stop.
Queue a limited card move until the result or the first sweep at least 60 seconds after the first rejection.
New model output or a new request after rejection ends the wait and makes the turn a working turn.
A user interruption keeps the move and suppresses Continue.
Send the continue prompt after releasing the lock for a usage limit wait.
Run moves in sequence.
Keep a pinned user's queued choice when the switch applies only to new sessions.
Only a direct user choice can change a stopped terminal session.
Set the pin before the move to exclude automatic moves.
Restore it after a refusal or error before the account write.
Retry after a lock clears because no turn end may follow.
Read the queue after the lock clears to avoid a repeated move.
Keep a busy or unknown limit move for retry.
Keep a missing session's choice for launch.
Protect newer choices when clearing a move.
Keep chain tracking for the pin check and continue prompt.
Drop a pending chain move if the session now has a pin.

Hold both review locks for a direct review choice.
Queue a limit inside a turn.
After a limit ends a turn, move and send the continue prompt.
Skip locked reviews on a header switch.
A starting review keeps its queued pick under `none` and `idle`. Only `all` replaces it.
A review that a header switch skips as busy keeps its queued pick.
Apply a queued review choice only if the run lock is free.
Start the stop immediately after the busy check.

Check for work and start the stop without a wait between them.
Fail if the old child survives.
Write the pick in memory before the first wait.
Apply a queued pick before launch after a restart.
A direct header switch includes pinned chats.
Drop a stale target first.
Chats without a pick use the active account at launch.
Refuse an unusable pick.
Record the launch account for transcript lookup.
Use the account default for a model that the account does not offer.
Show a composer note.

## Consequences

A send cannot write to the review process during the stop.

The shared projects folder lets another account resume the conversation.
A pick of the current account still pins it and cancels a queued pick.

Code: `src/server/modules/chats/chat-stream.service.ts` (`moveNow`, `applyChatAccountChoice`, `chatLaunch`, `writePick`, `moveChatAccount`),
`src/server/services/orchestration/pr-review-session.ts` (`applyQueuedAccount`, `moveReviewAccount`, `applyReviewAccountChoice`),
`src/server/services/orchestration/session-account-apply.ts` (`moveStreamSession`, `moveAnySession`, `applyAccountChoice`, `retargetPendingMoves`, `recordStoppedAccount`, `moveOrQueue`, `runPendingMove`).
