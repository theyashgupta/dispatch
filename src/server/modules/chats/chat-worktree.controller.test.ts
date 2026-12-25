import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { Request, Response } from "express";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { tempRepoWithWorkspace, gitOutput } =
  await import("../../test-support/git-fixtures.js");
const { fakeBoardRepository, fakeChatTable } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const streamSvc = await import("./chat-stream.service.js");
const { chatsRouter } = await import("./chats.controller.js");
const { store } = await import("../../store/board.store.js");
await store.load();
const messageQueue = () => store.messageQueue();
setBoardRepository(fakeBoardRepository({ ...fakeChatTable(), messageQueue }));
setOrchestrationConfig({ linearApiKey: "" });
Object.assign(streamSvc.chatStreamTools, {
  resolveClaude: () => Promise.resolve(null),
  resolveAccount: (id: string) => Promise.resolve({ id }),
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: () => Promise.resolve({ ok: true }),
});
const stop = await streamSvc.startChats();
test.after(() => {
  stop();
  env.cleanup();
});

function call(
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const query = Object.fromEntries(
    new URL(url, "http://localhost").searchParams,
  );
  return new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json(value: Record<string, unknown>) {
        resolve({ status, json: value });
      },
      end() {
        resolve({ status, json: {} });
      },
    };
    chatsRouter(
      { method, url, query, body, headers: {} } as unknown as Request,
      res as unknown as Response,
      (err?: unknown) =>
        reject(err instanceof Error ? err : new Error("Route not found")),
    );
  });
}

test("the repository probe returns false for invalid folders", async () => {
  const file = path.join(env.root, "probe-file");
  fs.writeFileSync(file, "");
  for (const folder of [
    "relative/path",
    path.parse(env.root).root,
    path.join(env.root, "missing"),
    file,
  ]) {
    assert.deepEqual(
      await call(
        "GET",
        "/chats/repository?folder=" + encodeURIComponent(folder),
      ),
      {
        status: 200,
        json: { repository: false },
      },
    );
  }
});

test("repository, create, status and delete enforce the worktree choices", async (t) => {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sub = path.join(repo, "sub");
  fs.mkdirSync(sub);
  const input = {
    permissionMode: "ask",
    text: "hi",
    trustFolder: true,
    worktree: true,
  };
  for (const folder of [undefined, ws, sub]) {
    assert.deepEqual(await call("POST", "/chats", { ...input, folder }), {
      status: 400,
      json: { error: "not-a-repository" },
    });
  }
  const probe = (folder: string) =>
    call("GET", "/chats/repository?folder=" + encodeURIComponent(folder));
  assert.deepEqual((await probe(sub)).json, { repository: false });
  assert.deepEqual((await probe(repo)).json, {
    repository: true,
    base: "main",
  });
  const plain = await call("POST", "/chats", {
    ...input,
    folder: repo,
    worktree: false,
  });
  assert.equal(
    (await call("GET", "/chats/" + String(plain.json.id) + "/worktree")).status,
    404,
  );
  const result = await call("POST", "/chats", { ...input, folder: repo });
  assert.equal(result.status, 200);
  const chat = result.json as {
    id: string;
    folder: string;
    worktree: { branch: string };
  };
  const route = "/chats/" + chat.id;
  assert.deepEqual((await call("GET", route + "/worktree")).json, {
    state: "clean",
    changed: 0,
    ignored: 0,
  });
  fs.writeFileSync(path.join(chat.folder, "new"), "hi");
  assert.deepEqual((await call("GET", route + "/worktree")).json, {
    state: "dirty",
    changed: 1,
  });
  assert.deepEqual(await call("DELETE", route + "?worktree=remove"), {
    status: 409,
    json: { error: "worktree-dirty", changed: 1 },
  });
  assert.equal((await call("GET", route)).status, 200);
  assert.equal(
    (await call("DELETE", route + "?worktree=remove&discard=true")).status,
    400,
  );
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=2"), {
    status: 409,
    json: { error: "worktree-dirty", changed: 1 },
  });
  fs.writeFileSync(path.join(chat.folder, "late"), "save");
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=1"), {
    status: 409,
    json: { error: "worktree-dirty", changed: 2 },
  });
  assert.equal((await call("GET", route)).status, 200);
  assert.equal(fs.readFileSync(path.join(chat.folder, "late"), "utf8"), "save");
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=2"), {
    status: 200,
    json: { worktree: "removed" },
  });
  assert.equal(fs.existsSync(chat.folder), false);
  assert.equal(
    await gitOutput(repo, "branch", "--list", chat.worktree.branch),
    chat.worktree.branch,
  );
});

