import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";

const FALLBACK_TITLE = "New chat";
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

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
      .map((l) =>
        l
          .replace(/[\t\v\f\r]/g, " ")
          .replace(INVISIBLE, "")
          .trim(),
      )
      .find((l) => l !== "") ?? "";
  return line === "" ? FALLBACK_TITLE : line.slice(0, CHAT_TITLE_MAX);
}
