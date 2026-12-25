import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ESLint } from "eslint";
import { lintWithOxlint } from "./oxlint-json.ts";

const root = path.resolve(import.meta.dirname, "..");
const web = path.join(root, "src/web");
const RULE = "boundaries/dependencies";

const oxlintReactFaults = {
  "rules-of-hooks": `import { useState } from "react";
export function Sample({ ready }) { if (ready) useState(0); return null; }`,
  "exhaustive-deps": `import { useEffect } from "react";
export function Sample({ value }) { useEffect(() => console.log(value), []); return null; }`,
  "static-components": `export function Sample() { function Child() { return <div />; } return <Child />; }`,
  "use-memo": `import { useMemo } from "react";
export function Sample() { const n = useMemo((value) => value * 2, []); return <p>{n}</p>; }`,
  "preserve-manual-memoization": `import { useCallback } from "react";
export function Sample({ value }) { const read = useCallback(() => value.label, [value?.label]); return <Child read={read} />; }`,
  "incompatible-library": `import { useForm } from "react-hook-form";
export function Sample() { const { watch } = useForm(); return <p>{watch("name")}</p>; }`,
  refs: `import { useRef } from "react";
export function Sample() { const ref = useRef(0); return <p>{ref.current}</p>; }`,
  "set-state-in-effect": `import { useEffect, useState } from "react";
export function Sample() { const [n, setN] = useState(0); useEffect(() => { setN(1); }, []); return <p>{n}</p>; }`,
  "error-boundaries": `export function Sample() { try { return <Child />; } catch { return null; } }`,
  "set-state-in-render": `import { useState } from "react";
export function Sample() { const [n, setN] = useState(0); setN(1); return <p>{n}</p>; }`,
  "unsupported-syntax": `export function Sample() { return <p>{arguments[0]}</p>; }`,
};

const eslintReactFaults = {
  immutability: `export function Sample(props) { props.value = 1; return <p>{props.value}</p>; }`,
  globals: `let count = 0;
export function Sample() { count = 1; return <p>{count}</p>; }`,
  purity: `export function Sample() { return <p>{Math.random()}</p>; }`,
};

