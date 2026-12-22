import fs from "node:fs/promises";
import path from "node:path";
import type { ChatWorktree } from "../../../shared/chats.js";
import { worktreePath } from "../../services/domain/workspace-paths.js";
import {
  dirtyRepos,
  removeWorkspaceFiles,
} from "../../services/orchestration/cleanup.js";
import { detectBase } from "../../services/orchestration/workspaces.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  branchExists,
  countIgnoredEntries,
  cutWorktree,
  deleteBranchRefIfUnchanged,
  gitCommonDir,
  isMainCheckout,
  isRepositoryTop,
  withRepoLock,
  WorktreeCutError,
  worktreeRegistered,
  worktreePrune,
} from "../../shared/git/index.js";
import type { ChatRow } from "./data/index.js";
import type {
  ChatRepository,
  ChatWorktreeStatus,
  DeleteChatInput,
  DeleteChatResponse,
} from "./dto/index.js";

type ChatLocation = Pick<ChatRow, "id" | "folder" | "worktree">;

async function repositoryTop(
  folder: string | undefined,
): Promise<string | null> {
  if (!folder || !path.isAbsolute(folder)) return null;
  const real = await fs.realpath(folder).catch(() => null);
  return real && real !== path.parse(real).root && (await isRepositoryTop(real))
    ? real
    : null;
}

export async function chatRepository(folder: string): Promise<ChatRepository> {
  const repo = await repositoryTop(folder);
  if (!repo) return { repository: false };
  const base = await detectBase(repo).catch(() => null);
  return base ? { repository: true, base } : { repository: true };
}

export async function requireChatRepository(
  folder: string | undefined,
): Promise<string> {
  const repo = await repositoryTop(folder);
  if (!repo) throw new ValidationError("not-a-repository");
  return repo;
}

async function workspaceFor(id: string): Promise<string> {
  if (!id || id === "." || id === ".." || path.basename(id) !== id)
    throw new InternalError("worktree-failed");
  return path.join(await fs.realpath(DISPATCH_DIR), "chats", id);
}

async function undoChatWorktree(
  chat: ChatLocation & { worktree: ChatWorktree },
  createdBranchCommit: string,
): Promise<void> {
  const { repo, branch } = chat.worktree;
  if (await worktreeRegistered(repo, chat.folder)) {
    if (
      (await checkWorktreeChanges(chat)).state !== "clean" ||
      !(await removeOwned(chat, repo, false))
    ) {
      console.warn(
        "[chats]",
        `Could not remove the worktree at ${chat.folder}.`,
      );
      return;
    }
  }
  await deleteBranchRefIfUnchanged(repo, branch, createdBranchCommit).catch(
    () => {},
  );
}

function branchConflict(branch: string, parent?: string): ConflictError {
  return new ConflictError("branch-exists", {
    branch,
    message: parent
      ? `Git cannot create the branch ${branch} because the branch ${parent} already exists.`
      : `The branch ${branch} already exists. Send again to use a new branch.`,
  });
}

export async function withChatWorktree(
  id: string,
  repo: string,
  insert: (folder: string, worktree: ChatWorktree) => Promise<void>,
): Promise<void> {
  const prefix = "chat";
  const branch = prefix + "/" + id.slice(0, 8);
  await withRepoLock((await gitCommonDir(repo)) ?? repo, async () => {
    const workspace = await workspaceFor(id);
    const folder = worktreePath(workspace, repo);
    const chat = { id, folder, worktree: { repo, branch } };
    let createdBranchCommit: string | undefined;
    try {
      const parent = path.dirname(workspace);
      await fs.mkdir(parent, { recursive: true });
      if ((await fs.realpath(parent)) !== parent)
        throw new InternalError("worktree-failed");
      const base = await detectBase(repo);
      if (!base || base.startsWith("-"))
        throw new InternalError("worktree-failed", {
          reason: "The base branch is not valid.",
        });
      await fs.mkdir(workspace);
      try {
        const outcome = await cutWorktree({
          repoPath: repo,
          worktreePath: folder,
          base,
          branch,
          onExistingBranch: "refuse",
          onBranchCreated: (commit) => {
            createdBranchCommit = commit;
          },
          warn: (message) => console.warn("[chats]", message),
        });
        if (outcome !== "created") throw branchConflict(branch);
      } catch (err) {
        if (createdBranchCommit)
          await undoChatWorktree(chat, createdBranchCommit);
        await fs.rmdir(workspace).catch(() => {});
        throw err;
      }
    } catch (err) {
      if (err instanceof ConflictError || err instanceof InternalError)
        throw err;
      if (err instanceof WorktreeCutError) {
        console.warn("[chats]", err.stderr);
        if (err.variant === "branch-exists") throw branchConflict(branch);
        if (
          err.variant === "generic" &&
          !createdBranchCommit &&
          (await branchExists(repo, prefix))
        )
          throw branchConflict(branch, prefix);
      }
      throw new InternalError("worktree-failed", {
        reason: "Git could not make the worktree.",
      });
    }
    try {
      await insert(folder, chat.worktree);
    } catch (err) {
      if (createdBranchCommit)
        await undoChatWorktree(chat, createdBranchCommit);
      throw err;
    }
  });
}

