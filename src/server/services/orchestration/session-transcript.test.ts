import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import type { Card } from "../../../shared/types.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import type { TranscriptFrame } from "./session-transcript.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const {
  ownedTranscriptPage,
  setTranscriptOwner,
  subscribeTranscript,
  transcriptDelta,
  transcriptPage,
  transcriptLimits,
  transcriptPollerCount,
  transcriptTiming,
  retractTranscriptLine,
} = await import("./session-transcript.js");

after(() => env.cleanup());

const FIXTURES = new URL(
  "../../test-support/fixtures/transcripts/",
  import.meta.url,
);
const cards = new Map<string, Card>();
setBoardRepository(fakeBoardRepository({ getCard: (id) => cards.get(id) }));
transcriptTiming.pollMs = 5;

function copy(name: string, as = `${name}-${cards.size}.jsonl`): string {
  const file = path.join(env.root, as);
  fs.copyFileSync(new URL(`${name}.jsonl`, FIXTURES), file);
  return file;
}

function card(
  id: string,
  transcriptPath?: string,
  sessionId = `${id}-s1`,
  claudeSessionId?: string,
): Card {
  const c = {
    id,
    workspacePath: "/work/repo",
    tmuxSession: `dsp-${id}`,
    activeSessionId: transcriptPath === undefined ? undefined : sessionId,
    sessions:
      transcriptPath === undefined
        ? []
        : [
            {
              id: sessionId,
              createdAt: "",
              updatedAt: "",
              transcriptPath,
              claudeSessionId,
            },
          ],
  } as unknown as Card;
  cards.set(id, c);
  return c;
}

const line = (entry: object): string => JSON.stringify(entry) + "\n";

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "condition not met");
}

void test("a card with no active session or no file answers found false", async () => {
  const none = await transcriptPage(card("none"), { limit: 10 });
  assert.equal(none.found, false);
  assert.deepEqual(none.events, []);
  assert.equal(none.sessionId, null);
  const missing = await transcriptPage(
    card("missing", path.join(env.root, "nope.jsonl")),
    { limit: 10 },
  );
  assert.equal(missing.found, false);
  assert.deepEqual(missing.events, []);
});

void test("each session logs only the type once per unknown type", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const file = path.join(env.root, "sample.jsonl");
  const first = line({ type: "sample-a", content: "private" });
  fs.writeFileSync(file, first);
  const c = card("sample", file);
  await transcriptPage(c, { limit: 10 });
  fs.appendFileSync(file, first + line({ type: "sample-b" }));
  await transcriptPage(c, { limit: 10 });
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [['[transcript] "sample-a"'], ['[transcript] "sample-b"']],
  );
  await transcriptPage(card("second", file), { limit: 10 });
  assert.equal(warn.mock.callCount(), 4);
});

void test("a page returns the last events before a seq and says when older ones exist", async () => {
  const c = card("paging", copy("full-session"));
  const all = await transcriptPage(c, { limit: 500 });
  assert.equal(all.found, true);
  assert.equal(all.sessionId, "paging-s1");
  assert.equal(all.hasOlder, false);
  assert.equal(all.format.unknownCount, 0);
  const n = all.events.length;
  const last = await transcriptPage(c, { limit: 5 });
  assert.deepEqual(last.events, all.events.slice(n - 5));
  assert.equal(last.hasOlder, true);
  const older = await transcriptPage(c, {
    limit: 5,
    before: last.events[0].seq,
  });
  assert.deepEqual(older.events, all.events.slice(n - 10, n - 5));
  const first = await transcriptPage(c, { limit: 5, before: 3 });
  assert.deepEqual(first.events, all.events.slice(0, 3));
  assert.equal(first.hasOlder, false);
});

void test("small read chunks give the same events as one read", async () => {
  const one = await transcriptPage(card("one-read", copy("full-session")), {
    limit: 500,
  });
  transcriptTiming.chunkBytes = 300;
  try {
    const chunked = await transcriptPage(
      card("chunked", copy("full-session")),
      {
        limit: 500,
      },
    );
    assert.deepEqual(chunked.events, one.events);
  } finally {
    transcriptTiming.chunkBytes = 4 * 1024 * 1024;
  }
});

