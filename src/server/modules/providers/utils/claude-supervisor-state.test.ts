import { idleAfterClear } from "../../../test-support/idle-after-clear.js";
import {
  declineKeys,
  holdsNeedsInput,
  holdsQuietState,
  readMenu,
} from "../../../services/domain/supervisor-plan.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTranscriptTail } from "./claude-transcript.js";
import {
  backgroundExitMenu,
  detectState,
  initialMemory,
  inputBoxText,
  limitSurfaceOf,
  paneReady,
  type DetectInput,
  type Detection,
  paneBusy,
  paneDialog,
  permissionDialog,
  unsentBoxText,
} from "./claude-supervisor-state.js";
import type { SupervisorState } from "../../../../shared/types.js";

const PANES = new URL("../../../test-support/fixtures/panes/", import.meta.url);
const MINUTE = 60_000;

function pane(name: string): string {
  return readFileSync(new URL(name, PANES), "utf8");
}

const PANE_FOOTER =
  "✻ Worked for 6s · done 4:01 AM\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";

function promisePane(slug: string, phrase = "RALPH COMPLETE"): string {
  return `⏺ All units are green.\n  <promise>${phrase} ${slug}</promise>\n${PANE_FOOTER}`;
}

function input(over: Partial<DetectInput>): DetectInput {
  return {
    now: 0,
    tmuxAlive: true,
    atShellPrompt: false,
    paused: null,
    questionHeld: false,
    pane: "",
    contextPercent: null,
    engineSessionId: "3f0c2a7e-5d1b-4c3e-9a2f-1b2c3d4e5f60",
    completion: "running",
    engineOpen: true,
    slug: null,
    transcript: null,
    memory: initialMemory(),
    ...over,
  };
}

function transcriptAt(size: number, lastAssistantText: string | null = null) {
  return { size, tailStart: 0, turnEnd: size, lastAssistantText };
}

function feed(
  text: string,
  count: number,
  over: Partial<DetectInput> = {},
  transcriptSize?: (i: number) => number,
): Detection[] {
  const out: Detection[] = [];
  let memory = over.memory ?? initialMemory();
  for (let i = 0; i < count; i++) {
    const d = detectState(
      input({
        ...over,
        now: (over.now ?? 0) + i * MINUTE,
        pane: text,
        memory,
        transcript: transcriptSize
          ? transcriptAt(transcriptSize(i))
          : (over.transcript ?? null),
      }),
    );
    out.push(d);
    memory = d.memory;
  }
  return out;
}

function last(ds: Detection[]): SupervisorState {
  return ds[ds.length - 1].state;
}

const FROZEN_OVER = {
  contextPercent: 0,
  transcript: transcriptAt(100),
};

const FIXTURE_STATES: [
  string,
  number,
  Partial<DetectInput>,
  SupervisorState,
][] = [
  ["working.txt", 1, {}, "working"],
  ["warming-up.txt", 3, {}, "idle"],
  ["warming-up-2.txt", 3, {}, "idle"],
  ["idle.txt", 3, {}, "idle"],
  ["needs-input-question.txt", 1, {}, "needs_input"],
  ["permission-prompt.txt", 2, {}, "permission_prompt"],
  ["dangerous-delete.txt", 2, {}, "permission_prompt"],
  ["peer-message.txt", 2, {}, "permission_prompt"],
  [
    "handoff-ready.txt",
    1,
    { engineSessionId: "handoff-pending" },
    "handoff_ready",
  ],
  [
    "roadmap-complete-final.txt",
    1,
    { completion: "complete", slug: "g2-foundation" },
    "roadmap_complete",
  ],
  ["limit-menu.txt", 2, {}, "usage_limit_dialog"],
  ["limit-menu-2.txt", 2, {}, "usage_limit_dialog"],
  ["auto-continue.txt", 2, {}, "usage_limit_wait"],
  ["auto-continue-3.txt", 2, {}, "usage_limit_wait"],
  ["limit-cancelled.txt", 3, {}, "idle"],
  ["api-error.txt", 1, {}, "api_error"],
  ["api-error-2.txt", 1, {}, "api_error"],
  ["frozen-compacted.txt", 2, FROZEN_OVER, "frozen"],
  ["frozen-compacted-2.txt", 2, FROZEN_OVER, "frozen"],
  ["shell-prompt.txt", 1, { atShellPrompt: true }, "shell_prompt"],
  ["idle.txt", 1, { tmuxAlive: false }, "lost"],
];

for (const [file, count, over, state] of FIXTURE_STATES) {
  void test(`recorded pane ${file} gives ${state}`, () => {
    assert.equal(last(feed(pane(file), count, over)), state);
  });
}

void test("the recorded pane with the promise in an older block and a newer reply below it is not roadmap_complete", () => {
  const state = last(
    feed(pane("roadmap-complete.txt"), 1, {
      completion: "complete",
      slug: "g2-foundation",
    }),
  );
  assert.notEqual(state, "roadmap_complete");
});

void test("every one of the 13 states comes from a recorded pane", () => {
  const seen = new Set(FIXTURE_STATES.map(([, , , s]) => s));
  seen.add(last(feed(pane("working.txt"), 16, {}, () => 100)));
  assert.equal(seen.size, 13);
});

const FROZEN_FIXTURES = ["frozen-compacted.txt", "frozen-compacted-2.txt"];

void test("a compacted idle pane with queued input at 0 percent context is frozen on the second sample 60 s later", () => {
  for (const file of FROZEN_FIXTURES) {
    const ds = feed(pane(file), 2, FROZEN_OVER, () => 100);
    assert.notEqual(ds[0].state, "frozen", file);
    assert.equal(ds[1].state, "frozen", file);
    assert.match(ds[1].evidence, /Compacted while idle/, file);
  }
});

void test("one frozen looking sample is not frozen", () => {
  for (const file of FROZEN_FIXTURES)
    assert.notEqual(feed(pane(file), 1, FROZEN_OVER)[0].state, "frozen", file);
});

void test("a compacted idle pane with context above 0 percent is never frozen", () => {
  for (const file of FROZEN_FIXTURES) {
    const states = feed(pane(file), 4, { contextPercent: 5 }).map(
      (d) => d.state,
    );
    assert.ok(!states.includes("frozen"), file);
  }
});

void test("a compacted idle pane with an empty input line is idle, not frozen", () => {
  const text = pane("frozen-compacted-2.txt").replace(
    "❯ Dispatch wake: Agent done for LOCAL-159",
    "❯ ",
  );
  const states = feed(text, 3, FROZEN_OVER).map((d) => d.state);
  assert.deepEqual(states, ["working", "working", "idle"]);
});

void test("queued input at 0 percent context without a compaction line is not frozen", () => {
  for (const file of FROZEN_FIXTURES) {
    const text = pane(file).replace("✻ Compacted while idle", "✻ Crunched 4s");
    assert.notEqual(text, pane(file));
    const states = feed(text, 4, FROZEN_OVER).map((d) => d.state);
    assert.ok(!states.includes("frozen"), file);
  }
});

void test("a growing transcript on a frozen looking pane is working and keeps frozenSince null", () => {
  const ds = feed(
    pane("frozen-compacted.txt"),
    4,
    FROZEN_OVER,
    (i) => 100 + i * 10,
  );
  assert.ok(ds.every((d) => d.state === "working"));
  assert.ok(ds.slice(1).every((d) => d.memory.frozenSince === null));
});

void test("transcript growth after frozen resets to working and clears frozenSince", () => {
  const ds = feed(pane("frozen-compacted.txt"), 3, FROZEN_OVER, (i) =>
    i < 2 ? 100 : 200,
  );
  assert.equal(ds[1].state, "frozen");
  assert.equal(ds[2].state, "working");
  assert.equal(ds[2].memory.frozenSince, null);
});

