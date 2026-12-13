import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  gitOutput,
  tempRepoWithWorkspace,
} from "../../test-support/git-fixtures.js";
import { run } from "../exec/index.js";
import {
  changedFiles,
  commitExists,
  fetchCommit,
  isAncestor,
  revList,
} from "./git.js";

/** Commit one file change in `repo` and answer the new head. */
async function commitFile(repo: string, file: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
  await gitOutput(repo, "add", "-A");
  await gitOutput(
    repo,
    "-c",
    "user.email=t@example.com",
    "-c",
    "user.name=t",
    "commit",
    "-qm",
    file,
  );
  return gitOutput(repo, "rev-parse", "HEAD");
}

void test("the review git reads answer ancestors, ranges and changed files, and refuse a value that is not a commit id", async () => {
  const { root, repo } = await tempRepoWithWorkspace();
  try {
    const a = await gitOutput(repo, "rev-parse", "HEAD");
    const b = await commitFile(repo, "src/a.ts", "one\n");
    const c = await commitFile(repo, "src/b.ts", "two\n");
    assert.equal(await commitExists(repo, b), true);
    assert.equal(await commitExists(repo, "f".repeat(40)), false);
    assert.equal(await commitExists(repo, ""), false);
    assert.equal(await commitExists(repo, "--all"), false);
    assert.equal(await isAncestor(repo, a, c), true);
    assert.equal(await isAncestor(repo, c, c), true);
    assert.equal(await isAncestor(repo, c, a), false);
    assert.equal(await isAncestor(repo, "-x", c), false);
    assert.deepEqual(await revList(repo, a, c), [c, b]);
    assert.deepEqual(await revList(repo, c, c), []);
    assert.deepEqual(await revList(repo, "f".repeat(40), c), []);
    assert.deepEqual(await changedFiles(repo, b, c), ["src/b.ts"]);
    assert.deepEqual((await changedFiles(repo, a, c)).sort(), [
      "src/a.ts",
      "src/b.ts",
    ]);
    assert.deepEqual(await changedFiles(repo, "HEAD", c), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

void test("fetchCommit gets a commit from origin by id and answers false for a commit that origin does not have", async () => {
  const { root, repo } = await tempRepoWithWorkspace();
  try {
    const bare = path.join(root, "origin.git");
    await run("git", ["init", "-q", "--bare", "-b", "main", bare]);
    await gitOutput(
      bare,
      "config",
      "uploadpack.allowReachableSHA1InWant",
      "true",
    );
    await gitOutput(repo, "push", "-q", bare, "main");
    const side = await commitFile(repo, "src/side.ts", "side\n");
    await gitOutput(repo, "push", "-q", bare, `${side}:refs/heads/side`);
    const clone = path.join(root, "clone");
    await run("git", [
      "clone",
      "-q",
      "--single-branch",
      "-b",
      "main",
      `file://${bare}`,
      clone,
    ]);
    assert.equal(await commitExists(clone, side), false);
    assert.equal(await fetchCommit(clone, side), true);
    assert.equal(await commitExists(clone, side), true);
    assert.equal(await fetchCommit(clone, "e".repeat(40)), false);
    assert.equal(await fetchCommit(clone, "-x"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
