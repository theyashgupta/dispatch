import { NETWORK_FAILURE_COPY } from "./start-copy.js";

export const GENERATE_FAILED_COPY = "Couldn't generate a ticket. Try again.";

export const CHAT_GONE = "chat-gone";

export const DRAFT_FAILED_COPY =
  "Couldn't read the chat. Write the ticket here.";

/** The notice of a failed ticket draft read of a chat. */
export function draftFailedCopy(error: Error): string {
  return error.message === CHAT_GONE
    ? acceptErrorCopy(CHAT_GONE)
    : DRAFT_FAILED_COPY;
}

/**
 * Map the error code of a refused ticket save to the copy the dialog shows.
 *
 * @remarks Any code that is not a known validation code, including no code, reads as a network failure.
 */
export function acceptErrorCopy(error: string | null): string {
  switch (error) {
    case "invalid-title":
      return "Title is too long (max 300 characters).";
    case "invalid-description":
      return "Description is too long (max 20,000 characters).";
    case "content contains the DISPATCH_STATUS marker":
      return "The ticket can't contain the reserved DISPATCH_STATUS marker.";
    case "invalid-images":
      return "Only PNG, JPEG, GIF, and WebP images can be attached (up to 10, 10 MB each).";
    case "invalid-board":
    case "unknown-board":
    case "board-archived":
      return "This board is not available. Pick another board.";
    case CHAT_GONE:
      return "This chat was deleted.";
    default:
      return NETWORK_FAILURE_COPY;
  }
}
