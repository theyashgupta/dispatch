import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import {
  addWorktree,
  tempRepoWithWorkspace,
} from "../../test-support/git-fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../../shared/board-key.js";
import type { BoardKey, Card, Config } from "../../../shared/types.js";

const env = isolateEnv();
installFakeTmux(env);
const { BOARD_DB_PATH } = await import("../../store/board-db.js");
const { store } = await import("../../store/board.store.js");
const { boardDeletePreview, deleteBoard } = await import("./board-delete.js");
const { restoreBoard } = await import("./boards.js");
const { moveCardToBoard } = await import("./card-board-move.js");
const { commitCardStart, sessionStarter, startSession } =
  await import("./start-session.js");
const { HttpError } = await import("../../shared/errors/index.js");
const { attachmentsDir } = await import("../../shared/config/index.js");
await store.load();

const roots: string[] = [];
const raw = new DatabaseSync(BOARD_DB_PATH);
after(() => {
  raw.close();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  env.cleanup();
});

async function board(
  value: string,
  opts: { archived?: boolean; linearTeamKeys?: string[] } = {},
): Promise<BoardKey> {
  const k = parseBoardKey(value) as BoardKey;
  await store.createBoard({
    key: k,
    name: `${value} board`,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: opts.linearTeamKeys ?? [],
  });
  if (opts.archived !== false) await store.setBoardArchived(k, true);
  return k;
}

async function withSession(
  card: Card,
  workspacePath: string,
  repos: string[] = [],
): Promise<void> {
  await store.completeStart(card.id, undefined, {
    workspacePath,
    branch: path.basename(workspacePath),
  });
  await store.setCardWorkspace(card.id, {
    folder: workspacePath,
    repos: repos.map((p) => ({ path: p, base: "main" })),
  });
}

async function refused(
  run: () => Promise<unknown>,
): Promise<{ status: number; code: string; details: unknown }> {
  try {
    await run();
  } catch (err) {
    assert.ok(err instanceof HttpError);
    return { status: err.status, code: err.code, details: err.details };
  }
  assert.fail("the call did not refuse");
}

async function gitFixture(): Promise<{ repo: string; ws: string }> {
  const fixture = await tempRepoWithWorkspace();
  roots.push(fixture.root);
  return fixture;
}

void test("the preview counts every card, lists existing workspace folders once and names the Linear team keys", async () => {
  const PREV = await board("PREV", { archived: false, linearTeamKeys: ["PV"] });
  const a = await store.createLocalCard(PREV, "a", "");
  const b = await store.createLocalCard(PREV, "b", "");
  const group = await store.createGroupCard(PREV, "group", [a.id, b.id]);
  assert.ok(group.ok);
  const lone = await store.createLocalCard(PREV, "lone", "");
  const { repo, ws } = await gitFixture();
  await withSession(group.card, ws, [repo]);
  await withSession(lone, path.join(env.root, "missing-folder"));
  const twin = await store.createLocalCard(PREV, "same folder", "");
  await withSession(twin, ws, [repo]);

  const preview = await boardDeletePreview(PREV);
  assert.equal(preview.key, PREV);
  assert.equal(preview.name, "PREV board");
  assert.equal(preview.cardCount, 5);
  assert.deepEqual(preview.workspaceFolders, [ws]);
  assert.deepEqual(preview.linearTeamKeys, ["PV"]);
});

void test("a folder that is a repository or holds a registered repository is never listed", async () => {
  const REPO = await board("REPO", { archived: false });
  const { repo } = await gitFixture();
  const card = await store.createLocalCard(REPO, "repo as folder", "");
  await withSession(card, repo, [repo]);
  const parent = await store.createLocalCard(REPO, "parent folder", "");
  await withSession(parent, path.dirname(repo), [repo]);
  assert.deepEqual((await boardDeletePreview(REPO)).workspaceFolders, []);
});