void test("a paused card on a frozen pane is paused", () => {
  const paused: DetectInput["paused"] = {
    at: "2026-10-21T00:00:00.000Z",
    by: "user",
    sessionId: "session-1",
    pids: [101],
  };
  const ds = feed(pane("frozen-compacted.txt"), 2, { ...FROZEN_OVER, paused });
  assert.equal(last(ds), "paused");
});

void test("a frozen looking pane with no transcript is never frozen", () => {
  for (const file of FROZEN_FIXTURES) {
    const states = feed(pane(file), 4, { contextPercent: 0 }).map(
      (d) => d.state,
    );
    assert.ok(!states.includes("frozen"), file);
  }
});

void test("a frozen looking pane with a running spinner line is working, not frozen", () => {
  const text = pane("frozen-compacted.txt").replace(
    "❯ Dispatch wake: decision answered for LOCAL-161",
    "✻ Thinking… (esc to interrupt)\n\n❯ Dispatch wake: decision answered for LOCAL-161",
  );
  const ds = feed(text, 3, FROZEN_OVER);
  assert.ok(ds.every((d) => d.state === "working"));
  assert.ok(ds.every((d) => d.memory.frozenSince === null));
});

void test("a box text that changes on each sample is never frozen", () => {
  let memory = initialMemory();
  const states: SupervisorState[] = [];
  for (let i = 0; i < 4; i++) {
    const d = detectState(
      input({
        ...FROZEN_OVER,
        now: i * MINUTE,
        pane: pane("frozen-compacted.txt").replace(
          "no action is needed",
          `no action ${i} is needed`,
        ),
        memory,
      }),
    );
    states.push(d.state);
    memory = d.memory;
  }
  assert.ok(!states.includes("frozen"));
});

void test("a stored frozen state is kept on the first sample while the frozen pane is unchanged", () => {
  const [first] = feed(pane("frozen-compacted.txt"), 1, {
    ...FROZEN_OVER,
    memory: initialMemory("frozen"),
  });
  assert.equal(first.state, "frozen");
  assert.equal(first.memory.frozenSince, 0);
});

void test("a stored frozen state is released when the pane no longer shows the freeze", () => {
  const text = pane("frozen-compacted-2.txt").replace(
    "❯ Dispatch wake: Agent done for LOCAL-159",
    "❯ ",
  );
  const [first] = feed(text, 1, {
    ...FROZEN_OVER,
    memory: initialMemory("frozen"),
  });
  assert.equal(first.state, "working");
});

void test("inputBoxText joins the queued box text and is empty for an idle prompt", () => {
  assert.equal(
    inputBoxText(pane("frozen-compacted.txt")),
    "Dispatch wake: decision answered for LOCAL-161 Dispatch wake: decision answered for LOCAL-161 Orchestrator: the wake lines above are already satisfied Orchestrator: no action is needed until the next event",
  );
  assert.equal(inputBoxText(pane("idle.txt")), "");
});

void test("unsentBoxText is null for an empty box and for a box text the transcript shows", () => {
  const box = inputBoxText(pane("frozen-compacted.txt"));
  assert.equal(unsentBoxText(pane("idle.txt"), ["hello"]), null);
  assert.equal(unsentBoxText(pane("frozen-compacted.txt"), []), box);
  assert.equal(
    unsentBoxText(pane("frozen-compacted.txt"), [box.replace(/ /g, "\n")]),
    null,
  );
});

void test("the shortly notice is the usage limit wait evidence", () => {
  const wait = feed(pane("auto-continue-3.txt"), 2).at(-1);
  assert.match(String(wait?.evidence), /Continuing shortly · esc to cancel/);
});

void test("the permission prompt kinds name the delete, the peer message and the rest", () => {
  const kind = (file: string) => feed(pane(file), 2).at(-1)?.promptKind;
  assert.equal(kind("dangerous-delete.txt"), "dangerous_delete");
  assert.equal(kind("peer-message.txt"), "peer_message");
  assert.equal(kind("permission-prompt.txt"), "other");
});

void test("HANDOFF_READY with the engine not at handoff-pending is not handoff_ready", () => {
  for (const engineSessionId of [
    "3f0c2a7e-5d1b-4c3e-9a2f-1b2c3d4e5f60",
    null,
  ]) {
    const states = feed(pane("handoff-ready.txt"), 3, { engineSessionId }).map(
      (d) => d.state,
    );
    assert.ok(!states.includes("handoff_ready"), String(engineSessionId));
  }
});

void test("HANDOFF_READY inside a user prompt block is not handoff_ready", () => {
  const text =
    "❯ Resume the loop. At the usage limit set session_id to handoff-pending, then print\n" +
    "  HANDOFF_READY g18-orch-runtime\n" +
    "❯ \n" +
    "  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";
  const states = feed(text, 3, { engineSessionId: "handoff-pending" }).map(
    (d) => d.state,
  );
  assert.ok(!states.includes("handoff_ready"));
});

void test("the ROADMAP COMPLETE promise with progress not complete is not roadmap_complete", () => {
  for (const completion of ["running", "not_started", null] as const) {
    const states = feed(promisePane("g2", "ROADMAP COMPLETE"), 3, {
      completion,
      slug: "g2",
    }).map((d) => d.state);
    assert.ok(!states.includes("roadmap_complete"), String(completion));
  }
});

void test("the RALPH COMPLETE promise of a single PRD loop is roadmap_complete only with completion complete", () => {
  const text = promisePane("demo-feature");
  const slug = "demo-feature";
  const done = feed(text, 3, { completion: "complete", slug }).map(
    (d) => d.state,
  );
  assert.ok(done.includes("roadmap_complete"));
  const running = feed(text, 3, { completion: "running", slug }).map(
    (d) => d.state,
  );
  assert.ok(!running.includes("roadmap_complete"));
});

void test("a completion signal in the pane or the transcript tail gives roadmap_complete only with completion complete", () => {
  const promiseText = promisePane("demo");
  const jobPane = pane("after-pause-job-lines.txt");
  const tail = (text: string) => ({
    ...transcriptAt(100, text),
    userTexts: [],
  });
  const sources: [string, string, DetectInput["transcript"], string | null][] =
    [
      ["pane promise", promiseText, null, "pane:"],
      [
        "transcript promise",
        jobPane,
        tail("All green.\n<promise>RALPH COMPLETE demo</promise>"),
        "transcript:",
      ],
      [
        "transcript DONE line",
        jobPane,
        tail("Built.\nDISPATCH_STATUS: DONE - demo built"),
        "transcript:",
      ],
      ["none", jobPane, tail("Still working on phase 2."), null],
    ];
  for (const [name, text, transcript, prefix] of sources) {
    for (const completion of ["complete", "running"] as const) {
      const d = detectState(
        input({ pane: text, transcript, completion, slug: "demo" }),
      );
      const wanted = prefix !== null && completion === "complete";
      assert.equal(
        d.state === "roadmap_complete",
        wanted,
        `${name} ${completion}`,
      );
      if (wanted) assert.ok(d.evidence.startsWith(prefix), d.evidence);
    }
  }
});

