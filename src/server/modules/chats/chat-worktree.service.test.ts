import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { tempRepoWithWorkspace, gitOutput } =
  await import("../../test-support/git-fixtures.js");
const { withChatWorktree, worktreeStatusForChat, deleteWorktreeChat } =
  await import("./chat-worktree.service.js");

test("a branch collision keeps the branch and does not insert", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const branch = "chat/" + id.slice(0, 8);
  await gitOutput(repo, "branch", branch);
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    { code: "branch-exists" },
  );
  assert.equal(await gitOutput(repo, "branch", "--list", branch), branch);
});

for (const kind of ["outside", "main", "unregistered", "link"]) {
  test(
    "remove refuses an unsafe worktree even with discard: " + kind,
    async (t) => {
      const { root, repo, ws } = await tempRepoWithWorkspace();
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const id = randomUUID();
      const workspace = path.join(
        fs.realpathSync(env.dispatchDir),
        "chats",
        id,
      );
      fs.mkdirSync(workspace, { recursive: true });
      const folder =
        kind === "outside"
          ? path.join(ws, "repo")
          : path.join(workspace, "repo");
      if (kind === "outside")
        await gitOutput(repo, "worktree", "add", "-b", "linked", folder);
      if (kind === "link") fs.symlinkSync(repo, folder);
      if (kind === "main") fs.renameSync(repo, folder);
      if (kind === "unregistered") fs.mkdirSync(folder);
      const chat = {
        id,
        folder,
        worktree: { repo: kind === "main" ? folder : repo, branch: "linked" },
      };
      assert.deepEqual(await worktreeStatusForChat(chat), {
        state: "unknown",
        changed: 0,
      });
      await assert.rejects(
        deleteWorktreeChat(chat, { worktree: "remove", discard: true }, () =>
          assert.fail(),
        ),
        { code: "worktree-unknown" },
      );
      assert.ok(fs.existsSync(folder));
    },
  );
}

test("clean removal preserves sibling files and the branch", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const workspace = path.join(fs.realpathSync(env.dispatchDir), "chats", id);
  const folder = path.join(workspace, "repo");
  const branch = "chat/" + id.slice(0, 8);
  await withChatWorktree(id, repo, (created) => {
    assert.equal(created, folder);
    assert.ok(fs.existsSync(path.join(created, "README.md")));
    return Promise.resolve();
  });
  const sibling = path.join(workspace, "other");
  fs.writeFileSync(sibling, "keep");
  const result = await deleteWorktreeChat(
    { id, folder, worktree: { repo, branch } },
    { worktree: "remove", discard: false },
    () => Promise.resolve(),
  );
  assert.deepEqual(result, { worktree: "removed" });
  assert.equal(fs.existsSync(folder), false);
  assert.equal(fs.readFileSync(sibling, "utf8"), "keep");
  assert.equal(await gitOutput(repo, "branch", "--list", branch), branch);
});