void test("a folder that holds a worktree no stored repository names is kept, also when it is dirty", async () => {
  const LEGACY = await board("LEGACY", { archived: false });
  const card = await store.createLocalCard(LEGACY, "no selection", "");
  const { repo, ws } = await gitFixture();
  const worktree = await addWorktree(repo, ws, "legacy-branch");
  fs.writeFileSync(path.join(worktree, "wip.txt"), "uncommitted\n");
  await store.completeStart(card.id, undefined, {
    workspacePath: ws,
    branch: "legacy-branch",
  });
  assert.deepEqual((await boardDeletePreview(LEGACY)).workspaceFolders, []);
  await store.setBoardArchived(LEGACY, true);
  const result = await deleteBoard(LEGACY, { deleteWorkspaceFolders: true });
  assert.deepEqual(result.removedFolders, []);
  assert.ok(fs.existsSync(path.join(worktree, "wip.txt")));
});

void test("a sibling session that still runs blocks the delete with the archive text", async () => {
  const SIB = await board("SIB", { archived: false });
  const card = await store.createLocalCard(SIB, "two sessions", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: "/nowhere/sib",
    branch: "sib",
  });
  const live = store.getCard(card.id)!;
  live.sessions!.push({
    id: "sibling",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    tmuxSession: "dsp-sib-2",
  });
  await store.setBoardArchived(SIB, true);
  const running = await refused(() =>
    deleteBoard(SIB, { deleteWorkspaceFolders: false }),
  );
  assert.equal(running.code, "Stop the 1 running session first.");
  assert.ok(store.getBoard(SIB));
});

void test("a delete refuses the default board, an open board, a live session and an unknown board", async () => {
  const lb = await refused(() =>
    deleteBoard(DEFAULT_BOARD_KEY, { deleteWorkspaceFolders: false }),
  );
  assert.equal(lb.status, 409);
  assert.deepEqual(lb.details, { code: "default-board" });

  const OPEN = await board("OPEN", { archived: false });
  const open = await refused(() =>
    deleteBoard(OPEN, { deleteWorkspaceFolders: false }),
  );
  assert.equal(open.status, 409);
  assert.equal(open.code, "Archive the board before you delete it.");

  const LIVE = await board("LIVE", { archived: false });
  const live = await store.createLocalCard(LIVE, "live", "");
  await store.completeStart(live.id, undefined, {
    workspacePath: "/nowhere/live",
    branch: "live",
    tmuxSession: "dsp-live",
  });
  await store.setBoardArchived(LIVE, true);
  const running = await refused(() =>
    deleteBoard(LIVE, { deleteWorkspaceFolders: false }),
  );
  assert.equal(running.status, 409);
  assert.equal(running.code, "Stop the 1 running session first.");
  assert.deepEqual(running.details, { code: "sessions-running", running: 1 });

  const unknown = await refused(() =>
    deleteBoard(parseBoardKey("ZZZZ")!, { deleteWorkspaceFolders: false }),
  );
  assert.equal(unknown.status, 404);
  assert.equal(unknown.code, "unknown-board");
});

void test("a delete without the folder option keeps the folders and removes the cards and their attachments", async () => {
  const KEEPF = await board("KEEPF", { archived: false });
  const card = await store.createLocalCard(KEEPF, "kept folder", "");
  const { repo, ws } = await gitFixture();
  await addWorktree(repo, ws, "keepf-branch");
  await withSession(card, ws, [repo]);
  fs.mkdirSync(attachmentsDir(card.id), { recursive: true });
  fs.writeFileSync(path.join(attachmentsDir(card.id), "a.png"), "x");
  const otherBoardCard = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "untouched",
    "",
  );
  fs.mkdirSync(attachmentsDir(otherBoardCard.id), { recursive: true });
  await store.setBoardArchived(KEEPF, true);

  const result = await deleteBoard(KEEPF, { deleteWorkspaceFolders: false });
  assert.deepEqual(result, { key: KEEPF, deletedCards: 1, removedFolders: [] });
  assert.ok(fs.existsSync(path.join(ws, "repo")));
  assert.equal(fs.existsSync(attachmentsDir(card.id)), false);
  assert.ok(fs.existsSync(attachmentsDir(otherBoardCard.id)));
  assert.equal(store.getCard(card.id), undefined);

  const again = await refused(() =>
    deleteBoard(KEEPF, { deleteWorkspaceFolders: false }),
  );
  assert.equal(again.status, 404);
  assert.equal(again.code, "unknown-board");
});

