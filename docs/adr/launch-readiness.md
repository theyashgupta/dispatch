# Check the shell and Claude prompts before input

Status: accepted

## Context

The shell owns the terminal while it runs startup files.
A PIN prompt or a read command can consume the launch line.
Old pane text can match the readiness check.

## Decision

Require two consecutive prompt checks.
Treat a terminal in cooked mode or with unreadable mode as unready.
The line editor sets raw mode at the prompt.
Clear the draft and screen with line editor keys.
Wait up to three seconds for the old prompt or refusal to disappear.
Send the line even if the wait expires or capture fails.

Use a trailing colon for an exact tmux pane target.
Omit it for a session kill.
Move down before Enter in the bypass dialog because its default exits Claude.
Accept the default summary for a large or old conversation.
Stop polling when Claude reports a missing conversation.
Clear the stream runtime mark when a session returns to tmux.

## Consequences

An unanswered resume dialog can cause a timeout.
A session that ends before Claude writes its transcript can leave an unusable ID.
The caller can discard that ID.
Input after a tmux start goes to the pane.

Code: `src/server/services/orchestration/steps.ts` (`awaitShellPrompt`, `typeLaunchLine`, `awaitReplReady`, `startClaude.run`, `startClaude.undo`).
