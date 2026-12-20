# Use fresh reads to release account limits

Status: accepted

## Context

A failed read can retain old windows and the previous fetch time.
The CLI renews an idle access token at launch.
Pane text alone cannot prove a limit.
A 429 holds the account.
A network error retains the old windows.
Retry a return check for an unknown or expired login after 15 minutes.

## Decision

Keep tokens inside the refresh call.
Share concurrent reads for one account.
During a hold, return the cache without a request or notification.
Ignore home reads when a managed default exists.
Give a home login match priority over other states.
Require two consecutive token rejections for a login warning.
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
