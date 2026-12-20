import fsp from "node:fs/promises";
import { prKey } from "../../../shared/pr-rows.js";
import type { Board, BoardKey, PrDetail } from "../../../shared/types.js";
import { gitCommonDir, isMainCheckout } from "../../shared/git/index.js";
import { fetchGithubPr } from "../../adapters/source-gateway.js";
import { boardRepository } from "../../store/board-repository.js";
import { getOrchestrationConfig } from "../../shared/config/index.js";
import { listBoards } from "./boards.js";
import { githubRepoAt } from "./github-repos.js";
import { resolveGithubToken } from "./github-token.js";
import { discoverRepos } from "./workspaces.js";

export class GithubNotConnected extends Error {
  constructor() {
    super("no GitHub credential is available");
    this.name = "GithubNotConnected";
  }
}

/**
 * Resolve the token for a pull request call, refusing while the GitHub source is disconnected.
 *
 * @remarks Connect is the user's consent to talk to GitHub, so a Vault token or gh login alone is
 * not enough.
 */
export async function githubToken(): Promise<string> {
  if (getOrchestrationConfig()?.sources?.github?.enabled !== true) {
    throw new GithubNotConnected();
  }
  const credential = await resolveGithubToken();
  if (!credential) throw new GithubNotConnected();
  return credential.token;
}

export const githubDetailTools = {
  token: githubToken,
  fetchPr: fetchGithubPr,
  resolveItem: (id: string, state: "merged" | "closed") =>
    boardRepository.resolveItem(id, state),
};

/**
 * Read one pull request's detail with the current GitHub credential.
 *
 * @remarks A merged or closed answer also resolves the list row, so the counts and a row a card
 * holds learn a merge made on GitHub before the poller does. A failed write only logs.
 */
export async function getPullRequest(
  owner: string,
  repo: string,
  number: number,
): Promise<PrDetail> {
  const detail = await githubDetailTools.fetchPr(
    await githubDetailTools.token(),
    owner,
    repo,
    number,
  );
  if (detail.state !== "open") {
    await githubDetailTools
      .resolveItem(prKey(owner, repo, number), detail.state)
      .catch((err: unknown) => {
        console.warn(
          `[github] resolve after detail read: ${(err as Error).message}`,
        );
      });
  }
  return detail;
}

export interface BoardClone {
  path: string;
  boardKey: BoardKey;
  workspaceRoot: string | null;
}

/**
 * Every repository under the workspace folders of the open boards that `keep` accepts, in board order.
 *
 * @remarks On the default board the workspace folders are parent folders, so each folder is swept
 * with `discoverRepos` at depth 1. A repository on two boards is listed once per board.
 */
export async function discoverBoardRepos(
  keep: (board: Board) => boolean = () => true,
): Promise<BoardClone[]> {
  const { boards } = await listBoards(() => Promise.resolve(null));
  const found: BoardClone[] = [];
  for (const board of boards) {
    if (board.archived || !keep(board)) continue;
    for (const folder of board.repositories) {
      for (const repo of await discoverRepos(folder.path)) {
        found.push({
          path: repo.path,
          boardKey: board.key,
          workspaceRoot: board.workspaceRoot,
        });
      }
    }
  }
  return found;
}

/**
 * The local clones of the GitHub repository `repo` on the open boards, one per git repository.
 *
 * @remarks The comparison ignores case because GitHub names are case-insensitive. A worktree in a
 * swept folder has the same origin as its clone, so clones are told apart by git common dir and
 * the main checkout wins over a worktree of it.
 */
export async function findClones(repo: string): Promise<BoardClone[]> {
  const wanted = repo.toLowerCase();
  const byCommonDir = new Map<string, BoardClone>();
  for (const clone of await discoverBoardRepos()) {
    if ((await githubRepoAt(clone.path))?.toLowerCase() !== wanted) continue;
    const key =
      (await gitCommonDir(clone.path)) ??
      (await fsp.realpath(clone.path).catch(() => clone.path));
    const kept = byCommonDir.get(key);
    if (
      kept === undefined ||
      (!(await isMainCheckout(kept.path)) && (await isMainCheckout(clone.path)))
    ) {
      byCommonDir.set(key, clone);
    }
  }
  return [...byCommonDir.values()];
}
