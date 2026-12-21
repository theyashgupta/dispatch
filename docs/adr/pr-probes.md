# Report pull request results per session

Status: accepted

## Context

One branch can have pull requests in several repositories.
Two folders can have the same name.
A probe can fail for one repository while it succeeds for another.

## Decision

Use the workspace folder name for each result.
Add the parent folder name only for duplicate names.
Keep absolute paths and organization names off the wire.
Use a fixed failure category to exclude tool diagnostics, paths and branch names.
Set `prsUnknown` if any probe fails.
Clear it on success or teardown.
Record the attempt time to the minute only when the probe runs.
On a skip, keep the old time or omit it.
Compare names across all sessions on the card.
Use a numeric suffix if one parent does not distinguish the paths.
Probe each live session except those on Done cards.
Share the current scan with concurrent callers.
Cache deterministic failures by repository path.
Check the cache and the global rate limit again after a queue slot opens.
Share concurrent rate checks and delay the next check after a negative result.
Rate-limited `gh pr list` processes can exit milliseconds apart.
The first caller clears `rateLimitCheckInFlight` when its check ends.
Only overlapping calls share that check.
Wait until `rateLimitRecheckAt` before checking again.
Do not pause on a failed rate check.
Ignore a parse failure, a non-finite `remaining` value or a call that throws.
Limit the pause to `MAX_PAUSE_MS` regardless of the reported reset time.
Never log the response body or standard error.
Count actual failures per session.
Increase the retry delay only when no repository answers and a probe fails.
Keep previous results for skipped repositories.
Keep fresh results even when another probe fails.
Clear session counters when no sessions remain.
Include closed and merged requests.
Limit history on reused branches.
Clear the badge on a successful empty result.
Keep the last result on a failed lookup.
Log each failure category once.
A missing folder and a missing executable can both cause ENOENT.
Check the folder after a spawn failure.
GitHub gives the same reply for missing and inaccessible repositories.
Reserve authentication errors for HTTP 401 or a login instruction.
Report throttling separately.
Treat a null rollup as no checks because a head commit can disappear.
Read status and conclusion for check runs and state for legacy checks.
Accept only known passing values.
Give failures priority over pending checks.

## Consequences

A missing time gives no evidence of a recent check.
Omit `prs` when no pull request is open.
A null `ci` means the repository has no checks.
Show no dot in that case.
The card shows only the active session's results.
Session summaries expose results for other sessions.
Retained Done sessions consume no probes.
A failure in one session cannot use another session's retries.
A skip alone cannot trigger a delay or count as a failure.
A failed rate check cannot block pull request probes.

Code: `src/shared/types.ts` (`PrInfo`, `ProbeFailureCategory`, `ProbeUnknown.checkedAt`, `Card.prs`, `Card.prsUnknown`, `Session.prs`, `Session.prsUnknown`, `SessionSummary.prs`),
`src/server/adapters/artifact-detect.ts` (`probedSessions`, `repoDisplayNames`, `detectCardArtifacts`, `runArtifactDetection`) and
`src/server/adapters/gh-reliability.ts` (`tripBreakerIfRateLimited`, `probePrsForBranch`),
`src/server/shared/git/gh.ts` (`rollupOf`, `listPrsForBranch`).
