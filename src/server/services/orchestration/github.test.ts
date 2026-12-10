import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { BoardKey, Config } from "../../../shared/types.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { run } = await import("../../adapters/exec.js");
const { store } = await import("../../store/board.store.js");
const { setOrchestrationConfig } = await import("../infra/config-holder.js");
const { findClones } = await import("./github.js");
const { createGithubReposReader } = await import("./github-repos.js");
const svc = await import("./pr-review-session.js");

await store.load();
const sessions = path.join(env.root, "sessions");
fs.mkdirSync(sessions);
setOrchestrationConfig({ workspaceRoot: sessions } as Config);
after(() => env.cleanup());

const git = (cwd: string, ...args: string[]) =>
  run("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: {
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    },
  });

const parent = path.join(env.root, "code");
const clone = path.join(parent, "api");
fs.mkdirSync(clone, { recursive: true });
await git(clone, "init", "-q", "-b", "main");
await git(clone, "remote", "add", "origin", "https://github.com/Acme/API.git");
await git(clone, "commit", "-q", "--allow-empty", "-m", "first");
await git(clone, "worktree", "add", "-q", path.join(parent, "api-wt"));
await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, parent);

test("a clone one level down in a default board folder is found once, with the config sessions folder", async () => {
  assert.deepEqual(await findClones("acme/api"), [
    { path: clone, boardKey: DEFAULT_BOARD_KEY, workspaceRoot: sessions },
  ]);
  assert.deepEqual(await findClones("acme/web"), []);
});

test("the pull request list reads a repository one level down in a default board folder", async () => {
  assert.deepEqual(await createGithubReposReader()(), ["Acme/API"]);
});

test("start on the default board with only the config sessions folder does not refuse with no-workspace-root", async () => {
  fs.mkdirSync(path.join(env.dispatchDir, "playbooks"), { recursive: true });
  fs.writeFileSync(
    path.join(env.dispatchDir, "playbooks", "review.md"),
    "---\nname: Review\nreview: both\n---\n{extra}",
  );
  Object.assign(svc.prReviewTools, {
    assertSandboxAvailable: () => {},
    prState: () =>
      Promise.resolve({
        state: "open",
        headSha: "a".repeat(40),
        author: "mchen",
        base: "main",
      }),
    login: () => Promise.resolve("yash"),
    waitForMemory: () => Promise.resolve({ ok: false, reason: "test stop" }),
  });
  const session = await svc.startReview({
    owner: "acme",
    repo: "api",
    number: 5,
    playbook: "Review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 1,
  });
  assert.equal(session.repoPath, clone);
  assert.equal(session.worktreePath, path.join(sessions, "pr-acme-api-5"));
  await waitFor(
    async () => (await svc.getReview(session.id)).state === "stopped",
    3000,
    "launch settled",
  );
});

test("the board repositories of a context pick are the repositories one level down in the board folders", async () => {
  assert.deepEqual(
    (await svc.prReviewTools.boardRepos(DEFAULT_BOARD_KEY)).map((r) => r.path),
    [clone],
  );
  assert.deepEqual(await svc.prReviewTools.boardRepos("NOPE" as BoardKey), []);
});

test("a clone that is also on another board resolves to the default board, the board of the start dialog", async () => {
  await store.createBoard({
    key: "ACME" as BoardKey,
    name: "Acme",
    workspaceRoot: path.join(env.root, "acme-sessions"),
    repositories: [{ path: clone, baseBranch: null, checkCommand: "" }],
    linearTeamKeys: [],
  });
  assert.deepEqual(await findClones("acme/api"), [
    { path: clone, boardKey: DEFAULT_BOARD_KEY, workspaceRoot: sessions },
  ]);
});
