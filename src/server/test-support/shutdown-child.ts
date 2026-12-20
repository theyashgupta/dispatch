import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { SBX, setupSupervisedBoard } from "./supervised-session.js";
import { store } from "../store/board.store.js";
import { askRouter } from "../modules/ask/index.js";
import { generateMeetingDrafts } from "../modules/meetings/index.js";
import { startStream } from "../services/orchestration/stream-session.js";
import * as review from "../services/orchestration/pr-review-session.js";
import { generateTicketDraft } from "../services/orchestration/ticket-generate.js";
import { generateGroupTitlePhrase } from "../services/orchestration/group-title-generate.js";
import { syncCardToLinear } from "../services/orchestration/linear-sync.js";
import { spawnClaudeLogin } from "../adapters/claude-login.js";
import { stopChildren } from "../bootstrap/shutdown.js";
import { setOrchestrationConfig } from "../shared/config/index.js";

const dir = process.env.SHUTDOWN_CHILD_DIR ?? "";
const claudePath = path.join(
  (process.env.PATH ?? "").split(":")[0] ?? "",
  "claude",
);
const SHA = "a".repeat(40);
const STUB_CLAUDE = `#!/bin/sh
[ "$1" = "-p" ] || [ "$1" = "auth" ] || { echo "2.1.212 (Claude Code)"; exit 0; }
trap '' TERM
echo $$ > "${dir}/claude-$$.pid"
exec /bin/sleep 60
`;
let askUrl = "";
let reviewNumber = 0;

/** The pid files of every stub child started so far. */
function stubPids(): string[] {
  return fs.readdirSync(dir).filter((f) => /^claude-\d+\.pid$/.test(f));
}

/** A stream launch whose child ignores SIGTERM and stdin EOF, so only SIGKILL ends it. */
function stubbornLaunch() {
  return {
    argv: [
      "/bin/sh",
      "-c",
      `trap '' TERM; echo $$ > "${dir}/claude-$$.pid"; exec /bin/sleep 60`,
    ],
    env: {},
    cwd: dir,
  };
}

/** Start a card stream session whose child is a stub. */
async function startCardStream(): Promise<void> {
  const card = await store.createLocalCard(SBX, "shutdown", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: dir,
    tmuxSession: `fork-${card.id}`,
    branch: card.id,
  });
  const sessionId = store.getCard(card.id)?.activeSessionId ?? "";
  await store.setSessionRuntime(card.id, sessionId, "stream");
  await store.detachSessionTerminal(card.id, sessionId);
  await startStream(card.id, sessionId, stubbornLaunch(), "hello");
}

/** Stub the GitHub and worktree steps of a review, so its only real step is the stream child. */
function stubReviewTools(): void {
  const playbooks = path.join(process.env.DISPATCH_DIR ?? "", "playbooks");
  fs.mkdirSync(playbooks, { recursive: true });
  fs.writeFileSync(
    path.join(playbooks, "colleague.md"),
    "---\nname: Colleague review\nreview: both\n---\nReview it.\n\n{extra}",
  );
  Object.assign(review.prReviewTools, {
    prState: () =>
      Promise.resolve({
        state: "open",
        headSha: SHA,
        author: "a",
        base: "main",
      }),
    fetchBase: () => Promise.resolve(),
    revParseVerify: () => Promise.resolve(true),
    mergeBase: () => Promise.resolve(SHA),
    prFiles: () => Promise.resolve([]),
    reviewComments: () => Promise.resolve([]),
    login: () => Promise.resolve("yash"),
    findClones: () =>
      Promise.resolve([
        { path: "/repo", boardKey: SBX, workspaceRoot: path.join(dir, "ws") },
      ]),
    waitForMemory: () => Promise.resolve({ ok: true }),
    assertSandboxAvailable: () => {},
    prepareWorktree: () => Promise.resolve(SHA),
    updateWorktree: () => Promise.resolve(SHA),
    launch: () => Promise.resolve(stubbornLaunch()),
  });
}

/** Mount the Ask router on a small server and keep its url. */
function startAskServer(): Promise<void> {
  const app = express();
  app.use("/api", express.json(), askRouter);
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      askUrl = `http://127.0.0.1:${String(port)}/api/ask`;
      resolve();
    });
  });
}

const OWNERS: Record<string, () => Promise<unknown>> = {
  ask: () =>
    fetch(askUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "stubborn", history: [] }),
    }),
  stream: startCardStream,
  review: () =>
    review.startReview({
      owner: "acme",
      repo: "api",
      number: ++reviewNumber,
      playbook: "Colleague review",
      model: "claude-opus-5-5",
      effort: "high",
      capUsd: 5,
    }),
  "ticket-generate": () => generateTicketDraft("a stubborn ticket"),
  "group-title-generate": () =>
    generateGroupTitlePhrase([
      { identifier: "LOCAL-1", title: "One", project: null },
    ]),
  "meeting-draft": () =>
    generateMeetingDrafts({ meeting: "Standup", notes: "notes" }),
  "linear-sync": () =>
    syncCardToLinear({ id: "card-1", title: "Sync", description: null }),
  login: () =>
    new Promise((resolve) => {
      spawnClaudeLogin(claudePath, path.join(dir, "login"), {
        onUrl: () => {},
        onInvalidCode: () => {},
      });
      resolve(undefined);
    }),
};

/** Start one child of an owner, wait for its stub pid, and record it as `<owner>.pid`. */
async function startOwner(owner: string): Promise<void> {
  const before = new Set(stubPids());
  void OWNERS[owner]?.().catch(() => {});
  let added: string | undefined;
  while (added === undefined) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    added = stubPids().find((f) => !before.has(f));
  }
  fs.copyFileSync(path.join(dir, added), path.join(dir, `${owner}.pid`));
}

/**
 * Try each owner again after the stop, and write how many stub children started to `late.json`.
 *
 * @remarks The count is the proof: each owner started a child before the stop, so a late start that
 * spawns nothing was refused. The starts are not awaited, since one that is not refused never ends.
 */
async function tryLateStarts(): Promise<void> {
  const before = stubPids().length;
  for (const start of Object.values(OWNERS)) {
    void new Promise((resolve) => resolve(start())).catch(() => {});
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  fs.writeFileSync(
    path.join(dir, "late.json"),
    JSON.stringify({ before, after: stubPids().length }),
  );
}

/**
 * Act as the server for the shutdown test: start one child of each owner, then exit on SIGTERM
 * through the server's own child stop.
 *
 * @remarks Each child ignores SIGTERM. The stand-in writes `<owner>.pid` for each owner and "ready"
 * to stdout, and on SIGTERM writes the stop time to `stop-ms` before it tries the late starts.
 */
async function main(): Promise<void> {
  fs.writeFileSync(claudePath, STUB_CLAUDE, { mode: 0o755 });
  setOrchestrationConfig({ linearApiKey: "lin_api_stub", port: 4700 });
  await setupSupervisedBoard();
  stubReviewTools();
  await startAskServer();
  for (const owner of Object.keys(OWNERS)) await startOwner(owner);
  process.on("SIGTERM", () => {
    const t0 = Date.now();
    void stopChildren()
      .then(() => {
        fs.writeFileSync(path.join(dir, "stop-ms"), String(Date.now() - t0));
        return tryLateStarts();
      })
      .finally(() => process.exit(0));
  });
  process.stdout.write("ready\n");
}

await main();
