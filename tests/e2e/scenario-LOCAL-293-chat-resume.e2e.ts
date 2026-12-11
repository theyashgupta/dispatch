import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import type { ChatDetail } from "../../src/shared/chats.js";
import { CHAT_RESUME_LOST_NOTICE } from "../../src/shared/chats.js";
import {
  TURN_LOST_NOTICE,
  type StreamStatus,
} from "../../src/shared/stream-session.js";
import { projectsDirOf } from "../../src/server/adapters/transcript.js";
import { writeFakeClaudeStream } from "../../src/server/test-support/fake-claude-stream.js";
import {
  MINUTE,
  SANDBOX_ROOT,
  makeNote,
  startSandbox,
  waitFor,
  type Sandbox,
} from "./harness/sandbox.js";

const NAME = "local-293-chat-resume";
const SAMPLE_FILE = path.join(SANDBOX_ROOT, `${NAME}-memory-sample.json`);
const STREAM_DIR = path.join(SANDBOX_ROOT, `${NAME}-stream`);
const SCENARIO_FILE = path.join(STREAM_DIR, "scenario.json");
const STREAM_LOG = path.join(STREAM_DIR, "stream-log.jsonl");
const SESSION_ID = "29329329-3293-4293-8293-293293293293";

const note = makeNote("local-293-chat-resume");

/**
 * A pass-through in front of the stream fake that writes the conversation file the real CLI keeps.
 *
 * @remarks The chat page and the resume check read that file, and the stream fake writes none. The path
 * is `<config dir>/projects/<mangled real cwd>/<session id>.jsonl`, the same as `projectsDirOf`.
 */
const TRANSCRIPT_WRITER = String.raw`import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const [script, ...args] = process.argv.slice(2);
const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_STREAM_SCENARIO, "utf8"));
const cwd = fs.realpathSync(process.cwd());
const config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const dir = path.join(config, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, scenario.sessionId + ".jsonl");
const write = (type, message) =>
  fs.appendFileSync(file, JSON.stringify({ type, uuid: randomUUID(), sessionId: scenario.sessionId, cwd, version: "2.1.999", timestamp: new Date().toISOString(), message }) + "\n");
const child = spawn(process.execPath, [script, ...args], { stdio: ["pipe", "pipe", "inherit"] });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type === "user") write("user", { role: "user", content: frame.message.content });
  child.stdin.write(line + "\n");
}).on("close", () => child.stdin.end());
readline.createInterface({ input: child.stdout }).on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type === "assistant") write("assistant", { id: "msg_" + randomUUID(), model: "fake-model", ...frame.message });
  process.stdout.write(line + "\n");
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
`;

/** Quote one value for a POSIX shell line. */
const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Point the sandbox `claude` at the stream fake for a stream-json launch, and at the TUI fake for every other call.
 *
 * @remarks The sandbox writes the TUI launcher at each start, so a restart must call this again.
 */
