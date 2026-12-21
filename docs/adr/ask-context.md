# Limit the board data in Ask prompts

Status: accepted

## Context

A new board field can contain a secret.
A title can close the data fence.
User hooks and plugins can receive the whole prompt.

## Decision

Build each record from allowed keys.
Escape `<`.
Put active records before completed records.
Send the prompt on stdin.
Disable tools and hooks.

## Consequences

Completed history cannot displace active work at the 250 line limit.

Code: `src/server/modules/ask/utils/ask-context.ts` (`buildAskContext`).
