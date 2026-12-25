import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  opendir,
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
} from "node:fs/promises";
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

const failedGit = () => Promise.reject(new Error("broken repository"));
test("skips a failed child repository and keeps its siblings", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, "bad"));
  await writeFile(join(root, "bad", ".git"), "broken");
  await writeFile(join(root, "good"), "");
  assert.deepEqual(await createFileSearch(failedGit)(root, "good"), [
    { path: "good", kind: "file" },
  ]);
});
test("a failure at the repository root still fails", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await assert.rejects(createFileSearch(failedGit)(root, ""), {
    code: "file-search-failed",
  });
});
test("an unreadable child folder does not hide readable siblings", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, "closed"));
  await writeFile(join(root, "good"), "");
  let attempted = false;
  const search = createFileSearch(unexpected, (dir) => {
    if (dir.endsWith("/closed")) {
      attempted = true;
      return Promise.reject(new Error("unreadable"));
    }
    return opendir(dir);
  });
  const results = await search(root, "");
  assert.equal(attempted, true);
  assert.deepEqual(results, [{ path: "good", kind: "file" }]);
});
for (const name of ["api-keys-service", "project's folder", "a\nb"]) {
  test(`does not filter root ${JSON.stringify(name)}`, async (t) => {
    const dir = join(await fixture(t), name);
    await mkdir(dir);
    await writeFile(join(dir, "notes"), "");
    assert.deepEqual(await createFileSearch(unexpected)(dir, ""), [
      { path: "notes", kind: "file" },
    ]);
  });
}
for (const name of [
  ".git",
  "NODE_MODULES",
  ".ssh",
  ".aws",
  ".kube",
  ".Docker",
  ".GNUPG",
  ".config/gcloud",
  ".azure",
]) {
  test(`refuses roots under ${name}`, async (t) => {
    const dir = join(await fixture(t), name, "folder");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "notes"), "");
    assert.deepEqual(await createFileSearch(unexpected)(dir, ""), []);
  });
}
test("keeps only complete entries when git exceeds the output buffer", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  for (const file of ["one", "two"]) await writeFile(join(root, file), "");
  const search = createFileSearch(() =>
    Promise.reject(
      Object.assign(new Error("stdout maxBuffer length exceeded"), {
        code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
        stdout: "one\0two",
      }),
    ),
  );
  assert.deepEqual(await search(root, ""), [{ path: "one", kind: "file" }]);
});
test("descends into an untracked nested repository", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "inner", ".git"), { recursive: true });
  await writeFile(join(root, "inner", "readme"), "");
  const search = createFileSearch((_, _args, opts) =>
    Promise.resolve({
      stdout: opts?.cwd?.endsWith("/inner") ? "readme\0" : "inner/\0",
      stderr: "",
    }),
  );
  assert.deepEqual(await search(root, "readme"), [
    { path: "inner/readme", kind: "file" },
  ]);
});
test("walks a root ignored by an ancestor repository", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  const dir = join(root, "ignored");
  await mkdir(dir);
  await writeFile(join(dir, "readme"), "");
  const search = createFileSearch((_, args) => {
    assert.deepEqual(args, ["check-ignore", "-q", END_OF_OPTIONS, "."]);
    return Promise.resolve({ stdout: "", stderr: "" });
  });
  assert.deepEqual(await search(dir, ""), [{ path: "readme", kind: "file" }]);
});
test("NFC queries find decomposed names without rewriting disk paths", async (t) => {
  const root = await fixture(t);
  const name = "cafe\u0301";
  await writeFile(join(root, name), "");
  const search = createFileSearch(unexpected);
  for (const query of ["café", name]) {
    const [item] = await search(root, query);
    assert.equal(item.path.normalize("NFC"), "café");
  }
});
test("a later request can finish after the first request times out", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await writeFile(join(root, "file"), "");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let ready = () => {};
  const started = new Promise<void>((done) => {
    ready = done;
  });
  let finish = () => {};
  const search = createFileSearch(
    (_, _args, opts) =>
      new Promise((resolve, reject) => {
        ready();
        opts?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
        finish = () => resolve({ stdout: "file\0", stderr: "" });
      }),
  );
  const first = search(root, "");
  t.mock.timers.tick(1000);
  await started;
  t.mock.timers.tick(1000);
  const second = search(root, "file");
  const denied = assert.rejects(first, { code: "file-search-failed" });
  t.mock.timers.tick(3000);
  await denied;
  finish();
  assert.deepEqual(await second, [{ path: "file", kind: "file" }]);
});

test("lists a tracked submodule without a trailing slash", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "module"));
  await writeFile(
    join(root, "module", ".git"),
    "gitdir: ../.git/modules/module",
  );
  await writeFile(join(root, "module", "readme"), "");
  const search = createFileSearch((_, _args, opts) =>
    Promise.resolve({
      stdout: opts?.cwd?.endsWith("/module") ? "readme\0" : "module\0",
      stderr: "",
    }),
  );
  assert.deepEqual(await search(root, "readme"), [
    { path: "module/readme", kind: "file" },
  ]);
});
