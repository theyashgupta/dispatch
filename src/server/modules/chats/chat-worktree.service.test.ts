import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { tempRepoWithWorkspace, gitOutput } =
  await import("../../test-support/git-fixtures.js");
const {
  withChatWorktree,
  worktreeStatusForChat,
  deleteWorktreeChat,
  requireChatRepository,
} = await import("./chat-worktree.service.js");

function captureChatWarnings(t: TestContext): string[] {
  const warnings: string[] = [];
  t.mock.method(console, "warn", (prefix: string, message: string) => {
    if (prefix === "[chats]") warnings.push(message);
  });
  return warnings;
}

test("requiring a repository distinguishes invalid paths from ordinary directories", async () => {
  await assert.rejects(requireChatRepository("relative/path"), {
    code: "invalid-folder",
  });
  await assert.rejects(requireChatRepository(env.home), {
    code: "not-a-repository",
  });
});

test("a branch collision keeps the branch and does not insert", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const branch = "chat/" + id.slice(0, 8);
  const warnings = captureChatWarnings(t);
  await gitOutput(repo, "branch", branch);
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    {
      status: 409,
      code: "branch-exists",
      details: {
        branch,
        message: `The branch ${branch} already exists. Send again to use a new branch.`,
      },
    },
  );
  assert.ok(
    warnings.some((message) => message.includes("refs/heads/" + branch)),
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
        deleteWorktreeChat(chat, { worktree: "remove", discard: 1 }, () =>
          assert.fail(),
        ),
        { code: "worktree-unknown" },
      );
      assert.ok(fs.existsSync(folder));
    },
  );
}

test("ignored files and directories count separately from changed files", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(repo, ".gitignore"), "local.log\ncache/\n");
  await gitOutput(repo, "add", ".gitignore");
  await gitOutput(
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "commit",
    "-m",
    "Ignore local files",
  );
  const id = randomUUID();
  await withChatWorktree(id, repo, async (folder, worktree) => {
    const chat = { id, folder, worktree };
    fs.writeFileSync(path.join(folder, "local.log"), "log");
    fs.mkdirSync(path.join(folder, "cache"));
    for (const name of ["one", "two"])
      fs.writeFileSync(path.join(folder, "cache", name), name);
    assert.deepEqual(await worktreeStatusForChat(chat), {
      state: "clean",
      changed: 0,
      ignored: 2,
    });
    fs.mkdirSync(path.join(folder, "notes"));
    for (const name of ["one", "two"])
      fs.writeFileSync(path.join(folder, "notes", name), name);
    assert.deepEqual(await worktreeStatusForChat(chat), {
      state: "dirty",
      changed: 2,
    });
  });
});

test("more than one MiB of ignored entries leaves the worktree clean", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.appendFileSync(path.join(repo, ".git", "info", "exclude"), "\n*.log\n");
  const id = randomUUID();
  await withChatWorktree(id, repo, async (folder, worktree) => {
    const count = 25_000;
    const prefix = "ignored-application-debug-output-for-test-";
    for (let i = 0; i < count; i++)
      fs.writeFileSync(path.join(folder, prefix + i + ".log"), "");
    const status = await worktreeStatusForChat({ id, folder, worktree });
    assert.equal(status.state, "clean");
    assert.equal(status.changed, 0);
    assert.ok(status.ignored === undefined || status.ignored === count);
  });
});

test("a failed ignored count leaves clean status intact and dirty status skips the count", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  interceptGit(
    t,
    root,
    `if [ "$1 $2 $3" = "status --porcelain --ignored" ]; then
  echo count >> ../attempts
  exit 1
fi`,
  );
  await withChatWorktree(id, repo, async (folder, worktree) => {
    const chat = { id, folder, worktree };
    assert.deepEqual(await worktreeStatusForChat(chat), {
      state: "clean",
      changed: 0,
    });
    fs.writeFileSync(path.join(folder, "note"), "change");
    assert.deepEqual(await worktreeStatusForChat(chat), {
      state: "dirty",
      changed: 1,
    });
    assert.equal(
      fs.readFileSync(path.join(folder, "..", "attempts"), "utf8"),
      "count\n",
    );
  });
});

