# Join review threads by comment ID

Status: accepted

## Context

GraphQL returns thread state.
On github.com it omits the review ID of a comment.
The thread query lists only 20 comments per thread.

## Decision

Join REST comments to GraphQL threads by comment ID.
Add later replies to the top comment in creation order.
Stop at the REST page limit.
Return 502 for GraphQL errors or a missing top comment.

## Consequences

The caller can select the newest threads without silently losing a thread or its first comment.

Code: `src/server/sources/github/github-pr.ts` (`fetchReviewThreads`).
