# LOCAL-319 live check with the real Claude CLI (2026-12-17)

Claude Code 2.1.351, Haiku 5.5, default account, tmux socket `live319` (killed after the check, no process left).
Folder: `/private/tmp/claude-501/s/481091352252/scratchpad/live/` (outside each repository). The `work` folder was empty and got the folder trust "Yes".
Script: `question-hook.sh` copied from `QUESTION_HOOK_SCRIPT` of `src/server/modules/vault/hook-setup.service.ts` (the signal-safe version of this branch).
Server: a stub on port 47319 (`hook/stub.mjs`). It logs each post, each close and each reply. It replies by the `mode` file: `hold`, `deny`, or a JSON answers map.
Settings: one `PreToolUse` entry, matcher `AskUserQuestion`, `statusMessage` "Answer this question in the Dispatch chat", `timeout` 600 s, or 15 s for the timeout case.

| Case | Result |
|---|---|
| Hold | The pane showed `Scurrying… (Answer this question in the Dispatch chat… · 28s)` and no dialog. The stub got the post with the token. |
| Escape while the hook waits | Claude showed "Declined to answer Claude's questions: Which color? (Red / Blue)". The stub logged `close` at once. No script or curl process was left. |
| Real timeout (15 s) | At 15.3 s the stub logged `close`. The normal terminal dialog showed with the same question and options. No script or curl process was left. |
| Decline | Claude showed `PreToolUse:AskUserQuestion hook error: The user declined in the chat.` and continued with that reason. No dialog. |
| Multi-select and a typed answer | Answers `{"Which colors?":"Red, Blue","Which fruit?":"Mango from the market"}`. Claude showed "Answered Claude's questions" with both values and replied with them. |

Notes:
- Escape cancels the question. It does not open the terminal dialog. This is the same result as Escape on the dialog.
- The multi-select separator `", "` is the separator of `src/shared/stream-chat.ts`.
- Logs: `hook/log-escape.jsonl`, `hook/log-timeout.jsonl`, `hook/log-decline.jsonl`, `hook/log-multi.jsonl`.
