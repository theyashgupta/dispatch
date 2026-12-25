import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { run } from "../shared/exec/index.js";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "data-dir-test-"));
const throwaway = (pid: number): string =>
  path.join(os.tmpdir(), `dispatch-unisolated-${pid}`);

function labelFor(dir: string): string {
  return `dsp-${createHash("sha256").update(dir).digest("hex").slice(0, 12)}`;
}

/**
 * Import one module in a fresh child process with a fake HOME and answer the named export and the child pid.
 *
 * @remarks Both values are fixed at import time, so only a new process shows them. A blank
 * variable counts as unset for the rule under test.
 */
async function exportInChild<T>(
  file: string,
  name: string,
  overrides: Record<string, string>,
): Promise<{ value: T; pid: number }> {
  const url = pathToFileURL(path.join(repoRoot, file)).href;
  const code = `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify({ value: m[${JSON.stringify(name)}], pid: process.pid }));`;
  const result = await run(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    {
      env: {
        HOME: fakeHome,
        NODE_TEST_CONTEXT: "",
        DISPATCH_DIR: "",
        ...overrides,
      },
      cwd: repoRoot,
    },
  );
  return JSON.parse(result.stdout) as { value: T; pid: number };
}

const dataDir = (overrides: Record<string, string>) =>
  exportInChild<string>(
    "src/server/store/data-dir.ts",
    "DISPATCH_DATA_DIR",
    overrides,
  );

const serverArgs = (overrides: Record<string, string>) =>
  exportInChild<string[]>(
    "src/server/shared/tmux/tmux.ts",
    "TMUX_SERVER_ARGS",
    overrides,
  );

void test("a test-runner process with no DISPATCH_DIR gets a throwaway data folder", async () => {
  const { value, pid } = await dataDir({ NODE_TEST_CONTEXT: "child-v8" });
  assert.equal(value, throwaway(pid));
  assert.notEqual(value, path.join(fakeHome, ".dispatch"));
});

void test("a test-runner process with a blank DISPATCH_DIR gets a throwaway data folder", async () => {
  const { value, pid } = await dataDir({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: "   ",
  });
  assert.equal(value, throwaway(pid));
});

void test("a test ignores DISPATCH_DIR resolving to the live default", async () => {
  const { value, pid } = await dataDir({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: path.join(os.userInfo().homedir, ".dispatch") + "/.",
  });
  assert.equal(value, throwaway(pid));
});

void test("a test can select the default folder under a fake HOME", async () => {
  const override = path.join(fakeHome, ".dispatch");
  const { value } = await dataDir({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: override,
  });
  assert.equal(value, override);
});

void test("a test-runner process honours an explicit DISPATCH_DIR", async () => {
  const override = path.join(fakeHome, "explicit", "..", "chosen");
  const { value } = await dataDir({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: override,
  });
  assert.equal(value, path.resolve(override));
});

void test("a test-runner process deletes its throwaway data folder at exit", async () => {
  const url = pathToFileURL(
    path.join(repoRoot, "src/server/store/data-dir.ts"),
  ).href;
  const code = `import fs from "node:fs"; const m = await import(${JSON.stringify(url)}); fs.mkdirSync(m.DISPATCH_DATA_DIR, { recursive: true }); fs.writeFileSync(m.DISPATCH_DATA_DIR + "/board.db", ""); console.log(m.DISPATCH_DATA_DIR);`;
  const result = await run(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    {
      env: { HOME: fakeHome, NODE_TEST_CONTEXT: "child-v8", DISPATCH_DIR: "" },
      cwd: repoRoot,
    },
  );
  const dir = result.stdout.trim();
  assert.ok(dir.includes("dispatch-unisolated-"));
  assert.equal(fs.existsSync(dir), false);
});

void test("a process outside the test runner with no DISPATCH_DIR uses the home data folder", async () => {
  assert.equal((await dataDir({})).value, path.join(fakeHome, ".dispatch"));
});

void test("a test-runner process with no DISPATCH_DIR gets a private tmux server", async () => {
  const { value, pid } = await serverArgs({ NODE_TEST_CONTEXT: "child-v8" });
  assert.deepEqual(value, ["-L", labelFor(throwaway(pid))]);
});

