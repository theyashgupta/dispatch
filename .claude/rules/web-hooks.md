---
paths:
  - "src/web/modules/*/hooks/**"
---

# Hook layer (`src/web/modules/<feature>/hooks/`)

## What a hook IS

A hook holds reusable module logic that is not a query.
Examples are drag reorder, module keyboard shortcuts, draft state and imperative DOM helpers.
A hook never imports TanStack Query.

## Belongs here

- A React hook with local state for one module, for example the draft and error state of one field.
- A DOM listener, a focus helper or a move animation.
- A DOM helper that sets a CSS variable or a transform for an animation.
- Module state made with `createModuleState` from `src/web/components/ui/hooks/module-state.ts`.

## Does NOT belong here

- A `useQuery`, `useSuspenseQuery` or `useMutation` wrapper -> a `queries/` folder.
- A hook that composes query and mutation hooks for containers -> `containers/use-<name>.ts`, or `src/web/queries/use-<name>.ts` when two or more modules use it.
- An app-wide hook, for example a media query, shortcut or local storage hook -> `src/web/components/ui/hooks/`.
- A pure function or a constant -> a `domain/` file.
- JSX -> `components/`.

## Conventions

- A file that exports a React hook is `use-<name>.ts` and exports `use<Name>`.
- A file in `hooks/` that exports no React hook has no `use-` prefix.
- A hook imports hooks and domain files of its module and `src/web/components/ui/hooks/`.
- The caller owns the mutation. The hook returns callbacks for the result, so it imports no query code.
- Remove each listener in the cleanup function of its effect.

## Exemplars

- `src/web/modules/accounts/hooks/use-chain-number-setting.ts`: draft and error state, with result callbacks for a mutation that the caller owns.
- `src/web/modules/card-actions/hooks/use-tab-into-dialog.ts`: a window key listener with cleanup.

## Legacy modules

New hooks follow this contract. Do not restructure an old hook in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