void test("a delta holds appended events and tool events changed by a later result", async () => {
  const file = copy("tool-bash");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").split("\n")[0] + "\n");
  const c = card("delta", file);
  const page = await transcriptPage(c, { limit: 10 });
  assert.equal(page.events.length, 1);
  assert.equal(
    page.events[0].type === "tool" && page.events[0].result,
    undefined,
  );
  const empty = await transcriptDelta(c, page.generation, page.rev);
  assert.ok(empty !== "reset");
  assert.deepEqual(empty.events, []);
  fs.appendFileSync(
    file,
    fs
      .readFileSync(new URL("tool-bash.jsonl", FIXTURES), "utf8")
      .split("\n")[1] + "\n",
  );
  fs.appendFileSync(
    file,
    line({ type: "user", uuid: "u-new", message: { content: "next" } }),
  );
  fs.appendFileSync(file, '{"type":"user","uuid":"u-partial"');
  const delta = await transcriptDelta(c, page.generation, page.rev);
  assert.ok(delta !== "reset");
  assert.deepEqual(
    delta.events.map((e) => [e.id, e.type]),
    [
      ["toolu_fake_bash", "tool"],
      ["u-new:0", "user"],
    ],
  );
  assert.ok(
    delta.events[0].type === "tool" &&
      delta.events[0].result?.text === "1 passing",
  );
  assert.ok(delta.rev > page.rev);
});

void test("a wrong generation, a shrunk file or a new session resets the generation", async () => {
  const file = copy("user");
  const c = card("reset", file);
  const page = await transcriptPage(c, { limit: 10 });
  assert.equal(await transcriptDelta(c, "other-generation", 0), "reset");
  fs.writeFileSync(
    file,
    line({ type: "user", uuid: "u-x", message: { content: "fresh" } }),
  );
  const shrunk = await transcriptPage(c, { limit: 10 });
  assert.notEqual(shrunk.generation, page.generation);
  assert.deepEqual(
    shrunk.events.map((e) => e.id),
    ["u-x:0"],
  );
  assert.equal(await transcriptDelta(c, page.generation, page.rev), "reset");
  const moved = await transcriptPage(
    card("reset", copy("assistant-text"), "reset-s2"),
    {
      limit: 10,
    },
  );
  assert.notEqual(moved.generation, shrunk.generation);
  assert.equal(moved.sessionId, "reset-s2");
});

void test("a file replaced at the same path by a larger one resets the generation", async () => {
  const file = copy("user");
  const c = card("replaced", file);
  const page = await transcriptPage(c, { limit: 50 });
  const other = path.join(env.root, "replacement.jsonl");
  fs.copyFileSync(new URL("full-session.jsonl", FIXTURES), other);
  assert.ok(fs.statSync(other).size > fs.statSync(file).size);
  fs.renameSync(other, file);
  const next = await transcriptPage(c, { limit: 500 });
  assert.notEqual(next.generation, page.generation);
  const direct = await transcriptPage(
    card("replaced-direct", copy("full-session")),
    { limit: 500 },
  );
  assert.deepEqual(
    next.events.map((e) => e.id),
    direct.events.map((e) => e.id),
  );
});

void test("caches beyond eight without subscribers are evicted oldest first", async () => {
  const c = card("lru", copy("user"));
  const first = await transcriptPage(c, { limit: 1 });
  assert.equal(
    (await transcriptPage(c, { limit: 1 })).generation,
    first.generation,
  );
  for (let i = 0; i < 8; i++)
    await transcriptPage(card(`lru-${i}`), { limit: 1 });
  assert.notEqual(
    (await transcriptPage(c, { limit: 1 })).generation,
    first.generation,
  );
});

void test("only the first refresh can replay history", async () => {
  const file = copy("user");
  const c = card("history", file);
  const page = await transcriptPage(c, { limit: 10 });
  const frames: TranscriptFrame[] = [];
  fs.appendFileSync(
    file,
    line({ type: "user", uuid: "past", message: { content: "past" } }),
  );
  const stop = subscribeTranscript(
    c.id,
    { generation: page.generation, since: page.rev },
    (frame) => frames.push(frame),
  );
  try {
    await until(() => frames.length === 1);
    assert.ok(frames[0].kind === "delta" && frames[0].delta.replay);
    fs.appendFileSync(
      file,
      line({ type: "user", uuid: "new", message: { content: "new" } }),
    );
    await until(() => frames.length === 2);
    assert.ok(frames[1].kind === "delta" && !frames[1].delta.replay);
  } finally {
    stop();
  }
});

