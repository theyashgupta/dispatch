import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { isolateEnv } from "./fixtures.js";
import { WARMING_ROW } from "./fake-tmux.js";
import { writeFakeClaudeTui } from "./fake-claude-tui.js";

const env = isolateEnv();
const { run, spawnPiped } = await import("../shared/exec/index.js");
const {
  TMUX_SERVER_ARGS,
  capturePane,
  loadBuffer,
  pasteBuffer,
  sendKeys,
  sendLiteral,
  wrapWithPtyShim,
} = await import("../shared/tmux/index.js");
const { installPtyShim } = await import("../bootstrap/pty-shim-setup.js");
const { resolveBinaryPath } = await import("../shared/binary/index.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;
const { parseMcpList } = await import("../modules/meetings/index.js");

after(async () => {
  await run("tmux", [...TMUX_SERVER_ARGS, "kill-server"]).catch(
    () => undefined,
  );
  env.cleanup();
});

async function until(
  done: () => boolean | Promise<boolean>,
  ms = 3000,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 50));
}

function readJsonl(file: string): Record<string, unknown>[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

interface Pane {
  name: string;
  transcript: string;
  keyLog: string;
  screen: () => Promise<string>;
}

async function startPane(
  name: string,
  scenario: Record<string, unknown>,
  shim = false,
): Promise<Pane> {
  const dir = fs.mkdtempSync(path.join(env.root, "pane-"));
  const transcript = path.join(dir, "transcript.jsonl");
  const keyLog = path.join(dir, "keys.jsonl");
  const scenarioFile = path.join(dir, "scenario.json");
  fs.writeFileSync(
    scenarioFile,
    JSON.stringify({
      transcriptPath: transcript,
      keyLogPath: keyLog,
      ...scenario,
    }),
  );
  const bin = writeFakeClaudeTui(dir);
  await run("tmux", [
    ...TMUX_SERVER_ARGS,
    "new-session",
    "-d",
    "-s",
    name,
    "-x",
    "80",
    "-y",
    "24",
    `FAKE_CLAUDE_SCENARIO='${scenarioFile}' ${(shim ? wrapWithPtyShim([bin]) : [bin]).map((a) => `'${a}'`).join(" ")}`,
  ]);
  return { name, transcript, keyLog, screen: () => capturePane(name) };
}

async function stopPane(pane: Pane): Promise<void> {
  await run("tmux", [
    ...TMUX_SERVER_ARGS,
    "kill-session",
    "-t",
    pane.name,
  ]).catch(() => undefined);
}

async function type(pane: Pane, text: string): Promise<void> {
  await sendLiteral(pane.name, text);
  await sendKeys(pane.name, ["Enter"]);
}

void test("the fake claude paints the prompt and repaints when the scenario changes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-claude-tui-"));
  const scenario = path.join(dir, "scenario.txt");
  fs.writeFileSync(scenario, "ROW-ONE-A\nROW-TWO-A");
  const bin = writeFakeClaudeTui(dir);
  const child = spawnPiped(bin, ["--ignored"], {
    env: { FAKE_CLAUDE_SCENARIO: scenario },
  });
  let out = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    out += chunk.toString();
  });
  try {
    await until(() => out.includes("ROW-TWO-A"));
    assert.ok(out.includes("❯ "));
    assert.ok(out.includes("ROW-ONE-A\nROW-TWO-A"));
    fs.writeFileSync(scenario, "ROW-ONE-B\nROW-TWO-B");
    await until(() => out.includes("ROW-TWO-B"));
    assert.ok(out.includes("ROW-ONE-B\nROW-TWO-B"));
  } finally {
    child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

void test(
  "in a tmux pane the fake shows the ready prompt and the status rows",
  { skip: !hasTmux, timeout: 5000 },
  async () => {
    const pane = await startPane("fake-ready", {
      statusRows: ["STATUS-ONE", "STATUS-TWO"],
    });
    try {
      await until(async () => (await pane.screen()).includes("STATUS-TWO"));
      const screen = await pane.screen();
      assert.ok(screen.includes("❯"));
      assert.ok(screen.includes("STATUS-ONE"));
      assert.ok(screen.includes("STATUS-TWO"));
    } finally {
      await stopPane(pane);
    }
  },
);

void test(
  "a typed line lands in the transcript as one user and one assistant entry",
  { skip: !hasTmux, timeout: 5000 },
  async () => {
    const pane = await startPane("fake-typed", { statusRows: ["a", "b"] });
    try {
      await until(async () => (await pane.screen()).includes("❯"));
      await type(pane, "hello fake");
      await until(() => readJsonl(pane.transcript).length >= 2);
      const entries = readJsonl(pane.transcript);
      assert.equal(entries.length, 2);
      assert.equal(entries[0]?.type, "user");
      assert.deepEqual(entries[0]?.message, {
        role: "user",
        content: "hello fake",
      });
      assert.equal(entries[1]?.type, "assistant");
      assert.deepEqual(entries[1]?.message, {
        role: "assistant",
        content: [{ type: "text", text: "ok" }],
      });
    } finally {
      await stopPane(pane);
    }
  },
);

void test(
  "Down then Enter in a dialog logs the second row and closes the dialog",
  { skip: !hasTmux, timeout: 5000 },
  async () => {
    const pane = await startPane("fake-dialog", {
      statusRows: ["a", "b"],
      dialog: { title: "Pick one", rows: ["first row", "second row"] },
    });
    try {
      await until(async () => (await pane.screen()).includes("second row"));
      assert.ok((await pane.screen()).includes("❯ first row"));
      await sendKeys(pane.name, ["Down"]);
      await until(async () => (await pane.screen()).includes("❯ second row"));
      await sendKeys(pane.name, ["Enter"]);
      await until(() => readJsonl(pane.keyLog).some((l) => l.key === "enter"));
      const log = readJsonl(pane.keyLog);
      assert.deepEqual(
        log.map((l) => [l.key, l.row]),
        [
          ["down", "second row"],
          ["enter", "second row"],
        ],
      );
      await until(async () => !(await pane.screen()).includes("Pick one"));
      assert.ok(!(await pane.screen()).includes("Pick one"));
    } finally {
      await stopPane(pane);
    }
  },
);

void test(
  "while warming up the fake shows the status and ignores typed input",
  { skip: !hasTmux, timeout: 5000 },
  async () => {
    const pane = await startPane("fake-warm", {
      statusRows: ["STATUS-ONE", "STATUS-TWO"],
      warmingUpMs: 1500,
    });
    try {
      await until(async () => (await pane.screen()).includes("warming up"));
      assert.ok((await pane.screen()).includes("warming up"));
      await type(pane, "too early");
      await until(async () => !(await pane.screen()).includes("warming up"));
      assert.ok((await pane.screen()).includes("STATUS-ONE"));
      assert.deepEqual(readJsonl(pane.transcript), []);
      await type(pane, "on time");
      await until(() => readJsonl(pane.transcript).length >= 2);
      const entries = readJsonl(pane.transcript);
      assert.equal(entries.length, 2);
      assert.deepEqual(entries[0]?.message, {
        role: "user",
        content: "on time",
      });
    } finally {
      await stopPane(pane);
    }
  },
);

/** Type the kickoff line and wait for the first finished stage. */
async function kickoff(
  write: (text: string) => void,
  log: string,
): Promise<void> {
  write("kickoff\r");
  await until(() => readJsonl(log).some((l) => l.done === true), 40000);
}

interface LoopRun {
  cwd: string;
  lines: Record<string, unknown>[];
}

interface LoopOptions {
  prepare?: (cwd: string) => void;
  env?: Record<string, string>;
  scenarioDir?: Record<string, Record<string, unknown>>;
  drive?: (
    write: (text: string) => void,
    log: string,
    screen: () => string,
  ) => Promise<void>;
}

/** Run the fake with a `loop` scenario and no `--mcp-config`, inside its own working folder. */
async function runLoop(
  name: string,
  loop: Record<string, unknown>,
  opts: LoopOptions = {},
): Promise<LoopRun> {
  const dir = fs.mkdtempSync(path.join(env.root, `loop-${name}-`));
  const cwd = path.join(dir, "cwd");
  fs.mkdirSync(cwd);
  opts.prepare?.(cwd);
  const log = path.join(dir, "replay.jsonl");
  const scenarioFile = path.join(dir, "scenario.json");
  fs.writeFileSync(
    scenarioFile,
    JSON.stringify({
      replayLogPath: log,
      statusLogPath: path.join(dir, "status.jsonl"),
      loop,
    }),
  );
  const childEnv: Record<string, string> = {
    ...opts.env,
    FAKE_CLAUDE_SCENARIO: scenarioFile,
  };
  if (opts.scenarioDir) {
    const scenarios = path.join(dir, "scenarios");
    fs.mkdirSync(scenarios);
    for (const [file, own] of Object.entries(opts.scenarioDir)) {
      fs.writeFileSync(
        path.join(scenarios, file),
        JSON.stringify({ replayLogPath: log, loop: own }),
      );
    }
    childEnv.FAKE_CLAUDE_SCENARIO_DIR = scenarios;
  }
  const bin = writeFakeClaudeTui(dir);
  const child = spawnPiped(bin, [], { cwd, env: childEnv });
  let screen = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    screen += chunk.toString("utf8");
  });
  child.stderr?.resume();
  const exited = new Promise<void>((resolve) => child.once("exit", resolve));
  try {
    await (opts.drive ?? kickoff)(
      (text) => child.stdin?.write(text),
      log,
      () => screen,
    );
    return { cwd, lines: readJsonl(log) };
  } finally {
    child.stdin?.write("\x03");
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    child.kill("SIGKILL");
  }
}

