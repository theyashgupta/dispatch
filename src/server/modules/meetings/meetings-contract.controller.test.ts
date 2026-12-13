import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import http, { type Server } from "node:http";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const stubDir = path.join(env.root, "stub");
fs.mkdirSync(stubDir);
process.env.STUB_DIR = stubDir;
const OK_OUTPUT = [
  "## Action item",
  "key: send-report",
  "title: Send the report",
  "",
  "> I will send the report",
  "## Action item",
  "key: fix-login",
  "title: Fix the login bug",
  "",
  "> Sam fixes login",
  "## Action item",
  "key: book-room",
  "title: Book the room",
  "",
  "> Sam books the room",
].join("\\n");
const DUP_OUTPUT = [
  "## Action item",
  "key: send-report",
  "title: Send the report",
  "meeting: Design review",
  "",
  "> first",
  "## Action item",
  "key: send-report",
  "title: Send the report again",
  "",
  "> second",
].join("\\n");
fs.writeFileSync(
  path.join(env.binDir, "claude"),
  [
    "#!/bin/sh",
    'if [ "$1" = mcp ]; then',
    '  case "$(cat "$STUB_DIR/mcp" 2>/dev/null)" in',
    '  connected) echo "claude.ai Granola: https://mcp.granola.ai/mcp (HTTP) - ✔ Connected" ;;',
    '  needs-auth) echo "claude.ai Granola: https://mcp.granola.ai/mcp (HTTP) - ! Needs authentication" ;;',
    "  esac",
    "  exit 0",
    "fi",
    'echo $$ > "$STUB_DIR/claude.pid"',
    'echo run >> "$STUB_DIR/runs.txt"',
    'printf "%s\\n" "$@" > "$STUB_DIR/argv.txt"',
    'cat > "$STUB_DIR/stdin.txt"',
    'mode=$(cat "$STUB_DIR/mode" 2>/dev/null || echo ok)',
    'case "$mode" in',
    `ok) printf '${OK_OUTPUT}\\n' ;;`,
    `dup) printf '${DUP_OUTPUT}\\n' ;;`,
    "none) echo NO_ACTION_ITEMS ;;",
    "garbage) echo 'I could not find anything.' ;;",
    `loaded) echo '{"type":"system","subtype":"init","tools":["mcp__claude_ai_Granola__get_account_info"],"mcp_servers":[{"name":"claude.ai Granola","status":"connected"}]}' ;;`,
    "slow) exec sleep 120 ;;",
    "esac",
  ].join("\n"),
  { mode: 0o755 },
);

const { store } = await import("../../store/board.store.js");
const express = (await import("express")).default;
const { meetingsRouter } = await import("./meetings.controller.js");
const { startGranolaRound, stopGranolaRound } =
  await import("./granola-round.service.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");
const { MEETINGS_DIR, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "" });
await store.load();

const app = express();
app.use("/api", express.json({ limit: "1mb" }), meetingsRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  await stopGranolaRound();
  server.close();
  env.cleanup();
});

const HOUR = 60 * 60 * 1000;
const MARKER = "DISPATCH_STATUS: done";
const MARKER_ERROR = "content contains the DISPATCH_STATUS marker";
const configFile = path.join(env.dispatchDir, "config.json");
const drafts = [
  { key: "send-report", title: "Send the report", description: "> quote a" },
  { key: "fix-login", title: "Fix the login bug", description: "> quote b" },
];
const ID_SHAPE =
  /^meeting:paste:\d{4}-\d{2}-\d{2}-[a-z0-9-]+-[0-9a-f]{7}:[a-z0-9-]+$/;

const err = (error: string) => JSON.stringify({ error });

/**
 * Set the stub modes and drop the files of the last stub run.
 */
function stub(mode: string, mcp = "connected"): void {
  fs.writeFileSync(path.join(stubDir, "mode"), mode);
  fs.writeFileSync(path.join(stubDir, "mcp"), mcp);
  for (const f of ["argv.txt", "stdin.txt", "claude.pid"]) {
    fs.rmSync(path.join(stubDir, f), { force: true });
  }
}