const unknownStatus: ChatWorktreeStatus = { state: "unknown", changed: 0 };

export async function worktreeStatusForChat(
  chat: ChatLocation,
): Promise<ChatWorktreeStatus> {
  const status = await checkWorktreeChanges(chat);
  if (status.state !== "clean") return status;
  try {
    return { ...status, ignored: await countIgnoredEntries(chat.folder) };
  } catch {
    return status;
  }
}

async function checkWorktreeChanges(
  chat: ChatLocation,
): Promise<ChatWorktreeStatus> {
  if (!chat.worktree) throw new NotFoundError("no-worktree");
  const { repo } = chat.worktree;
  const { folder } = chat;
  try {
    const workspace = await workspaceFor(chat.id);
    if (
      !path.isAbsolute(repo) ||
      path.resolve(repo) !== repo ||
      !path.basename(repo) ||
      folder !== worktreePath(workspace, repo)
    )
      return unknownStatus;
    const entry = await fs.lstat(folder).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (!entry) return { state: "missing", changed: 0 };
    if (
      !entry.isDirectory() ||
      (await fs.realpath(folder)) !== folder ||
      !(await isRepositoryTop(folder)) ||
      (await isMainCheckout(folder)) ||
      !(await worktreeRegistered(repo, folder))
    )
      return unknownStatus;
    const common = await gitCommonDir(repo);
    if (!common || (await gitCommonDir(folder)) !== common)
      return unknownStatus;
    const { blocked, nonOrphanError } = await dirtyRepos(workspace, [repo], {
      useCLocale: true,
    });
    if (nonOrphanError) return unknownStatus;
    const changed = blocked[0]?.count ?? 0;
    return { state: changed ? "dirty" : "clean", changed };
  } catch {
    return unknownStatus;
  }
}

async function removeOwned(
  chat: ChatLocation,
  repo: string,
  discard: boolean,
): Promise<boolean> {
  const result = await removeWorkspaceFiles(path.dirname(chat.folder), [repo], {
    discard,
  });
  return !result.failures.length;
}

async function checkRemoval(
  chat: ChatLocation,
  confirmed: number,
): Promise<ChatWorktreeStatus> {
  const status = await checkWorktreeChanges(chat);
  if (status.state === "unknown") throw new ConflictError("worktree-unknown");
  if (status.state !== "missing" && status.changed !== confirmed) {
    throw new ConflictError("worktree-dirty", { changed: status.changed });
  }
  return status;
}

export async function deleteWorktreeChat(
  chat: ChatLocation,
  input: DeleteChatInput,
  remove: (afterStop?: () => Promise<void>) => Promise<unknown>,
): Promise<DeleteChatResponse> {
  if (!chat.worktree || input.worktree !== "remove") {
    await remove();
    return { worktree: "kept" };
  }
  const { repo } = chat.worktree;
  const confirmed = input.discard ?? 0;
  return withRepoLock<DeleteChatResponse>(
    (await gitCommonDir(repo)) ?? repo,
    async () => {
      const before = await checkRemoval(chat, confirmed);
      let after = before;
      await remove(async () => {
        after = await checkRemoval(chat, confirmed);
      });
      if (after.state === "missing") {
        await worktreePrune(repo).catch(() => {});
        const workspace = await workspaceFor(chat.id).catch(() => null);
        if (
          workspace &&
          chat.folder === worktreePath(workspace, repo) &&
          (await fs.realpath(path.dirname(chat.folder)).catch(() => null)) ===
            workspace
        ) {
          await fs.rmdir(workspace).catch(() => {});
        }
        return { worktree: "removed" };
      }
      if (before.state === "missing") return { worktree: "kept" };
      return {
        worktree: (await removeOwned(chat, repo, after.state === "dirty"))
          ? "removed"
          : "kept",
      };
    },
  );
}

export async function assertChatWorktreePresent(
  chat: ChatLocation,
): Promise<void> {
  if ((await fs.stat(chat.folder).catch(() => null))?.isDirectory()) return;
  const reason = "The worktree folder of this chat is gone. Start a new chat.";
  throw new ConflictError("worktree-missing", { reason, message: reason });
}
