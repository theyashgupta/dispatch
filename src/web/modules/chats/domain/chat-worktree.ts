import type {
  ChatRepository,
  ChatWorktreeStatus,
  CreateChatRequest,
  DeleteChatRequest,
} from "../../../../shared/chats.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";

export interface WorktreeOption {
  checked: boolean;
  disabled: boolean;
  hint: string | null;
}

export function folderWorktree(
  folder: string | null,
  repository: ChatRepository | undefined,
  selected: string | null,
  failed = false,
  agentLabel: string = DEFAULT_AGENT_LABEL,
): { option: WorktreeOption | null; note: string } {
  if (folder === null)
    return {
      option: null,
      note: "No worktree, no branch. Pick a folder to work in a repository.",
    };
  const enabled = repository?.repository === true && !failed;
  const checked = enabled && folder === selected;
  const hint = failed
    ? "Could not check the folder"
    : repository === undefined
      ? "Checking the folder"
      : enabled
        ? null
        : "Not a git repository";
  const base = repository?.base;
  const note = checked
    ? `${agentLabel} works in a new worktree on a new branch${base ? " from " + base : ""}.`
    : repository?.repository === false && !failed
      ? "No worktree, no branch. This folder is not a git repository."
      : `No worktree, no branch. ${agentLabel} works in the folder itself.`;
  return { option: { checked, disabled: !enabled, hint }, note };
}

export function worktreeRequest(
  request: CreateChatRequest,
  checked: boolean,
): CreateChatRequest {
  return checked && request.folder ? { ...request, worktree: true } : request;
}

export type WorktreeCheck = ChatWorktreeStatus | "loading" | "error";
export type WorktreeDelete = DeleteChatRequest;

export function worktreeDeleteState(
  status: WorktreeCheck,
  choice: WorktreeDelete["worktree"],
  approvedCount: number | null,
) {
  const state = typeof status === "string" ? status : status.state;
  const missing = state === "missing";
  const reason =
    state === "loading"
      ? "Checking the worktree for changes."
      : state === "error"
        ? "Dispatch could not read the worktree status. Close this dialog and try again."
        : state === "unknown"
          ? "Dispatch could not check the worktree for changes, so it cannot remove it."
          : null;
  const remove = missing || choice === "remove";
  const dirty =
    remove && typeof status !== "string" && status.state === "dirty";
  const count = dirty ? status.changed : 0;
  const ignored =
    remove && typeof status !== "string" && status.state === "clean"
      ? (status.ignored ?? 0)
      : 0;
  const confirmed = dirty && approvedCount === count;
  const files = count === 1 ? "1 file has" : `${count} files have`;
  const request: WorktreeDelete = {
    worktree: remove ? "remove" : "keep",
    ...(confirmed ? { discard: count } : {}),
  };
  return {
    missingNotice: missing
      ? "The worktree folder is gone. Dispatch removes its record from the repository. The branch stays."
      : null,
    confirmed,
    count,
    reason,
    request,
    disabled: remove && (reason !== null || (dirty && !confirmed)),
    warning: dirty
      ? `${files} changes that are not committed. A remove deletes ${count === 1 ? "it" : "them"}. Files that git ignores go too.`
      : ignored === 1
        ? "1 item that git ignores is deleted too."
        : ignored > 0
          ? `${ignored} items that git ignores are deleted too.`
          : null,
    label: dirty
      ? `Delete the ${count} changed ${count === 1 ? "file" : "files"}`
      : null,
  };
}

export function worktreeFailure(
  code: string | null,
  confirmedCount = 0,
  details?: { branch?: string; message?: string },
): string | null {
  switch (code) {
    case "branch-exists":
      if (details?.branch) {
        if (details.message?.includes(details.branch)) return details.message;
        return `The branch ${details.branch} already exists. Send again to use a new branch.`;
      }
      return "The branch already exists. Send again to use a new branch.";
    case "not-a-repository":
      return "Pick the top folder of a git repository or turn off the worktree option.";
    case "worktree-dirty":
      if (confirmedCount > 0)
        return "The changes of this worktree are not the same as before. Check the list and confirm again.";
      return "The worktree has changes. Check the changed files before you remove it.";
    case "worktree-unknown":
      return "Dispatch cannot check the worktree. Keep it or try again.";
    default:
      return null;
  }
}