function stageDone(log: string, phase: string): boolean {
  return readJsonl(log).some((l) => l.done === true && l.phase === phase);
}

void test(
  "a loop scenario without --mcp-config writes and appends files in the working folder",
  { timeout: 60000 },
  async () => {
    const { cwd, lines } = await runLoop(
      "files",
      {
        onStart: [
          {
            writeFile: "loop/state.md",
            content: "alpha $env.NAME\n",
          },
          { appendFile: "loop/state.md", content: "beta\n" },
          { print: "files written" },
        ],
      },
      { env: { REPLAY_NAME: "one" } },
    );
    assert.equal(
      fs.readFileSync(path.join(cwd, "loop/state.md"), "utf8"),
      "alpha one\nbeta\n",
    );
    assert.deepEqual(
      lines.map((l) => [l.step, l.type, l.ok, l.done]),
      [
        [1, "writeFile", true, undefined],
        [2, "appendFile", true, undefined],
        [undefined, undefined, undefined, true],
      ],
    );
    assert.equal(lines[2]?.stopped, undefined);
  },
);

void test(
  "a statusRows step is logged with its rows and time when the scenario names a statusLogPath",
  { timeout: 60000 },
  async () => {
    const { cwd } = await runLoop("status-log", {
      onStart: [
        { statusRows: ["busy row", "esc to interrupt"] },
        { sleepMs: 200 },
        { statusRows: ["idle row"] },
      ],
    });
    const rows = readJsonl(path.join(cwd, "..", "status.jsonl"));
    assert.deepEqual(
      rows.map((r) => r.rows),
      [["busy row", "esc to interrupt"], ["idle row"]],
    );
    const [first, second] = rows.map((r) => Date.parse(String(r.at)));
    assert.ok(second !== undefined && first !== undefined && second > first);
  },
);

