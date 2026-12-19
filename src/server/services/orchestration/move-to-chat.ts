import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import {
  forgetEndedProcess,
  settleCard,
} from "../../modules/card-status/index.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isPrReviewTmuxName } from "../../../shared/pr-review.js";
import { isLoopCard } from "../../../shared/running-group.js";
import type { BoardKey, Card, Session } from "../../../shared/types.js";
import { capturePane, paneAtPrompt } from "../../shared/tmux/index.js";
import { getHooksRuntime } from "../../shared/config/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { ConflictError } from "../../shared/errors/index.js";
import { resolveBoard } from "./boards.js";
import { actionableCard } from "./card-target.js";
import { withCardLock } from "./card-lock.js";
import { footer } from "./session-account-move.js";
import { turnKnownEnded, turnStateOf } from "./session-turn.js";
import { READY } from "./steps.js";
import { streamTerminalTools } from "./stream-terminal.js";

export type MoveRefusal =
  | "move-turn-running"
  | "move-turn-unconfirmed"
  | "move-turn-unknown"
  | "move-no-conversation"
  | "move-hooks-off"
  | "move-loop-card"
  | "move-review-session"
  | "move-not-terminal"
  | "move-card-busy";

const TRANSCRIPT_QUIET_MS = 15_000;

const queued = new Map<string, { cardId: string; sessionId: string }>();

const keyOf = (cardId: string, sessionId: string) => `${cardId}:${sessionId}`;

/** Whether a session waits for its turn end to move to chat. */
export function isChatMoveQueued(cardId: string, sessionId: string): boolean {
  return queued.has(keyOf(cardId, sessionId));
}

function activeSession(card: Card): Session | undefined {
  return card.sessions?.find((s) => s.id === card.activeSessionId);
}

/** The reason a card's active session cannot move to chat, or null; the pane is not read. */
export function staticRefusal(card: Card): MoveRefusal | null {
  const session = activeSession(card);
  const name = session?.tmuxSession;
  if (!session || name == null || session.runtime === "stream") {
    return "move-not-terminal";
  }
  if (card.sessionLost === true || card.paused != null)
    return "move-not-terminal";
  if (isPrReviewTmuxName(name)) return "move-review-session";
  if (isLoopCard(card)) return "move-loop-card";
  const hooks = getHooksRuntime();
  if (hooks?.capable !== true || hooks.statusChannel === "pane") {
    return "move-hooks-off";
  }
  if (!session.claudeSessionId) return "move-no-conversation";
  return null;
}

/** True when the session's transcript shows an ended turn and has been quiet long enough. */
async function transcriptConfirmsIdle(
  cardId: string,
  sessionId: string,
): Promise<boolean> {
  const file = store
    .getCard(cardId)
    ?.sessions?.find((s) => s.id === sessionId)?.transcriptPath;
  if (!file) return false;
  const tail = await getProvider(DEFAULT_PROVIDER_ID).history.readLines(file);
  if (tail === null || Date.now() - tail.mtimeMs < TRANSCRIPT_QUIET_MS) {
    return false;
  }
  return getProvider(DEFAULT_PROVIDER_ID).history.turnEnded(tail.lines);
}

/**
 * Read whether the pane's Claude has ended its turn, with its input footer showing.
 *
 * @remarks A pane is evidence of a running turn or a dialog, never of idle. When no hook has
 * reported a turn since boot and no account move relaunched Claude, the transcript must show an
 * ended turn and stay unwritten for {@link TRANSCRIPT_QUIET_MS}. A pane back at the shell has no Claude to stop.
 */
async function paneTurn(
  cardId: string,
  session: Session,
): Promise<"idle" | "running" | "unconfirmed" | "unknown"> {
  const target = `=${session.tmuxSession ?? ""}:`;
  try {
    if (await paneAtPrompt(target)) return "idle";
    const pane = await capturePane(target);
    const turn = turnStateOf(cardId, session.id, pane);
    if (turn === "busy") return "running";
    if (turn !== "idle" || !READY.test(footer(pane))) return "unknown";
    if (turnKnownEnded(cardId, session.id)) return "idle";
    return (await transcriptConfirmsIdle(cardId, session.id))
      ? "idle"
      : "unconfirmed";
  } catch {
    return "unknown";
  }
}

