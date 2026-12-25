import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { isLoopCard } from "../../../shared/running-group.js";
import { isLiveAgentSession } from "../../../shared/stream-session.js";
import type { Card } from "../../../shared/types.js";
import { ConflictError } from "../../shared/errors/index.js";

export function codexStart(
  card: Card,
  provider: "codex" | undefined,
  newSession?: boolean,
  inheritFrom?: string,
  account?: string,
): boolean {
  const active = newSession
    ? undefined
    : card.sessions?.find((s) => s.id === card.activeSessionId);
  const existing = active && sessionProvider(active) === "codex";
  const retry =
    account === undefined &&
    card.startError?.provider === "codex" &&
    (card.startError.newSession === true) === (newSession === true);
  if (!existing && provider !== "codex" && !retry) return false;
  if (card.blockedBy?.length)
    throw new ConflictError("Codex cannot start a blocked card.");
  if (isLoopCard(card))
    throw new ConflictError("Codex cannot start a loop or group card.");
  if (account !== undefined)
    throw new ConflictError("Codex cannot use a Claude account.");
  const parent = card.sessions?.find((s) => s.id === inheritFrom);
  if (inheritFrom && (!parent || sessionProvider(parent) !== "codex"))
    throw new ConflictError("Codex cannot inherit from a Claude session.");
  if (active && !existing) {
    if (agentSessionId(active) || active.claudeSessions?.length)
      throw new ConflictError("Codex cannot use a Claude conversation.");
    if (isLiveAgentSession(card, active))
      throw new ConflictError("Stop the Claude session before starting Codex.");
  }
  assertSingleCodexSession(card, active?.id);
  return true;
}

export function assertSingleCodexSession(
  card: Card,
  sessionId: string | undefined,
) {
  if (
    card.sessions?.some(
      (s) =>
        s.id !== sessionId &&
        sessionProvider(s) === "codex" &&
        isLiveAgentSession(card, s),
    )
  )
    throw new ConflictError("This card already has a live Codex session.");
}