void test(
  "writeFile refuses a path that leaves the working folder and stops the loop",
  { timeout: 60000 },
  async () => {
    const absolute = path.join(env.root, "absolute-target.txt");
    for (const target of ["../outside.txt", absolute]) {
      const { cwd, lines } = await runLoop("escape", {
        onStart: [
          { writeFile: target, content: "nope" },
          { writeFile: "after.txt", content: "later" },
        ],
      });
      assert.equal(fs.existsSync(path.join(cwd, "../outside.txt")), false);
      assert.equal(fs.existsSync(absolute), false);
      assert.equal(fs.existsSync(path.join(cwd, "after.txt")), false);
      assert.deepEqual(
        lines.map((l) => [l.type, l.ok, l.done, l.stopped]),
        [
          ["writeFile", false, undefined, undefined],
          [undefined, undefined, true, true],
        ],
      );
      assert.match(String(lines[0]?.reason), /leaves the working folder/);
    }
  },
);

void test(
  "writeFile refuses a path that leaves the working folder through a symlink",
  { timeout: 60000 },
  async () => {
    const outside = fs.mkdtempSync(path.join(env.root, "outside-"));
    const { lines } = await runLoop(
      "symlink",
      { onStart: [{ writeFile: "link/escaped.txt", content: "nope" }] },
      { prepare: (cwd) => fs.symlinkSync(outside, path.join(cwd, "link")) },
    );
    assert.equal(fs.existsSync(path.join(outside, "escaped.txt")), false);
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /leaves the working folder/);
    assert.equal(lines.at(-1)?.stopped, true);
  },
);