void test("with the engine closed a transcript tail signal is not roadmap_complete, a pane promise still is", () => {
  const jobPane = pane("after-pause-job-lines.txt");
  for (const lastAssistantText of [
    "All green.\n<promise>RALPH COMPLETE demo</promise>",
    "Built.\nDISPATCH_STATUS: DONE - demo built",
  ]) {
    const d = detectState(
      input({
        pane: jobPane,
        completion: "complete",
        engineOpen: false,
        slug: "demo",
        transcript: transcriptAt(100, lastAssistantText),
      }),
    );
    assert.notEqual(d.state, "roadmap_complete", lastAssistantText);
  }
  const closed = detectState(
    input({
      pane: promisePane("demo"),
      completion: "complete",
      engineOpen: false,
      slug: "demo",
    }),
  );
  assert.equal(closed.state, "roadmap_complete");
  assert.ok(closed.evidence.startsWith("pane:"), closed.evidence);
});

void test("a DISPATCH_STATUS DONE line typed inside a pane user prompt block is not a completion signal", () => {
  const text =
    "❯ Finish up. When all phases are green print\n" +
    "  DISPATCH_STATUS: DONE - demo built\n" +
    "❯ \n" +
    "  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";
  const states = feed(text, 3, { completion: "complete" }).map((d) => d.state);
  assert.ok(!states.includes("roadmap_complete"));
});

void test("a DONE line counts only in the marker parser's shape", () => {
  const jobPane = pane("after-pause-job-lines.txt");
  const stateOf = (text: string) =>
    detectState(
      input({
        pane: jobPane,
        completion: "complete",
        transcript: transcriptAt(100, text),
      }),
    ).state;
  assert.equal(stateOf("DISPATCH_STATUS: DONE - built"), "roadmap_complete");
  assert.equal(stateOf("DISPATCH_STATUS: DONE"), "roadmap_complete");
  assert.notEqual(stateOf("DISPATCH_STATUS: DONE."), "roadmap_complete");
});

void test("a pane DONE line counts only in the newest agent block", () => {
  const head = "⏺ Phase 2 is green.\n  DISPATCH_STATUS: DONE - demo built\n";
  const newer = "⏺ Which branch should I rebase on?\n";
  const footer = "❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";
  const newest = detectState(
    input({ pane: head + footer, completion: "complete" }),
  );
  assert.equal(newest.state, "roadmap_complete");
  assert.ok(newest.evidence.startsWith("pane:"), newest.evidence);
  const states = feed(head + newer + footer, 3, {
    completion: "complete",
  }).map((d) => d.state);
  assert.ok(!states.includes("roadmap_complete"));
});

void test("one idle sample is not idle; three equal samples 60 s apart are", () => {
  const states = feed(pane("idle.txt"), 3).map((d) => d.state);
  assert.deepEqual(states, ["working", "working", "idle"]);
});

void test("only a working reading from a busy sign carries the busy flag", () => {
  assert.equal(feed(pane("working.txt"), 1)[0].busy, true);
  assert.equal(feed(pane("idle.txt"), 1)[0].busy, undefined);
});

void test("three equal samples closer than 60 s apart are not idle", () => {
  let memory = initialMemory();
  const states: SupervisorState[] = [];
  for (let i = 0; i < 10; i++) {
    const d = detectState(
      input({ now: i * 10_000, pane: pane("idle.txt"), memory }),
    );
    states.push(d.state);
    memory = d.memory;
  }
  assert.ok(!states.includes("idle"));
});

void test("a changed pane between samples restarts the idle count", () => {
  let memory = initialMemory();
  const idle = pane("idle.txt");
  const panes = [
    idle,
    idle,
    idle.replace("✻ Crunched", "⏺ one more line\n✻ Crunched"),
    idle,
    idle,
  ];
  const states = panes.map((text, i) => {
    const d = detectState(input({ now: i * MINUTE, pane: text, memory }));
    memory = d.memory;
    return d.state;
  });
  assert.ok(!states.includes("idle"));
});

void test("transcript growth keeps an idle looking pane at working", () => {
  const ds = feed(pane("idle.txt"), 5, {}, (i) => 1000 + i * 10);
  assert.deepEqual(
    ds.map((d) => d.state),
    ["working", "working", "working", "working", "working"],
  );
  assert.match(ds[4].evidence, /transcript: grew/);
});

void test("15 minutes of no transcript growth while working gives stale", () => {
  const ds = feed(pane("working.txt"), 16, {}, () => 4096);
  assert.equal(ds[14].state, "working");
  assert.equal(ds[15].state, "stale");
});

void test("growth inside the 15 minutes restarts the stale clock", () => {
  const ds = feed(pane("working.txt"), 20, {}, (i) => (i < 10 ? 4096 : 5000));
  assert.ok(ds.every((d) => d.state === "working"));
});

void test("a paused input gives paused and resets the growth clock to now", () => {
  const memory = { ...initialMemory("working"), lastGrowthAt: 0 };
  const d = detectState(
    input({
      now: 10 * MINUTE,
      pane: pane("working.txt"),
      paused: {
        at: "2026-10-13T00:00:00.000Z",
        by: "user",
        sessionId: "session-1",
        pids: [101],
      },
      memory,
    }),
  );
  assert.equal(d.state, "paused");
  assert.equal(d.evidence, "paused by user");
  assert.equal(d.memory.lastGrowthAt, 10 * MINUTE);
  assert.deepEqual(d.memory.idleSamples, []);
});

void test("a paused input wins over the shell prompt check", () => {
  const d = detectState(
    input({
      atShellPrompt: true,
      paused: {
        at: "2026-10-13T00:00:00.000Z",
        by: "memory",
        sessionId: "session-1",
        pids: [101],
      },
    }),
  );
  assert.equal(d.state, "paused");
  assert.equal(d.evidence, "paused by memory");
});

void test("a dead tmux session is lost even when the card is marked paused", () => {
  const d = detectState(
    input({
      tmuxAlive: false,
      paused: {
        at: "2026-10-13T00:00:00.000Z",
        by: "user",
        sessionId: "session-1",
        pids: [101],
      },
    }),
  );
  assert.equal(d.state, "lost");
});

void test("the first sample after a pause is not stale", () => {
  const paused = detectState(
    input({
      now: 30 * MINUTE,
      pane: pane("working.txt"),
      paused: {
        at: "2026-10-13T00:00:00.000Z",
        by: "user",
        sessionId: "session-1",
        pids: [101],
      },
      transcript: transcriptAt(4096),
      memory: { ...initialMemory("working"), lastGrowthAt: 0 },
    }),
  );
  const after = detectState(
    input({
      now: 30 * MINUTE + 1000,
      pane: pane("working.txt"),
      transcript: transcriptAt(4096),
      memory: paused.memory,
    }),
  );
  assert.equal(after.state, "working");
});

void test("an idle session whose last assistant message asks a question needs input", () => {
  const ds = feed(pane("idle.txt"), 3, {
    transcript: transcriptAt(10, "Which branch should I use?"),
  });
  assert.equal(last(ds), "needs_input");
});

void test("a dialog seen in one capture is not a dialog state", () => {
  for (const file of [
    "permission-prompt.txt",
    "dangerous-delete.txt",
    "peer-message.txt",
    "limit-menu.txt",
    "auto-continue.txt",
  ]) {
    const [first] = feed(pane(file), 1);
    assert.ok(
      !["permission_prompt", "usage_limit_dialog", "usage_limit_wait"].includes(
        first.state,
      ),
      file,
    );
  }
});

void test("two captures that disagree on the cursor row are not a dialog state", () => {
  const a = pane("limit-menu.txt");
  const b = a
    .replace("❯ 1. Stop", "  1. Stop")
    .replace("    2. Wait", "  ❯ 2. Wait");
  const first = detectState(input({ pane: a }));
  const second = detectState(
    input({ now: 2000, pane: b, memory: first.memory }),
  );
  assert.notEqual(second.state, "usage_limit_dialog");
});

