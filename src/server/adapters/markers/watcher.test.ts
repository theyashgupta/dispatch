import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { StatusChannel } from "../../../shared/types.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { setPaneSink, setPaneStatusSink, startMarkerWatcher } =
  await import("./watcher.js");
const { assertRule, columnOf, endedPane, wirePaneStatus } =
  await import("../../test-support/in-progress-rule.js");
await store.load();
wirePaneStatus();

after(() => {
  setPaneSink(null);
  setPaneStatusSink(null);
  env.cleanup();
});

const TICK_MS = 2000;

/**
 * Run one full watcher tick and resolve when it has ended.
 *
 * @remarks The watcher arms its next tick as the last step of a tick, so the mock takes that timer as
 * the end signal and drops it. No loop stays behind and no test waits on the clock.
 */
function tick(channel: StatusChannel): Promise<void> {
  return new Promise((resolve) => {
    const real = globalThis.setTimeout;
    const timer = mock.method(globalThis, "setTimeout", ((
      run: () => void,
      ms?: number,
    ) => {
      if (ms !== TICK_MS) return real(run, ms);
      timer.mock.restore();
      resolve();
      return real(() => undefined, 0);
    }) as typeof setTimeout);
    startMarkerWatcher(channel);
  });
}

interface WatchRow {
  name: string;
  channel: StatusChannel;
  routed: boolean;
  panes: string[];
  todo?: string;
}

const DONE = endedPane("DISPATCH_STATUS: DONE - built the list");
const ASK = endedPane("DISPATCH_STATUS: NEEDS_INPUT - pick a name");
const LATCHED = "one hook event turns the pane scan off for good";
const NO_MARKER = "a pane with no valid status word moves nothing";

const ROWS: WatchRow[] = [
  ...(["auto", "pane"] as const).flatMap((channel) => [
    {
      name: `a DONE line of a session with no hook event on channel ${channel}`,
      channel,
      routed: false,
      panes: [DONE],
    },
    {
      name: `a NEEDS_INPUT line of a session with no hook event on channel ${channel}`,
      channel,
      routed: false,
      panes: [ASK],
    },
  ]),
  {
    name: "plain text of a session with no hook event",
    channel: "auto",
    routed: false,
    panes: [endedPane("I changed the two files.")],
    todo: NO_MARKER,
  },
  {
    name: "an unknown status word of a session with no hook event",
    channel: "auto",
    routed: false,
    panes: [endedPane("DISPATCH_STATUS: FIXES PUSHED - round two")],
    todo: NO_MARKER,
  },
  {
    name: "a bold DONE line of a session with no hook event",
    channel: "auto",
    routed: false,
    panes: [endedPane("**DISPATCH_STATUS: DONE - built the list**")],
  },
  {
    name: "a DONE line whose Stop event was lost",
    channel: "auto",
    routed: true,
    panes: [DONE],
    todo: LATCHED,
  },
  {
    name: "a NEEDS_INPUT line whose Stop event was lost",
    channel: "auto",
    routed: true,
    panes: [ASK],
    todo: LATCHED,
  },
  {
    name: "a DONE line of a Claude that the user started by hand after a hooked one",
    channel: "auto",
    routed: true,
    panes: ["$ \n", DONE],
    todo: LATCHED,
  },
  {
    name: "a DONE line on channel hooks with a CLI that sends no hook event",
    channel: "hooks",
    routed: false,
    panes: [DONE],
    todo: "the channel hooks never scans the pane",
  },
];

for (const [i, row] of ROWS.entries()) {
  void test(
    `${row.name} takes the card out of In progress`,
    { todo: row.todo },
    async () => {
      const name = `watch-rule-${i}`;
      const created = await store.createLocalCard(DEFAULT_BOARD_KEY, name, "");
      await store.completeStart(created.id, undefined, {
        workspacePath: env.root,
        tmuxSession: `dsp-${name}`,
        branch: name,
      });
      if (row.routed) {
        await store.mintHookChannel(created.id, `token-${name}-0123456789`);
        await store.markHookRouted(
          created.id,
          undefined,
          "2026-12-01T00:00:00.000Z",
        );
      }
      const before = store.getCard(created.id);
      assert.equal(before?.hookRoutedAt != null, row.routed, "setup: latch");
      assert.equal(before?.column, "in_progress", "setup: start column");
      const seen: string[] = [];
      setPaneSink((sample) => {
        if (sample.cardId === created.id) seen.push(sample.pane.trim());
      });
      for (const pane of row.panes) {
        fs.writeFileSync(path.join(fake.state, `pane.dsp-${name}`), pane);
        await tick(row.channel);
        await tick(row.channel);
      }
      assert.deepEqual(
        seen,
        row.panes.flatMap((pane) => [pane.trim(), pane.trim()]),
        "setup: the watcher captured each pane",
      );
      assert.ok(columnOf(created.id));
      assertRule(created.id, false);
    },
  );
}
