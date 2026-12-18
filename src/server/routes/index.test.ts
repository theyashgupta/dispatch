import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import type { Request, Response } from "express";
import { installFakeTmux } from "../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const fake = installFakeTmux(env);
const { store } = await import("../store/board.store.js");
await store.load();
const { cardsRouter } = await import("./cards.route.js");
const { sseHandler } = await import("./sse.route.js");
const { readCurrentVersion } =
  await import("../services/orchestration/update.js");
const { UPDATE_CACHE_PATH, UPDATE_OUTCOME_PATH } =
  await import("../shared/config/index.js");
const { apiRouter } = await import("./index.js");
const { updatesRouter } = await import("../modules/updates/index.js");
const { updateRouter } = await import("./update.route.js");

test("both update routers are mounted", () => {
  for (const router of [updatesRouter, updateRouter]) {
    assert.ok(apiRouter.stack.some((layer) => layer.handle === router));
  }
});

function restart(id: string) {
  return new Promise<{ status: number; error?: string }>((resolve, reject) => {
    let status = 200;
    cardsRouter(
      { method: "POST", url: `/cards/${id}/restart-session` } as Request,
      {
        status(n: number) {
          status = n;
          return this;
        },
        json(body: { error?: string }) {
          resolve({ status, error: body.error });
        },
      } as unknown as Response,
      reject,
    );
  });
}

test("restart requires a live idle session", async () => {
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, "resume", "");
  assert.equal((await restart(id + "missing")).status, 404);
  assert.equal((await restart(id)).status, 409);
  await store.completeStart(id, undefined, {
    workspacePath: env.root,
    tmuxSession: "restart",
    branch: "main",
    claudeAccountId: "default",
  });
  await store.setClaudeSessionId(id, undefined, "conv-1");
  fake.reset({ pane: "* Working... (esc to interrupt)\n? for shortcuts" });
  assert.deepEqual(await restart(id), { status: 409, error: "turn-running" });
  fake.reset();
  assert.equal((await restart(id)).status, 200);
});

test("each connection receives the running version once", () => {
  const frames: string[] = [];
  const req = Object.assign(new EventEmitter(), { query: {} });
  sseHandler(
    req as unknown as Request,
    {
      on() {},
      status() {
        return this;
      },
      set() {},
      flushHeaders() {},
      write(frame: string) {
        frames.push(frame);
      },
    } as unknown as Response,
  );
  req.emit("close");
  assert.deepEqual(
    frames.filter((frame) => frame.startsWith("event: version")),
    [`event: version\ndata: ${readCurrentVersion()}\n\n`],
  );
});

test("GET update includes the last automatic failure and release details", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-18T12:00:00Z"),
  });
  const fetches = t.mock.method(globalThis, "fetch", () => {
    return Promise.reject(new Error("offline"));
  });
  const at = new Date().toISOString();
  const lastAuto = {
    from: "4.17.0",
    to: "4.18.0",
    at,
    ok: false,
    error: "start-failed",
    rolledBackTo: "4.17.0",
  };
  writeFileSync(
    UPDATE_CACHE_PATH,
    JSON.stringify({
      checkedFrom: readCurrentVersion(),
      latestSeen: readCurrentVersion(),
      latestSummary: "Questions",
      lastCheckedAt: at,
    }),
  );
  writeFileSync(UPDATE_OUTCOME_PATH, JSON.stringify(lastAuto));
  const body = await new Promise<{ summary: string; lastAuto: unknown }>(
    (resolve, reject) => {
      updateRouter(
        { method: "GET", url: "/update" } as Request,
        {
          status() {
            return this;
          },
          json: resolve,
        } as unknown as Response,
        reject,
      );
    },
  );
  assert.equal(fetches.mock.callCount(), 0);
  assert.equal(body.summary, "Questions");
  assert.deepEqual(body.lastAuto, lastAuto);
});
