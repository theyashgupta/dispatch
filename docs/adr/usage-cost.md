# Count cumulative usage once per message

Status: accepted

## Context

Partial and assistant messages repeat counts.
A relaunch resets the process cost.
A server restart clears the running total.

## Decision

Take the maximum of each count for each message.
Assign a delta without an ID to the last message start.
Use the highest family price for an unknown model.
Use the highest table price for an unknown family.
Use the one hour cache write rate to keep an upper bound.
Count missing usage fields as zero.
Count an uncomputable message cost as zero.
Share one group total across the budget check and summary.
Treat a lower process meter as a new run.

## Consequences

A cost drop alone must not clear a budget warning.
Refresh the mark without another event if the cost still exceeds a changed threshold.

Code: `src/server/services/domain/model-pricing.ts` (`pricePerMTok`, `usageCostUsd`),
`src/server/services/domain/orchestrator-policy.ts` (`budgetWarningStep`),
`src/server/services/domain/turn-usage.ts` (`addTurnUsage`, `turnUsageCost`),
`src/server/services/orchestration/group-cost.ts` (`runningCost`, `groupCost`).
