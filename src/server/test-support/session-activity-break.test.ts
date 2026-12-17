import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "./fixtures.js";
import { writeFakeClaudeTui } from "./fake-claude-tui.js";

const env = isolateEnv();
const { run } = await import("../shared/exec/index.js");
const { TMUX_SERVER_ARGS, capturePane, sendKeys, sendLiteral } =
  await import("../shared/tmux/index.js");
const { resolveBinaryPath } = await import("../shared/binary/index.js");
const { readPaneActivity } = await import("../modules/providers/index.js");
const { publishActivity, subscribeActivity } =
  await import("../shared/session-activity.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

after(async () => {
  await run("tmux", [...TMUX_SERVER_ARGS, "kill-server"]).catch(
    () => undefined,
  );
  env.cleanup();
});

const QUIET_MS = 800;

async function until(done: () => boolean, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 40));
}

/**
 * The pane poller of the watcher in miniature: the same parse and publish calls, driven by the test
 * because a tick of the real watcher needs a card, a store and a status sink.
 */
function poll(name: string, key: string): () => void {
  let stopped = false;
  void (async () => {
    while (!stopped) {
      try {
        const pane = await capturePane(`=${name}:`, { join: true });
        publishActivity(key, readPaneActivity(pane, new Date()));
      } catch {
        publishActivity(key, null);
        return;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  })();
  return () => {
    stopped = true;
  };
}

void test(
  "a slow turn, an advisor line, a quiet stretch, a running tool, a failed tool and an exit give the expected activity frames",
  { skip: !hasTmux, timeout: 30000 },
  async () => {
    const dir = fs.mkdtempSync(path.join(env.root, "break-"));
    const scenarioFile = path.join(dir, "scenario.json");
    fs.writeFileSync(
      scenarioFile,
      JSON.stringify({
        loop: {
          onStart: [
            { print: "❯ build the thing" },
            { statusRows: ["✻ Effecting… (5s · ↓ 1.2k tokens)"] },
            { sleepMs: 500 },
            { print: "● Advising using Fable 5.2" },
            { sleepMs: QUIET_MS },
            { print: "⏺ Bash(npm run build)" },
            { print: "  ⎿  Running…" },
            { sleepMs: 500 },
            { print: "⏺ Bash(npm test)" },
            { print: "  ⎿  Error: Exit code 1" },
          ],
        },
      }),
    );
    const bin = writeFakeClaudeTui(dir);
    const name = "activity-break";
    await run("tmux", [
      ...TMUX_SERVER_ARGS,
      "new-session",
      "-d",
      "-s",
      name,
      "-x",
      "100",
      "-y",
      "30",
      `FAKE_CLAUDE_SCENARIO='${scenarioFile}' '${bin}'`,
    ]);

    await new Promise((r) => setTimeout(r, 300));
    await sendLiteral(name, "go");
    await sendKeys(name, ["Enter"]);

    const frames: { labels: string[]; at: number }[] = [];
    const off = subscribeActivity(name, (a) =>
      frames.push({ labels: a.items.map((i) => i.label), at: Date.now() }),
    );
    const stop = poll(name, name);
    try {
      await until(() => frames.length >= 3);
      assert.deepEqual(
        frames.slice(0, 3).map((f) => f.labels),
        [
          ["Effecting"],
          ["Advising using Fable 5.2", "Effecting"],
          ["Bash · npm run build", "Advising using Fable 5.2", "Effecting"],
        ],
      );
      assert.ok(
        frames[2].at - frames[1].at >= QUIET_MS - 100,
        "no frame was sent during the quiet stretch",
      );

      await until(() => frames.length >= 4);
      assert.deepEqual(frames[3]?.labels, [
        "Advising using Fable 5.2",
        "Effecting",
      ]);

      await run("tmux", [...TMUX_SERVER_ARGS, "kill-session", "-t", name]);
      await until(() => frames.length >= 5);
      assert.deepEqual(frames[4]?.labels, []);
      assert.equal(frames.length, 5);
    } finally {
      stop();
      off();
    }
  },
);
