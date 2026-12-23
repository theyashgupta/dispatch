import { EventEmitter } from "node:events";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../test-support/fixtures.js";
import type { Card } from "../../shared/types.js";
import type { TranscriptPage } from "../../shared/transcript-events.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { setBoardRepository } = await import("../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../test-support/fake-board-repository.js");
const {
  serveTranscriptStream,
  sessionTranscriptRouter,
  transcriptStreamLimits,
} = await import("./session-transcript.route.js");
const { setTranscriptOwner, transcriptPollerCount, transcriptTiming } =
  await import("../services/orchestration/session-transcript.js");

const { publishActivity } = await import("../shared/session-activity.js");

const FIXTURES = new URL(
  "../test-support/fixtures/transcripts/",
  import.meta.url,
);
const cards = new Map<string, Card>();
setBoardRepository(fakeBoardRepository({ getCard: (id) => cards.get(id) }));
transcriptTiming.pollMs = 5;

const app = express();
app.use("/api", sessionTranscriptRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.closeAllConnections();
  server.close();
  env.cleanup();
});

function card(id: string, fixture: string): { card: Card; file: string } {
  const file = path.join(env.root, `${id}.jsonl`);
  fs.copyFileSync(new URL(`${fixture}.jsonl`, FIXTURES), file);
  const c = {
    id,
    workspacePath: "/work/repo",
    tmuxSession: `dsp-${id}`,
    activeSessionId: `${id}-s`,
    sessions: [
      { id: `${id}-s`, createdAt: "", updatedAt: "", transcriptPath: file },
    ],
  } as unknown as Card;
  cards.set(id, c);
  return { card: c, file };
}

