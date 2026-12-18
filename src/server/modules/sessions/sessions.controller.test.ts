import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { Request, Response } from "express";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { Card } from "../../../shared/types.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { parkTools } = await import("./session-park.service.js");
const { sessionsRouter } = await import("./index.js");
after(() => env.cleanup());

function post(card?: Card, action = "park") {
  setBoardRepository(
    fakeBoardRepository({
      getCard: () => card,
      isStarting: () => false,
      isCleaningUp: () => false,
      setStatusReason: () => Promise.resolve(),
      setSessionStateIfSession: (_, id, state) => {
        const target = card?.sessions?.find((s) => s.id === id);
        if (!target) return Promise.resolve(false);
        target.state = state;
        return Promise.resolve(true);
      },
      appendOrchestrationEvent: (event) => ({ ...event, id: 1 }),
    }),
  );
  return new Promise<{ status: number; body: Record<string, unknown> }>(
    (resolve, reject) => {
      const req = {
        method: "POST",
        url: "/cards/c/session/" + action,
        body: card?.sessions ? undefined : { force: true },
      } as Request;
      const res = {
        json: (body: Record<string, unknown>) => resolve({ status: 200, body }),
        status(code: number) {
          return {
            json: (body: Record<string, unknown>) =>
              resolve({ status: code, body }),
          };
        },
      } as Response;
      sessionsRouter(req, res, reject);
    },
  );
}

void test("POST park preserves card errors and cannot force a refusal", async () => {
  assert.equal((await post()).status, 400);
  const grouped = await post({ id: "c", groupId: "g" } as Card);
  assert.equal(grouped.status, 409);
  assert.match(String(grouped.body.error), /grouped under g/);
  const result = await post({ id: "c" } as Card);
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "park-refused");
  assert.equal(result.body.reason, "no-live-session");
  assert.ok(result.body.text);
});

void test("POST park answers success only after checking the process tree", async () => {
  const card = {
    id: "c",
    activeSessionId: "s",
    sessions: [
      { id: "s", state: "idle", tmuxSession: "term", claudeSessionId: "saved" },
    ],
  } as Card;
  let checked = false;
  Object.assign(parkTools, {
    sessionEnvHas: () => Promise.resolve(true),
    paneAtPrompt: () => Promise.resolve(false),
    capturePane: () => Promise.resolve("? for shortcuts"),
    panePidsBySession: () => Promise.resolve(new Map([["term", [20]]])),
    readProcessSnapshot: () =>
      Promise.resolve({
        children: new Map([[20, [21]]]),
        foreground: new Map([[20, 21]]),
        starts: new Map([[21, "start"]]),
      }),
    sendLiteral: () => Promise.resolve(),
    sendKeys: () => Promise.resolve(),
    awaitShellPrompt: () => Promise.resolve(),
    terminatePids: () => Promise.resolve(),
    readElapsed: () => {
      checked = true;
      return Promise.resolve(new Map());
    },
  });
  assert.deepEqual(await post(card), { status: 200, body: { ok: true } });
  assert.equal(checked, true);
  assert.equal(card.sessions?.[0]?.state, "released");
});

void test("POST resume refuses a live session or a parked session without an id", async () => {
  for (const [state, reason] of [
    ["idle", "not-parked"],
    ["released", "no-conversation"],
  ]) {
    const result = await post(
      { id: "c", activeSessionId: "s", sessions: [{ id: "s", state }] } as Card,
      "resume",
    );
    assert.equal(result.status, 409);
    assert.equal(result.body.error, "resume-refused");
    assert.equal(result.body.reason, reason);
    assert.ok(result.body.text);
  }
});

void test("POST resume responds after the saved conversation is ready", async (t) => {
  const { resumeTools } = await import("./session-resume.service.js");
  const card = {
    id: "c",
    activeSessionId: "s",
    sessions: [{ id: "s", state: "released", claudeSessionId: "saved" }],
  } as Card;
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("launched"));
  assert.deepEqual(await post(card, "resume"), {
    status: 200,
    body: { ok: true },
  });
  assert.equal(card.sessions?.[0].state, "idle");
});
