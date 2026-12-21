# Keep folder browsing within the home directory

Status: accepted

## Context

A symbolic link can point outside the home directory.
On the tested case-insensitive APFS volume, realpath did not normalize case.

## Decision

Resolve the target and home paths before comparison.
Compare both paths in lower case.
Reject an outside target.
Return canonical paths.
Exclude symbolic links from child entries.
A directory entry for a symbolic link fails the directory test.
Limit concurrent Git entry checks in large folders.

## Consequences

The client can reuse the returned paths.
An unreadable folder gives an empty listing.
File descriptor exhaustion can make the Git check report a repository as a plain folder.

Code: `src/server/services/orchestration/workspaces.ts` (`isWithinHome`, `browseDirectory`).