async function get(route: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${route}`, { headers });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

interface Frame {
  id?: string;
  event?: string;
  data?: string;
}

async function stream(route: string, headers: Record<string, string> = {}) {
  const abort = new AbortController();
  const res = await fetch(`${base}${route}`, { headers, signal: abort.signal });
  const frames: Frame[] = [];
  const chats: Frame[] = [];
  const activity: Frame[] = [];
  let buffer = "";
  let ended = false;
  const decoder = new TextDecoder();
  void (async () => {
    try {
      for await (const chunk of res.body!) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame: Frame = {};
          for (const row of buffer.slice(0, end).split("\n")) {
            const at = row.indexOf(": ");
            frame[row.slice(0, at) as keyof Frame] = row.slice(at + 2);
          }
          if (frame.event !== "chat-live")
            (frame.event === "chat"
              ? chats
              : frame.event === "activity"
                ? activity
                : frames
            ).push(frame);
          buffer = buffer.slice(end + 2);
        }
      }
      ended = true;
    } catch {}
  })();
  return {
    res,
    frames,
    chats,
    activity,
    ended: () => ended,
    close: () => abort.abort(),
  };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "condition not met");
}

const line = (entry: object): string => JSON.stringify(entry) + "\n";

void test("GET transcript pages the events of the active session", async () => {
  card("page", "full-session");
  const all = await get("/sessions/page/transcript");
  assert.equal(all.status, 200);
  const page = all.body as unknown as TranscriptPage;
  assert.equal(page.found, true);
  assert.equal(page.format.unknownCount, 0);
  const last = (await get("/sessions/page/transcript?limit=2"))
    .body as unknown as TranscriptPage;
  assert.deepEqual(last.events, page.events.slice(-2));
  assert.equal(last.hasOlder, true);
  const older = (
    await get(`/sessions/page/transcript?limit=2&before=${last.events[0].seq}`)
  ).body as unknown as TranscriptPage;
  assert.deepEqual(older.events, page.events.slice(-4, -2));
});

void test("GET transcript refuses an unknown card and bad query values", async () => {
  card("bad", "user");
  assert.deepEqual(await get("/sessions/nope/transcript"), {
    status: 404,
    body: { error: "unknown-card" },
  });
  for (const [query, error] of [
    ["limit=0", "invalid-limit"],
    ["limit=501", "invalid-limit"],
    ["limit=x", "invalid-limit"],
    ["before=-1", "invalid-before"],
    ["extra=1", "unknown-field"],
  ]) {
    const reply = await get(`/sessions/bad/transcript?${query}`);
    assert.equal(reply.status, 400, query);
    assert.equal(reply.body.error, error, query);
  }
});

void test("an unknown provider fails before the transcript stream sends headers", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  setTranscriptOwner("invalid", () => ({
    provider: "missing",
    live: true,
    locate: () => Promise.resolve({ path: null, sessionId: "s", cwd: "" }),
  }));
  const req = {
    get: () => undefined,
    query: { generation: "initial" },
  } as unknown as Request;
  const flushHeaders = t.mock.fn();
  const res = {
    on() {},
    status() {
      return this;
    },
    set() {},
    flushHeaders,
  } as unknown as Response;
  assert.throws(() => serveTranscriptStream(req, res, "invalid:s"), {
    name: "UnknownProviderError",
  });
  assert.equal(flushHeaders.mock.callCount(), 0);
  assert.equal(transcriptPollerCount(), 0);
});

void test("the stream refuses bad input with JSON before it opens", async () => {
  card("sbad", "user");
  assert.deepEqual(await get("/sessions/nope/transcript/stream?generation=g"), {
    status: 404,
    body: { error: "unknown-card" },
  });
  assert.equal(
    (await get("/sessions/sbad/transcript/stream")).body.error,
    "invalid-generation",
  );
  assert.equal(
    (await get("/sessions/sbad/transcript/stream?generation=g&since=x")).body
      .error,
    "invalid-since",
  );
  const header = await get("/sessions/sbad/transcript/stream?generation=g", {
    "Last-Event-ID": "no-colon",
  });
  assert.equal(header.status, 400);
  assert.equal(header.body.error, "invalid-last-event-id");
  assert.equal(transcriptPollerCount(), 0);
});

void test("the stream sends a delta on append, a reset on a stale generation, and stops polling on close", async () => {
  const { file } = card("live", "user");
  const page = (await get("/sessions/live/transcript"))
    .body as unknown as TranscriptPage;
  const s = await stream(
    `/sessions/live/transcript/stream?generation=${page.generation}&since=${page.rev}`,
  );
  assert.equal(s.res.status, 200);
  assert.match(s.res.headers.get("content-type") ?? "", /^text\/event-stream/);
  fs.appendFileSync(
    file,
    line({ type: "user", uuid: "u-live", message: { content: "live" } }),
  );
  await until(() => s.frames.length === 1);
  const frame = s.frames[0];
  assert.equal(frame.event, "delta");
  const delta = JSON.parse(frame.data!) as {
    rev: number;
    events: { id: string }[];
  };
  assert.equal(frame.id, `${page.generation}:${delta.rev}`);
  assert.deepEqual(
    delta.events.map((e) => e.id),
    ["u-live:0"],
  );
  s.close();
  await until(() => transcriptPollerCount() === 0);

  const stale = await stream(
    "/sessions/live/transcript/stream?generation=old&since=0",
  );
  await until(() => stale.frames.length === 1);
  assert.equal(stale.frames[0].event, "reset");
  assert.deepEqual(JSON.parse(stale.frames[0].data!), {
    generation: page.generation,
    rev: delta.rev,
  });
  assert.equal(stale.frames[0].id, `${page.generation}:${delta.rev}`);
  stale.close();
  await until(() => transcriptPollerCount() === 0);
});

void test("Last-Event-ID takes precedence over the query cursor", async () => {
  const { file } = card("resume", "user");
  const page = (await get("/sessions/resume/transcript"))
    .body as unknown as TranscriptPage;
  fs.appendFileSync(
    file,
    line({ type: "user", uuid: "u-missed", message: { content: "missed" } }),
  );
  const s = await stream(
    "/sessions/resume/transcript/stream?generation=old&since=0",
    {
      "Last-Event-ID": `${page.generation}:${page.rev}`,
    },
  );
  await until(() => s.frames.length === 1);
  assert.equal(s.frames[0].event, "delta");
  assert.deepEqual(
    (JSON.parse(s.frames[0].data!) as { events: { id: string }[] }).events.map(
      (e) => e.id,
    ),
    ["u-missed:0"],
  );
  s.close();
  await until(() => transcriptPollerCount() === 0);
});

void test("the stream sends an end frame and closes when the session ends", async () => {
  const { card: c } = card("ending", "user");
  const page = (await get("/sessions/ending/transcript")).body;
  const s = await stream(
    `/sessions/ending/transcript/stream?generation=${String(page.generation)}&since=${String(page.rev)}`,
  );
  await until(() => transcriptPollerCount() === 1);
  c.sessionLost = true;
  await until(() => s.ended());
  assert.equal(s.frames.at(-1)?.event, "end");
  assert.equal(transcriptPollerCount(), 0);
});

void test("a client that stops reading is dropped instead of buffered", async () => {
  const { file } = card("slow", "user");
  const page = (await get("/sessions/slow/transcript")).body;
  const res = await fetch(
    `${base}/sessions/slow/transcript/stream?generation=${String(page.generation)}&since=${String(page.rev)}`,
  );
  assert.equal(res.status, 200);
  const saved = transcriptStreamLimits.bufferBytes;
  transcriptStreamLimits.bufferBytes = 64 * 1024;
  try {
    await until(() => transcriptPollerCount() === 1);
    const text = "x".repeat(60 * 1024);
    let lines = "";
    for (let i = 0; i < 160; i++) {
      lines +=
        JSON.stringify({
          type: "user",
          uuid: `u-big-${i}`,
          message: { content: text },
        }) + "\n";
    }
    fs.appendFileSync(file, lines);
    for (let i = 0; i < 100 && transcriptPollerCount() > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      fs.appendFileSync(
        file,
        JSON.stringify({
          type: "user",
          uuid: `u-more-${i}`,
          message: { content: "more" },
        }) + "\n",
      );
    }
    assert.equal(transcriptPollerCount(), 0);
  } finally {
    transcriptStreamLimits.bufferBytes = saved;
    await res.body?.cancel().catch(() => {});
  }
});

void test("a reading client gets a delta larger than the buffer cap", async () => {
  const { file } = card("bigdelta", "user");
  const page = (await get("/sessions/bigdelta/transcript")).body;
  const s = await stream(
    `/sessions/bigdelta/transcript/stream?generation=${String(page.generation)}&since=${String(page.rev)}`,
  );
  const saved = transcriptStreamLimits.bufferBytes;
  transcriptStreamLimits.bufferBytes = 64 * 1024;
  try {
    await until(() => transcriptPollerCount() === 1);
    const text = "y".repeat(60 * 1024);
    let lines = "";
    for (let i = 0; i < 40; i++) {
      lines +=
        JSON.stringify({
          type: "user",
          uuid: `u-big-${i}`,
          message: { content: text },
        }) + "\n";
    }
    fs.appendFileSync(file, lines);
    await until(() => s.frames.some((f) => f.event === "delta"));
    fs.appendFileSync(
      file,
      JSON.stringify({
        type: "user",
        uuid: "u-after",
        message: { content: "after" },
      }) + "\n",
    );
    await until(() => s.frames.filter((f) => f.event === "delta").length === 2);
    assert.equal(transcriptPollerCount(), 1);
  } finally {
    transcriptStreamLimits.bufferBytes = saved;
    s.close();
    await until(() => transcriptPollerCount() === 0);
  }
});

void test("a new stream with no live activity starts with an empty activity frame", async () => {
  card("quiet", "user");
  const page = (await get("/sessions/quiet/transcript")).body;
  const s = await stream(
    `/sessions/quiet/transcript/stream?generation=${String(page.generation)}&since=${String(page.rev)}`,
  );
  try {
    await until(() => s.activity.length === 1);
    assert.equal(s.chats.length, 0);
    assert.deepEqual(
      (JSON.parse(s.activity[0].data!) as { items: unknown[] }).items,
      [],
    );
  } finally {
    s.close();
    await until(() => transcriptPollerCount() === 0);
  }
});

void test("a client that stops reading is dropped by activity writes too", async () => {
  card("slowact", "user");
  const page = (await get("/sessions/slowact/transcript")).body;
  const res = await fetch(
    `${base}/sessions/slowact/transcript/stream?generation=${String(page.generation)}&since=${String(page.rev)}`,
  );
  assert.equal(res.status, 200);
  const saved = transcriptStreamLimits.bufferBytes;
  transcriptStreamLimits.bufferBytes = 64 * 1024;
  try {
    await until(() => transcriptPollerCount() === 1);
    for (let i = 0; i < 400 && transcriptPollerCount() > 0; i++) {
      publishActivity("slowact", {
        items: [{ kind: "status", label: `${i}${"z".repeat(60 * 1024)}` }],
        at: "t",
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(transcriptPollerCount(), 0);
  } finally {
    transcriptStreamLimits.bufferBytes = saved;
    publishActivity("slowact", null);
    await res.body?.cancel().catch(() => {});
  }
});

void test("chat snapshots replay on connect and reconnect without moving the transcript cursor", async () => {
  const { serveTranscriptStream } =
    await import("./session-transcript.route.js");
  const { setTranscriptOwner } =
    await import("../services/orchestration/session-transcript.js");
  const { streamAnswer } = await import("../shared/session-activity.js");
  const key = "example:chat";
  setTranscriptOwner("example", () => ({
    provider: "claude",
    live: true,
    locate: () =>
      Promise.resolve({ path: null, sessionId: key, cwd: env.root }),
  }));
  const chat = streamAnswer(key);
  chat.start("first");
  chat.append("partial");
  chat.stop();
  for (const header of [undefined, "gen:2"]) {
    const frames: string[] = [];
    const req = {
      get: () => header,
      query: { generation: "gen" },
    } as unknown as Request;
    const res = Object.assign(new EventEmitter(), {
      status: () => ({ set: () => {} }),
      flushHeaders: () => {},
      writableLength: 0,
      write: (frame: string) => frames.push(frame),
    });
    try {
      serveTranscriptStream(req, res as unknown as Response, key);
      const frame = frames.find((line) => line.startsWith("event: chat\n"));
      assert.ok(frame);
      assert.ok(frames.includes('event: chat-live\ndata: "first:0"\n\n'));
      assert.match(frame, /"text":"partial"/);
      assert.match(frame, /"type":"assistant"/);
      assert.match(frame, /"partial":true/);
      assert.doesNotMatch(frame, /^id:/m);
      if (header) {
        chat.clear();
        assert.match(frames.at(-1)!, /"ended":true/);
      }
    } finally {
      res.emit("close");
    }
  }
});
