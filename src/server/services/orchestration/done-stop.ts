import { ALL_BOARDS } from "../../../shared/board-key.js";
import type { Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  findWorktreeProcesses,
  terminatePids,
} from "../../adapters/worktree-processes.js";
import { ConflictError } from "../domain/errors.js";
import { actionableCard } from "./card-target.js";
import { killSessionProcesses } from "./cleanup.js";

interface DoneStopDeps {
  find: typeof findWorktreeProcesses;
  kill: typeof killSessionProcesses;
  terminate: typeof terminatePids;
}

export const doneStopTools: DoneStopDeps = {
  find: findWorktreeProcesses,
  kill: killSessionProcesses,
  terminate: terminatePids,
};

function withTmux(session: Session): session is Session & {
  tmuxSession: string;
} {
  return session.tmuxSession != null;
}

/**
 * Stop every live session of a Done card and keep its files.
 *
 * @remarks Siblings stop first and the active session last, so the active pointer never moves. Each
 * session is marked stopped in the same store step that checks Done, before its kill, so the watcher
 * never reports a lost session and a card that left Done keeps its session. Nothing is removed from disk.
 */
export async function stopDoneCard(cardId: string): Promise<void> {
  const first = store.getCard(cardId);
  if (first?.column !== "done") return;
  const sessions = (first.sessions ?? []).filter(withTmux);
  const ordered = [
    ...sessions.filter((s) => s.id !== first.activeSessionId),
    ...sessions.filter((s) => s.id === first.activeSessionId),
  ];
  let failure: Error | undefined;
  for (const { id } of ordered) {
    try {
      const card = store.getCard(cardId);
      const session = card?.sessions?.find((s) => s.id === id);
      if (card?.column !== "done" || !session?.tmuxSession) continue;
      const pids = await doneStopTools.find(
        session.workspacePath ?? "",
        session.tmuxSession,
      );
      const tmuxSession = session.tmuxSession;
      if (!(await store.markSessionStopped(cardId, id, tmuxSession))) continue;
      await doneStopTools.kill(tmuxSession);
      await doneStopTools.terminate(pids);
    } catch (err) {
      failure ??= err instanceof Error ? err : new Error(String(err));
    }
  }
  if (failure) throw failure;
}

/**
 * Stop the live sessions of a Done card on the user's request.
 *
 * @remarks Refuses with 409 unless the card is in Done and its active session is live, so the button
 * and the call agree. A grouped member answers 409 through `actionableCard`.
 */
export async function stopDoneSession(cardId: string): Promise<void> {
  const card = actionableCard(cardId);
  if (card.column !== "done") {
    throw new ConflictError("only a Done card's session can be stopped");
  }
  if (!card.tmuxSession) throw new ConflictError("card has no live session");
  await stopDoneCard(card.id);
}

/**
 * Stop the live sessions of every Done card once after an upgrade, then record that it ran.
 *
 * @remarks The persisted flag keeps a later boot from stopping a session the user restarted. A card
 * whose stop fails is logged and does not hold back the flag or the other cards.
 */
export async function stopDoneCardsOnUpgrade(): Promise<void> {
  if (store.getDoneStopApplied()) return;
  for (const card of store.listCards(ALL_BOARDS)) {
    if (card.column !== "done" || !(card.sessions ?? []).some(withTmux)) {
      continue;
    }
    await stopDoneCard(card.id).catch((err: unknown) => {
      console.warn(
        `[done-stop] upgrade stop failed for ${card.identifier}: ${(err as Error).message}`,
      );
    });
  }
  await store.setDoneStopApplied();
}
