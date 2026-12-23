const serviceDirection = (name, from, to) => ({
  name,
  severity: "error",
  comment: `${from} breaks the service import direction (docs/standards/backend-design.md, Import direction inside services).`,
  from: {
    path: `^src/server/services/${from}/`,
    pathNot: "\\.test\\.ts$",
  },
  to: { path: to },
});

const accountsRoute = "^src/server/routes/accounts\\.route\\.ts$";
const boardSchemas = "^src/server/routes/boards?-schemas\\.ts$";
const claudeServices = "^src/server/services/.*claude-";

module.exports = {
  forbidden: [
    {
      name: "routes-no-claude-services",
      severity: "error",
      comment:
        "Call the accounts module from routes and controllers (docs/standards/backend-modules.md).",
      from: {
        path: [
          "^src/server/routes/",
          "^src/server/modules/.*\\.controller\\.ts$",
        ],
        pathNot: ["\\.test\\.ts$", accountsRoute, boardSchemas],
      },
      to: { path: claudeServices },
    },
    {
      name: "routes-no-claude-services-accounts",
      severity: "error",
      comment:
        "Call the accounts module from accounts.route.ts. " +
        "It uses claude-login for login challenges until part b moves login into the accounts service. " +
        "It uses claude-usage for manual refresh until part b moves usage into the accounts service. " +
        "It uses claude-account-ops for session views and logout until part b removes this exception.",
      from: { path: accountsRoute },
      to: {
        path: claudeServices,
        pathNot: [
          "^src/server/services/orchestration/claude-login\\.ts$",
          "^src/server/services/orchestration/claude-usage\\.ts$",
          "^src/server/services/orchestration/claude-account-ops\\.ts$",
        ],
      },
    },
    {
      name: "routes-no-claude-services-board-schemas",
      severity: "error",
      comment:
        "Call the accounts module from board schemas. " +
        "board-schemas.ts and boards-schemas.ts use claude-launch to validate launch arguments until part b removes this exception.",
      from: { path: boardSchemas },
      to: {
        path: claudeServices,
        pathNot: "^src/server/services/domain/claude-launch\\.ts$",
      },
    },
    {
      name: "no-circular",
      severity: "error",
      comment: "Import cycles are not allowed.",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-orphans",
      severity: "error",
      comment:
        "A file that no other file imports and that imports nothing is dead code.",
      from: {
        orphan: true,
        path: "^src/(web|server)/",
        pathNot: [
          "\\.d\\.ts$",
          "^src/web/(main|viewer-main|gallery-main)\\.tsx$",
          "^src/web/terminal-main\\.ts$",
          "^src/web/routeTree\\.gen\\.ts$",
          "^src/server/bootstrap/(index|cli)\\.ts$",
          "^src/web/public/",
        ],
      },
      to: {},
    },
    {
      name: "board-store-through-repository",
      severity: "error",
      comment:
        "Routes and services call the board store through boardRepository (docs/standards/backend-design.md, Agent rules block rule 3).",
      from: {
        path: "^src/server/(routes|services)/",
        pathNot: "\\.test\\.ts$",
      },
      to: { path: "^src/server/store/board\\.store\\.ts$" },
    },
    {
      name: "shared-no-module",
      severity: "error",
      comment:
        "A src/server/shared file does not import a module, also not through its index.ts. Move the function to the module or keep it in shared (.claude/rules/backend-shared.md).",
      from: { path: "^src/server/shared/" },
      to: { path: "^src/server/modules/" },
    },
    {
      name: "test-support-in-tests-only",
      severity: "error",
      comment:
        "Only test files import src/server/test-support (docs/standards/backend-design.md, Tests).",
      from: {
        path: "^src/",
        pathNot: ["\\.test\\.ts$", "^src/server/test-support/"],
      },
      to: { path: "^src/server/test-support/" },
    },
    {
      name: "module-entry-only",
      severity: "error",
      comment:
        "A module imports another module only through its index.ts (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/([^/]+)/" },
      to: {
        path: "^src/server/modules/[^/]+/",
        pathNot: [
          "^src/server/modules/$1/",
          "^src/server/modules/[^/]+/index\\.ts$",
        ],
      },
    },
    {
      name: "legacy-through-module-entry",
      severity: "error",
      comment:
        "Code outside src/server/modules imports a module only through its index.ts (docs/standards/backend-modules.md).",
      from: { path: "^src/", pathNot: "^src/server/modules/" },
      to: {
        path: "^src/server/modules/[^/]+/",
        pathNot: "^src/server/modules/[^/]+/index\\.ts$",
      },
    },
    {
      name: "providers-not-from-web-or-routes",
      severity: "error",
      comment:
        "Web, shared and route files do not import src/server/modules/providers/. Call a neutral service instead (docs/standards/backend-modules.md).",
      from: {
        path: "^src/(web|shared)/|^src/server/routes/",
        pathNot: "\\.test\\.tsx?$",
      },
      to: { path: "^src/server/modules/providers/" },
    },
    {
      name: "module-folder-through-index",
      severity: "error",
      comment:
        "A file in the module root imports a folder of its module only through the index.ts of that folder (docs/standards/backend-modules.md).",
      from: { path: "^(src/server/modules/[^/]+)/[^/]+\\.ts$" },
      to: {
        path: "^$1/[^/]+/",
        pathNot: "^$1/[^/]+/index\\.ts$",
      },
    },
    {
      name: "module-other-folder-through-index",
      severity: "error",
      comment:
        "A file in a module folder imports another folder of its module only through the index.ts of that folder (docs/standards/backend-modules.md).",
      from: { path: "^(src/server/modules/[^/]+)/([^/]+)/" },
      to: {
        path: "^$1/[^/]+/",
        pathNot: ["^$1/$2/", "^$1/[^/]+/index\\.ts$"],
      },
    },
    {
      name: "module-controller-no-data",
      severity: "error",
      comment:
        "A controller parses the input and calls a service. It does not import data/, the store or an adapter (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.controller\\.ts$" },
      to: {
        path: [
          "^src/server/modules/[^/]+/data/",
          "^src/server/(store|adapters)/",
        ],
      },
    },
    {
      name: "module-store-through-data",
      severity: "error",
      comment:
        "In a module, only a file in data/ imports the store (docs/standards/backend-modules.md).",
      from: {
        path: "^src/server/modules/",
        pathNot: ["^src/server/modules/[^/]+/data/", "\\.test\\.ts$"],
      },
      to: { path: "^src/server/store/" },
    },
    {
      name: "module-schema-shape-only",
      severity: "error",
      comment:
        "A schema file holds the shape of the stored data. It imports only src/shared, src/server/shared, zod, the types of the store and the types/ folder of its module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.schema\\.ts$" },
      to: {
        path: [
          "\\.(controller|service|repository)\\.ts$",
          "^src/server/modules/[^/]+/(index\\.ts|controllers/|services/|dto/|utils/)",
          "^src/server/(adapters|services|routes|sources)/",
        ],
      },
    },
    {
      name: "module-schema-no-io",
      severity: "error",
      comment:
        "A schema file does no IO, so it imports no Node built-in module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.schema\\.ts$" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "module-service-no-http",
      severity: "error",
      comment:
        "A service does not know HTTP. It does not import a controller or src/server/routes. oxlint refuses express in a service (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.service\\.ts$" },
      to: {
        path: [
          "\\.controller\\.ts$",
          "^src/server/modules/[^/]+/controllers/",
          "^src/server/routes/",
        ],
      },
    },
    {
      name: "module-utils-types-leaf",
      severity: "error",
      comment:
        "A utils or types file is a leaf. It does not import a controller, a service, data/ or the store (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/[^/]+/(utils|types)/" },
      to: {
        path: [
          "\\.(controller|service|repository)\\.ts$",
          "^src/server/modules/[^/]+/(controllers|services|data)/",
          "^src/server/(store|routes)/",
        ],
      },
    },
    {
      name: "module-dto-schema-only",
      severity: "error",
      comment:
        "A dto file holds zod request schemas or response shapes. It imports only zod, src/shared and the dto, types or utils files of its module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/[^/]+/dto/" },
      to: {
        path: [
          "\\.(controller|service|repository|schema)\\.ts$",
          "^src/server/modules/[^/]+/(index\\.ts|controllers/|services/|data/)",
          "^src/server/(store|adapters|services|routes|sources)/",
        ],
      },
    },
    {
      name: "module-data-bottom",
      severity: "error",
      comment:
        "data/ is the bottom of a module. It does not import a controller, a service or src/server/routes (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/[^/]+/data/" },
      to: {
        path: [
          "\\.(controller|service)\\.ts$",
          "^src/server/modules/[^/]+/(controllers|services)/",
          "^src/server/(routes|services)/",
        ],
      },
    },
    serviceDirection(
      "services-domain-direction",
      "domain",
      "^src/server/(adapters|store|sources|routes|bootstrap|services/(infra|orchestration))/",
    ),
    serviceDirection(
      "services-infra-direction",
      "infra",
      "^src/server/(sources|routes|bootstrap|services/(domain|orchestration))/",
    ),
    serviceDirection(
      "services-orchestration-direction",
      "orchestration",
      "^src/server/(routes|bootstrap)/",
    ),
  ],
  options: {
    exclude: { path: "(^|/)node_modules/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