void test("a subscriber gets a delta on append, a reset on a new file, and the poller stops on unsubscribe", async () => {
  const file = copy("user");
  const c = card("stream", file);
  const page = await transcriptPage(c, { limit: 10 });
  const frames: TranscriptFrame[] = [];
  const stop = subscribeTranscript(
    c.id,
    { generation: page.generation, since: page.rev },
    (f) => frames.push(f),
  );
  assert.equal(transcriptPollerCount(), 1);
  fs.appendFileSync(
    file,
    line({ type: "user", uuid: "u-live", message: { content: "live" } }),
  );
  await until(() => frames.length === 1);
  const delta = frames[0];
  assert.ok(delta.kind === "delta");
  assert.deepEqual(
    delta.delta.events.map((e) => e.id),
    ["u-live:0"],
  );
  card("stream", copy("assistant-text"), "stream-s2");
  await until(() => frames.length === 2);
  assert.equal(frames[1].kind, "reset");
  fs.appendFileSync(
    cards.get("stream")!.sessions![0].transcriptPath!,
    line({ type: "user", uuid: "u-after", message: { content: "after" } }),
  );
  await until(() => frames.length === 3);
  assert.ok(frames[2].kind === "delta");
  assert.deepEqual(
    frames[2].delta.events.map((e) => e.id),
    ["u-after:0"],
  );
  stop();
  assert.equal(transcriptPollerCount(), 0);
});

void test("a stale cursor gets a reset frame on subscribe", async () => {
  const c = card("stale", copy("user"));
  const frames: TranscriptFrame[] = [];
  const stop = subscribeTranscript(c.id, { generation: "old", since: 3 }, (f) =>
    frames.push(f),
  );
  await until(() => frames.length === 1);
  assert.equal(frames[0].kind, "reset");
  stop();
  assert.equal(transcriptPollerCount(), 0);
});