const fixtures: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries({ ...oxlintReactFaults, ...eslintReactFaults }).map(
      ([name, source]) => [`viewer/fixture-${name}.tsx`, source],
    ),
  ),
  "../server/fixture-line.ts": `// Plain comment\nexport const count = 1;`,
  "../shared/fixture-floating.ts": `/** Floating */\n\nexport const count = 1;`,
  "viewer/FixtureComment.tsx": `/** Attached */\nexport function Sample() { return null; }`,
  "viewer/fixture-body.ts": `export function sample() {\n/** Nested */\nconst n = 1; return n; }`,
  "viewer/fixture-attached.ts": `/** Attached */\nexport const count = 1;`,
  "components/ui/fixture-comment.tsx": `// Plain comment\nexport const count = 1;`,
  "viewer/FixtureEnable.tsx": `/* oxlint-disable react/refs */\n/* oxlint-enable react/refs */\nexport const count = 1;`,
  "viewer/FixtureDirective.tsx": `import { useRef } from "react";\n// oxlint-disable-next-line react/refs -- exercise the directive exemption\nexport function Sample() { const ref = useRef(0); return <p>{ref.current}</p>; }`,
  "modules/fixture-a/index.ts": `export { AView } from "./views/AView";\nexport { aLabel } from "./queries/a-queries";\n`,
  "modules/fixture-a/views/AView.tsx": `import { AContainer } from "../containers/AContainer";\n\nexport function AView() {\n  return <AContainer />;\n}\n`,
  "modules/fixture-a/containers/AContainer.tsx": `import { aLabel } from "../queries/a-queries";\n\nexport function AContainer() {\n  return <p>{aLabel}</p>;\n}\n`,
  "modules/fixture-a/queries/a-queries.ts": `import { aBase } from "../domain/a-values";\n\nexport const aLabel = aBase;\n`,
  "modules/fixture-a/domain/a-values.ts": `export const aBase = "a";\n`,
  "modules/fixture-a/domain/a-derived.ts": `import { aBase } from "./a-values";\n\nexport const aDerived = aBase;\n`,
  "modules/fixture-a/hooks/use-a.ts": `import { aBase } from "../domain/a-values";\n\nexport function useA(): string {\n  return aBase;\n}\n`,
  "modules/fixture-a/components/AThing.tsx": `import { useA } from "../hooks/use-a";\n\nexport function AThing() {\n  return <p>{useA()}</p>;\n}\n`,
  "modules/fixture-a/domain/container-import.ts": `import * as target from "../containers/AContainer";\n\nexport const linked = target;\n`,
  "modules/fixture-a/views/QueryImport.tsx": `import * as target from "../queries/a-queries";\n\nexport const linked = target;\n`,
  "modules/fixture-a/components/ContainerImport.tsx": `import * as target from "../containers/AContainer";\n\nexport const linked = target;\n`,
  "modules/fixture-a/hooks/use-component-import.ts": `import * as target from "../components/AThing";\n\nexport const linked = target;\n`,
  "modules/fixture-a/components/SiblingImport.tsx": `import * as target from "@/modules/fixture-b/domain/b-values";\n\nexport const linked = target;\n`,
  "modules/fixture-a/components/EntryImport.tsx": `import * as target from "@/main";\n\nexport const linked = target;\n`,
  "modules/fixture-a/hooks/use-entry-import.ts": `import * as target from "@/main";\n\nexport const linked = target;\n`,
  "modules/fixture-a/containers/ShellImport.tsx": `import * as target from "@/main";\n\nexport const linked = target;\n`,
  "modules/fixture-a/domain/viewer-import.ts": `import * as target from "@/viewer/heading-ids";\n\nexport const linked = target;\n`,
  "modules/fixture-b/domain/b-values.ts": `export const bLabel = "b";\n`,
  "routes/BarrelRoute.tsx": `import { AView } from "@/modules/fixture-a";\n\nexport function BarrelRoute() {\n  return <AView />;\n}\n`,
  "routes/LayerRoute.tsx": `import * as target from "@/modules/fixture-a/views/AView";\n\nexport const linked = target;\n`,
  "components/ui/fixture-green.tsx": `import { cn } from "@/lib/utils";\n\nexport function FixtureGreen() {\n  return <p className={cn("a")} />;\n}\n`,
  "components/ui/fixture-red.tsx": `import * as target from "@/components/ModuleImport";\n\nexport const linked = target;\n`,
  "components/ModuleImport.tsx": `import * as target from "@/modules/fixture-a";\n\nexport const linked = target;\n`,
  "components/ui/hooks/use-fixture.ts": `export function useFixture(): number {\n  return 1;\n}\n`,
  "components/FixtureShared.tsx": `export function FixtureShared() {\n  return <p />;\n}\n`,
  "queries/fixture-queries.ts": `export const sharedLabel = "s";\n`,
  "lib/http.ts": `export const http = "h";\n`,
  "modules/fixture-a/shared-tiers.ts": `import * as t0 from "../../../shared/column-transitions";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/views/SharedTiers.tsx": `import * as t0 from "@/components/ui/fixture-green";\nimport * as t1 from "@/components/FixtureShared";\nimport * as t2 from "@/lib/utils";\nimport * as t3 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2, t3];\n`,
  "modules/fixture-a/containers/SharedTiers.tsx": `import * as t0 from "@/components/ui/fixture-green";\nimport * as t1 from "@/components/FixtureShared";\nimport * as t2 from "@/queries/fixture-queries";\nimport * as t3 from "@/lib/utils";\nimport * as t4 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2, t3, t4];\n`,
  "modules/fixture-a/components/SharedTiers.tsx": `import * as t0 from "@/components/ui/fixture-green";\nimport * as t1 from "@/components/FixtureShared";\nimport * as t2 from "@/lib/utils";\nimport * as t3 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2, t3];\n`,
  "modules/fixture-a/hooks/use-shared-tiers.ts": `import * as t2 from "@/lib/utils";\nimport * as t0 from "@/components/ui/hooks/use-fixture";\nimport * as t1 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2];\n`,
  "modules/fixture-a/queries/shared-tiers.ts": `import * as t3 from "@/lib/utils";\nimport * as t0 from "@/queries/fixture-queries";\nimport * as t1 from "@/lib/http";\nimport * as t2 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2, t3];\n`,
  "modules/fixture-a/domain/shared-tiers.ts": `import * as t1 from "@/lib/utils";\nimport * as t0 from "../../../../shared/column-transitions";\n\nexport const linked = [t0, t1];\n`,
  "modules/fixture-a/containers/RouteImport.tsx": `import * as t0 from "@/routes/BarrelRoute";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/route-import.ts": `import * as t0 from "@/routes/BarrelRoute";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/ui-import.ts": `import * as t0 from "@/components/ui/fixture-green";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/shared-component-import.ts": `import * as t0 from "@/components/FixtureShared";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/shared-query-import.ts": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/lib-import.ts": `import * as t0 from "@/lib/utils";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/views/SharedQueryImport.tsx": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/views/LibImport.tsx": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/containers/LibImport.tsx": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/components/SharedQueryImport.tsx": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/components/LibImport.tsx": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/hooks/use-ui-import.ts": `import * as t0 from "@/components/ui/fixture-green";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/hooks/use-shared-component-import.ts": `import * as t0 from "@/components/FixtureShared";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/hooks/use-shared-query-import.ts": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/hooks/use-lib-import.ts": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/queries/ui-import.ts": `import * as t0 from "@/components/ui/fixture-green";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/queries/shared-component-import.ts": `import * as t0 from "@/components/FixtureShared";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/queries/lib-import.ts": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/domain/ui-import.ts": `import * as t0 from "@/components/ui/fixture-green";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/domain/shared-component-import.ts": `import * as t0 from "@/components/FixtureShared";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/domain/shared-query-import.ts": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/domain/lib-import.ts": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "modules/fixture-b/index.ts": `export const bName = "b";\n`,
  "modules/fixture-a/sibling-import.ts": `import * as t0 from "@/modules/fixture-b";\n\nexport const linked = [t0];\n`,
  "modules/fixture-a/shell-import.ts": `import * as t0 from "@/main";\n\nexport const linked = [t0];\n`,
  "components/shared-tiers.ts": `import * as t0 from "@/components/ui/fixture-green";\nimport * as t1 from "@/components/ui/hooks/use-fixture";\nimport * as t2 from "@/lib/utils";\nimport * as t3 from "@/components/FixtureShared";\nimport * as t4 from "../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2, t3, t4];\n`,
  "components/shared-query-import.ts": `import * as t0 from "@/queries/fixture-queries";\n\nexport const linked = [t0];\n`,
  "components/route-import.ts": `import * as t0 from "@/routes/BarrelRoute";\n\nexport const linked = [t0];\n`,
  "components/lib-import.ts": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "components/shell-import.ts": `import * as t0 from "@/main";\n\nexport const linked = [t0];\n`,
  "queries/shared-tiers.ts": `import * as t0 from "@/lib/http";\nimport * as t1 from "@/queries/fixture-queries";\nimport * as t2 from "../../shared/column-transitions";\n\nexport const linked = [t0, t1, t2];\n`,
  "queries/ui-import.ts": `import * as t0 from "@/components/ui/fixture-green";\n\nexport const linked = [t0];\n`,
  "queries/shared-component-import.ts": `import * as t0 from "@/components/FixtureShared";\n\nexport const linked = [t0];\n`,
  "queries/utils-import.ts": `import * as t0 from "@/lib/utils";\n\nexport const linked = [t0];\n`,
  "queries/lib-import.ts": `import * as t0 from "@/lib/query-client";\n\nexport const linked = [t0];\n`,
  "queries/barrel-import.ts": `import * as t0 from "@/modules/fixture-a";\n\nexport const linked = [t0];\n`,
  "queries/layer-import.ts": `import * as t0 from "@/modules/fixture-a/domain/a-values";\n\nexport const linked = [t0];\n`,
  "queries/route-import.ts": `import * as t0 from "@/routes/BarrelRoute";\n\nexport const linked = [t0];\n`,
  "queries/shell-import.ts": `import * as t0 from "@/main";\n\nexport const linked = [t0];\n`,
  "components/ui/style-ok.tsx": `export function StyleOk() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "modules/fixture-a/components/dnd/DndStyle.tsx": `export function DndStyle() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "routes/TypeImportRoute.tsx": `import type { QueryClient } from "@tanstack/react-query";\n\nexport type Client = QueryClient;\n`,
  "modules/fixture-a/containers/QueryContainer.tsx": `import { useQuery } from "@tanstack/react-query";\nimport { Link } from "@tanstack/react-router";\n\nexport const linked = [useQuery, Link];\n`,
  "modules/fixture-a/views/RouterView.tsx": `import { Link } from "@tanstack/react-router";\n\nexport const linked = Link;\n`,
  "modules/fixture-a/queries/http-query.ts": `import { useQuery } from "@tanstack/react-query";\nimport * as http from "@/lib/http";\n\nexport const linked = [useQuery, http, fetch("/x"), new EventSource("/y")];\n`,
  "queries/shared-http.ts": `import { useQuery } from "@tanstack/react-query";\nimport * as http from "@/lib/http";\n\nexport const linked = [useQuery, http, fetch("/x"), new EventSource("/y")];\n`,
  "components/ui/radix-ok.tsx": `import * as Dialog from "@radix-ui/react-dialog";\n\nexport const linked = Dialog;\n`,
  "modules/fixture-a/components/ColorMix.tsx": `export function ColorMix() {\n  return <div className="bg-[color-mix(in_oklab,var(--accent),var(--border))]" />;\n}\n`,
  "viewer/FixtureViewerStyle.tsx": `export function FixtureViewerStyle() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "viewer/fixture-viewer-fetch.ts": `export const linked = fetch("/x");\n`,
  "routes/StyleRoute.tsx": `export function StyleRoute() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "components/StyleShared.tsx": `export function StyleShared() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "lib/StyleLib.tsx": `export function StyleLib() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "queries/StyleQuery.tsx": `export function StyleQuery() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "viewer-main.tsx": "",
  "modules/fixture-a/containers/StoreObject.tsx": `declare function useAppStore<T>(store: object, select: (state: { a: number }) => T): T;\n\nexport const picked = useAppStore({}, (state) => ({ a: state.a }));\n`,
  "modules/fixture-a/containers/StoreArray.tsx": `declare function useAppStore<T>(store: object, select: (state: { a: number }) => T): T;\n\nexport const picked = useAppStore({}, (state) => [state.a]);\n`,
  "modules/fixture-a/containers/StoreField.tsx": `declare function useAppStore<T>(store: object, select: (state: { a: number }) => T): T;\n\nexport const picked = useAppStore({}, (state) => state.a);\n`,
  "FixtureRootStyle.tsx": `export function FixtureRootStyle() {\n  return <div style={{ width: 1 }} />;\n}\n`,
  "modules/fixture-a/components/InlineStyle.tsx": `export function InlineStyle() {\n  return <div style={{}} />;\n}\n`,
  "routes/HexRoute.tsx": `export const colour = "#ff0000";\n`,
  "components/ui/hex-ui.tsx": `export const colour = "#fff";\n`,
  "components/HexShared.tsx": `export function HexShared() {\n  return <p>#abcdef</p>;\n}\n`,
  "modules/fixture-a/domain/hex-template.ts": `export const colour = (alpha: string) => \`#ffffff\${alpha}\`;\n`,
  "modules/fixture-a/components/RadixImport.tsx": `import * as t0 from "@radix-ui/react-dialog";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/components/QueryComponent.tsx": `import { useQuery } from "@tanstack/react-query";\n\nexport const linked = useQuery;\n`,
  "modules/fixture-a/components/RouterComponent.tsx": `import { Link } from "@tanstack/react-router";\n\nexport const linked = Link;\n`,
  "routes/QueryValueRoute.tsx": `import { useQuery } from "@tanstack/react-query";\n\nexport const linked = useQuery;\n`,
  "modules/fixture-a/components/DashCopy.tsx": `export const copy = "one \u2014 two";\n`,
  "modules/fixture-a/components/FetchComponent.tsx": `export const linked = fetch("/x");\n`,
  "modules/fixture-a/hooks/use-event-source.ts": `export const linked = new EventSource("/y");\n`,
  "modules/fixture-a/containers/HttpContainer.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/http-barrel.ts": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/views/HttpView.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/components/HttpComponent.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/hooks/use-http.ts": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/domain/http-domain.ts": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "components/HttpShared.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "components/ui/http-ui.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "routes/HttpRoute.tsx": `import * as t0 from "@/lib/http";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/components/DoubleHyphen.tsx": `export const copy = "one \\u002d\\u002d two";\n`,
  "viewer/FixtureViewerDash.tsx": `export const copy = "one \\u002d\\u002d two";\n`,
  "modules/fixture-a/components/HttpSuffixComponent.tsx": `import * as t0 from "../../../lib/http.js";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/queries/http-suffix-query.ts": `import * as t0 from "@/lib/http.js";\n\nexport const linked = t0;\n`,
  "routes/StrayRoute.tsx": `import * as t0 from "@/modules/fixture-a/shared-tiers";\n\nexport const linked = t0;\n`,
  "routes/EntryRoute.tsx": `import * as t0 from "@/main";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/container-barrel.ts": `import * as t0 from "./containers/AContainer";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/containers/ViewImport.tsx": `import * as t0 from "../views/AView";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/queries/component-import.ts": `import * as t0 from "../components/AThing";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/views/TanstackQueryView.tsx": `import { useQuery } from "@tanstack/react-query";\n\nexport const linked = useQuery;\n`,
  "modules/fixture-a/hooks/use-tanstack-query.ts": `import { useQuery } from "@tanstack/react-query";\n\nexport const linked = useQuery;\n`,
  "modules/fixture-a/hooks/use-tanstack-router.ts": `import { Link } from "@tanstack/react-router";\n\nexport const linked = Link;\n`,
  "modules/fixture-a/queries/router-query.ts": `import { Link } from "@tanstack/react-router";\n\nexport const linked = Link;\n`,
  "routes/__root.tsx": "",
  "routes/fixture-route.{-$id}.lazy.tsx": `export const linked = 1;\n`,
  "routes/fixture-route.{-$id}.tsx": `export const linked = 1;\n`,
  "../server/services/layer-fixture-red.ts": `import * as t0 from "../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "../server/services/layer-fixture-green.ts": `import * as t0 from "./domain/account-order.js";\n\nexport const linked = t0;\n`,
  "../server/routes/layer-fixture-subprocess.ts": `import * as t0 from "../shared/exec/index.js";\n\nexport const linked = t0;\n`,
  "../server/routes/layer-fixture-shared-http.ts": `import * as t0 from "../shared/http/index.js";\n\nexport const linked = t0;\n`,
  "../server/shared/exec/layer-fixture-store.ts": `import * as t0 from "../../store/board-repository.js";\n\nexport const linked = t0;\n`,
  "../server/shared/config/layer-fixture-feature.ts": `import * as t0 from "../../services/orchestration/boards.js";\n\nexport const linked = t0;\n`,
  "../server/shared/config/layer-fixture-module.ts": `import * as t0 from "../../modules/push/index.js";\n\nexport const linked = t0;\n`,
  "../server/shared/config/layer-fixture-data-dir.ts": `import * as t0 from "../../store/data-dir.js";\n\nexport const linked = t0;\n`,
  "../server/modules/vault/layer-fixture-web.service.ts": `import * as t0 from "../../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "../server/modules/vault/layer-fixture-exec.controller.ts": `import * as t0 from "../../shared/exec/index.js";\n\nexport const linked = t0;\n`,
  "../server/modules/vault/layer-fixture-routes.controller.ts": `import * as t0 from "../../routes/session-input.route.js";\n\nexport const linked = t0;\n`,
  "../server/modules/vault/layer-fixture-green.service.ts": `import * as t0 from "../push/index.js";\n\nexport const linked = t0;\n`,
  "../server/modules/vault/layer-fixture-out.service.ts": `import * as t0 from "../push/push.service.js";\n\nexport const linked = t0;\n`,
  "../server/routes/layer-fixture-providers.ts": `import * as t0 from "../modules/providers/index.js";\n\nexport const linked = t0;\n`,
  "../server/services/orchestration/layer-fixture-into-module.ts": `import * as t0 from "../../modules/vault/vault.service.js";\n\nexport const linked = t0;\n`,
  "lib/server-shared-import.ts": `import * as t0 from "../../server/shared/config/index.js";\n\nexport const linked = t0;\n`,
  "lib/server-module-import.ts": `import * as t0 from "../../server/modules/vault/index.js";\n\nexport const linked = t0;\n`,
  "../server/modules/ask/layer-fixture-web.service.ts": `import * as t0 from "../../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "lib/server-ask-service-import.ts": `import * as t0 from "../../server/modules/ask/ask.service.js";\n\nexport const linked = t0;\n`,
  "../server/modules/meetings/layer-fixture-web.service.ts": `import * as t0 from "../../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "lib/server-meetings-service-import.ts": `import * as t0 from "../../server/modules/meetings/granola-round.service.js";\n\nexport const linked = t0;\n`,
  "../server/modules/archive/layer-fixture-web.service.ts": `import * as t0 from "../../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "lib/server-archive-service-import.ts": `import * as t0 from "../../server/modules/archive/unwind.service.js";\n\nexport const linked = t0;\n`,
  "../server/modules/playbooks/layer-fixture-web.service.ts": `import * as t0 from "../../../web/lib/utils.js";\n\nexport const linked = t0;\n`,
  "lib/server-playbooks-service-import.ts": `import * as t0 from "../../server/modules/playbooks/playbooks.service.js";\n\nexport const linked = t0;\n`,
  "modules/fixture-a/components/ShadowClass.tsx": `export function ShadowClass() {\n  return <div className="hover:shadow-[0_6px_16px_black]" />;\n}\n`,
  "modules/fixture-a/components/ExtraboldClass.tsx": `export function ExtraboldClass() {\n  return <div className="font-extrabold" />;\n}\n`,
  "modules/fixture-a/domain/weight-template.ts": `export const weight = (size: string) => \`text-\${size} font-[800]\`;\n`,
  "modules/fixture-a/components/TokenShadow.tsx": `export function TokenShadow() {\n  return <div className="reading-surface shadow-lg shadow-(--shadow-float) font-semibold" />;\n}\n`,
  "components/ui/shadow-ui.tsx": `export function ShadowUi() {\n  return <div className="shadow-[inset_0_0_0_1px_var(--accent)] font-extrabold" />;\n}\n`,
  "components/ui/retired-ui.tsx": `export const retired = [{ boxShadow: "0 0 0 2px var(--accent)" }, { boxShadow: "0 6px 16px rgba(0,0,0,0.45)" }, { fontWeight: 800 }];\n`,
  "modules/board/components/FixtureReadingSurface.tsx": `export function FixtureReadingSurface() {\n  return <div className="reading-surface flex" />;\n}\n`,
  "modules/board/components/FixtureLineBodyClass.tsx": `export function FixtureLineBodyClass() {\n  return <div className="[--line-body:1.6] flex" />;\n}\n`,
  "modules/board/domain/fixture-line-body-key.ts": `export const rhythm = { "--line-body": "1.6" };\n`,
  "modules/board/components/FixtureLineBodyRead.tsx": `export function FixtureLineBodyRead() {\n  return <div className="leading-(--line-body) shadow-md" />;\n}\n`,
  "modules/fixture-a/domain/react-domain.ts": `import { useState } from "react";\n\nexport const linked = useState;\n`,
  "modules/fixture-a/domain/global-domain.ts": `export const width = window.innerWidth;\nexport const stored = localStorage.length;\n`,
  "modules/fixture-a/domain/type-domain.ts": `export type Width = Window["innerWidth"];\n`,
  "modules/fixture-a/containers/HostClassContainer.tsx": `export function HostClassContainer() {\n  return <section className="flex" />;\n}\n`,
  "modules/fixture-a/containers/BareContainer.tsx": `declare function Card(props: { className: string }): null;\n\nexport function BareContainer() {\n  return (\n    <div>\n      <Card className="flex" />\n    </div>\n  );\n}\n`,
  "modules/fixture-a/components/RingClass.tsx": `export function RingClass() {\n  return <button className="focus-visible:ring-2" />;\n}\n`,
  "modules/fixture-a/components/OutlineRing.tsx": `export function OutlineRing() {\n  return <button className="focus-visible:outline-ring string-x" />;\n}\n`,
  "components/ui/ring-ui.tsx": `export function RingUi() {\n  return <button className="ring-2" />;\n}\n`,
  "../server/routes/fixture-status.route.ts": `declare const res: { status(code: number): void };\n\nres.status(500);\n`,
  "../server/routes/fixture-ok.route.ts": `declare const res: { status(code: number): void };\n\nres.status(201);\n`,
  "../server/modules/fixture/fixture.controller.ts": `declare const res: { sendStatus(code: number): void };\n\nres.sendStatus(403);\n`,
  "../server/services/fixture-repository.ts": `declare function setBoardRepository(repo: object): void;\n\nsetBoardRepository({});\n`,
  "../server/services/fixture-repository.test.ts": `declare function setBoardRepository(repo: object): void;\n\nsetBoardRepository({});\n`,
  "../server/services/fixture-column.ts": `declare const store: { flipBack(id: string): void; applyMarker(id: string): void; markCardPaused(id: string): void };\n\nstore.flipBack("a");\nstore.applyMarker("a");\nstore.markCardPaused("a");\n`,
  "../server/services/fixture-column.test.ts": `declare const store: { flipBack(id: string): void; applyMarker(id: string): void; markCardPaused(id: string): void };\n\nstore.flipBack("a");\nstore.applyMarker("a");\nstore.markCardPaused("a");\n`,
  "../server/modules/card-status/fixture-column.service.ts": `declare const store: { flipBack(id: string): void; applyMarker(id: string): void; markCardPaused(id: string): void };\n\nstore.flipBack("a");\nstore.applyMarker("a");\nstore.markCardPaused("a");\n`,
  "../server/modules/card-status/data/fixture-column.repository.ts": `declare const store: { flipBack(id: string): void; applyMarker(id: string): void; markCardPaused(id: string): void };\n\nstore.flipBack("a");\nstore.applyMarker("a");\nstore.markCardPaused("a");\n`,
};

