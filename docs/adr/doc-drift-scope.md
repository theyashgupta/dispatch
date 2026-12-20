# Limit the documentation check to patterns

Status: accepted

## Context

The architecture document cites source files and runtime data files.
The repository does not contain the runtime data files.

## Decision

Match source paths by suffix.
Exclude JSON because a file name cannot distinguish runtime data from repository configuration.
Check source references to architecture headings.

Use specific phrases and numbers to detect planning text.
The words "phase" and "plan" also occur in ordinary English.
Allow numbered references in JSDoc because they can give a fixed historical reference.
Relative references can become stale even in JSDoc.

## Consequences

A successful check cannot verify claims about runtime behaviour.

Code: `scripts/check-doc-drift.mjs` (`checkDanglingDocPaths`, `checkPlanningVocabulary`).