void test("the cache keeps a bounded window and re-reads older pages from the file by offset", async () => {
  const file = copy("full-session");
  const truth = await transcriptPage(card("win-all", file), { limit: 500 });
  assert.ok(truth.events.length > 12);
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, {
    windowEvents: 5,
    markEvery: 3,
    marksMax: 3,
  });
  try {
    const capped = card("win-cap", file);
    let page = await transcriptPage(capped, { limit: 4 });
    assert.equal(await transcriptDelta(capped, page.generation, 0), "reset");
    const delta = await transcriptDelta(capped, page.generation, page.rev);
    assert.ok(delta !== "reset");
    assert.equal(delta.events.length, 0);
    const pages = [page.events];
    while (page.hasOlder) {
      page = await transcriptPage(capped, {
        before: page.events[0].seq,
        limit: 4,
      });
      pages.unshift(page.events);
    }
    assert.deepEqual(pages.flat(), truth.events);
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("the poller sends an end frame and stops when the session ends or the card is deleted", async () => {
  for (const ending of ["session", "card"] as const) {
    const c = card(`end-${ending}`, copy("user"));
    const page = await transcriptPage(c, { limit: 50 });
    const frames: TranscriptFrame[] = [];
    subscribeTranscript(
      c.id,
      { generation: page.generation, since: page.rev },
      (f) => frames.push(f),
    );
    assert.equal(transcriptPollerCount(), 1);
    if (ending === "session") c.sessionLost = true;
    else cards.delete(c.id);
    await until(() => frames.some((f) => f.kind === "end"));
    assert.equal(transcriptPollerCount(), 0);
  }
});

void test("the poller keeps following a stream session that has no tmux name, and ends when it is lost", async () => {
  const c = card("stream-live", copy("user"));
  delete c.tmuxSession;
  c.sessions![0].runtime = "stream";
  const page = await transcriptPage(c, { limit: 50 });
  const frames: TranscriptFrame[] = [];
  const stop = subscribeTranscript(
    c.id,
    { generation: page.generation, since: page.rev },
    (f) => frames.push(f),
  );
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(transcriptPollerCount(), 1);
  assert.equal(
    frames.some((f) => f.kind === "end"),
    false,
  );
  c.sessionLost = true;
  await until(() => frames.some((f) => f.kind === "end"));
  assert.equal(transcriptPollerCount(), 0);
  stop();
});

const STEPS = fs
  .readFileSync(new URL("subagent-steps.jsonl", FIXTURES), "utf8")
  .split("\n")
  .filter((l) => l !== "")
  .map((l) => l + "\n");

const agentCall = (id: string): string =>
  line({
    type: "assistant",
    uuid: `a-${id}`,
    timestamp: "2026-12-09T09:00:00.000Z",
    message: {
      content: [
        {
          type: "tool_use",
          id,
          name: "Agent",
          input: { description: "Find the loader", prompt: "Look" },
        },
      ],
    },
  });

function withAgents(name: string, main: string) {
  const file = path.join(env.root, `${name}.jsonl`);
  const dir = path.join(env.root, name, "subagents");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, main);
  return {
    file,
    meta: (agentId: string, meta: object) =>
      fs.writeFileSync(
        path.join(dir, `agent-${agentId}.meta.json`),
        JSON.stringify(meta),
      ),
    steps: (agentId: string, lines: string[]) =>
      fs.appendFileSync(
        path.join(dir, `agent-${agentId}.jsonl`),
        lines.join(""),
      ),
  };
}

function toolIn(events: ChatEvent[], id: string) {
  const event = events.find((e) => e.id === id);
  assert.ok(event?.type === "tool" && event.detail.kind === "task");
  return event as typeof event & { detail: { kind: "task" } };
}

void test("a running subagent's steps arrive in deltas with the parent set, and its finished meta ends the run", async () => {
  const t = withAgents("sub-live", agentCall("toolu_live"));
  t.meta("live01", { agentType: "Explore", toolUseId: "toolu_live" });
  t.steps("live01", STEPS.slice(0, 3));
  const c = card("sub-live", t.file);
  const page = await transcriptPage(c, { limit: 10 });
  const parent = toolIn(page.events, "toolu_live");
  assert.deepEqual(parent.detail.agent, { id: "live01", state: "running" });
  assert.deepEqual(
    page.events.map((e) => [e.id, e.type, e.parent, e.seq]),
    [
      ["toolu_live", "tool", undefined, parent.seq],
      [
        "live01:00000000-0000-4000-8000-000000000502:0",
        "thinking",
        "toolu_live",
        parent.seq,
      ],
      ["live01:toolu_fake_sub_grep", "tool", "toolu_live", parent.seq],
    ],
  );
  assert.equal(page.hasOlder, false);

  t.steps("live01", STEPS.slice(3));
  const steps = await transcriptDelta(c, page.generation, page.rev);
  assert.ok(steps !== "reset");
  assert.deepEqual(
    steps.events.map((e) => [e.id, e.parent]),
    [
      ["live01:toolu_fake_sub_grep", "toolu_live"],
      ["live01:00000000-0000-4000-8000-000000000505:0", "toolu_live"],
    ],
  );
  const grep = steps.events[0];
  assert.ok(grep.type === "tool" && grep.result?.text.includes("loadConfig"));

  t.meta("live01", { toolUseId: "toolu_live", finished: true });
  const done = await transcriptDelta(c, steps.generation, steps.rev);
  assert.ok(done !== "reset");
  assert.deepEqual(
    done.events.map((e) => e.id),
    ["toolu_live"],
  );
  assert.deepEqual(toolIn(done.events, "toolu_live").detail.agent, {
    id: "live01",
    state: "done",
    endedAt: "2026-12-09T09:01:05.000Z",
  });
  const quiet = await transcriptDelta(c, done.generation, done.rev);
  assert.ok(quiet !== "reset");
  assert.deepEqual(quiet.events, []);
});

void test("a background agent runs after its launch result, then ends with its meta, and an error result fails it", async () => {
  const result = (isError: boolean) =>
    line({
      type: "user",
      uuid: "u-launch",
      timestamp: "2026-12-09T09:00:01.000Z",
      toolUseResult: { status: "async_launched", agentId: "bg01" },
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_bg",
            content: "Launched",
            is_error: isError,
          },
        ],
      },
    });
  const t = withAgents("sub-bg", agentCall("toolu_bg") + result(false));
  t.meta("bg01", { toolUseId: "toolu_bg" });
  t.steps("bg01", STEPS.slice(0, 2));
  const c = card("sub-bg", t.file);
  const page = await transcriptPage(c, { limit: 10 });
  assert.deepEqual(toolIn(page.events, "toolu_bg").detail.agent, {
    id: "bg01",
    state: "running",
  });
  t.meta("bg01", { toolUseId: "toolu_bg", finished: true });
  const done = await transcriptDelta(c, page.generation, page.rev);
  assert.ok(done !== "reset");
  assert.deepEqual(toolIn(done.events, "toolu_bg").detail.agent, {
    id: "bg01",
    state: "done",
    endedAt: "2026-12-09T09:01:02.000Z",
  });

  const f = withAgents("sub-fail", agentCall("toolu_bg") + result(true));
  f.meta("bg01", { toolUseId: "toolu_bg" });
  const failed = await transcriptPage(card("sub-fail", f.file), { limit: 10 });
  assert.deepEqual(toolIn(failed.events, "toolu_bg").detail.agent, {
    id: "bg01",
    state: "failed",
    endedAt: "2026-12-09T09:00:01.000Z",
  });
});

