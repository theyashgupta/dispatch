const KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*";
const ALLOWED = new RegExp(
  "^src/server/(?:" +
    [
      `modules/${KEBAB}/index\\.ts`,
      `modules/${KEBAB}/${KEBAB}\\.(?:routes|controller|service|repository|model)(?:\\.test)?\\.ts`,
      `modules/${KEBAB}/dto/${KEBAB}\\.dto(?:\\.test)?\\.ts`,
      `modules/${KEBAB}/utils/${KEBAB}(?:\\.test)?\\.ts`,
      `shared/(?:${KEBAB}/)*${KEBAB}(?:\\.test)?\\.ts`,
      `bootstrap/${KEBAB}(?:\\.test)?\\.ts`,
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
