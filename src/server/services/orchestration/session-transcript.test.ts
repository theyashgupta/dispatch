import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import type { Card } from "../../../shared/types.js";
import type { TranscriptFrame } from "./session-transcript.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../../test-support/fake-board-repository.js");
const {
  subscribeTranscript,
  transcriptDelta,
  transcriptPage,
  transcriptLimits,
  transcriptPollerCount,
  transcriptTiming,
} = await import("./session-transcript.js");

after(() => env.cleanup());

const FIXTURES = new URL(
  "../../test-support/fixtures/transcripts/",
  import.meta.url,
);
const cards = new Map<string, Card>();
setBoardRepository(fakeBoardRepository({ getCard: (id) => cards.get(id) }));
transcriptTiming.pollMs = 5;

/** Copy a fixture into the temp tree and return its path. */
function copy(name: string, as = `${name}-${cards.size}.jsonl`): string {
  const file = path.join(env.root, as);
  fs.copyFileSync(new URL(`${name}.jsonl`, FIXTURES), file);
  return file;
}

/** Register a card whose active session reads `transcriptPath`. */
function card(
  id: string,
  transcriptPath?: string,
  sessionId = `${id}-s1`,
): Card {
  const c = {
    id,
    workspacePath: "/work/repo",
    tmuxSession: `dsp-${id}`,
    activeSessionId: transcriptPath === undefined ? undefined : sessionId,
    sessions:
      transcriptPath === undefined
        ? []
        : [{ id: sessionId, createdAt: "", updatedAt: "", transcriptPath }],
  } as unknown as Card;
  cards.set(id, c);
  return c;
}

const line = (entry: object): string => JSON.stringify(entry) + "\n";

/** Wait until `check` returns true, failing after two seconds. */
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
