# Use fresh reads to release account limits

Status: accepted

## Context

A failed read can retain old windows and the previous fetch time.
Only the Claude CLI renews a login. It saves the replacement credential.
Pane text alone cannot prove a limit.
A 429 holds the account.
A network error retains the old windows.
Retry a return check for an unknown or expired login after 15 minutes.

## Decision

Keep tokens inside the refresh call.
Share concurrent reads for one account.
Dispatch checks idle accounts every minute.
Start the CLI usage command when the access token has four minutes or less left.
Also start it before a usage read if the token has expired.
Skip unknown access expiry, expired logins and removed accounts.
A live terminal or chat owns its login. A review sandbox only has an access token.
A launch owns the login until Dispatch records the session.
A headless command can start renewal in the last five minutes.
Long calls proceed even if renewal fails. They own the login until exit.
Skip short probes on an aged token. Their timeouts could interrupt a renewal.
Share one renewal per account. Let the CLI finish even if Dispatch stops.
Save the child process ID and start time in the accounts folder.
After a restart, wait only for the same accessible process.
Skip that account during usage polling until the renewal finishes.
Release callers after two minutes. Keep the lock until the CLI exits.
Wait five minutes before retrying an unchanged expiry.
Read the saved credential again before fetching usage.
Do not use `auth status` to renew a login. It can exit before a slow renewal is saved.
If renewal cannot proceed, skip status unless the login itself has expired.
Re-login and removal still log out after the renewal wait.
Serve the last known home identity while one background check refreshes it.
During a hold, return the cache without a request or notification.
Ignore home reads when a managed default exists.
Give a home login match priority over other states.
Only a confirmed CLI logout means the login is lost.
The CLI can report logout with exit code 1. Other failures leave the login unknown.
Require two token rejections and a confirmed logout for the Needs login badge.
Reset the count on success or access token expiry.
Do not count a cached limit signal, a network error or a 429 as a rejection.
Exclude old windows after a 401 or 403.
Exclude a logged out folder with a rejected or missing token from selection.
Use the latest reset of all full buckets.
Keep the limit source during a hold.
Require a newer fetch time and usage below all limits to detect a new period.
Check for a new period start or a change of reset time.

Limit a pane estimate to five hours.
Check usage before a pane signal triggers a move.
Accept a failed read or usage at the threshold.
A rate limit StopFailure needs no read.
Move waiting loops first at a user threshold.
Use only fresh successful reads for return checks.
Skip home duplicates.
Retry after 15 minutes if the required read fails.
After reset, wait two minutes before sending Continue to sessions that still show the limit.

## Consequences

No reset time restores an expired login.
Exclude these accounts from the earliest reset.

Code: `src/server/services/domain/account-selection.ts` (`selectAccount`),
`src/server/services/domain/account-state.ts` (`chainStateOf`, `nextRejectedReads`, `usableWindows`, `deriveAccountState`, `showsNewPeriod`),
`src/server/services/orchestration/account-chain.ts` (`ingest`, `handleUsageRead`, `surfaceResetAt`, `handleLimitSignal`, `checkReturn`, `checkExhausted`),
`src/server/services/orchestration/claude-usage.ts` (`refreshUsage`, `isIdleExpiry`).
