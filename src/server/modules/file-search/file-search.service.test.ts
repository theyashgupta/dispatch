import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join, dirname, parse } from "node:path";
import { homedir, tmpdir } from "node:os";
import { createFileSearch } from "./file-search.service.js";

const END_OF_OPTIONS = "-".repeat(2);
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "mentions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const unexpected = () => assert.fail("unexpected git");
for (const root of [
  homedir(),
  dirname(homedir()),
  parse(homedir()).root,
  "",
  "relative",
]) {
  test("skips broad or unset root", async () =>
    assert.deepEqual(await createFileSearch(unexpected)(root, ""), []));
}
test("does not follow a link outside the folder", async (t) => {
  const root = await fixture(t);
  await symlink(dirname(root), join(root, "link"));
  assert.deepEqual(await createFileSearch(unexpected)(root, ""), []);
});
test("omits denied targets and paths through symlink parents in git output", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await mkdir(join(root, ".env"));
  await writeFile(join(root, ".env", "value"), "");
  await symlink(".env", join(root, "link"));
  await symlink(".env/value", join(root, "alias"));
  const search = createFileSearch(() =>
    Promise.resolve({ stdout: "alias\0link/value\0../x\0/abs\0", stderr: "" }),
  );
  assert.deepEqual(await search(root, ""), []);
});
test("git handles ignored paths inside child repos and never gets the query", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, "repo", ".git"), { recursive: true });
  await mkdir(join(root, "repo", "src"));
  await writeFile(join(root, "repo", "src", "name"), "unsearchable");
  await writeFile(join(root, "repo", "ignored"), "");
  let calls = 0;
  const search = createFileSearch((cmd, args, opts) => {
    calls++;
    assert.equal(cmd, "git");
    assert.deepEqual(args, [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      END_OF_OPTIONS,
    ]);
    assert.equal(opts?.timeout, 5000);
    return Promise.resolve({ stdout: "src/name\0", stderr: "" });
  });
  const [all, query] = await Promise.all([
    search(root, ""),
    search(root, "--help;"),
  ]);
  assert.deepEqual(
    all.map((x) => x.path),
    ["repo", "repo/src", "repo/src/name"],
  );
  assert.deepEqual(query, []);
  assert.deepEqual(await search(root, "unsearchable"), []);
  assert.deepEqual(await search(root, "SN"), [
    { path: "repo/src/name", kind: "file" },
  ]);
  assert.equal(calls, 1);
});
test("caps results at twenty", async (t) => {
  const root = await fixture(t);
  for (let i = 0; i < 25; i++) await writeFile(join(root, `entry${i}`), "");
  assert.equal((await createFileSearch(unexpected)(root, "")).length, 20);
});
test("stops after 25000 candidates even when denied", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await writeFile(join(root, "last"), "");
  const search = createFileSearch(() =>
    Promise.resolve({ stdout: ".env\0".repeat(25000) + "last\0", stderr: "" }),
  );
  assert.deepEqual(await search(root, ""), []);
});
test("rejects a long query before lookup", async () => {
  await assert.rejects(createFileSearch(unexpected)("", "x".repeat(257)), {
    code: "invalid-file-query",
  });
});
test("a stalled scan expires after five seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = createFileSearch(unexpected)(await fixture(t), "");
  t.mock.timers.tick(5000);
  await assert.rejects(pending, { code: "file-search-failed" });
});
