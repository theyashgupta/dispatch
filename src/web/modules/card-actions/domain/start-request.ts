export interface RepoChoice {
  path: string;
  base: string;
}

export interface StartCardRequest {
  id: string;
  extraDirection: string;
  folder: string | undefined;
  repos: RepoChoice[];
  playbook: string | undefined;
  newSession: boolean;
  inheritFrom: string | undefined;
  accountId?: string;
}

export interface StartGroupRequest {
  title: string;
  memberIds: string[];
  folder: string;
  repos: RepoChoice[];
  playbook: string | undefined;
  extraDirection: string;
  accountId?: string;
}

/**
 * Tell whether the Start button is enabled.
 *
 * @remarks A start needs a workspace and one ticked repo, and a selected playbook is not required. Zero repos is allowed only on a board with no repository, where the workspace is the board folder. A missing-repo refusal keeps it off until the user changes the form.
 */
export function canStart(input: {
  pending: boolean;
  configError: boolean;
  folder: string | null;
  repoCount: number;
  noRepositoryBoard: boolean;
  titled?: boolean;
}): boolean {
  return (
    !input.pending &&
    !input.configError &&
    input.folder !== null &&
    (input.repoCount > 0 || input.noRepositoryBoard) &&
    (input.titled ?? true)
  );
}

/**
 * Build the request that starts one card.
 *
 * @remarks A session to build on is sent only for a new session on a card that has an active one. The account key is left out when none is chosen, so the server applies its own precedence.
 */
export function buildStartCardRequest(input: {
  cardId: string;
  extraDirection: string;
  folder: string | null;
  repos: RepoChoice[];
  playbook: string | null;
  newSession: boolean;
  inherit: boolean;
  activeSessionId: string | undefined;
  accountId?: string;
}): StartCardRequest {
  return {
    id: input.cardId,
    extraDirection: input.extraDirection,
    folder: input.folder ?? undefined,
    repos: input.repos,
    playbook: input.playbook ?? undefined,
    newSession: input.newSession,
    inheritFrom:
      input.inherit && input.newSession ? input.activeSessionId : undefined,
    ...(input.accountId !== undefined && { accountId: input.accountId }),
  };
}

export interface ReviewStartPick {
  clonePath: string;
  extraRepos: RepoChoice[];
  accountId?: string;
}

/** Build what the review start dialog sends: the pull request's clone, the other ticked repos, and the account key only when one is chosen. */
export function buildReviewStartPick(input: {
  clonePath: string;
  chosen: RepoChoice[];
  accountId?: string;
}): ReviewStartPick {
  return {
    clonePath: input.clonePath,
    extraRepos: input.chosen.filter((r) => r.path !== input.clonePath),
    ...(input.accountId !== undefined && { accountId: input.accountId }),
  };
}

/** Build the request that creates and starts a group, with the account key only when one is chosen. */
export function buildStartGroupRequest(input: {
  title: string;
  memberIds: string[];
  folder: string | null;
  repos: RepoChoice[];
  playbook: string | null;
  extraDirection: string;
  accountId?: string;
}): StartGroupRequest {
  return {
    title: input.title.trim(),
    memberIds: input.memberIds,
    folder: input.folder ?? "",
    repos: input.repos,
    playbook: input.playbook ?? undefined,
    extraDirection: input.extraDirection,
    ...(input.accountId !== undefined && { accountId: input.accountId }),
  };
}
