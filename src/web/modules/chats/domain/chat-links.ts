import type { ChatCardLink } from "../../../../shared/chats.js";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";

/** The text of one card link in the chat header. */
export function chatLinkLabel(link: Pick<ChatCardLink, "kind" | "title">) {
  return link.kind === "from"
    ? `From ticket ${link.title}`
    : `Ticket ${link.title}`;
}

/**
 * The links of the chat header, each with its label and a list key.
 *
 * @remarks The key holds the kind, because one card can be both the source and a ticket of a chat.
 */
export function chatHeaderLinks(links: ChatCardLink[]) {
  return links.map((link) => ({
    key: `${link.kind}:${link.cardId}`,
    cardId: link.cardId,
    label: chatLinkLabel(link),
  }));
}

/**
 * The text the chat home input starts with for a chat about a ticket.
 *
 * @remarks A ticket with no description gives the title alone, so the input has no trailing blank lines.
 * The end of a long description is cut, because the input and the server refuse a longer text.
 */
export function ticketPrefill(card: {
  title: string;
  description: string | null;
}): string {
  const description = card.description?.trim() ?? "";
  const text =
    description === "" ? card.title : `${card.title}\n\n${description}`;
  return text.slice(0, SESSION_INPUT_MAX);
}
