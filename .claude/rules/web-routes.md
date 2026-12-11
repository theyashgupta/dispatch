---
paths:
  - "src/web/routes/**"
---

# Route layer (`src/web/routes/**`)

## What a route IS

A route file owns one URL, its params and its search schema.
It renders one view, or one shared layout component that gets module views as children.
It never holds business logic, JSX layout or a data transform.

## Belongs here

- The `createFileRoute` or `createLazyFileRoute` call for one URL.
- `validateSearch` with a zod schema for each search param that the page reads.
- A loader that prefetches `queryOptions` from a module barrel or from `src/web/queries/`.
- Route options, for example `pendingMs` or a redirect.
- A small route component that reads the params and gives them to one view.

## Does NOT belong here

- Business logic or a data transform -> a `domain/` file of the module.
- JSX layout, for example a flex or grid wrapper -> the view, or a shared layout component in `src/web/components/`.
- A query hook call -> a container.
- A TanStack Query import that is not a type import -> a container or a query file.
- A `queryOptions` import from a layer folder -> the module barrel `@/modules/<feature>`.
- A `fetch` or `http()` call -> a query file.
- Views of two modules side by side in JSX -> a shared layout component that gets the views as children.

## Conventions

- Name the file `<page>.{-$id}.tsx` or `<page>.{-$id}.lazy.tsx`. Write `<page>` in kebab-case. Lint enforces the allowed forms.
- Put the component in the lazy file. Put the loader, `pendingMs` and `validateSearch` in the file that is not lazy.
- The exemplar loader starts the prefetch with `void queryClient.prefetchQuery(...)`. It does not wait for the data.
- Parse search params with `z.looseObject`. Add `.catch(undefined)` to each field, so that a bad URL does not throw.
- Import a module only through its barrel `@/modules/<feature>`. Boundaries lint enforces this.
- The root route `__root.tsx` is the app shell. The contract of this file does not apply to it.

## Exemplars

- `src/web/routes/vault.{-$id}.lazy.tsx`: a lazy route that renders one view.
- `src/web/routes/boards.$key.index.tsx`: `validateSearch` with a zod schema.
- `src/web/routes/pull-requests.{-$id}.tsx`: a loader that prefetches `queryOptions` from a module barrel.
- `src/web/routes/pull-requests.{-$id}.lazy.tsx`: a route component that reads a param and gives a view of a second module through a render prop.

## Legacy modules

`board.{-$id}.tsx` and `inbox.{-$id}.tsx` only redirect to the keyed board routes. Keep them as redirects. Do not add a page to them.
New route files follow this contract. Do not restructure an old route in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
