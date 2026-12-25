import { ensureTtyd, killTtyd } from "../../adapters/ttyd.js";
import {
  CODEX_VIEW_PREFIX,
  hasSession,
  killSession,
  newSession,
} from "../../shared/tmux/index.js";
import type { ProviderSession } from "./types/index.js";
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
  provider: "claude" | "codex" | undefined,
  newSession?: boolean,
  inheritFrom?: string,
  account?: string,
): boolean {
  const active = newSession
    ? undefined
    : card.sessions?.find((s) => s.id === card.activeSessionId);
  const existing =
    active && sessionProvider(active) === "codex" && agentSessionId(active);
  if (existing && provider === "claude")
    throw new ConflictError(
      "This session uses Codex. Start a new session to use Claude.",
    );
  if (!existing && provider !== "codex") return false;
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

export const codexViewTools = { ensure: ensureTtyd, kill: killTtyd };

export async function closeCodexView(sessionId: string) {
  const name = CODEX_VIEW_PREFIX + sessionId;
  codexViewTools.kill(name);
  await killSession("=" + name);
}

export async function openCodexView(
  sessionId: string,
  cwd: string,
  child: ProviderSession,
  existing?: string,
) {
  const name = CODEX_VIEW_PREFIX + sessionId;
  const launch = child.terminal();
  if (!launch) throw new ConflictError("The Codex thread is unavailable.");
  const live = await hasSession("=" + name);
  if (existing !== name || !live) {
    if (live) await closeCodexView(sessionId);
    await newSession(name, cwd, launch.argv, launch.env);
  }
  const port = await codexViewTools.ensure(name, sessionId);
  return { name, port };
}
