# Check the size and identity of the invariant set

Status: accepted

## Context

An empty baseline can let a check pass with zero matches.
Some invariants have only a letter suffix to distinguish them.

## Decision

Change the expected count only when a person approves a new baseline.
Keep each letter suffix so one control cannot satisfy the check for another.
Exclude the marker glyph because it is a protocol character.
Include IDs from the architecture document when generating the baseline.
Accept source IDs as permanent references only in JSDoc.

## Consequences

A truncated baseline fails the count check.
An ID in a body comment alone cannot satisfy the check.
The check also rejects extra IDs and orphan IDs.

Code: `scripts/check-invariants.mjs` (`readBaseline`, `generateBaseline`, `idsInJsDoc`, `run`).