test("missing worktree cleanup preserves a nonempty chat folder", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const workspace = path.join(fs.realpathSync(env.dispatchDir), "chats", id);
  fs.mkdirSync(workspace, { recursive: true });
  const sibling = path.join(workspace, "other");
  fs.writeFileSync(sibling, "keep");
  const chat = {
    id,
    folder: path.join(workspace, "repo"),
    worktree: { repo, branch: "chat/" + id.slice(0, 8) },
  };
  assert.deepEqual(
    await deleteWorktreeChat(
      chat,
      { worktree: "remove" },
      async (afterStop) => {
        await afterStop?.();
      },
    ),
    { worktree: "removed" },
  );
  assert.equal(fs.readFileSync(sibling, "utf8"), "keep");
});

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
    { worktree: "remove" },
    async (afterStop) => {
      await afterStop?.();
    },
  );
  assert.deepEqual(result, { worktree: "removed" });
  assert.equal(fs.existsSync(folder), false);
  assert.equal(fs.readFileSync(sibling, "utf8"), "keep");
  assert.equal(await gitOutput(repo, "branch", "--list", branch), branch);
});

test("a failed post-checkout removes the clean registration and the new branch", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const base = await gitOutput(repo, "rev-parse", "HEAD");
  const ref = "refs/heads/chat/" + id.slice(0, 8);
  interceptGit(
    t,
    root,
    `if [ "$1" = "update-ref" ]; then
  echo "$# $*" >> ../ref-commands
fi`,
  );
  const before = await gitOutput(repo, "worktree", "list", "--porcelain");
  const hooks = path.join(root, "hooks");
  fs.mkdirSync(hooks);
  await gitOutput(repo, "config", "core.hooksPath", hooks);
  fs.writeFileSync(
    path.join(hooks, "post-checkout"),
    "#!/bin/sh\necho failed > ../hook-ran\necho file already exists >&2\nexit 1\n",
    { mode: 0o755 },
  );
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    { code: "worktree-failed" },
  );
  const workspace = path.join(env.dispatchDir, "chats", id);
  assert.ok(fs.existsSync(path.join(workspace, "hook-ran")));
  assert.equal(
    await gitOutput(repo, "worktree", "list", "--porcelain"),
    before,
  );
  assert.equal(fs.existsSync(path.join(workspace, "repo")), false);
  assert.equal(await gitOutput(repo, "branch", "--list", "chat/*"), "");
  assert.equal(
    fs.readFileSync(path.join(root, "ref-commands"), "utf8"),
    `4 update-ref ${ref} ${base} \n4 update-ref -d ${ref} ${base}\n`,
  );
});

test("a checkout failure before registration leaves no new branch", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const before = await gitOutput(repo, "worktree", "list", "--porcelain");
  fs.writeFileSync(
    path.join(repo, ".git", "info", "attributes"),
    "README.md filter=broken\n",
  );
  await gitOutput(repo, "config", "filter.broken.required", "true");
  await gitOutput(repo, "config", "filter.broken.smudge", "false");
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    { code: "worktree-failed" },
  );
  assert.equal(
    await gitOutput(repo, "worktree", "list", "--porcelain"),
    before,
  );
  assert.equal(await gitOutput(repo, "branch", "--list", "chat/*"), "");
});

test("rollback preserves a dirty worktree left by a failing hook", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const warnings = captureChatWarnings(t);
  const hooks = path.join(root, "hooks");
  fs.mkdirSync(hooks);
  await gitOutput(repo, "config", "core.hooksPath", hooks);
  fs.writeFileSync(
    path.join(hooks, "post-checkout"),
    "#!/bin/sh\necho keep > note\nexit 1\n",
    { mode: 0o755 },
  );
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    { code: "worktree-failed" },
  );
  const folder = path.join(env.dispatchDir, "chats", id, "repo");
  assert.equal(fs.readFileSync(path.join(folder, "note"), "utf8"), "keep\n");
  assert.equal(
    await gitOutput(folder, "branch", "--show-current"),
    "chat/" + id.slice(0, 8),
  );
  assert.equal(
    warnings.filter((message) => message.includes(fs.realpathSync(folder)))
      .length,
    1,
  );
});