void test("a permission dialog quoted above the input line is not a dialog", () => {
  const text = `${pane("permission-prompt.txt")}\n✻ Crunched for 2s\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%`;
  const states = feed(text, 3).map((d) => d.state);
  assert.ok(!states.includes("permission_prompt"));
});

void test("an API error under a running spinner is working, not api_error", () => {
  const text = `${pane("api-error.txt")}\n✽ Boondoggling… (3s · ↓ 1k tokens)`;
  assert.equal(last(feed(text, 1)), "working");
});

void test("a limit reset line after an answered limit dialog is usage_limit_wait", () => {
  const after =
    "⏺ You've hit your limit · resets 8:30am (Asia/Calcutta)\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%";
  const answered = {
    ...initialMemory(),
    state: "usage_limit_dialog" as const,
  };
  assert.equal(last(feed(after, 1, { memory: answered })), "usage_limit_wait");
  assert.notEqual(last(feed(after, 1)), "usage_limit_wait");
});

void test("a dangerous delete dialog over a continuing automatically line is a permission prompt, not a limit wait", () => {
  const text = `    Continuing automatically at 12:40am · esc to cancel\n${pane("dangerous-delete.txt")}`;
  const [, second] = feed(text, 2);
  assert.equal(second.state, "permission_prompt");
  assert.equal(second.promptKind, "dangerous_delete");
});

void test("evidence is one short line", () => {
  for (const [file, count, over] of FIXTURE_STATES) {
    const { evidence } = feed(pane(file), count, over).at(-1)!;
    assert.ok(!evidence.includes("\n"), file);
    assert.ok(evidence.length <= 180, file);
  }
});

void test("a glyph line inside a user prompt does not end the prompt block", () => {
  const text =
    "❯ Resume the loop and when done print the marker line below\n" +
    "  · keep the exact spelling\n" +
    "  HANDOFF_READY g18-orch-runtime\n" +
    "  <promise>ROADMAP COMPLETE g18-orch-runtime</promise>\n" +
    "⏺ Understood.\n" +
    "❯ \n";
  const states = feed(text, 3, {
    engineSessionId: "handoff-pending",
    completion: "complete",
  }).map((d) => d.state);
  assert.ok(!states.includes("handoff_ready"));
  assert.ok(!states.includes("roadmap_complete"));
});

void test("an agent menu titled like the limit menu is a choice menu, not a limit dialog", () => {
  for (const [first, stop] of [
    ["Keep going with the refactor", "Stop"],
    ["Keep going with the refactor", "Stop and wait for the review"],
    ["Continue automatically with the next step", "Stop"],
  ]) {
    const text =
      "⏺ Pick one.\n" +
      "  What do you want to do?\n" +
      `  ❯ 1. ${first}\n` +
      `    2. ${stop}\n` +
      "  Enter to confirm · Esc to cancel\n";
    const ds = feed(text, 2);
    assert.equal(last(ds), "needs_input", stop);
  }
});

void test("a busy sign quoted in a finished tool result does not keep the session working", () => {
  const text =
    "⏺ Bash(node --test watcher.test.ts)\n" +
    "  ⎿  ok 12 - a pane with esc to interrupt is working\n" +
    "     ok 13 - Running… shows while a tool runs\n" +
    "✻ Crunched for 4s\n" +
    "❯ \n" +
    "  Opus 5.5 · high  │  ██░░░░░░░░   17%\n";
  assert.equal(last(feed(text, 3)), "idle");
  assert.equal(last(feed(text, 16, {}, () => 4096)), "idle");
});

void test("a NEEDS_INPUT marker quoted inside a sentence is not the marker", () => {
  const text =
    "⏺ Rule noted: when blocked I end with DISPATCH_STATUS: NEEDS_INPUT and a reason. Nothing blocks me now.\n" +
    "❯ \n";
  assert.notEqual(feed(text, 1)[0].state, "needs_input");
});

void test("a NEEDS_INPUT marker after the assistant bullet is the marker", () => {
  const text = "⏺ DISPATCH_STATUS: NEEDS_INPUT - which size\n❯ \n";
  assert.equal(feed(text, 1)[0].state, "needs_input");
});

void test("a stored idle state is held after a restart while the pane stays the same", () => {
  const idle = pane("idle.txt");
  const ds = feed(idle, 4, { memory: initialMemory("idle") });
  assert.deepEqual(
    ds.map((d) => d.state),
    ["idle", "idle", "idle", "idle"],
  );
});

void test("a restored idle hold ends at the first pane change", () => {
  const first = detectState(
    input({ pane: pane("idle.txt"), memory: initialMemory("idle") }),
  );
  assert.equal(first.state, "idle");
  const changed = detectState(
    input({
      now: 2_000,
      pane: pane("idle.txt").replace("\n❯", "\n⏺ A new answer line.\n❯"),
      memory: first.memory,
    }),
  );
  assert.equal(changed.state, "working");
  assert.equal(changed.memory.restored, false);
});

void test("a restored hold never covers a busy pane or a fresh memory", () => {
  assert.equal(
    detectState(
      input({ pane: pane("working.txt"), memory: initialMemory("idle") }),
    ).state,
    "working",
  );
  assert.equal(
    detectState(input({ pane: pane("idle.txt"), memory: initialMemory() }))
      .state,
    "working",
  );
});

const DIALOG_FIXTURES = [
  "dangerous-delete.txt",
  "permission-prompt.txt",
  "peer-message.txt",
  "limit-menu.txt",
  "limit-menu-2.txt",
  "auto-continue.txt",
];

const READY_FIXTURES: [string, boolean][] = [
  ...DIALOG_FIXTURES.map((file): [string, boolean] => [file, false]),
  ["warming-up.txt", true],
  ["warming-up-2.txt", false],
  ["idle.txt", true],
  ["working.txt", true],
  ["api-error.txt", true],
  ["handoff-ready.txt", true],
  ["auto-continue-2.txt", true],
  ["limit-cancelled.txt", true],
];

for (const [file, ready] of READY_FIXTURES) {
  void test(`paneReady is ${ready} for recorded pane ${file}`, () => {
    assert.equal(paneReady(pane(file)), ready);
  });
}

void test("limitSurfaceOf is null for the cancelled post-menu screen", () => {
  assert.equal(limitSurfaceOf(pane("limit-cancelled.txt")), null);
});

for (const file of DIALOG_FIXTURES) {
  void test(`paneReady is false for ${file} below a user prompt`, () => {
    assert.equal(paneReady(`❯ earlier prompt\n${pane(file)}`), false);
  });
}

const RULE = "─".repeat(80);
const boxed = (row: string) =>
  [
    "❯ run the tests",
    "⏺ All 12 tests pass.",
    "✻ Worked for 6s · done 4:01 AM",
    RULE,
    row,
    RULE,
    "  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents",
  ].join("\n");

void test("paneReady is false when the input box row is left in bash, memory or background mode", () => {
  assert.equal(paneReady(boxed("❯ ")), true);
  for (const row of ["! ls", "!", "# remember this", "& npm run dev"]) {
    assert.equal(paneReady(boxed(row)), false, row);
  }
  assert.equal(paneReady(boxed("  ⎿  Running…")), false);
});

void test("paneReady is false for a recorded pane whose prompt row is replaced by a mode row", () => {
  const idle = pane("idle.txt");
  for (const mode of ["!", "#", "&"]) {
    const left = idle.replace(/^❯.*$/m, `${mode} ls`);
    assert.notEqual(left, idle);
    assert.equal(paneReady(`❯ earlier prompt\n${left}`), false, mode);
  }
});

