import path from "node:path";
import type { Board, BoardKey, Card } from "../../../shared/types.js";
import {
  boardRepository as store,
  compareTodoOrder,
} from "../../store/board-repository.js";
import { isReadyBlocked } from "../domain/blocked-by.js";
import { ValidationError } from "../../shared/errors/index.js";
import { checkCap } from "../domain/orchestrator-policy.js";
import { playbookExists } from "../../modules/playbooks/index.js";
import {
  boardRefusal,
  dependencyDone,
  getBoard,
  isLiveSessionCard,
  isRunningCard,
  runningLoops,
  withCapLock,
} from "./boards.js";
import { memoryCheck } from "./memory-governor.js";
import {
  commitCardStart,
  ParkedStartError,
  prepareCardStart,
} from "./start-session.js";

export const RETRY_MS = 60_000;

type Outcome = "started" | "skipped" | "memory-wait" | "cap-wait";

const retryTimers = new Map<BoardKey, NodeJS.Timeout>();

function boardRepos(board: Board): { path: string; base: string }[] {
  if (board.repositories.length === 0) throw boardRefusal("no-repositories");
  return board.repositories.map((r) => {
    if (!r.baseBranch)
      throw new ValidationError("missing-base", { path: r.path });
    return { path: r.path, base: r.baseBranch };
  });
}

function stillReady(card: Card | undefined): card is Card {
  return (
    card !== undefined &&
    isReadyBlocked(card, dependencyDone) &&
    !isRunningCard(card) &&
    !isLiveSessionCard(card)
  );
}

function armRetry(boardKey: BoardKey): void {
  if (retryTimers.has(boardKey)) return;
  const timer = setTimeout(() => {
    retryTimers.delete(boardKey);
    startUnblockedCards(boardKey).catch((err: unknown) =>
      console.warn(`[blocked-start] retry failed: ${(err as Error).message}`),
    );
  }, RETRY_MS);
  timer.unref?.();
  retryTimers.set(boardKey, timer);
}

async function firstExistingPlaybook(
  names: (string | null | undefined)[],
): Promise<string | undefined> {
  for (const name of names) {
    if (name && (await playbookExists(name))) return name;
  }
  return undefined;
}

function wait(
  card: Card,
  reason: string,
  outcome: "memory-wait" | "cap-wait",
): Outcome {
  console.log(`[blocked-start] ${card.identifier} waits: ${reason}`);
  return outcome;
}

/** Try to start one ready blocked card inside the cap lock. See docs/adr/start-capacity.md. */
async function startOne(boardKey: BoardKey, id: string): Promise<Outcome> {
  return withCapLock(async () => {
    const card = store.getCard(id);
    if (!stillReady(card)) return "skipped";
    try {
      const board = getBoard(boardKey);
      const playbook = await firstExistingPlaybook([
        card.launch?.playbook,
        card.startIntent?.playbook,
        board.policy.groupPlaybook,
      ]);
      const direction = card.launch?.direction ?? card.extraDirection ?? "";
      let workspace: NonNullable<Card["workspace"]> | undefined;
      if (!card.workspace?.repos.length) {
        const repos = boardRepos(board);
        workspace = {
          folder: path.dirname(repos[0]?.path ?? ""),
          repos,
        };
      }
      const start = { extraDirection: direction, playbook, workspace };
      const config = await prepareCardStart(card.id, start);
      const memory = memoryCheck(boardKey);
      if (!memory.ok) return wait(card, memory.reason, "memory-wait");
      const cap = checkCap({
        policy: board.policy,
        runningLoops: runningLoops(boardKey),
      });
      if (!cap.ok) return wait(card, cap.reason, "cap-wait");
      await commitCardStart(card.id, config, start, () =>
        store.setCardLaunch(card.id, {
          direction,
          ...(playbook ? { playbook } : {}),
        }),
      );
      store.appendOrchestrationEvent({
        boardKey,
        cardId: card.id,
        sessionId: null,
        kind: "supervisor_action",
        data: { action: "auto_start", blockedBy: card.blockedBy ?? [] },
        ts: new Date().toISOString(),
      });
      console.log(`[blocked-start] ${card.identifier} started`);
      return "started";
    } catch (err) {
      if (err instanceof ParkedStartError && !card.startError) {
        await store.setStartError(card.id, {
          step: "starting",
          stderr: err.message,
          variant: "generic",
          newSession: true,
        });
      }
      console.warn(
        `[blocked-start] ${card.identifier} skipped: ${(err as Error).message}`,
      );
      return "skipped";
    }
  });
}

/** Start the ready blocked To Do cards of a board one at a time. See docs/adr/start-capacity.md. */
export async function startUnblockedCards(boardKey: BoardKey): Promise<void> {
  try {
    const ready = store
      .listCards(boardKey)
      .filter(stillReady)
      .sort(compareTodoOrder);
    for (const card of ready) {
      const outcome = await startOne(boardKey, card.id);
      if (outcome === "memory-wait" || outcome === "cap-wait") {
        armRetry(boardKey);
        if (outcome === "memory-wait") return;
      }
    }
  } catch (err) {
    console.warn(`[blocked-start] sweep failed: ${(err as Error).message}`);
  }
}