void test(
  "writeFile refuses a dangling symlink that points outside the working folder",
  { timeout: 60000 },
  async () => {
    const outside = fs.mkdtempSync(path.join(env.root, "outside-"));
    const target = path.join(outside, "dangling.txt");
    const { lines } = await runLoop(
      "dangling",
      { onStart: [{ writeFile: "dl", content: "nope" }] },
      { prepare: (cwd) => fs.symlinkSync(target, path.join(cwd, "dl")) },
    );
    assert.equal(fs.existsSync(target), false);
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /leaves the working folder/);
  },
);

void test(
  "writeFile creates no folder behind a symlink that leaves the working folder",
  { timeout: 60000 },
  async () => {
    const outside = fs.mkdtempSync(path.join(env.root, "outside-"));
    const { lines } = await runLoop(
      "mkdir-side-effect",
      { onStart: [{ writeFile: "link/sub/a.txt", content: "nope" }] },
      { prepare: (cwd) => fs.symlinkSync(outside, path.join(cwd, "link")) },
    );
    assert.equal(fs.existsSync(path.join(outside, "sub")), false);
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /leaves the working folder/);
  },
);

void test(
  "writeFile writes a non-string content as its string form",
  { timeout: 60000 },
  async () => {
    const { cwd, lines } = await runLoop("content", {
      onStart: [{ writeFile: "num.txt", content: 42 }],
    });
    assert.equal(lines[0]?.ok, true);
    assert.equal(fs.readFileSync(path.join(cwd, "num.txt"), "utf8"), "42");
  },
);

void test(
  "a hook step without the hook port or token fails the step and stops the loop",
  { timeout: 60000 },
  async () => {
    const { lines } = await runLoop(
      "hook-env",
      { onStart: [{ hook: { hook_event_name: "Stop" } }] },
      { env: { DISPATCH_HOOK_PORT: "", DISPATCH_HOOK_TOKEN: "" } },
    );
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /DISPATCH_HOOK_PORT/);
    assert.equal(lines.at(-1)?.stopped, true);
  },
);

void test(
  "waitKeys with an invalid regex fails the step and stops the loop",
  { timeout: 60000 },
  async () => {
    const { lines } = await runLoop("wait-regex", {
      onStart: [{ waitKeys: "(" }],
    });
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /Invalid regular expression/);
    assert.equal(lines.at(-1)?.stopped, true);
  },
);

interface HookServer {
  port: number;
  requests: {
    method?: string;
    url?: string;
    token?: string | string[];
    contentType?: string;
    body: unknown;
  }[];
  close: () => void;
}

