import fsp from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_BOARD_KEY,
  identifierPrefix,
} from "../../../shared/board-key.js";
import type {
  BoardDeletePreview,
  BoardDeleteResult,
  BoardKey,
  Card,
} from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { BoardConflictError, BoardNotFoundError } from "../domain/errors.js";
import { ATTACHMENTS_DIR, attachmentsDir } from "../infra/paths.js";
import {
  assertNoSessionsRunning,
  getBoard,
  resolveBoard,
  whileBoardDeleting,
} from "./boards.js";
import { dirtyRepos, removeWorkspaceFiles } from "./cleanup.js";
import { worktreePath } from "../domain/workspace-paths.js";

const COPY = {
  "default-board": "Select a board that is not the default board to delete.",
  "board-not-archived": "Archive the board before you delete it.",
  "dirty-workspaces":
    "Commit or discard the changes in these folders, or keep the folders, then delete the board again.",
  "workspace-remove-failed":
    "Remove these folders by hand, then delete the board again.",
  "board-changed": "The cards on this board changed. Delete the board again.",
} as const;

interface Workspace {
  workspacePath: string;
  repoPaths: string[];
}

/** The facts the delete dialog shows before the user confirms. */
export async function boardDeletePreview(
  key: BoardKey,
): Promise<BoardDeletePreview> {
  const board = resolveBoard(key);
  const cards = store.listCards(key);
  const linearTeamKeys = new Set(board.linearTeamKeys);
  for (const card of cards) {
    if ((card.source ?? "linear") === "linear")
      linearTeamKeys.add(identifierPrefix(card.identifier));
  }
  return {
    key,
    name: board.name,
    cardCount: cards.length,
    workspaceFolders: (
      await removableWorkspaces([...cards, ...archivedCards(key)])
    ).map((w) => w.workspacePath),
    linearTeamKeys: [...linearTeamKeys].sort(),
  };
}

/** The card snapshots of the archived groups of the board. */
function archivedCards(key: BoardKey): Card[] {
  return store.listArchive(key).map((row) => row.card);
}

/**
 * Delete an archived board, its cards, its archived groups, their history and their attachments (D4).
 *
 * @remarks Workspace folders go only when `deleteWorkspaceFolders` is set, and every folder passes the
 * dirty preflight before the first one is removed. A failed removal or a store refusal after that
 * keeps the board and its cards, but the folders already removed stay removed. The board holds the
 * `board-deleting` mark and its archived groups hold the cleanup mark for the whole call, so no
 * restore or start can change the board in between.
 */
export async function deleteBoard(
  key: BoardKey,
  opts: { deleteWorkspaceFolders: boolean },
): Promise<BoardDeleteResult> {
  const board = resolveBoard(key);
  if (key === DEFAULT_BOARD_KEY) {
    throw new BoardConflictError("default-board", COPY["default-board"]);
  }
  if (!board.archived) {
    throw new BoardConflictError(
      "board-not-archived",
      COPY["board-not-archived"],
    );
  }
  return whileBoardDeleting(key, async () => {
    assertNoSessionsRunning(key);
    const cards = store.listCards(key);
    const groups = store
      .listArchive(key)
      .filter((row) => !store.isCleaningUp(row.id));
    for (const row of groups) store.beginCleanup(row.id);
    try {
      const removedFolders = opts.deleteWorkspaceFolders
        ? await removeFolders(
            await removableWorkspaces([
              ...cards,
              ...groups.map((row) => row.card),
            ]),
          )
        : [];
      const result = await store.deleteBoard(
        key,
        cards.map((c) => c.id),
      );
      if (!result.ok) {
        if (result.reason === "unknown-board") {
          throw new BoardNotFoundError("unknown-board");
        }
        if (result.reason === "sessions-running") {
          assertNoSessionsRunning(key);
          throw new BoardConflictError("sessions-running");
        }
        throw new BoardConflictError(result.reason, COPY[result.reason]);
      }
      await removeAttachments([
        ...result.cards.map((c) => c.id),
        ...groups.flatMap((row) => [row.id, ...row.members.map((m) => m.id)]),
      ]);
      return { key, deletedCards: result.cards.length, removedFolders };
    } finally {
      for (const row of groups) store.endCleanup(row.id);
    }
  });
}

