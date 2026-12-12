import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { run } = await import("../../shared/exec/index.js");
const { prReviewTools } = await import("./pr-review-session.js");
const { saveUploads } = await import("../infra/session-uploads.js");

after(() => env.cleanup());

const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: IDENTITY,
  });
  return stdout.trim();
}

function makeDir(name: string): string {
  const dir = path.join(env.root, name);
  fs.mkdirSync(dir);
  return dir;
}

test("chat uploads in a review worktree survive Run again's move to a new head and go with the worktree", async () => {
  const bare = makeDir("origin.git");
  const author = makeDir("author");
  const repo = makeDir("repo");
  await git(bare, "init", "-q", "--bare", "-b", "main");
  await git(author, "init", "-q", "-b", "main");
  await git(author, "remote", "add", "origin", bare);
  fs.writeFileSync(path.join(author, "a.txt"), "a");
  await git(author, "add", "-A");
  await git(author, "commit", "-q", "-m", "pr");
  await git(author, "push", "-q", "origin", "main", "main:refs/pull/9/head");
  await git(repo, "init", "-q", "-b", "main");
  await git(repo, "remote", "add", "origin", bare);
  await git(repo, "fetch", "-q", "origin", "main");
  await git(repo, "reset", "-q", "--hard", "origin/main");
  const worktree = path.join(env.root, "ws", "pr-9");

  await prReviewTools.prepareWorktree({
    repoPath: repo,
    worktreePath: worktree,
    number: 9,
  });
  await prReviewTools.fetchBase(repo, "main");
  assert.equal(
    await prReviewTools.mergeBase(worktree, "origin/main"),
    await git(repo, "rev-parse", "origin/main"),
  );
  assert.equal(await prReviewTools.mergeBase(worktree, "-x"), null);
  const [upload] = await saveUploads(worktree, [
    { name: "shot.png", bytes: Buffer.from("png") },
  ]);

  fs.writeFileSync(path.join(author, "a.txt"), "b");
  await git(author, "commit", "-q", "-am", "new commit");
  const head = await git(author, "rev-parse", "HEAD");
  await git(author, "push", "-q", "origin", "main:refs/pull/9/head");
  assert.equal(await prReviewTools.updateWorktree(worktree, 9), head);
  assert.equal(await git(worktree, "rev-parse", "HEAD"), head);
  assert.ok(fs.existsSync(upload));
  assert.equal(await git(worktree, "status", "--porcelain"), "");

  const context = path.join(env.root, "ws", "pr-9-context", "lib");
  await prReviewTools.addContextWorktree(repo, context, "origin/main");
  assert.equal(
    await git(context, "rev-parse", "HEAD"),
    await git(repo, "rev-parse", "origin/main"),
  );
  assert.equal(await git(context, "branch", "--show-current"), "");

  await prReviewTools.removeWorktree({
    repoPath: repo,
    worktreePath: worktree,
    number: 9,
    extraWorktrees: [
      { repoPath: repo, worktreePath: context, base: "main", baseRef: null },
    ],
  });
  assert.equal(fs.existsSync(worktree), false);
  assert.equal(fs.existsSync(path.dirname(context)), false);
  assert.equal(await git(repo, "branch", "--list", "review/pr-9"), "");
});
