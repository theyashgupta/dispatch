import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateTmuxEnv } from "../test-support/fixtures.js";

const env = await isolateTmuxEnv();
const scenarioDir = path.join(env.root, "scenarios");
fs.mkdirSync(scenarioDir, { recursive: true });
process.env.FAKE_CLAUDE_SCENARIO_DIR = scenarioDir;
const { writeFakeClaudeTui } =
  await import("../test-support/fake-claude-tui.js");
writeFakeClaudeTui(env.binDir);
const { store } = await import("../store/board.store.js");
const { run } = await import("../adapters/exec.js");
const { TMUX_SERVER_ARGS } = await import("../adapters/tmux.js");
const { killTtyd } = await import("../adapters/ttyd.js");
const { reconcileSessions } = await import("./reconcile.js");
const { setHooksRuntime } = await import("../services/infra/config-holder.js");
const { removeOrchestratorCardsOnUpgrade } =
  await import("../services/orchestration/done-stop.js");
const { resumeLostAtBoot } =
  await import("../services/orchestration/supervisor-boot.js");
const { hasRunningSession } = await import("../../shared/running-group.js");
const { SBX, setupSupervisedBoard, startSupervised, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await setupSupervisedBoard();

after(async () => {
  await stopSupervisedTmux();
  env.cleanup();
});

/** True while the private tmux server holds a session of exactly this name. */
async function tmuxHas(name: string): Promise<boolean> {
  try {
    await run("tmux", [...TMUX_SERVER_ARGS, "has-session", "-t", `=${name}`]);
    return true;
  } catch {
    return false;
  }
}

void test(
  "the upgrade step kills legacy orchestrator sessions, also one that died mid-start, removes their cards, and the boot resumes the lost loop card",
  { skip: !env.canRunRealTmux, timeout: 240_000 },
  async () => {
    const loop = await startSupervised({
      tmpRoot: env.root,
      title: "orch-boot-loop",
      shell: true,
    });
    fs.writeFileSync(
      path.join(scenarioDir, `${loop.card().id}.json`),
      JSON.stringify({
        transcriptPath: loop.transcript,
        statusRows: ["  ? for shortcuts"],
      }),
    );

    const orch = await store.createLocalCard(SBX, "Orchestrator: main", "");
    const name = `dsp-${orch.identifier}`;
    await run("tmux", [
      ...TMUX_SERVER_ARGS,
      "new-session",
      "-d",
      "-s",
      name,
      "sleep 600",
    ]);
    await store.completeStart(orch.id, undefined, {
      workspacePath: fs.mkdtempSync(path.join(env.root, "orch-ws-")),
      tmuxSession: name,
      branch: "orchestrator",
    });
    Object.assign(store.getCard(orch.id)!, { source: "orchestrator" });
    await store.setCardLaunch(orch.id, { direction: "" });
    assert.equal(await tmuxHas(name), true);

    const midStart = await store.createLocalCard(
      SBX,
      "Orchestrator: infra",
      "",
    );
    const midStartName = `dsp-${midStart.identifier}`;
    await run("tmux", [
      ...TMUX_SERVER_ARGS,
      "new-session",
      "-d",
      "-s",
      midStartName,
      "sleep 600",
    ]);
    Object.assign(store.getCard(midStart.id)!, { source: "orchestrator" });
    assert.equal(store.getCard(midStart.id)?.tmuxSession, undefined);

    try {
      await run("tmux", [
        ...TMUX_SERVER_ARGS,
        "kill-session",
        "-t",
        `=${loop.session().tmuxSession}`,
      ]);
      await removeOrchestratorCardsOnUpgrade();
      await reconcileSessions();
      assert.equal(loop.card().sessionLost, true);
      const lines: string[] = [];
      await resumeLostAtBoot({
        sample: () => Promise.resolve(),
        log: (line) => lines.push(line),
      });

      assert.equal(await tmuxHas(name), false);
      assert.equal(await tmuxHas(midStartName), false);
      assert.equal(store.getCard(orch.id), undefined);
      assert.equal(store.getCard(midStart.id), undefined);
      assert.deepEqual(lines, [
        `[supervisor] boot resume ${loop.card().identifier}: resumed`,
      ]);
      assert.ok(hasRunningSession(loop.card()));

      const cards = JSON.stringify(store.listCards(SBX));
      await removeOrchestratorCardsOnUpgrade();
      assert.equal(JSON.stringify(store.listCards(SBX)), cards);

      await store.load();
      assert.equal(store.getCard(orch.id), undefined);
    } finally {
      killTtyd(loop.name);
    }
  },
);
