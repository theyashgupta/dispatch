import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { PERMISSION_MARKER_PREFIX } from "../../../shared/marker-key.js";
import type { PaneSample } from "./watcher.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const tmux = await import("../../shared/tmux/index.js");
const { run } = await import("../../shared/exec/index.js");
const { resolveBinaryPath } = await import("../../shared/binary/index.js");
const { setPaneSink, startMarkerWatcher } = await import("./watcher.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

after(async () => {
  setPaneSink(null);
  await run("tmux", [...tmux.TMUX_SERVER_ARGS, "kill-server"]).catch(
    () => undefined,
  );
  env.cleanup();
});

const PANE_TEXT = "pane-sink-probe-line";

async function until(check: () => boolean, ms = 8_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

await store.load();
let cardId = "";
let sessionId = "";
let tmuxName = "";
if (hasTmux) {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "sink", "");
  tmuxName = `dsp-${card.id}`;
  await tmux.newSession(tmuxName, env.root, [
    "sh",
    "-c",
    `echo ${PANE_TEXT}; sleep 60`,
  ]);
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: tmuxName,
    branch: card.id,
  });
  await store.mintHookChannel(card.id, "pane-sink-token-0123456789abcdef");
  await store.markHookRouted(card.id, undefined, new Date().toISOString());
  const live = store.getCard(card.id)!;
  cardId = live.id;
  sessionId = live.activeSessionId!;
}

void test(
  "the sink receives the captured pane of a hook-routed session, so it runs before the channel gate",
  { skip: !hasTmux },
  async () => {
    const samples: PaneSample[] = [];
    setPaneSink((sample) => {
      samples.push(sample);
    });
    startMarkerWatcher("auto");
    assert.ok(await until(() => samples.some((s) => s.cardId === cardId)));
    const sample = samples.find((s) => s.cardId === cardId)!;
    assert.equal(sample.sessionId, sessionId);
    assert.equal(sample.tmuxSession, tmuxName);
    assert.ok(sample.pane.includes(PANE_TEXT));
  },
);

void test(
  "a throwing or rejecting sink does not stop the tick",
  { skip: !hasTmux },
  async () => {
    let syncCalls = 0;
    setPaneSink(() => {
      syncCalls++;
      throw new Error("sync sink failure");
    });
    assert.ok(await until(() => syncCalls >= 2));
    let asyncCalls = 0;
    setPaneSink(() => {
      asyncCalls++;
      return Promise.reject(new Error("async sink failure"));
    });
    assert.ok(await until(() => asyncCalls >= 2));
    let healthyCalls = 0;
    setPaneSink(() => {
      healthyCalls++;
    });
    assert.ok(await until(() => healthyCalls >= 1));
  },
);

const OLD_LINE = "DISPATCH_STATUS: NEEDS_INPUT - old question";
const noticed: (string | null | undefined)[] = [];
store.on("activity", (e: { type: string; cardId?: string | null }) => {
  if (e.type === "status_needs_input") noticed.push(e.cardId);
});

/**
 * Start a pane-routed card whose pane shows an old status line, and open a permission dialog on the
 * first sample that shows it.
 *
 * @remarks The sink runs before the size probe of the same scan, so the dialog opens during it.
 */
async function dialogOverOldLine(title: string) {
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  let samples = 0;
  setPaneSink(async (sample) => {
    if (sample.cardId !== id || !sample.pane.includes(OLD_LINE)) return;
    samples++;
    if (samples === 1)
      await store.applyMarker(
        id,
        sample.sessionId,
        "needs_input",
        "waiting on permission for Bash",
        `${PERMISSION_MARKER_PREFIX}1`,
        "status_needs_input",
      );
  });
  await tmux.newSession(`dsp-${id}`, env.root, [
    "sh",
    "-c",
    `echo '${OLD_LINE}'; sleep 60`,
  ]);
  await store.completeStart(id, undefined, {
    workspacePath: env.root,
    tmuxSession: `dsp-${id}`,
    branch: id,
  });
  return {
    card: () => store.getCard(id)!,
    notices: () => noticed.filter((c) => c === id).length,
    moreSamples: (count: number) => {
      const from = samples;
      return until(() => samples >= from + count, 15_000);
    },
  };
}

void test(
  "a dialog that opens during the size probe is not replaced by an old status line",
  { skip: !hasTmux },
  async () => {
    const dialog = await dialogOverOldLine("probe-gap");
    assert.ok(await dialog.moreSamples(3));
    assert.equal(dialog.card().statusReason, "waiting on permission for Bash");
    assert.equal(dialog.notices(), 1);
  },
);

void test(
  "an old status line does not undo a user drag while a permission dialog is open",
  { skip: !hasTmux },
  async () => {
    const dialog = await dialogOverOldLine("drag-back");
    assert.ok(await dialog.moreSamples(1));
    await store.moveCardManual(dialog.card().id, "in_progress");
    assert.ok(await dialog.moreSamples(3));
    assert.equal(dialog.card().column, "in_progress");
    assert.equal(dialog.notices(), 1);
  },
);
