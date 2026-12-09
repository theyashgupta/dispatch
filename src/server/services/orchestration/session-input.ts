import type { Card, Session } from "../../../shared/types.js";
import {
  KEYLESS_STATES,
  MODE_CHARACTERS,
} from "../../../shared/session-input-rules.js";
import { ConflictError, ValidationError } from "../domain/errors.js";
import {
  sendConfirmed,
  typedLine,
  type SendResult,
} from "./supervisor-send.js";
import { sendStream, streamStatus } from "./stream-session.js";

export type InputResult = SendResult | "queued";

export const sessionTools: {
  send: typeof sendConfirmed;
  sendStream: typeof sendStream;
  streamStatus: typeof streamStatus;
} = {
  send: sendConfirmed,
  sendStream,
  streamStatus,
};

/** The card's active session when it is a live stream session or has a tmux session, or the typed 409. */
function liveSession(card: Card): Session {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  const live =
    session?.runtime === "stream"
      ? card.sessionLost !== true
      : !!session?.tmuxSession;
  if (!session || !live) throw new ConflictError("no-live-session");
  return session;
}

/**
 * Throw the typed 409 when a stream session cannot take a message now.
 *
 * @remarks An open approval or question must be answered through its own card, and an open
 * terminal owns the conversation until the chat takes it back.
 */
function assertStreamAccepts(card: Card, session: Session): void {
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  if (session.tmuxSession) {
    throw new ConflictError("session-state-refused", {
      reason: "the session is open in a terminal",
    });
  }
  if (
    (session.state === "permission_prompt" ||
      session.state === "needs_input") &&
    sessionTools.streamStatus(card.id, session.id).requests.length > 0
  ) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/** Throw the typed 409 when the card is paused or the pane shows a dialog or a shell that a key must never reach. */
function assertKeysAllowed(card: Card, session: Session): void {
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  if (session.state !== undefined && KEYLESS_STATES.has(session.state)) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/**
 * Throw the typed 400 when a text cannot be typed as one line of input.
 *
 * @remarks
 * Claude Code reads a first `!`, `/`, `#`, `&` or `@` as an input mode (a shell command,
 * a CLI command, a memory write), so such a text is refused before the send. The check runs
 * on the line that is typed, so a leading control character cannot hide the mode key.
 */
function assertTypable(text: string): void {
  const line = typedLine(text);
  if (line === "") {
    throw new ValidationError("invalid-text", {
      reason: "text is empty after control characters are removed",
    });
  }
  if (MODE_CHARACTERS.has(line.charAt(0))) {
    throw new ValidationError("invalid-text", {
      reason: "text starts with a mode character",
    });
  }
}

const busyCards = new Set<string>();

/**
 * Type one reply of the user into the card's running claude, or write it to its stream session.
 *
 * @remarks
 * The state check and the send are not atomic, so a second reply on the same card while
 * the first runs is refused with `session-busy` instead of interleaving its keys. A stream
 * message written while a turn runs is `queued`: the CLI reads it after that turn.
 */
export async function userSendInput(
  card: Card,
  text: string,
): Promise<InputResult> {
  assertTypable(text);
  if (busyCards.has(card.id)) throw new ConflictError("session-busy");
  busyCards.add(card.id);
  try {
    const session = liveSession(card);
    if (session.runtime === "stream") {
      assertStreamAccepts(card, session);
      const sent = await sessionTools.sendStream(card.id, session.id, text);
      return sent === "sent" ? "confirmed" : "queued";
    }
    assertKeysAllowed(card, session);
    return await sessionTools.send(card, session, text, "user_input");
  } finally {
    busyCards.delete(card.id);
  }
}
