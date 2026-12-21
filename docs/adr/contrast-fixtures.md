# Test contrast failures on private copies

Status: accepted

## Context

The contrast check must demonstrate that it detects a bad token without changing the source file.
A predictable path can contain a symbolic link.

## Decision

Create a separate private directory for each case.
Change a copy and run the same check that reads the real file.
Require the report to name the affected pair or tiers.
For a light theme change, verify that the dark theme still passes.
Run the complete check again on the original file.

## Consequences

Concurrent runs cannot overwrite each other's copies.
The test needs no write to the source tree.

Code: `scripts/contrast-113.mjs` (`runBreakPairs`, `runBreakLadder`, `runBreakLight`, `runAllThemes`).