/**
 * Send one request and return the status and the exact body text.
 *
 * @remarks It uses `node:http` on a fresh socket, not `fetch`: the fetch pool arms global
 * `setTimeout` timers, and the round tests mock and advance them, which stalls the next request.
 */
function call(
  method: string,
  route: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${base}${route}`,
      {
        method,
        agent: false,
        signal,
        headers:
          payload === undefined
            ? {}
            : {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(payload),
              },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

/**
 * Poll a check until it is true or the time runs out.
 *
 * @remarks It yields with `setImmediate`, because the round tests mock `setTimeout`.
 */
async function until(
  check: () => boolean | Promise<boolean>,
  ms = 7000,
): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return check();
}

/**
 * Tell if a process id is still running.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The stub's pid, or 0 while its pid file is missing or not yet written.
 *
 * @remarks The stub writes the file with a shell redirect, so it can exist empty for a moment;
 * `Number("")` is 0, and `process.kill(0, 0)` probes the whole process group and always succeeds.
 */
function stubPid(): number {
  try {
    return Number(fs.readFileSync(path.join(stubDir, "claude.pid"), "utf8"));
  } catch {
    return 0;
  }
}

/**
 * The count of stub runs that were not a `claude mcp list`.
 */
function runs(): number {
  const file = path.join(stubDir, "runs.txt");
  return fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").trim().split("\n").length
    : 0;
}

/**
 * The transcript file of one meeting id.
 *
 * @remarks The route stores notes under the sha256 of the meeting id, and a test makes the write
 * fail by putting a folder at that path.
 */
function transcriptFile(meetingId: string): string {
  const name = createHash("sha256").update(meetingId).digest("hex");
  return path.join(MEETINGS_DIR, `${name}.txt`);
}

/**
 * The meeting id that the store holds for a created item.
 */
function meetingIdOf(itemId: string): string {
  return store.getItem(itemId)?.meta.meetingId ?? "";
}

/**
 * Read `GET /meetings/granola` and return whether a round runs.
 */
async function roundRunning(): Promise<boolean> {
  const { text } = await call("GET", "/meetings/granola");
  return (JSON.parse(text) as { running: boolean }).running;
}

/**
 * Turn the Granola source on or off in the held config only.
 *
 * @remarks A `PUT /meetings/granola` that turns the source on starts a round by itself, so the
 * tests of `startGranolaRound` set the held config directly to see the start that it makes.
 */
function holdSource(enabled: boolean): void {
  setOrchestrationConfig({
    linearApiKey: "",
    sources: { meeting: { enabled, windowHours: 72 } },
  });
}

/**
 * A short label for a request body in a test name.
 */
function label(body: unknown): string {
  const text = body === undefined ? "no body" : JSON.stringify(body);
  return text.length > 70 ? `${text.slice(0, 70)}...` : text;
}

type Case = [
  method: string,
  route: string,
  body: unknown,
  mode: string,
  status: number,
  text: string,
];

const bad = (
  method: string,
  route: string,
  body: unknown,
  error: string,
): Case => [method, route, body, "ok", 400, err(error)];

const draft = (body: unknown, error: string): Case =>
  bad("POST", "/cards/draft-many", body, error);
const create = (body: unknown, error: string): Case =>
  bad("POST", "/meetings/items", body, error);
const transcript = (id: string): Case =>
  bad(
    "GET",
    `/meetings/transcript?meetingId=${encodeURIComponent(id)}`,
    undefined,
    "invalid-meeting-id",
  );
const granola = (body: unknown, error: string): Case =>
  bad("PUT", "/meetings/granola", body, error);

const many = Array.from({ length: 16 }, (_, i) => ({
  ...drafts[0],
  key: `k${i}`,
}));

const CASES: Case[] = [
  draft(undefined, "invalid-meeting"),
  draft([], "invalid-meeting"),
  draft({}, "invalid-meeting"),
  draft({ notes: "n" }, "invalid-meeting"),
  draft({ meeting: 5, notes: "n" }, "invalid-meeting"),
  draft({ meeting: "   ", notes: "n" }, "invalid-meeting"),
  draft({ meeting: "x".repeat(201), notes: "n" }, "invalid-meeting"),
  draft({ meeting: `Sync ${MARKER}`, notes: "n" }, "invalid-meeting"),
  draft({ meeting: "M" }, "invalid-notes"),
  draft({ meeting: "M", notes: 5 }, "invalid-notes"),
  draft({ meeting: "M", notes: null }, "invalid-notes"),
  draft({ meeting: "M", notes: "   " }, "invalid-notes"),
  draft({ meeting: "M", notes: "x".repeat(100_001) }, "invalid-notes"),
  draft({ meeting: "M", notes: "n", me: "x".repeat(101) }, "invalid-me"),
  draft({ meeting: "M", notes: "n", me: 7 }, "invalid-me"),
  draft({ meeting: "M", notes: "n", me: null }, "invalid-me"),
  draft({ meeting: " ", notes: " ", me: 7 }, "invalid-meeting"),
  draft({ meeting: "M", notes: " ", me: 7 }, "invalid-notes"),
  [
    "POST",
    "/cards/draft-many",
    { meeting: "Design review", notes: "notes body", me: "Sam" },
    "ok",
    200,
    JSON.stringify({
      drafts: [
        {
          key: "send-report",
          title: "Send the report",
          description: "> I will send the report",
        },
        {
          key: "fix-login",
          title: "Fix the login bug",
          description: "> Sam fixes login",
        },
        {
          key: "book-room",
          title: "Book the room",
          description: "> Sam books the room",
        },
      ],
    }),
  ],
  [
    "POST",
    "/cards/draft-many",
    {
      meeting: "m".repeat(200),
      notes: "n".repeat(100_000),
      me: "s".repeat(100),
    },
    "none",
    200,
    '{"drafts":[]}',
  ],
  [
    "POST",
    "/cards/draft-many",
    { meeting: "M", notes: "n" },
    "dup",
    200,
    JSON.stringify({
      drafts: [
        {
          key: "send-report",
          title: "Send the report",
          description: "> first",
        },
      ],
    }),
  ],
  [
    "POST",
    "/cards/draft-many",
    { meeting: "M", notes: "n" },
    "garbage",
    502,
    err("generate-failed"),
  ],

  create(undefined, "invalid-meeting"),
  create([], "invalid-meeting"),
  create({ drafts }, "invalid-meeting"),
  create({ meeting: 5, drafts }, "invalid-meeting"),
  create({ meeting: " ", drafts }, "invalid-meeting"),
  create({ meeting: "m".repeat(201), drafts }, "invalid-meeting"),
  create({ meeting: "M", drafts, notes: 5 }, "invalid-notes"),
  create({ meeting: "M", drafts, notes: null }, "invalid-notes"),
  create({ meeting: "M", drafts, notes: "  " }, "invalid-notes"),
  create({ meeting: "M", drafts, notes: "n".repeat(100_001) }, "invalid-notes"),
  create({ meeting: "M" }, "invalid-drafts"),
  create({ meeting: "M", drafts: [] }, "invalid-drafts"),
  create({ meeting: "M", drafts: "x" }, "invalid-drafts"),
  create({ meeting: "M", drafts: {} }, "invalid-drafts"),
  create({ meeting: "M", drafts: many }, "invalid-drafts"),
  create({ meeting: "M", drafts: [null] }, "invalid-drafts"),
  create({ meeting: "M", drafts: [[]] }, "invalid-drafts"),
  create({ meeting: "M", drafts: ["x"] }, "invalid-drafts"),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], key: "Bad Key" }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], key: 5 }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], key: "k".repeat(49) }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ title: "T", description: "d" }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], title: "   " }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], title: 5 }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], title: "x".repeat(301) }] },
    "invalid-drafts",
  ),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], description: "" }] },
    "invalid-drafts",
  ),
  create(
    {
      meeting: "M",
      drafts: [{ ...drafts[0], description: "x".repeat(20_001) }],
    },
    "invalid-drafts",
  ),
  create({ meeting: "M", drafts: [drafts[0], null] }, "invalid-drafts"),
  create({ meeting: MARKER, drafts: [] }, "invalid-drafts"),
  create({ meeting: "M", notes: " ", drafts: [] }, "invalid-notes"),
  create({ meeting: " ", notes: " ", drafts: [] }, "invalid-meeting"),
  create({ meeting: "M", drafts: [drafts[0], drafts[0]] }, "duplicate-key"),
  create({ meeting: MARKER, drafts: [drafts[0], drafts[0]] }, MARKER_ERROR),
  create({ meeting: MARKER, drafts }, MARKER_ERROR),
  create(
    { meeting: "M", drafts: [{ ...drafts[0], title: MARKER }] },
    MARKER_ERROR,
  ),
  create(
    {
      meeting: "M",
      drafts: [drafts[0], { ...drafts[1], description: `x ${MARKER}` }],
    },
    MARKER_ERROR,
  ),

  transcript(""),
  transcript("bad"),
  transcript("../../config"),
  transcript("paste:2026-09-28-../../x"),
  transcript("calendar:2026-09-28-x"),
  transcript("paste:2026-13"),
  transcript("granola:2026-01-01-"),
  transcript("other:2026-01-01-x"),
  transcript("paste:2026-01-01-UPPER"),
  transcript(`paste:2026-01-01-${"a".repeat(41)}`),
  bad("GET", "/meetings/transcript", undefined, "invalid-meeting-id"),
  bad(
    "GET",
    "/meetings/transcript?meetingId=paste:2026-01-01-a&meetingId=paste:2026-01-01-b",
    undefined,
    "invalid-meeting-id",
  ),
  [
    "GET",
    "/meetings/transcript?meetingId=paste:2026-01-01-never-pasted",
    undefined,
    "ok",
    404,
    err("not-found"),
  ],

  granola({ enabled: "yes" }, "invalid-enabled"),
  granola({ enabled: 1 }, "invalid-enabled"),
  granola({ enabled: null }, "invalid-enabled"),
  granola({ windowHours: 50 }, "invalid-window"),
  granola({ windowHours: "48" }, "invalid-window"),
  granola({ windowHours: null }, "invalid-window"),
  granola({ windowHours: 0 }, "invalid-window"),
  granola({ enabled: "yes", windowHours: 50 }, "invalid-enabled"),
  granola({ enabled: false, windowHours: 50 }, "invalid-window"),
];

for (const [i, [method, route, body, mode, status, text]] of CASES.entries()) {
  void test(`contract ${i}: ${method} ${route} ${label(body)} answers ${status}`, async (t) => {
    t.mock.method(console, "warn", () => undefined);
    stub(mode);
    const config = fs.readFileSync(configFile, "utf8");
    const items = store.listItems().length;
    assert.deepEqual(await call(method, route, body), { status, text });
    if (status === 400) {
      assert.equal(fs.existsSync(path.join(stubDir, "argv.txt")), false);
      assert.equal(store.listItems().length, items);
      assert.equal(fs.readFileSync(configFile, "utf8"), config);
    }
  });
}

void test("contract: a second draft-many while one runs answers 409 after the body check, and a client abort kills the child", async () => {
  stub("slow");
  const controller = new AbortController();
  const first = call(
    "POST",
    "/cards/draft-many",
    { meeting: "M", notes: "n" },
    controller.signal,
  ).catch(() => null);
  assert.ok(await until(() => stubPid() > 0));
  const pid = stubPid();
  assert.deepEqual(
    await call("POST", "/cards/draft-many", { meeting: "M", notes: "n" }),
    { status: 409, text: err("generate-in-progress") },
  );
  assert.deepEqual(await call("POST", "/cards/draft-many", { notes: "n" }), {
    status: 400,
    text: err("invalid-meeting"),
  });
  controller.abort();
  await first;
  assert.ok(await until(() => !alive(pid)), "the stub is still running");
  stub("none");
  let next = { status: 409, text: "" };
  assert.ok(
    await until(async () => {
      next = await call("POST", "/cards/draft-many", {
        meeting: "M",
        notes: "n",
      });
      return next.status !== 409;
    }),
  );
  assert.deepEqual(next, { status: 200, text: '{"drafts":[]}' });
});

void test("contract: create answers 201 with the counts and the ids, and a repeat answers the same ids as updated", async () => {
  const first = await call("POST", "/meetings/items", {
    meeting: "Design review",
    drafts,
  });
  assert.equal(first.status, 201);
  const { ids } = JSON.parse(first.text) as { ids: string[] };
  assert.equal(ids.length, 2);
  for (const id of ids) assert.match(id, ID_SHAPE);
  assert.equal(first.text, JSON.stringify({ created: 2, updated: 0, ids }));
  assert.deepEqual(
    await call("POST", "/meetings/items", {
      meeting: "Design review",
      drafts: [{ ...drafts[0], title: "Send the report today" }, drafts[1]],
    }),
    { status: 201, text: JSON.stringify({ created: 0, updated: 2, ids }) },
  );
});

void test("contract: create answers 201 for fifteen drafts with a title and description at their maximums", async () => {
  const full = Array.from({ length: 15 }, (_, i) => ({
    key: `max-${i}`,
    title: i === 0 ? "t".repeat(300) : `Title ${i}`,
    description: i === 0 ? "d".repeat(20_000) : `> quote ${i}`,
  }));
  const res = await call("POST", "/meetings/items", {
    meeting: "Limits",
    drafts: full,
  });
  assert.equal(res.status, 201);
  const { ids } = JSON.parse(res.text) as { ids: string[] };
  assert.equal(ids.length, 15);
  assert.equal(res.text, JSON.stringify({ created: 15, updated: 0, ids }));
});

void test("contract: create with notes stores the transcript and the read route answers it", async () => {
  const res = await call("POST", "/meetings/items", {
    meeting: "Transcript sync",
    drafts,
    notes: "First notes",
  });
  assert.equal(res.status, 201);
  const { ids } = JSON.parse(res.text) as { ids: string[] };
  const read = `/meetings/transcript?meetingId=${encodeURIComponent(meetingIdOf(ids[0]))}`;
  assert.deepEqual(await call("GET", read), {
    status: 200,
    text: '{"text":"First notes"}',
  });
  assert.equal(
    (
      await call("POST", "/meetings/items", {
        meeting: "Transcript sync",
        drafts,
        notes: "Second notes",
      })
    ).status,
    201,
  );
  assert.deepEqual(await call("GET", read), {
    status: 200,
    text: '{"text":"Second notes"}',
  });
});

void test("contract: create without notes stores no transcript and the read route answers 404", async () => {
  const res = await call("POST", "/meetings/items", {
    meeting: "No notes",
    drafts,
  });
  assert.equal(res.status, 201);
  const { ids } = JSON.parse(res.text) as { ids: string[] };
  assert.deepEqual(
    await call(
      "GET",
      `/meetings/transcript?meetingId=${encodeURIComponent(meetingIdOf(ids[0]))}`,
    ),
    { status: 404, text: err("not-found") },
  );
});

void test("contract: create answers 500 create-failed when the store throws", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  t.mock.method(store, "upsertItems", () => Promise.reject(new Error("boom")));
  assert.deepEqual(
    await call("POST", "/meetings/items", { meeting: "Store down", drafts }),
    { status: 500, text: err("create-failed") },
  );
});

void test("contract: a transcript write failure answers 500 with the counts, and the read answers 500", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const first = await call("POST", "/meetings/items", {
    meeting: "Unwritable notes",
    drafts,
    notes: "first",
  });
  assert.equal(first.status, 201);
  const { ids } = JSON.parse(first.text) as { ids: string[] };
  const meetingId = meetingIdOf(ids[0]);
  const file = transcriptFile(meetingId);
  fs.rmSync(file);
  fs.mkdirSync(file);
  try {
    assert.deepEqual(
      await call("POST", "/meetings/items", {
        meeting: "Unwritable notes",
        drafts,
        notes: "second",
      }),
      {
        status: 500,
        text: JSON.stringify({
          error: "transcript-write-failed",
          created: 0,
          updated: ids.length,
          ids,
        }),
      },
    );
    assert.deepEqual(
      await call(
        "GET",
        `/meetings/transcript?meetingId=${encodeURIComponent(meetingId)}`,
      ),
      { status: 500, text: err("transcript-read-failed") },
    );
  } finally {
    fs.rmdirSync(file);
  }
});

const OFF_48 = '{"enabled":false,"windowHours":48,"running":false}';
const OFF_72 = '{"enabled":false,"windowHours":72,"running":false}';

void test("contract: the Granola status answers the defaults before any write", async () => {
  assert.deepEqual(await call("GET", "/meetings/granola"), {
    status: 200,
    text: OFF_48,
  });
});

void test("contract: a valid Granola write answers the status, saves the config, and Analyze now answers 409 disabled", async () => {
  stub("ok");
  assert.deepEqual(
    await call("PUT", "/meetings/granola", { enabled: false, windowHours: 72 }),
    { status: 200, text: OFF_72 },
  );
  const onDisk = JSON.parse(fs.readFileSync(configFile, "utf8")) as {
    sources: { meeting: unknown };
  };
  assert.deepEqual(onDisk.sources.meeting, { enabled: false, windowHours: 72 });
  assert.deepEqual(await call("GET", "/meetings/granola"), {
    status: 200,
    text: OFF_72,
  });
  assert.deepEqual(await call("POST", "/meetings/granola/run", {}), {
    status: 409,
    text: err("disabled"),
  });
  assert.equal(fs.existsSync(path.join(stubDir, "argv.txt")), false);
});

void test("contract: a Granola write with no body, an array or an empty object answers 400 no-fields", async () => {
  const before = fs.readFileSync(configFile, "utf8");
  for (const body of [undefined, [], {}]) {
    assert.deepEqual(await call("PUT", "/meetings/granola", body), {
      status: 400,
      text: err("no-fields"),
    });
  }
  assert.equal(fs.readFileSync(configFile, "utf8"), before);
});

void test("contract: a Granola write answers 500 settings-failed when the config cannot be read", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const good = fs.readFileSync(configFile);
  fs.writeFileSync(configFile, "{ not json");
  try {
    assert.deepEqual(
      await call("PUT", "/meetings/granola", { windowHours: 24 }),
      { status: 500, text: err("settings-failed") },
    );
  } finally {
    fs.writeFileSync(configFile, good);
  }
});

void test("contract: turning Granola on starts a round, Analyze now answers 409 running, and turning it off kills the child", async () => {
  stub("slow");
  assert.deepEqual(await call("PUT", "/meetings/granola", { enabled: true }), {
    status: 200,
    text: '{"enabled":true,"windowHours":72,"running":true}',
  });
  try {
    assert.ok(await until(() => stubPid() > 0));
    const pid = stubPid();
    assert.deepEqual(await call("POST", "/meetings/granola/run", {}), {
      status: 409,
      text: err("running"),
    });
    assert.deepEqual(
      await call("PUT", "/meetings/granola", { enabled: false }),
      { status: 200, text: OFF_72 },
    );
    assert.equal(alive(pid), false);
  } finally {
    await call("PUT", "/meetings/granola", { enabled: false });
  }
});

void test("contract: check connection answers each mcp list state", async () => {
  const cases: [mcp: string, mode: string, text: string][] = [
    [
      "connected",
      "loaded",
      '{"state":"connected","server":"claude.ai Granola"}',
    ],
    [
      "connected",
      "none",
      '{"state":"connector-unavailable","server":"claude.ai Granola"}',
    ],
    [
      "needs-auth",
      "none",
      '{"state":"needs-auth","server":"claude.ai Granola"}',
    ],
    ["absent", "none", '{"state":"not-found"}'],
  ];
  for (const [mcp, mode, text] of cases) {
    stub(mode, mcp);
    assert.deepEqual(await call("POST", "/meetings/granola/check"), {
      status: 200,
      text,
    });
  }
});

void test("contract: startGranolaRound arms no round while the source is off", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stub("none");
  holdSource(false);
  const before = runs();
  startGranolaRound();
  t.mock.timers.tick(3 * HOUR);
  assert.equal(await until(() => runs() > before, 300), false);
  assert.deepEqual(await call("POST", "/meetings/granola/run", {}), {
    status: 409,
    text: err("disabled"),
  });
  await stopGranolaRound();
});

void test("contract: startGranolaRound runs at once with no past success, then again each hour", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stub("none");
  holdSource(true);
  await store.setSourceCursors("meeting", {});
  const before = runs();
  startGranolaRound();
  t.mock.timers.tick(0);
  assert.ok(
    await until(async () => runs() === before + 1 && !(await roundRunning())),
  );
  t.mock.timers.tick(HOUR - 1);
  assert.equal(await until(() => runs() > before + 1, 300), false);
  t.mock.timers.tick(1);
  assert.ok(
    await until(async () => runs() === before + 2 && !(await roundRunning())),
  );
  await stopGranolaRound();
});

void test("contract: startGranolaRound waits an hour after a recent success, and stopGranolaRound drops the pending round", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stub("none");
  holdSource(true);
  const before = runs();
  startGranolaRound();
  t.mock.timers.tick(HOUR / 2);
  assert.equal(await until(() => runs() > before, 300), false);
  await stopGranolaRound();
  t.mock.timers.tick(3 * HOUR);
  assert.equal(await until(() => runs() > before, 300), false);
  assert.equal(await roundRunning(), false);
});

void test("contract: stopGranolaRound kills a running round, arms no next round, and Analyze now still answers 202", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stub("slow");
  holdSource(true);
  await store.setSourceCursors("meeting", {});
  startGranolaRound();
  t.mock.timers.tick(0);
  assert.ok(await until(() => stubPid() > 0));
  const pid = stubPid();
  assert.equal(await roundRunning(), true);
  assert.deepEqual(await call("POST", "/meetings/granola/run", {}), {
    status: 409,
    text: err("running"),
  });
  await stopGranolaRound();
  assert.equal(alive(pid), false);
  assert.equal(await roundRunning(), false);
  const before = runs();
  t.mock.timers.tick(3 * HOUR);
  assert.equal(await until(() => runs() > before, 300), false);

  stub("slow");
  assert.deepEqual(await call("POST", "/meetings/granola/run", {}), {
    status: 202,
    text: '{"running":true}',
  });
  assert.ok(await until(() => stubPid() > 0));
  const second = stubPid();
  await stopGranolaRound();
  assert.equal(alive(second), false);
  assert.equal(await roundRunning(), false);
});

void test("contract: a round started by startGranolaRound ends as timeout after 300 s with the child gone", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => undefined);
  stub("slow");
  holdSource(true);
  await store.setSourceCursors("meeting", {});
  startGranolaRound();
  t.mock.timers.tick(0);
  assert.ok(await until(() => stubPid() > 0));
  const pid = stubPid();
  t.mock.timers.tick(300_000);
  assert.ok(await until(async () => !(await roundRunning())));
  const { status, text } = await call("GET", "/meetings/granola");
  assert.equal(status, 200);
  assert.equal(
    (JSON.parse(text) as { lastError?: string }).lastError,
    "timeout",
  );
  assert.equal(alive(pid), false);
  await stopGranolaRound();
});