void test("subagent steps count toward the window and leave it with their parent call", async () => {
  const userLine = (uuid: string) =>
    line({ type: "user", uuid, message: { content: uuid } });
  const t = withAgents("sub-window", userLine("u-1") + agentCall("toolu_win"));
  t.meta("win01", { toolUseId: "toolu_win" });
  t.steps("win01", STEPS);
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, { windowEvents: 4 });
  try {
    const c = card("sub-window", t.file);
    const page = await transcriptPage(c, { limit: 10 });
    assert.deepEqual(
      page.events.map((e) => e.parent ?? e.id),
      ["u-1:0", "toolu_win", "toolu_win", "toolu_win", "toolu_win"],
    );
    assert.equal(await transcriptDelta(c, page.generation, 0), "reset");
    const cached = await transcriptPage(c, { limit: 1 });
    assert.deepEqual(cached.events, page.events.slice(1));
    assert.equal(cached.hasOlder, true);

    fs.appendFileSync(t.file, userLine("u-2"));
    const next = await transcriptPage(c, { limit: 10 });
    assert.deepEqual(
      next.events.map((e) => [e.id, e.parent]),
      [
        ["u-1:0", undefined],
        ["toolu_win", undefined],
        ["u-2:0", undefined],
      ],
    );
    const delta = await transcriptDelta(c, page.generation, page.rev);
    assert.ok(delta !== "reset");
    assert.deepEqual(
      delta.events.map((e) => e.id),
      ["u-2:0"],
    );
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("an agent meta file with a bad agent id is ignored", async () => {
  const t = withAgents("sub-bad", agentCall("toolu_bad"));
  t.meta("bad.name", { toolUseId: "toolu_bad" });
  t.steps("bad.name", STEPS);
  const page = await transcriptPage(card("sub-bad", t.file), { limit: 10 });
  assert.deepEqual(
    page.events.map((e) => e.id),
    ["toolu_bad"],
  );
  assert.equal(toolIn(page.events, "toolu_bad").detail.agent, undefined);
});

void test("a subagent keeps only its newest steps once it passes the step cap", async () => {
  const t = withAgents("sub-cap", agentCall("toolu_cap"));
  t.meta("cap01", { toolUseId: "toolu_cap" });
  t.steps("cap01", STEPS);
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, { agentSteps: 2 });
  try {
    const page = await transcriptPage(card("sub-cap", t.file), { limit: 10 });
    assert.deepEqual(
      page.events.map((e) => e.id),
      [
        "toolu_cap",
        "cap01:toolu_fake_sub_grep",
        "cap01:00000000-0000-4000-8000-000000000505:0",
      ],
    );
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("the window never drops the newest top level call with its steps", async () => {
  const t = withAgents("sub-keep", agentCall("toolu_keep"));
  t.meta("keep01", { toolUseId: "toolu_keep" });
  t.steps("keep01", STEPS);
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, { windowEvents: 2 });
  try {
    const page = await transcriptPage(card("sub-keep", t.file), { limit: 10 });
    assert.deepEqual(
      page.events.map((e) => e.parent ?? e.id),
      ["toolu_keep", "toolu_keep", "toolu_keep", "toolu_keep"],
    );
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("a finished agent whose steps file appears late is still read", async () => {
  const t = withAgents("sub-late", agentCall("toolu_late"));
  t.meta("late01", { toolUseId: "toolu_late", finished: true });
  const c = card("sub-late", t.file);
  const first = await transcriptPage(c, { limit: 10 });
  assert.deepEqual(
    first.events.map((e) => e.id),
    ["toolu_late"],
  );
  t.steps("late01", STEPS);
  const next = await transcriptPage(c, { limit: 10 });
  assert.equal(next.events.filter((e) => e.parent === "toolu_late").length, 3);
});

void test("an agent file that shrinks or is replaced is read again from the start", async () => {
  const t = withAgents("sub-swap", agentCall("toolu_swap"));
  t.meta("swap01", { toolUseId: "toolu_swap" });
  t.steps("swap01", STEPS);
  const c = card("sub-swap", t.file);
  const page = await transcriptPage(c, { limit: 10 });
  assert.equal(page.events.length, 4);
  const r = withAgents("sub-swap-ref", agentCall("toolu_swap"));
  r.meta("swap01", { toolUseId: "toolu_swap" });
  r.steps("swap01", STEPS.slice(0, 2));
  const want = await transcriptPage(card("sub-swap-ref", r.file), {
    limit: 10,
  });
  const agentFile = path.join(
    env.root,
    "sub-swap",
    "subagents",
    "agent-swap01.jsonl",
  );
  fs.writeFileSync(`${agentFile}.new`, STEPS.slice(0, 2).join(""));
  fs.renameSync(`${agentFile}.new`, agentFile);
  const swapped = await transcriptPage(c, { limit: 10 });
  assert.deepEqual(
    swapped.events.map((e) => [e.id, e.type]),
    want.events.map((e) => [e.id, e.type]),
  );
  assert.equal(await transcriptDelta(c, page.generation, page.rev), "reset");
});

void test("one load reads at most one chunk of an agent file", async () => {
  const t = withAgents("sub-budget", agentCall("toolu_budget"));
  t.meta("budget01", { toolUseId: "toolu_budget", finished: true });
  t.steps("budget01", STEPS);
  const c = card("sub-budget", t.file);
  transcriptTiming.chunkBytes = 1;
  try {
    const steps = async () =>
      (await transcriptPage(c, { limit: 10 })).events.filter(
        (e) => e.parent === "toolu_budget",
      ).length;
    const counts = [await steps()];
    for (let i = 0; i < STEPS.length; i++) counts.push(await steps());
    assert.ok(counts[0] < 3, `first load read ${String(counts[0])} steps`);
    assert.equal(counts.at(-1), 3);
  } finally {
    transcriptTiming.chunkBytes = 4 * 1024 * 1024;
  }
});

void test("steps that pass the cap within one load reach a subscriber as a delta, not a reset", async () => {
  const t = withAgents("sub-cap-delta", agentCall("toolu_capd"));
  t.meta("capd01", { toolUseId: "toolu_capd" });
  t.steps("capd01", []);
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, { agentSteps: 1 });
  try {
    const c = card("sub-cap-delta", t.file);
    const page = await transcriptPage(c, { limit: 10 });
    t.steps("capd01", STEPS);
    const delta = await transcriptDelta(c, page.generation, page.rev);
    assert.ok(delta !== "reset");
    assert.deepEqual(
      delta.events.map((e) => e.id),
      ["capd01:00000000-0000-4000-8000-000000000505:0"],
    );
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("usage survives empty turns and a fresh cache, and metadata alone sends a delta", async () => {
  const file = path.join(env.root, "usage.jsonl");
  const assistant = (input_tokens: number) =>
    line({
      type: "assistant",
      message: { model: "x", usage: { input_tokens }, content: [] },
    });
  const timestamp = "2026-12-18T10:00:00.000Z";
  fs.writeFileSync(
    file,
    line({ type: "user", timestamp }) + assistant(3) + assistant(7),
  );
  const owner = (id: string) => {
    const c = card(id, file);
    c.sessions![0].contextMax = 1000000;
    return c;
  };
  const c = owner("usage");
  const first = await transcriptPage(c, { limit: 10 });
  assert.equal(first.usage?.contextUsed, 7);
  assert.equal(first.usage?.startedAt, timestamp);
  assert.equal(first.usage?.contextMax, 1000000);
  fs.appendFileSync(
    file,
    line({ type: "assistant", message: { content: [] } }),
  );
  assert.deepEqual(
    (await transcriptPage(owner("restart"), { limit: 10 })).usage,
    first.usage,
  );
  fs.appendFileSync(
    file,
    line({ type: "permission-mode", permissionMode: "plan" }),
  );
  const change = await transcriptDelta(c, first.generation, first.rev);
  assert.ok(change !== "reset");
  assert.deepEqual(change.usage, { ...first.usage, permissionMode: "plan" });
});

void test("a failed read leaves the last usage snapshot intact", async () => {
  const file = path.join(env.root, "interrupted.jsonl");
  fs.writeFileSync(
    file,
    line({
      type: "assistant",
      message: { model: "x", usage: { input_tokens: 20 }, content: [] },
    }),
  );
  setTranscriptOwner("unreadable", () => ({
    provider: "claude",
    live: true,
    locate: () =>
      Promise.resolve({ path: file, cwd: env.root, sessionId: "same" }),
  }));
  const page = await ownedTranscriptPage("unreadable:same", { limit: 10 });
  assert.equal(page.usage?.contextUsed, 20);
  fs.unlinkSync(file);
  const afterRead = await ownedTranscriptPage("unreadable:same", { limit: 10 });
  assert.deepEqual(afterRead.usage, page.usage);
});

const said = (uuid: string, text: string): string =>
  line({ type: "user", uuid, message: { role: "user", content: text } });

const clearedHead = (id: string, from: string): string =>
  line({
    type: "derived-from",
    v: 1,
    sessionId: id,
    sessions: [{ type: "claude_code_session", id: from, via: "clear" }],
  }) +
  line({
    type: "user",
    uuid: `${id}-cmd`,
    message: {
      role: "user",
      content:
        "<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>",
    },
  });

function clearChain(folder: string, ids: string[], said_ = 2): string[] {
  const dir = path.join(env.root, "projects", folder);
  fs.mkdirSync(dir, { recursive: true });
  return ids.map((id, i) => {
    const file = path.join(dir, `${id}.jsonl`);
    let text = i === 0 ? "" : clearedHead(id, ids[i - 1]);
    for (let k = 0; k < said_; k++)
      text += said(`${id}-u${k}`, `${id} message ${k}`);
    fs.writeFileSync(file, text);
    return file;
  });
}

const shape = (events: ChatEvent[]) =>
  events.map((e) => ("text" in e ? `${e.type}:${e.text}` : e.type));

void test("a clear keeps earlier messages without counting their tokens in the new context", async () => {
  const [before, current] = clearChain("-usage-clear", ["old", "new"], 1);
  fs.appendFileSync(
    before,
    line({
      type: "assistant",
      message: { model: "x", usage: { input_tokens: 42 }, content: [] },
    }),
  );
  const page = await transcriptPage(card("usage-clear", current), {
    limit: 50,
  });
  assert.ok(shape(page.events).includes("user:old message 0"));
  assert.equal(page.usage?.contextUsed, null);
});

void test("a cleared conversation shows the earlier files first, each followed by a context cleared row", async () => {
  const files = clearChain("-chain3", ["s-a", "s-b", "s-c"], 1);
  const page = await transcriptPage(card("chain3", files[2]), { limit: 50 });
  assert.deepEqual(shape(page.events), [
    "user:s-a message 0",
    "context_cleared",
    "user:/clear",
    "user:s-b message 0",
    "context_cleared",
    "user:/clear",
    "user:s-c message 0",
  ]);
  assert.deepEqual(
    page.events.map((e) => e.seq),
    page.events.map((_, i) => i),
  );
  assert.equal(new Set(page.events.map((e) => e.id)).size, page.events.length);
  assert.equal(page.hasOlder, false);
});

void test("older pages reach back through the earlier files with no hole when the window is small", async () => {
  const files = clearChain("-chainpage", ["p-a", "p-b", "p-c"], 6);
  const truth = await transcriptPage(card("chainpage-all", files[2]), {
    limit: 500,
  });
  const saved = { ...transcriptLimits };
  Object.assign(transcriptLimits, {
    windowEvents: 3,
    markEvery: 2,
    marksMax: 4,
  });
  try {
    const c = card("chainpage", files[2]);
    let page = await transcriptPage(c, { limit: 4 });
    const pages = [page.events];
    while (page.hasOlder) {
      page = await transcriptPage(c, { before: page.events[0].seq, limit: 4 });
      pages.unshift(page.events);
    }
    assert.deepEqual(pages.flat(), truth.events);
    assert.equal(
      truth.events.filter((e) => e.type === "context_cleared").length,
      2,
    );
  } finally {
    Object.assign(transcriptLimits, saved);
  }
});

void test("a clear moves a subscriber to a new generation whose page holds the earlier events again", async () => {
  const files = clearChain("-chainsub", ["g-a", "g-b"], 1);
  const c = card("chainsub", files[0]);
  c.sessions![0].runtime = "stream";
  const page = await transcriptPage(c, { limit: 50 });
  assert.deepEqual(shape(page.events), ["user:g-a message 0"]);
  const frames: TranscriptFrame[] = [];
  const stop = subscribeTranscript(
    c.id,
    { generation: page.generation, since: page.rev },
    (f) => frames.push(f),
  );
  c.sessions![0].transcriptPath = files[1];
  await until(() => frames.some((f) => f.kind === "reset"));
  stop();
  const after = await transcriptPage(c, { limit: 50 });
  assert.notEqual(after.generation, page.generation);
  assert.deepEqual(shape(after.events), [
    "user:g-a message 0",
    "context_cleared",
    "user:/clear",
    "user:g-b message 0",
  ]);
});

void test("the chain stops after five earlier files and at a file that names itself", async () => {
  const ids = ["c-1", "c-2", "c-3", "c-4", "c-5", "c-6", "c-7"];
  const files = clearChain("-chaincap", ids, 1);
  const page = await transcriptPage(card("chaincap", files[6]), { limit: 50 });
  const said_ = page.events.filter(
    (e) => e.type === "user" && e.text !== "/clear",
  );
  assert.deepEqual(
    shape(said_),
    ids.slice(1).map((id) => `user:${id} message 0`),
  );

  const dir = path.join(env.root, "projects", "-chainself");
  fs.mkdirSync(dir, { recursive: true });
  const self = path.join(dir, "self-1.jsonl");
  fs.writeFileSync(self, clearedHead("self-1", "self-1") + said("x", "only"));
  const own = await transcriptPage(card("chainself", self), { limit: 50 });
  assert.deepEqual(shape(own.events), [
    "context_cleared",
    "user:/clear",
    "user:only",
  ]);
});

void test("an earlier file that links out of a rooted owner's folder is not read", async () => {
  const root = path.join(env.root, "rooted");
  const dir = path.join(root, "projects", "-w");
  fs.mkdirSync(dir, { recursive: true });
  const outside = path.join(env.root, "outside-old.jsonl");
  fs.writeFileSync(outside, said("secret", "SECRET TEXT"));
  fs.symlinkSync(outside, path.join(dir, "r-old.jsonl"));
  const current = path.join(dir, "r-new.jsonl");
  fs.writeFileSync(current, clearedHead("r-new", "r-old") + said("n", "new"));
  setTranscriptOwner("rooted", () => ({
    provider: "claude",
    live: true,
    locate: () =>
      Promise.resolve({ path: current, sessionId: "r-new", cwd: "/w", root }),
  }));
  const page = await ownedTranscriptPage("rooted:x", { limit: 50 });
  assert.deepEqual(shape(page.events), [
    "context_cleared",
    "user:/clear",
    "user:new",
  ]);
});

void test("a card reads the file of its Claude session id when the stored hook path names an earlier one", async () => {
  const files = clearChain("-chaincard", ["k-a", "k-b"], 1);
  const c = card("chaincard", files[0], undefined, "k-b");
  const page = await transcriptPage(c, { limit: 50 });
  assert.deepEqual(shape(page.events), [
    "user:k-a message 0",
    "context_cleared",
    "user:/clear",
    "user:k-b message 0",
  ]);
});

void test("a card keeps its stored hook path while no file has its Claude session id", async () => {
  const files = clearChain("-chainlag", ["l-a"], 1);
  fs.writeFileSync(
    path.join(env.root, "projects", "-chainlag", "z-newer.jsonl"),
    said("z", "other"),
  );
  const c = card("chainlag", files[0], undefined, "l-b");
  const page = await transcriptPage(c, { limit: 50 });
  assert.deepEqual(shape(page.events), ["user:l-a message 0"]);
});

void test("a retracted user line leaves the page under a new generation, other lines stay", async () => {
  const file = path.join(env.root, "retract.jsonl");
  const entry = (uuid: string, text: string) =>
    line({ type: "user", uuid, message: { role: "user", content: text } });
  fs.writeFileSync(file, entry("r1", "keep") + entry("r2", "take back"));
  const c = card("retract", file);
  const before = await transcriptPage(c, { limit: 10 });
  assert.equal(before.events.length, 2);
  retractTranscriptLine("retract", "r2");
  const after = await transcriptPage(c, { limit: 10 });
  assert.notEqual(after.generation, before.generation);
  assert.deepEqual(
    after.events.map((e) => (e.type === "user" ? e.text : e.type)),
    ["keep"],
  );
});

void test("older pages hide a retracted line and its stop marker across a clear", async () => {
  const files = clearChain("-hidden", ["h-a", "h-b"], 2);
  fs.appendFileSync(files[0], said("stop", "[Request interrupted by user]"));
  const c = card("hidden-chain", files[1]);
  const saved = transcriptLimits.windowEvents;
  try {
    transcriptLimits.windowEvents = 2;
    await transcriptPage(c, { limit: 2 });
    retractTranscriptLine(c.id, "h-a-u1");
    const latest = await transcriptPage(c, { limit: 2 });
    const older = await transcriptPage(c, {
      before: latest.events[0].seq,
      limit: 10,
    });
    assert.deepEqual(shape(older.events), [
      "user:h-a message 0",
      "context_cleared",
      "user:/clear",
    ]);
  } finally {
    transcriptLimits.windowEvents = saved;
  }
});

test("a Codex notice precedes the thread across pages and a fresh read", async () => {
  const intro = path.join(env.root, "notice.jsonl");
  const file = path.join(env.root, "thread.jsonl");
  for (const [target, type] of [
    [intro, "notice"],
    [file, "user"],
  ]) {
    fs.writeFileSync(
      target,
      JSON.stringify({
        n: 1,
        at: new Date().toISOString(),
        chat: { op: "new", id: type, type, text: type },
      }) + "\n",
    );
  }
  setTranscriptOwner("intro", () => ({
    provider: "codex",
    live: false,
    locate: () =>
      Promise.resolve({ path: file, intro, sessionId: "thread", cwd: "." }),
  }));
  const last = await ownedTranscriptPage("intro:a", { limit: 1 });
  assert.equal(last.hasOlder, true);
  assert.equal(last.events[0].type, "user");
  const first = await ownedTranscriptPage("intro:a", { before: 1, limit: 1 });
  assert.equal(first.events[0].type, "notice");
  const reload = await ownedTranscriptPage("intro:b", { limit: 10 });
  assert.deepEqual(
    reload.events.map((e) => e.type),
    ["notice", "user"],
  );
});