/**
 * Move a card's tmux session to the stream runtime without typing into its pane.
 *
 * @remarks Every refusal runs before the runtime flips. The pane dies before the tmux name is
 * cleared, because a chat message is refused only while the name is set and must not start a
 * second Claude on the conversation; a failed kill flips the runtime back. The next message starts
 * the stream child lazily with `--resume <claudeSessionId>`.
 */
export async function moveToChat(
  cardId: string,
  opts: { whenIdle?: boolean } = {},
): Promise<"moved" | "queued"> {
  const card = actionableCard(cardId);
  const refusal = staticRefusal(card);
  if (refusal !== null) throw new ConflictError(refusal);
  const session = activeSession(card);
  if (!session) throw new ConflictError("move-not-terminal");
  const name = session.tmuxSession;
  if (name == null) throw new ConflictError("move-not-terminal");
  const outcome = await withCardLock(cardId, async () => {
    const turn = await paneTurn(cardId, session);
    if (turn === "running") return "move-turn-running" as const;
    if (turn === "unconfirmed") return "move-turn-unconfirmed" as const;
    if (turn === "unknown") return "move-turn-unknown" as const;
    await store.setSessionRuntime(cardId, session.id, "stream");
    try {
      await streamTerminalTools.kill(name);
    } catch (err) {
      await store.setSessionRuntime(cardId, session.id, undefined);
      throw err;
    }
    await forgetEndedProcess(cardId, session.id);
    await store.detachSessionTerminal(cardId, session.id);
    await store.setSessionStateIfSession(cardId, session.id, "idle");
    await settleCard(cardId, "Moved to chat, no turn runs", "user");
    queued.delete(keyOf(cardId, session.id));
    return "moved" as const;
  });
  if (outcome === "moved") return outcome;
  if (
    (outcome === "move-turn-running" || outcome === "move-turn-unconfirmed") &&
    opts.whenIdle === true
  ) {
    queued.set(keyOf(cardId, session.id), { cardId, sessionId: session.id });
    return "queued";
  }
  throw new ConflictError(outcome === "busy" ? "move-card-busy" : outcome);
}

/**
 * Run a queued move once the session's turn ended; a refusal other than a running turn drops it.
 *
 * @remarks ponytail: the queue lives in memory, so a Dispatch restart drops it; persist it on the
 * session if users miss queued moves.
 */
export async function runQueuedChatMove(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const key = keyOf(cardId, sessionId);
  if (!queued.has(key)) return;
  const card = store.getCard(cardId);
  if (!card || card.activeSessionId !== sessionId) {
    queued.delete(key);
    return;
  }
  try {
    await moveToChat(cardId);
  } catch (err) {
    const code = err instanceof ConflictError ? err.code : null;
    if (
      code !== "move-turn-running" &&
      code !== "move-turn-unconfirmed" &&
      code !== "move-card-busy"
    ) {
      queued.delete(key);
    }
  }
}

/** Retry every queued move, for a turn whose `Stop` hook came while the pane still read busy. */
export async function sweepQueuedChatMoves(): Promise<void> {
  for (const { cardId, sessionId } of [...queued.values()]) {
    await runQueuedChatMove(cardId, sessionId);
  }
}

/** The idle terminal sessions of a board that can move to chat now. */
export async function chatMoveCandidates(
  boardKey: BoardKey,
): Promise<{ cardId: string; title: string }[]> {
  resolveBoard(boardKey);
  const out: { cardId: string; title: string }[] = [];
  for (const card of store.listCards(boardKey)) {
    const session = activeSession(card);
    if (!session || staticRefusal(card) !== null) continue;
    if ((await paneTurn(card.id, session)) !== "idle") continue;
    out.push({ cardId: card.id, title: card.title });
  }
  return out;
}

/** Move the listed cards of a board to chat, one at a time, and report each refusal. */
export async function moveCardsToChat(
  boardKey: BoardKey,
  cardIds: string[],
): Promise<{ moved: string[]; refused: { cardId: string; error: string }[] }> {
  resolveBoard(boardKey);
  const moved: string[] = [];
  const refused: { cardId: string; error: string }[] = [];
  for (const cardId of cardIds) {
    const card = store.getCard(cardId);
    if (!card || (card.boardKey ?? DEFAULT_BOARD_KEY) !== boardKey) {
      refused.push({ cardId, error: "unknown-card" });
      continue;
    }
    try {
      await moveToChat(cardId);
      moved.push(cardId);
    } catch (err) {
      refused.push({
        cardId,
        error: err instanceof ConflictError ? err.code : "move-failed",
      });
    }
  }
  return { moved, refused };
}