test("rollback preserves the new branch when another checkout uses it", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const branch = "chat/" + id.slice(0, 8);
  await assert.rejects(
    withChatWorktree(id, repo, async (folder) => {
      await gitOutput(folder, "checkout", "--detach");
      await gitOutput(repo, "worktree", "add", path.join(ws, "other"), branch);
      throw new Error("insert failed");
    }),
    /insert failed/,
  );
  assert.equal(
    await gitOutput(
      path.join(ws, "other"),
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ),
    branch,
  );
});

function interceptGit(t: TestContext, root: string, script: string) {
  const original = process.env.PATH;
  assert.ok(original);
  t.after(() => {
    process.env.PATH = original;
  });
  fs.writeFileSync(
    path.join(root, "git"),
    `#!/bin/sh
export PATH="\${PATH#*:}"
${script}
exec git "$@"
`,
    { mode: 0o755 },
  );
  process.env.PATH = root + path.delimiter + original;
}

test("a foreign branch at the base survives a cannot lock ref failure", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const branch = "chat/" + id.slice(0, 8);
  const base = await gitOutput(repo, "rev-parse", "HEAD");
  interceptGit(
    t,
    root,
    `if [ "$1 $2" = "update-ref refs/heads/${branch}" ]; then
  git branch ${branch} ${base} || exit 1
  git "$@" 2> ../create-error
  result=$?
  cat ../create-error >&2
  exit "$result"
fi
if [ -f ../create-error ] && { [ "$1 $2" = "worktree list" ] || [ "$1 $2" = "update-ref -d" ]; }; then
  touch ../undo-ran
fi`,
  );
  await assert.rejects(
    withChatWorktree(id, repo, () => assert.fail()),
    { code: "branch-exists" },
  );
  assert.ok(
    fs
      .readFileSync(path.join(root, "create-error"), "utf8")
      .includes("refs/heads/" + branch),
  );
  assert.equal(fs.existsSync(path.join(root, "undo-ran")), false);
  assert.equal(await gitOutput(repo, "rev-parse", branch), base);
});

test("rollback preserves a branch moved just before deletion", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const branch = "chat/" + id.slice(0, 8);
  const other = await gitOutput(repo, "rev-parse", "HEAD");
  await gitOutput(
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "commit",
    "--allow-empty",
    "-m",
    "new base",
  );
  interceptGit(
    t,
    root,
    `if [ "$1 $2" = "update-ref -d" ]; then
  git update-ref refs/heads/${branch} ${other} || exit 1
fi`,
  );
  await assert.rejects(
    withChatWorktree(id, repo, () =>
      Promise.reject(new Error("insert failed")),
    ),
    /insert failed/,
  );
  assert.equal(await gitOutput(repo, "rev-parse", branch), other);
});

test("rollback warns once with the path of a locked worktree", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const warnings = captureChatWarnings(t);
  await assert.rejects(
    withChatWorktree(id, repo, async (folder) => {
      await gitOutput(repo, "worktree", "lock", folder);
      throw new Error("insert failed");
    }),
    /insert failed/,
  );
  const folder = path.join(
    fs.realpathSync(env.dispatchDir),
    "chats",
    id,
    "repo",
  );
  assert.ok(fs.existsSync(folder));
  assert.equal(
    warnings.filter((message) => message.includes(folder)).length,
    1,
  );
});

test("only chat status uses the C locale to parse Git errors", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const { dirtyRepos } =
    await import("../../services/orchestration/cleanup.js");
  const original = process.env.LC_ALL;
  t.after(() => {
    if (original === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = original;
  });
  process.env.LC_ALL = "POSIX";
  interceptGit(
    t,
    root,
    `if [ "$1" = "status" ]; then
  echo "$LC_ALL" >> "../locales"
fi`,
  );
  await withChatWorktree(id, repo, async (folder, worktree) => {
    await dirtyRepos(path.dirname(folder), [repo]);
    await worktreeStatusForChat({ id, folder, worktree });
    assert.equal(
      fs.readFileSync(path.join(folder, "..", "locales"), "utf8"),
      "POSIX\nC\nPOSIX\n",
    );
  });
});
