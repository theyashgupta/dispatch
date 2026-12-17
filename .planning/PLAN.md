# LOCAL-319 part 2: answer a question of a terminal card from the chat

Base: branch LOCAL-319 (PR 480). Branch: LOCAL-319-answer-from-chat. No commit goes to LOCAL-319.

## Spike result (2026-12-17, Claude Code 2.1.351, Haiku 5.5, interactive, tmux)
A PreToolUse hook for AskUserQuestion waited 8 s and returned permissionDecision "allow" with updatedInput {...tool_input, answers}. Claude took the answer. No dialog showed, only the spinner "running PreToolUse hook". PostToolUse fired.
Documented: default hook limit 600 s, set with `timeout` in seconds, no maximum named. A timed-out or silent hook continues in the normal flow.
Not tested: Escape during the wait, the real timeout, decline, multi-select, free text, a wait over 8 s.

## Data flow
1. A second hook entry matches AskUserQuestion only and runs a new script `question-hook.sh`. The status hook entry stays and still moves the card to Needs Input. Only the new script prints output.
2. The script posts the hook payload to `POST /api/hook/question` with the session token and waits. The server holds the request open.
3. `GET /api/sessions/:cardId/stream` answers for a tmux session also: `requests` holds the waiting question as a StreamRequest.
4. `POST /api/sessions/:cardId/stream/requests/:requestId` answers it. The server replies to the script with the hook JSON: allow plus answers, or deny plus the reason.
5. The script prints the JSON. Dispatch types nothing into the pane.

## Limits and what happens
| Case | Behavior |
|---|---|
| Server restart in the wait | the script posts the same payload again; the server rebuilds the request from it (key: session + tool_use_id) |
| Server away for more than 60 s, unknown token, pane status mode | the script exits 0 with no output, the terminal dialog shows |
| Nobody answers | hook timeout 12 h, then the terminal dialog shows |
| Session started before the update | old settings file, so the terminal dialog shows |
| Terminal dialog is open | the chat panel shows the question read-only with "Answer in terminal" |
| User wants the terminal while the hook waits | "Answer in terminal" releases the hold, the script exits 0, the dialog shows |
| Person looks at the terminal in the wait | the hook `statusMessage` says where to answer |
| Payload with agent_id | not held |
| Two posts of one tool_use_id | the newest connection wins, no second request |
| Session stops, is reset or is lost | the hold is dropped |
| Supervisor | an open hold reads as needs_input: never frozen, stale, resumed, relaunched, or sent a message |

## Areas
| Area | Files | Done when |
|---|---|---|
| S server | new module `src/server/modules/questions/`, hook settings and scripts, hook tokens use, `session-stream.route.ts`, supervisor read, tests | tests for each row of the table, red first |
| W web | `use-session-chat.ts`, `stream-queries.ts`, `stream-chat.ts`, `composer-state.ts`, `SessionChat.tsx`, `ChatRequestCard.tsx`, `SessionChatContainer.tsx`, tests | panel for a held question; read-only panel with the action for a terminal dialog; typed text is the answer; never a question with no action |
| P panel extras, after W | preview, step row, summary step, plain chat model note | tests and baselines |
| V proof | break test with a stub Claude, scroll, reload, restart, review pack | after S, W, P |

Cause reproduction: first failing test of S (a tmux session gives no request) and of W (a terminal card has no panel).

## Contract between S and W
- StreamRequest keeps its shape. `id` of a held question is `hook:<tool_use_id>`. `kind` is "question".
- Status of a tmux session: alive true, turn "running" while a hold is open else "idle", queued 0, terminal true, notice null, unsent null.
- Release: `POST /api/sessions/:cardId/stream/requests/:requestId/release`, 204, or 404 when it is not open.
- W finds an open terminal dialog from the transcript: the newest question tool event has no result, the card is at needs_input and no request is held.
