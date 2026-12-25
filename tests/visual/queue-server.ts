import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { writeFakeClaudeStreamBin } from "../../src/server/test-support/fake-claude-stream.js";

const entry = join(import.meta.dirname, "../../dist/server/bootstrap/index.js");
const strippedNames = new Set(["TMUX", "TMUX_PANE", "NODE_ENV"]);
const strippedPrefixes = ["DISPATCH_", "CLAUDE_", "ANTHROPIC_"];

async function freePort(port: number) {
  const probe = createServer();
  probe.listen(port, "127.0.0.1");
  await once(probe, "listening");
  try {
    const address = probe.address();
    if (!address || typeof address === "string")
      throw new Error("Missing loopback address");
    return address.port;
  } finally {
    probe.close();
    await once(probe, "close");
  }
}

function userText(line: string) {
  const { stdin } = JSON.parse(line) as { stdin?: string };
  if (!stdin) return [];
  const frame = JSON.parse(stdin) as {
    type: string;
    message: { content: string | { text?: string }[] };
  };
  if (frame.type !== "user") return [];
  const { content } = frame.message;
  return [
    typeof content === "string"
      ? content
      : content.map((part) => part.text ?? "").join(""),
  ];
}

export class QueueServer {
  private readonly dir = realpathSync(
    mkdtempSync(join(tmpdir(), "dispatch-queue-")),
  );
  private readonly home = join(this.dir, "home");
  private readonly bin = join(this.dir, "bin");
  private readonly scenario = join(this.dir, "scenario.json");
  private readonly log = join(this.dir, "stream.log");
  private gate?: string;
  readonly folder: string;
  private port = 0;
  private child?: ChildProcess;

  constructor(browserName: string) {
    this.folder = join(this.dir, "project-" + browserName);
  }

  get origin() {
    return `http://127.0.0.1:${this.port}`;
  }

  private prepare() {
    for (const dir of [this.home, this.bin, this.folder]) mkdirSync(dir);
    for (const name of ["security", "tmux", "codex"])
      writeFileSync(join(this.bin, name), "#!/bin/sh\nexit 44\n", {
        mode: 0o755,
      });
    writeFakeClaudeStreamBin(this.bin);
    writeFileSync(this.scenario, "{}");
    writeFileSync(
      join(this.dir, "config.json"),
      JSON.stringify({
        port: this.port,
        workspaceRoot: join(this.dir, "workspaces"),
        updateCheck: false,
        onboardingDone: true,
      }),
      { mode: 0o600 },
    );
    const { version } = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../package.json"), "utf8"),
    ) as { version: string };
    writeFileSync(
      join(this.dir, "update-check.json"),
      JSON.stringify({
        checkedFrom: version,
        lastCheckedAt: new Date().toISOString(),
        latestSeen: version,
      }),
    );
  }

  async start() {
    if (this.child) throw new Error("Queue server already started");
    const live = await fetch("http://127.0.0.1:4700/api/board", {
      signal: AbortSignal.timeout(1000),
    }).catch((error: unknown) => {
      if (
        error instanceof TypeError &&
        (error.cause as NodeJS.ErrnoException | undefined)?.code ===
          "ECONNREFUSED"
      )
        return null;
      throw error;
    });
    if (live) {
      await live.body?.cancel();
      throw new Error("LIVE-SERVICE: refusing to boot the queue server");
    }
    const first = this.port === 0;
    this.port = await freePort(this.port);
    if (first) this.prepare();
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (
        !strippedNames.has(key) &&
        !strippedPrefixes.some((prefix) => key.startsWith(prefix))
      )
        env[key] = value;
    }
    const child = spawn(process.execPath, [entry], {
      env: {
        ...env,
        DISPATCH_DIR: this.dir,
        DISPATCH_TEST_SWEEP: "none",
        /** The hook version probe leaves stdin open, so the stream fake would wait forever. */
        DISPATCH_HOOKS_DISABLED: "1",
        DISPATCH_MEMORY_SAMPLE_FILE: join(this.dir, "no-memory-sample.json"),
        DISPATCH_USAGE_URL: "http://127.0.0.1:1",
        DISPATCH_TEST_SECURITY_BIN: join(this.bin, "security"),
        HOME: this.home,
        PATH: this.bin + ":" + (env.PATH ?? ""),
        NODE_ENV: "production",
        FAKE_CLAUDE_STREAM_SCENARIO: this.scenario,
        FAKE_CLAUDE_STREAM_LOG: this.log,
      },
      stdio: "inherit",
    });
    this.child = child;
    await once(child, "spawn");
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null || child.signalCode !== null)
            throw new Error("Queue server exited during startup");
          const response = await fetch(this.origin + "/api/board", {
            signal: AbortSignal.timeout(1000),
          }).catch(() => null);
          await response?.body?.cancel();
          return response?.ok;
        },
        { timeout: 30_000, intervals: [100, 200, 300] },
      )
      .toBe(true);
  }

  async prepareChat(holdSecond: boolean) {
    if (!this.child) await this.start();
    const sessionId = randomUUID();
    this.gate = join(this.dir, sessionId + ".first");
    writeFileSync(this.log, "");
    const turns = [
      [
        { type: "message", text: "Working on it" },
        { type: "text", text: "Working on it" },
        { type: "wait", file: this.gate },
        { type: "text", text: "First complete" },
      ],
      holdSecond
        ? [{ type: "wait", file: join(this.dir, sessionId + ".second") }]
        : [{ type: "text", text: "Second complete" }],
      [{ type: "text", text: "Third complete" }],
    ];
    const projectsDir = join(
      this.home,
      ".claude",
      "projects",
      this.folder.replace(/[^a-zA-Z0-9]/g, "-"),
    );
    writeFileSync(
      this.scenario,
      JSON.stringify({ sessionId, turns, projectsDir }),
    );
  }

  release() {
    if (!this.gate) throw new Error("No chat prepared");
    writeFileSync(this.gate, "");
  }

  messages() {
    return readFileSync(this.log, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap(userText);
  }

  async stop() {
    const child = this.child;
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    this.child = undefined;
  }

  async dispose() {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