void test("paneReady with fewer than two rule lines refuses a mode row below the prompt", () => {
  const footer = "  ⏵⏵ bypass permissions on (shift+tab to cycle)";
  for (const mode of ["! ls", "# remember this", "& npm run dev"]) {
    assert.equal(paneReady(["❯ ", mode, footer].join("\n")), false, mode);
    assert.equal(
      paneReady(["❯ run the tests", RULE, mode, footer].join("\n")),
      false,
      `one rule line, ${mode}`,
    );
  }
  assert.equal(paneReady(["❯ ", footer].join("\n")), true);
  assert.equal(
    paneReady(["❯ run the tests", RULE, footer].join("\n"), "run the tests"),
    true,
  );
});

void test("warming up requires three unchanged samples to confirm idle", () => {
  for (const name of ["warming-up.txt", "warming-up-2.txt"]) {
    const [first, second, third] = feed(pane(name), 3);
    for (const sample of [first, second]) {
      assert.equal(sample.state, "working", name);
      assert.match(sample.evidence, /idle not confirmed yet/, name);
    }
    assert.equal(third.state, "idle", name);
  }
});

void test("status labels after /clear leave the empty prompt ready", () => {
  for (const label of ["thinking", "working", "running"]) {
    const text = idleAfterClear.replace("thinking", label);
    assert.equal(paneBusy(text), false, label);
    assert.equal(paneReady(text), true, label);
    assert.equal(last(feed(text, 1, { stopped: true })), "idle", label);
  }
});

void test("only an interrupt hint below the input row signals a busy footer", () => {
  const hint = "esc to interrupt";
  assert.equal(paneBusy(`${hint}\n${idleAfterClear}`), false);
  assert.equal(paneBusy(`${idleAfterClear}\n${hint}`), true);
});

void test("a background agent wait reads as busy for the handoff quiet check", () => {
  assert.equal(
    paneBusy("✻ Waiting for 2 background agents to finish\n❯ \n"),
    true,
  );
  assert.equal(paneBusy(pane("idle.txt")), false);
});

const PERMISSION_DIALOG =
  "Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel";

void test("paneDialog sees a dialog below the input line", () => {
  assert.equal(paneDialog(`output\n────\n❯ \n${PERMISSION_DIALOG}`), true);
});

void test("paneDialog sees a dialog in a pane with no input line", () => {
  assert.equal(paneDialog(PERMISSION_DIALOG), true);
});

void test("paneDialog is false for a plain idle pane", () => {
  assert.equal(paneDialog("output\n────\n❯ \n────\n  ? for shortcuts"), false);
});

const LIMIT_TAIL =
  "You've hit your weekly limit · resets Oct 20 at 8:30am (Asia/Calcutta)";

function tailStates(
  text: string,
  lastAssistantText: string | null,
  sizes: number[] = [100, 100, 100],
): Detection[] {
  const out: Detection[] = [];
  let memory = initialMemory();
  sizes.forEach((size, i) => {
    const d = detectState(
      input({
        now: i * MINUTE,
        pane: text,
        memory,
        transcript: transcriptAt(size, lastAssistantText),
      }),
    );
    out.push(d);
    memory = d.memory;
  });
  return out;
}

void test("a usage limit message at the transcript tail gives usage_limit_wait on the second agreeing sample", () => {
  const states = tailStates(pane("after-pause-job-lines.txt"), LIMIT_TAIL);
  assert.notEqual(states[0].state, "usage_limit_wait");
  assert.equal(states[1].state, "usage_limit_wait");
  assert.equal(states[2].state, "usage_limit_wait");
  assert.equal(states[1].evidence, `transcript: ${LIMIT_TAIL}`);
});

void test("a usage limit message is read in a quiet pane, with a curly apostrophe and after a first line", () => {
  for (const text of [
    LIMIT_TAIL.replaceAll("'", "\u2019"),
    `${LIMIT_TAIL}\nsecond line`,
    "You've hit your session limit",
    "You've hit your limit · resets 8:30am (Asia/Calcutta)",
    "You've hit your Opus weekly limit · resets Oct 20 at 8:30am",
  ]) {
    const states = tailStates(pane("idle.txt"), text, [100, 100]);
    assert.equal(states[1].state, "usage_limit_wait", text);
  }
});

void test("the weekly footer warning at the transcript tail never gives usage_limit_wait", () => {
  for (const text of [
    "You've used 90% of your weekly limit",
    "You\u2019ve used 90% of your weekly limit · resets Oct 20 at 8:30am",
    "I hit the weekly limit of the API earlier",
  ]) {
    const states = tailStates(
      pane("after-pause-job-lines.txt"),
      text,
      [100, 100, 100, 100],
    );
    assert.ok(
      states.every((d) => d.state !== "usage_limit_wait"),
      text,
    );
  }
});

void test("a busy pane with a usage limit message at the transcript tail never gives usage_limit_wait", () => {
  const states = tailStates(pane("working.txt"), LIMIT_TAIL, [100, 100, 100]);
  assert.ok(states.every((d) => d.state !== "usage_limit_wait"));
});

void test("a growing transcript with a usage limit message at the tail never gives usage_limit_wait", () => {
  const states = tailStates(
    pane("after-pause-job-lines.txt"),
    LIMIT_TAIL,
    [100, 200, 300, 400],
  );
  assert.ok(states.every((d) => d.state !== "usage_limit_wait"));
});

void test("a transcript that grows after two agreeing samples leaves usage_limit_wait", () => {
  const states = tailStates(
    pane("after-pause-job-lines.txt"),
    LIMIT_TAIL,
    [100, 100, 100, 200],
  );
  assert.equal(states[2].state, "usage_limit_wait");
  assert.equal(states[3].state, "working");
});

void test("an open limit menu wins over a usage limit message at the transcript tail", () => {
  const states = tailStates(pane("limit-menu.txt"), LIMIT_TAIL, [100, 100]);
  assert.equal(states[1].state, "usage_limit_dialog");
});

void test("a changed limit message restarts the two sample rule", () => {
  let memory = initialMemory();
  const sample = (text: string) => {
    const d = detectState(
      input({
        pane: pane("idle.txt"),
        memory,
        transcript: transcriptAt(100, text),
      }),
    );
    memory = d.memory;
    return d.state;
  };
  assert.notEqual(sample(LIMIT_TAIL), "usage_limit_wait");
  assert.notEqual(
    sample("You've hit your session limit · resets 3pm"),
    "usage_limit_wait",
  );
  assert.equal(
    sample("You've hit your session limit · resets 3pm"),
    "usage_limit_wait",
  );
});

void test("a pane promise line counts only for the slug, alone on its line, in the newest agent block", () => {
  const stateOf = (text: string, slug: string) =>
    detectState(input({ pane: text, completion: "complete", slug })).state;
  assert.equal(
    stateOf(promisePane("local-159"), "local-159"),
    "roadmap_complete",
  );
  const quoted =
    "⏺ The doc says the test writes <promise>RALPH COMPLETE local-159</promise> and posts the hook.\n" +
    PANE_FOOTER;
  assert.notEqual(stateOf(quoted, "local-170"), "roadmap_complete");
  assert.notEqual(stateOf(quoted, "local-159"), "roadmap_complete");
  assert.notEqual(
    stateOf(promisePane("local-159"), "local-170"),
    "roadmap_complete",
  );
  assert.notEqual(stateOf(promisePane("local-159"), ""), "roadmap_complete");
  const older =
    "⏺ Done.\n  <promise>RALPH COMPLETE local-159</promise>\n⏺ Which branch should I rebase on?\n" +
    PANE_FOOTER;
  assert.notEqual(stateOf(older, "local-159"), "roadmap_complete");
});

