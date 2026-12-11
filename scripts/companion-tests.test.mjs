import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { companionOf, findMissing } from "./companion-tests.mjs";

const script = fileURLToPath(new URL("./companion-tests.mjs", import.meta.url));

void test("a web domain file and a queries file need a test beside them", () => {
  const files = [
    "src/web/modules/today/domain/rank.ts",
    "src/web/modules/today/queries/today-queries.ts",
    "src/web/queries/board-queries.ts",
    "src/web/queries/board-queries.test.ts",
    "src/web/modules/today/queries/today-api.ts",
    "src/web/modules/today/domain/types.d.ts",
  ];
  const { missing } = findMissing({ files, added: [], exempt: [] });
  assert.deepEqual(missing, [
    "src/web/modules/today/domain/rank.ts",
    "src/web/modules/today/queries/today-queries.ts",
  ]);
});

void test("a server file needs a test only when the branch adds it", () => {
  const files = [
    "src/server/routes/old.route.ts",
    "src/server/routes/new.route.ts",
    "src/server/services/domain/rule.ts",
    "src/server/services/domain/rule.test.ts",
    "src/server/adapters/new-adapter.ts",
  ];
  const added = [
    "src/server/routes/new.route.ts",
    "src/server/services/domain/rule.ts",
    "src/server/adapters/new-adapter.ts",
  ];
  const { missing } = findMissing({ files, added, exempt: [] });
  assert.deepEqual(missing, ["src/server/routes/new.route.ts"]);
});

void test("a new module controller, service or utils file needs a test", () => {
  const added = [
    "src/server/modules/demo/demo.controller.ts",
    "src/server/modules/demo/controllers/admin.controller.ts",
    "src/server/modules/demo/demo.service.ts",
    "src/server/modules/demo/services/sync.service.ts",
    "src/server/modules/demo/utils/rank.ts",
    "src/server/modules/demo/utils/rank.test.ts",
    "src/server/modules/demo/utils/slug.ts",
    "src/server/modules/demo/utils/index.ts",
    "src/server/modules/demo/index.ts",
    "src/server/modules/demo/data/demo.repository.ts",
    "src/server/modules/demo/dto/demo.request.dto.ts",
    "src/server/modules/demo/types/demo.ts",
  ];
  const { missing } = findMissing({ files: added, added, exempt: [] });
  assert.deepEqual(missing, [
    "src/server/modules/demo/demo.controller.ts",
    "src/server/modules/demo/controllers/admin.controller.ts",
    "src/server/modules/demo/demo.service.ts",
    "src/server/modules/demo/services/sync.service.ts",
    "src/server/modules/demo/utils/slug.ts",
  ]);
});

void test("an exempt file passes and a stale exemption is reported", () => {
  const files = ["src/web/modules/board/domain/split-sizes.ts"];
  const exempt = [
    "src/web/modules/board/domain/split-sizes.ts",
    "src/web/modules/board/domain/gone.ts",
  ];
  const { missing, stale } = findMissing({ files, added: [], exempt });
  assert.deepEqual(missing, []);
  assert.deepEqual(stale, ["src/web/modules/board/domain/gone.ts"]);
});

void test("the companion of a file is its .test.ts sibling", () => {
  assert.equal(companionOf("src/a/b-c.ts"), "src/a/b-c.test.ts");
});

/**
 * Run the script in hook mode with one stdin payload.
 */
function runHook(input) {
  return spawnSync(process.execPath, [script, "hook"], {
    input,
    encoding: "utf8",
  });
}

void test("hook mode lets a command through that is not a commit", () => {
  const run = runHook(JSON.stringify({ tool_input: { command: "ls" } }));
  assert.equal(run.status, 0);
});

void test("hook mode fails open on bad input", () => {
  assert.equal(runHook("not json").status, 0);
});

void test("an unknown mode prints the usage and exits 2", () => {
  const run = spawnSync(process.execPath, [script, "nope"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage/);
});
