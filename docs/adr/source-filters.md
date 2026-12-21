# Omit empty source filters

Status: accepted

## Context

An empty inclusion list matches no issues.

## Decision

Omit empty lists and a false current cycle filter.
Show controls only for dimensions the source supports.
Use a toggle for cycle and ID lists for the other dimensions.

## Consequences

Missing filters preserve the assigned, unstarted issue query.
Enable `includeActive` to include started issues.

Code: `src/shared/types.ts` (`SourceFilters`, `DEFAULT_FILTERS`, `FilterDimension`, `FilterCapabilities`).
