import fsp from "node:fs/promises";
import path from "node:path";
import type { Board, BoardKey } from "../../../shared/types.js";
import {
  commitEmpty,
  currentBranch,
  initMainRepository,
  isRepositoryTop,
  revParseVerify,
} from "../../shared/git/index.js";
import {
  boardRefusal,
  getBoard,
  repositoryEntry,
  resolveBoardForCreate,
  updateBoard,
} from "./boards.js";

function gitFailure(err: unknown) {
  const stderr = (err as { stderr?: unknown }).stderr;
  const detail = typeof stderr === "string" ? stderr.trim() : "";
  return boardRefusal(
    "git-init-failed",
    detail === "" ? undefined : { detail },
  );
}

/**
 * Make a local git repository for a board and add it to the board.
 *
 * @remarks Use the lowercase key as a subfolder so Git does not list session folders as
 * untracked. Keep the current branch of an existing repository (none for a detached HEAD) and add
 * an empty commit only if it has no commits. Do not use the network.
 */
export async function initBoardRepository(key: BoardKey): Promise<Board> {
  resolveBoardForCreate(key);
  const board = getBoard(key);
  if (board.workspaceRoot === null) throw boardRefusal("no-workspaces-root");
  const target = path.join(board.workspaceRoot, key.toLowerCase());
  let baseBranch: string | null;
  try {
    await fsp.mkdir(target, { recursive: true });
    if (!(await isRepositoryTop(target))) await initMainRepository(target);
    if (!(await revParseVerify(target, "HEAD"))) await commitEmpty(target);
    const branch = await currentBranch(target);
    baseBranch = branch === "HEAD" ? null : branch;
  } catch (err) {
    throw gitFailure(err);
  }
  const fresh = getBoard(key);
  if (fresh.repositories.some((repo) => repo.path === target)) return fresh;
  const known = new Map(fresh.repositories.map((repo) => [repo.path, repo]));
  return updateBoard(
    key,
    { repositories: [...known.values(), repositoryEntry(target, baseBranch)] },
    target,
  );
}
