const KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*";
const MODULE = `modules/${KEBAB}`;
const TEST = "(?:\\.test)?\\.ts";
const ALLOWED = new RegExp(
  "^src/server/(?:" +
    [
      `${MODULE}/(?:(?:controllers|services|data|dto|types|utils)/)?index\\.ts`,
      `${MODULE}/${KEBAB}\\.(?:controller|service)${TEST}`,
      `${MODULE}/controllers/${KEBAB}\\.controller${TEST}`,
      `${MODULE}/services/${KEBAB}\\.service${TEST}`,
      `${MODULE}/data/${KEBAB}\\.(?:repository|schema)${TEST}`,
      `${MODULE}/dto/${KEBAB}\\.(?:request|response)\\.dto${TEST}`,
      `${MODULE}/(?:types|utils)/${KEBAB}${TEST}`,
      `shared/(?:${KEBAB}/)*${KEBAB}${TEST}`,
      `bootstrap/${KEBAB}${TEST}`,
      "test-support/.+\\.ts",
    ].join("|") +
    ")$",
);

/**
 * Tell whether a repository-relative server path has a place in the module layout.
 *
 * @remarks
 * The layout test and the PreToolUse hook share this one pattern, so an agent gets the same answer
 * when it writes the file and when the check runs.
 */
export function isServerLayoutPath(rel) {
  return ALLOWED.test(rel);
}
