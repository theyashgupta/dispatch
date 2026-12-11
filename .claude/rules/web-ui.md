---
paths:
  - "src/web/components/ui/**"
---

# Primitive layer (`src/web/components/ui/`)

## What a primitive IS

A primitive is a file that `npx shadcn@latest add` writes. All other visual code composes these files.
This folder also holds the app-wide hooks in `ui/hooks/` and the side panel shell.
Nobody writes a primitive by hand.

## Belongs here

- A generated primitive file, in kebab-case `.tsx`.
- A `cva` variant that you add in the file of its primitive.
- A CSS variable that a primitive sets through the `style` prop.
- A `createContext` call for a primitive provider, for example a sidebar or tooltip provider.
- An app-wide hook in `ui/hooks/`, for example a media query, shortcut, local storage or app store hook.
- `side-panel.tsx`, the one hand-composed shell. It composes the Button primitive.

## Does NOT belong here

- A primitive written by hand -> `npx shadcn@latest add`. Use the `add-shadcn-component` skill.
- A composition for one feature -> the `components/` folder of that module.
- A composition for two or more modules -> `src/web/components/`.
- An import of a module, or of a hook from outside `components/ui/` -> give the value as a prop.
- A colour value -> `src/web/styles/tokens.css`.

## Conventions

Change a generated file only with a `cva` variant or with one of these edits:

1. Replace each `ring-*` class with `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`. Keep `aria-invalid:border-destructive`.
2. If the class string also has `outline-hidden` or `outline-none`, add `focus-visible:outline-solid`.
3. Menu and select items use the inset form `focus-visible:-outline-offset-2`.
4. Replace each Tailwind default palette class with a token class, for example `text-white` with `text-on-accent`.
5. Replace `hsl(var(...))` in a class with the plain `var(...)` form.
6. Remove the `next-themes` import from the Sonner file. The consumer gives the theme as a prop.
7. Replace a token class that breaks `docs/standards/design-contract.md` with the token class that the contract names.

- A primitive file imports other `components/ui` files and `cn` from the `cn` package.
- `focus-outline.test.ts` checks the focus classes of each primitive.

## Exemplars

- `src/web/components/ui/badge.tsx`: a `tone` variant added with `cva`, and a CSS variable set through `style`.
- `src/web/components/ui/input.tsx`: a `surface` variant and the outline focus classes.

## Legacy modules

`button.tsx` adds a title for icon-only buttons in the component body. That edit is not a `cva` variant and not a named edit. Do not use it as the model for a new primitive.
Do not restructure an old primitive in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
