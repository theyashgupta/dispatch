# Restrict access to vault values

Status: accepted

## Context

A crash can leave the schema behind the values file.
A literal path rule cannot detect all indirect Bash references.
The schema contains names and purposes only.

## Decision

Use absolute paths in the generated scripts.
Complete all refusal checks before the runner sources the quoted values.
Reject environment dump commands, including both `typeset` and `declare`.
Build the option separator from two parts to keep the literal separator out of the module.
Remove every unrequested name from the child environment using the values file.
Use the settings deny rule for Read and literal absolute paths in Bash.
Use the Bash guard for indirect paths, copies, reads, sourcing and dumps through the runner.
Allow file management and direct schema reads.
Use Node for JSON and pattern checks to avoid a second interpreter dependency.

## Consequences

A missing schema entry cannot expose an extra key to the command.
The invoking shell keeps its own environment.
Sessions can read the schema directly.

Code: `src/server/modules/vault/hook-setup.service.ts` (`VAULT_RUN_SCRIPT`, `VAULT_GUARD_SCRIPT`).
