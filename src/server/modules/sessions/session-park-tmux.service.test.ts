import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import {
  isolateTmuxEnv,
  waitFor,
  writeFakeRepl,
} from "../../test-support/fixtures.js";

import { PARK_REFUSALS } from "../../../shared/session-park.js";

const env = await isolateTmuxEnv();
const { resumeParkedSession } = await import("./session-resume.service.js");
const { killTtyd } = await import("../../adapters/ttyd.js");
const tmux = await import("../../shared/tmux/index.js");
const { store } = await import("../../store/board.store.js");
const { SBX, setupSupervisedBoard, bootLaunchAttempts } =
  await import("../../test-support/supervised-session.js");
const { launchClaude, READY } =
  await import("../../services/orchestration/steps.js");
const { readCurrentVersion } =
  await import("../../services/orchestration/update.js");
const { stopDoneCard } =
  await import("../../services/orchestration/done-stop.js");
const { supervisePane } =
  await import("../../services/orchestration/supervisor-registry.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { parkSession } = await import("./session-park.service.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await setupSupervisedBoard();
after(async () => {
  await env.killServer();
  env.cleanup();
});

async function start(title: string, stuck = false) {
  const cwd = path.join(env.root, title);
  fs.mkdirSync(cwd);
  writeFakeRepl(env, path.join(cwd, "argv"), stuck ? {} : { stateDir: cwd });
  if (!stuck) fs.writeFileSync(path.join(cwd, "child"), "");
  const { id } = await store.createLocalCard(SBX, title, "");
  const tmuxSession = "dsp-" + title;
  const target = "=" + tmuxSession + ":";
  await launchClaude({
    cardId: id,
    tmuxSession,
    cwd,
    leadingArgs: [],
    account: { id: "default" },
  });
  await store.completeStart(id, undefined, {
    workspacePath: cwd,
    tmuxSession,
    branch: title,
  });
  const card = () => store.getCard(id)!;
  const sessionId = card().activeSessionId!;
  const session = () => card().sessions!.find((s) => s.id === sessionId)!;
  await store.setClaudeSessionId(
    id,
    sessionId,
    "11111111-2222-4333-8444-555555555555",
  );
  await store.moveCardManual(id, "needs_input");
  await store.setSessionStateIfSession(id, sessionId, "idle");
  await waitFor(
    async () => READY.test(await tmux.capturePane(target)),
    5000,
    "ready",
  );
  return { id, card, session, tmuxSession, target, cwd, sessionId };
}

void test(
  "park ends an orphan, survives reconciliation with tmux, then Done stops tmux",
  { skip: !env.canRunRealTmux },
  async () => {
    const f = await start("park-live");
    const pid = Number(fs.readFileSync(path.join(f.cwd, "child"), "utf8"));
    assert.ok(pid > 1);
    process.kill(pid, 0);
    const transcript = path.join(f.cwd, "transcript.jsonl");
    fs.writeFileSync(transcript, "{}\n");
    await store.setTranscriptPath(f.id, f.sessionId, transcript);
    const before = structuredClone(f.session());
    await parkSession(f.id);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(await tmux.paneAtPrompt(f.target), true);
    assert.deepEqual(await bootLaunchAttempts(), []);
    await supervisePane({
      cardId: f.id,
      sessionId: f.sessionId,
      tmuxSession: f.tmuxSession,
      pane: await tmux.capturePane(f.target),
    });
    assert.equal(f.card().column, "needs_input");
    assert.equal(f.session().state, "released");
    assert.equal(f.session().claudeSessionId, before.claudeSessionId);
    assert.equal(f.session().workspacePath, before.workspacePath);
    assert.equal(f.session().branch, before.branch);
    assert.equal(f.session().transcriptPath, transcript);
    assert.equal(fs.readFileSync(transcript, "utf8"), "{}\n");
    assert.equal(
      fs
        .readFileSync(path.join(f.cwd, "launches.log"), "utf8")
        .trim()
        .split("\n").length,
      1,
    );
    await store.moveCardManual(f.id, "done");
    await stopDoneCard(f.id);
    assert.equal(f.session().state, "stopped");
    assert.equal(await tmux.hasSession("=" + f.tmuxSession), false);
  },
);

void test(
  "boot leaves a parked session alone after tmux disappears",
  { skip: !env.canRunRealTmux },
  async () => {
    const f = await start("park-gone");
    await parkSession(f.id);
    await tmux.killSession("=" + f.tmuxSession);
    assert.deepEqual(await bootLaunchAttempts(), []);
    assert.equal(f.card().sessionLost, true);
    assert.equal(f.session().state, "released");
  },
);

void test(
  "a terminal that ignores exit returns to idle",
  { skip: !env.canRunRealTmux },
  async () => {
    const f = await start("park-stuck", true);
    await assert.rejects(parkSession(f.id), {
      details: { reason: "exit-failed", text: PARK_REFUSALS["exit-failed"] },
    });
    assert.equal(f.session().state, "idle");
    assert.equal(await tmux.paneAtPrompt(f.target), false);
    assert.match(await tmux.capturePane(f.target), /\/exit/);
  },
);

const real = { skip: !env.canRunRealTmux };
const conversation = "11111111-2222-4333-8444-555555555555";

for (const reboot of [false, true]) {
  void test(
    "resume keeps the launch and can park again, reboot " + reboot,
    real,
    async () => {
      const f = await start("resume-" + reboot);
      await store.setSessionModelChoice(f.id, f.sessionId, {
        model: "sonnet",
        effort: "high",
      });
      await parkSession(f.id);
      await store.setSessionLaunchVersion(f.id, f.sessionId, "4.17.0");
      if (reboot) {
        await tmux.killSession("=" + f.tmuxSession);
        await store.markSessionLost(f.id, f.sessionId);
      }
      try {
        const first = resumeParkedSession(f.id);
        const second = resumeParkedSession(f.id);
        await first;
        assert.equal(first, second);
        assert.equal(f.session().launchVersion, readCurrentVersion());
        const launches = fs
          .readFileSync(path.join(f.cwd, "launches.log"), "utf8")
          .trim()
          .split("\n");
        assert.equal(launches.length, 2);
        assert.ok(launches[1].includes("--resume " + conversation));
        assert.match(launches[1], /--model sonnet --effort high/);
        assert.match(launches[1], /--settings/);
        assert.match(launches[1], /--dangerously-skip-permissions/);
        assert.equal(f.session().state, "idle");
        assert.equal(f.card().column, "needs_input");
        assert.ok(!f.card().statusReason);
        await parkSession(f.id);
        assert.equal(f.session().state, "released");
      } finally {
        killTtyd(f.tmuxSession);
      }
    },
  );
}

for (const reboot of [false, true]) {
  void test(
    "missing conversation stays parked, reboot " + reboot,
    real,
    async () => {
      const f = await start("missing-conversation-" + reboot);
      await store.setClaudeSessionId(f.id, f.sessionId, "missing-saved");
      await parkSession(f.id);
      if (reboot) {
        await tmux.killSession("=" + f.tmuxSession);
        await store.markSessionLost(f.id, f.sessionId);
      }
      try {
        await assert.rejects(resumeParkedSession(f.id), {
          details: {
            reason: "resume-failed",
            text: PARK_REFUSALS["resume-failed"],
          },
        });
        assert.equal(f.session().state, "released");
        assert.equal(f.card().column, "needs_input");
        assert.ok(
          f.session().claudeSessions?.find((n) => n.id === "missing-saved")
            ?.missingAt,
        );
        const launches = fs
          .readFileSync(path.join(f.cwd, "launches.log"), "utf8")
          .trim()
          .split("\n");
        assert.equal(launches.length, 2);
        assert.match(launches[1], /--resume missing-saved/);
        assert.equal(f.session().claudeSessionId, undefined);
        await assert.rejects(resumeParkedSession(f.id), {
          details: {
            reason: "no-conversation",
            text: PARK_REFUSALS["no-conversation"],
          },
        });
      } finally {
        killTtyd(f.tmuxSession);
      }
    },
  );
}
