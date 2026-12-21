# Bind hook channels to individual sessions

Status: accepted

## Context

Sessions survive server restarts.
A card can have several sessions.
A marker can survive token removal.

## Decision

Pass tokens to the session only through the tmux environment.
Never log them or put them in arguments or settings.
Persist a token on its session before registration.
Revoke the previous token at launch only for the active session.
A reserved sibling has no previous token.
The card mirror holds the live sibling's token.
Restore the registry from session records at boot.
Remove the old token on replacement.
Reject a session outside the card to prevent reports on its active sibling.
Unregister at the store release point.
Notify listeners there.
Keep activity times and counters by card and session.
Clear them on release.
Throttle tool stamps at the pane interval.
Always record Stop because no later event can correct a missing final stamp.

Use a validated tool call ID to identify retries.
Without one, start the counter from the current time because a fixed seed can repeat the last marker.
Skip a chat without a terminal because the stream reports the request.
Match the approved call before ending a wait.
Include dialogs from subagents that appear in the main session.
A late run after turn end can belong to the previous dialog.
Escape can end a turn while a question connection stays open.
Require transcript evidence before excluding a local command from turn detection.
The reviewed transcripts showed no model turn after the four commands in `LOCAL_COMMANDS`.

## Consequences

A sibling keeps its own activity window.
A new pause can change the card even when the previous marker remains.

Code: `src/server/services/orchestration/hook-events.ts` (`throttleKey`, `reapActivityThrottle`, `resolvePreToolUseDiscriminator`, `applyPermissionEvent`),
`src/server/services/orchestration/steps.ts` (`mintHooks`),
`src/server/services/orchestration/hook-tokens.ts` (`onHookTokenDropped`, `newHookTokenValue`, `registerHookToken`, `unregisterHookToken`).
