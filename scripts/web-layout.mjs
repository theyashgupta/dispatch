import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { exemptFiles } from "./gate-exemptions.mjs";

const KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*";
const TS = `${KEBAB}(?:\\.test)?\\.ts`;
const PASCAL = "[A-Z][A-Za-z0-9]*";
const PLAIN_PASCAL = `(?!${PASCAL}(?:View|Container)\\.tsx$)${PASCAL}\\.tsx`;
const MODULE = `modules/${KEBAB}`;
const SUB = `(?:${KEBAB}/)*`;
const ALLOWED = new RegExp(
  "^src/web/(?:" +
    [
      "(?:main|viewer-main|gallery-main)\\.tsx",
      "terminal-main\\.ts",
      "(?:index|viewer|terminal|gallery)\\.html",
      "favicon\\.svg",
      "routeTree\\.gen\\.ts",
      "tsconfig\\.json",
      "vite-env\\.d\\.ts",
      "routes/[^/]+\\.tsx",
      `${MODULE}/index\\.ts`,
      `${MODULE}/views/${PASCAL}View\\.tsx`,
      `${MODULE}/containers/(?:${PASCAL}Container\\.tsx|use-${TS})`,
      `${MODULE}/components/${SUB}(?:${PLAIN_PASCAL}|${TS})`,
      `${MODULE}/(?:hooks|domain|queries)/${TS}`,
      `components/ui/(?:hooks/)?(?:${KEBAB}\\.tsx|${TS})`,
      `components/${SUB}(?:${PLAIN_PASCAL}|${TS})`,
      `queries/${TS}`,
      `lib/(?:app-store|http|query-client|utils|md-links)(?:-${KEBAB})?(?:\\.test)?\\.ts`,
      `styles/(?:${KEBAB}\\.css|${TS})`,
      "viewer/.+",
      "public/.+",
    ].join("|") +
    ")$",
);
const RULE_DOC = "docs/standards/frontend-architecture.md";

/**
 * Tell whether a repository-relative web path has a place in the layer layout.
 *
 * @remarks
 * Only a view name ends in View and only a container name ends in Container, so the name check is part of the place check.
 */
export function isWebLayoutPath(rel) {
  return ALLOWED.test(rel);
}

/**
 * Split web paths into the files with no place and the exemptions that no longer match a break.
 *
 * @remarks
 * A stale exemption fails the gate, so the list only shrinks as legacy files are fixed.
 */
export function findLayoutBreaks(files, exempt) {
  const misplaced = files.filter(
    (rel) => rel.startsWith("src/web/") && !isWebLayoutPath(rel),
  );
  const broken = new Set(misplaced);
  return {
    breaks: misplaced.filter((rel) => !exempt.includes(rel)),
    stale: exempt.filter((rel) => !broken.has(rel)),
  };
}

/**
 * Check the tracked and the untracked web files and return the exit code.
 */
function main() {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "src/web"],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean);
  const { breaks, stale } = findLayoutBreaks(files, exemptFiles("web-layout"));
  for (const rel of breaks) {
    console.error(
      `web-layout: ${rel} has no place in the layout. Put it in a route, a layer folder of src/web/modules/<feature>/ or a shared tier, with the name of its layer (${RULE_DOC}, Layer definitions and Naming).`,
    );
  }
  for (const rel of stale) {
    console.error(
      `web-layout: the exemption for ${rel} matches no break. Remove it from scripts/gate-exemptions.mjs.`,
    );
  }
  return breaks.length + stale.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
