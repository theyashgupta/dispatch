import type { TicketDraft } from "../../../../shared/chats.js";
import { ITEM_DESCRIPTION_MAX } from "../../../../shared/orchestrator-limits.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";

const ANSWER_HEADING = "Last answer from Claude:";

/** The ticket description with the one line that names the chat at its end. */
export function linkedDescription(
  description: string,
  chatTitle: string,
): string {
  return `${description}\n\nFrom the Dispatch chat "${chatTitle}".`;
}

/** The text cut to `max` characters, with an ellipsis when it was cut. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return max <= 0 ? "" : `${text.slice(0, max - 1)}…`;
}

type TextEvent = Extract<ChatEvent, { type: "user" | "assistant" }>;

/**
 * The ticket draft of a chat: its title, and a description from the first message, the last answer and the folder.
 *
 * @remarks The description keeps room for the chat link line, so the default create with the link on fits
 * `ITEM_DESCRIPTION_MAX`. A short message gives its unused half of the room to the answer. Events with a
 * `parent` belong to a subagent and are skipped. `failedText` is the first message of a chat whose first
 * send failed, which no transcript holds.
 */
export function ticketDraft(
  chat: { title: string; folder: string; failedText?: string },
  events: readonly ChatEvent[],
): TicketDraft {
  const top = events.filter(
    (e): e is TextEvent =>
      e.parent === undefined &&
      (e.type === "user" || e.type === "assistant") &&
      e.text.trim() !== "",
  );
  const ask = (
    top.find((e) => e.type === "user")?.text ??
    chat.failedText ??
    ""
  ).trim();
  const answer =
    top
      .filter((e) => e.type === "assistant")
      .at(-1)
      ?.text.trim() ?? "";
  const folderLine = `Folder: ${chat.folder}`;
  const frame =
    folderLine.length +
    (ask === "" ? 0 : 2) +
    (answer === "" ? 0 : ANSWER_HEADING.length + 3);
  const room =
    ITEM_DESCRIPTION_MAX - linkedDescription("", chat.title).length - frame;
  const askText = cut(
    ask,
    Math.max(Math.floor(room / 2), room - answer.length),
  );
  const answerText = cut(answer, room - askText.length);
  const parts = [
    askText,
    answerText === "" ? "" : `${ANSWER_HEADING}\n${answerText}`,
    folderLine,
  ].filter((p) => p !== "");
  return { title: chat.title, description: parts.join("\n\n") };
}