async function removeFolders(workspaces: Workspace[]): Promise<string[]> {
  const dirty: string[] = [];
  for (const w of workspaces) {
    const { blocked, nonOrphanError } = await dirtyRepos(
      w.workspacePath,
      w.repoPaths,
    );
    if (blocked.length > 0 || nonOrphanError) dirty.push(w.workspacePath);
  }
  if (dirty.length > 0) {
    throw new BoardConflictError("dirty-workspaces", COPY["dirty-workspaces"], {
      folders: dirty,
    });
  }
  const failed: string[] = [];
  for (const w of workspaces) {
    const { failures } = await removeWorkspaceFiles(
      w.workspacePath,
      w.repoPaths,
    );
    if (failures.length > 0) failed.push(w.workspacePath);
  }
  if (failed.length > 0) {
    throw new BoardConflictError(
      "workspace-remove-failed",
      COPY["workspace-remove-failed"],
      { folders: failed },
    );
  }
  return workspaces.map((w) => w.workspacePath);
}

/**
 * Remove the attachment folders of the given card ids.
 *
 * @remarks An id that still resolves to a live card is kept: an archived group lists members that
 * can be live again, also on another board after a move.
 */
async function removeAttachments(ids: string[]): Promise<void> {
  const results = await Promise.allSettled(
    [...new Set(ids)]
      .filter((id) => store.getCard(id) === undefined)
      .map((id) => attachmentsDir(id))
      .filter((dir) => path.dirname(dir) === ATTACHMENTS_DIR)
      .map((dir) => fsp.rm(dir, { recursive: true, force: true })),
  );
  for (const r of results) {
    if (r.status === "rejected")
      console.warn("[board-delete] attachment folder kept:", r.reason);
  }
}

/**
 * The distinct stored workspace folders of the cards, with their repositories, that are safe to remove.
 *
 * @remarks A folder is kept when it is gone, holds a `.git` entry, or is or holds a repository or
 * a sessions folder that a board or a session names, so a remove can never take a repository.
 */
async function removableWorkspaces(cards: Card[]): Promise<Workspace[]> {
  const byPath = new Map<string, Set<string>>();
  for (const card of cards) {
    const records = card.sessions?.length ? card.sessions : [card];
    for (const s of records) {
      if (!s.workspacePath) continue;
      const repos = byPath.get(s.workspacePath) ?? new Set<string>();
      for (const repo of s.workspace?.repos ?? []) repos.add(repo.path);
      byPath.set(s.workspacePath, repos);
    }
  }
  const kept = protectedPaths([...byPath.values()].flatMap((r) => [...r]));
  const out: Workspace[] = [];
  for (const [workspacePath, repos] of byPath) {
    if (await isRemovable(workspacePath, [...repos], kept)) {
      out.push({ workspacePath, repoPaths: [...repos] });
    }
  }
  return out;
}

function protectedPaths(sessionRepos: string[]): string[] {
  const paths = [...sessionRepos];
  for (const { key } of store.listBoards()) {
    const view = getBoard(key);
    if (view.workspaceRoot) paths.push(view.workspaceRoot);
    paths.push(...view.repositories.map((r) => r.path));
  }
  return paths.map((p) => path.resolve(p));
}

/**
 * True when the folder exists and nothing in it is a git checkout that the dirty preflight cannot see.
 *
 * @remarks The preflight probes only the worktrees of the stored repositories, so a `.git` entry in
 * the folder or in a child that no stored repository names keeps the folder.
 */
async function isRemovable(
  folder: string,
  repoPaths: string[],
  kept: string[],
): Promise<boolean> {
  if (!path.isAbsolute(folder)) return false;
  const dir = path.resolve(folder);
  if (dir === path.parse(dir).root) return false;
  if (kept.some((p) => p === dir || p.startsWith(dir + path.sep))) {
    return false;
  }
  const entries = await fsp
    .readdir(dir, { withFileTypes: true })
    .catch(() => null);
  if (entries === null || (await hasGit(dir))) return false;
  const probed = new Set(repoPaths.map((r) => worktreePath(dir, r)));
  for (const entry of entries) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory() && !probed.has(child) && (await hasGit(child))) {
      return false;
    }
  }
  return true;
}

function hasGit(dir: string): Promise<boolean> {
  return fsp.access(path.join(dir, ".git")).then(
    () => true,
    () => false,
  );
}
