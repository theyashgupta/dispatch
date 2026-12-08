import type { Card, Session, SupervisorState } from "../../../shared/types.js";
import { ConflictError, ValidationError } from "../domain/errors.js";
import {
  sendConfirmed,
  typedLine,
  type SendResult,
} from "./supervisor-send.js";

export const sessionTools: { send: typeof sendConfirmed } = {
  send: sendConfirmed,
};

const KEYLESS_STATES: ReadonlySet<SupervisorState> = new Set([
  "permission_prompt",
  "usage_limit_dialog",
  "usage_limit_wait",
  "shell_prompt",
  "paused",
  "released",
]);
const MODE_CHARACTERS = new Set(["!", "/", "#", "&", "@"]);

/** The card's active session with a tmux session, or the typed 409. */
function liveSession(card: Card): Session {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session?.tmuxSession) throw new ConflictError("no-live-session");
  return session;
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
 * Type one reply of the user into the card's running claude.
 *
 * @remarks
 * The state check and the send are not atomic, so a second reply on the same card while
 * the first runs is refused with `session-busy` instead of interleaving its keys.
 */
export async function userSendInput(
  card: Card,
  text: string,
): Promise<SendResult> {
  assertTypable(text);
  if (busyCards.has(card.id)) throw new ConflictError("session-busy");
  busyCards.add(card.id);
  try {
    const session = liveSession(card);
    assertKeysAllowed(card, session);
    return await sessionTools.send(card, session, text, "user_input");
  } finally {
    busyCards.delete(card.id);
  }
}
