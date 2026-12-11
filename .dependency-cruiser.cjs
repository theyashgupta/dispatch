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

module.exports = {
  forbidden: [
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
      name: "module-route-calls-controller",
      severity: "error",
      comment:
        "A module route parses the input and calls its controller. It does not import a service, a repository, a model or the store (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.routes\\.ts$" },
      to: {
        path: [
          "\\.(service|repository|model)\\.ts$",
          "^src/server/(store|adapters|services)/",
        ],
      },
    },
    {
      name: "module-controller-no-repository",
      severity: "error",
      comment:
        "A controller calls a service. It does not import a repository, the store or an adapter (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.controller\\.ts$" },
      to: {
        path: ["\\.repository\\.ts$", "^src/server/(store|adapters)/"],
      },
    },
    {
      name: "module-store-through-repository",
      severity: "error",
      comment:
        "In a module, only a repository file imports the store (docs/standards/backend-modules.md).",
      from: {
        path: "^src/server/modules/",
        pathNot: ["\\.repository\\.ts$", "\\.test\\.ts$"],
      },
      to: { path: "^src/server/store/" },
    },
    {
      name: "module-model-pure",
      severity: "error",
      comment:
        "A model file holds types and pure rules. It imports only src/shared, src/server/shared, zod and other model, dto or utils files of its module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.model\\.ts$" },
      to: {
        path: [
          "\\.(routes|controller|service|repository)\\.ts$",
          "^src/server/modules/[^/]+/index\\.ts$",
          "^src/server/(store|adapters|services|routes|sources)/",
        ],
      },
    },
    {
      name: "module-model-no-io",
      severity: "error",
      comment:
        "A model file does no IO, so it imports no Node built-in module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.model\\.ts$" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "module-service-no-http",
      severity: "error",
      comment:
        "A service does not know HTTP. It does not import a route, a controller or src/server/routes. oxlint refuses express in a service (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.service\\.ts$" },
      to: { path: ["\\.(routes|controller)\\.ts$", "^src/server/routes/"] },
    },
    {
      name: "module-utils-leaf",
      severity: "error",
      comment:
        "A utils file is a helper. It does not import a route, a controller, a service, a repository or the store (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/[^/]+/utils/" },
      to: {
        path: [
          "\\.(routes|controller|service|repository)\\.ts$",
          "^src/server/(store|routes)/",
        ],
      },
    },
    {
      name: "module-dto-schema-only",
      severity: "error",
      comment:
        "A dto file holds zod schemas. It imports only zod, src/shared and other dto or model files of its module (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/[^/]+/dto/" },
      to: {
        path: [
          "\\.(routes|controller|service|repository)\\.ts$",
          "^src/server/modules/[^/]+/index\\.ts$",
          "^src/server/(store|adapters|services|routes|sources)/",
        ],
      },
    },
    {
      name: "module-repository-bottom",
      severity: "error",
      comment:
        "A repository is the bottom of a module. It does not import a route, a controller or a service (docs/standards/backend-modules.md).",
      from: { path: "^src/server/modules/.+\\.repository\\.ts$" },
      to: {
        path: [
          "\\.(routes|controller|service)\\.ts$",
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