void test("a transcript tail promise counts only on its own line", () => {
  const stateOf = (lastAssistantText: string, slug: string | null) =>
    detectState(
      input({
        pane: pane("after-pause-job-lines.txt"),
        completion: "complete",
        slug,
        transcript: transcriptAt(100, lastAssistantText),
      }),
    ).state;
  const own = "All green.\n<promise>RALPH COMPLETE local-159</promise>";
  const sentence =
    "The test writes <promise>RALPH COMPLETE local-159</promise> and posts the hook.";
  assert.equal(stateOf(own, "local-159"), "roadmap_complete");
  assert.notEqual(stateOf(sentence, "local-159"), "roadmap_complete");
  assert.notEqual(stateOf(own, "local-170"), "roadmap_complete");
  assert.notEqual(stateOf(own, null), "roadmap_complete");
  assert.equal(
    stateOf("Built.\nDISPATCH_STATUS: DONE - built", null),
    "roadmap_complete",
  );
});

void test("roadmap_complete carries doneLine only when a DISPATCH_STATUS DONE line is in the scope", () => {
  const slug = "local-159";
  const detect = (over: Partial<DetectInput>) =>
    detectState(input({ completion: "complete", slug, ...over }));
  const promiseOnly = detect({ pane: promisePane(slug) });
  assert.equal(promiseOnly.state, "roadmap_complete");
  assert.equal(promiseOnly.doneLine, undefined);

  const withDone = detect({
    pane: promisePane(slug).replace(
      PANE_FOOTER,
      `  DISPATCH_STATUS: DONE - built\n${PANE_FOOTER}`,
    ),
  });
  assert.equal(withDone.state, "roadmap_complete");
  assert.equal(withDone.doneLine, true);

  const jobPane = pane("after-pause-job-lines.txt");
  const tailPromise = detect({
    pane: jobPane,
    transcript: transcriptAt(
      100,
      `All green.\n<promise>RALPH COMPLETE ${slug}</promise>`,
    ),
  });
  assert.equal(tailPromise.state, "roadmap_complete");
  assert.equal(tailPromise.doneLine, undefined);
  const tailDone = detect({
    pane: jobPane,
    transcript: transcriptAt(100, "Built.\nDISPATCH_STATUS: DONE - built"),
  });
  assert.equal(tailDone.state, "roadmap_complete");
  assert.equal(tailDone.doneLine, true);
});

void test("doneLine stays unset for a DONE line in an older agent block or in the tail of a closed engine", () => {
  const slug = "local-159";
  const detect = (over: Partial<DetectInput>) =>
    detectState(input({ completion: "complete", slug, ...over }));
  const olderDone = detect({
    pane: `⏺ Built.\n  DISPATCH_STATUS: DONE - built\n${promisePane(slug)}`,
  });
  assert.equal(olderDone.state, "roadmap_complete");
  assert.equal(olderDone.doneLine, undefined);

  const closedTail = detect({
    engineOpen: false,
    pane: promisePane(slug),
    transcript: transcriptAt(100, "Built.\nDISPATCH_STATUS: DONE - built"),
  });
  assert.equal(closedTail.state, "roadmap_complete");
  assert.equal(closedTail.doneLine, undefined);
});

void test("doneLine is read from a pane without the agent block glyph", () => {
  const slug = "local-159";
  const detect = (text: string) =>
    detectState(input({ completion: "complete", slug, pane: text }));
  const bare = `  <promise>RALPH COMPLETE ${slug}</promise>\n`;
  const promiseOnly = detect(bare + PANE_FOOTER);
  assert.equal(promiseOnly.state, "roadmap_complete");
  assert.equal(promiseOnly.doneLine, undefined);

  const withDone = detect(
    `${bare}  DISPATCH_STATUS: DONE - built\n${PANE_FOOTER}`,
  );
  assert.equal(withDone.state, "roadmap_complete");
  assert.equal(withDone.doneLine, true);
});

void test("a DONE line typed at the prompt never sets doneLine", () => {
  const slug = "local-159";
  const detect = (text: string) =>
    detectState(input({ completion: "complete", slug, pane: text }));
  const head = `⏺ All units are green.\n  <promise>RALPH COMPLETE ${slug}</promise>\n`;
  const modelRow = "  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n";

  const inInputBox = detect(
    `${head}❯ DISPATCH_STATUS: DONE - built\n${modelRow}`,
  );
  assert.equal(inInputBox.state, "roadmap_complete");
  assert.equal(inInputBox.doneLine, undefined);

  const inUserBlock = detect(
    `${head}❯ DISPATCH_STATUS: DONE - built\n❯ \n${modelRow}`,
  );
  assert.equal(inUserBlock.state, "roadmap_complete");
  assert.equal(inUserBlock.doneLine, undefined);
});

void test("doneLine is set when the promise is in the pane and the DONE line only in the transcript tail", () => {
  const slug = "local-159";
  const detect = (over: Partial<DetectInput>) =>
    detectState(
      input({ completion: "complete", slug, pane: promisePane(slug), ...over }),
    );
  const split = detect({
    transcript: transcriptAt(100, "Built.\nDISPATCH_STATUS: DONE - built"),
  });
  assert.equal(split.state, "roadmap_complete");
  assert.ok(split.evidence.startsWith("pane:"), split.evidence);
  assert.equal(split.doneLine, true);

  const closedEngine = detect({
    engineOpen: false,
    transcript: transcriptAt(100, "Built.\nDISPATCH_STATUS: DONE - built"),
  });
  assert.equal(closedEngine.doneLine, undefined);
});

void test("a pane DONE line with no promise gives roadmap_complete with doneLine", () => {
  const slug = "local-159";
  const detected = detectState(
    input({
      completion: "complete",
      slug,
      pane: `⏺ Built.\n  DISPATCH_STATUS: DONE - built\n${PANE_FOOTER}`,
    }),
  );
  assert.equal(detected.state, "roadmap_complete");
  assert.ok(detected.evidence.startsWith("pane:"), detected.evidence);
  assert.equal(detected.doneLine, true);
});

void test("a held question reads needs_input on every pane, restarts the stale clock, and yields to a shell prompt", () => {
  for (const name of ["idle.txt", "working.txt", "frozen-compacted.txt"]) {
    const ds = feed(pane(name), 60, { ...FROZEN_OVER, questionHeld: true });
    assert.deepEqual([...new Set(ds.map((d) => d.state))], ["needs_input"]);
    assert.equal(ds.at(-1)?.memory.lastGrowthAt, 59 * MINUTE, name);
  }
  const shell = detectState(input({ questionHeld: true, atShellPrompt: true }));
  assert.equal(shell.state, "shell_prompt");
});

void test("a permission prompt beside a held question still reads as a permission prompt", () => {
  const ds = feed(pane("permission-prompt.txt"), 2, { questionHeld: true });
  assert.equal(last(ds), "permission_prompt");
  assert.deepEqual(
    ds.at(-1)?.promptKind,
    feed(pane("permission-prompt.txt"), 2).at(-1)?.promptKind,
  );
});

void test("the held permission menu declines on 4 because 3 switches to auto mode", () => {
  const menu = readMenu(pane("permission-d-held.txt"));
  assert.equal(menu?.rows[3], "4. No");
  assert.deepEqual(
    declineKeys(pane("permission-d-held.txt"), "dangerous_delete"),
    ["Down", "Down", "Down"],
  );
  assert.match(menu?.rows[2] ?? "", /switch to auto mode/);
});