async function hookServer(status: number): Promise<HookServer> {
  const requests: HookServer["requests"] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on("end", () => {
      requests.push({
        method: req.method,
        url: req.url,
        token: req.headers["x-dispatch-token"],
        contentType: req.headers["content-type"],
        body: JSON.parse(raw),
      });
      res.statusCode = status;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return { port, requests, close: () => server.close() };
}

void test(
  "a hook step posts the event to the hook port with the token and logs ok",
  { timeout: 60000 },
  async () => {
    const server = await hookServer(204);
    const hook = { hook_event_name: "Stop", session_id: "s-1" };
    try {
      const { lines } = await runLoop(
        "hook",
        { onStart: [{ hook }] },
        {
          env: {
            DISPATCH_HOOK_PORT: String(server.port),
            DISPATCH_HOOK_TOKEN: "tok-123",
          },
        },
      );
      assert.deepEqual(server.requests, [
        {
          method: "POST",
          url: "/api/hook/claude",
          token: "tok-123",
          contentType: "application/json",
          body: hook,
        },
      ]);
      assert.deepEqual(
        lines.map((l) => [l.type, l.ok, l.status, l.done]),
        [
          ["hook", true, 204, undefined],
          [undefined, undefined, undefined, true],
        ],
      );
      assert.ok(!JSON.stringify(lines).includes("tok-123"));
    } finally {
      server.close();
    }
  },
);

void test(
  "a hook answered with 401 fails the step and stops the loop",
  { timeout: 60000 },
  async () => {
    const server = await hookServer(401);
    try {
      const { cwd, lines } = await runLoop(
        "hook-401",
        {
          onStart: [
            { hook: { hook_event_name: "Stop" } },
            { writeFile: "after.txt", content: "later" },
          ],
        },
        {
          env: {
            DISPATCH_HOOK_PORT: String(server.port),
            DISPATCH_HOOK_TOKEN: "tok-123",
          },
        },
      );
      assert.equal(server.requests.length, 1);
      assert.equal(lines[0]?.ok, false);
      assert.match(String(lines[0]?.reason), /401/);
      assert.equal(lines.at(-1)?.stopped, true);
      assert.equal(fs.existsSync(path.join(cwd, "after.txt")), false);
      assert.ok(!JSON.stringify(lines).includes("tok-123"));
    } finally {
      server.close();
    }
  },
);

void test(
  "waitKeys holds the loop until a submitted line matches",
  { timeout: 60000 },
  async () => {
    let early = true;
    const { cwd, lines } = await runLoop(
      "wait",
      {
        onStart: [
          { waitKeys: "continue" },
          { writeFile: "after.txt", content: "go" },
        ],
      },
      {
        drive: async (write, log, screen) => {
          const echoed = async (line: string) => {
            await until(() => screen().includes("> " + line), 20000);
          };
          write("kickoff\r");
          await echoed("kickoff");
          write("not yet\r");
          await echoed("not yet");
          early = readJsonl(log).length > 0;
          write("please continue\r");
          await until(() => stageDone(log, "onStart"), 20000);
        },
      },
    );
    assert.equal(early, false);
    assert.equal(fs.readFileSync(path.join(cwd, "after.txt"), "utf8"), "go");
    assert.deepEqual(
      lines.map((l) => [l.type, l.ok, l.done]),
      [
        ["waitKeys", true, undefined],
        ["writeFile", true, undefined],
        [undefined, undefined, true],
      ],
    );
  },
);

void test(
  "waitKeys fails at its timeout when no line matches and stops the loop",
  { timeout: 60000 },
  async () => {
    const { cwd, lines } = await runLoop("wait-timeout", {
      onStart: [
        { waitKeys: "never", timeoutMs: 500 },
        { writeFile: "after.txt", content: "go" },
      ],
    });
    assert.equal(lines[0]?.type, "waitKeys");
    assert.equal(lines[0]?.ok, false);
    assert.match(String(lines[0]?.reason), /timed out after 500 ms/);
    assert.equal(lines.at(-1)?.stopped, true);
    assert.equal(fs.existsSync(path.join(cwd, "after.txt")), false);
  },
);

void test(
  "a loop runs onStart on the first submit and afterClear on the first submit after /clear",
  { timeout: 60000 },
  async () => {
    const { cwd, lines } = await runLoop(
      "clear",
      {
        onStart: [{ writeFile: "start.txt", content: "s" }],
        afterClear: [{ writeFile: "resume.txt", content: "r" }],
      },
      {
        drive: async (write, log) => {
          write("kickoff\r");
          await until(() => stageDone(log, "onStart"), 20000);
          assert.equal(
            fs.existsSync(path.join(path.dirname(log), "cwd/resume.txt")),
            false,
          );
          write("/clear\r");
          await new Promise((r) => setTimeout(r, 200));
          write("resume please\r");
          await until(() => stageDone(log, "afterClear"), 20000);
        },
      },
    );
    assert.equal(fs.readFileSync(path.join(cwd, "start.txt"), "utf8"), "s");
    assert.equal(fs.readFileSync(path.join(cwd, "resume.txt"), "utf8"), "r");
    assert.deepEqual(
      lines.map((l) => [l.type ?? l.phase, l.ok ?? l.done]),
      [
        ["writeFile", true],
        ["onStart", true],
        ["writeFile", true],
        ["afterClear", true],
      ],
    );
  },
);

void test(
  "FAKE_CLAUDE_SCENARIO_DIR picks the card file, then default.json, then FAKE_CLAUDE_SCENARIO",
  { timeout: 60000 },
  async () => {
    const marker = (name: string) => ({
      onStart: [{ writeFile: name, content: name }],
    });
    const scenarios = {
      "CARD-1.json": marker("card.txt"),
      "default.json": marker("default.txt"),
    };
    const written = (cwd: string) =>
      ["card.txt", "default.txt", "fallback.txt"].filter((f) =>
        fs.existsSync(path.join(cwd, f)),
      );
    const withCard = await runLoop("dir-card", marker("fallback.txt"), {
      env: { DISPATCH_CARD_ID: "CARD-1" },
      scenarioDir: scenarios,
    });
    assert.deepEqual(written(withCard.cwd), ["card.txt"]);
    const withDefault = await runLoop("dir-default", marker("fallback.txt"), {
      env: { DISPATCH_CARD_ID: "CARD-2" },
      scenarioDir: scenarios,
    });
    assert.deepEqual(written(withDefault.cwd), ["default.txt"]);
    const withFallback = await runLoop("dir-fallback", marker("fallback.txt"), {
      env: { DISPATCH_CARD_ID: "CARD-2" },
      scenarioDir: {},
    });
    assert.deepEqual(written(withFallback.cwd), ["fallback.txt"]);
  },
);

void test("--version prints a version line marked fake and exits 0 before any TUI work", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "version-"));
  const bin = writeFakeClaudeTui(dir);
  const out = await run(bin, ["--version"], { timeout: 5000 });
  assert.match(out.stdout, /^\d+\.\d+\.\d+ \(fake\)\n$/);
  assert.equal(out.stderr, "");
});

