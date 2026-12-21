import { installFakeTmux } from "../../test-support/fake-tmux.js";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import {
  holdTestPermission,
  holdTestQuestion,
} from "../../test-support/held-question.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { resolveBinaryPath } = await import("../../shared/binary/index.js");
const { sendKeys, sendLiteral } = await import("../../shared/tmux/index.js");
const {
  checkHandoffCancel,
  checkHandoffThreshold,
  handoffRequestText,
  resumePromptText,
  runFreshSession,
} = await import("./supervisor-handoff.js");
const { escapeLimit } = await import("./supervisor-limit.js");
const { CREDITS_OPTION } = await import("../domain/limit-surface.js");
const { supervisePane } = await import("./supervisor-registry.js");
const {
  LOOP_PROGRESS,
  readJsonl,
  SBX,
  setupSupervisedBoard,
  startSupervised,
  stopSupervisedTmux,
} = await import("../../test-support/supervised-session.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

await setupSupervisedBoard();
after(async () => {
  await stopSupervisedTmux();
  env.cleanup();
});

const POLICY = { handoffPercent: 50, handoffHardPercent: 80 };
const METERS = (contextPercent: number) => ({
  contextPercent,
  model: "Opus 5.5",
  cost: 1,
  usage: { fiveHourPercent: 10, sevenDayPercent: 10 },
});

const ENGINE = (sessionId: string) => ({
  active: true,
  iteration: 4,
  sessionId,
  handoffPending: sessionId === "handoff-pending",
  startedAt: null,
  closed: false,
});

async function loopSession(title: string, engineId: string) {
  const s = await startSupervised({
    tmpRoot: env.root,
    title,
    group: true,
    scenario: { logAllKeys: true },
  });
  const project = path.join(s.root, "projects", `-${title}`);
  fs.mkdirSync(project, { recursive: true });
  const first = path.join(project, "conv-first.jsonl");
  fs.writeFileSync(first, "");
  const engine = path.join(s.root, ".claude", "ralph-loop.local.md");
  fs.mkdirSync(path.dirname(engine), { recursive: true });
  fs.writeFileSync(
    engine,
    `---\nactive: true\niteration: 4\nsession_id: ${engineId}\n---\n\nprompt\n`,
  );
  await s.setScenario({
    transcriptPath: first,
    transcriptDir: project,
    engineFile: engine,
  });
  await store.setTranscriptPath(s.card().id, s.session().id, first);
  await store.setLoopProgress(s.card().id, {
    ...LOOP_PROGRESS,
    engine: ENGINE(engineId),
  });
  return { ...s, project, first, engine };
}

const DEMO_PRD = "repo/.planning/prds/demo.md";

async function launchedTicket(title: string) {
  const s = await startSupervised({ tmpRoot: env.root, title });
  await store.setCardLaunch(s.card().id, { direction: "ship it" });
  await store.setLoopProgress(s.card().id, {
    ...LOOP_PROGRESS,
    slug: "demo-feature",
    prdFile: DEMO_PRD,
    engine: ENGINE("conv-first"),
  });
  return s;
}

async function waitUntil(check: () => boolean, ms = 20_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check() && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 200));
}

void test(
  "a session at 72 percent with handoffPercent 50 gets exactly one handoff request",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-soft", "conv-first");
    await store.setSessionMetersIfSession(s.card().id, s.name, METERS(72));
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    const sent = s.userTexts(s.first);
    assert.equal(sent.length, 1);
    assert.equal(fs.existsSync(path.join(s.root, ".dispatch-input")), false);
    assert.ok(
      sent[0].startsWith("Context handoff request. Your context is high."),
    );
    assert.ok(sent[0].includes(`HANDOFF_READY ${LOOP_PROGRESS.slug}`));
    assert.ok(
      sent[0].includes(path.join(s.root, ".claude", "ralph-loop.local.md")),
    );
    const requests = s
      .actions()
      .filter((e) => e.data.action === "handoff_request");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].data.hard, false);
  },
);

