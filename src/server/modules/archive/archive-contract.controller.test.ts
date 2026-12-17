import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { isolateEnv } from "../../test-support/fixtures.js";
import { startedGroup } from "../../test-support/group-fixtures.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { openBoardDb } = await import("../../store/board-db.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "" });
const express = (await import("express")).default;
const { archiveRouter } = await import("./archive.controller.js");
const { unwindGroup } = await import("./unwind.service.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");
const { tempRepoWithWorkspace, addWorktree, gitOutput } =
  await import("../../test-support/git-fixtures.js");

const app = express();
app.use("/api", express.json(), archiveRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

/**
 * Send one request to the archive router and return the status and the raw body text.
 */
async function call(
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const res = await fetch(base + route, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * Start a group and unwind it through the service, so the archive holds its row.
 */
async function archivedGroup(opts?: Parameters<typeof startedGroup>[1]) {
  const made = await startedGroup(store, opts);
  assert.equal((await unwindGroup(made.g.id, "todo")).ok, true);
  return made;
}

/**
 * Archive a group that owns one real worktree in a temporary folder.
 */
async function archivedGroupWithWorktree() {
  const { root, repo, ws } = await tempRepoWithWorkspace();
  const made = await startedGroup(store, {
    workspacePath: ws,
    repos: [{ path: repo, base: "main" }],
  });
  await addWorktree(repo, ws, made.g.id);
  assert.equal((await unwindGroup(made.g.id, "todo")).ok, true);
  return { ...made, root, repo, ws };
}

test("GET /archive answers 200 with the redacted rows of the default board", async () => {
  const { g, a, b } = await archivedGroup();
  const row = store.getArchived(g.id)!;
  const res = await call("GET", "/archive");
  assert.equal(res.status, 200);
  assert.equal(
    res.text,
    JSON.stringify({
      archived: [
        {
          id: g.id,
          identifier: g.identifier,
          title: g.title,
          archivedAt: row.archivedAt,
          destination: "todo",
          members: [
            { id: a.id, identifier: a.identifier },
            { id: b.id, identifier: b.identifier },
          ],
        },
      ],
    }),
  );
  assert.deepEqual((await call("GET", "/archive?board=LOCAL")).text, res.text);
});

test("GET /archive answers 400 invalid-board for a malformed or repeated board", async () => {
  for (const query of ["?board=bad%20key", "?board=LOCAL&board=LOCAL"]) {
    assert.deepEqual(await call("GET", `/archive${query}`), {
      status: 400,
      text: '{"error":"invalid-board","code":"invalid-board"}',
    });
  }
});

test("GET /archive answers 404 unknown-board for a board that does not exist", async () => {
  assert.deepEqual(await call("GET", "/archive?board=NOPE"), {
    status: 404,
    text: '{"error":"unknown-board","code":"unknown-board"}',
  });
});

test("POST /archive/:id/restore answers 404 for an unknown archive id", async () => {
  assert.deepEqual(await call("POST", "/archive/GROUP-none/restore"), {
    status: 404,
    text: '{"error":"unknown archive id"}',
  });
});

test("POST /archive/:id/restore answers 409 with the blocker when a member moved", async () => {
  const { g, a } = await archivedGroup();
  await store.moveCardManual(a.id, "inbox");
  assert.deepEqual(await call("POST", `/archive/${g.id}/restore`), {
    status: 409,
    text: JSON.stringify({ error: `${a.identifier} moved to inbox` }),
  });
  assert.notEqual(store.getArchived(g.id), undefined);
});

test("POST /archive/:id/restore answers 409 delete in progress while a delete holds the row", async () => {
  const { g } = await archivedGroup();
  store.beginCleanup(g.id);
  try {
    assert.deepEqual(await call("POST", `/archive/${g.id}/restore`), {
      status: 409,
      text: '{"error":"delete in progress"}',
    });
  } finally {
    store.endCleanup(g.id);
  }
});

test("POST /archive/:id/restore answers 200 with the group id and restores to Needs Input without a live session", async () => {
  const { g } = await archivedGroup();
  assert.deepEqual(await call("POST", `/archive/${g.id}/restore`), {
    status: 200,
    text: JSON.stringify({ restored: g.id }),
  });
  assert.equal(store.getCard(g.id)?.column, "needs_input");
  assert.equal(store.getArchived(g.id), undefined);
});

test("DELETE /archive/:id answers 404 for an unknown archive id with any body", async () => {
  for (const body of [undefined, {}, [], { force: true }]) {
    assert.deepEqual(await call("DELETE", "/archive/GROUP-none", body), {
      status: 404,
      text: '{"error":"unknown archive id"}',
    });
  }
});

test("DELETE /archive/:id answers 404 when the row vanishes before the final drop", async (t) => {
  const { g } = await archivedGroup();
  t.mock.method(store, "deleteArchived", () => Promise.resolve(false));
  assert.deepEqual(await call("DELETE", `/archive/${g.id}`, { force: true }), {
    status: 404,
    text: '{"error":"unknown archive id"}',
  });
});

test("DELETE /archive/:id answers 409 back on the board with blocked false for a live group", async () => {
  const { g } = await archivedGroup();
  const row = structuredClone(store.getArchived(g.id)!);
  assert.equal((await call("POST", `/archive/${g.id}/restore`)).status, 200);
  openBoardDb().upsertArchive(row);
  try {
    assert.deepEqual(
      await call("DELETE", `/archive/${g.id}`, { force: true }),
      {
        status: 409,
        text: '{"error":"this group is back on the board","blocked":false}',
      },
    );
  } finally {
    openBoardDb().deleteArchive(g.id);
  }
});

test("DELETE /archive/:id answers 409 in flight with blocked false while another delete holds the row", async () => {
  const { g } = await archivedGroup();
  store.beginCleanup(g.id);
  try {
    assert.deepEqual(
      await call("DELETE", `/archive/${g.id}`, { force: true }),
      {
        status: 409,
        text: '{"error":"a delete is already in flight for this group","blocked":false}',
      },
    );
  } finally {
    store.endCleanup(g.id);
  }
});

test("DELETE /archive/:id answers 409 blocked with the dirty reason unless force is boolean true", async () => {
  const { g, root, ws } = await archivedGroupWithWorktree();
  try {
    fs.writeFileSync(path.join(ws, "repo", "wip.txt"), "unsaved");
    for (const body of [undefined, {}, [], { force: "true" }, { force: 1 }]) {
      assert.deepEqual(
        await call("DELETE", `/archive/${g.id}`, body),
        {
          status: 409,
          text: '{"error":"repo: 1 uncommitted change","blocked":true}',
        },
        JSON.stringify(body),
      );
    }
    assert.equal(fs.existsSync(path.join(ws, "repo", "wip.txt")), true);
    assert.equal(
      store.getArchived(g.id)?.deleteBlocked,
      "repo: 1 uncommitted change",
    );
    const listed = JSON.parse((await call("GET", "/archive")).text) as {
      archived: { id: string; deleteBlocked?: string }[];
    };
    assert.equal(
      listed.archived.find((r) => r.id === g.id)?.deleteBlocked,
      "repo: 1 uncommitted change",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("DELETE /archive/:id answers 409 delete refused when the row carries no reason", async (t) => {
  const { g, root, ws } = await archivedGroupWithWorktree();
  try {
    fs.writeFileSync(path.join(ws, "repo", "wip.txt"), "unsaved");
    const real = store.getArchived.bind(store);
    let reads = 0;
    t.mock.method(store, "getArchived", (id: string) => {
      const row = real(id);
      reads += 1;
      return reads > 1 && row ? { ...row, deleteBlocked: undefined } : row;
    });
    assert.deepEqual(await call("DELETE", `/archive/${g.id}`, {}), {
      status: 409,
      text: '{"error":"delete refused","blocked":true}',
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("DELETE /archive/:id answers 409 with the cleanup failure and blocked false when the folder cannot be removed", async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-archive-ct-"));
  const ws = path.join(parent, "ws");
  fs.mkdirSync(ws);
  try {
    const { g } = await archivedGroup({ workspacePath: ws });
    fs.chmodSync(parent, 0o555);
    assert.deepEqual(
      await call("DELETE", `/archive/${g.id}`, { force: true }),
      {
        status: 409,
        text: '{"error":"Cleanup incomplete: workspace folder","blocked":false}',
      },
    );
    assert.equal(
      store.getArchived(g.id)?.deleteBlocked,
      "Cleanup incomplete: workspace folder",
    );
  } finally {
    fs.chmodSync(parent, 0o755);
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test("DELETE /archive/:id answers 200, removes the worktree and the folder, drops the row and keeps the branch", async () => {
  const { g, root, repo, ws } = await archivedGroupWithWorktree();
  try {
    assert.deepEqual(await call("DELETE", `/archive/${g.id}`, {}), {
      status: 200,
      text: JSON.stringify({ deleted: g.id }),
    });
    assert.equal(fs.existsSync(ws), false);
    assert.equal(store.getArchived(g.id), undefined);
    assert.equal(
      await gitOutput(repo, "branch", "--list", g.id),
      g.id,
      "the branch survives the delete",
    );
    assert.equal(
      (await call("DELETE", `/archive/${g.id}`, {})).status,
      404,
      "a second delete finds no row",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
