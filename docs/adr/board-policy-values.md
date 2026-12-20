# Preserve stored choices in the board policy form

Status: accepted

## Context

A managed account can replace the Default login.
The server still resolves the stored default ID.
The policy route rejects unknown keys and invalid models.

## Decision

Resolve the old default ID before checking the account list.
Keep the saved values when the form clears a missing account or replaces an invalid model.
Leave hidden account fields alone.
Omit an unchanged account key so the server keeps the stored choice.
Keep limited accounts available because the start dialog checks limits at launch.
Keep the stored playbook in the options while names load.
Mark a missing name after the list arrives.

## Consequences

Save can correct a missing account or model.
A save preserves an unlisted playbook and cannot clear a hidden account.

Code: `src/web/modules/boards/domain/default-account.ts` (`listedId`, `knownDefaultAccount`, `defaultAccountView`),
`src/web/modules/boards/domain/policy-form.ts` (`groupPlaybookOptions`, `listedModels`, `policyPayload`).