const plannedFiles = new Set([
  "lib/http.ts",
  "routes/__root.tsx",
  "viewer-main.tsx",
]);
const createdFiles: string[] = [];
const createdDirs: string[] = [];

/**
 * Lists the directories that must be made for a path, outermost first.
 */
function missingDirs(dir: string): string[] {
  const missing: string[] = [];
  for (
    let current = dir;
    !fs.existsSync(current);
    current = path.dirname(current)
  )
    missing.unshift(current);
  return missing;
}

/**
 * Writes the fixtures, lints them with the repo config and removes what it wrote before any assertion runs.
 *
 * @remarks The boundaries resolver needs the imported files on disk, so virtual paths cannot work. A planned real file that already exists is used as it is and never written or deleted.
 */
async function lintFixtures(): Promise<{
  eslint: Map<string, ESLint.LintResult>;
  oxlint: ReturnType<typeof lintWithOxlint>;
  depcruise: string[];
}> {
  const pending = Object.entries(fixtures).filter(([rel]) => {
    const exists = fs.existsSync(path.join(web, rel));
    if (exists && !plannedFiles.has(rel))
      throw new Error(`fixture path already exists: src/web/${rel}`);
    return !exists;
  });
  try {
    for (const [rel, source] of pending) {
      const file = path.join(web, rel);
      for (const dir of missingDirs(path.dirname(file))) {
        fs.mkdirSync(dir);
        createdDirs.push(dir);
      }
      fs.writeFileSync(file, source, { flag: "wx" });
      createdFiles.push(file);
    }
    const files = Object.keys(fixtures).map((rel) => path.join(web, rel));
    const results = await new ESLint({ cwd: root }).lintFiles(files);
    return {
      eslint: new Map(
        results.map((result) => [path.relative(web, result.filePath), result]),
      ),
      oxlint: lintWithOxlint(files.map((file) => path.relative(root, file))),
      depcruise: depcruiseRules(Object.keys(DEPCRUISE_FIXTURES)),
    };
  } finally {
    for (const file of createdFiles) fs.rmSync(file, { force: true });
    for (const dir of [...createdDirs].reverse())
      if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  }
}

