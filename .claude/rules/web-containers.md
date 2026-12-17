---
paths:
  - "src/web/modules/*/containers/**"
---

# Container layer (`src/web/modules/<feature>/containers/`)

## What a container IS

A container gives data and behaviour to one region of a view.
It is the only layer that calls query and mutation hooks. It gives plain props to its child components.
It never renders a host element that has a `className`.

## Belongs here

- Calls to the query and mutation hooks of the module `queries/` folder or of `src/web/queries/`.
- Mutation state, selection state and editing state.
- Handlers that start a mutation and give the result to a component.
- Small view values from query data, for example a sort or a search filter.
- App store reads: get the store with `useRouteContext({ from: "__root__" })`, then read one field with `useAppStore`.
- Other containers of the same module.
- A container-family hook file `use-<name>.ts` that composes the query and mutation hooks for the containers of its module.
- A call of a shared hook `src/web/queries/use-<name>.ts`, when containers of two or more modules need the same composition. Write the shared behaviour in that hook, not in each container.

## Does NOT belong here

- A host element with a `className`, for example a styled `div` -> a component, for example `VaultLayout`.
- A direct `useQuery`, `useSuspenseQuery` or `useMutation` call -> a wrapper in a `queries/` folder.
- A `fetch` or `http()` call -> a query file.
- A pure rule or a larger data transform -> a `domain/` file.
- Reusable logic that is not a query -> `hooks/`.
- A `createContext` call -> `components/ui`, or the app store `src/web/lib/app-store.ts`.

## Conventions

- The name ends in `Container`. Only files in `containers/` end in `Container`.
- A bare wrapper element without a `className` is allowed.
- Give components plain values and callbacks. Do not give a component a query result object.
- A `useAppStore` selector returns one field or a primitive. Lint enforces this.
- A container imports components, hooks, query files and domain files of its module, `src/web/queries/`, `components/ui`, shared components and `src/web/lib/utils.ts`.

## Exemplars

- `src/web/modules/vault/containers/VaultContainer.tsx`: one query hook, edit and delete state, a search filter, layout through the `VaultLayout` component and no host element with a `className`.

## Legacy modules

These containers render a host element with a `className`. Do not copy them. Do not fix them in an unrelated change.

- `src/web/modules/boards/containers/BoardSettingsFormContainer.tsx`
- `src/web/modules/card-actions/containers/ReviewStartContainer.tsx`
- `src/web/modules/detail/containers/DetailPanelContainer.tsx`
- `src/web/modules/pull-requests/containers/PrDetailContainer.tsx`
- `src/web/modules/pull-requests/containers/PrReviewChatContainer.tsx`
- `src/web/modules/pull-requests/containers/PrReviewContainer.tsx`
- `src/web/modules/pull-requests/containers/PullRequestsContainer.tsx`

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
