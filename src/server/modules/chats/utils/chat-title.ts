import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";

const FALLBACK_TITLE = "New chat";

/**
 * The title of a chat: the first line of its first message that has text, cut to the title maximum.
 *
 * @remarks A message with attachments only has no text line, so it gets a fixed title.
 */
export function chatTitle(text: string): string {
  const line =
    text
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l !== "") ?? "";
  return line === "" ? FALLBACK_TITLE : line.slice(0, CHAT_TITLE_MAX);
}
