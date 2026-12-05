import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../test-support/fixtures.js";
import { gitOutput } from "../test-support/git-fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { githubRouter } = await import("./github.route.js");
const { httpErrorHandler } = await import("./error-handler.js");
const { setOrchestrationConfig } =
  await import("../services/infra/config-holder.js");
await store.load();

const ghPath = path.join(env.binDir, "gh");
const GH_TOKEN = ["g5", "fake", "gh", "token"].join("-");
function connectGithub(loggedIn: boolean): void {
  fs.writeFileSync(
    ghPath,
    loggedIn
      ? `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${GH_TOKEN} && exit 0\nexit 1\n`
      : "#!/bin/sh\nexit 1\n",
    { mode: 0o755 },
  );
}
connectGithub(true);
setOrchestrationConfig({
  linearApiKey: "",
  sources: { linear: { apiKey: "" }, github: { enabled: true } },
});

const app = express();
app.use("/api", express.json(), githubRouter, httpErrorHandler);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

const repoPath = path.join(env.root, "repos", "widgets");
fs.mkdirSync(repoPath, { recursive: true });
await gitOutput(repoPath, "init", "-q");
await gitOutput(
  repoPath,
  "remote",
  "add",
  "origin",
  "git@github.com:acme/widgets.git",
);
await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, repoPath);

const ACME = parseBoardKey("ACME")!;
await store.createBoard({
  key: ACME,
  name: "Acme",
  workspaceRoot: null,
  repositories: [{ path: repoPath, baseBranch: null, checkCommand: "" }],
  linearTeamKeys: [],
});

const archivedRepoPath = path.join(env.root, "repos", "gadgets");
fs.mkdirSync(archivedRepoPath, { recursive: true });
await gitOutput(archivedRepoPath, "init", "-q");
await gitOutput(
  archivedRepoPath,
  "remote",
  "add",
  "origin",
  "git@github.com:acme/gadgets.git",
);
const OLD = parseBoardKey("OLD")!;
await store.createBoard({
  key: OLD,
  name: "Old",
  workspaceRoot: null,
  repositories: [
    { path: archivedRepoPath, baseBranch: null, checkCommand: "" },
  ],
  linearTeamKeys: [],
});
await store.setBoardArchived(OLD, true);

test("the repos route answers the GitHub repositories of the board repositories", async () => {
  const res = await fetch(`${base}/github/repos`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { repos: ["acme/widgets"] });
});

test("the repos route leaves out the repositories of archived boards", async () => {
  const res = await fetch(`${base}/github/repos`);
  assert.ok(
    !((await res.json()) as { repos: string[] }).repos.includes("acme/gadgets"),
  );
});
