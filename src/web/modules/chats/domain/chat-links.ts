import type { ChatCardLink } from "../../../../shared/chats.js";

/** The text of one card link in the chat header. */
export function chatLinkLabel(link: Pick<ChatCardLink, "kind" | "title">) {
  return link.kind === "from"
    ? `From ticket ${link.title}`
    : `Ticket ${link.title}`;
}

/**
 * The text the chat home input starts with for a chat about a ticket.
 *
 * @remarks A ticket with no description gives the title alone, so the input has no trailing blank lines.
 */
export function ticketPrefill(card: {
  title: string;
  description: string | null;
}): string {
  const description = card.description?.trim() ?? "";
  return description === "" ? card.title : `${card.title}\n\n${description}`;
}