void test("auth status answers a logged out identity and exits instead of opening the TUI", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "auth-"));
  const bin = writeFakeClaudeTui(dir);
  const out = await run(bin, ["auth", "status", "--json"], { timeout: 5000 });
  assert.deepEqual(JSON.parse(out.stdout), { loggedIn: false });
});

void test("auth status prints the fake login of the config dir and logout removes it", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "auth-login-"));
  const bin = writeFakeClaudeTui(dir);
  const configDir = path.join(dir, "config");
  fs.mkdirSync(configDir);
  const identity = { loggedIn: true, email: "a@example.com", orgId: "org-a" };
  fs.writeFileSync(
    path.join(configDir, ".fake-login"),
    JSON.stringify(identity),
  );
  const status = () =>
    run(bin, ["auth", "status", "--json"], {
      timeout: 5000,
      env: { CLAUDE_CONFIG_DIR: configDir },
    });
  assert.deepEqual(JSON.parse((await status()).stdout), identity);
  await run(bin, ["auth", "logout"], {
    timeout: 5000,
    env: { CLAUDE_CONFIG_DIR: configDir },
  });
  assert.deepEqual(JSON.parse((await status()).stdout), { loggedIn: false });
});

void test("mcp list answers no configured servers and exits instead of opening the TUI", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "mcp-"));
  const bin = writeFakeClaudeTui(dir);
  const out = await run(bin, ["mcp", "list"], { timeout: 5000 });
  assert.match(out.stdout, /^No MCP servers configured/);
  assert.equal(parseMcpList(out.stdout, /granola/i).state, "not-found");
});