void test("a dirty folder refuses the delete with the folder list and changes nothing", async () => {
  const DIRTY = await board("DIRTY", { archived: false });
  const clean = await store.createLocalCard(DIRTY, "clean", "");
  const dirty = await store.createLocalCard(DIRTY, "dirty", "");
  const one = await gitFixture();
  await addWorktree(one.repo, one.ws, "clean-branch");
  await withSession(clean, one.ws, [one.repo]);
  const two = await gitFixture();
  const worktree = await addWorktree(two.repo, two.ws, "dirty-branch");
  fs.writeFileSync(path.join(worktree, "wip.txt"), "uncommitted\n");
  await withSession(dirty, two.ws, [two.repo]);
  await store.setBoardArchived(DIRTY, true);

  const refusal = await refused(() =>
    deleteBoard(DIRTY, { deleteWorkspaceFolders: true }),
  );
  assert.equal(refusal.status, 409);
  assert.deepEqual(refusal.details, {
    code: "dirty-workspaces",
    folders: [two.ws],
  });
  assert.ok(store.getBoard(DIRTY));
  assert.ok(store.getCard(clean.id));
  assert.ok(fs.existsSync(path.join(one.ws, "repo")));
  assert.ok(fs.existsSync(worktree));
});

void test("a delete with the folder option removes the clean folders and keeps the repositories", async () => {
  const WIPE = await board("WIPE", { archived: false });
  const card = await store.createLocalCard(WIPE, "wipe", "");
  const { repo, ws } = await gitFixture();
  await addWorktree(repo, ws, "wipe-branch");
  await withSession(card, ws, [repo]);
  await store.setBoardArchived(WIPE, true);

  const result = await deleteBoard(WIPE, { deleteWorkspaceFolders: true });
  assert.deepEqual(result, {
    key: WIPE,
    deletedCards: 1,
    removedFolders: [ws],
  });
  assert.equal(fs.existsSync(ws), false);
  assert.ok(fs.existsSync(path.join(repo, ".git")));
  assert.ok(fs.existsSync(path.join(repo, "README.md")));
  assert.equal(store.getBoard(WIPE), undefined);
});

async function boardWithCleanFolder(
  value: string,
): Promise<{ key: BoardKey; card: Card; ws: string }> {
  const key = await board(value, { archived: false });
  const card = await store.createLocalCard(key, value, "");
  const { repo, ws } = await gitFixture();
  await addWorktree(repo, ws, `${value.toLowerCase()}-branch`);
  await withSession(card, ws, [repo]);
  await store.setBoardArchived(key, true);
  return { key, card, ws };
}

void test("a running delete refuses a restore, a start and a second delete of the board, and releases the board when it ends", async () => {
  const { key: HOLD, card } = await boardWithCleanFolder("HOLD");
  const starts: string[] = [];
  const realStart = sessionStarter.start;
  sessionStarter.start = (id) => {
    starts.push(id);
    return Promise.resolve();
  };
  try {
    const running = deleteBoard(HOLD, { deleteWorkspaceFolders: true });
    const attempts = [
      refused(() => restoreBoard(HOLD)),
      refused(() =>
        commitCardStart(card.id, {} as Config, { extraDirection: "" }),
      ),
      refused(() => deleteBoard(HOLD, { deleteWorkspaceFolders: false })),
      refused(() => moveCardToBoard(card.id, DEFAULT_BOARD_KEY)),
    ];
    void startSession(card.id, "", {} as Config);
    assert.equal(store.isStarting(card.id), false);
    for (const attempt of await Promise.all(attempts)) {
      assert.equal(attempt.status, 409);
      assert.equal(
        attempt.code,
        "Wait until the delete of this board is complete.",
      );
      assert.deepEqual(attempt.details, { code: "board-deleting" });
    }
    assert.equal((await running).deletedCards, 1);
    assert.deepEqual(starts, []);
  } finally {
    sessionStarter.start = realStart;
  }
  const gone = await refused(() => restoreBoard(HOLD));
  assert.equal(gone.status, 404);
});

