---
paths:
  - "src/web/modules/*/views/**"
---

# View layer (`src/web/modules/<feature>/views/`)

## What a view IS

A view is the page component of a module. A route renders it.
It composes containers, components and layout.
It never calls a query hook and never holds data state.

## Belongs here

- The exported page component that a route renders.
- Layout classes on a wrapper, for example flex, grid, gap and padding.
- A shared layout component, for example `PageColumn`, around the containers.
- Props from the route, for example a selected id, given to a container.
- A small header view that a shell slot renders.

## Does NOT belong here

- A query hook call or a TanStack Query import -> a container.
- Mutation state, selection state or editing state -> a container.
- Business logic or a data transform -> a `domain/` file.
- A UI piece that takes props and returns JSX -> `components/`.
- An import of a sibling module -> the route, or a shared layout component.

## Conventions

- The name ends in `View`. Only files in `views/` end in `View`.
- Name the file in PascalCase, for example `VaultView.tsx`. Use a named function export.
- A view imports containers and components of its module, `components/ui`, shared components and `src/web/lib/utils.ts`.
- Export each view that a route uses from the module `index.ts`. The route imports it through the barrel.
- When one region fills the whole page, the view still renders that region as one container.
- Keep a view short. The exemplar has 10 lines.

## Exemplars

- `src/web/modules/vault/views/VaultView.tsx`: one shared layout component around one container.
- `src/web/modules/vault/index.ts`: the barrel exports the views and the `queryOptions` factories only.

## Legacy modules

`src/web/modules/board/components/CardView.tsx` ends in `View`, but it is a component. Do not copy that name. Do not rename it in an unrelated change.
New views follow this contract. Do not restructure an old view in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
