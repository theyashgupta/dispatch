import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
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

/** The local midnight `days` days before the day of `now`. */
function midnight(now: Date, days: number): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days,
  ).getTime();
}

/** The group of one chat on the local calendar of `now`. */
function groupOf(chat: Dated, now: Date): ChatGroupName {
  if (chat.pinnedAt !== undefined) return "Pinned";
  const at = Date.parse(chat.lastMessageAt);
  if (at >= midnight(now, 0)) return "Today";
  if (at >= midnight(now, 1)) return "Yesterday";
  if (at >= midnight(now, 8)) return "Previous 7 days";
  return "Older";
}

/**
 * The chats in their history groups, in the order of the list, and the count of chats past the limit.
 *
 * @remarks The server order is kept, so a pinned chat never moves when it gets a message. A time
 * after `now`, from a clock that is ahead, counts as today.
 */
export function chatGroups<T extends Dated>(
  chats: readonly T[],
  now: Date,
  limit = Infinity,
): { groups: ChatGroup<T>[]; hidden: number } {
  const groups: ChatGroup<T>[] = [];
  for (const chat of chats.slice(0, limit)) {
    const name = groupOf(chat, now);
    const last = groups.at(-1);
    if (last?.name === name) last.chats.push(chat);
    else groups.push({ name, chats: [chat] });
  }
  return { groups, hidden: Math.max(0, chats.length - limit) };
}

export type RenameError = "empty" | "too-long";

export const RENAME_ERROR_COPY: Record<RenameError, string> = {
  empty: "Type a title.",
  "too-long": `Use at most ${CHAT_TITLE_MAX} characters.`,
};

/** Why a typed title cannot be saved, or null when it can. */
export function renameError(text: string): RenameError | null {
  const title = text.trim();
  if (title === "") return "empty";
  return title.length > CHAT_TITLE_MAX ? "too-long" : null;
}

/**
 * The text of the delete confirmation: what goes, that it is permanent, and what stays.
 *
 * @remarks `files` is 0 or absent until the server counts the scratch folder, so the text then names
 * the folder with no count. A null count means the delete keeps the scratch folder, so the text
 * keeps it as it keeps a picked folder.
 */
export function deleteChatCopy(chat: {
  title: string;
  folder: string;
  scratch: boolean;
  mark: ChatMark | null;
  files?: number | null;
}): { title: string; description: string } {
  const stop = chat.mark === null ? "" : "Claude stops first. ";
  const removesFolder = chat.scratch && chat.files !== null;
  const files = chat.files ?? 0;
  const count =
    files === 0 ? "" : ` with ${files} ${files === 1 ? "file" : "files"}`;
  const what = removesFolder
    ? `The chat "${chat.title}" in Dispatch and its scratch folder${count} are deleted.`
    : `The chat "${chat.title}" in Dispatch is deleted.`;
  const keep = removesFolder
    ? "The Claude conversation file stays."
    : `The Claude conversation file and the folder ${chat.folder} with its files stay.`;
  return {
    title: "Delete this chat?",
    description: `${stop}${what} This cannot be undone. ${keep}`,
  };
}
