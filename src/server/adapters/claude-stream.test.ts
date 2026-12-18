import { channel } from "node:diagnostics_channel";
import { once, type EventEmitter } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { STREAM_ARGS } from "../shared/stream-launch.js";
import { spawnClaudeStream } from "./claude-stream.js";

const ECHO = `process.stdin.setEncoding("utf8");
process.stdout.write("first\\n");
process.stdin.on("data", (d) => process.stdout.write("got:" + d));
process.stdin.on("end", () => process.exit(0));`;

void test("lines from stdout reach the handler and writes reach stdin", async () => {
  const lines: string[] = [];
  const child = spawnClaudeStream(
    [process.execPath, "-e", ECHO],
    { cwd: process.cwd(), env: {} },
    (line) => {
      lines.push(line);
      if (line === "first") child.write("hello\n");
      if (line === "got:hello") void child.stop();
    },
  );
  await child.exited;
  assert.deepEqual(lines, ["first", "got:hello"]);
  child.write("after exit\n");
});

void test("stop escalates to SIGKILL for a child that ignores SIGTERM", async () => {
  const child = spawnClaudeStream(
    [
      process.execPath,
      "-e",
      `process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000);`,
    ],
    { cwd: process.cwd(), env: {} },
    (line) => {
      if (line === "ready") void child.stop(200);
    },
  );
  const exit = await child.exited;
  assert.equal(exit.signal, "SIGKILL");
});

void test("a missing binary resolves the exit with the spawn error", async () => {
  const child = spawnClaudeStream(
    ["/nonexistent/claude-stream-binary"],
    { cwd: process.cwd(), env: {} },
    () => {},
  );
  const exit = await child.exited;
  assert.equal(exit.code, null);
  assert.match(exit.error ?? "", /ENOENT/);
  child.write("ignored\n");
  await child.stop(50);
});

void test("the child gets the launch env only, not the server env", async () => {
  process.env.STREAM_SERVER_ONLY = "secret";
  try {
    const lines: string[] = [];
    const child = spawnClaudeStream(
      [
        process.execPath,
        "-e",
        `console.log(JSON.stringify([process.env.STREAM_SERVER_ONLY ?? null, process.env.STREAM_LAUNCH ?? null]))`,
      ],
      { cwd: process.cwd(), env: { STREAM_LAUNCH: "yes" } },
      (line) => lines.push(line),
    );
    await child.exited;
    assert.deepEqual(lines, [JSON.stringify([null, "yes"])]);
  } finally {
    delete process.env.STREAM_SERVER_ONLY;
  }
});

void test("fresh and resumed children receive every argument and only launch keys", async () => {
  const probe =
    'console.log(JSON.stringify([process.argv.slice(1),Object.keys(process.env).filter(key=>key!=="__CF_USER_TEXT_ENCODING").sort()]))';
  for (const leading of [[], ["--resume", "conv-1"]]) {
    const lines: string[] = [];
    const child = spawnClaudeStream(
      [
        process.execPath,
        "-e",
        probe,
        "-".repeat(2),
        ...leading,
        ...STREAM_ARGS,
      ],
      {
        cwd: process.cwd(),
        env: { PATH: "/bin", CLAUDE_CONFIG_DIR: "/account" },
      },
      (line) => lines.push(line),
    );
    await child.exited;
    assert.deepEqual(
      lines.map((line) => JSON.parse(line) as unknown),
      [
        [
          leading.length === 0
            ? [
                "-p",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--permission-prompt-tool",
                "stdio",
              ]
            : [
                "--resume",
                "conv-1",
                "-p",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--permission-prompt-tool",
                "stdio",
              ],
          ["CLAUDE_CONFIG_DIR", "PATH"],
        ],
      ],
    );
  }
});

void test("an exit keeps only the last 2048 stderr bytes and hides secrets", async () => {
  for (const [input, expected] of [
    ["failed for me@example.org\n", "failed for <email>\n"],
    ["old " + "é ".repeat(1000) + "ok", "é ".repeat(682) + "ok"],
  ]) {
    const child = spawnClaudeStream(
      [
        process.execPath,
        "-e",
        `process.stderr.write(${JSON.stringify(input)}); process.exitCode = 1`,
      ],
      { cwd: process.cwd(), env: {} },
      () => {},
    );
    const exit = await child.exited;
    assert.equal(exit.code, 1);
    assert.equal(exit.stderr, expected);
  }
});

void test("exit reports the stderr tail within 250 ms when a grandchild holds the pipe", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = channel("child_process");
  let proc!: EventEmitter & { stderr: EventEmitter };
  const observe = (message: unknown) => {
    proc = (message as { process: typeof proc }).process;
  };
  events.subscribe(observe);
  try {
    const child = spawnClaudeStream(
      [
        process.execPath,
        "-e",
        `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 1000)"], {
          stdio: ["ignore", "ignore", "inherit"],
        }).unref();
        process.stderr.write("startup failed");
        process.exitCode = 1;`,
      ],
      { cwd: process.cwd(), env: {} },
      () => {},
    );
    const sawExit = once(proc, "exit");
    const sawStderr = once(proc.stderr, "data");
    await sawExit;
    await sawStderr;
    t.mock.timers.tick(249);
    assert.equal(
      await Promise.race([child.exited, Promise.resolve("pending")]),
      "pending",
    );
    t.mock.timers.tick(1);
    assert.deepEqual(
      await Promise.race([child.exited, Promise.resolve("pending")]),
      {
        code: 1,
        signal: null,
        stderr: "startup failed",
      },
    );
  } finally {
    events.unsubscribe(observe);
  }
});
