---
paths:
  - "src/server/modules/*/*.service.ts"
  - "src/server/modules/*/services/**"
---

# Service layer (`src/server/modules/<module>/<name>.service.ts`)

## What a service IS

A service holds the use cases of a module: the decisions and the side effects.
It gets plain values from the controller and returns plain values.
A service knows nothing about HTTP.

## Belongs here

- Business decisions, for example a cap check or a state check before a write.
- Calls to the repository functions of `data/`, through `data/index.ts`.
- External I/O through the adapters, for example `shared/exec/exec.ts` for a subprocess.
- A fan-out to many targets, a timer or a watch that the module starts.
- Calls to the `index.ts` of another module.

## Does NOT belong here

- `req`, `res` or an express import -> the controller. Lint enforces the import ban.
- A `node:child_process` import -> `shared/exec/exec.ts`. Lint enforces this.
- A store import -> `data/`. Depcruise `module-store-through-data` enforces this.
- A controller or `src/server/routes/` import -> no service needs it. Depcruise `module-service-no-http` enforces this.
- A zod request schema -> `dto/<module>.request.dto.ts`.
- A pure helper that needs its own test with no store -> `utils/`.

## Conventions

- Make a mutation idempotent. A second call with the same input gives the same state.
- When a call can run long, let only one run at a time. Refuse or join a second call.
- Check the caps and the input in the service. Do not trust the controller alone.
- In a fan-out, catch the failure of one target. One failure does not stop the other targets.
- Do not log a secret, a key or a token. Log a fixed prefix and a short part of an id.
- Write board state only through the repository functions of `data/`.
- A call that works only on macOS has a stub or a test skip, so Linux CI passes.
- Name the file `<name>.service.ts`. With two or more services, you can use `services/<name>.service.ts`.
- Put `<name>.service.test.ts` beside the file. `npm run companion-tests` checks each new service.

## Exemplars

- `src/server/modules/push/push.service.ts`: the push fan-out with one try and catch for each endpoint. It calls the store only from `./data/index.js`. No log holds key material.
- `src/server/modules/push/pushover.service.ts`: a second service in the module root that starts a watch.
- `src/server/services/orchestration/card-lock.ts`: the shape of a one-at-a-time lock for each card. It reads the store directly. Do not copy that part.

## Legacy modules

The legacy services are in `src/server/services/`. `backend-legacy-services.md` has their rules.
Do not copy a legacy service that reads the store directly. A module service uses `data/`.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
