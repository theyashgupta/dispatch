import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

const LEGACY_LIST = "scripts/server-layout-legacy.txt";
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
 * Read the frozen list of server files that predate the module layout.
 *
 * @remarks
 * The list only shrinks: a module move deletes its lines, and the test fails on a line whose file is
 * gone, so a stale line cannot hide a new file at the same path later.
 */
function legacyFiles() {
  return readFileSync(LEGACY_LIST, "utf8")
    .split("\n")
    .filter((line) => line.length > 0);
}

test("each server file sits in a module folder with an allowed name, or is on the legacy list", () => {
  const legacy = new Set(legacyFiles());
  const offenders = globSync("src/server/**/*.ts")
    .sort()
    .filter((file) => !ALLOWED.test(file) && !legacy.has(file));
  assert.deepEqual(
    offenders,
    [],
    `Put each new server file in src/server/modules/<module>/ as <name>.(routes|controller|service|repository|model).ts, dto/<name>.dto.ts, utils/<name>.ts or index.ts (docs/standards/backend-modules.md).`,
  );
});

test("each file on the legacy list still exists", () => {
  const present = new Set(globSync("src/server/**/*.ts"));
  const stale = legacyFiles().filter((file) => !present.has(file));
  assert.deepEqual(stale, [], `Delete these lines from ${LEGACY_LIST}.`);
});

test("the layout pattern accepts the module names and refuses the others", () => {
  for (const ok of [
    "src/server/modules/push/index.ts",
    "src/server/modules/push/push.routes.ts",
    "src/server/modules/push/pushover.service.test.ts",
    "src/server/modules/push/dto/push.dto.ts",
    "src/server/modules/push/utils/vapid-keys.ts",
    "src/server/shared/http/parse-input.ts",
  ]) {
    assert.ok(ALLOWED.test(ok), ok);
  }
  for (const bad of [
    "src/server/routes/new.route.ts",
    "src/server/modules/push/push-helpers.ts",
    "src/server/modules/push/push.handler.ts",
    "src/server/modules/push/dto/push.schema.ts",
    "src/server/modules/push/deep/push.service.ts",
    "src/server/modules/Push/push.service.ts",
  ]) {
    assert.ok(!ALLOWED.test(bad), bad);
  }
});
