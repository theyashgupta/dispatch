---
paths:
  - "src/server/**"
---

# Backend modules

The checks enforce the folder, the file names and the import directions (`npm run depcruise`, `npm run lint`, `scripts/server-layout.test.mjs`). The full rules are in `docs/standards/backend-modules.md`. These rules are for the decisions that a check cannot make.

1. Name a module for the feature that a user sees, for example `boards` or `push`. Use the name of the matching `src/web/modules/` folder when one exists.
2. Put new code in the module that owns the feature. Put it in `src/server/shared/` only when two or more modules use it.
3. Put business decisions in a service. Put a pure helper in `utils/`. A controller defines the routes, parses the input with a request dto, calls a service and maps a failure to a typed error.
4. Put the shape of the stored data in `data/<module>.schema.ts`. Put a zod request schema in `dto/<module>.request.dto.ts`, not in a schema file.
5. Use `controllers/` or `services/` only when the module has two or more files of that role and the root gets hard to read. Create `types/` and `utils/` only for a real file.
6. Export from the module `index.ts` only what another module or `bootstrap/` uses. Export from a folder `index.ts` only what the other files of the module use.
7. To move legacy code into a module, use `node scripts/move-files.mjs <from> <to> ...`. Keep a move commit free of other changes. Delete the moved paths from `scripts/server-layout-legacy.txt`.
8. Do not edit a file in `routes/`, `services/` or `store/` to add a feature that has a module. Add the code to the module. The one exception is the mount line of a module router in `routes/index.ts`.