void test("a permission dialog stays visible while the hook waits", () => {
  for (const name of ["a", "d-held", "e", "f1"])
    assert.equal(permissionDialog(pane(`permission-${name}.txt`)), true, name);
});

void test("a long wrapped command keeps the permission dialog visible (synthetic, not measured)", () => {
  const long = pane("permission-d-held.txt").replace(
    " touch d.txt\n",
    " echo " + ("x".repeat(100) + "\n").repeat(225),
  );
  assert.ok(long.length > 20000);
  assert.equal(permissionDialog(long), true);
});

void test("the exit menu differs from a background progress line", () => {
  assert.ok(backgroundExitMenu("Background work is running"));
  assert.ok(!backgroundExitMenu("✻ Waiting for 2 background tasks"));
});

void test("a recorded stop on a pane with no busy sign is idle on the first sample", () => {
  const text = `⏺ Reply.\n${PANE_FOOTER}`;
  const open = detectState(input({ pane: text, now: MINUTE }));
  assert.equal(open.state, "working");
  const stopped = detectState(
    input({ pane: text, now: MINUTE, stopped: true }),
  );
  assert.equal(stopped.state, "idle");
});

void test("a recorded stop on a busy pane is still working", () => {
  const busy = `⏺ Reply.\n❯ \n  esc to interrupt\n`;
  const got = detectState(input({ pane: busy, now: MINUTE, stopped: true }));
  assert.equal(got.state, "working");
  assert.equal(got.busy, true);
});

void test("a command mentioning automatic continuation cannot trigger Escape in a permission dialog", () => {
  const text = pane("permission-d-held.txt").replace(
    " touch d.txt\n",
    " echo 'Continuing automatically · esc to cancel'\n",
  );
  assert.equal(permissionDialog(text), true);
  assert.equal(limitSurfaceOf(text), null);
});

void test("synthetic pane captures distinguish prompts, menus and limits", () => {
  const captures: [string, number, boolean, SupervisorState][] = [
    ["❯ \n? for shortcuts", 3, false, "idle"],
    ["✻ Thinking… (esc to interrupt)", 1, false, "working"],
    [
      "Do you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel",
      2,
      false,
      "permission_prompt",
    ],
    [
      "Which file?\n❯ 1. First\n  2. Second\nEsc to cancel",
      2,
      false,
      "needs_input",
    ],
    [
      "❯ 1. Resume from summary\n  2. Resume full session as-is\nEsc to cancel",
      2,
      false,
      "needs_input",
    ],
    [
      "Resume this session with:\nclaude --resume conv-1\n/work/repo $ ",
      1,
      true,
      "shell_prompt",
    ],
    [
      "⚠ Usage limit reached · limit resets 12:40am\nContinuing automatically at 12:40am · esc to cancel",
      2,
      false,
      "usage_limit_wait",
    ],
  ];
  for (const [text, count, atShellPrompt, state] of captures) {
    const readings = feed(text, count, { atShellPrompt });
    assert.equal(last(readings), state, text);
    if (state === "working") assert.equal(readings[0].busy, true);
  }
});

void test("a new prompt accepts input before the first turn", () => {
  assert.equal(
    paneReady("❯ \n  Sonnet 5.5 · medium  │  ░░░░░░░░░░  warming up"),
    true,
  );
});

void test("only the sender of /clear may accept its selected completion", () => {
  const prefix = "❯ /clear\n" + RULE + "\n";
  const selected = "  ❯ /clear      Start a new session with empty context";
  const menu = prefix + selected;
  assert.equal(paneReady(menu), false);
  assert.equal(paneReady(menu, "/clear"), true);
  assert.equal(
    paneReady(prefix + "  ❯ /compact      Summarize", "/clear"),
    false,
  );
  for (const file of DIALOG_FIXTURES)
    assert.equal(paneReady(menu + "\n" + pane(file), "/clear"), false, file);
});

void test("a bare status row below an empty prompt is not queued text", () => {
  assert.equal(paneReady("❯ \nwarming up"), true);
});

for (const hint of [
  "Press up to edit queued messages",
  'Try "refactor <filepath>"',
]) {
  void test("the prompt stays ready with the hint " + hint, () => {
    for (const typed of ["", "next message"]) {
      assert.equal(paneReady(boxed("❯ " + hint), typed), true);
      assert.equal(paneReady(boxed("❯ " + hint + " later"), typed), false);
      assert.equal(
        paneReady(boxed("❯ " + hint) + "\nEsc to cancel", typed),
        false,
      );
    }
  });
}

void test("the queued message hint and the example are not recoverable drafts", () => {
  for (const hint of [
    "Press up to edit queued messages",
    'Try "refactor <filepath>"',
  ]) {
    assert.equal(inputBoxText(boxed("❯ " + hint)), "");
  }
});

void test("a stop after /clear skips the three idle samples only for a quiet pane", () => {
  const before = feed("⏺ Previous reply.\n".repeat(80) + PANE_FOOTER, 3);
  const previous = { memory: before[2].memory, now: 3 * MINUTE };
  assert.equal(before[2].state, "idle");
  assert.deepEqual(
    feed(idleAfterClear, 3, previous).map((d) => d.state),
    ["working", "working", "idle"],
  );
  const growth = grownTranscript();
  const stopped = {
    ...previous,
    memory: {
      ...previous.memory,
      transcriptSize: growth.memory.transcriptSize,
    },
    transcript: growth.transcript,
    stopped: true,
  };
  assert.equal(last(feed(idleAfterClear, 1, stopped)), "idle");
  for (const sign of [
    "✻ Waiting for 1 background agents",
    "esc to interrupt",
    "✻ Thinking…",
  ]) {
    const [sample] = feed(idleAfterClear + "\n" + sign, 1, stopped);
    assert.equal(sample.state, "working", sign);
    assert.equal(sample.busy, true, sign);
  }
});

function grownTranscript(): DetectInput {
  return input({
    now: MINUTE,
    pane: idleAfterClear,
    memory: { ...initialMemory(), transcriptSize: 100, lastGrowthAt: 0 },
    transcript: transcriptAt(120),
  });
}

void test("transcript growth after /clear leaves a stopped session idle on the first sample", () => {
  const sample = detectState({ ...grownTranscript(), stopped: true });
  assert.equal(sample.state, "idle");
  assert.equal(sample.busy, undefined);
  assert.equal(sample.memory.lastGrowthAt, MINUTE);
});

void test("transcript growth without a stop indicates work", () => {
  const sample = detectState(grownTranscript());
  assert.equal(sample.state, "working");
  assert.equal(sample.busy, true);
  assert.equal(sample.evidence, "transcript: grew since the last sample");
});

void test("transcript growth with a busy pane indicates work even after a stop", () => {
  for (const sign of [
    "✻ Manifesting…",
    "esc to interrupt",
    "⎿ Running…",
    "✻ Waiting for 1 background agents",
  ]) {
    const sample = detectState({
      ...grownTranscript(),
      stopped: true,
      pane: idleAfterClear + "\n" + sign,
    });
    assert.equal(sample.state, "working", sign);
    assert.equal(sample.busy, true, sign);
  }
});

void test("paste markers allow Enter only after sending text", () => {
  const marker = "[Pasted text #1 +12 lines]";
  const prompt = boxed("❯ " + marker);
  const text = "row\n".repeat(12) + "last";
  assert.equal(paneReady(prompt), false);
  assert.equal(paneReady(prompt, text), true);
  assert.equal(paneReady(prompt, marker), true);
  assert.equal(paneReady(boxed("❯ " + marker + " draft"), text), false);
  assert.equal(paneReady(prompt + "\nEsc to cancel", text), false);
  assert.equal(paneReady(boxed("❯ [Pasted text #2]"), "sent"), true);
  assert.equal(paneReady(boxed("❯ [Pasted text #2 +1 line]"), "a\nb"), true);
});