void test(
  "at 85 percent with no handoff yet the hard request is sent once",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-hard", "conv-first");
    await store.setSessionMetersIfSession(s.card().id, s.name, METERS(85));
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    const sent = s.userTexts(s.first);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].startsWith("Context handoff request (hard limit)"));
    assert.equal(fs.existsSync(path.join(s.root, ".dispatch-input")), false);
    assert.deepEqual(
      s.actions().map((e) => e.data.hard),
      [true],
    );
  },
);

void test(
  "the crossing re-arms when the meter falls under the threshold",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-rearm", "conv-first");
    for (const percent of [60, 40, 61]) {
      await store.setSessionMetersIfSession(
        s.card().id,
        s.name,
        METERS(percent),
      );
      await checkHandoffThreshold(s.card(), s.session(), POLICY);
    }
    assert.equal(s.userTexts(s.first).length, 2);
  },
);

void test(
  "at handoff_ready the supervisor clears, resumes and the engine holds the new session id",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-run", "handoff-pending");
    await s.setScenario({
      transcript: [`⏺ HANDOFF_READY ${LOOP_PROGRESS.slug}`],
    });
    const sample = async (at: number) =>
      supervisePane(
        {
          cardId: s.card().id,
          sessionId: s.session().id,
          tmuxSession: s.name,
          pane: await s.pane(),
        },
        at,
      );
    await sample(Date.now());
    const fresh = s.session().transcriptPath!;
    assert.notEqual(fresh, s.first);
    assert.equal(path.dirname(fresh), s.project);
    const id = path.basename(fresh, ".jsonl");
    assert.match(
      fs.readFileSync(s.engine, "utf8"),
      new RegExp(`^session_id: ${id}$`, "m"),
    );
    const resume = s.userTexts(fresh);
    assert.equal(resume.length, 1);
    const handoff = s.actions().filter((e) => e.data.action === "handoff");
    assert.deepEqual(
      handoff.map((e) => [e.data.result, e.data.sessionId]),
      [["confirmed", id]],
    );
    const typed = s
      .keys()
      .map((k) => String(k.key))
      .filter((k) => k.startsWith("char:"))
      .map((k) => k.slice(5))
      .join("");
    assert.equal(typed.split("/clear").length - 1, 1);

    await sendLiteral(
      `=${s.name}:`,
      "Context handoff request. Your context is high.",
    );
    await sendKeys(`=${s.name}:`, ["Enter"]);
    await waitUntil(() => s.userTexts(fresh).length === 2);
    await checkHandoffCancel(s.card(), s.session(), Date.now());
    await checkHandoffCancel(s.card(), s.session(), Date.now());
    const after = s.userTexts(fresh);
    assert.equal(after.length, 3);
    assert.ok(after[2].startsWith("Ignore the context handoff request above"));
    assert.equal(
      s.actions().filter((e) => e.data.action === "handoff_cancel").length,
      1,
    );
  },
);

void test(
  "HANDOFF_READY without handoff-pending in the engine does nothing",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-unarmed", "conv-first");
    await s.setScenario({
      transcript: [`⏺ HANDOFF_READY ${LOOP_PROGRESS.slug}`],
    });
    await supervisePane(
      {
        cardId: s.card().id,
        sessionId: s.session().id,
        tmuxSession: s.name,
        pane: await s.pane(),
      },
      Date.now(),
    );
    assert.notEqual(s.session().state, "handoff_ready");
    assert.deepEqual(await s.keysSettled(1), []);
    assert.equal(s.session().transcriptPath, s.first);
    assert.deepEqual(s.actions(), []);
  },
);

void test("the hard request says to hand off now and the soft one still says not to interrupt", () => {
  const hard = handoffRequestText("sbx-loop", "/root", true);
  const soft = handoffRequestText("sbx-loop", "/root", false);
  assert.match(hard, /^Context handoff request \(hard limit\)\./);
  assert.ok(hard.includes("Hand off now"));
  assert.ok(!hard.includes("Do not interrupt in-flight work"));
  assert.ok(soft.includes("Do not interrupt in-flight work"));
  assert.ok(!soft.includes("Hand off now"));
  for (const text of [hard, soft]) {
    assert.ok(text.includes("HANDOFF_READY sbx-loop"));
    assert.ok(text.includes("/root/.claude/ralph-loop.local.md"));
  }
});

