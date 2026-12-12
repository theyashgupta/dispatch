import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateTmuxEnv, waitFor } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = await isolateTmuxEnv();
const argvFile = path.join(env.root, "argv.jsonl");
process.env.FAKE_CLAUDE_ARGV_FILE = argvFile;
const scenarioDir = path.join(env.root, "scenarios");
fs.mkdirSync(scenarioDir, { recursive: true });
process.env.FAKE_CLAUDE_SCENARIO_DIR = scenarioDir;
const { writeFakeClaudeTui } =
  await import("../test-support/fake-claude-tui.js");
writeFakeClaudeTui(env.binDir);
const { store } = await import("../store/board.store.js");
const { killTtyd } = await import("../adapters/ttyd.js");
const { setHooksRuntime } = await import("../shared/config/index.js");
const { projectsDirOf } = await import("../shared/claude/index.js");
const { run } = await import("../shared/exec/index.js");
const { TMUX_SERVER_ARGS } = await import("../shared/tmux/index.js");
const { accountDir, upsertAccount } =
  await import("../services/orchestration/claude-accounts.js");
const { moveOrQueue } =
  await import("../services/orchestration/session-account-apply.js");
const { resumeSession } =
  await import("../services/orchestration/resume-session.js");
const { readJsonl, setupSupervisedBoard, startSupervised, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await setupSupervisedBoard();

after(async () => {
  await stopSupervisedTmux();
  env.cleanup();
});

const TEAM = "12121212-1212-4121-8121-121212121212";
await upsertAccount({
  id: TEAM,
  email: "team@example.com",
  orgId: "org-t",
  orgName: "Org T",
  subscriptionType: "max",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});
fs.mkdirSync(accountDir(TEAM), { recursive: true, mode: 0o700 });
const CONV = "00000000-0000-4000-8000-00000000a0e1";

void test(
  "a terminal session moves between accounts with real tmux, keeps one conversation and its transcript, and Resume launches on a recorded account",
  { skip: !env.canRunRealTmux, timeout: 240_000 },
  async () => {
    const scenario = {
      exitOnExit: true,
      statusRows: ["  ? for shortcuts"],
      byConfigDir: {
        [path.basename(accountDir(TEAM))]: {
          statusRows: ["  ? for shortcuts · on-team"],
        },
      },
    };
    const s = await startSupervised({
      tmpRoot: env.root,
      title: "acct-move",
      shell: true,
      scenario,
    });
    fs.writeFileSync(
      path.join(scenarioDir, `${s.card().id}.json`),
      JSON.stringify({ ...scenario, transcriptPath: s.transcript }),
    );
    const onTeam = async (want: boolean) =>
      waitFor(
        async () => (await s.pane()).includes("on-team") === want,
        20_000,
        want ? "the fake runs on the team account" : "the fake runs on Default",
      );
    try {
      await store.setClaudeSessionId(s.card().id, s.session().id, CONV);
      const kept = [0, 1]
        .map((i) => JSON.stringify({ type: "system", uuid: `kept-${i}` }))
        .join("\n");
      fs.appendFileSync(s.transcript, `${kept}\n`);
      const source = projectsDirOf(path.join(env.home, ".claude"), s.root);
      fs.mkdirSync(source, { recursive: true });
      fs.writeFileSync(path.join(source, `${CONV}.jsonl`), `${kept}\n`);
      await onTeam(false);

      assert.equal(
        await moveOrQueue(s.card().id, TEAM, undefined, { pin: true }),
        "moved",
      );
      await onTeam(true);
      assert.equal(s.session().accountPinned, true);
      assert.equal(await moveOrQueue(s.card().id, "default"), "moved");
      await onTeam(false);

      await run("tmux", [
        ...TMUX_SERVER_ARGS,
        "kill-session",
        "-t",
        `=${s.name}`,
      ]);
      await store.markSessionLost(s.card().id, s.session().id);
      assert.equal(await moveOrQueue(s.card().id, TEAM), "recorded");
      await resumeSession(s.card().id);
      assert.equal(s.card().resumeError ?? null, null);
      await onTeam(true);

      const launches = readJsonl(argvFile) as unknown as string[][];
      const resumed = launches.filter((argv) => argv.includes("--resume"));
      assert.equal(resumed.length, 3, JSON.stringify(launches));
      for (const argv of resumed) {
        assert.equal(argv[argv.indexOf("--resume") + 1], CONV);
      }
      const moved = store
        .listEvents(DEFAULT_BOARD_KEY, s.card().id, 50)
        .filter((e) => (e.type as string) === "account_moved");
      assert.equal(moved.length, 3);
      assert.ok(fs.readFileSync(s.transcript, "utf8").startsWith(`${kept}\n`));
      assert.equal(
        fs.readFileSync(
          path.join(projectsDirOf(accountDir(TEAM), s.root), `${CONV}.jsonl`),
          "utf8",
        ),
        `${kept}\n`,
      );
    } finally {
      killTtyd(s.name);
    }
  },
);
