import assert from "node:assert/strict";
import type { Column } from "../../shared/types.js";
import { store } from "../store/board.store.js";
import { applyHookEvent } from "../services/orchestration/hook-events.js";
import { permissionWaitOf } from "../services/orchestration/supervisor-record.js";
import {
  initialWatchdogMemory,
  runWatchdogTick,
} from "../modules/card-status/card-watchdog.service.js";
import { fakeWatchdogDeps, listWorkerIn } from "./fake-watchdog-deps.js";
import { setPaneStatusSink } from "../adapters/markers/watcher.js";
import {
  paneMarkerGone,
  paneMarkerSeen,
  paneOutputSeen,
  startCardStatus,
  type PendingEntry,
} from "../modules/card-status/index.js";

export type HookBody = NonNullable<Parameters<typeof applyHookEvent>[2]> &
  Record<string, unknown>;

/**
 * What the real world shows the watchdog: the status the session list gives for the session (none
 * when the list has no entry), the text of its pane, or a pane that is gone.
 */
export interface WatchdogView {
  status?: string;
  pane?: string;
  gone?: boolean;
}

export type RuleStep =
  | { event: HookBody }
  | { watchdog: WatchdogView }
  | { drag: Column }
  | { expect: Column };

export const PROMPT: RuleStep = {
  event: { hook_event_name: "UserPromptSubmit" },
};

/** Wire the pane watcher to the card status module, as the server boot does. */
export function wirePaneStatus(): void {
  setPaneStatusSink({
    markerSeen: paneMarkerSeen,
    markerGone: paneMarkerGone,
    outputSeen: paneOutputSeen,
  });
}

/**
 * Wire the idle check to a fake session list that answers at once, and return its stop function.
 *
 * @remarks `answers` gives one status for each read and repeats the last one. A null answer is a
 * read that failed or found no entry.
 */
export function fakeSessionList(
  answers: readonly (string | null)[] = ["idle"],
  dispatchWorks: () => boolean = () => false,
): () => void {
  let reads = 0;
  return startCardStatus({
    readSession: () => {
      const status = answers[Math.min(reads++, answers.length - 1)];
      return Promise.resolve(status === null ? null : { status });
    },
    dispatchWorks,
    dialogWaits: (cardId, sessionId) =>
      permissionWaitOf(cardId, sessionId) !== undefined,
    delayMs: 0,
  });
}

/** Wait until an idle check with no delay has run and its move is in the store. */
export async function idleCheckSettled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
  await store.clearNotice("no-such-card");
}

/** One main-session Stop event with the documented pending work lists, empty unless given. */
export function stopStep(
  text: string,
  pending: {
    background_tasks?: PendingEntry[];
    session_crons?: PendingEntry[];
  } = {},
): RuleStep {
  return {
    event: {
      hook_event_name: "Stop",
      session_id: "conv-rule",
      last_assistant_message: text,
      stop_hook_active: false,
      background_tasks: [],
      session_crons: [],
      ...pending,
    },
  };
}

/** One entry of the documented `background_tasks` list for a task that still runs. */
export function runningTask(
  type: "shell" | "subagent" | "monitor",
): Record<string, string> {
  return {
    id: `task-${type}`,
    type,
    status: "running",
    description: `invented ${type} task`,
  };
}

export const ARMED_WAKE = {
  id: "cron-1",
  schedule: "*/15 * * * *",
  recurring: true,
  prompt: "look at the build again",
};

/** A pane whose turn ended with `text`, with no busy sign and no background work on it. */
export function endedPane(text: string): string {
  return `⏺ ${text}\n✻ Worked for 6s · done 4:01 AM\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n`;
}

/**
 * Run the watchdog two ticks, 20 s apart, over one session with fake reads built from `view`.
 *
 * @remarks Two ticks are the streak the watchdog needs before it reports a verdict, as the real timer gives.
 */
export async function watchdogTwice(
  ids: { cardId: string; sessionId: string },
  view: WatchdogView,
): Promise<void> {
  const session = store
    .getCard(ids.cardId)
    ?.sessions?.find((s) => s.id === ids.sessionId);
  const tmux = session?.tmuxSession ?? "";
  if (view.gone !== true)
    assert.ok(tmux, "setup: the session has a tmux session");
  const { deps, world } = fakeWatchdogDeps();
  if (view.gone !== true) {
    if (view.status !== undefined)
      listWorkerIn(world, "/folder-a", tmux, {
        sessionId: "conv-rule",
        status: view.status,
      });
    else {
      world.pids?.set(tmux, [100]);
      world.table?.set(100, [101]);
    }
  }
  if (view.pane !== undefined) world.text.set(`=${tmux}:`, view.pane);
  const memory = initialWatchdogMemory(0);
  await runWatchdogTick(memory, deps, 0);
  await runWatchdogTick(memory, deps, 20_000);
}

/** The live column of a card, or undefined for an unknown card. */
export const columnOf = (cardId: string): Column | undefined =>
  store.getCard(cardId)?.column;

/**
 * Play hook events and user drags on a live session, and check each `expect` step on the way.
 *
 * @remarks The idle check of a turn end settles before the next step, as it does when a person reads.
 */
export async function playSteps(
  ids: { cardId: string; sessionId: string },
  steps: readonly RuleStep[],
): Promise<void> {
  for (const [i, step] of steps.entries()) {
    if ("event" in step) {
      await applyHookEvent(ids.cardId, ids.sessionId, step.event);
      if (step.event.hook_event_name === "Stop") await idleCheckSettled();
    } else if ("watchdog" in step) await watchdogTwice(ids, step.watchdog);
    else if ("drag" in step) await store.moveCardManual(ids.cardId, step.drag);
    else assert.equal(columnOf(ids.cardId), step.expect, `setup step ${i}`);
  }
}

/**
 * Assert the one rule of In progress for the final column of a card.
 *
 * @remarks The fixed `In progress rule` prefix tells a rule failure from a setup failure in the test output.
 */
export function assertRule(cardId: string, works: boolean): void {
  const column = columnOf(cardId);
  assert.ok(column, "setup: the card exists");
  if (works)
    assert.equal(
      column,
      "in_progress",
      "In progress rule: the card works, so it must stay in In progress",
    );
  else
    assert.notEqual(
      column,
      "in_progress",
      "In progress rule: nothing works for the card, so it must not be in In progress",
    );
}