void test("the single PRD request names the feature folder resume file and has no progress ledger step", () => {
  for (const hard of [true, false]) {
    const text = handoffRequestText("demo-feature", "/root", hard, DEMO_PRD);
    assert.ok(text.includes("/root/repo/.planning/demo-feature/resume.md"));
    assert.ok(text.includes("/root/.claude/ralph-loop.local.md"));
    assert.ok(text.includes("HANDOFF_READY demo-feature"));
    assert.ok(!text.includes("progress.md"));
    assert.ok(!text.includes(".roadmap"));
    assert.deepEqual(
      text
        .split("\n")
        .slice(1, 4)
        .map((line) => line.slice(0, 2)),
      ["1.", "2.", "3."],
    );
    assert.ok(
      text.endsWith(
        "The resume prompt must restate the marker rule (end a stop for a human with its own line DISPATCH_STATUS: NEEDS_INPUT - <reason>, and the finished loop with DISPATCH_STATUS: DONE - <summary>) and the handoff rule (hand off only when asked, or when the status line passes 80 percent).",
      ),
    );
  }
});

void test("a single loop with no PRD file keeps the resume file in its planning folder", () => {
  const text = handoffRequestText("demo", "/root", false, undefined, true);
  assert.ok(text.includes("/root/.planning/demo/resume.md"));
  assert.ok(!text.includes("progress.md"));
  assert.ok(!text.includes(".roadmap"));
  assert.ok(
    resumePromptText("demo", "/root", undefined, true).includes(
      "Then read /root/.planning/demo/resume.md and follow it.",
    ),
  );
});

void test("the single PRD request falls back to the root planning folder when the PRD has no planning folder", () => {
  const text = handoffRequestText(
    "demo-feature",
    "/root",
    false,
    "prds/demo.md",
  );
  assert.ok(text.includes("/root/.planning/demo-feature/resume.md"));
});

void test("the resume prompt names the feature folder for a single PRD and the group folder otherwise", () => {
  assert.ok(
    resumePromptText("demo-feature", "/root", DEMO_PRD).includes(
      "Then read /root/repo/.planning/demo-feature/resume.md and follow it.",
    ),
  );
  assert.ok(
    resumePromptText("sbx-loop", "/root").includes(
      "Then read /root/.roadmap/sbx-loop/resume.md and follow it.",
    ),
  );
});

void test(
  "a launched ticket card with a one-unit loop gets exactly one handoff request naming the feature folder",
  { skip: !hasTmux },
  async () => {
    const s = await launchedTicket("handoff-launched");
    await store.setSessionMetersIfSession(s.card().id, s.name, METERS(51));
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    await checkHandoffThreshold(s.card(), s.session(), POLICY);
    const sent = s.userTexts();
    assert.equal(sent.length, 1);
    assert.equal(fs.existsSync(path.join(s.root, ".dispatch-input")), false);
    assert.ok(
      sent[0].includes(
        path.join(s.root, "repo/.planning/demo-feature/resume.md"),
      ),
    );
    assert.ok(sent[0].includes("HANDOFF_READY demo-feature"));
    assert.ok(!sent[0].includes("progress.md"));
    assert.equal(
      s.actions().filter((e) => e.data.action === "handoff_request").length,
      1,
    );
  },
);

void test("a ticket card with no launch and no loop progress gets no handoff request", async () => {
  const card = await store.createLocalCard(SBX, "handoff-plain", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-handoff-plain",
    branch: "handoff-plain",
  });
  const live = store.getCard(card.id)!;
  const session = live.sessions!.find((x) => x.id === live.activeSessionId)!;
  await store.setSessionMetersIfSession(
    card.id,
    session.tmuxSession ?? "",
    METERS(85),
  );
  await checkHandoffThreshold(
    store.getCard(card.id)!,
    store.getCard(card.id)!.sessions!.find((x) => x.id === session.id)!,
    POLICY,
  );
  assert.deepEqual(
    store
      .listOrchestrationEvents(SBX, 0, 500)
      .filter((e) => e.cardId === card.id),
    [],
  );
});

