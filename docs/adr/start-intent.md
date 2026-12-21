# Retain the requested start on retry

Status: accepted

## Context

A retry can attach to an existing session or lose the playbook if the original intent is missing.

## Decision

Save workspace paths and directions before the start.
Retry needs the same inputs even if the registry changes.
Keep card contents and diagnostic output out of logs.

Save the playbook name and input once launch is certain.
Reuse extra directions on retry.
Keep the request for another session in `StartError`.
Use the home login if the account is absent.
Prevent automatic moves when the user chose the account.
Omit the tmux name for a stream session.

## Consequences

A failed start leaves the card in To Do.
Retry can start another session.
Retry and a bare restart can use the original playbook.

Code: `src/shared/types.ts` (`Card.startIntent`, `StartError.newSession`, `SessionFields`),
`src/server/store/board.store.ts` (`setExtraDirection`, `setStartIntent`, `setCardWorkspace`, `setStartError`).
