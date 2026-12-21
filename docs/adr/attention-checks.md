# Detect independent attention predicates

Status: accepted

## Context

A consumer can import the shared predicate under another name.
An independent calculation can omit the import entirely.

## Decision

Allow imports and local bindings of the result.
Check exported definitions and independent expressions.
Count two distinct attention fields because a copy that omits a field can give a different answer.
Check both `||` and `??`.
Report only the outer operator so one chain gives one report.
Exclude conjunctions because a view can combine one field with unrelated state to check liveness.

## Consequences

The parser does not detect a chain of conditional expressions or a table that uses `some`.

Code: `scripts/check-invariants.mjs` (`attentionClaims`, `checkAttentionSingleSource`).
