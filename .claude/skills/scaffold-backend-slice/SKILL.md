---
name: scaffold-backend-slice
description: Use for /scaffold-backend-slice <module> <resources>. Creates a backend feature module in src/server/modules/<module>/ with a zod dto, a route, a controller, a service, a model, an index.ts and colocated node:test files.
---

# Scaffold a backend module

The rules are in `docs/standards/backend-modules.md`. The checks are `npm run depcruise`, `npm run lint` and `scripts/server-layout.test.mjs`.

## Names

- `<module>` is the module name in kebab-case. Example: `note-draft`.
- `<Module>` is the same name in PascalCase. Example: `NoteDraft`.
- `<moduleCamel>` is the same name in camelCase. Example: `noteDraft`.
- `<resources>` is the plural resource name in kebab-case. Example: `note-drafts`. The URL path uses this name.
- `<resourcesCamel>` is the plural name in camelCase. Example: `noteDrafts`.

## Before you start

1. Get the module name and the resource name from the arguments of the command. If the resource name is missing, use the plural form of the module name.
2. Make sure that both names are kebab-case. If a name is not kebab-case, stop and tell the user.
3. Make sure that `src/server/modules/<module>/` does not exist. If it exists, stop and tell the user. Add the new code to the existing module instead.

## Procedure

Write each file in `src/server/modules/<module>/`.

1. `dto/<module>.dto.ts`:

   ```
   import { z } from "zod";

   const MAX_TITLE_LEN = 200;
   const invalidTitle = { error: "invalid-title" } as const;

   export const create<Module>Schema = z.object(
     {
       title: z
         .string(invalidTitle)
         .trim()
         .min(1, invalidTitle)
         .refine((title) => title.length <= MAX_TITLE_LEN, invalidTitle),
     },
     invalidTitle,
   );

   export type Create<Module>Input = z.infer<typeof create<Module>Schema>;
   ```

2. `<module>.model.ts`. A model file holds types and pure rules. It does no IO.

   ```
   export interface <Module> {
     title: string;
     length: number;
   }

   /**
    * Build the <module> from a validated title.
    */
   export function build<Module>(title: string): <Module> {
     return { title, length: title.length };
   }
   ```

3. `<module>.model.test.ts`:

   ```
   import test from "node:test";
   import assert from "node:assert/strict";
   import { build<Module> } from "./<module>.model.js";

   test("build<Module> returns the title and its length", () => {
     assert.deepEqual(build<Module>("One"), { title: "One", length: 3 });
   });
   ```

4. `<module>.service.ts`. A service does not import express. When the module needs stored state, add `<module>.repository.ts` and call it from the service. Only a repository imports `src/server/store/`.

   ```
   import type { Create<Module>Input } from "./dto/<module>.dto.js";
   import { build<Module>, type <Module> } from "./<module>.model.js";

   /**
    * Create a <module> from validated input.
    */
   export function create<Module>(input: Create<Module>Input): <Module> {
     return build<Module>(input.title);
   }
   ```

5. `<module>.controller.ts`. A controller maps the input to a service call and maps a failure to a typed error from `src/server/services/domain/errors.ts`.

   ```
   import type { Create<Module>Input } from "./dto/<module>.dto.js";
   import type { <Module> } from "./<module>.model.js";
   import { create<Module> } from "./<module>.service.js";

   /**
    * Answer `POST /<resources>`.
    */
   export function post<Module>(input: Create<Module>Input): <Module> {
     return create<Module>(input);
   }
   ```

6. `<module>.routes.ts`. A route parses the input and calls its controller.

   ```
   import { Router } from "express";
   import { parseOrThrow } from "../../routes/parse-input.js";
   import { create<Module>Schema } from "./dto/<module>.dto.js";
   import { post<Module> } from "./<module>.controller.js";

   export const <resourcesCamel>Router = Router();

   <resourcesCamel>Router.post("/<resources>", (req, res) => {
     res.json(post<Module>(parseOrThrow(create<Module>Schema, req.body)));
   });
   ```

7. `index.ts`. Export only what another module or `bootstrap/` uses.

   ```
   export { <resourcesCamel>Router } from "./<module>.routes.js";
   ```

8. Mount the router in `src/server/routes/index.ts`:
   1. Add `import { <resourcesCamel>Router } from "../modules/<module>/index.js";` after the other router imports.
   2. Add `apiRouter.use(<resourcesCamel>Router);` after the other `apiRouter.use` lines.

9. `<module>.routes.test.ts`:

   ```
   import test, { after } from "node:test";
   import assert from "node:assert/strict";
   import type { Server } from "node:http";
   import { isolateEnv } from "../../test-support/fixtures.js";

   const env = isolateEnv();
   const express = (await import("express")).default;
   const { <resourcesCamel>Router } = await import("./<module>.routes.js");
   const { httpErrorHandler } = await import("../../routes/error-handler.js");

   const app = express();
   app.use("/api", express.json(), <resourcesCamel>Router);
   app.use(httpErrorHandler);
   const server: Server = await new Promise((resolve) => {
     const s = app.listen(0, "127.0.0.1", () => resolve(s));
   });
   const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
   after(() => {
     server.close();
     env.cleanup();
   });

   /**
    * Post a JSON body to the <resources> route and return the status and the body text.
    */
   async function post(body: unknown): Promise<{ status: number; text: string }> {
     const res = await fetch(`${base}/<resources>`, {
       method: "POST",
       headers: { "content-type": "application/json" },
       body: JSON.stringify(body),
     });
     return { status: res.status, text: await res.text() };
   }

   test("POST /<resources> returns the trimmed title", async () => {
     assert.deepEqual(await post({ title: "  One  " }), {
       status: 200,
       text: JSON.stringify({ title: "One", length: 3 }),
     });
   });

   test("POST /<resources> rejects an empty title with invalid-title", async () => {
     assert.deepEqual(await post({ title: "   " }), {
       status: 400,
       text: JSON.stringify({ error: "invalid-title" }),
     });
   });
   ```

## Rules for the next edits

1. Use `.refine((s) => s.length <= MAX)` for a length limit. The zod `.max()` counts code points, not the JavaScript `length`.
2. Do not call `res.status` with a 4xx or 5xx code. Throw a typed error.
3. Put a `node:test` file next to each new routes, service and model file.

## Checks

Format the new files with `env -u NODE_ENV npx oxfmt <each new file>`. Then run these commands. Each command must pass.

```
env -u NODE_ENV npm run format:check
env -u NODE_ENV npm run lint
env -u NODE_ENV npm run typecheck
env -u NODE_ENV npm run depcruise
env -u NODE_ENV npm run test
env -u NODE_ENV npm run deadcode
```
