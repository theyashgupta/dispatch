import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { BoardKey, Card } from "../../../shared/types.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { orchestrationSummary } = await import("./orchestration-summary.js");

afterEach(() => {
  setBoardRepository(store);
});

const BOARD = "ORCA" as BoardKey;

function card(id: string, extra: Partial<Card>): Card {
  return { id, identifier: `G-${id}`, column: "in_progress", ...extra } as Card;
}

function install(
  cards: Card[],
  policy: { concurrencyCap: number; budgetPerGroup: number | null } | null,
): void {
  setBoardRepository(
    fakeBoardRepository({
      getBoard: () =>
        policy === null ? undefined : ({ key: BOARD, policy } as never),
      getCard: () => undefined,
      listCards: () => cards,
      isStarting: () => false,
    }),
  );
}

test("orchestrationSummary lists the groups with loop progress or a session outside Done, with the board budget", () => {
  install(
    [
      card("loop", {
        source: "group",
        tmuxSession: "dsp-loop",
        sessions: [{ id: "s1", cost: 1.25 }] as never,
        loopProgress: {} as never,
      }),
      card("sessions-only", {
        source: "group",
        sessions: [{ id: "s2", cost: 0.5 }] as never,
      }),
      card("progress-only", { source: "group", loopProgress: {} as never }),
      card("queued", { source: "group" }),
      card("finished", {
        source: "group",
        column: "done",
        loopProgress: {} as never,
      }),
      card("plain", { sessions: [{ id: "s3", cost: 9 }] as never }),
    ],
    { concurrencyCap: 3, budgetPerGroup: 20 },
  );
  assert.deepEqual(orchestrationSummary(BOARD), {
    concurrencyCap: 3,
    runningLoops: 1,
    groups: [
      {
        cardId: "loop",
        groupId: "G-loop",
        cost: 1.25,
        budget: 20,
      },
      {
        cardId: "sessions-only",
        groupId: "G-sessions-only",
        cost: 0.5,
        budget: 20,
      },
      {
        cardId: "progress-only",
        groupId: "G-progress-only",
        cost: 0,
        budget: 20,
      },
    ],
  });
});

test("orchestrationSummary answers a null budget and cap when the board is gone", () => {
  install([card("g", { source: "group", loopProgress: {} as never })], null);
  const summary = orchestrationSummary(BOARD);
  assert.equal(summary.concurrencyCap, null);
  assert.equal(summary.runningLoops, 0);
  assert.equal(summary.groups[0]?.budget, null);
});
