---
paths:
  - "src/server/modules/*/*.controller.ts"
  - "src/server/modules/*/controllers/**"
---

# Controller layer (`src/server/modules/<module>/<module>.controller.ts`)

## What a controller IS

A controller is the HTTP entry of a module. It defines the routes with an Express `Router`.
Each handler parses the input with a request dto, calls a service and maps a failure to a typed error.
A controller holds no business logic.

## Belongs here

- The `Router()` of the module and its route definitions.
- `parseOrThrow` calls with the schemas of `dto/`, for the body, the params and the query.
- One service call for each handler.
- Facts that only the request has, for example the loopback check or the `Host` header.
- The map of an unexpected failure to a fixed error code.
- `httpErrorHandler` as the last handler of the router.

## Does NOT belong here

- A business decision or a side effect -> a service.
- A store read or write -> `data/`, called from a service. Depcruise `module-controller-no-data` enforces this.
- A zod schema -> `dto/<module>.request.dto.ts`.
- A response shape -> `dto/<module>.response.dto.ts`.
- A subprocess, tmux or git call -> a service, through `adapters/exec.ts`.
- A pure helper -> `utils/`.

## Conventions

- Validate the input before async work. Answer fast. Send slow state to the client over SSE.
- Await a service only for a named exception in `docs/standards/code-review-rules.md` ("Named exceptions"). Add the new exception there in the same PR.
- Throw a typed error from `services/domain/errors.ts`. Do not call `res.status` with a 4xx or 5xx code. Lint enforces this.
- Answer an unexpected failure with a fixed error code. Log the message to stderr only. Do not send a stack or a file path.
- Resolve a path that you build from request data, and check that it stays in its root folder. CodeQL checks this in CI.
- Do not store a value from a client header that the client can change. Derive the value on the server.
- Name the file `<module>.controller.ts`. With two or more controllers, use `controllers/<name>.controller.ts`.
- Export the router from the module `index.ts`. `src/server/routes/index.ts` mounts it.
- Put `<name>.controller.test.ts` beside the file. `npm run companion-tests` checks each new controller.

## Exemplars

- `src/server/modules/push/push.controller.ts`: three routes, `parseOrThrow` with the dto schemas and one service call in each handler. It uses fixed `InternalError` codes and derives the stored origin with `deriveOrigin`.
- `src/server/modules/push/push.controller.test.ts`: each route and each error code, on an isolated environment from `isolateEnv`.

## Legacy modules

The push controller imports `parseOrThrow`, `httpErrorHandler` and `isLocalRequest` from `src/server/routes/`, and the errors from `services/domain/errors.ts`.
These helpers move to `src/server/shared/` later. Until then, import them from their current place.
The legacy route files are in `src/server/routes/`. `backend-legacy-routes.md` has their rules.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