void test("a test targeting the live default gets the throwaway tmux label", async () => {
  const { value, pid } = await serverArgs({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: path.join(os.userInfo().homedir, ".dispatch"),
  });
  assert.deepEqual(value, ["-L", labelFor(throwaway(pid))]);
});

void test("a test targeting a fake home default gets a private tmux label", async () => {
  const override = path.join(fakeHome, ".dispatch");
  const { value } = await serverArgs({
    NODE_TEST_CONTEXT: "child-v8",
    DISPATCH_DIR: override,
  });
  assert.deepEqual(value, ["-L", labelFor(override)]);
});

void test("a process outside the test runner with no DISPATCH_DIR uses the default tmux server", async () => {
  assert.deepEqual((await serverArgs({})).value, []);
});

void test("a DISPATCH_DIR override labels the tmux server from the resolved path", async () => {
  const override = path.join(fakeHome, "other", "..", "instance");
  const { value } = await serverArgs({ DISPATCH_DIR: override });
  assert.deepEqual(value, ["-L", labelFor(path.resolve(override))]);
});

void test("this test process resolves neither the data folder nor the board db under the account home", async () => {
  const { DISPATCH_DATA_DIR } = await import("../store/data-dir.js");
  const { BOARD_DB_PATH } = await import("../store/board-db.js");
  const live = path.join(os.userInfo().homedir, ".dispatch");
  for (const resolved of [DISPATCH_DATA_DIR, BOARD_DB_PATH]) {
    const rel = path.relative(live, resolved);
    assert.ok(
      rel.startsWith("..") || path.isAbsolute(rel),
      `${resolved} is under ${live}`,
    );
  }
});

/**
 * Run a script that prints the resolved board db path, with a fake HOME whose `.dispatch/board.db` is a sentinel.
 *
 * @remarks The script lives in a temp folder so the unit glob never collects it, and
 * `NODE_TEST_CONTEXT` is blank so only the run mode itself can mark the child as a test.
 */
async function boardDbPathInChild(
  fileName: string,
  nodeArgs: string[],
): Promise<string> {
  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "data-dir-guard-"));
  const script = path.join(scriptDir, fileName);
  const url = pathToFileURL(
    path.join(repoRoot, "src/server/store/board-db.ts"),
  ).href;
  fs.writeFileSync(
    script,
    `const m = await import(${JSON.stringify(url)});\nconsole.log("BOARD_DB=" + m.BOARD_DB_PATH);\n`,
  );
  const sentinel = path.join(fakeHome, ".dispatch", "board.db");
  fs.mkdirSync(path.dirname(sentinel), { recursive: true });
  fs.writeFileSync(sentinel, "sentinel");
  try {
    const result = await run(
      process.execPath,
      ["--import", "tsx", ...nodeArgs, script],
      {
        env: { HOME: fakeHome, NODE_TEST_CONTEXT: "", DISPATCH_DIR: "" },
        cwd: repoRoot,
      },
    );
    const line = /^BOARD_DB=(.+)$/m.exec(result.stdout);
    assert.ok(line, `no BOARD_DB line in: ${result.stdout}`);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "sentinel");
    return line[1];
  } finally {
    fs.rmSync(scriptDir, { recursive: true, force: true });
  }
}

const fakeHomeDb = () => path.join(fakeHome, ".dispatch", "board.db");

void test("a test file run directly with the tsx loader never resolves the home board db", async () => {
  const db = await boardDbPathInChild("probe.test.mts", []);
  assert.ok(!db.startsWith(path.join(fakeHome, ".dispatch")), db);
});

void test("a test file run by the test runner in one process never resolves the home board db", async () => {
  const db = await boardDbPathInChild("probe.mts", [
    "--test",
    "--experimental-test-isolation=none",
  ]);
  assert.ok(!db.startsWith(path.join(fakeHome, ".dispatch")), db);
});

void test("a non-test entry run with the tsx loader resolves the home board db", async () => {
  assert.equal(await boardDbPathInChild("main.mts", []), fakeHomeDb());
});

void test.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }));
