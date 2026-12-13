import fs from "node:fs";
import path from "node:path";
import { writeStubClaude } from "./stub-claude.js";
import { SBX, setupSupervisedBoard } from "./supervised-session.js";
import { store } from "../store/board.store.js";
import express from "express";
import type { AddressInfo } from "node:net";
import { askRouter } from "../modules/ask/index.js";
import { startStream } from "../services/orchestration/stream-session.js";
import * as review from "../services/orchestration/pr-review-session.js";
import { stopChildren } from "../bootstrap/shutdown.js";

const dir = process.env.SHUTDOWN_CHILD_DIR ?? "";
const pidFile = (owner: string): string => path.join(dir, `${owner}.pid`);
const SHA = "a".repeat(40);

/** A stream launch whose child ignores SIGTERM and stdin EOF, so only SIGKILL ends it. */
function stubbornLaunch(owner: string) {
  return {
    argv: [
      "/bin/sh",
      "-c",
      `trap '' TERM; echo $$ > "${pidFile(owner)}"; exec /bin/sleep 60`,
    ],
    env: {},
    cwd: dir,
  };
}

/** Start a review whose stream child is a stub, with the GitHub and worktree steps stubbed. */
async function startStubbornReview(): Promise<void> {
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
    launch: () => Promise.resolve(stubbornLaunch("review")),
  });
  await review.startReview({
    owner: "acme",
    repo: "api",
    number: 1,
    playbook: "Colleague review",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 5,
  });
}

/** Start a card stream session whose child is a stub. */
async function startStubbornStream(): Promise<void> {
  await setupSupervisedBoard();
  const card = await store.createLocalCard(SBX, "shutdown", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: dir,
    tmuxSession: "fork-shutdown",
    branch: "shutdown",
  });
  const sessionId = store.getCard(card.id)?.activeSessionId ?? "";
  await store.setSessionRuntime(card.id, sessionId, "stream");
  await store.detachSessionTerminal(card.id, sessionId);
  await startStream(card.id, sessionId, stubbornLaunch("stream"), "hello");
}

/** Post one question to a small server that mounts the Ask router; the stub child then hangs. */
function startStubbornAsk(): void {
  writeStubClaude((process.env.PATH ?? "").split(":")[0] ?? "");
  process.env.ASK_STUB_MODE = "ignoreterm";
  process.env.ASK_STUB_PID = pidFile("ask");
  const app = express();
  app.use("/api", express.json(), askRouter);
  const server = app.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    void fetch(`http://127.0.0.1:${String(port)}/api/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "stubborn", history: [] }),
    }).catch(() => {});
  });
}

/**
 * Act as the server for the shutdown test: start one child of each owner, then exit on SIGTERM
 * through the server's own child stop.
 *
 * @remarks Each child ignores SIGTERM. Each writes its pid to `<SHUTDOWN_CHILD_DIR>/<owner>.pid`,
 * and "ready" goes to stdout when all three run.
 */
async function main(): Promise<void> {
  await startStubbornStream();
  startStubbornAsk();
  await startStubbornReview();
  const owners = ["ask", "stream", "review"];
  while (!owners.every((owner) => fs.existsSync(pidFile(owner)))) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  process.on("SIGTERM", () => {
    void stopChildren().finally(() => process.exit(0));
  });
  process.stdout.write("ready\n");
}

await main();
