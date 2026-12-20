# Keep questions open across a server restart

Status: accepted

## Context

An orphan curl process kept a question open after Escape or a timeout.
Other users can see process arguments during a long wait.

## Decision

Use only the `x-dispatch-token` header for identity.
Pass the token through a configuration file descriptor.
Never log tokens, payloads or answers.
Run curl as a job and kill it on a signal.
Retry a lost connection for 60 seconds.
Exit immediately if the server never answered.
Let the newest connection replace the previous one for the same call.

## Consequences

A restart can preserve the wait.
On HTTP 204 or an HTTP error the script produces no output.
The terminal can show the dialog.

Code: `src/server/modules/questions/questions.controller.ts` (`questionsRouter`),
`src/server/modules/vault/hook-setup.service.ts` (`QUESTION_HOOK_SCRIPT`).
