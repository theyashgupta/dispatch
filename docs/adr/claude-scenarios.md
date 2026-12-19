# Drive Claude test processes with scenarios

Status: accepted

## Context

Tests use a scripted process for stream messages and terminal dialogs.

## Decision

For the terminal, look for the card file, then `default.json`, then the environment value.
Apply `byConfigDir` by folder name.
Use nonblocking output because a full terminal can stall a write.
For the stream, use `turns: Step[][]`.
Consume one turn per idle user message.
Drop messages during a turn.
Send usage at message start and in the last delta.
Hold an open subagent until `subagent_done`.
Allow `ask` with `noWait` to leave a request open.
Use `modelsByConfigDir` before `models`.
Keep the session ID on resume.
On clear, send a reset, an initialization with the next ID from `clearIds` and a result.
Start the new transcript with the derived origin and both command entries.

## Consequences

Clear consumes no turn.
Sign out exits immediately so account removal can finish.
SIGKILL leaves no exit line.

Code: `src/server/test-support/fake-claude-stream.ts` (`writeFakeClaudeStream`),
`src/server/test-support/fake-claude-tui.ts` (`writeFakeClaudeTui`).
