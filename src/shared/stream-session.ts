import type { QuestionItem } from "./transcript-events.js";
import type { Card, Session } from "./types.js";

export type StreamRequestKind = "permission" | "question" | "plan";

export const DEFAULT_AGENT_LABEL = "Claude";

export interface RequestOption {
  id: "allow_once" | "allow_session" | "deny";
  label: string;
  scope: "once" | "session" | "always";
  kind: "allow" | "deny";
}

export interface StreamRequest {
  options?: RequestOption[];
  agent?: string;
  folder?: string;
  account?: string;
  id: string;
  kind: StreamRequestKind;
  toolName: string;
  summary: string;
  input: string;
  questions?: QuestionItem[];
  plan?: string;
  canAllowSession: boolean;
  sessionRule?: string;
  toolUseId?: string;
  at: string;
}

export interface StreamStatus {
  contextMax?: number;
  alive: boolean;
  turn: "idle" | "running";
  queued: number;
  requests: StreamRequest[];
  terminal: boolean;
  notice: string | null;
  unsent: string | null;
  firstSendFailed?: true;
}

export interface InterruptResult {
  stopped: boolean;
  restoreText: string | null;
}

export type StreamAnswer =
  | { choice: "allow_once" | "allow_session" }
  | { choice: "deny"; message?: string }
  | { choice: "answer"; answers: Record<string, string> };

export const TOOL_INPUT_MAX = 256 * 1024;
export const STREAM_DENY_MESSAGE_MAX = 2000;
export const STREAM_ANSWER_MAX = 2000;

export const TURN_LOST_NOTICE =
  "Dispatch restarted while Claude was working. That turn was lost. Send a message to continue.";

/**
 * True when the card's active session runs on the stream runtime.
 *
 * @remarks The wire card carries `sessionRuntime`; a store card only has it on the session record.
 */
export function isStreamCard(
  card: Pick<Card, "sessionRuntime" | "sessions" | "activeSessionId">,
): boolean {
  return (
    card.sessionRuntime === "stream" ||
    card.sessions?.find((s) => s.id === card.activeSessionId)?.runtime ===
      "stream"
  );
}

/**
 * True when a session still counts as running: a tmux name, or a stream session not stopped.
 *
 * @remarks A stream session has no tmux name and its process may be down between turns, so only a
 * stop ends it. ponytail: a stream sibling lost earlier still counts as alive; track per-session
 * loss if multi-session stream cards appear.
 */
export function sessionAlive(
  s: Pick<Session, "tmuxSession" | "runtime" | "state">,
): boolean {
  return (
    s.tmuxSession != null || (s.runtime === "stream" && s.state !== "stopped")
  );
}

/**
 * True when the card has a session that can take input: a tmux session, or a stream session.
 *
 * @remarks A stream session has no tmux name, and its process may be down between turns, so the
 * card's live mark for it is the runtime plus the lost flag.
 */
export function hasLiveSession(
  card: Pick<
    Card,
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "sessions"
    | "activeSessionId"
  >,
): boolean {
  return (
    (card.tmuxSession != null || isStreamCard(card)) &&
    card.sessionLost !== true
  );
}

/**
 * Check whether a session can still run agent work.
 *
 * @remarks A stopped or lost record can retain its terminal name or stream runtime.
 */
export function isLiveAgentSession(
  card: Pick<Card, "activeSessionId" | "sessionLost">,
  session: Session,
): boolean {
  return (
    sessionAlive(session) &&
    session.state !== "lost" &&
    session.state !== "stopped" &&
    !(session.id === card.activeSessionId && card.sessionLost === true)
  );
}
