---
paths:
  - "src/server/modules/*/types/**"
  - "src/server/modules/*/utils/**"
---

# Types and utils layers (`src/server/modules/<module>/types/` and `utils/`)

## What a types or utils file IS

A types file holds the TypeScript types that the files of one module share.
A utils file holds a pure helper that only this module uses.
Both are leaves: they import no controller, no service, no `data/` and no store.

## Belongs here

- `types/<name>.ts`: type and interface declarations of the module.
- `utils/<name>.ts`: a pure function that a test can call with no store, no vault and no network.
- Constants that a helper needs, for example a list of names.
- `index.ts` in each folder with the exports that the module uses.

## Does NOT belong here

- A decision with a side effect -> a service.
- A store read or write -> `data/`. Depcruise `module-utils-types-leaf` enforces this.
- A helper that two or more modules use -> `src/server/shared/`.
- A zod request schema -> `dto/`. A response shape -> `dto/`.
- An express or `node:child_process` import -> none. Lint enforces this.

## Conventions

- Put a pure rule in `utils/` when it is a helper. Keep it in a service when it is a decision.
- Move a rule to `utils/` when its test must not load the store or the vault.
- Create `types/` or `utils/` only when the module has a file for it.
- Keep a types file free of run-time code.
- Put `<name>.test.ts` beside each utils file. `npm run companion-tests` checks each new utils file.
- Name each file in kebab-case for its subject, for example `pushover.ts`.

## Exemplars

- `src/server/modules/push/utils/pushover.ts`: two pure Pushover rules and one name list, with `pushover.test.ts` beside it.
- No `types/` exemplar exists yet. Follow the conventions above.

## Legacy modules

`src/server/modules/push/utils/vapid-keys.ts` reads and writes a key file and has no test. Do not copy it. A new file that does I/O is a service.
The legacy pure rules are in `src/server/services/domain/`. `backend-legacy-services.md` has their rules.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
