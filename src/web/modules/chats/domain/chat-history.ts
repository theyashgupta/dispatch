import { CHAT_TITLE_MAX, type ChatSummary } from "../../../../shared/chats.js";
import { providerLabel } from "../../../../shared/model-picker.js";
import type { ChatMark } from "./chat-state.js";

export type ChatGroupName =
  | "Pinned"
  | "Today"
  | "Yesterday"
  | "Previous 7 days"
  | "Older";

export interface ChatGroup<T> {
  name: ChatGroupName;
  chats: T[];
}

interface Dated {
  lastMessageAt: string;
  pinnedAt?: string;
}

function midnight(now: Date, days: number): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days,
  ).getTime();
}

function groupOf(chat: Dated, now: Date): ChatGroupName {
  if (chat.pinnedAt !== undefined) return "Pinned";
  const at = Date.parse(chat.lastMessageAt);
  if (at >= midnight(now, 0)) return "Today";
  if (at >= midnight(now, 1)) return "Yesterday";
  if (at >= midnight(now, 8)) return "Previous 7 days";
  return "Older";
}

/**
 * The chats in their history groups, in the order of the list.
 *
 * @remarks The server order is kept, so a pinned chat never moves when it gets a message. A time after `now`, from a clock that is ahead, counts as today.
 */
export function chatGroups<T extends Dated>(
  chats: readonly T[],
  now: Date,
): { groups: ChatGroup<T>[] } {
  const groups: ChatGroup<T>[] = [];
  for (const chat of chats) {
    const name = groupOf(chat, now);
    const last = groups.at(-1);
    if (last?.name === name) last.chats.push(chat);
    else groups.push({ name, chats: [chat] });
  }
  return { groups };
}

export const SIDEBAR_CHAT_LIMIT = 8;

/**
 * The chats that the sidebar shows, in the order of the list, and the count of the chats it leaves out.
 *
 * @remarks The first `SIDEBAR_CHAT_LIMIT` chats show, plus each later chat that needs you, runs or is open. So a marked or open chat never pushes a pinned chat out, and the sidebar then shows more rows than the limit.
 */
export function sidebarChats<T extends { id: string; mark: ChatMark | null }>(
  chats: readonly T[],
  activeId: string | null,
): { chats: T[]; hidden: number } {
  const shown = chats.filter(
    (chat, i) =>
      i < SIDEBAR_CHAT_LIMIT || chat.mark !== null || chat.id === activeId,
  );
  return { chats: shown, hidden: chats.length - shown.length };
}

export interface SidebarSection<T> {
  name: "Pinned" | "Recent" | null;
  chats: T[];
}

/**
 * The sections of the sidebar chat list: the pinned chats under "Pinned", then the other chats under "Recent".
 *
 * @remarks The sidebar has no day labels, so a short list of chats from many days stays short. The day groups stay on the chat list page. With no pinned chat the other chats get no label, because no row can read as pinned.
 */
export function sidebarSections<T extends { pinnedAt?: string }>(
  chats: readonly T[],
): SidebarSection<T>[] {
  const pinned = chats.filter((c) => c.pinnedAt !== undefined);
  const sections: SidebarSection<T>[] = [
    { name: "Pinned", chats: pinned },
    {
      name: pinned.length > 0 ? "Recent" : null,
      chats: chats.filter((c) => c.pinnedAt === undefined),
    },
  ];
  return sections.filter((section) => section.chats.length > 0);
}

export type RenameError = "empty" | "too-long";

export const RENAME_ERROR_COPY: Record<RenameError, string> = {
  empty: "Type a title.",
  "too-long": `Use at most ${CHAT_TITLE_MAX} characters.`,
};

export function renameError(text: string): RenameError | null {
  const title = text.trim();
  if (title === "") return "empty";
  return title.length > CHAT_TITLE_MAX ? "too-long" : null;
}

/**
 * The text of the delete confirmation: what goes, that it is permanent, and what stays.
 *
 * @remarks `files` is 0 or absent until the server counts the scratch folder, so the text then names the folder with no count. A null count means the delete keeps the scratch folder, so the text keeps it as it keeps a picked folder.
 */
export function deleteChatCopy(
  chat: Pick<
    ChatSummary,
    "title" | "folder" | "scratch" | "provider" | "worktree"
  > & { mark: ChatMark | null; files?: number | null },
  missingWorktree = false,
): { title: string; description: string } {
  const agent = providerLabel(chat.provider);
  const stop = chat.mark === null ? "" : `${agent} stops first. `;
  if (chat.worktree) {
    const keep = missingWorktree
      ? "The conversation file stays."
      : `The conversation file and the branch ${chat.worktree.branch} stay.`;
    return {
      title: "Delete this chat?",
      description: `${stop}Dispatch deletes the chat "${chat.title}". This cannot be undone. ${keep}`,
    };
  }
  const removesFolder = chat.scratch && chat.files !== null;
  const files = chat.files ?? 0;
  const count =
    files === 0 ? "" : ` with ${files} ${files === 1 ? "file" : "files"}`;
  const what = removesFolder
    ? `The chat "${chat.title}" in Dispatch and its scratch folder${count} are deleted.`
    : `The chat "${chat.title}" in Dispatch is deleted.`;
  const keep = removesFolder
    ? `The ${agent} conversation file stays.`
    : `The ${agent} conversation file and the folder ${chat.folder} with its files stay.`;
  return {
    title: "Delete this chat?",
    description: `${stop}${what} This cannot be undone. ${keep}`,
  };
}
