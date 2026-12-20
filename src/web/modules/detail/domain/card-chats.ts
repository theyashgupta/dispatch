import type { ChatSummary } from "../../../../shared/chats.js";
import { pageLocation } from "../../../../shared/route.js";

/** The chats a card lists: the chats made from it and the chats it was made from, newest first. */
export function linkedChats<
  C extends Pick<ChatSummary, "fromCardId" | "ticketIds" | "lastMessageAt">,
>(chats: readonly C[], cardId: string): C[] {
  return chats
    .filter(
      (chat) =>
        chat.fromCardId === cardId ||
        (chat.ticketIds?.includes(cardId) ?? false),
    )
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
}

/**
 * The href of the chat home that starts a chat about a card.
 *
 * @remarks The board goes in the link, so the home offers the folders of the board of the card.
 */
export function chatFromCardLocation(cardId: string, board: string): string {
  const home = pageLocation({ page: "chat" }, board);
  return `${home}${home.includes("?") ? "&" : "?"}from=${encodeURIComponent(cardId)}`;
}