void test(
  "the fresh reset timer clears and sends the resume prompt into the pane",
  { skip: !hasTmux },
  async () => {
    store.getBoard(SBX)!.policy.supervisor = "on";
    store.getBoard(SBX)!.policy.usageLimit = "wait";
    const s = await loopSession("handoff-limit-fresh", "handoff-pending");
    await s.setScenario({
      prompt: "",
      transcript: [
        "  ⚠ Usage limit reached · limit resets 11:40pm · clau.de/wrap-up",
        "    Continuing automatically at 11:40pm · esc to cancel",
      ],
    });
    const timers: (() => void)[] = [];
    await escapeLimit(s.card(), s.session(), "", {
      now: () => new Date(2026, 9, 6, 22, 0).getTime(),
      schedule: (run) => {
        timers.push(run);
      },
      usageResetAt: () => null,
      cursorWaitMs: 2_000,
    });
    assert.equal(timers.length, 1);
    assert.deepEqual(
      (await s.keysSettled(1)).map((k) => k.key),
      ["esc"],
    );
    await s.setScenario({ prompt: "❯ ", transcript: [] });
    timers[0]();
    await waitUntil(() => s.actions().some((e) => e.data.action === "handoff"));
    const keys = s.keys().map((k) => String(k.key));
    const typed = keys
      .filter((k) => k.startsWith("char:"))
      .map((k) => k.slice(5))
      .join("");
    assert.equal(typed.split("/clear").length - 1, 1);
    assert.ok(typed.startsWith("/clear"));
    assert.ok(typed.includes("Resume the sbx-loop loop."));
    const fresh = s.session().transcriptPath!;
    assert.notEqual(fresh, s.first);
    const sent = s.userTexts(fresh);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].startsWith("Resume the sbx-loop loop."));
    assert.ok(!sent[0].includes("/clear"));
    const charKeys = (text: string) => text.split("").map((c) => `char:${c}`);
    assert.deepEqual(
      keys.filter((key) => key.startsWith("char:") || key === "enter"),
      [...charKeys("/clear"), "enter", ...charKeys(sent[0]), "enter"],
    );
    assert.equal(fs.existsSync(path.join(s.root, ".dispatch-input")), false);
    assert.deepEqual(
      s
        .actions()
        .filter((e) => e.data.action === "handoff")
        .map((e) => e.data.result),
      ["confirmed"],
    );
    for (const key of s.keys()) {
      if (key.key === "enter")
        assert.doesNotMatch(String(key.row), CREDITS_OPTION);
    }
  },
);

void test(
  "a session held at needs_input with reason budget gets no handoff request while the pane reads working",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-held", "conv-first");
    await s.setScenario({ transcript: ["✽ Boondoggling… (1m 2s)"] });
    await store.setSessionMetersIfSession(s.card().id, s.name, METERS(85));
    await store.setSessionStateIfSession(
      s.card().id,
      s.session().id,
      "needs_input",
      "budget",
    );
    const sample = async () =>
      supervisePane(
        {
          cardId: s.card().id,
          sessionId: s.session().id,
          tmuxSession: s.name,
          pane: await s.pane(),
        },
        Date.now(),
      );
    await sample();
    assert.equal(s.session().stateReason, "budget");
    assert.equal(s.userTexts(s.first).length, 0);
    assert.deepEqual(
      s.actions().filter((e) => e.data.action === "handoff_request"),
      [],
    );
    assert.ok(!s.keys().some((k) => String(k.key).startsWith("char:")));
    await store.setSessionStateIfSession(
      s.card().id,
      s.session().id,
      "working",
    );
    await sample();
    assert.equal(
      s.actions().filter((e) => e.data.action === "handoff_request").length,
      1,
    );
  },
);

const SHORT_TIMING = {
  readyMs: 5_000,
  engineMs: 1_500,
  cancelWindowMs: 5 * 60_000,
  clearMs: 1_000,
  pollMs: 100,
};

const handoffActions = (s: Awaited<ReturnType<typeof loopSession>>) =>
  s.actions().filter((e) => e.data.action === "handoff");

