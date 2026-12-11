---
paths:
  - "src/web/modules/*/components/**"
  - "src/web/components/*.tsx"
  - "src/web/components/*.ts"
  - "src/web/components/badges/**"
  - "src/web/components/chat/**"
  - "src/web/components/icons/**"
  - "src/web/components/markdown/**"
  - "src/web/components/splash/**"
---

# Component layer (`modules/<feature>/components/` and `src/web/components/`)

## What a component IS

A component takes props and returns JSX. It composes `components/ui` primitives.
A module component serves one module. A shared component in `src/web/components/` serves two or more modules.
A component never gets server data.

## Belongs here

- Local UI state, for example hover, open or pressed.
- Third-party UI hooks, for example the dnd-kit hooks.
- The dnd-kit board mechanics in `modules/<feature>/components/dnd/`.
- SVG assets in `components/icons/` folders.
- A shared layout component that gets module views as children.
- `src/web/components/ThemeProvider.tsx`, the one shared context provider.

## Does NOT belong here

- A TanStack Query, TanStack Router or HTTP client import -> a container or a query file.
- A `fetch` call -> a query file.
- A lookalike of a primitive -> `npx shadcn@latest add` in `src/web/components/ui/`. Use the `add-shadcn-component` skill.
- A JSX `style` prop -> a Tailwind token class. The `components/dnd/` folders are the one exception.
- A colour value -> a token class from `src/web/styles/tokens.css`.
- A pure rule -> a `domain/` file.
- A shared component that only one module uses -> the `components/` folder of that module.
- An import of a module file in a shared component -> give the module part as children or props.

## Conventions

- Name the file in PascalCase. The name does not end in `View` or `Container`.
- Declare the props as an interface `<Name>Props`. Export a named function.
- Show focus with the outline classes. Do not use a `ring-*` class or a box-shadow for focus.
- Give each icon-only button an `aria-label`.
- New UI keeps working at a narrow width. Make each tap target at least 24 px.
- UI copy has no em dash and no double hyphen. Lint enforces this.

## Exemplars

- `src/web/modules/vault/components/VaultKeyRow.tsx`: props in, primitives out, an `aria-label` on each icon button.
- `src/web/components/PageColumn.tsx`: a shared layout component that gets children.
- `src/web/components/ErrorAlert.tsx`: a shared composition of one primitive.

## Legacy modules

`src/web/modules/board/components/CardView.tsx` ends in `View`. Do not copy that name. Do not rename it in an unrelated change.
New components follow this contract. Do not restructure an old component in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