void test("paste markers refuse a different line count or multiple pastes", () => {
  const marker = "[Pasted text #1 +2 lines]";
  const prompt = boxed("❯ " + marker);
  assert.equal(paneReady(prompt, "a\nb"), false);
  assert.equal(paneReady(prompt, "sent"), false);
  assert.equal(paneReady(boxed("❯ [Pasted text #2]"), "a\nb"), false);
  for (const gap of ["", " ", "\n"]) {
    assert.equal(
      paneReady(boxed("❯ " + marker + gap + marker), "a\nb\nc"),
      false,
    );
  }
});

void test("paneReady reads box drawing characters inside a multiline paste", () => {
  for (const text of [
    "tree\n├── src │ a\nlast",
    "tree\n───\n─── end",
    "tree\n───\n├── src │ a",
  ]) {
    const prompt = boxed("❯ " + text);
    assert.equal(paneReady(prompt, text), true);
    assert.equal(paneReady(prompt, text + " changed"), false);
    assert.equal(paneReady(prompt + "\nEsc to cancel", text), false);
  }
});

void test("paneReady matches a paste across blank lines", () => {
  const text = "first\n\nsecond";
  assert.equal(paneReady(boxed("❯ " + text), text), true);
  assert.equal(paneReady(boxed("❯ first\n\nother"), text), false);
});

function transcriptLine(fixture: string, marker: string): string {
  const source = new URL(`../transcripts/${fixture}.jsonl`, PANES);
  const line = readFileSync(source, "utf8")
    .split("\n")
    .find((entry) => entry.includes(marker));
  assert.ok(line, `${fixture} lacks ${marker}`);
  return line + "\n";
}

async function detectAfterAppend(
  chunks: string[],
  stored: "idle" | "needs_input" = "idle",
): Promise<Detection[]> {
  const dir = await mkdtemp(join(tmpdir(), "claude-supervisor-"));
  try {
    const file = join(dir, "session.jsonl");
    const assistant = {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Tests passed." }],
        stop_reason: "end_turn",
      },
    };
    await writeFile(file, JSON.stringify(assistant) + "\n");
    const idlePane = pane("idle.txt");
    const transcript = await readTranscriptTail(file);
    assert.equal(transcript?.lastAssistantText, "Tests passed.");
    const first = detectState(
      input({
        now: 1000,
        pane: idlePane,
        transcript,
        memory: initialMemory(stored),
      }),
    );
    assert.equal(first.state, stored);
    let memory = { ...first.memory, restored: false };
    const samples: Detection[] = [];
    for (const chunk of chunks) {
      await appendFile(file, chunk);
      const detection = detectState(
        input({
          now: 2000 + samples.length * 1000,
          pane: idlePane,
          transcript: await readTranscriptTail(file),
          memory,
        }),
      );
      samples.push(detection);
      memory = detection.memory;
    }
    return samples;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function assertIdle(detection: Detection): void {
  assert.notEqual(detection.busy, true);
  assert.ok(detection.state === "idle" || holdsQuietState("idle", detection));
}

function assertWorking(detection: Detection): void {
  assert.equal(detection.busy, true);
  assert.equal(detection.state, "working");
  assert.equal(holdsQuietState("idle", detection), false);
}

const systemLine = (subtype: string) =>
  transcriptLine("system", `"subtype":"${subtype}"`);
const recap = systemLine("away_summary");
const metaUser = transcriptLine("user", '"isMeta":true');
const typedUser = transcriptLine("user", "Please fix the failing test");
const assistantText = transcriptLine("assistant-text", '"type":"text"');

const quietLines = {
  away_summary: recap,
  turn_duration: systemLine("turn_duration"),
  stop_hook_summary: systemLine("stop_hook_summary"),
  informational: systemLine("informational"),
  local_command: systemLine("local_command"),
  compact_boundary: transcriptLine(
    "compaction",
    '"subtype":"compact_boundary"',
  ),
  api_error: systemLine("api_error"),
  "cost-state": transcriptLine("system", '"type":"cost-state"'),
  ...Object.fromEntries(
    [
      "file-history-snapshot",
      "file-history-delta",
      "queue-operation",
      "attachment",
      "last-prompt",
      "summary",
      "ai-title",
      "mode",
    ].map((type) => [type, transcriptLine("metadata", `"type":"${type}"`)]),
  ),
  "isMeta user": metaUser,
  "isCompactSummary user": transcriptLine(
    "compaction",
    '"isCompactSummary":true',
  ),
  "command-name user": transcriptLine("user", "<command-name>"),
  "local-command-stdout user": transcriptLine("user", "<local-command-stdout>"),
  "interrupt marker":
    '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"[Request interrupted by user]"}]}}\n',
  "tool-use interrupt marker":
    '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}}\n',
  "synthetic assistant": transcriptLine("api-error", '"model":"<synthetic>"'),
};

for (const [name, line] of Object.entries(quietLines)) {
  void test(`${name} keeps an idle card idle`, async () => {
    const [sample] = await detectAfterAppend([line]);
    assertIdle(sample);
  });
}

const workLines = {
  "task notification": transcriptLine(
    "task-notification",
    '"origin":{"kind":"task-notification"',
  ),
  "peer message": transcriptLine(
    "task-notification",
    '"origin":{"kind":"peer"',
  ),
  "typed user": typedUser,
  "a typed question starting with an interrupt marker":
    '{"type":"user","message":{"role":"user","content":"[Request interrupted by user] was shown, why?"}}\n',
  "assistant text": assistantText,
  "thinking only": transcriptLine("thinking", '"type":"thinking"'),
  "tool_use only": transcriptLine("tool-bash", '"type":"tool_use"'),
  "tool_result only": transcriptLine("tool-bash", '"type":"tool_result"'),
  "sidechain assistant": transcriptLine("subagent-steps", '"type":"assistant"'),
  scheduled_task_fire: systemLine("scheduled_task_fire"),
  "turn lines followed by an isMeta user": typedUser + assistantText + metaUser,
  "bad JSON": '{"type":\n',
  "an unreadable 256 KiB window":
    JSON.stringify({
      type: "user",
      message: { role: "user", content: "x".repeat(256 * 1024) },
    }) + "\n",
};

for (const [name, line] of Object.entries(workLines)) {
  void test(`${name} starts work on an idle card`, async () => {
    const [sample] = await detectAfterAppend([line]);
    assertWorking(sample);
  });
}

void test("a partial turn starts work only when the line is completed", async () => {
  const split = Math.floor(typedUser.length / 2);
  const [partial, complete] = await detectAfterAppend([
    typedUser.slice(0, split),
    typedUser.slice(split),
  ]);
  assertIdle(partial);
  assertWorking(complete);
});

for (const reason of [undefined, "supervisor_gave_up"] as const) {
  void test(`a recap preserves needs_input (${reason ?? "no reason"}) until a user answers`, async () => {
    const [quiet, answered] = await detectAfterAppend(
      [recap, typedUser],
      "needs_input",
    );
    assert.notEqual(quiet.busy, true);
    assert.ok(
      reason === undefined
        ? holdsQuietState("needs_input", quiet)
        : holdsNeedsInput("needs_input", reason, quiet),
    );
    assertWorking(answered);
    assert.equal(holdsQuietState("needs_input", answered, reason), false);
    assert.equal(holdsNeedsInput("needs_input", reason, answered), false);
  });
}