void test(
  "a dialog that opens between the typed /clear and its Enter gets no Enter and ends at supervisor_gave_up",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-dialog", "handoff-pending");
    const typedClear = () =>
      s
        .keys()
        .map((k) => String(k.key))
        .filter((k) => k.startsWith("char:"))
        .map((k) => k.slice(5))
        .join("")
        .includes("/clear");
    const injected = (async () => {
      while (!typedClear()) await new Promise((r) => setTimeout(r, 25));
      await s.setScenario({
        prompt: "",
        transcript: ["❯ run it"],
        dialog: { title: "Do you want to proceed?", rows: ["1. Yes", "2. No"] },
      });
    })();
    const [ok] = await Promise.all([
      runFreshSession(s.card(), s.session(), SHORT_TIMING),
      injected,
    ]);
    assert.equal(ok, false);
    const keys = s.keys().map((k) => String(k.key));
    const lastChar = keys.map((k) => k.startsWith("char:")).lastIndexOf(true);
    assert.ok(lastChar >= 0);
    assert.ok(!keys.slice(lastChar + 1).includes("enter"));
    assert.ok(!keys.includes("enter"));
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.step]),
      [["unconfirmed", "clear"]],
    );
    assert.equal(s.session().state, "needs_input");
    assert.equal(s.session().stateReason, "supervisor_gave_up");
    assert.equal(s.session().transcriptPath, s.first);
  },
);

const clearsTyped = (s: Awaited<ReturnType<typeof loopSession>>) =>
  s
    .keys()
    .map((k) => String(k.key))
    .filter((k) => k.startsWith("char:"))
    .map((k) => k.slice(5))
    .join("")
    .split("/clear").length - 1;

void test(
  "the command menu over the typed /clear gets Enter and the clear is confirmed in the new transcript",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-menu", "handoff-pending");
    await s.setScenario({ slashMenu: true });
    const ok = await runFreshSession(s.card(), s.session(), SHORT_TIMING);
    assert.equal(ok, true);
    assert.equal(clearsTyped(s), 1);
    const fresh = s.session().transcriptPath!;
    assert.notEqual(fresh, s.first);
    assert.ok(
      readJsonl(fresh).some((e) =>
        (e.message as { content: string }).content.startsWith(
          "<command-name>/clear</command-name>",
        ),
      ),
    );
    assert.equal(s.userTexts(fresh).length, 1);
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.sessionId]),
      [["confirmed", path.basename(fresh, ".jsonl")]],
    );
  },
);

void test(
  "a dropped /clear is typed once more and the clear is confirmed",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-drop-one", "handoff-pending");
    await s.setScenario({ dropClears: 1 });
    const ok = await runFreshSession(s.card(), s.session(), SHORT_TIMING);
    assert.equal(ok, true);
    assert.equal(clearsTyped(s), 2);
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.sessionId]),
      [["confirmed", path.basename(s.session().transcriptPath!, ".jsonl")]],
    );
  },
);

void test(
  "two dropped /clear end at unconfirmed clear",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-drop-two", "handoff-pending");
    await s.setScenario({ dropClears: 5 });
    const ok = await runFreshSession(s.card(), s.session(), SHORT_TIMING);
    assert.equal(ok, false);
    assert.equal(clearsTyped(s), 2);
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.step]),
      [["unconfirmed", "clear"]],
    );
    assert.equal(s.session().state, "needs_input");
    assert.equal(s.session().stateReason, "supervisor_gave_up");
    assert.equal(s.session().transcriptPath, s.first);
  },
);

void test(
  "a jsonl that already held a /clear entry before the handoff does not count as the clear",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-pre-clear", "handoff-pending");
    fs.writeFileSync(
      path.join(s.project, "pre-clear.jsonl"),
      JSON.stringify({
        type: "user",
        message: {
          role: "user",
          content: "<command-name>/clear</command-name>",
        },
      }) + "\n",
    );
    await s.setScenario({ dropClears: 5 });
    const ok = await runFreshSession(s.card(), s.session(), SHORT_TIMING);
    assert.equal(ok, false);
    assert.equal(clearsTyped(s), 2);
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.step]),
      [["unconfirmed", "clear"]],
    );
  },
);