void test(
  "a 60 line bracketed paste through the pty shim arrives as one user turn holding every line",
  { skip: !hasTmux, timeout: 30000 },
  async () => {
    await installPtyShim();
    const pane = await startPane(
      "fake-shim-paste",
      { statusRows: ["a", "b"] },
      true,
    );
    try {
      await until(async () => (await pane.screen()).includes("❯"), 8000);
      const lines = Array.from(
        { length: 60 },
        (_, i) => `line ${i} ${"x".repeat(60)}`,
      );
      const file = path.join(env.root, "kickoff-paste.txt");
      fs.writeFileSync(file, lines.join("\n"));
      await loadBuffer("fake-shim-paste", file);
      await pasteBuffer("fake-shim-paste", pane.name);
      await new Promise((r) => setTimeout(r, 500));
      await sendKeys(pane.name, ["Enter"]);
      await until(() => readJsonl(pane.transcript).length >= 2, 15000);
      const users = readJsonl(pane.transcript).filter((e) => e.type === "user");
      assert.equal(users.length, 1);
      assert.equal(
        (users[0].message as { content: string }).content,
        lines.join("\n"),
      );
    } finally {
      await stopPane(pane);
    }
  },
);

void test("a typed /exit prints the goodbye line and ends the fake with code 0", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "exit-"));
  const bin = writeFakeClaudeTui(dir);
  const child = spawnPiped(bin, []);
  let out = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    out += chunk.toString();
  });
  const exited = new Promise<number | null>((resolve) =>
    child.once("exit", resolve),
  );
  await until(() => out.includes("❯ "));
  child.stdin?.write("/exit\r");
  assert.equal(await exited, 0);
  assert.ok(out.includes("> /exit\n  ⎿  Goodbye!"));
});

for (const mode of ["before-output", "tool", "idle"]) {
  void test(`interrupt keys in the fake TUI during ${mode}`, async () => {
    const dir = fs.mkdtempSync(path.join(env.root, "keys-"));
    const scenario = path.join(dir, "scenario.json");
    const transcriptPath = path.join(dir, "turn.jsonl");
    const statusRows = [WARMING_ROW];
    fs.writeFileSync(
      scenario,
      JSON.stringify({ interrupt: mode, transcriptPath, statusRows }),
    );
    const child = spawnPiped(writeFakeClaudeTui(dir), [], {
      env: { FAKE_CLAUDE_SCENARIO: scenario },
    });
    let screen = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      screen = (screen + chunk.toString()).split("\x1b[H").at(-1)!;
    });
    async function press(keys: string, expected: string) {
      screen = "";
      child.stdin?.write(keys);
      await until(() => screen.includes(expected));
      assert.ok(screen.includes(expected), screen);
    }
    try {
      await until(() => screen.includes(statusRows[0]));
      if (mode === "idle") {
        await press("\x1b\x1b", "Rewind");
        await press("\x1b", "❯ ");
        assert.doesNotMatch(screen, /Rewind/);
      } else {
        await press("hello\r", "esc to interrupt");
        if (mode === "tool") {
          await press("\x1b", "Interrupted · What should Claude do instead?");
          assert.equal(readJsonl(transcriptPath).length, 4);
          assert.match(
            fs.readFileSync(transcriptPath, "utf8"),
            /Request interrupted by user for tool use/,
          );
          assert.match(screen, /❯ \n/);
        } else {
          await press("\x1b", "❯ hello");
          assert.deepEqual(readJsonl(transcriptPath), []);
          assert.ok(screen.includes(statusRows[0]));
          await press("\x15", "ctrl+y to paste deleted text");
          assert.doesNotMatch(screen, /❯ hello/);
        }
      }
    } finally {
      child.kill("SIGKILL");
    }
  });
}