const DEPCRUISE_FIXTURES: Record<string, string[]> = {
  "src/server/shared/config/layer-fixture-module.ts": ["shared-no-module"],
  "src/server/modules/vault/layer-fixture-out.service.ts": [
    "module-entry-only",
  ],
  "src/server/services/orchestration/layer-fixture-into-module.ts": [
    "legacy-through-module-entry",
  ],
  "src/server/routes/layer-fixture-providers.ts": [
    "providers-not-from-web-or-routes",
  ],
  "src/server/modules/vault/layer-fixture-green.service.ts": [],
};

/**
 * Lists the dependency-cruiser rule names that each of the files breaks.
 *
 * @remarks Only these files are cruised as roots, so the run stays short.
 */
function depcruiseRules(files: string[]): Map<string, string[]> {
  const run = spawnSync(
    path.join(root, "node_modules/.bin/depcruise"),
    ["--config", ".dependency-cruiser.cjs", "--output-type", "json", ...files],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(`depcruise exited ${run.status}: ${run.stderr}`);
  }
  const parsed = JSON.parse(run.stdout) as {
    summary: { violations: { from: string; rule: { name: string } }[] };
  };
  const rules = new Map(files.map((file): [string, string[]] => [file, []]));
  for (const violation of parsed.summary.violations) {
    rules.get(violation.from)?.push(violation.rule.name);
  }
  return rules;
}

