---
paths:
  - "src/web/modules/*/queries/**"
  - "src/web/queries/**"
---

# Query layer (`modules/<feature>/queries/` and `src/web/queries/`)

## What a query file IS

A query file reads or writes server data.
It holds the key factory, `queryOptions`, the query and mutation wrappers, and the fetch or SSE glue.
It is the only layer that imports `src/web/lib/http.ts`. It never renders JSX.

## Belongs here

- `<feature>-api.ts`: the fetch glue through `http()` from `src/web/lib/http.ts`.
- `<feature>-queries.ts`: the key factory, `queryOptions` factories, mutation options builders and the `useQuery`, `useSuspenseQuery` and `useMutation` wrappers.
- An `EventSource` for an SSE stream.
- The optimistic update and the rollback, in the `useMutation` wrapper.
- In `src/web/queries/`: data that two or more modules read, for example the board snapshot.
- In `src/web/queries/`: a hook file `use-<name>.ts` that composes shared query hooks and their result state for containers of two or more modules.

## Does NOT belong here

- JSX or a `.tsx` file -> `components/`.
- A call of a query wrapper -> a container.
- A pure transform of a response -> a `domain/` file of the module. The query file imports it.
- A query that only one module reads, in `src/web/queries/` -> the `queries/` folder of that module.
- A thrown 400, 409 or 502 response -> typed data, see Conventions.

## Conventions

- Return a 400, 409 or 502 response with the body `{ "error": "<code>" }` as typed data, for example `{ ok: false, error }`. Do not throw it.
- A read can throw on another failure with `httpError`.
- Build each URL part with `encodeURIComponent`. Send a secret in the body, never in the URL.
- Export a mutation options builder that takes the `QueryClient`. The test then covers it without React.
- A mutation that writes the cache before the server answers cancels the reads in flight for that key in `onMutate`. On an error, it rolls back or reads the data again.
- Put a `<subject>.test.ts` file beside each `*-queries.ts` file. It also covers the `*-api.ts` glue.
- A shared `use-<name>.ts` hook returns plain values and callbacks, not a query result object. It gets the mutation of a module as a callback. Put its prop types in `src/shared/`.
- A test beside a shared `use-<name>.ts` hook fails when one of its containers calls the composed query hooks itself.
- The module `index.ts` exports `queryOptions` factories from query files. It does not export query hooks.

## Exemplars

- `src/web/modules/vault/queries/vault-api.ts`: `http()` calls, typed refusals and a value sent only in the body.
- `src/web/modules/vault/queries/vault-queries.ts`: key factory, `queryOptions`, mutation options builders and wrappers.
- `src/web/queries/use-session-chat.ts`: one hook for the card, plain and review chats, with the differences as inputs.
- `src/web/queries/granola-queries.ts`: a shared query whose mutation cancels reads first and reads again on error.

## Legacy modules

New query files follow this contract. Do not restructure an old query file in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
