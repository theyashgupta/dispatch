---
paths:
  - "src/web/modules/*/domain/**"
---

# Domain layer (`src/web/modules/<feature>/domain/`)

## What a domain file IS

A domain file holds pure functions, constants and types of one module.
Use the paper test: a rule is domain when it stays true without a browser, a server or a network.
A domain file never touches React or the browser.

## Belongs here

- A check of user input before a request, with an error code as the result.
- A constant, a type or a limit of the module.
- A map from domain data to a `var()` token reference.
- A formatter, a sort rule or a filter rule.

## Does NOT belong here

- A React import or a hook -> `hooks/`.
- `window`, `document` or `localStorage` -> a hook, or `src/web/components/ui/hooks/use-local-storage.ts`.
- `fetch`, `EventSource` or an `http()` call -> a query file.
- A TanStack Query or TanStack Router import -> a container or a query file.
- A colour value -> `src/web/styles/tokens.css`. Use a `var()` reference here.
- Logic that the server or two or more modules use -> `src/shared/`.

## Conventions

- Name the file in kebab-case `.ts`.
- Put a `<subject>.test.ts` file beside each domain file that is not a test. Use `node:test` and `node:assert/strict`.
- A domain file imports other domain files of its module and `src/shared/`.
- Import a file of the same folder with a relative path and the `.js` suffix.
- Return an error code as a string literal union. Return `null` when the input is good.
- Give each exported function a JSDoc summary.

## Exemplars

- `src/web/modules/vault/domain/vault-input.ts`: input checks that return error codes.
- `src/web/modules/vault/domain/vault-input.test.ts`: the test beside it, one `test` for each rule.

## Legacy modules

`src/web/modules/board/domain/split-sizes.ts` has no test beside it. Do not copy that. Do not fix it in an unrelated change.
New domain files follow this contract. Do not restructure an old domain file in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