void test("a refused delete releases the board", async () => {
  const OPENED = await board("OPENED", { archived: false });
  const live = await store.createLocalCard(OPENED, "live", "");
  await store.completeStart(live.id, undefined, {
    workspacePath: "/nowhere/opened",
    branch: "opened",
    tmuxSession: "dsp-opened",
  });
  await store.setBoardArchived(OPENED, true);
  await refused(() => deleteBoard(OPENED, { deleteWorkspaceFolders: false }));
  assert.equal((await restoreBoard(OPENED)).archived, false);
});

function insertArchivedGroup(
  key: BoardKey,
  id: string,
  extra: { members?: { id: string; identifier: string }[]; card?: object } = {},
): void {
  const row = {
    id,
    identifier: id,
    title: "archived group",
    archivedAt: "2026-12-01T00:00:00.000Z",
    destination: "todo",
    boardKey: key,
    members: extra.members ?? [],
    card: { id, identifier: id, boardKey: key, column: "todo", ...extra.card },
  };
  raw
    .prepare(
      "INSERT INTO archive (id, data, archived_at, board_key) VALUES (?, ?, ?, ?)",
    )
    .run(id, JSON.stringify(row), row.archivedAt, key);
}

void test("an archived group of the board cannot come back while the delete runs", async () => {
  const { key: BACK } = await boardWithCleanFolder("BACK");
  insertArchivedGroup(BACK, "BACK-900");
  const running = deleteBoard(BACK, { deleteWorkspaceFolders: true });
  const restore = await store.restoreGroup("BACK-900");
  assert.deepEqual(restore, {
    ok: false,
    status: 409,
    reason: "delete in progress",
  });
  assert.equal((await running).deletedCards, 1);
  assert.equal(store.getCard("BACK-900"), undefined);
  assert.equal(store.isCleaningUp("BACK-900"), false);
});

void test("the archived groups of the board give their folders to the preview and the removal, and lose their attachments", async () => {
  const ARCH = await board("ARCH", { archived: false });
  const { repo, ws } = await gitFixture();
  await addWorktree(repo, ws, "arch-branch");
  const elsewhere = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "member now on another board",
    "",
  );
  insertArchivedGroup(ARCH, "ARCH-900", {
    members: [
      { id: "ARCH-901", identifier: "ARCH-901" },
      { id: elsewhere.id, identifier: elsewhere.identifier },
    ],
    card: {
      sessions: [
        {
          id: "s1",
          workspacePath: ws,
          workspace: { folder: ws, repos: [{ path: repo, base: "main" }] },
        },
      ],
    },
  });
  for (const id of ["ARCH-900", "ARCH-901", elsewhere.id]) {
    fs.mkdirSync(attachmentsDir(id), { recursive: true });
  }
  await store.setBoardArchived(ARCH, true);

  const preview = await boardDeletePreview(ARCH);
  assert.equal(preview.cardCount, 0);
  assert.deepEqual(preview.workspaceFolders, [ws]);

  const result = await deleteBoard(ARCH, { deleteWorkspaceFolders: true });
  assert.deepEqual(result.removedFolders, [ws]);
  assert.equal(fs.existsSync(ws), false);
  assert.ok(fs.existsSync(path.join(repo, ".git")));
  assert.equal(fs.existsSync(attachmentsDir("ARCH-900")), false);
  assert.equal(fs.existsSync(attachmentsDir("ARCH-901")), false);
  assert.ok(fs.existsSync(attachmentsDir(elsewhere.id)));
});
