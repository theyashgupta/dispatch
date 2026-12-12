import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";

const FALLBACK_TITLE = "New chat";
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

/** One line with whitespace controls as spaces, the other control and format characters out, trimmed. */
function cleanLine(line: string): string {
  return line
    .replace(/[\t\v\f\r]/g, " ")
    .replace(INVISIBLE, "")
    .trim();
}

/**
 * The title of a chat: the first line of its first message that has a visible character, cut to the title maximum.
 *
 * @remarks Control and format characters (NUL, zero-width space and joiner, BOM) go before the
 * trim, so a line of only those characters counts as empty and the chat gets the fixed title.
 */
export function chatTitle(text: string): string {
  const line =
    text
      .split("\n")
      .map(cleanLine)
      .find((l) => l !== "") ?? "";
  return line === "" ? FALLBACK_TITLE : line.slice(0, CHAT_TITLE_MAX);
}

/**
 * The title that a rename stores, or null when the text is empty, has a line break or is over the title maximum.
 *
 * @remarks A rename is refused, not cut, so the person never gets a title that they did not type.
 */
export function renamedTitle(text: string): string | null {
  if (/[\n\r]/.test(text)) return null;
  const title = cleanLine(text);
  return title === "" || title.length > CHAT_TITLE_MAX ? null : title;
}
