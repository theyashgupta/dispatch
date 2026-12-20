import { ALL_BOARDS } from "../../../shared/board-key.js";
import type { Session } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  findWorktreeProcesses,
  terminatePids,
} from "../../adapters/worktree-processes.js";
import { hasSession } from "../../shared/tmux/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { actionableCard } from "./card-target.js";
import { killSessionProcesses, streamTools } from "./cleanup.js";

interface DoneStopDeps {
  find: typeof findWorktreeProcesses;
  kill: typeof killSessionProcesses;
  terminate: typeof terminatePids;
  has: (name: string) => Promise<boolean>;
}

export const doneStopTools: DoneStopDeps = {
  find: findWorktreeProcesses,
  kill: killSessionProcesses,
  terminate: terminatePids,
  has: (name) => hasSession(`=${name}`),
};

/** True for a session with a tmux pane or a stream session not yet stopped. */
function live(session: Session): boolean {
  return (
    session.tmuxSession != null ||
    (session.runtime === "stream" && session.state !== "stopped")
  );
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
  const sessions = (first.sessions ?? []).filter(live);
  const ordered = [
    ...sessions.filter((s) => s.id !== first.activeSessionId),
    ...sessions.filter((s) => s.id === first.activeSessionId),
  ];
  let failure: Error | undefined;
  for (const { id } of ordered) {
    try {
      const card = store.getCard(cardId);
      const session = card?.sessions?.find((s) => s.id === id);
      if (card?.column !== "done" || !session || !live(session)) continue;
      if (session.tmuxSession == null) {
        if (await store.markSessionStopped(cardId, id)) {
          await streamTools.stop(id);
        }
        continue;
      }
      const pids = await doneStopTools.find(
        session.workspacePath ?? "",
        session.tmuxSession,
      );
      const tmuxSession = session.tmuxSession;
      if (!(await store.markSessionStopped(cardId, id, tmuxSession))) continue;
      await doneStopTools.kill(tmuxSession);
      await doneStopTools.terminate(pids);
      if (session.runtime === "stream") await streamTools.stop(id);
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
  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!card.tmuxSession && !(active && live(active))) {
    throw new ConflictError("card has no live session");
  }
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
    if (card.column !== "done" || !(card.sessions ?? []).some(live)) {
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

/**
 * Kill the tmux sessions of every legacy board orchestrator card, then remove those cards.
 *
 * @remarks The names include `dsp-<branch>` and `dsp-<identifier>`, because a start that died
 * before it stored `tmuxSession` leaves a session under one of them.
 */
export async function removeOrchestratorCardsOnUpgrade(): Promise<void> {
  const cards = store
    .listCards(ALL_BOARDS)
    .filter((c) => c.source === "orchestrator");
  if (cards.length === 0) return;
  for (const card of cards) {
    const sessions = card.sessions ?? [];
    const names = new Set(
      [
        card.tmuxSession,
        `dsp-${card.identifier}`,
        card.branch && `dsp-${card.branch}`,
        ...sessions.map((s) => s.tmuxSession),
        ...sessions.map((s) => s.branch && `dsp-${s.branch}`),
      ].filter((n): n is string => typeof n === "string" && n !== ""),
    );
    for (const name of names) {
      if (!(await doneStopTools.has(name))) continue;
      await doneStopTools.kill(name).catch(() => undefined);
      if (await doneStopTools.has(name)) {
        console.warn(
          `[done-stop] orchestrator session ${name} of ${card.identifier} not stopped`,
        );
      } else {
        console.log(
          `[done-stop] stopped orchestrator session ${name} of ${card.identifier}`,
        );
      }
    }
  }
  await store.removeOrchestratorCards();
}