test("a missing worktree refuses a send without starting a turn and remove prunes it", async (t) => {
  const { repo, root } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = await call("POST", "/chats", {
    permissionMode: "ask",
    text: "hi",
    trustFolder: true,
    worktree: true,
    folder: repo,
  });
  assert.equal(result.status, 200);
  const chat = result.json as { id: string; folder: string };
  const route = "/chats/" + chat.id;
  fs.rmSync(chat.folder, { recursive: true });
  assert.deepEqual((await call("GET", route + "/worktree")).json, {
    state: "missing",
    changed: 0,
  });
  const refused = await call("POST", route + "/input", { text: "again" });
  assert.equal(refused.status, 409);
  assert.equal(
    refused.json.reason,
    "The worktree folder of this chat is gone. Start a new chat.",
  );
  assert.equal((await call("GET", route + "/stream")).json.turn, "idle");
  assert.equal(fs.existsSync(chat.folder), false);
  assert.deepEqual((await call("DELETE", route + "?worktree=remove")).json, {
    worktree: "removed",
  });
  assert.ok(!(await gitOutput(repo, "worktree", "list")).includes(chat.id));
  assert.equal(fs.existsSync(path.dirname(chat.folder)), false);
});

test("a missing repository path is refused before trust", async (t) => {
  const { root, ws } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const response = await call("POST", "/chats", {
    folder: path.join(ws, "gone"),
    permissionMode: "ask",
    text: "hi",
    worktree: true,
  });
  assert.deepEqual(response, {
    status: 400,
    json: { error: "not-a-repository" },
  });
});

test("a repository with no base returns a plain reason and no chat", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await gitOutput(repo, "update-ref", "-d", "refs/heads/main");
  const before = await call("GET", "/chats");
  const response = await call("POST", "/chats", {
    folder: repo,
    permissionMode: "ask",
    text: "hi",
    worktree: true,
    trustFolder: true,
  });
  assert.equal(response.status, 500);
  assert.equal(response.json.error, "worktree-failed");
  assert.equal(response.json.reason, "Git could not make the worktree.");
  assert.deepEqual(await call("GET", "/chats"), before);
});

test("an unknown status blocks discard and a default delete keeps the folder", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const response = await call("POST", "/chats", {
    folder: repo,
    permissionMode: "ask",
    text: "hi",
    worktree: true,
    trustFolder: true,
  });
  assert.equal(response.status, 200);
  const { id, folder } = response.json as { id: string; folder: string };
  const route = "/chats/" + id;
  fs.renameSync(path.join(folder, ".git"), path.join(folder, "saved"));
  assert.deepEqual((await call("GET", route + "/worktree")).json, {
    state: "unknown",
    changed: 0,
  });
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=1"), {
    status: 409,
    json: { error: "worktree-unknown" },
  });
  assert.deepEqual((await call("DELETE", route)).json, { worktree: "kept" });
  assert.ok(fs.existsSync(folder));
});

for (const parent of [false, true]) {
  test(
    parent
      ? "a parent branch blocking creation returns a plain conflict"
      : "create refuses a branch collision without changing the branch",
    async (t) => {
      const { default: crypto } = await import("node:crypto");
      const { syncBuiltinESMExports } = await import("node:module");
      const { root, repo } = await tempRepoWithWorkspace();
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const id = crypto.randomUUID();
      const branch = "chat/" + id.slice(0, 8);
      const existing = parent ? "chat" : branch;
      await gitOutput(repo, "branch", existing);
      const uuid = t.mock.method(crypto, "randomUUID", () => id);
      syncBuiltinESMExports();
      try {
        const response = await call("POST", "/chats", {
          folder: repo,
          permissionMode: "ask",
          text: "hi",
          worktree: true,
          trustFolder: true,
        });
        assert.deepEqual(response, {
          status: 409,
          json: {
            error: "branch-exists",
            branch,
            message: parent
              ? `Git cannot create the branch ${branch} because the branch chat already exists.`
              : `The branch ${branch} already exists. Send again to use a new branch.`,
          },
        });
      } finally {
        uuid.mock.restore();
        syncBuiltinESMExports();
      }
      assert.equal(
        await gitOutput(repo, "branch", "--list", existing),
        existing,
      );
    },
  );
}

test("a count mismatch after stop answers 409 and allows a retry with the new count", async (t) => {
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = await call("POST", "/chats", {
    permissionMode: "ask",
    text: "hi",
    folder: repo,
    worktree: true,
    trustFolder: true,
  });
  assert.equal(result.status, 200);
  const { id, folder } = result.json as { id: string; folder: string };
  const route = "/chats/" + id;
  fs.writeFileSync(path.join(folder, "first"), "save");
  const stopStream = streamSvc.chatStreamTools.stopStream;
  const mock = t.mock.method(
    streamSvc.chatStreamTools,
    "stopStream",
    async (key: string) => {
      await stopStream(key);
      fs.writeFileSync(path.join(folder, "second"), "save");
    },
  );
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=1"), {
    status: 409,
    json: { error: "worktree-dirty", changed: 2 },
  });
  mock.mock.restore();
  assert.equal((await call("GET", route)).status, 200);
  assert.equal(fs.readFileSync(path.join(folder, "second"), "utf8"), "save");
  assert.deepEqual(await call("DELETE", route + "?worktree=remove&discard=2"), {
    status: 200,
    json: { worktree: "removed" },
  });
  assert.equal(fs.existsSync(folder), false);
});
