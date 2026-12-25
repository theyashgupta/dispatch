import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { getProvider } from "../../modules/providers/index.js";
import { backgroundTurn } from "../../modules/updates/index.js";
import {
  forgetEndedProcess,
  settleCard,
} from "../../modules/card-status/index.js";
import path from "node:path";
import type { Card, Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { ConflictError, UpstreamError } from "../../shared/errors/index.js";
import { actionableCard } from "./card-target.js";
import { assertBoardNotDeleting } from "./boards.js";
import { cardLockFree, withCardLock } from "./card-lock.js";
import { killSessionProcesses, streamTools } from "./cleanup.js";
import { holdClaudeLogin, resolveLaunchAccount } from "./claude-accounts.js";
import { applyPendingAtLaunch } from "./session-model.js";
import { launchClaude, StartStepError } from "./steps.js";
import { ensureTerminal } from "./terminal.js";

export const streamTerminalTools = {
  launch: launchClaude,
  ensure: ensureTerminal,
  kill: killSessionProcesses,
  account: resolveLaunchAccount,
};

function streamSession(card: Card): Session {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (session?.runtime !== "stream") {
    throw new ConflictError("card has no chat session");
  }
  return session;
}

/**
 * Change the view of a card session under the card lock, after a move that holds it ended.
 *
 * @remarks A view change and an account move each stop the Claude the other one starts, so
 * they never overlap. The checks of `change` run inside the lock and read the state the move
 * left.
 */
async function changeView(
  cardId: string,
  change: (cardId: string) => Promise<void>,
): Promise<void> {
  await cardLockFree(cardId);
  const hold = backgroundTurn();
  if (hold) await hold;
  const outcome = await withCardLock(cardId, () => change(cardId));
  if (outcome !== "busy") return;
  if (store.getCard(cardId)?.paused) {
    throw new ConflictError("the card is paused, resume it first");
  }
  throw new ConflictError(
    store.isStarting(cardId)
      ? "a start is in flight for this card"
      : "another action holds this card, try again",
  );
}

/** Continue the chat conversation in an interactive Claude in a tmux terminal. See docs/adr/stream-terminal.md. */
export function continueInTerminal(cardId: string): Promise<void> {
  return changeView(cardId, openTerminal);
}

async function openTerminal(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  const session = streamSession(card);
  if (sessionProvider(session) !== "claude")
    throw new ConflictError("Only Claude sessions can continue in a terminal.");
  if (session.tmuxSession != null) {
    throw new ConflictError("terminal is already open");
  }
  if (session.rewind?.pending)
    throw new ConflictError(
      "Send the edited message first. Then open the terminal.",
    );
  if (!card.workspacePath) throw new ConflictError("card has no workspace");
  const resumeId = agentSessionId(session);
  if (!resumeId) throw new ConflictError("chat has no conversation yet");
  if (streamTools.busy(session.id)) {
    throw new ConflictError("Claude is working, stop the turn first");
  }
  assertBoardNotDeleting(card.boardKey);
  store.beginStart(cardId);
  const name = "dsp-" + (session.branch ?? path.basename(card.workspacePath));
  let created = false;
  let releaseLogin: (() => void) | undefined;
  try {
    await streamTools.stop(session.id);
    await forgetEndedProcess(cardId, session.id);
    const account = await streamTerminalTools.account(
      await applyPendingAtLaunch(cardId, session.id),
    );
    releaseLogin = holdClaudeLogin(account.id);
    await streamTerminalTools.launch({
      cardId,
      sessionId: session.id,
      tmuxSession: name,
      cwd: card.workspacePath,
      leadingArgs: getProvider(sessionProvider(session)).resume(resumeId),
      account,
      onCreated: () => {
        created = true;
      },
    });
    await store.resumeSession(cardId, { session: name }, session.id);
    await streamTools.stop(session.id);
    await store.setStatusReason(cardId, null);
    await store.setSessionStateIfSession(cardId, session.id, "idle");
    await streamTerminalTools.ensure(cardId, session.id, name);
  } catch (err) {
    if (created) await streamTerminalTools.kill(name);
    if (err instanceof StartStepError) {
      console.warn(`[stream] terminal launch failed at ${err.step}`);
      throw new UpstreamError("terminal-launch-failed", { step: err.step });
    }
    throw err;
  } finally {
    releaseLogin?.();
    store.endStart(cardId);
  }
  await settleCard(cardId, "Moved to the terminal, no turn runs", "user");
}

/** Close the terminal of a chat session and hand the card back to the chat. See docs/adr/stream-terminal.md. */
export function returnToChat(cardId: string): Promise<void> {
  return changeView(cardId, closeTerminal);
}

async function closeTerminal(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  const session = streamSession(card);
  const name = session.tmuxSession;
  if (name == null) throw new ConflictError("no terminal is open");
  await store.detachSessionTerminal(cardId, session.id);
  await streamTerminalTools.kill(name);
  await forgetEndedProcess(cardId, session.id);
  await applyPendingAtLaunch(cardId, session.id);
  await store.setSessionStateIfSession(cardId, session.id, "idle");
  await settleCard(cardId, "Returned to chat, no turn runs", "user");
}