const {
  eslint: results,
  oxlint: oxResults,
  depcruise: depcruiseResults,
} = await lintFixtures();

for (const [file, expected] of Object.entries(DEPCRUISE_FIXTURES)) {
  const verdict =
    expected.length === 0 ? "passes" : `fails ${expected.join(", ")}`;
  void test(`${file} ${verdict} in depcruise`, () => {
    assert.deepEqual(depcruiseResults.get(file), expected);
  });
}

void test("every fixture parses and reports no rule-less message", () => {
  for (const [rel, result] of results) {
    assert.equal(result.fatalErrorCount, 0, rel);
    assert.deepEqual(
      result.messages.filter((message) => message.ruleId === null),
      [],
      rel,
    );
  }
  for (const [file, findings] of oxResults) {
    assert.deepEqual(
      findings.filter((finding) => finding.ruleId === "parse-error"),
      [],
      file,
    );
  }
});

/**
 * Lists the boundaries messages reported for one fixture.
 */
function boundaryMessages(rel: string): string[] {
  const result = results.get(rel);
  assert.ok(result, `no lint result for ${rel}`);
  return result.messages
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

for (const rel of [
  "modules/fixture-a/index.ts",
  "modules/fixture-a/views/AView.tsx",
  "modules/fixture-a/containers/AContainer.tsx",
  "modules/fixture-a/components/AThing.tsx",
  "modules/fixture-a/hooks/use-a.ts",
  "modules/fixture-a/domain/a-derived.ts",
  "modules/fixture-a/queries/a-queries.ts",
  "routes/BarrelRoute.tsx",
  "components/ui/fixture-green.tsx",
  "modules/fixture-a/shared-tiers.ts",
  "modules/fixture-a/views/SharedTiers.tsx",
  "modules/fixture-a/containers/SharedTiers.tsx",
  "modules/fixture-a/components/SharedTiers.tsx",
  "modules/fixture-a/hooks/use-shared-tiers.ts",
  "modules/fixture-a/queries/shared-tiers.ts",
  "modules/fixture-a/domain/shared-tiers.ts",
  "components/shared-tiers.ts",
  "queries/shared-tiers.ts",
  "../server/services/layer-fixture-green.ts",
  "../server/routes/layer-fixture-shared-http.ts",
  "../server/shared/config/layer-fixture-data-dir.ts",
  "../server/modules/vault/layer-fixture-green.service.ts",
]) {
  void test(`${rel} passes ${RULE}`, () => {
    assert.deepEqual(boundaryMessages(rel), []);
  });
}

const doc = "(docs/standards/frontend-architecture.md, Import matrix).";
const entry = `A module file does not import a web root entry file or the viewer ${doc}`;
const sharedComponentRow = `A shared component imports only components/ui, src/web/lib/utils.ts, other shared components and src/shared/ ${doc}`;
const sharedQueryRow = `A shared query imports only src/web/lib/http.ts, other shared queries and src/shared/ ${doc}`;
const sibling =
  "A module does not import a sibling module. Compose modules in src/web/routes/ or a shared layout component (docs/standards/frontend-architecture.md, Import matrix).";

const barrelTiers = `A module barrel imports only these shared tiers: src/shared/ ${doc}`;
const viewTiers = `A module view file imports only these shared tiers: components/ui, shared components, src/web/lib/utils.ts, src/shared/ ${doc}`;
const containerTiers = `A module container file imports only these shared tiers: components/ui, shared components, src/web/queries/, src/web/lib/utils.ts, src/shared/ ${doc}`;
const componentTiers = `A module component file imports only these shared tiers: components/ui, shared components, src/web/lib/utils.ts, src/shared/ ${doc}`;
const hookTiers = `A module hook file imports only these shared tiers: components/ui/hooks/, src/web/lib/utils.ts, src/shared/ ${doc}`;
const queryTiers = `A module query file imports only these shared tiers: src/web/queries/, src/web/lib/http.ts, src/web/lib/utils.ts, src/shared/ ${doc}`;
const domainTiers = `A module domain file imports only these shared tiers: src/web/lib/utils.ts, src/shared/ ${doc}`;
const routeImport = `A module file does not import a route file ${doc}`;

const transportDash = String.fromCharCode(0x2014);

const red: Record<string, string> = {
  "../server/services/layer-fixture-red.ts":
    "Backend must not import frontend code.",
  "../server/modules/vault/layer-fixture-web.service.ts":
    "Backend must not import frontend code.",
  "../server/modules/vault/layer-fixture-exec.controller.ts":
    "A controller must not import exec, git or tmux. Call a service (.claude/rules/backend-controller.md).",
  "../server/modules/vault/layer-fixture-routes.controller.ts":
    "A module must not import src/server/routes. Move the code into the module or into src/server/shared (.claude/rules/backend-modules.md).",
  "../server/routes/layer-fixture-subprocess.ts": `Routes must not import the subprocess adapters (exec/git/tmux) directly ${transportDash} backend-design.md transport rule.`,
  "../server/shared/exec/layer-fixture-store.ts": `The subprocess adapters (exec/git/tmux) may only import themselves and shared ${transportDash} backend-design.md transport rule.`,
  "../server/shared/config/layer-fixture-feature.ts":
    "A src/server/shared file imports only src/server/shared and src/shared. Move a function that needs a feature or the store to its feature (.claude/rules/backend-shared.md).",
  "lib/server-shared-import.ts": "Frontend must not import backend code.",
  "lib/server-module-import.ts": "Frontend must not import backend code.",
  "../server/modules/ask/layer-fixture-web.service.ts":
    "Backend must not import frontend code.",
  "lib/server-ask-service-import.ts": "Frontend must not import backend code.",
  "../server/modules/meetings/layer-fixture-web.service.ts":
    "Backend must not import frontend code.",
  "lib/server-meetings-service-import.ts":
    "Frontend must not import backend code.",
  "../server/modules/archive/layer-fixture-web.service.ts":
    "Backend must not import frontend code.",
  "lib/server-archive-service-import.ts":
    "Frontend must not import backend code.",
  "../server/modules/playbooks/layer-fixture-web.service.ts":
    "Backend must not import frontend code.",
  "lib/server-playbooks-service-import.ts":
    "Frontend must not import backend code.",
  "routes/StrayRoute.tsx":
    "A route imports a module only through its index.ts barrel (docs/standards/frontend-architecture.md, Import matrix).",
  "modules/fixture-a/container-barrel.ts": `A module barrel imports only these layers of its own module: view, query ${doc}`,
  "modules/fixture-a/containers/ViewImport.tsx": `A module container file imports only these layers of its own module: container, component, hook, query, domain ${doc}`,
  "modules/fixture-a/queries/component-import.ts": `A module query file imports only these layers of its own module: query, domain ${doc}`,
  "modules/fixture-a/containers/RouteImport.tsx": routeImport,
  "modules/fixture-a/route-import.ts": routeImport,
  "modules/fixture-a/ui-import.ts": barrelTiers,
  "modules/fixture-a/shared-component-import.ts": barrelTiers,
  "modules/fixture-a/shared-query-import.ts": barrelTiers,
  "modules/fixture-a/lib-import.ts": barrelTiers,
  "modules/fixture-a/views/SharedQueryImport.tsx": viewTiers,
  "modules/fixture-a/views/LibImport.tsx": viewTiers,
  "modules/fixture-a/containers/LibImport.tsx": containerTiers,
  "modules/fixture-a/components/SharedQueryImport.tsx": componentTiers,
  "modules/fixture-a/components/LibImport.tsx": componentTiers,
  "modules/fixture-a/hooks/use-ui-import.ts": hookTiers,
  "modules/fixture-a/hooks/use-shared-component-import.ts": hookTiers,
  "modules/fixture-a/hooks/use-shared-query-import.ts": hookTiers,
  "modules/fixture-a/hooks/use-lib-import.ts": hookTiers,
  "modules/fixture-a/queries/ui-import.ts": queryTiers,
  "modules/fixture-a/queries/shared-component-import.ts": queryTiers,
  "modules/fixture-a/queries/lib-import.ts": queryTiers,
  "modules/fixture-a/domain/ui-import.ts": domainTiers,
  "modules/fixture-a/domain/shared-component-import.ts": domainTiers,
  "modules/fixture-a/domain/shared-query-import.ts": domainTiers,
  "modules/fixture-a/domain/lib-import.ts": domainTiers,
  "modules/fixture-a/domain/container-import.ts": `A module domain file imports only these layers of its own module: domain ${doc}`,
  "modules/fixture-a/views/QueryImport.tsx": `A module view file imports only these layers of its own module: view, container, component ${doc}`,
  "modules/fixture-a/components/ContainerImport.tsx": `A module component file imports only these layers of its own module: component, hook, domain ${doc}`,
  "modules/fixture-a/hooks/use-component-import.ts": `A module hook file imports only these layers of its own module: hook, domain ${doc}`,
  "modules/fixture-a/hooks/use-entry-import.ts": entry,
  "modules/fixture-a/containers/ShellImport.tsx": entry,
  "modules/fixture-a/domain/viewer-import.ts": entry,
  "modules/fixture-a/components/SiblingImport.tsx": sibling,
  "routes/LayerRoute.tsx":
    "A route imports a module only through its index.ts barrel (docs/standards/frontend-architecture.md, Import matrix).",
  "modules/fixture-a/components/EntryImport.tsx": entry,
  "routes/EntryRoute.tsx":
    "A route imports only module barrels, src/web/queries/, src/web/lib/, components/ui and shared components (docs/standards/frontend-architecture.md, Import matrix).",
  "components/ui/fixture-red.tsx":
    "A components/ui file imports only components/ui and src/web/lib/ (docs/standards/frontend-architecture.md, Import matrix).",
  "components/ModuleImport.tsx": sharedComponentRow,
  "modules/fixture-a/sibling-import.ts": sibling,
  "modules/fixture-a/shell-import.ts": entry,
  "components/shared-query-import.ts": sharedComponentRow,
  "components/route-import.ts": sharedComponentRow,
  "components/lib-import.ts": sharedComponentRow,
  "components/shell-import.ts": sharedComponentRow,
  "queries/ui-import.ts": sharedQueryRow,
  "queries/shared-component-import.ts": sharedQueryRow,
  "queries/utils-import.ts": sharedQueryRow,
  "queries/lib-import.ts": sharedQueryRow,
  "queries/barrel-import.ts": sharedQueryRow,
  "queries/layer-import.ts": sharedQueryRow,
  "queries/route-import.ts": sharedQueryRow,
  "queries/shell-import.ts": sharedQueryRow,
};

for (const [rel, message] of Object.entries(red)) {
  void test(`${rel} fails ${RULE}`, () => {
    assert.deepEqual(boundaryMessages(rel), [message]);
  });
}

const BAN_RULES = new Set([
  "no-restricted-imports",
  "syntax/restricted-syntax",
  "syntax/design-restricted-syntax",
  "syntax/status-restricted-syntax",
  "syntax/repository-restricted-syntax",
  "syntax/column-restricted-syntax",
  "no-restricted-globals",
]);
const syntaxRule = "syntax/restricted-syntax: ";
const styleSyntax = `${syntaxRule}Do not use the JSX style prop. Use Tailwind token classes (docs/standards/frontend-architecture.md, The only-shadcn rule).`;
const hexSyntax = `${syntaxRule}Do not write a hex colour. Add a token to src/web/styles/tokens.css and use its Tailwind token class (docs/standards/frontend-architecture.md, The only-shadcn rule).`;
const selectorSyntax = `${syntaxRule}Select one stored field or a primitive from useAppStore. A selector that builds an object or array returns a new value on every read and loops useSyncExternalStore (src/web/components/ui/hooks/use-app-store.ts).`;
const dashSyntax = `${syntaxRule}No em dashes, spaced en dashes, or double hyphens in copy. Use a comma, period, colon, or rephrase.`;
const fetchSyntax = `${syntaxRule}Only query files call fetch or create an EventSource (docs/standards/frontend-architecture.md, Import matrix).`;
const designRule = "syntax/design-restricted-syntax: ";
const shadowClassSyntax = `${designRule}Do not write an arbitrary shadow class. Use a shadow token class such as shadow-lg or shadow-(--shadow-float) (docs/ARCHITECTURE.md#design-system-invariants).`;
const weightClassSyntax = `${designRule}Do not write a weight 800 class. Use font-normal, font-medium or font-semibold (docs/ARCHITECTURE.md#design-system-invariants).`;
const readingSurfaceSyntax = `${designRule}Do not use the reading-surface class in the board module. Board cards keep the global --line-body (docs/ARCHITECTURE.md#design-system-invariants).`;
const lineBodySyntax = `${designRule}Do not redefine --line-body in the board module. Read var(--line-body) only (docs/ARCHITECTURE.md#design-system-invariants).`;
const focusShadowSyntax = `${syntaxRule}Do not draw keyboard focus with an accent box-shadow. Use the outline focus classes (docs/ARCHITECTURE.md#design-system-invariants).`;
const floatShadowSyntax = `${syntaxRule}Do not write the float shadow value. It lives once in src/web/styles/tokens.css as --shadow-float (docs/ARCHITECTURE.md#design-system-invariants).`;
const weightSyntax = `${syntaxRule}Do not write font weight 800. Use the Wordmark component or a --weight-* token (docs/ARCHITECTURE.md#design-system-invariants).`;
const layerDoc =
  "(docs/standards/frontend-architecture.md, Layer definitions).";
const domainReactMessage = `Keep domain files pure. Do not import React in a domain file. Put a React hook in hooks/ ${layerDoc}`;
const domainGlobalMessage = `Keep domain files pure. Do not use a browser global in a domain file. Read it in a hook or a query file and give the value to the domain function ${layerDoc}`;
const hostClassSyntax = `${syntaxRule}Do not render a host element with a className in a container. Move the layout into a component of the module ${layerDoc}`;
const ringSyntax = `${designRule}Do not use a ring class outside components/ui. Show focus with the outline focus classes. Show selection with the card identity variants (docs/standards/frontend-architecture.md, Focus versus selection).`;
const statusSyntax =
  "syntax/status-restricted-syntax: Do not send a 4xx or 5xx status in a route or a controller. Throw a typed error from shared/errors/errors.ts (docs/standards/backend-design.md).";
const repositorySyntax =
  "syntax/repository-restricted-syntax: Only src/server/bootstrap/index.ts calls setBoardRepository in source code. A test installs the fake board repository (docs/standards/backend-design.md).";
const columnSyntax =
  "syntax/column-restricted-syntax: Do not write the card column here. Report the fact to src/server/modules/card-status/index.ts. Only its data/ folder calls a column writer of the store (docs/ARCHITECTURE.md#column-transition-specification).";

/**
 * Formats the message no-restricted-globals reports for one global.
 */
function globalUse(name: string): string {
  return `no-restricted-globals: Unexpected use of '${name}'. ${domainGlobalMessage}`;
}
const radixMessage =
  "Import Radix only in components/ui. Compose the shadcn primitive (docs/standards/frontend-architecture.md, The only-shadcn rule).";
const httpMessage =
  "Only query files import src/web/lib/http.ts (docs/standards/frontend-architecture.md, Layer definitions).";
const queryMessage =
  "Import TanStack Query only in query files, containers and src/web/queries/, and in a route only as a type. Views, components, hooks and domain files never import it (docs/standards/frontend-architecture.md, Layer definitions).";
const routerMessage =
  "Import TanStack Router only in routes, views and containers. Components and domain files never import it (docs/standards/frontend-architecture.md, Layer definitions).";

/**
 * Formats the message no-restricted-imports reports for a pattern ban.
 */
function imported(source: string, message: string): string {
  return `no-restricted-imports: '${source}' import is restricted from being used by a pattern. ${message}`;
}

/**
 * Lists the style, hex, copy, fetch and import ban messages reported for one fixture.
 */
function banMessages(rel: string): string[] {
  return (oxResults.get(path.join("src/web", rel)) ?? [])
    .filter((finding) => BAN_RULES.has(finding.ruleId))
    .map((finding) => `${finding.ruleId}: ${finding.message}`);
}

for (const rel of [
  "components/ui/style-ok.tsx",
  "modules/fixture-a/components/dnd/DndStyle.tsx",
  "routes/TypeImportRoute.tsx",
  "modules/fixture-a/containers/QueryContainer.tsx",
  "modules/fixture-a/views/RouterView.tsx",
  "modules/fixture-a/queries/http-query.ts",
  "queries/shared-http.ts",
  "modules/fixture-a/queries/http-suffix-query.ts",
  "components/ui/radix-ok.tsx",
  "modules/fixture-a/components/ColorMix.tsx",
  "viewer/FixtureViewerStyle.tsx",
  "viewer-main.tsx",
  "viewer/fixture-viewer-fetch.ts",
  "modules/fixture-a/containers/StoreField.tsx",
  "modules/fixture-a/components/TokenShadow.tsx",
  "components/ui/shadow-ui.tsx",
  "modules/board/components/FixtureLineBodyRead.tsx",
  "modules/fixture-a/domain/type-domain.ts",
  "modules/fixture-a/containers/BareContainer.tsx",
  "modules/fixture-a/components/OutlineRing.tsx",
  "components/ui/ring-ui.tsx",
  "../server/routes/fixture-ok.route.ts",
  "../server/services/fixture-repository.test.ts",
  "../server/services/fixture-column.test.ts",
  "../server/modules/card-status/data/fixture-column.repository.ts",
]) {
  void test(`${rel} passes the new-tree bans`, () => {
    assert.deepEqual(banMessages(rel), []);
  });
}

const banned: Record<string, string[]> = {
  "modules/fixture-a/views/TanstackQueryView.tsx": [
    imported("@tanstack/react-query", queryMessage),
  ],
  "modules/fixture-a/hooks/use-tanstack-query.ts": [
    imported("@tanstack/react-query", queryMessage),
  ],
  "modules/fixture-a/hooks/use-tanstack-router.ts": [
    imported("@tanstack/react-router", routerMessage),
  ],
  "modules/fixture-a/queries/router-query.ts": [
    imported("@tanstack/react-router", routerMessage),
  ],
  "modules/fixture-a/components/InlineStyle.tsx": [styleSyntax],
  "FixtureRootStyle.tsx": [styleSyntax],
  "routes/StyleRoute.tsx": [styleSyntax],
  "components/StyleShared.tsx": [styleSyntax],
  "lib/StyleLib.tsx": [styleSyntax],
  "queries/StyleQuery.tsx": [styleSyntax],
  "modules/fixture-a/containers/StoreObject.tsx": [selectorSyntax],
  "modules/fixture-a/containers/StoreArray.tsx": [selectorSyntax],
  "routes/HexRoute.tsx": [hexSyntax],
  "components/ui/hex-ui.tsx": [hexSyntax],
  "components/HexShared.tsx": [hexSyntax],
  "modules/fixture-a/domain/hex-template.ts": [hexSyntax],
  "modules/fixture-a/components/RadixImport.tsx": [
    imported("@radix-ui/react-dialog", radixMessage),
  ],
  "modules/fixture-a/components/QueryComponent.tsx": [
    imported("@tanstack/react-query", queryMessage),
  ],
  "modules/fixture-a/components/RouterComponent.tsx": [
    imported("@tanstack/react-router", routerMessage),
  ],
  "routes/QueryValueRoute.tsx": [
    imported("@tanstack/react-query", queryMessage),
  ],
  "modules/fixture-a/components/DashCopy.tsx": [dashSyntax],
  "modules/fixture-a/components/DoubleHyphen.tsx": [dashSyntax],
  "viewer/FixtureViewerDash.tsx": [dashSyntax],
  "modules/fixture-a/components/FetchComponent.tsx": [fetchSyntax],
  "modules/fixture-a/hooks/use-event-source.ts": [fetchSyntax],
  "modules/fixture-a/containers/HttpContainer.tsx": [
    imported("@/lib/http", httpMessage),
  ],
  "modules/fixture-a/http-barrel.ts": [imported("@/lib/http", httpMessage)],
  "modules/fixture-a/views/HttpView.tsx": [imported("@/lib/http", httpMessage)],
  "modules/fixture-a/components/HttpComponent.tsx": [
    imported("@/lib/http", httpMessage),
  ],
  "modules/fixture-a/hooks/use-http.ts": [imported("@/lib/http", httpMessage)],
  "modules/fixture-a/domain/http-domain.ts": [
    imported("@/lib/http", httpMessage),
  ],
  "components/HttpShared.tsx": [imported("@/lib/http", httpMessage)],
  "components/ui/http-ui.tsx": [imported("@/lib/http", httpMessage)],
  "routes/HttpRoute.tsx": [imported("@/lib/http", httpMessage)],
  "modules/fixture-a/components/HttpSuffixComponent.tsx": [
    imported("../../../lib/http.js", httpMessage),
  ],
  "modules/fixture-a/components/ShadowClass.tsx": [shadowClassSyntax],
  "modules/fixture-a/components/ExtraboldClass.tsx": [weightClassSyntax],
  "modules/fixture-a/domain/weight-template.ts": [weightClassSyntax],
  "components/ui/retired-ui.tsx": [
    focusShadowSyntax,
    floatShadowSyntax,
    weightSyntax,
  ],
  "modules/board/components/FixtureReadingSurface.tsx": [readingSurfaceSyntax],
  "modules/board/components/FixtureLineBodyClass.tsx": [lineBodySyntax],
  "modules/board/domain/fixture-line-body-key.ts": [lineBodySyntax],
  "modules/fixture-a/domain/react-domain.ts": [
    imported("react", domainReactMessage),
  ],
  "modules/fixture-a/domain/global-domain.ts": [
    globalUse("window"),
    globalUse("localStorage"),
  ],
  "modules/fixture-a/containers/HostClassContainer.tsx": [hostClassSyntax],
  "modules/fixture-a/components/RingClass.tsx": [ringSyntax],
  "../server/routes/fixture-status.route.ts": [statusSyntax],
  "../server/modules/fixture/fixture.controller.ts": [statusSyntax],
  "../server/services/fixture-repository.ts": [repositorySyntax],
  "../server/services/fixture-column.ts": [
    columnSyntax,
    columnSyntax,
    columnSyntax,
  ],
  "../server/modules/card-status/fixture-column.service.ts": [
    columnSyntax,
    columnSyntax,
    columnSyntax,
  ],
};

for (const [rel, messages] of Object.entries(banned)) {
  void test(`${rel} fails the new-tree bans`, () => {
    assert.deepEqual(banMessages(rel), messages);
  });
}

for (const name of Object.keys(eslintReactFaults)) {
  void test(`only ESLint reports react-hooks/${name}`, () => {
    const file = `viewer/fixture-${name}.tsx`;
    const fault = results
      .get(file)
      ?.messages.find(({ ruleId }) => ruleId === `react-hooks/${name}`);
    assert.equal(fault?.severity, 2);
    assert.deepEqual(oxResults.get(`src/web/${file}`) ?? [], []);
  });
}

const reactWarnings = new Set([
  "exhaustive-deps",
  "incompatible-library",
  "set-state-in-effect",
  "unsupported-syntax",
]);

for (const name of Object.keys(oxlintReactFaults)) {
  void test(`oxlint reports react/${name}`, () => {
    const findings = oxResults.get(`src/web/viewer/fixture-${name}.tsx`);
    const fault = findings?.find(({ ruleId }) => ruleId === `react/${name}`);
    assert.equal(
      fault?.severity,
      reactWarnings.has(name) ? "warning" : "error",
      JSON.stringify(findings),
    );
  });
}

for (const file of [
  "src/server/fixture-line.ts",
  "src/shared/fixture-floating.ts",
  "src/web/viewer/FixtureComment.tsx",
  "src/web/viewer/fixture-body.ts",
]) {
  void test(`oxlint rejects the comment in ${file}`, () => {
    const findings = oxResults.get(file);
    assert.equal(
      findings?.find(({ ruleId }) => ruleId === "local/comments-jsdoc-only")
        ?.severity,
      "error",
    );
  });
}

for (const file of [
  "viewer/fixture-attached.ts",
  "components/ui/fixture-comment.tsx",
  "viewer/FixtureDirective.tsx",
  "viewer/FixtureEnable.tsx",
]) {
  void test(`oxlint accepts the comment in ${file}`, () => {
    assert.deepEqual(oxResults.get(`src/web/${file}`) ?? [], []);
  });
}

const NAME_RULE = "check-file/filename-naming-convention";

/**
 * Lists the file name rule messages reported for one fixture.
 */
function nameMessages(rel: string): string[] {
  const result = results.get(rel);
  assert.ok(result, `no lint result for ${rel}`);
  return result.messages
    .filter((message) => message.ruleId === NAME_RULE)
    .map((message) => message.message);
}

for (const rel of [
  "routes/__root.tsx",
  "routes/fixture-route.{-$id}.lazy.tsx",
  "routes/fixture-route.{-$id}.tsx",
]) {
  void test(`${rel} passes ${NAME_RULE}`, () => {
    assert.deepEqual(nameMessages(rel), []);
  });
}

void test(`routes/BarrelRoute.tsx fails ${NAME_RULE}`, () => {
  assert.equal(nameMessages("routes/BarrelRoute.tsx").length, 1);
});

void test("the fixture run leaves no files behind", () => {
  assert.ok(createdFiles.length > 0);
  for (const target of [...createdFiles, ...createdDirs])
    assert.equal(fs.existsSync(target), false, target);
});