void test(
  "an engine file that never names the fresh transcript leaves the transcript path alone and gives up",
  { skip: !hasTmux },
  async () => {
    const s = await loopSession("handoff-engine-wait", "handoff-pending");
    await s.setScenario({ engineFile: undefined });
    const ok = await runFreshSession(s.card(), s.session(), SHORT_TIMING);
    assert.equal(ok, false);
    assert.equal(s.userTexts(s.first).length, 0);
    const fresh = fs
      .readdirSync(s.project)
      .filter((f) => f !== path.basename(s.first));
    assert.equal(fresh.length, 1);
    assert.equal(s.userTexts(path.join(s.project, fresh[0])).length, 1);
    assert.deepEqual(
      handoffActions(s).map((e) => [e.data.result, e.data.step]),
      [["unconfirmed", "engine session id"]],
    );
    assert.equal(s.session().transcriptPath, s.first);
    assert.match(
      fs.readFileSync(s.engine, "utf8"),
      /^session_id: handoff-pending$/m,
    );
    assert.equal(s.session().state, "needs_input");
    assert.equal(s.session().stateReason, "supervisor_gave_up");
  },
);

void test(
  "a fresh session start types no /clear while a question is held",
  { skip: !hasTmux },
  async (t) => {
    const s = await loopSession("handoff-question", "handoff-pending");
    const held = await holdTestQuestion(t, s.card().id, s.session().id);
    const ok = await runFreshSession(s.card(), s.session(), {
      ...SHORT_TIMING,
      readyMs: 500,
    });
    assert.equal(ok, false);
    assert.equal(clearsTyped(s), 0);
    await held.end();
  },
);
void test("a fresh session start types no /clear while a permission is held", async (t) => {
  const isolated = isolateEnv();
  t.after(() => isolated.cleanup());
  const fake = installFakeTmux(isolated);
  fake.reset({ pane: "❯ \n? for shortcuts\n" });
  const { id } = await store.createLocalCard(SBX, "handoff-permission", "");
  await store.completeStart(id, undefined, {
    workspacePath: isolated.root,
    tmuxSession: "dsp-held",
    branch: "held",
  });
  const transcript = path.join(isolated.root, "conversation.jsonl");
  fs.writeFileSync(transcript, "");
  const sessionId = store.getCard(id)!.activeSessionId!;
  await store.setTranscriptPath(id, sessionId, transcript);
  await store.setLoopProgress(id, LOOP_PROGRESS);
  const card = store.getCard(id)!;
  const session = card.sessions!.find((s) => s.id === sessionId)!;
  await holdTestPermission(t, id, sessionId);
  assert.equal(
    await runFreshSession(card, session, {
      ...SHORT_TIMING,
      readyMs: 0,
      clearMs: 0,
    }),
    false,
  );
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.match(calls, /capture-pane/);
  assert.doesNotMatch(calls, /send-keys/);
});

void test("a clear retry waits for the first stale box after C-u to clear", async (t) => {
  const isolated = isolateEnv();
  t.after(() => isolated.cleanup());
  const fake = installFakeTmux(isolated);
  const empty = "❯ \n? for shortcuts\n";
  const typed = "❯ /clear\n──────\n? for shortcuts\n";
  fake.reset({
    pane: empty,
    "polling.retry": "",
    "poll.retry.1": empty,
    "poll.retry.2": typed,
    "poll.retry.3": typed,
    "poll.retry.4": typed,
    "poll.retry.5": empty,
  });
  const { id } = await store.createLocalCard(SBX, "handoff-retry", "");
  await store.completeStart(id, undefined, {
    workspacePath: isolated.root,
    tmuxSession: "retry",
    branch: "retry",
  });
  const transcript = path.join(isolated.root, "conversation.jsonl");
  fs.writeFileSync(transcript, "");
  const sessionId = store.getCard(id)!.activeSessionId!;
  await store.setTranscriptPath(id, sessionId, transcript);
  await store.setLoopProgress(id, LOOP_PROGRESS);
  const card = store.getCard(id)!;
  const session = card.sessions!.find((s) => s.id === sessionId)!;
  await runFreshSession(card, session, {
    ...SHORT_TIMING,
    readyMs: 500,
    pollMs: 10,
    clearMs: 0,
  });
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.equal(calls.match(/\/clear$/gm)?.length, 2, calls);
  assert.equal(calls.match(/Enter$/gm)?.length, 2, calls);
});
