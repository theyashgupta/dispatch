import {
  settingsModelOptions,
  type SessionModelChoice,
  type SessionModelResult,
  type SessionModelState,
} from "../../../shared/session-model.js";
import { KEYLESS_STATES } from "../../../shared/session-input-rules.js";
import type { Card, Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import { withCardBusy } from "./session-input.js";
import {
  setStreamModel,
  streamBusy,
  streamModelState,
} from "./stream-session.js";

export const modelTools: {
  setStreamModel: typeof setStreamModel;
  streamBusy: typeof streamBusy;
  streamModelState: typeof streamModelState;
} = {
  setStreamModel,
  streamBusy,
  streamModelState,
};

function activeSession(card: Card): Session | undefined {
  return card.sessions?.find((s) => s.id === card.activeSessionId);
}

/** True when the session's own stream child takes the choice, not a terminal pane. */
function onStream(session: Session): boolean {
  return session.runtime === "stream" && session.tmuxSession == null;
}

/**
 * The model state the composer shows for the card's active session.
 *
 * @remarks The options are the list the live stream child reported, else the Settings list. A
 * terminal session falls back to the flags it launched with, read before the status-line meter,
 * whose value is a display name and not a model id.
 */
export function sessionModelState(card: Card): SessionModelState {
  const session = activeSession(card);
  const stored = {
    model:
      session?.modelChoice?.model ??
      session?.launchModel?.model ??
      session?.model ??
      null,
    effort:
      session?.modelChoice?.effort ?? session?.launchModel?.effort ?? null,
  };
  if (session && onStream(session)) {
    return streamSessionModelState(session.id, stored);
  }
  return {
    ...stored,
    options: settingsModelOptions(),
    source: "settings",
    busy: session?.state === "working",
  };
}

/**
 * The model state of a stream session: what its live child reported, else the stored choice.
 *
 * @remarks The options are the list the live child reported, else the Settings list.
 */
export function streamSessionModelState(
  sessionId: string,
  stored: Pick<SessionModelState, "model" | "effort">,
): SessionModelState {
  const live = modelTools.streamModelState(sessionId);
  return {
    model: live?.model ?? stored.model,
    effort: live?.effort ?? stored.effort,
    options: live?.models ?? settingsModelOptions(),
    source: live?.models ? "cli" : "settings",
    busy: modelTools.streamBusy(sessionId),
  };
}

/** Throw `invalid-model` when the choice names a model the state does not offer. */
export function assertOffered(
  state: SessionModelState,
  choice: SessionModelChoice,
): void {
  if (
    choice.model !== undefined &&
    !state.options.some((o) => o.value === choice.model)
  ) {
    throw new ValidationError("invalid-model");
  }
}

/** Apply a choice to a stream session that a card does not own, such as a review chat. */
export async function setOwnerStreamModel(
  ownerId: string,
  sessionId: string,
  state: SessionModelState,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  assertOffered(state, choice);
  return withCardBusy(ownerId, async () => {
    await modelTools.setStreamModel(ownerId, sessionId, choice);
    return "applied" as const;
  });
}

/** Throw the typed 409 when a terminal session must not take a choice now. */
function assertTerminalAccepts(card: Card, session: Session): void {
  if (!session.tmuxSession) throw new ConflictError("no-live-session");
  if (session.state === "working") throw new ConflictError("turn-running");
  if (session.state !== undefined && KEYLESS_STATES.has(session.state)) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/**
 * Store a choice for a terminal session; the launch passes it as CLI flags on the next start or resume.
 *
 * @remarks The CLI saves a typed `/model` or `/effort` as the account default for every new
 * session, so neither is typed.
 */
async function switchTerminal(
  card: Card,
  session: Session,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  await store.setSessionModelChoice(card.id, session.id, choice);
  return "saved";
}

/**
 * Apply a model or effort choice to the card's active session and persist it.
 *
 * @remarks A stream session answers `applied`: written to the live child, or kept for its next
 * spawn. A terminal session answers `saved`: the choice applies when the session restarts.
 */
export async function setSessionModel(
  card: Card,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  const session = activeSession(card);
  if (!session) throw new ConflictError("no-live-session");
  assertOffered(sessionModelState(card), choice);
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  return withCardBusy(card.id, async () => {
    if (onStream(session)) {
      if (card.sessionLost === true) throw new ConflictError("no-live-session");
      await modelTools.setStreamModel(card.id, session.id, choice);
      return "applied";
    }
    assertTerminalAccepts(card, session);
    return switchTerminal(card, session, choice);
  });
}
