import { prKey } from "../../../shared/pr-rows.js";
import type { BoardKey, PrDetail } from "../../../shared/types.js";
import { fetchGithubPr } from "../../adapters/source-gateway.js";
import { boardRepository } from "../../store/board-repository.js";
import { getOrchestrationConfig } from "../infra/config-holder.js";
import { listBoards } from "./boards.js";
import { githubRepoAt } from "./github-repos.js";
import { resolveGithubToken } from "./github-token.js";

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

/**
 * The open board, repository path and sessions folder whose `origin` is the GitHub repository `repo`.
 *
 * @remarks
 * The comparison ignores case because GitHub names are case-insensitive. The first open board in
 * list order wins.
 */
export async function matchBoardRepo(repo: string): Promise<{
  boardKey: BoardKey;
  repoPath: string;
  repo: string;
  workspaceRoot: string | null;
} | null> {
  const { boards } = await listBoards(() => Promise.resolve(null));
  for (const board of boards) {
    if (board.archived) continue;
    for (const { path: repoPath } of board.repositories) {
      const found = await githubRepoAt(repoPath);
      if (found?.toLowerCase() === repo.toLowerCase()) {
        return {
          boardKey: board.key,
          repoPath,
          repo: found,
          workspaceRoot: board.workspaceRoot,
        };
      }
    }
  }
  return null;
}
