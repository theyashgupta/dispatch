import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { tempRepoWithWorkspace, gitOutput } =
  await import("../../test-support/git-fixtures.js");
const { cutWorktree } = await import("./worktree-cut.js");

test("a cut falls back to the local base and reuses registration before fetch", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const warnings: string[] = [];
  const options = {
    repoPath: repo,
    worktreePath: path.join(ws, "repo"),
    base: "main",
    branch: "new",
    warn: (message: string) => warnings.push(message),
    onExistingBranch: "attach" as const,
  };
  assert.equal(await cutWorktree(options), "created");
  assert.equal(
    await gitOutput(options.worktreePath, "branch", "--show-current"),
    "new",
  );
  assert.equal(await cutWorktree(options), "registered");
  assert.deepEqual(warnings, [
    "git fetch origin main failed in repo, cut from local main",
  ]);
});

test("a parent branch blocking a chat ref reports the Git error", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await gitOutput(repo, "branch", "chat");
  await assert.rejects(
    cutWorktree({
      repoPath: repo,
      worktreePath: path.join(ws, "repo"),
      base: "main",
      branch: "chat/12345678",
      onExistingBranch: "refuse",
      warn: () => {},
    }),
    { variant: "generic", stderr: /refs\/heads\/chat\/12345678/ },
  );
});

test("only the attach policy uses an existing branch", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await gitOutput(repo, "branch", "existing");
  const options = {
    repoPath: repo,
    worktreePath: path.join(ws, "repo"),
    base: "main",
    branch: "existing",
    warn: () => {},
  };
  await assert.rejects(
    cutWorktree({ ...options, onExistingBranch: "refuse" }),
    { variant: "branch-exists" },
  );
  assert.equal(fs.existsSync(options.worktreePath), false);
  assert.equal(
    await cutWorktree({ ...options, onExistingBranch: "attach" }),
    "attached",
  );
});

test("an inherited branch skips fetch and a missing parent warns before fallback", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const warnings: string[] = [];
  const options = {
    repoPath: repo,
    base: "main",
    warn: (message: string) => warnings.push(message),
    onExistingBranch: "attach" as const,
  };
  await cutWorktree({
    ...options,
    branch: "child",
    inheritBaseRef: "main",
    worktreePath: path.join(ws, "child"),
  });
  assert.deepEqual(warnings, []);
  await cutWorktree({
    ...options,
    branch: "second",
    inheritBaseRef: "gone",
    worktreePath: path.join(ws, "second"),
  });
  assert.deepEqual(warnings, [
    "inherited branch gone not found in repo, cut from main",
    "git fetch origin main failed in repo, cut from local main",
  ]);
});

test("a missing base and a branch in use keep their separate errors", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = {
    repoPath: repo,
    worktreePath: path.join(ws, "repo"),
    warn: () => {},
    onExistingBranch: "attach" as const,
  };
  await assert.rejects(
    cutWorktree({ ...options, branch: "child", base: "gone" }),
    { variant: "config" },
  );
  await assert.rejects(
    cutWorktree({ ...options, branch: "main", base: "main" }),
    { variant: "branch-conflict" },
  );
});

test("card and chat checkout hooks inherit the caller locale", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hooks = path.join(root, "hooks");
  fs.mkdirSync(hooks);
  await gitOutput(repo, "config", "core.hooksPath", hooks);
  fs.writeFileSync(
    path.join(hooks, "post-checkout"),
    '#!/bin/sh\necho "$LC_ALL" > locale\n',
    { mode: 0o755 },
  );
  await gitOutput(repo, "branch", "existing");
  const original = process.env.LC_ALL;
  t.after(() => {
    if (original === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = original;
  });
  process.env.LC_ALL = "POSIX";
  const locales = [];
  for (const branch of ["existing", "new", "chat"]) {
    const worktreePath = path.join(ws, branch);
    await cutWorktree({
      repoPath: repo,
      worktreePath,
      branch,
      base: "main",
      onExistingBranch: branch === "chat" ? "refuse" : "attach",
      warn: () => {},
    });
    locales.push(
      fs.readFileSync(path.join(worktreePath, "locale"), "utf8").trim(),
    );
  }
  assert.deepEqual(locales, ["POSIX", "POSIX", "POSIX"]);
});