function useStreamFake(sb: Sandbox): void {
  const stream = writeFakeClaudeStream(STREAM_DIR);
  const writer = path.join(STREAM_DIR, "transcript-writer.mjs");
  fs.writeFileSync(writer, TRANSCRIPT_WRITER);
  const tui = path.join(sb.bin, "fake-claude-tui.mjs");
  const node = quote(process.execPath);
  fs.writeFileSync(
    sb.claude,
    [
      "#!/bin/sh",
      'case " $* " in',
      '  *" stream-json "*)',
      `    export FAKE_CLAUDE_STREAM_SCENARIO=${quote(SCENARIO_FILE)}`,
      `    export FAKE_CLAUDE_STREAM_LOG=${quote(STREAM_LOG)}`,
      `    exec ${node} ${quote(writer)} ${quote(stream)} "$@" ;;`,
      "esac",
      `exec ${node} ${quote(tui)} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
}

/** Write the scripted turns the next stream fake process runs, one list for each user message. */
function writeTurns(turns: unknown[][]): void {
  fs.writeFileSync(
    SCENARIO_FILE,
    JSON.stringify({ sessionId: SESSION_ID, turns }),
  );
}

/** The argv of each stream fake launch, in launch order. */
function launches(): string[][] {
  if (!fs.existsSync(STREAM_LOG)) return [];
  return fs
    .readFileSync(STREAM_LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { argv?: string[] })
    .flatMap((entry) => (entry.argv ? [entry.argv] : []));
}

/** The session id a launch resumes, or "none". */
function resumedIdOf(argv: string[]): string {
  const at = argv.indexOf("--resume");
  return at >= 0 ? (argv[at + 1] ?? "none") : "none";
}

/** Read one chat through the API. */
async function chatOf(sb: Sandbox, id: string): Promise<ChatDetail> {
  const res = await sb.api<ChatDetail>("GET", `/api/chats/${id}`);
  assert.equal(res.status, 200, `GET /api/chats/${id}`);
  return res.body;
}

/** Read the stream view of one chat through the API. */
async function streamOf(sb: Sandbox, id: string): Promise<StreamStatus> {
  const res = await sb.api<StreamStatus>("GET", `/api/chats/${id}/stream`);
  assert.equal(res.status, 200, `GET /api/chats/${id}/stream`);
  return res.body;
}

/** Type one message in the composer and send it. */
async function send(page: Page, text: string): Promise<void> {
  const box = page.getByRole("textbox", { name: "Message Claude" });
  await box.fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

void test(
  "scenario-LOCAL-293-chat-resume: a scratch chat answers an approval, loses its turn on a restart and resumes its conversation",
  { timeout: 6 * MINUTE },
  async (t) => {
    fs.rmSync(STREAM_DIR, { recursive: true, force: true });
    fs.mkdirSync(STREAM_DIR, { recursive: true });
    fs.writeFileSync(
      SAMPLE_FILE,
      JSON.stringify({
        freeMb: 4096,
        compressorMb: 500,
        swapUsedMb: 0,
        swapTotalMb: 12288,
        load1: 1,
      }),
    );
    writeTurns([
      [{ type: "message", text: "Hello from the fake." }],
      [
        { type: "ask", tool: "Bash", input: { command: "ls -la" } },
        { type: "message", text: "The folder is empty. Still checking." },
        { type: "wait" },
      ],
    ]);

    let sb = await startSandbox({ name: NAME, memorySampleFile: SAMPLE_FILE });
    t.after(() => sb.stop());
    useStreamFake(sb);
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });

    note("start a chat from the home page");
    await page.goto(`${sb.url}/#/chat`);
    await send(page, "Say hello.");
    await page.waitForURL(/#\/chat\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    const id = page.url().split("/").at(-1)!;
    await page
      .getByText("Hello from the fake.")
      .first()
      .waitFor({ timeout: 30_000 });
    const created = await chatOf(sb, id);
    assert.equal(created.scratch, true);
    assert.equal(created.title, "Say hello.");
    assert.equal(
      fs.realpathSync(created.folder),
      fs.realpathSync(path.join(sb.dir, "chats", id)),
    );
    note(`chat ${id} runs in ${created.folder}`);

    note("send a message and answer the approval request");
    await send(page, "List the folder.");
    const allow = page.getByRole("button", { name: "Allow once" });
    await allow.waitFor({ timeout: 30_000 });
    assert.equal((await streamOf(sb, id)).requests.length, 1);
    await allow.click();
    await page
      .getByText("The folder is empty. Still checking.")
      .first()
      .waitFor({ timeout: 30_000 });
    await waitFor(
      async () => {
        const status = await streamOf(sb, id);
        return status.turn === "running" && status.requests.length === 0;
      },
      20_000,
      "the turn runs on with no open request",
    );
    assert.equal((await chatOf(sb, id)).state, "working");
    assert.equal(launches().length, 1);
    assert.equal(resumedIdOf(launches()[0]!), "none");

    note("restart the service while the turn runs");
    await sb.stopServer();
    sb = await startSandbox({
      name: NAME,
      reuseDir: true,
      memorySampleFile: SAMPLE_FILE,
    });
    useStreamFake(sb);
    const lost = await chatOf(sb, id);
    assert.equal(lost.turnLost, true, "a cut turn sets turnLost");
    assert.equal(lost.state, "idle");
    await page.goto(`${sb.url}/#/chat/${id}`);
    await page.getByText(TURN_LOST_NOTICE).waitFor({ timeout: 30_000 });

    note("send again and resume the stored conversation");
    const conversation = path.join(
      projectsDirOf(path.join(sb.home, ".claude"), created.folder),
      `${SESSION_ID}.jsonl`,
    );
    assert.ok(fs.existsSync(conversation), `${conversation} exists`);
    writeTurns([[{ type: "message", text: "Resumed reply." }]]);
    await send(page, "Continue.");
    await page.getByText("Resumed reply.").first().waitFor({ timeout: 30_000 });
    assert.equal(launches().length, 2);
    assert.equal(resumedIdOf(launches()[1]!), SESSION_ID);
    await waitFor(
      async () => !(await chatOf(sb, id)).turnLost,
      20_000,
      "turnLost clears after the resumed turn starts",
    );
    const status = await streamOf(sb, id);
    assert.notEqual(status.notice, CHAT_RESUME_LOST_NOTICE);
    assert.notEqual(status.notice, TURN_LOST_NOTICE);
    await assert.rejects(
      page.getByText(TURN_LOST_NOTICE).waitFor({ timeout: 2_000 }),
      "the turn lost notice is gone after the resumed turn",
    );
    note("the chat resumed with the stored Claude session id");
  },
);
