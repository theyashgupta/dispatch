---
paths:
  - "src/server/modules/*/dto/**"
---

# DTO layer (`src/server/modules/<module>/dto/`)

## What a dto file IS

A dto file gives the shape of the data that crosses HTTP.
A request dto holds the zod schemas of the body, the params and the query.
A response dto holds the TypeScript types of the response bodies.

## Belongs here

- `<module>.request.dto.ts`: zod schemas, with a fixed error code as each message and a constant for each limit.
- `<module>.response.dto.ts`: interfaces and types of the response bodies.
- `index.ts`: the exports that the controller uses.

## Does NOT belong here

- The `parseOrThrow` call -> the controller.
- The shape of the stored data -> `data/<module>.schema.ts`.
- A business decision, for example a cap -> a service.
- An import of a controller, a service, `data/` or the store -> none. Depcruise `module-dto-schema-only` enforces this.
- An express or `node:child_process` import -> none. Lint enforces this.

## Conventions

- Give each zod failure a fixed error code as its message, for example `invalid-endpoint`. The client maps the code to its copy.
- Give each string and each array a maximum length. Put the limit in a named constant.
- Order the fields so that the first error is the most useful one. A test holds that order.
- Keep a response dto free of run-time code. It holds types only.
- Put `<module>.request.dto.test.ts` beside the request dto. Test each limit and each error code.
- Name the files `<module>.request.dto.ts` and `<module>.response.dto.ts`.

## Exemplars

- `src/server/modules/push/dto/push.request.dto.ts`: length limits as constants, an `https://` check and one error code for each field.
- `src/server/modules/push/dto/push.response.dto.ts`: three response interfaces.
- `src/server/modules/push/dto/push.request.dto.test.ts`: the limits, the codes and the field order.

## Legacy modules

The legacy request schemas are the `src/server/routes/*-schemas.ts` files. `backend-legacy-routes.md` has their rules.
Do not add a schema to a legacy schemas file for a feature that has a module.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
